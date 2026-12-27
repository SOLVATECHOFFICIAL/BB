import {
  cert,
  getApps,
  initializeApp,
  type App,
  type ServiceAccount,
} from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';
import { FieldValue, getFirestore, type Firestore } from 'firebase-admin/firestore';
import { getMessaging, type Messaging } from 'firebase-admin/messaging';
import crypto from 'node:crypto';
import fs from 'node:fs';
import type { NextFunction, Request, Response } from 'express';
import {
  normalizeFullNameKey,
  normalizePhoneToE164,
  validateRegistrationInput,
  type RegistrationInput,
} from '../src/utils/phoneAuth.ts';
import {
  deleteUserMongoState,
  mongoDeleteCollectionDoc,
  mongoUpsertCollectionDoc,
} from './mongoAppStateStore.ts';
import {
  ensureCustomerAffiliateEventsAckedBeforeDelete,
  finalizeReferralWithAffiliate,
  isAffiliateDispatchAvailable,
  purgeDeletedCustomerFromAffiliate,
  releaseReferralWithAffiliate,
  reserveReferralWithAffiliate,
} from './affiliateEventClient.ts';

function sanitizeProjectId(raw?: string | null): string {
  const cleaned = String(raw ?? '')
    .trim()
    .replace(/\.+$/, '')
    .trim();
  return cleaned || 'phantom-platform-2026';
}

const FIREBASE_PROJECT_ID = sanitizeProjectId(process.env.FIREBASE_PROJECT_ID);

/** Exclusive official Super Admin identity enforced server-side. */
export const SUPER_ADMIN_EMAIL = 'solvatechofficial@gmail.com';

export function isSuperAdminEmail(email: string | null | undefined): boolean {
  return typeof email === 'string' && email.trim().toLowerCase() === SUPER_ADMIN_EMAIL;
}

export interface VerifiedRequestUser {
  uid: string;
  email: string | null;
  emailVerified: boolean;
  name: string | null;
}

export function isSuperAdminUser(user: VerifiedRequestUser | null | undefined): boolean {
  return Boolean(user && user.emailVerified && isSuperAdminEmail(user.email));
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      authUser?: VerifiedRequestUser;
    }
  }
}

let verifierApp: App | null = null;
let adminApp: App | null = null;
let adminDb: Firestore | null = null;
let adminMessaging: Messaging | null = null;
let adminConfigError: string | null = null;
let adminCredentialsSource: 'service_account_json' | 'application_default' | 'none' = 'none';
let adminInitErrorStage: 'none' | 'missing_env' | 'parse_error' | 'gac_missing_file' | 'project_mismatch' | 'init_error' = 'none';

function getVerifierApp(): App {
  if (verifierApp) return verifierApp;
  const existing = getApps().find((a) => a.name === 'phantom-token-verifier');
  if (existing) {
    verifierApp = existing;
    return verifierApp;
  }
  // Verifying Firebase ID tokens requires only projectId — no service account or IAM role
  verifierApp = initializeApp(
    { projectId: FIREBASE_PROJECT_ID },
    'phantom-token-verifier'
  );
  return verifierApp;
}

export type ParsedServiceAccount = ServiceAccount & {
  project_id?: string;
  private_key?: string;
  client_email?: string;
};

/**
 * Safely parses FIREBASE_SERVICE_ACCOUNT_JSON, tolerating accidental outer quotes,
 * double-encoded JSON strings, and escaped private_key newline sequences.
 */
export function parseServiceAccountEnv(raw: string): ParsedServiceAccount {
  let candidate = String(raw ?? '').trim();
  if (!candidate) {
    throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON is empty.');
  }

  // Strip accidental surrounding quotes from Railway/shell pasting
  if (
    (candidate.startsWith("'") && candidate.endsWith("'")) ||
    (candidate.startsWith('"') && candidate.endsWith('"') && !candidate.startsWith('"{'))
  ) {
    candidate = candidate.slice(1, -1).trim();
  }

  // Support base64-encoded service account JSON (common Railway env workaround)
  if (!candidate.startsWith('{') && !candidate.startsWith('"{') && /^[A-Za-z0-9+/=\s]+$/.test(candidate)) {
    try {
      const decoded = Buffer.from(candidate.replace(/\s+/g, ''), 'base64').toString('utf8').trim();
      if (decoded.startsWith('{')) {
        candidate = decoded;
      }
    } catch {
      // Fall through to normal JSON parse so exact error surfaces
    }
  }

  let parsed: unknown;
  let firstParseError = '';
  try {
    parsed = JSON.parse(candidate);
  } catch (err) {
    firstParseError = err instanceof Error ? err.message : 'Invalid JSON syntax';
    // Handle raw unescaped newlines pasted inside private_key in some env editors
    try {
      const repaired = candidate.replace(/\r?\n/g, '\\n');
      parsed = JSON.parse(repaired);
    } catch {
      const hints: string[] = [];
      if (!candidate.startsWith('{')) {
        hints.push('value must start with "{" (or be valid base64-encoded JSON)');
      } else if (!candidate.endsWith('}')) {
        hints.push('JSON appears truncated (missing closing "}")');
      }
      if (/,\s*[}\]]/.test(candidate)) {
        hints.push('contains a trailing comma before "}" or "]"');
      }
      if (/\\u(?![0-9a-fA-F]{4})/.test(candidate)) {
        hints.push('contains an invalid unicode escape sequence');
      }
      const posMatch = firstParseError.match(/position\s+(\d+)/i);
      if (posMatch) {
        hints.push(`syntax error near character offset ${posMatch[1]}`);
      }
      const detail =
        hints.length > 0
          ? hints.join('; ')
          : 'invalid JSON syntax — copy the exact single-line JSON file downloaded from Firebase Console';
      throw new Error(`Malformed JSON (${detail}).`);
    }
  }

  if (typeof parsed === 'string') {
    try {
      parsed = JSON.parse(parsed);
    } catch {
      throw new Error('Malformed double-encoded JSON string — paste the raw service account object without extra escaping.');
    }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Service account value must be a JSON object.');
  }

  const record = parsed as ParsedServiceAccount & { type?: string };
  if (typeof record.type === 'string' && record.type !== 'service_account') {
    throw new Error(`Unexpected credential type "${record.type}" — expected "service_account".`);
  }

  if (typeof record.private_key === 'string') {
    record.private_key = record.private_key
      .replace(/\\+n/g, '\n')
      .replace(/\r\n/g, '\n')
      .trim();
  }

  const missingFields: string[] = [];
  if (!(record.project_id || record.projectId)) missingFields.push('project_id');
  if (!(record.client_email || record.clientEmail)) missingFields.push('client_email');
  if (!(record.private_key || record.privateKey)) missingFields.push('private_key');
  if (missingFields.length > 0) {
    throw new Error(`Service account JSON is missing required field(s): ${missingFields.join(', ')}.`);
  }

  const effectiveKey = record.private_key || record.privateKey || '';
  if (
    typeof effectiveKey !== 'string' ||
    !effectiveKey.includes('BEGIN PRIVATE KEY') ||
    !effectiveKey.includes('END PRIVATE KEY')
  ) {
    throw new Error(
      'Service account private_key is missing standard BEGIN/END PRIVATE KEY PEM boundaries.'
    );
  }

  return record;
}

function getEffectiveProjectId(): string {
  return sanitizeProjectId(process.env.FIREBASE_PROJECT_ID);
}

