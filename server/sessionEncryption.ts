import crypto from 'node:crypto';
import zlib from 'node:zlib';
import type { EncryptedSessionEnvelope } from '../src/utils/sessionStorage.ts';

export class SessionEncryptionError extends Error {
  code: string;

  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export interface EncryptionKeyRing {
  activeKeyId: string;
  keys: Map<string, Buffer>;
}

const KEY_BYTE_LENGTH = 32; // AES-256
const IV_BYTE_LENGTH = 12; // Standard 96-bit GCM nonce
const FORMAT_VERSION = 1;

function parseKeyMaterial(raw: string, label: string): Buffer {
  const cleaned = raw.trim();
  if (!cleaned) {
    throw new SessionEncryptionError(
      'MISSING_ENCRYPTION_KEY',
      `Encryption key ${label} is empty.`
    );
  }

  // Support 64-character hex or standard/url-safe base64 encoding 32 raw bytes
  if (/^[0-9a-fA-F]{64}$/.test(cleaned)) {
    return Buffer.from(cleaned, 'hex');
  }

  const decoded = Buffer.from(cleaned, 'base64');
  if (decoded.length === KEY_BYTE_LENGTH) {
    return decoded;
  }

  throw new SessionEncryptionError(
    'INVALID_ENCRYPTION_KEY',
    `Encryption key ${label} must decode to exactly 32 bytes (base64 or 64-char hex).`
  );
}

/**
 * Loads the server-only AES-256-GCM keyring from environment variables.
 * Never invents or hardcodes encryption keys. Supports zero-downtime key rotation
 * via SESSION_ENCRYPTION_PREVIOUS_KEYS (JSON map of { keyId: keyMaterial }).
 */
export function loadEncryptionKeyRing(
  env: NodeJS.ProcessEnv = process.env
): EncryptionKeyRing {
  const activeKeyRaw = env.SESSION_ENCRYPTION_KEY?.trim() || '';
  if (!activeKeyRaw) {
    throw new SessionEncryptionError(
      'MISSING_ENCRYPTION_KEY',
      'SESSION_ENCRYPTION_KEY is not configured in the server environment.'
    );
  }

  const activeKeyId = env.SESSION_ENCRYPTION_KEY_ID?.trim() || 'v1';
  const keys = new Map<string, Buffer>();
  keys.set(activeKeyId, parseKeyMaterial(activeKeyRaw, activeKeyId));

  const previousRaw = env.SESSION_ENCRYPTION_PREVIOUS_KEYS?.trim();
  if (previousRaw) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(previousRaw);
    } catch {
      throw new SessionEncryptionError(
        'INVALID_PREVIOUS_KEYS',
        'SESSION_ENCRYPTION_PREVIOUS_KEYS must be valid JSON mapping keyId to key material.'
      );
    }
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      for (const [keyId, value] of Object.entries(parsed as Record<string, unknown>)) {
        if (typeof value === 'string' && value.trim()) {
          if (!keys.has(keyId)) {
            keys.set(keyId, parseKeyMaterial(value, keyId));
          }
        }
      }
    }
  }

  return { activeKeyId, keys };
}

export function isEncryptionConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  try {
    loadEncryptionKeyRing(env);
    return true;
  } catch {
    return false;
  }
}

/**
 * Builds Additional Authenticated Data (AAD) binding the ciphertext strictly to
 * customer UID, session ID, format version, and key ID to prevent cross-customer replay.
 */
function buildAad(params: {
  uid: string;
  sessionId: string;
  formatVersion: number;
  keyId: string;
}): Buffer {
  return Buffer.from(
    `phantom-session:${params.formatVersion}:${params.keyId}:${params.uid}:${params.sessionId}`,
    'utf8'
  );
}

