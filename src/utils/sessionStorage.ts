export type StorageProviderKind = 'mock' | 'r2' | 'b2' | 'mongodb';

export type SessionBackupStatus =
  | 'never'
  | 'backing_up'
  | 'verified'
  | 'failed'
  | 'restored';

export interface SessionBundleFile {
  relativePath: string;
  contentBase64: string;
  bytes: number;
}

export interface SessionBundlePayload {
  schemaVersion: 1;
  uid: string;
  sessionId: string;
  capturedAt: string;
  files: SessionBundleFile[];
}

export interface EncryptedSessionEnvelope {
  formatVersion: 1;
  algorithm: 'AES-256-GCM';
  keyId: string;
  iv: string;
  authTag: string;
  ciphertext: string;
  plaintextBytes: number;
  plaintextSha256: string;
  compression?: 'gzip';
  createdAt: string;
}

export interface SessionBackupMetadata {
  uid: string;
  sessionId: string;
  provider: StorageProviderKind;
  objectKey: string | null;
  latestObjectKey: string | null;
  backupVersion: number;
  backupStatus: SessionBackupStatus;
  encryptionFormatVersion: number;
  encryptionKeyId: string;
  contentSha256: string | null;
  plaintextBytes: number;
  encryptedBytes: number;
  fileCount: number;
  lastBackupAt: string | null;
  lastRestoreAt: string | null;
  lastError: string | null;
  leaseWorkerId: string | null;
  leaseExpiresAt: string | null;
  sessionRevoked?: boolean;
  revokedAt?: string | null;
  revokedReason?: string | null;
  updatedAt: string;
}

export interface SessionUsageMetrics {
  backupCount: number;
  skippedDuplicateCount: number;
  failedUploadCount: number;
  totalEncryptedBytes: number;
  totalPlaintextBytes: number;
  avgEncryptedBytes: number;
  lastUploadAt: string | null;
  lastMeasuredAt: string | null;
}

export interface SessionCostEstimate {
  customerCount: number;
  avgEncryptedBytes: number;
  backupsPerCustomerPerDay: number;
  retainedVersionsPerCustomer: number;
  restoresPerCustomerPerMonth: number;
  estimatedStorageBytes: number;
  estimatedStorageGB: number;
  estimatedClassAOperations: number;
  estimatedClassBOperations: number;
  estimatedStorageUsdPerMonth: number;
  estimatedClassAUsdPerMonth: number;
  estimatedClassBUsdPerMonth: number;
  estimatedTotalUsdPerMonth: number;
  pricingAssumptions: {
    storageUsdPerGBMonth: number;
    classAUsdPerMillion: number;
    classBUsdPerMillion: number;
    note: string;
  };
}

export const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;

/**
 * Only Baileys authentication-state files are included in encrypted R2 auth backups.
 * Local media caches, logs, and UI config JSONs are excluded to keep backups minimal.
 */
const BAILEYS_AUTH_FILE_PATTERNS: RegExp[] = [
  /^creds\.json$/,
  /^app-state-sync-key-.+\.json$/,
  /^app-state-sync-version-.+\.json$/,
  /^pre-key-.+\.json$/,
  /^session-.+\.json$/,
  /^sender-key-.+\.json$/,
  /^sender-key-memory-.+\.json$/,
  /^lid-mapping-.+\.json$/,
  /^device-list-.+\.json$/,
  /^tctoken-.+\.json$/,
];

export function isBaileysAuthFilename(filename: string): boolean {
  const base = filename.trim();
  if (!base || base.includes('/') || base.includes('\\') || base.includes('..')) {
    return false;
  }
  return BAILEYS_AUTH_FILE_PATTERNS.some((pattern) => pattern.test(base));
}

export function assertValidUid(uid: string): string {
  const cleaned = String(uid ?? '').trim();
  if (!SAFE_ID_REGEX.test(cleaned)) {
    throw new Error('Invalid customer UID format.');
  }
  return cleaned;
}