function initAdminResources(): void {
  if (adminApp && adminDb) return;

  const expectedProjectId = getEffectiveProjectId();
  const existing = getApps().find((a) => a.name === 'phantom-admin-sdk');
  if (existing) {
    adminApp = existing;
    adminDb = getFirestore(adminApp);
    adminMessaging = getMessaging(adminApp);
    adminConfigError = null;
    adminInitErrorStage = 'none';
    if (adminCredentialsSource === 'none') {
      adminCredentialsSource = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim()
        ? 'service_account_json'
        : process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim()
        ? 'application_default'
        : 'none';
    }
    return;
  }

  const rawServiceAccount = (
    process.env.FIREBASE_SERVICE_ACCOUNT_JSON ||
    process.env.FIREBASE_SERVICE_ACCOUNT ||
    ''
  ).trim();
  const gacPath = process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim();

  if (rawServiceAccount) {
    let rawParsed: ParsedServiceAccount;
    try {
      rawParsed = parseServiceAccountEnv(rawServiceAccount);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Invalid JSON';
      adminCredentialsSource = 'service_account_json';
      adminInitErrorStage = 'parse_error';
      adminConfigError = `FIREBASE_SERVICE_ACCOUNT_JSON could not be parsed (${msg.slice(0, 140)}).`;
      return;
    }

    try {
      const effectiveProjectId = sanitizeProjectId(
        rawParsed.project_id || rawParsed.projectId || expectedProjectId
      );
      adminApp = initializeApp(
        {
          credential: cert(rawParsed),
          projectId: effectiveProjectId,
        },
        'phantom-admin-sdk'
      );
      adminDb = getFirestore(adminApp);
      adminMessaging = getMessaging(adminApp);
      adminCredentialsSource = 'service_account_json';
      if (effectiveProjectId !== expectedProjectId) {
        adminInitErrorStage = 'project_mismatch';
        adminConfigError = `Service account project_id (${effectiveProjectId}) does not match FIREBASE_PROJECT_ID (${expectedProjectId}).`;
      } else {
        adminInitErrorStage = 'none';
        adminConfigError = null;
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Initialization failed';
      adminCredentialsSource = 'service_account_json';
      adminInitErrorStage = 'init_error';
      adminConfigError = `FIREBASE_SERVICE_ACCOUNT_JSON could not initialize Firebase Admin (${msg.slice(0, 140)}).`;
    }
    return;
  }

  if (gacPath) {
    if (!fs.existsSync(gacPath)) {
      adminCredentialsSource = 'application_default';
      adminInitErrorStage = 'gac_missing_file';
      adminConfigError =
        'GOOGLE_APPLICATION_CREDENTIALS points to a file that does not exist on this server.';
      return;
    }
    try {
      adminApp = initializeApp(
        { projectId: expectedProjectId },
        'phantom-admin-sdk'
      );
      adminDb = getFirestore(adminApp);
      adminMessaging = getMessaging(adminApp);
      adminCredentialsSource = 'application_default';
      adminInitErrorStage = 'none';
      adminConfigError = null;
    } catch {
      adminCredentialsSource = 'application_default';
      adminInitErrorStage = 'init_error';
      adminConfigError =
        'GOOGLE_APPLICATION_CREDENTIALS is set but Firebase Admin could not initialize.';
    }
    return;
  }

  adminCredentialsSource = 'none';
  adminInitErrorStage = 'missing_env';
  adminConfigError =
    'Server Firebase Admin credentials are not configured. Set FIREBASE_SERVICE_ACCOUNT_JSON or GOOGLE_APPLICATION_CREDENTIALS in your server environment.';
}

export function getAuthHealth() {
  initAdminResources();
  const expectedProjectId = getEffectiveProjectId();
  const activeProjectId =
    (adminApp?.options?.projectId as string | undefined) || expectedProjectId;
  const rawEnv = (
    process.env.FIREBASE_SERVICE_ACCOUNT_JSON ||
    process.env.FIREBASE_SERVICE_ACCOUNT ||
    ''
  ).trim();
  const gacEnvPresent = Boolean(process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim());
  let keyPresence = {
    projectIdPresent: false,
    clientEmailPresent: false,
    privateKeyPemValid: false,
  };
  if (rawEnv) {
    try {
      const parsed = parseServiceAccountEnv(rawEnv);
      keyPresence = {
        projectIdPresent: Boolean(parsed.project_id || parsed.projectId),
        clientEmailPresent: Boolean(parsed.client_email || parsed.clientEmail),
        privateKeyPemValid: Boolean(
          (parsed.private_key || parsed.privateKey || '').includes('BEGIN PRIVATE KEY')
        ),
      };
    } catch {
      // Safe: never log or return raw credential strings
    }
  }
  return {
    projectId: activeProjectId,
    expectedProjectId,
    projectMatches: activeProjectId === expectedProjectId,
    databaseId: '(default)',
    tokenVerificationReady: true,
    adminConfigured: Boolean(adminApp && adminDb),
    credentialsSource: adminCredentialsSource,
    errorStage: adminInitErrorStage,
    adminStatusMessage: adminConfigError,
    diagnostics: {
      serviceAccountEnvPresent: Boolean(rawEnv),
      gacEnvPresent,
      ...keyPresence,
    },
  };
}

let mongoCutoverIsActive: (() => boolean) | null = null;
let mongoCutoverGetDb: ((rawDb: Firestore | null) => Firestore) | null = null;

/**
 * Registers the MongoDB post-swap router so `getAdminFirestore()` serves all moved
 * operational collections exclusively from MongoDB with zero Firestore calls.
 */
export function registerMongoCutoverResolver(
  isActive: () => boolean,
  getRoutedDb: (rawDb: Firestore | null) => Firestore
): void {
  mongoCutoverIsActive = isActive;
  mongoCutoverGetDb = getRoutedDb;
}

/**
 * Always returns the raw Firebase Admin Firestore instance (used only for the
 * one-time Swap migration tool, connectivity probes, and auth identity locks).
 */
export function getRawAdminFirestore(): Firestore | null {
  initAdminResources();
  return adminDb;
}

export function getAdminFirestore(): Firestore | null {
  initAdminResources();
  if (mongoCutoverIsActive && mongoCutoverGetDb && mongoCutoverIsActive()) {
    return mongoCutoverGetDb(adminDb);
  }
  return adminDb;
}

export function getAdminMessaging(): Messaging | null {
  initAdminResources();
  return adminMessaging;
}

/**
 * Performs a safe, bounded live Firestore connectivity check without exposing
 * credentials, private keys, emails, tokens, or JSON secrets.
 */
export async function probeFirestoreConnectivity(timeoutMs = 4000): Promise<{
  reachable: boolean;
  error: string | null;
  latencyMs: number | null;
}> {
  const db = getRawAdminFirestore();
  if (!db) {
    return {
      reachable: false,
      error: adminConfigError || 'Firebase Admin is not initialized.',
      latencyMs: null,
    };
  }
  const started = Date.now();
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    const probe = db.collection('appConfig').doc('paymentDetails').get();
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('Firestore connectivity probe timed out.')), timeoutMs);
      if (typeof timer.unref === 'function') timer.unref();
    });
    await Promise.race([probe, timeout]);
    return {
      reachable: true,
      error: null,
      latencyMs: Date.now() - started,
    };
  } catch (err) {
    const raw = err instanceof Error ? err.message : 'Firestore probe failed.';
    return {
      reachable: false,
      error: raw.slice(0, 180),
      latencyMs: Date.now() - started,
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

const ADMIN_ROLE_CACHE_TTL_MS = 24 * 60 * 60_000;
const ADMIN_ROLE_CACHE_MAX_ENTRIES = 500;
const adminRoleCache = new Map<string, { isAdmin: boolean; cachedAt: number }>();
const confirmedSuperAdminAnchors = new Set<string>();

export function invalidateAdminRoleCache(uid?: string): void {
  if (uid) {
    adminRoleCache.delete(uid);
  } else {
    adminRoleCache.clear();
  }
}

async function ensureSuperAdminAnchorIfEligible(
  authUser: VerifiedRequestUser | null | undefined
): Promise<boolean> {
  if (!authUser || !isSuperAdminUser(authUser)) return false;
  if (confirmedSuperAdminAnchors.has(authUser.uid)) return true;
  const db = getAdminFirestore();
  if (!db) return true;
  try {
    const adminRef = db.collection('admins').doc(authUser.uid);
    const snap = await adminRef.get();
    if (!snap.exists) {
      const adminPayload = {
        uid: authUser.uid,
        email: SUPER_ADMIN_EMAIL,
        role: 'super_admin',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      await adminRef.set(
        {
          ...adminPayload,
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
      if (mongoCutoverIsActive?.()) {
        void mongoUpsertCollectionDoc('fs_admins_mirror', authUser.uid, adminPayload).catch(
          () => undefined
        );
      }
    }
    confirmedSuperAdminAnchors.add(authUser.uid);
  } catch {
    // Non-fatal: verified Firebase ID token still satisfies backend Super Admin check
  }
  return true;
}

export async function isUserAdmin(
  uid: string,
  authUser?: VerifiedRequestUser | null
): Promise<boolean> {
  if (authUser && authUser.uid === uid && isSuperAdminUser(authUser)) {
    await ensureSuperAdminAnchorIfEligible(authUser);
    return true;
  }
  if (!uid) return false;
  const cached = adminRoleCache.get(uid);
  if (cached && Date.now() - cached.cachedAt < ADMIN_ROLE_CACHE_TTL_MS) {
    return cached.isAdmin;
  }
  const db = getAdminFirestore();
  if (!db) return false;
  try {
    const snap = await db.collection('admins').doc(uid).get();
    let result = snap.exists;
    if (!result && (!authUser?.email || !authUser.email.trim()) && adminApp) {
      // Background boot auto-reconnect runs without an HTTP ID token (email is empty).
      // Verify directly against Firebase Auth so Super Admin auto-reconnects even if the
      // admins/{uid} anchor doc hasn't been written yet.
      try {
        const fbUser = await getAuth(adminApp).getUser(uid);
        if (fbUser.emailVerified && isSuperAdminEmail(fbUser.email)) {
          result = true;
          await ensureSuperAdminAnchorIfEligible({
            uid,
            email: fbUser.email ?? null,
            emailVerified: true,
            name: fbUser.displayName ?? null,
          });
        }
      } catch {
        // Non-fatal: fall through to cached/false
      }
    }
    if (adminRoleCache.size >= ADMIN_ROLE_CACHE_MAX_ENTRIES) {
      const oldest = adminRoleCache.keys().next().value;
      if (oldest) adminRoleCache.delete(oldest);
    }
    adminRoleCache.set(uid, { isAdmin: result, cachedAt: Date.now() });
    return result;
  } catch {
    return cached ? cached.isAdmin : false;
  }
}

export async function requireAdminUser(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  if (!req.authUser || !req.authUser.emailVerified) {
    res.status(401).json({ error: 'Verified authentication required.', code: 'AUTH_REQUIRED' });
    return;
  }
  const db = getAdminFirestore();
  if (!db) {
    res.status(503).json({
      error:
        'Firebase Admin credentials are not configured on the server. Configure FIREBASE_SERVICE_ACCOUNT_JSON or GOOGLE_APPLICATION_CREDENTIALS.',
      code: 'ADMIN_NOT_CONFIGURED',
    });
    return;
  }
  const admin = await isUserAdmin(req.authUser.uid, req.authUser);
  if (!admin) {
    res.status(403).json({
      error: 'Administrator authorization required.',
      code: 'ADMIN_REQUIRED',
    });
    return;
  }
  next();
}

export async function requireSuperAdminUser(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  if (!req.authUser || !req.authUser.emailVerified) {
    res.status(401).json({ error: 'Verified authentication required.', code: 'AUTH_REQUIRED' });
    return;
  }
  const db = getAdminFirestore();
  if (!db) {
    res.status(503).json({
      error:
        'Firebase Admin credentials are not configured on the server. Configure FIREBASE_SERVICE_ACCOUNT_JSON or GOOGLE_APPLICATION_CREDENTIALS.',
      code: 'ADMIN_NOT_CONFIGURED',
    });
    return;
  }
  if (!isSuperAdminUser(req.authUser)) {
    res.status(403).json({
      error: 'Super Admin authorization required.',
      code: 'SUPER_ADMIN_REQUIRED',
    });
    return;
  }
  await ensureSuperAdminAnchorIfEligible(req.authUser);
  next();
}

export async function verifyIdTokenString(
  rawToken: string
): Promise<DecodedIdToken | null> {
  return verifyIdTokenWithRevocation(rawToken, false);
}

/**
 * Verifies a Firebase ID token reusing PHANTOM's existing Firebase Admin SDK instances.
 * When `checkRevoked` is true, revocation checks run through `adminApp` (credentials
 * already configured) so revoked write sessions are rejected immediately; falls back
 * to `getVerifierApp()` when Admin credentials are not configured on the server.
 */
export async function verifyIdTokenWithRevocation(
  rawToken: string,
  checkRevoked: boolean
): Promise<DecodedIdToken | null> {
  const token = rawToken.trim();
  if (!token) return null;
  try {
    if (checkRevoked) {
      initAdminResources();
      if (adminApp && adminCredentialsSource !== 'none') {
        return await getAuth(adminApp).verifyIdToken(token, true);
      }
    }
    const auth = getAuth(getVerifierApp());
    return await auth.verifyIdToken(token, false);
  } catch {
    return null;
  }
}

export async function verifyBearerHeader(
  headerValue: string | undefined
): Promise<{ ok: true; decoded: DecodedIdToken } | { ok: false; status: number; error: string; code: string }> {
  if (!headerValue || !headerValue.startsWith('Bearer ')) {
    return {
      ok: false,
      status: 401,
      code: 'AUTH_REQUIRED',
      error: 'Authentication required. Please sign in to PHANTOM.',
    };
  }

  const token = headerValue.slice('Bearer '.length).trim();
  if (!token) {
    return {
      ok: false,
      status: 401,
      code: 'AUTH_REQUIRED',
      error: 'Authentication token missing. Please sign in again.',
    };
  }

  const decoded = await verifyIdTokenString(token);
  if (!decoded) {
    return {
      ok: false,
      status: 401,
      code: 'INVALID_TOKEN',
      error: 'Your session expired or is invalid. Please sign in again.',
    };
  }

  return { ok: true, decoded };
}

const AUTH_EMAIL_VERIFIED_TRUE_TTL_MS = 10 * 60_000;
const AUTH_EMAIL_VERIFIED_FALSE_TTL_MS = 10_000;
const AUTH_EMAIL_VERIFIED_CACHE_MAX = 500;
const authEmailVerifiedCache = new Map<string, { verified: boolean; expiresAtMs: number }>();

/**
 * Authoritatively checks Firebase Auth directly when a client sends a stale ID token
 * whose JWT claim still has `email_verified: false` (e.g., right after verifying email
 * before forcing a token refresh). Fails closed if Admin credentials are absent,
 * the account is disabled, or the lookup errors.
 */
async function confirmEmailVerifiedWithFirebaseAdmin(uid: string): Promise<boolean> {
  if (!uid) return false;
  const now = Date.now();
  const cached = authEmailVerifiedCache.get(uid);
  if (cached && cached.expiresAtMs > now) {
    return cached.verified;
  }
  initAdminResources();
  if (!adminApp || adminCredentialsSource === 'none') {
    return false;
  }
  try {
    const fbUser = await getAuth(adminApp).getUser(uid);
    const verified = Boolean(fbUser.emailVerified && !fbUser.disabled);
    if (authEmailVerifiedCache.size >= AUTH_EMAIL_VERIFIED_CACHE_MAX) {
      const oldest = authEmailVerifiedCache.keys().next().value;
      if (oldest) authEmailVerifiedCache.delete(oldest);
    }
    authEmailVerifiedCache.set(uid, {
      verified,
      expiresAtMs:
        now + (verified ? AUTH_EMAIL_VERIFIED_TRUE_TTL_MS : AUTH_EMAIL_VERIFIED_FALSE_TTL_MS),
    });
    return verified;
  } catch {
    return false;
  }
}

export async function resolveEffectiveEmailVerified(
  decoded: Pick<DecodedIdToken, 'uid' | 'email_verified'>
): Promise<boolean> {
  if (decoded.email_verified === true) return true;
  return confirmEmailVerifiedWithFirebaseAdmin(decoded.uid);
}

export async function requireAuthenticatedUser(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  const result = await verifyBearerHeader(req.headers.authorization);
  if (!result.ok) {
    res.status(result.status).json({ error: result.error, code: result.code });
    return;
  }

  const emailVerified = await resolveEffectiveEmailVerified(result.decoded);
  req.authUser = {
    uid: result.decoded.uid,
    email: result.decoded.email ?? null,
    emailVerified,
    name: typeof result.decoded.name === 'string' ? result.decoded.name : null,
  };
  next();
}

export async function requireVerifiedUser(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  const result = await verifyBearerHeader(req.headers.authorization);
  if (!result.ok) {
    res.status(result.status).json({ error: result.error, code: result.code });
    return;
  }

  const emailVerified = await resolveEffectiveEmailVerified(result.decoded);
  if (!emailVerified) {
    res.status(403).json({
      error: 'Please verify your email address before accessing PHANTOM.',
      code: 'EMAIL_NOT_VERIFIED',
    });
    return;
  }

  req.authUser = {
    uid: result.decoded.uid,
    email: result.decoded.email ?? null,
    emailVerified: true,
    name: typeof result.decoded.name === 'string' ? result.decoded.name : null,
  };
  next();
}

export class RegistrationHttpError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export interface RegisteredCustomerProfile {
  uid: string;
  fullName: string;
  email: string;
  phoneNumber: string;
  phoneNumberNormalized: string;
  role: 'customer' | 'admin';
  isSuperAdmin?: boolean;
  accountStatus: 'active' | 'pending_verification' | 'suspended';
  suspensionReason?: string | null;
}

/**
 * Registers a customer atomically on the trusted backend:
 * 1. Validates all inputs & normalizes phone to strict E.164.
 * 2. Requires Firebase Admin credentials (fails closed 503 if unconfigured).
 * 3. Rejects duplicate E.164 phone numbers via server-only phoneRegistry/{e164}.
 * 4. Creates the Firebase Auth account and Firestore user profile in one flow,
 *    rolling back the Auth account if the Firestore transaction fails.
 */
export type RegistrationStage =
  | 'firestore_phone_check'
  | 'auth_create_user'
  | 'firestore_transaction';

export function classifyRegistrationError(
  err: unknown,
  stage: RegistrationStage
): { status: number; code: string; message: string; logCode: string; logMessage: string } {
  const logCode =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code ?? '').trim()
      : '';
  const rawMessage = err instanceof Error ? err.message : String(err ?? '');
  const logMessage = rawMessage.replace(/\s+/g, ' ').trim().slice(0, 240);
  const combined = `${logCode} ${logMessage}`;

  if (logCode === 'auth/email-already-exists' || logCode === 'auth/email-already-in-use') {
    return {
      status: 409,
      code: 'EMAIL_ALREADY_IN_USE',
      message: 'An account with this email address already exists.',
      logCode,
      logMessage,
    };
  }
  if (logCode === 'auth/phone-number-already-exists') {
    return {
      status: 409,
      code: 'PHONE_ALREADY_IN_USE',
      message: 'This phone number is already registered with another PHANTOM account.',
      logCode,
      logMessage,
    };
  }
  if (logCode === 'auth/invalid-password') {
    return {
      status: 400,
      code: 'INVALID_PASSWORD',
      message: 'Password must be at least 8 characters and include letters and numbers.',
      logCode,
      logMessage,
    };
  }
  if (logCode === 'auth/invalid-email') {
    return {
      status: 400,
      code: 'INVALID_EMAIL',
      message: 'Enter a valid email address.',
      logCode,
      logMessage,
    };
  }
  if (logCode === 'auth/operation-not-allowed') {
    return {
      status: 503,
      code: 'EMAIL_PROVIDER_DISABLED',
      message:
        'Email/Password sign-in is disabled in Firebase Console. Enable it under Authentication → Sign-in method.',
      logCode,
      logMessage,
    };
  }
  if (logCode === 'auth/configuration-not-found') {
    return {
      status: 503,
      code: 'AUTH_NOT_INITIALIZED',
      message:
        'Firebase Authentication is not initialized for this project. Open Firebase Console → Authentication → Get started and enable Email/Password.',
      logCode,
      logMessage,
    };
  }
  if (logCode === 'auth/insufficient-permission') {
    return {
      status: 503,
      code: 'AUTH_PERMISSION_DENIED',
      message:
        'Server service account lacks Firebase Auth Admin permission (roles/firebaseauth.admin) to create customer accounts.',
      logCode,
      logMessage,
    };
  }
  if (logCode === 'auth/project-not-found') {
    return {
      status: 503,
      code: 'PROJECT_NOT_FOUND',
      message:
        'Firebase project could not be found. Check FIREBASE_PROJECT_ID and your service account project_id.',
      logCode,
      logMessage,
    };
  }
  if (logCode === '7' || /PERMISSION_DENIED|insufficient permissions/i.test(combined)) {
    return {
      status: 503,
      code: 'ADMIN_PERMISSION_DENIED',
      message:
        stage === 'auth_create_user'
          ? 'Service account lacks Firebase Auth permission (roles/firebaseauth.admin) on phantom-platform-2026.'
          : 'Service account lacks Firestore permission (roles/datastore.user) on phantom-platform-2026.',
      logCode,
      logMessage,
    };
  }
  if (logCode === '5' || /NOT_FOUND/i.test(logMessage)) {
    return {
      status: 503,
      code: 'FIRESTORE_NOT_FOUND',
      message:
        'Default Firestore database "(default)" was not found in phantom-platform-2026. Create it in Firebase Console → Firestore Database.',
      logCode,
      logMessage,
    };
  }
  if (logCode === '6' || /ALREADY_EXISTS/i.test(combined)) {
    return {
      status: 409,
      code: 'ACCOUNT_ALREADY_EXISTS',
      message: 'This phone number or account is already registered.',
      logCode,
      logMessage,
    };
  }
  if (/DECODER|PEM|ERR_OSSL|private_key/i.test(combined)) {
    return {
      status: 503,
      code: 'INVALID_PRIVATE_KEY',
      message:
        'FIREBASE_SERVICE_ACCOUNT_JSON private_key is malformed. Re-paste the full JSON key preserving newline escapes.',
      logCode,
      logMessage,
    };
  }
  if (
    logCode === '16' ||
    /invalid_grant|invalid_rapt|credential|UNAUTHENTICATED/i.test(combined)
  ) {
    return {
      status: 503,
      code: 'INVALID_ADMIN_CREDENTIALS',
      message:
        'Firebase Admin credentials were rejected. Re-check FIREBASE_SERVICE_ACCOUNT_JSON and make sure the key is active.',
      logCode,
      logMessage,
    };
  }
  if (
    logCode === '14' ||
    logCode === '4' ||
    logCode === 'auth/internal-error' ||
    /UNAVAILABLE|DEADLINE_EXCEEDED|ECONNRESET|ETIMEDOUT/i.test(combined)
  ) {
    return {
      status: 503,
      code: 'FIREBASE_UNAVAILABLE',
      message:
        'Firebase service is temporarily unavailable. Please wait a moment and try again.',
      logCode,
      logMessage,
    };
  }

  return {
    status: 500,
    code: 'REGISTRATION_FAILED',
    message: `Could not complete account registration (${stage}${logCode ? `: ${logCode}` : ''}). Please check server logs and try again.`,
    logCode,
    logMessage,
  };
}

export async function registerCustomerAccount(
  input: RegistrationInput & { referralConfirmationToken?: string }
): Promise<RegisteredCustomerProfile> {
  const validated = validateRegistrationInput(input);
  if (!validated.valid) {
    throw new RegistrationHttpError(400, 'INVALID_INPUT', validated.error);
  }
  const referralConfirmationToken =
    typeof input.referralConfirmationToken === 'string' &&
    input.referralConfirmationToken.trim().length > 0
      ? input.referralConfirmationToken.trim()
      : null;

  initAdminResources();
  if (!adminApp || !adminDb) {
    throw new RegistrationHttpError(
      503,
      'ADMIN_NOT_CONFIGURED',
      'Account registration requires Firebase Admin credentials on the server to enforce unique phone numbers. Configure FIREBASE_SERVICE_ACCOUNT_JSON or GOOGLE_APPLICATION_CREDENTIALS and try again.'
    );
  }

  const { fullName, email, phoneNumber, phoneNumberNormalized, password } = validated.data;
  const normalizedName = normalizeFullNameKey(fullName);
  const nameHash = crypto.createHash('sha256').update(normalizedName).digest('hex');
  const phoneDocRef = adminDb.collection('phoneRegistry').doc(phoneNumberNormalized);
  const nameDocRef = adminDb.collection('nameRegistry').doc(nameHash);

  const adminAuth = getAuth(adminApp);
  let createdUid: string | null = null;
  let referralReservationId: string | null = null;
  let registrationCommitted = false;
  let stage: RegistrationStage = 'firestore_phone_check';

  try {
    // Fast pre-check to avoid creating an Auth user when the phone or name is clearly taken
    const [existingPhone, existingName] = await Promise.all([
      phoneDocRef.get(),
      nameDocRef.get(),
    ]);
    if (existingPhone.exists) {
      throw new RegistrationHttpError(
        409,
        'PHONE_ALREADY_IN_USE',
        'This phone number is already registered with another PHANTOM account.'
      );
    }
    if (existingName.exists) {
      throw new RegistrationHttpError(
        409,
        'NAME_ALREADY_IN_USE',
        'This name is already taken. Please choose a different name.'
      );
    }

    if (referralConfirmationToken && isAffiliateDispatchAvailable()) {
      const reserved = await reserveReferralWithAffiliate({
        confirmationToken: referralConfirmationToken,
        email,
        phone: phoneNumberNormalized,
      });
      if (!reserved.ok) {
        throw new RegistrationHttpError(
          reserved.status >= 400 && reserved.status < 500 ? reserved.status : 503,
          'REFERRAL_RESERVATION_FAILED',
          reserved.error || 'Could not confirm referral code. Please retry or clear the referral code.'
        );
      }
      referralReservationId = reserved.reservationId;
    }

    stage = 'auth_create_user';
    const userRecord = await adminAuth.createUser({
      email,
      password,
      displayName: fullName,
      emailVerified: false,
      disabled: false,
    });
    createdUid = userRecord.uid;

    stage = 'firestore_transaction';
    const userDocRef = adminDb.collection('users').doc(createdUid);

    await adminDb.runTransaction(async (tx) => {
      const [lockedPhone, lockedName] = await Promise.all([
        tx.get(phoneDocRef),
        tx.get(nameDocRef),
      ]);
      if (lockedPhone.exists) {
        throw new RegistrationHttpError(
          409,
          'PHONE_ALREADY_IN_USE',
          'This phone number is already registered with another PHANTOM account.'
        );
      }
      if (lockedName.exists) {
        throw new RegistrationHttpError(
          409,
          'NAME_ALREADY_IN_USE',
          'This name is already taken. Please choose a different name.'
        );
      }

      const now = FieldValue.serverTimestamp();
      tx.create(phoneDocRef, {
        uid: createdUid,
        phoneNumberNormalized,
        createdAt: now,
      });

      tx.create(nameDocRef, {
        uid: createdUid,
        normalizedName,
        createdAt: now,
      });

      tx.create(userDocRef, {
        uid: createdUid,
        fullName,
        email,
        phoneNumber,
        phoneNumberNormalized,
        role: 'customer',
        accountStatus: 'pending_verification',
        createdAt: now,
        updatedAt: now,
      });
    });
    registrationCommitted = true;

    if (referralReservationId) {
      // Never delete or roll back a committed customer account if finalize fails — reconciler recovers it.
      try {
        await finalizeReferralWithAffiliate({
          reservationId: referralReservationId,
          customerUid: createdUid,
          email,
          phone: phoneNumberNormalized,
          finalizedVia: 'inline',
        });
      } catch (finalizeErr) {
        console.warn(
          `[auth/register] referral finalize deferred for reservation=${referralReservationId}:`,
          finalizeErr instanceof Error ? finalizeErr.message : 'unknown'
        );
      }
    }

    if (mongoCutoverIsActive?.()) {
      const nowIso = new Date().toISOString();
      void mongoUpsertCollectionDoc('fs_users_mirror', createdUid, {
        uid: createdUid,
        fullName,
        email,
        phoneNumber,
        phoneNumberNormalized,
        role: 'customer',
        accountStatus: 'pending_verification',
        createdAt: nowIso,
        updatedAt: nowIso,
      }).catch(() => undefined);
    }

    return {
      uid: createdUid,
      fullName,
      email,
      phoneNumber,
      phoneNumberNormalized,
      role: 'customer',
      accountStatus: 'pending_verification',
    };
  } catch (err) {
    // Release referral reservation only when registration failed before Firestore commit
    if (referralReservationId && !registrationCommitted) {
      await releaseReferralWithAffiliate({
        reservationId: referralReservationId,
        reason: err instanceof Error ? err.message.slice(0, 180) : 'registration_failed',
      }).catch(() => undefined);
    }
    // Roll back orphaned Firebase Auth user if the Firestore transaction failed
    if (createdUid && !registrationCommitted) {
      await adminAuth.deleteUser(createdUid).catch(() => {});
    }

    if (err instanceof RegistrationHttpError) {
      throw err;
    }

    const classified = classifyRegistrationError(err, stage);
    // Log as a single line so log collectors never truncate the diagnostic at "{"
    console.error(
      `[auth/register] failed: stage=${stage} code=${classified.logCode || 'unknown'} message=${classified.logMessage || 'none'}`
    );

    throw new RegistrationHttpError(classified.status, classified.code, classified.message);
  }
}

/**
 * Fetches the authenticated user's profile via Admin SDK when configured,
 * and promotes pending_verification -> active strictly once email_verified is true.
 */
export async function syncAndGetServerProfile(
  authUser: VerifiedRequestUser
): Promise<{ profile: RegisteredCustomerProfile | null; adminConfigured: boolean }> {
  initAdminResources();
  if (!adminApp || !adminDb) {
    return { profile: null, adminConfigured: false };
  }

  const isVerifiedSuperAdmin = isSuperAdminUser(authUser);
  if (isVerifiedSuperAdmin) {
    await ensureSuperAdminAnchorIfEligible(authUser);
  }

  const readDb = getAdminFirestore() || adminDb;
  const userRef = readDb.collection('users').doc(authUser.uid);
  const snap = await userRef.get();
  if (!snap.exists) {
    if (isVerifiedSuperAdmin) {
      return {
        adminConfigured: true,
        profile: {
          uid: authUser.uid,
          fullName: authUser.name || 'PHANTOM Super Admin',
          email: authUser.email || SUPER_ADMIN_EMAIL,
          phoneNumber: '',
          phoneNumberNormalized: '',
          role: 'admin',
          isSuperAdmin: true,
          accountStatus: 'active',
          suspensionReason: null,
        },
      };
    }
    return { profile: null, adminConfigured: true };
  }

  const data = snap.data() as Partial<RegisteredCustomerProfile>;
  let accountStatus = data.accountStatus || 'pending_verification';

  if (authUser.emailVerified && accountStatus === 'pending_verification') {
    await adminDb.collection('users').doc(authUser.uid).update({
      accountStatus: 'active',
      updatedAt: FieldValue.serverTimestamp(),
    });
    if (mongoCutoverIsActive?.()) {
      void mongoUpsertCollectionDoc('fs_users_mirror', authUser.uid, {
        ...(data as Record<string, unknown>),
        uid: authUser.uid,
        accountStatus: 'active',
        updatedAt: new Date().toISOString(),
      }).catch(() => undefined);
    }
    accountStatus = 'active';
  }

  // Re-verify trusted admin anchor doc OR cryptographically verified Super Admin email
  const adminSnap = isVerifiedSuperAdmin
    ? null
    : await readDb.collection('admins').doc(authUser.uid).get();
  const effectiveRole: 'customer' | 'admin' =
    isVerifiedSuperAdmin || adminSnap?.exists ? 'admin' : 'customer';

  return {
    adminConfigured: true,
    profile: {
      uid: authUser.uid,
      fullName: typeof data.fullName === 'string' ? data.fullName : authUser.name || '',
      email: typeof data.email === 'string' ? data.email : authUser.email || '',
      phoneNumber: typeof data.phoneNumber === 'string' ? data.phoneNumber : '',
      phoneNumberNormalized:
        typeof data.phoneNumberNormalized === 'string' ? data.phoneNumberNormalized : '',
      role: effectiveRole,
      isSuperAdmin: isVerifiedSuperAdmin,
      accountStatus: isVerifiedSuperAdmin ? 'active' : accountStatus,
      suspensionReason:
        !isVerifiedSuperAdmin &&
        accountStatus === 'suspended' &&
        typeof data.suspensionReason === 'string'
          ? data.suspensionReason
          : !isVerifiedSuperAdmin && accountStatus === 'suspended'
          ? 'Account suspended by administrator.'
          : null,
    },
  };
}

/**
 * Fetches a customer's permanent, immutable registered phone number strictly from
 * the trusted Firestore users/{uid} record.
 */
const PERMANENT_PHONE_CACHE_TTL_MS = 24 * 60 * 60_000;
const permanentPhoneCache = new Map<
  string,
  {
    adminConfigured: boolean;
    phoneNumber: string | null;
    phoneNumberNormalized: string | null;
    expiresAtMs: number;
  }
>();

export function invalidateCustomerPermanentPhoneCache(uid?: string): void {
  if (uid) permanentPhoneCache.delete(uid);
  else permanentPhoneCache.clear();
}

export async function getCustomerPermanentPhone(uid: string): Promise<{
  adminConfigured: boolean;
  phoneNumber: string | null;
  phoneNumberNormalized: string | null;
}> {
  initAdminResources();
  if (!adminApp || !adminDb) {
    return {
      adminConfigured: false,
      phoneNumber: null,
      phoneNumberNormalized: null,
    };
  }
  const now = Date.now();
  const cached = permanentPhoneCache.get(uid);
  if (cached && cached.expiresAtMs > now) {
    return {
      adminConfigured: cached.adminConfigured,
      phoneNumber: cached.phoneNumber,
      phoneNumberNormalized: cached.phoneNumberNormalized,
    };
  }
  const readDb = getAdminFirestore() || adminDb;
  const snap = await readDb.collection('users').doc(uid).get();
  const payload = !snap.exists
    ? {
        adminConfigured: true,
        phoneNumber: null,
        phoneNumberNormalized: null,
      }
    : (() => {
        const data = snap.data() as Record<string, unknown>;
        return {
          adminConfigured: true,
          phoneNumber:
            typeof data.phoneNumber === 'string' && data.phoneNumber.trim()
              ? data.phoneNumber.trim()
              : null,
          phoneNumberNormalized:
            typeof data.phoneNumberNormalized === 'string' && data.phoneNumberNormalized.trim()
              ? data.phoneNumberNormalized.trim()
              : null,
        };
      })();
  if (permanentPhoneCache.size >= 1000) {
    const firstKey = permanentPhoneCache.keys().next().value;
    if (firstKey !== undefined) permanentPhoneCache.delete(firstKey);
  }
  permanentPhoneCache.set(uid, { ...payload, expiresAtMs: now + PERMANENT_PHONE_CACHE_TTL_MS });
  return payload;
}

/**
 * Allows an administrator to change a customer's registered WhatsApp phone number.
 * Strictly normalizes (e.g. 090, 90, 234090, +234090 -> +23490...) and refuses
 * the change if another account already holds that normalized number.
 */
export async function changeCustomerPhoneByAdmin(params: {
  adminUser: VerifiedRequestUser;
  targetUid: string;
  rawPhone: string;
  countryDialCode?: string;
}): Promise<{
  uid: string;
  oldPhone: string | null;
  phoneNumber: string;
  phoneNumberNormalized: string;
}> {
  const cleanUid = String(params.targetUid ?? '').trim();
  if (!cleanUid || !/^[a-zA-Z0-9_-]{1,128}$/.test(cleanUid)) {
    throw new RegistrationHttpError(400, 'INVALID_UID', 'Select a valid customer account.');
  }

  const normalized = normalizePhoneToE164(params.rawPhone, params.countryDialCode);
  if (!normalized.valid) {
    throw new RegistrationHttpError(400, 'INVALID_PHONE', normalized.error);
  }

  initAdminResources();
  if (!adminApp || !adminDb) {
    throw new RegistrationHttpError(
      503,
      'ADMIN_NOT_CONFIGURED',
      'Firebase Admin credentials are not configured on the server.'
    );
  }

  const nextE164 = normalized.e164;
  const nextDisplay = normalized.display;
  const userRef = adminDb.collection('users').doc(cleanUid);
  const newPhoneRef = adminDb.collection('phoneRegistry').doc(nextE164);

  // Also scan users collection in case an older account predates phoneRegistry
  const duplicateUsersSnap = await adminDb
    .collection('users')
    .where('phoneNumberNormalized', '==', nextE164)
    .limit(5)
    .get();
  const conflictingUser = duplicateUsersSnap.docs.find((d) => d.id !== cleanUid);
  if (conflictingUser) {
    const other = conflictingUser.data() as Record<string, unknown>;
    const otherLabel =
      (typeof other.fullName === 'string' && other.fullName.trim()) ||
      (typeof other.email === 'string' && other.email.trim()) ||
      conflictingUser.id;
    throw new RegistrationHttpError(
      409,
      'PHONE_ALREADY_IN_USE',
      `Cannot change to ${nextE164} — someone already has this number (${otherLabel}).`
    );
  }

  const result = await adminDb.runTransaction(async (tx) => {
    const [userSnap, existingNewPhoneSnap] = await Promise.all([
      tx.get(userRef),
      tx.get(newPhoneRef),
    ]);
    if (!userSnap.exists) {
      throw new RegistrationHttpError(404, 'USER_NOT_FOUND', 'Customer profile not found.');
    }
    const userData = userSnap.data() as Record<string, unknown>;
    const oldPhone =
      typeof userData.phoneNumberNormalized === 'string' && userData.phoneNumberNormalized.trim()
        ? userData.phoneNumberNormalized.trim()
        : null;

    if (existingNewPhoneSnap.exists) {
      const regData = existingNewPhoneSnap.data() as Record<string, unknown>;
      const ownerUid = typeof regData.uid === 'string' ? regData.uid : '';
      if (ownerUid && ownerUid !== cleanUid) {
        const otherSnap = await tx.get(adminDb!.collection('users').doc(ownerUid));
        const otherData = otherSnap.exists ? (otherSnap.data() as Record<string, unknown>) : null;
        const otherLabel =
          (otherData && typeof otherData.fullName === 'string' && otherData.fullName.trim()) ||
          (otherData && typeof otherData.email === 'string' && otherData.email.trim()) ||
          ownerUid;
        throw new RegistrationHttpError(
          409,
          'PHONE_ALREADY_IN_USE',
          `Cannot change to ${nextE164} — someone already has this number (${otherLabel}).`
        );
      }
    }

    const now = FieldValue.serverTimestamp();
    if (oldPhone && oldPhone !== nextE164) {
      const oldPhoneRef = adminDb!.collection('phoneRegistry').doc(oldPhone);
      const oldPhoneSnap = await tx.get(oldPhoneRef);
      if (oldPhoneSnap.exists) {
        const oldData = oldPhoneSnap.data() as Record<string, unknown>;
        if (!oldData.uid || oldData.uid === cleanUid) {
          tx.delete(oldPhoneRef);
        }
      }
    }

    tx.set(
      newPhoneRef,
      {
        uid: cleanUid,
        phoneNumberNormalized: nextE164,
        updatedAt: now,
      },
      { merge: true }
    );

    tx.update(userRef, {
      phoneNumber: nextDisplay,
      phoneNumberNormalized: nextE164,
      updatedAt: now,
    });

    return { oldPhone };
  });

  const opDb = getAdminFirestore() || adminDb;
  if (mongoCutoverIsActive?.()) {
    const latestUserSnap = await adminDb.collection('users').doc(cleanUid).get().catch(() => null);
    if (latestUserSnap?.exists) {
      void mongoUpsertCollectionDoc('fs_users_mirror', cleanUid, {
        ...(latestUserSnap.data() as Record<string, unknown>),
        phoneNumber: nextDisplay,
        phoneNumberNormalized: nextE164,
        updatedAt: new Date().toISOString(),
      }).catch(() => undefined);
    }
  }

  await opDb.collection('paymentAuditLogs').add({
    action: 'phone_changed',
    uid: cleanUid,
    actorUid: params.adminUser.uid,
    paymentId: null,
    note: `Admin changed phone from ${result.oldPhone || 'none'} to ${nextE164}.`,
    createdAt: FieldValue.serverTimestamp(),
  });

  invalidateCustomerPermanentPhoneCache(cleanUid);

  return {
    uid: cleanUid,
    oldPhone: result.oldPhone,
    phoneNumber: nextDisplay,
    phoneNumberNormalized: nextE164,
  };
}

async function batchDeleteQuery(
  db: Firestore,
  collectionName: string,
  field: string,
  value: string
): Promise<number> {
  let deleted = 0;
  for (let round = 0; round < 10; round += 1) {
    const snap = await db.collection(collectionName).where(field, '==', value).limit(200).get();
    if (snap.empty) break;
    const batch = db.batch();
    for (const docSnap of snap.docs) {
      batch.delete(docSnap.ref);
    }
    await batch.commit();
    deleted += snap.size;
    if (snap.size < 200) break;
  }
  return deleted;
}

/**
 * Completely deletes a customer profile, releases their phone and name reservations,
 * removes every licence / payment / history / bot config / notification record tied to them,
 * and attempts to delete their Firebase Authentication account as well.
 */
export async function deleteCustomerAccountByAdmin(params: {
  adminUser: VerifiedRequestUser;
  targetUid: string;
}): Promise<{
  uid: string;
  deletedEmail: string | null;
  releasedPhone: string | null;
  deletedLicenses: number;
  deletedRecords: number;
  authDeleted: boolean;
  authDeleteWarning: string | null;
}> {
  const cleanUid = String(params.targetUid ?? '').trim();
  if (!cleanUid || !/^[a-zA-Z0-9_-]{1,128}$/.test(cleanUid)) {
    throw new RegistrationHttpError(400, 'INVALID_UID', 'Select a valid customer account.');
  }
  if (cleanUid === params.adminUser.uid) {
    throw new RegistrationHttpError(400, 'CANNOT_DELETE_SELF', 'You cannot delete your own admin account.');
  }

  initAdminResources();
  if (!adminApp || !adminDb) {
    throw new RegistrationHttpError(
      503,
      'ADMIN_NOT_CONFIGURED',
      'Firebase Admin credentials are not configured on the server.'
    );
  }

  const adminDoc = await adminDb.collection('admins').doc(cleanUid).get();
  if (adminDoc.exists) {
    throw new RegistrationHttpError(403, 'CANNOT_DELETE_ADMIN', 'Administrator accounts cannot be deleted.');
  }

  const userRef = adminDb.collection('users').doc(cleanUid);
  const userSnap = await userRef.get();
  const userData = userSnap.exists ? (userSnap.data() as Record<string, unknown>) : null;
  const deletedEmail =
    userData && typeof userData.email === 'string' && userData.email.trim()
      ? userData.email.trim().toLowerCase()
      : null;
  if (deletedEmail && isSuperAdminEmail(deletedEmail)) {
    throw new RegistrationHttpError(403, 'CANNOT_DELETE_ADMIN', 'Super Admin account cannot be deleted.');
  }
  const releasedPhone =
    userData && typeof userData.phoneNumberNormalized === 'string' && userData.phoneNumberNormalized.trim()
      ? userData.phoneNumberNormalized.trim()
      : null;

  const opDb = getAdminFirestore() || adminDb;

  // ACK-gated pre-deletion guard: never purge qualifying purchase events before Affiliate API acknowledges them.
  const ackCheck = await ensureCustomerAffiliateEventsAckedBeforeDelete(opDb, cleanUid);
  if (!ackCheck.ok) {
    throw new RegistrationHttpError(503, 'AFFILIATE_SYNC_PENDING', ackCheck.reason);
  }

  let deletedRecords = 0;

  // Release phone & name registry entries so they can be reused cleanly
  if (releasedPhone) {
    const pRef = adminDb.collection('phoneRegistry').doc(releasedPhone);
    const pSnap = await pRef.get().catch(() => null);
    if (pSnap?.exists) {
      const pData = pSnap.data() as Record<string, unknown>;
      if (!pData.uid || pData.uid === cleanUid) {
        await pRef.delete().catch(() => undefined);
        deletedRecords += 1;
      }
    }
  }
  const deletedFullName =
    userData && typeof userData.fullName === 'string' && userData.fullName.trim()
      ? userData.fullName.trim()
      : null;
  if (deletedFullName) {
    const nHash = crypto.createHash('sha256').update(normalizeFullNameKey(deletedFullName)).digest('hex');
    const nRef = adminDb.collection('nameRegistry').doc(nHash);
    const nSnap = await nRef.get().catch(() => null);
    if (nSnap?.exists) {
      const nData = nSnap.data() as Record<string, unknown>;
      if (!nData.uid || nData.uid === cleanUid) {
        await nRef.delete().catch(() => undefined);
        deletedRecords += 1;
      }
    }
  }
  deletedRecords += await batchDeleteQuery(adminDb, 'phoneRegistry', 'uid', cleanUid).catch(() => 0);
  deletedRecords += await batchDeleteQuery(adminDb, 'nameRegistry', 'uid', cleanUid).catch(() => 0);

  // Completely purge all affiliate records for this deleted user (profile, stats, admin role, referrals, reservations, commissions, ledger, withdrawals)
  const affiliatePurge = await purgeDeletedCustomerFromAffiliate({
    uid: cleanUid,
    email: deletedEmail,
    phone: releasedPhone,
    actorUid: params.adminUser.uid,
  }).catch(() => ({ deletedTotal: 0 }));
  deletedRecords += affiliatePurge.deletedTotal;

  // Delete every licence code associated with this customer (routes to MongoDB post-swap)
  const deletedLicenses = await batchDeleteQuery(opDb, 'licenseCodes', 'redeemedBy', cleanUid).catch(() => 0);
  deletedRecords += deletedLicenses;

  // Delete all related collections (routes to MongoDB post-swap)
  deletedRecords += await batchDeleteQuery(opDb, 'paymentOrders', 'uid', cleanUid).catch(() => 0);
  deletedRecords += await batchDeleteQuery(opDb, 'paymentSubmissions', 'uid', cleanUid).catch(() => 0);
  deletedRecords += await batchDeleteQuery(opDb, 'activationHistory', 'uid', cleanUid).catch(() => 0);
  deletedRecords += await batchDeleteQuery(opDb, 'suspensionHistory', 'uid', cleanUid).catch(() => 0);
  deletedRecords += await batchDeleteQuery(opDb, 'pushSubscriptions', 'uid', cleanUid).catch(() => 0);
  deletedRecords += await batchDeleteQuery(opDb, 'notifications', 'recipientUid', cleanUid).catch(() => 0);

  // Delete direct uid-keyed documents in operational DB (MongoDB post-swap)
  const directOperationalCollections = [
    'subscriptions',
    'userBotConfigs',
    'whatsappSessions',
    'notificationStates',
  ];
  for (const col of directOperationalCollections) {
    const ref = opDb.collection(col).doc(cleanUid);
    const snap = await ref.get().catch(() => null);
    if (snap?.exists) {
      await ref.delete().catch(() => undefined);
      deletedRecords += 1;
    }
  }

  // Delete auth anchor user doc + Mongo read mirror
  const anchorUserRef = adminDb.collection('users').doc(cleanUid);
  const anchorUserSnap = await anchorUserRef.get().catch(() => null);
  if (anchorUserSnap?.exists) {
    await anchorUserRef.delete().catch(() => undefined);
    deletedRecords += 1;
  }
  await mongoDeleteCollectionDoc('fs_users_mirror', cleanUid).catch(() => undefined);

  // Also purge mirrored bot config and cached access entry from MongoDB
  await deleteUserMongoState(cleanUid).catch(() => undefined);

  // Attempt to delete Firebase Auth user so the email cannot sign in again
  let authDeleted = false;
  let authDeleteWarning: string | null = null;
  try {
    await getAuth(adminApp).deleteUser(cleanUid);
    authDeleted = true;
  } catch (err) {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code ?? '')
        : '';
    if (code === 'auth/user-not-found') {
      authDeleted = true;
    } else {
      authDeleteWarning = deletedEmail
        ? `Profile and licences were completely deleted, but Firebase Auth could not remove ${deletedEmail} automatically. Delete it in Firebase Console → Authentication.`
        : 'Profile and licences were completely deleted, but Firebase Auth user could not be removed automatically. Delete it in Firebase Console → Authentication.';
    }
  }

  await opDb.collection('paymentAuditLogs').add({
    action: 'account_deleted',
    uid: cleanUid,
    actorUid: params.adminUser.uid,
    paymentId: null,
    note: `Deleted customer profile, released phone (${releasedPhone || 'none'}), deleted ${deletedLicenses} licence(s) and ${deletedRecords} total record(s). Auth deleted: ${authDeleted ? 'yes' : 'no'}.`,
    createdAt: FieldValue.serverTimestamp(),
  });

  return {
    uid: cleanUid,
    deletedEmail,
    releasedPhone,
    deletedLicenses,
    deletedRecords,
    authDeleted,
    authDeleteWarning,
  };
}

/**
 * Fetches authoritative emailVerified flags from Firebase Auth in batches of 100.
 * Never throws: returns an empty Map if Admin Auth is unavailable.
 */
export async function getEmailVerifiedByUidMap(
  uids: string[]
): Promise<Map<string, boolean>> {
  const result = new Map<string, boolean>();
  const uniqueUids = Array.from(new Set(uids.map((u) => u.trim()).filter(Boolean)));
  if (uniqueUids.length === 0) return result;

  try {
    initAdminResources();
    if (!adminApp) return result;
    const adminAuth = getAuth(adminApp);
    const BATCH_SIZE = 100;
    for (let i = 0; i < uniqueUids.length; i += BATCH_SIZE) {
      const slice = uniqueUids.slice(i, i + BATCH_SIZE).map((uid) => ({ uid }));
      const batch = await adminAuth.getUsers(slice);
      for (const user of batch.users) {
        result.set(user.uid, Boolean(user.emailVerified));
      }
    }
  } catch {
    // Graceful fallback: caller falls back to Firestore accountStatus
  }

  return result;
}

/**
 * Reconciles a list of UIDs against Firebase Auth in batches of 100.
 * Returns authoritative emailVerified flags AND any ghost UIDs that no longer exist
 * in Firebase Auth (e.g. deleted directly in Firebase Console).
 */
export async function reconcileAuthWithFirebase(uids: string[]): Promise<{
  available: boolean;
  verifiedMap: Map<string, boolean>;
  missingUids: string[];
}> {
  const verifiedMap = new Map<string, boolean>();
  const missingUids: string[] = [];
  const uniqueUids = Array.from(new Set(uids.map((u) => u.trim()).filter(Boolean)));
  if (uniqueUids.length === 0) {
    return { available: false, verifiedMap, missingUids };
  }

  try {
    initAdminResources();
    if (!adminApp) return { available: false, verifiedMap, missingUids };
    const adminAuth = getAuth(adminApp);
    const BATCH_SIZE = 100;
    for (let i = 0; i < uniqueUids.length; i += BATCH_SIZE) {
      const slice = uniqueUids.slice(i, i + BATCH_SIZE).map((uid) => ({ uid }));
      const batch = await adminAuth.getUsers(slice);
      for (const user of batch.users) {
        verifiedMap.set(user.uid, Boolean(user.emailVerified));
      }
      for (const notFound of batch.notFound) {
        if ('uid' in notFound && typeof notFound.uid === 'string' && notFound.uid.trim()) {
          missingUids.push(notFound.uid.trim());
        }
      }
    }
    return { available: true, verifiedMap, missingUids };
  } catch {
    return { available: false, verifiedMap, missingUids };
  }
}

/**
 * Returns the user's Firebase Auth account creation timestamp (epoch ms),
 * or null if unavailable.
 */
export async function getUserAuthCreatedAtMs(uid: string): Promise<number | null> {
  const cleanUid = String(uid ?? '').trim();
  if (!cleanUid) return null;
  try {
    initAdminResources();
    if (!adminApp) return null;
    const record = await getAuth(adminApp).getUser(cleanUid);
    const createdMs = record.metadata?.creationTime
      ? Date.parse(record.metadata.creationTime)
      : NaN;
    return Number.isFinite(createdMs) ? createdMs : null;
  } catch {
    return null;
  }
}


