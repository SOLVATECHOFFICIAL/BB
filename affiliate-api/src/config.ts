import crypto from 'node:crypto';
import dotenv from 'dotenv';

dotenv.config();

export const COMMISSION_RATE_BPS = 1500; // 15%
export const DEFAULT_MIN_WITHDRAWAL_MINOR = 500_000; // ₦5,000 in kobo
export const DEFAULT_CURRENCY = 'NGN';
export const REFERRAL_CONFIRM_TTL_MS = 15 * 60_000; // 15 minutes
export const RESERVATION_CONFIRM_WINDOW_MS = 20 * 60_000; // 20 minutes
export const RESERVATION_RETAIN_MS = 14 * 24 * 60 * 60_000; // 14 days durable retention
export const HMAC_MAX_SKEW_MS = 5 * 60_000; // ±5 minutes
export const NONCE_TTL_MS = 10 * 60_000; // 10 minutes
export const DEFAULT_RECONCILE_INTERVAL_MS = 10 * 60_000; // 10 minutes
export const DEFAULT_SUPER_ADMIN_EMAIL = 'solvatechofficial@gmail.com';
export const JSON_BODY_LIMIT = '64kb';

export interface AppConfig {
  nodeEnv: string;
  isProduction: boolean;
  port: number;
  mongoUri: string;
  mongoDbName: string;
  firebaseProjectId: string;
  phantomBaseUrl: string;
  allowedOrigins: string[];
  affiliateInternalSecret: string;
  phantomInternalSecret: string;
  referralTokenSecret: string;
  hashSalt: string;
  superAdminEmail: string;
  reconcileIntervalMs: number;
  reconcileEnabled: boolean;
}

function parseAllowedOrigins(raw: string): string[] {
  return raw
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter((o) => {
      if (!o || o === '*') return false;
      try {
        const parsed = new URL(o);
        return parsed.protocol === 'https:' || parsed.protocol === 'http:';
      } catch {
        return false;
      }
    });
}

function normalizeBaseUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  const parsed = new URL(trimmed);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('PHANTOM_BASE_URL must use http:// or https://');
  }
  return trimmed;
}

function readSecret(name: string, isProduction: boolean): string {
  const value = String(process.env[name] ?? '').trim();
  if (value.length >= 32) return value;
  if (isProduction) {
    throw new Error(`${name} must be configured with at least 32 characters in production.`);
  }
  if (value.length > 0) {
    return value;
  }
  // Ephemeral in-memory fallback strictly for non-production local execution.
  return crypto.randomBytes(32).toString('hex');
}

export function loadConfig(): AppConfig {
  const nodeEnv = String(process.env.NODE_ENV ?? 'development').trim();
  const isProduction = nodeEnv === 'production';
  const portRaw = Number(process.env.PORT ?? 4000);
  const port = Number.isInteger(portRaw) && portRaw > 0 && portRaw < 65536 ? portRaw : 4000;

  const mongoUri = String(process.env.AFFILIATE_MONGODB_URI ?? '').trim();
  const mongoDbName = String(process.env.AFFILIATE_MONGODB_DB ?? 'phantom_affiliate').trim();
  const firebaseProjectId = String(process.env.FIREBASE_PROJECT_ID ?? '').trim();
  const phantomBaseUrlRaw = String(process.env.PHANTOM_BASE_URL ?? '').trim();
  const phantomBaseUrl = phantomBaseUrlRaw ? normalizeBaseUrl(phantomBaseUrlRaw) : '';
  const allowedOrigins = parseAllowedOrigins(String(process.env.ALLOWED_ORIGINS ?? ''));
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

  if (isProduction) {
    if (!mongoUri) {
      throw new Error('AFFILIATE_MONGODB_URI is required in production.');
    }
    if (!firebaseProjectId) {
      throw new Error('FIREBASE_PROJECT_ID is required in production.');
    }
    if (allowedOrigins.length === 0) {
      throw new Error('ALLOWED_ORIGINS must specify at least one explicit origin in production.');
    }
    if (!superAdminEmail || !superAdminEmail.includes('@')) {
      throw new Error('SUPER_ADMIN_EMAIL must be a valid email address.');
    }
  }

  return {
    nodeEnv,
    isProduction,
    port,
    mongoUri,
    mongoDbName,
    firebaseProjectId,
    phantomBaseUrl,
    allowedOrigins,
    affiliateInternalSecret: readSecret('AFFILIATE_INTERNAL_SECRET', isProduction),
    phantomInternalSecret: readSecret('PHANTOM_INTERNAL_SECRET', isProduction),
    referralTokenSecret: readSecret('REFERRAL_TOKEN_SECRET', isProduction),
    hashSalt: readSecret('HASH_SALT', isProduction),
    superAdminEmail,
    reconcileIntervalMs,
    reconcileEnabled,
  };
}
