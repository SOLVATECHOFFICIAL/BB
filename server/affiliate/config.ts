import crypto from 'node:crypto';

export const COMMISSION_RATE_BPS = 1500; // 15%
export const DEFAULT_MIN_WITHDRAWAL_MINOR = 500_000; // ₦5,000 in kobo
export const DEFAULT_CURRENCY = 'NGN';
export const REFERRAL_CONFIRM_TTL_MS = 15 * 60_000; // 15 minutes
export const RESERVATION_CONFIRM_WINDOW_MS = 20 * 60_000; // 20 minutes
export const RESERVATION_RETAIN_MS = 14 * 24 * 60 * 60_000; // 14 days durable retention
export const DEFAULT_RECONCILE_INTERVAL_MS = 10 * 60_000; // 10 minutes
export const DEFAULT_SUPER_ADMIN_EMAIL = 'solvatechofficial@gmail.com';

export interface AffiliateModuleConfig {
  isProduction: boolean;
  superAdminEmail: string;
  referralTokenSecret: string;
  hashSalt: string;
  /** True when required secrets are explicitly present (or ephemeral in non-production). */
  secretsReady: boolean;
  /** Human-readable list of missing required secrets (names only, never values). */
  missingSecrets: string[];
  reconcileEnabled: boolean;
  reconcileIntervalMs: number;
}

function readSecretWithStatus(
  envNames: string[],
  isProduction: boolean,
  missing: string[]
): string {
  for (const name of envNames) {
    const value = String(process.env[name] ?? '').trim();
    if (value.length >= 16) {
      return value;
    }
  }
  if (isProduction) {
    missing.push(envNames[0]);
    return '';
  }
  // Ephemeral in-memory fallback strictly for non-production local/test runs.
  return crypto.randomBytes(32).toString('hex');
}

export function loadAffiliateConfig(): AffiliateModuleConfig {
  const isProduction = String(process.env.NODE_ENV ?? 'development').trim() === 'production';
  const missingSecrets: string[] = [];

  const referralTokenSecret = readSecretWithStatus(
    ['REFERRAL_TOKEN_SECRET'],
    isProduction,
    missingSecrets
  );
  const hashSalt = readSecretWithStatus(
    ['AFFILIATE_HASH_SALT', 'HASH_SALT'],
    isProduction,
    missingSecrets
  );

  const superAdminEmail = String(process.env.SUPER_ADMIN_EMAIL ?? DEFAULT_SUPER_ADMIN_EMAIL)
    .trim()
    .toLowerCase();

  const reconcileIntervalRaw = Number(
    process.env.RECONCILE_INTERVAL_MS ?? DEFAULT_RECONCILE_INTERVAL_MS
  );
  const reconcileIntervalMs =
    Number.isFinite(reconcileIntervalRaw) && reconcileIntervalRaw >= 30_000
      ? Math.floor(reconcileIntervalRaw)
      : DEFAULT_RECONCILE_INTERVAL_MS;

  const reconcileEnabled =
    String(process.env.RECONCILE_ENABLED ?? 'true').trim().toLowerCase() !== 'false';

  return {
    isProduction,
    superAdminEmail: superAdminEmail && superAdminEmail.includes('@')
      ? superAdminEmail
      : DEFAULT_SUPER_ADMIN_EMAIL,
    referralTokenSecret,
    hashSalt,
    secretsReady: missingSecrets.length === 0,
    missingSecrets,
    reconcileEnabled,
    reconcileIntervalMs,
  };
}
