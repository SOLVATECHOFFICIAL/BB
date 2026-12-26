import crypto from 'node:crypto';
import { HMAC_MAX_SKEW_MS, NONCE_TTL_MS, REFERRAL_CONFIRM_TTL_MS } from './config.ts';
import type { ReferralTokenPayload } from './types.ts';

const SAFE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export function saltedHash(raw: string | null | undefined, salt: string): string | null {
  const normalized = String(raw ?? '').trim().toLowerCase();
  if (!normalized) return null;
  return crypto.createHmac('sha256', salt).update(normalized, 'utf8').digest('hex');
}

export function hashEmail(rawEmail: string | null | undefined, salt: string): string | null {
  const clean = String(rawEmail ?? '').trim().toLowerCase();
  if (!clean) return null;
  return saltedHash(clean, salt);
}

export function hashPhone(rawPhone: string | null | undefined, salt: string): string | null {
  const clean = String(rawPhone ?? '').replace(/[^\d+]/g, '');
  if (!clean) return null;
  return saltedHash(clean, salt);
}

export function generateId(prefix: string, byteLength = 10): string {
  return `${prefix}_${crypto.randomBytes(byteLength).toString('hex')}`;
}

export function generateReferralCode(length = 8): string {
  const bytes = crypto.randomBytes(length);
  let code = 'PH';
  for (let i = 0; i < length; i += 1) {
    code += SAFE_ALPHABET[bytes[i] % SAFE_ALPHABET.length];
  }
  return code;
}