export function assertValidSessionId(sessionId: string): string {
  const cleaned = String(sessionId ?? '').trim();
  if (!SAFE_ID_REGEX.test(cleaned)) {
    throw new Error('Invalid session identifier format.');
  }
  return cleaned;
}

export function getCustomerNamespacePrefix(uid: string): string {
  const safeUid = assertValidUid(uid);
  return `sessions/${safeUid}/`;
}

export function buildVersionedObjectKey(uid: string, sessionId: string, version: number): string {
  const safeUid = assertValidUid(uid);
  const safeSession = assertValidSessionId(sessionId);
  const safeVer = Math.max(1, Math.floor(version));
  return `sessions/${safeUid}/${safeSession}/v${String(safeVer).padStart(6, '0')}.enc.json`;
}

export function buildLatestObjectKey(uid: string, sessionId: string): string {
  const safeUid = assertValidUid(uid);
  const safeSession = assertValidSessionId(sessionId);
  return `sessions/${safeUid}/${safeSession}/latest.enc.json`;
}

export function assertKeyOwnedByUid(objectKey: string, uid: string): string {
  const normalized = String(objectKey ?? '').trim();
  const prefix = getCustomerNamespacePrefix(uid);
  if (
    !normalized.startsWith(prefix) ||
    normalized.includes('..') ||
    normalized.includes('\\') ||
    normalized.includes('\0')
  ) {
    throw new Error('Unauthorized storage key access outside customer namespace.');
  }
  return normalized;
}

export function validateSessionBundlePayload(
  payload: unknown,
  expectedUid?: string,
  expectedSessionId?: string
): { valid: true; payload: SessionBundlePayload } | { valid: false; error: string } {
  if (!payload || typeof payload !== 'object') {
    return { valid: false, error: 'Session bundle payload is missing or invalid.' };
  }
  const p = payload as Partial<SessionBundlePayload>;
  if (p.schemaVersion !== 1 || !Array.isArray(p.files) || p.files.length === 0) {
    return { valid: false, error: 'Session bundle is empty or uses an unsupported schema.' };
  }
  if (expectedUid && p.uid !== expectedUid) {
    return { valid: false, error: 'Session bundle customer UID mismatch.' };
  }
  if (expectedSessionId && p.sessionId !== expectedSessionId) {
    return { valid: false, error: 'Session bundle session ID mismatch.' };
  }

  let hasValidCreds = false;
  for (const file of p.files) {
    if (
      !file ||
      typeof file.relativePath !== 'string' ||
      typeof file.contentBase64 !== 'string' ||
      !isBaileysAuthFilename(file.relativePath)
    ) {
      return { valid: false, error: 'Session bundle contains an unexpected or unsafe filename.' };
    }
    if (file.relativePath === 'creds.json') {
      try {
        const raw = Buffer.from(file.contentBase64, 'base64').toString('utf8').trim();
        if (!raw) {
          return { valid: false, error: 'Session creds.json is empty.' };
        }
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        if (!parsed || typeof parsed !== 'object' || Object.keys(parsed).length === 0) {
          return { valid: false, error: 'Session creds.json contains no credential fields.' };
        }
        hasValidCreds = true;
      } catch {
        return { valid: false, error: 'Session creds.json is corrupted or invalid JSON.' };
      }
    }
  }

  if (!hasValidCreds) {
    return { valid: false, error: 'Session bundle is missing a valid creds.json file.' };
  }

  return { valid: true, payload: p as SessionBundlePayload };
}

export function buildR2Endpoint(accountId: string, explicitEndpoint?: string): string {
  const custom = String(explicitEndpoint ?? '').trim().replace(/\/+$/, '');
  if (custom) return custom;
  const cleanAccount = String(accountId ?? '').trim();
  if (!cleanAccount) return '';
  return `https://${cleanAccount}.r2.cloudflarestorage.com`;
}

export function extractB2Region(endpoint?: string): string {
  const raw = String(endpoint ?? '').trim();
  if (!raw) return '';
  const match = raw.match(/s3\.([a-z0-9-]+)\.backblazeb2\.com/i);
  return match?.[1]?.toLowerCase() || '';
}