export function encryptSessionPlaintext(params: {
  plaintext: Buffer;
  uid: string;
  sessionId: string;
  keyRing: EncryptionKeyRing;
  nowIso?: string;
}): EncryptedSessionEnvelope {
  const activeKey = params.keyRing.keys.get(params.keyRing.activeKeyId);
  if (!activeKey || activeKey.length !== KEY_BYTE_LENGTH) {
    throw new SessionEncryptionError(
      'MISSING_ENCRYPTION_KEY',
      'Active encryption key is unavailable in keyring.'
    );
  }

  const iv = crypto.randomBytes(IV_BYTE_LENGTH);
  const aad = buildAad({
    uid: params.uid,
    sessionId: params.sessionId,
    formatVersion: FORMAT_VERSION,
    keyId: params.keyRing.activeKeyId,
  });

  const shouldCompress = params.plaintext.length >= 2048;
  let dataToEncrypt = params.plaintext;
  let compression: 'gzip' | undefined;
  if (shouldCompress) {
    try {
      const zipped = zlib.gzipSync(params.plaintext, { level: 6 });
      if (zipped.length < params.plaintext.length) {
        dataToEncrypt = zipped;
        compression = 'gzip';
      }
    } catch {
      // Fallback to uncompressed plaintext if compression fails
      dataToEncrypt = params.plaintext;
      compression = undefined;
    }
  }

  const cipher = crypto.createCipheriv('aes-256-gcm', activeKey, iv);
  cipher.setAAD(aad);
  const encrypted = Buffer.concat([cipher.update(dataToEncrypt), cipher.final()]);
  const authTag = cipher.getAuthTag();
  const plaintextSha256 = crypto
    .createHash('sha256')
    .update(dataToEncrypt)
    .digest('hex');

  return {
    formatVersion: FORMAT_VERSION,
    algorithm: 'AES-256-GCM',
    keyId: params.keyRing.activeKeyId,
    iv: iv.toString('base64'),
    authTag: authTag.toString('base64'),
    ciphertext: encrypted.toString('base64'),
    plaintextBytes: params.plaintext.length,
    plaintextSha256,
    ...(compression ? { compression } : {}),
    createdAt: params.nowIso ?? new Date().toISOString(),
  };
}

export function decryptSessionEnvelope(params: {
  envelope: unknown;
  uid: string;
  sessionId: string;
  keyRing: EncryptionKeyRing;
}): Buffer {
  if (!params.envelope || typeof params.envelope !== 'object') {
    throw new SessionEncryptionError(
      'INVALID_ENVELOPE',
      'Encrypted session envelope is missing or invalid.'
    );
  }

  const env = params.envelope as Partial<EncryptedSessionEnvelope>;
  if (env.formatVersion !== FORMAT_VERSION || env.algorithm !== 'AES-256-GCM') {
    throw new SessionEncryptionError(
      'UNSUPPORTED_ENVELOPE_VERSION',
      'Unsupported encrypted backup format or algorithm.'
    );
  }
  if (
    typeof env.keyId !== 'string' ||
    typeof env.iv !== 'string' ||
    typeof env.authTag !== 'string' ||
    typeof env.ciphertext !== 'string' ||
    typeof env.plaintextSha256 !== 'string'
  ) {
    throw new SessionEncryptionError(
      'CORRUPTED_ENVELOPE',
      'Encrypted backup envelope is missing required authentication fields.'
    );
  }

  const key = params.keyRing.keys.get(env.keyId);
  if (!key) {
    throw new SessionEncryptionError(
      'KEY_NOT_FOUND',
      `Encryption key "${env.keyId}" is not available to decrypt this backup.`
    );
  }

  const iv = Buffer.from(env.iv, 'base64');
  const authTag = Buffer.from(env.authTag, 'base64');
  const ciphertext = Buffer.from(env.ciphertext, 'base64');

  if (iv.length !== IV_BYTE_LENGTH || authTag.length !== 16) {
    throw new SessionEncryptionError(
      'CORRUPTED_ENVELOPE',
      'Encrypted backup nonce or authentication tag length is invalid.'
    );
  }

  let plaintext: Buffer;
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAAD(
      buildAad({
        uid: params.uid,
        sessionId: params.sessionId,
        formatVersion: env.formatVersion,
        keyId: env.keyId,
      })
    );
    decipher.setAuthTag(authTag);
    plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch {
    throw new SessionEncryptionError(
      'DECRYPTION_FAILED',
      'Backup failed AES-256-GCM authentication check (corrupted data, wrong key, or namespace mismatch).'
    );
  }

  const computedHash = crypto.createHash('sha256').update(plaintext).digest('hex');
  if (computedHash !== env.plaintextSha256) {
    throw new SessionEncryptionError(
      'CHECKSUM_MISMATCH',
      'Decrypted session backup failed integrity checksum verification.'
    );
  }

  if (env.compression === 'gzip') {
    try {
      return zlib.gunzipSync(plaintext);
    } catch {
      throw new SessionEncryptionError(
        'CORRUPTED_ENVELOPE',
        'Failed to decompress gzip session backup payload.'
      );
    }
  }

  return plaintext;
}