export function normalizeReferralCode(raw: unknown): string {
  return String(raw ?? '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '');
}

export function normalizeOrderPaymentIdentifier(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const clean = raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  return clean.length === 10 ? clean : null;
}

export function timingSafeHexEqual(expectedHex: string, actualHex: string): boolean {
  if (!expectedHex || !actualHex) return false;
  if (expectedHex.length !== actualHex.length) return false;
  const a = Buffer.from(expectedHex, 'utf8');
  const b = Buffer.from(actualHex, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function buildHmacSignature(params: {
  secret: string;
  method: string;
  path: string;
  timestamp: string;
  nonce: string;
  rawBody: string;
}): string {
  const canonical = [
    params.method.toUpperCase(),
    params.path,
    params.timestamp,
    params.nonce,
    sha256Hex(params.rawBody),
  ].join('\n');
  return crypto.createHmac('sha256', params.secret).update(canonical, 'utf8').digest('hex');
}

export function signOutboundRequest(params: {
  secret: string;
  method: string;
  path: string;
  rawBody: string;
  nowMs?: number;
}): Record<string, string> {
  const timestamp = String(params.nowMs ?? Date.now());
  const nonce = crypto.randomBytes(16).toString('hex');
  const signature = buildHmacSignature({
    secret: params.secret,
    method: params.method,
    path: params.path,
    timestamp,
    nonce,
    rawBody: params.rawBody,
  });
  return {
    'X-Phantom-Timestamp': timestamp,
    'X-Phantom-Nonce': nonce,
    'X-Phantom-Signature': signature,
  };
}

export class NonceReplayCache {
  private readonly entries = new Map<string, number>();
  private readonly maxEntries: number;
  private readonly ttlMs: number;

  constructor(maxEntries = 10_000, ttlMs = NONCE_TTL_MS) {
    this.maxEntries = maxEntries;
    this.ttlMs = ttlMs;
  }

  hasOrRecord(nonce: string, nowMs = Date.now()): boolean {
    this.prune(nowMs);
    if (this.entries.has(nonce)) {
      return true;
    }
    if (this.entries.size >= this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest) this.entries.delete(oldest);
    }
    this.entries.set(nonce, nowMs + this.ttlMs);
    return false;
  }

  private prune(nowMs: number): void {
    for (const [k, exp] of this.entries) {
      if (exp <= nowMs) {
        this.entries.delete(k);
      } else {
        break;
      }
    }
  }
}

export function verifyHmacSignature(params: {
  secret: string;
  method: string;
  path: string;
  timestamp: string;
  nonce: string;
  signature: string;
  rawBody: string;
  nonceCache: NonceReplayCache;
  nowMs?: number;
}): { valid: true } | { valid: false; reason: string } {
  const nowMs = params.nowMs ?? Date.now();
  if (!params.timestamp || !params.nonce || !params.signature) {
    return { valid: false, reason: 'Missing HMAC headers.' };
  }
  if (!/^\d{10,16}$/.test(params.timestamp)) {
    return { valid: false, reason: 'Malformed timestamp header.' };
  }
  if (!/^[a-zA-Z0-9_-]{16,128}$/.test(params.nonce)) {
    return { valid: false, reason: 'Malformed nonce header.' };
  }
  if (!/^[a-fA-F0-9]{64}$/.test(params.signature)) {
    return { valid: false, reason: 'Malformed signature header.' };
  }

  const tsMs = Number(params.timestamp);
  if (!Number.isFinite(tsMs) || Math.abs(nowMs - tsMs) > HMAC_MAX_SKEW_MS) {
    return { valid: false, reason: 'Request timestamp outside allowed clock skew.' };
  }

  const expected = buildHmacSignature({
    secret: params.secret,
    method: params.method,
    path: params.path,
    timestamp: params.timestamp,
    nonce: params.nonce,
    rawBody: params.rawBody,
  });

  if (!timingSafeHexEqual(expected, params.signature.toLowerCase())) {
    return { valid: false, reason: 'Invalid HMAC signature.' };
  }

  if (params.nonceCache.hasOrRecord(params.nonce, nowMs)) {
    return { valid: false, reason: 'Replay nonce detected.' };
  }

  return { valid: true };
}

export function signReferralToken(params: {
  secret: string;
  referralCode: string;
  affiliateUid: string;
  displayName: string;
  nowMs?: number;
  ttlMs?: number;
}): { token: string; tokenHash: string; expiresAt: Date } {
  const nowMs = params.nowMs ?? Date.now();
  const exp = nowMs + (params.ttlMs ?? REFERRAL_CONFIRM_TTL_MS);
  const payload: ReferralTokenPayload = {
    code: params.referralCode,
    aff: params.affiliateUid,
    name: params.displayName,
    exp,
    jti: crypto.randomBytes(12).toString('hex'),
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', params.secret).update(encoded, 'utf8').digest('base64url');
  const token = `${encoded}.${sig}`;
  return {
    token,
    tokenHash: sha256Hex(token),
    expiresAt: new Date(exp),
  };
}

export function verifyReferralToken(params: {
  secret: string;
  token: string;
  nowMs?: number;
}): { valid: true; payload: ReferralTokenPayload; tokenHash: string } | { valid: false; reason: string } {
  const nowMs = params.nowMs ?? Date.now();
  const clean = String(params.token ?? '').trim();
  const parts = clean.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return { valid: false, reason: 'Malformed confirmation token.' };
  }
  const [encoded, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', params.secret)
    .update(encoded, 'utf8')
    .digest('base64url');
  if (!timingSafeHexEqual(expectedSig, sig)) {
    return { valid: false, reason: 'Invalid confirmation token signature.' };
  }
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as Partial<ReferralTokenPayload>;
    if (
      typeof parsed.code !== 'string' ||
      typeof parsed.aff !== 'string' ||
      typeof parsed.name !== 'string' ||
      typeof parsed.exp !== 'number' ||
      typeof parsed.jti !== 'string'
    ) {
      return { valid: false, reason: 'Invalid confirmation token payload.' };
    }
    if (!Number.isFinite(parsed.exp) || parsed.exp <= nowMs) {
      return { valid: false, reason: 'Referral confirmation token expired.' };
    }
    return {
      valid: true,
      payload: {
        code: parsed.code,
        aff: parsed.aff,
        name: parsed.name,
        exp: parsed.exp,
        jti: parsed.jti,
      },
      tokenHash: sha256Hex(clean),
    };
  } catch {
    return { valid: false, reason: 'Corrupted confirmation token payload.' };
  }
}

export function isMongoDuplicateKeyError(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const rec = err as { code?: unknown; message?: unknown };
  return rec.code === 11000 || (typeof rec.message === 'string' && rec.message.includes('E11000'));
}

export function sanitizeMongoSafeString(raw: unknown, maxLen: number): string {
  return String(raw ?? '').trim().slice(0, maxLen);
}

export function assertPositiveSafeInteger(raw: unknown): number | null {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || !Number.isInteger(raw) || raw <= 0) {
    return null;
  }
  return raw;
}