export function buildB2Endpoint(region?: string, explicitEndpoint?: string): string {
  const custom = String(explicitEndpoint ?? '').trim().replace(/\/+$/, '');
  if (custom) {
    return /^https?:\/\//i.test(custom) ? custom : `https://${custom}`;
  }
  const cleanRegion = String(region ?? '').trim().toLowerCase();
  if (!cleanRegion) return '';
  return `https://s3.${cleanRegion}.backblazeb2.com`;
}

/**
 * Estimates monthly Cloudflare R2 costs based on measured backup usage and
 * standard published pay-as-you-go R2 rates (after any applicable account free tier).
 * Does NOT assume the service stays free or unlimited.
 */
export function estimateR2MonthlyCost(params: {
  customerCount: number;
  avgEncryptedBytes: number;
  backupsPerCustomerPerDay: number;
  retainedVersionsPerCustomer: number;
  restoresPerCustomerPerMonth?: number;
}): SessionCostEstimate {
  const customerCount = Math.max(0, Math.floor(params.customerCount));
  const avgEncryptedBytes = Math.max(0, Math.floor(params.avgEncryptedBytes));
  const backupsPerCustomerPerDay = Math.max(0, Number(params.backupsPerCustomerPerDay) || 0);
  const retainedVersionsPerCustomer = Math.max(
    1,
    Math.floor(params.retainedVersionsPerCustomer || 1)
  );
  const restoresPerCustomerPerMonth = Math.max(
    0,
    Number(params.restoresPerCustomerPerMonth ?? 2) || 0
  );

  // Versioned object + latest pointer copy
  const estimatedStorageBytes =
    customerCount * avgEncryptedBytes * (retainedVersionsPerCustomer + 1);
  const estimatedStorageGB = estimatedStorageBytes / 1_000_000_000;

  // Each backup performs 2 PUTs (versioned + latest); occasional LIST cleanup
  const estimatedClassAOperations = Math.ceil(
    customerCount * backupsPerCustomerPerDay * 30 * 2
  );
  // Each backup verifies via HEAD + GET; plus periodic restores
  const estimatedClassBOperations = Math.ceil(
    customerCount * (backupsPerCustomerPerDay * 30 * 2 + restoresPerCustomerPerMonth)
  );

  // Published Cloudflare R2 Standard rates (assumption; verify before billing):
  const storageUsdPerGBMonth = 0.015;
  const classAUsdPerMillion = 4.5;
  const classBUsdPerMillion = 0.36;

  const estimatedStorageUsdPerMonth = roundUsd(estimatedStorageGB * storageUsdPerGBMonth);
  const estimatedClassAUsdPerMonth = roundUsd(
    (estimatedClassAOperations / 1_000_000) * classAUsdPerMillion
  );
  const estimatedClassBUsdPerMonth = roundUsd(
    (estimatedClassBOperations / 1_000_000) * classBUsdPerMillion
  );

  return {
    customerCount,
    avgEncryptedBytes,
    backupsPerCustomerPerDay,
    retainedVersionsPerCustomer,
    restoresPerCustomerPerMonth,
    estimatedStorageBytes,
    estimatedStorageGB: Number(estimatedStorageGB.toFixed(6)),
    estimatedClassAOperations,
    estimatedClassBOperations,
    estimatedStorageUsdPerMonth,
    estimatedClassAUsdPerMonth,
    estimatedClassBUsdPerMonth,
    estimatedTotalUsdPerMonth: roundUsd(
      estimatedStorageUsdPerMonth + estimatedClassAUsdPerMonth + estimatedClassBUsdPerMonth
    ),
    pricingAssumptions: {
      storageUsdPerGBMonth,
      classAUsdPerMillion,
      classBUsdPerMillion,
      note: 'Gross usage estimate based on published Cloudflare R2 Standard rates ($0.015/GB-mo storage, $4.50/M Class A ops, $0.36/M Class B ops, $0 egress). Verify current Cloudflare pricing before production scaling.',
    },
  };
}

function roundUsd(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}
