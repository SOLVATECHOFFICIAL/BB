import {
  cert,
  getApps,
  initializeApp,
  type App,
  type ServiceAccount,
} from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';
import { FieldValue, getFirestore, type Firestore } from 'firebase-admin/firestore';
import type { NextFunction, Request, Response } from 'express';
import {
  validateRegistrationInput,
  type RegistrationInput,
} from '../src/utils/phoneAuth.ts';

function sanitizeProjectId(raw?: string | null): string {
  const cleaned = String(raw ?? '')
    .trim()
    .replace(/\.+$/, '')
    .trim();
  return cleaned || 'phantom-platform-2026';
}

const FIREBASE_PROJECT_ID = sanitizeProjectId(process.env.FIREBASE_PROJECT_ID);

export interface VerifiedRequestUser {
  uid: string;
  email: string | null;
  emailVerified: boolean;
  name: string | null;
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
let adminConfigError: string | null = null;
let adminInitialized = false;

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

function initAdminResources(): void {
  if (adminInitialized) return;
  adminInitialized = true;

  const existing = getApps().find((a) => a.name === 'phantom-admin-sdk');
  if (existing) {
    adminApp = existing;
    adminDb = getFirestore(adminApp);
    return;
  }

  const rawServiceAccount = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  const gacPath = process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim();

  if (rawServiceAccount) {
    try {
      const rawParsed = JSON.parse(rawServiceAccount) as ServiceAccount & {
        project_id?: string;
        private_key?: string;
        client_email?: string;
      };
      if (typeof rawParsed.private_key === 'string' && rawParsed.private_key.includes('\\n')) {
        rawParsed.private_key = rawParsed.private_key.replace(/\\n/g, '\n');
      }
      const effectiveProjectId = sanitizeProjectId(
        rawParsed.project_id || rawParsed.projectId || FIREBASE_PROJECT_ID
      );
      adminApp = initializeApp(
        {
          credential: cert(rawParsed),
          projectId: effectiveProjectId,
        },
        'phantom-admin-sdk'
      );
      adminDb = getFirestore(adminApp);
      adminConfigError = null;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Invalid JSON';
      adminConfigError = `FIREBASE_SERVICE_ACCOUNT_JSON could not initialize Firebase Admin (${msg.slice(0, 120)}).`;
    }
    return;
  }

  if (gacPath) {
    try {
      adminApp = initializeApp(
        { projectId: FIREBASE_PROJECT_ID },
        'phantom-admin-sdk'
      );
      adminDb = getFirestore(adminApp);
      adminConfigError = null;
    } catch {
      adminConfigError =
        'GOOGLE_APPLICATION_CREDENTIALS is set but Firebase Admin could not initialize.';
    }
    return;
  }

  adminConfigError =
    'Server Firebase Admin credentials are not configured. Set FIREBASE_SERVICE_ACCOUNT_JSON or GOOGLE_APPLICATION_CREDENTIALS in your server environment.';
}

export function getAuthHealth() {
  initAdminResources();
  const activeProjectId =
    (adminApp?.options?.projectId as string | undefined) || FIREBASE_PROJECT_ID;
  return {
    projectId: activeProjectId,
    databaseId: '(default)',
    tokenVerificationReady: true,
    adminConfigured: Boolean(adminApp && adminDb),
    adminStatusMessage: adminConfigError,
  };
}

export function getAdminFirestore(): Firestore | null {
  initAdminResources();
  return adminDb;
}

export async function isUserAdmin(uid: string): Promise<boolean> {
  const db = getAdminFirestore();
  if (!db || !uid) return false;
  try {
    const snap = await db.collection('admins').doc(uid).get();
    return snap.exists;
  } catch {
    return false;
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
  const admin = await isUserAdmin(req.authUser.uid);
  if (!admin) {
    res.status(403).json({
      error: 'Administrator authorization required.',
      code: 'ADMIN_REQUIRED',
    });
    return;
  }
  next();
}

export async function verifyIdTokenString(
  rawToken: string
): Promise<DecodedIdToken | null> {
  const token = rawToken.trim();
  if (!token) return null;
  try {
    const auth = getAuth(getVerifierApp());
    return await auth.verifyIdToken(token);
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

  req.authUser = {
    uid: result.decoded.uid,
    email: result.decoded.email ?? null,
    emailVerified: Boolean(result.decoded.email_verified),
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

  if (!result.decoded.email_verified) {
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
  accountStatus: 'active' | 'pending_verification' | 'suspended';
}

/**
 * Registers a customer atomically on the trusted backend:
 * 1. Validates all inputs & normalizes phone to strict E.164.
 * 2. Requires Firebase Admin credentials (fails closed 503 if unconfigured).
 * 3. Rejects duplicate E.164 phone numbers via server-only phoneRegistry/{e164}.
 * 4. Creates the Firebase Auth account and Firestore user profile in one flow,
 *    rolling back the Auth account if the Firestore transaction fails.
 */
export async function registerCustomerAccount(
  input: RegistrationInput
): Promise<RegisteredCustomerProfile> {
  const validated = validateRegistrationInput(input);
  if (!validated.valid) {
    throw new RegistrationHttpError(400, 'INVALID_INPUT', validated.error);
  }

  initAdminResources();
  if (!adminApp || !adminDb) {
    throw new RegistrationHttpError(
      503,
      'ADMIN_NOT_CONFIGURED',
      'Account registration requires Firebase Admin credentials on the server to enforce unique phone numbers. Configure FIREBASE_SERVICE_ACCOUNT_JSON or GOOGLE_APPLICATION_CREDENTIALS and try again.'
    );
  }

  const { fullName, email, phoneNumber, phoneNumberNormalized, password } = validated.data;
  const phoneDocRef = adminDb.collection('phoneRegistry').doc(phoneNumberNormalized);

  const adminAuth = getAuth(adminApp);
  let createdUid: string | null = null;

  try {
    // Fast pre-check to avoid creating an Auth user when the phone is clearly taken
    const existingPhone = await phoneDocRef.get();
    if (existingPhone.exists) {
      throw new RegistrationHttpError(
        409,
        'PHONE_ALREADY_IN_USE',
        'This phone number is already registered with another PHANTOM account.'
      );
    }

    const userRecord = await adminAuth.createUser({
      email,
      password,
      displayName: fullName,
      emailVerified: false,
      disabled: false,
    });
    createdUid = userRecord.uid;

    const userDocRef = adminDb.collection('users').doc(createdUid);

    await adminDb.runTransaction(async (tx) => {
      const lockedPhone = await tx.get(phoneDocRef);
      if (lockedPhone.exists) {
        throw new RegistrationHttpError(
          409,
          'PHONE_ALREADY_IN_USE',
          'This phone number is already registered with another PHANTOM account.'
        );
      }

      const now = FieldValue.serverTimestamp();
      tx.create(phoneDocRef, {
        uid: createdUid,
        phoneNumberNormalized,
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
    // Roll back orphaned Firebase Auth user if the Firestore transaction failed
    if (createdUid) {
      await adminAuth.deleteUser(createdUid).catch(() => {});
    }

    if (err instanceof RegistrationHttpError) {
      throw err;
    }

    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code ?? '')
        : '';
    const errMsg = err instanceof Error ? err.message : '';
    console.error('[auth/register] failed:', { code, message: errMsg.slice(0, 200) });

    if (code === 'auth/email-already-exists' || code === 'auth/email-already-in-use') {
      throw new RegistrationHttpError(
        409,
        'EMAIL_ALREADY_IN_USE',
        'An account with this email address already exists.'
      );
    }
    if (code === 'auth/invalid-password') {
      throw new RegistrationHttpError(
        400,
        'INVALID_PASSWORD',
        'Password must be at least 8 characters and include letters and numbers.'
      );
    }
    if (code === 'auth/invalid-email') {
      throw new RegistrationHttpError(
        400,
        'INVALID_EMAIL',
        'Enter a valid email address.'
      );
    }
    if (code === 'auth/operation-not-allowed') {
      throw new RegistrationHttpError(
        503,
        'EMAIL_PROVIDER_DISABLED',
        'Email/Password sign-in is disabled in Firebase Console. Enable it under Authentication → Sign-in method.'
      );
    }
    if (code === '7' || /PERMISSION_DENIED/i.test(code + errMsg)) {
      throw new RegistrationHttpError(
        503,
        'ADMIN_PERMISSION_DENIED',
        'Service account lacks Firestore or Auth permissions. Verify it belongs to phantom-platform-2026 and has Firebase Admin access.'
      );
    }
    if (code === '5' || /NOT_FOUND/i.test(errMsg)) {
      throw new RegistrationHttpError(
        503,
        'FIRESTORE_NOT_FOUND',
        'Default Firestore database "(default)" was not found in phantom-platform-2026. Create it in Firebase Console → Firestore Database.'
      );
    }
    if (/invalid_grant|credential|UNAUTHENTICATED/i.test(code + errMsg)) {
      throw new RegistrationHttpError(
        503,
        'INVALID_ADMIN_CREDENTIALS',
        'Firebase Admin credentials were rejected. Re-check FIREBASE_SERVICE_ACCOUNT_JSON and make sure the key is active.'
      );
    }

    throw new RegistrationHttpError(
      500,
      'REGISTRATION_FAILED',
      'Could not complete account registration. Please check server logs and try again.'
    );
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

  const userRef = adminDb.collection('users').doc(authUser.uid);
  const snap = await userRef.get();
  if (!snap.exists) {
    return { profile: null, adminConfigured: true };
  }

  const data = snap.data() as Partial<RegisteredCustomerProfile>;
  let accountStatus = data.accountStatus || 'pending_verification';

  if (authUser.emailVerified && accountStatus === 'pending_verification') {
    await userRef.update({
      accountStatus: 'active',
      updatedAt: FieldValue.serverTimestamp(),
    });
    accountStatus = 'active';
  }

  // Re-verify trusted admin anchor doc instead of trusting profile role alone
  const adminSnap = await adminDb.collection('admins').doc(authUser.uid).get();
  const effectiveRole: 'customer' | 'admin' = adminSnap.exists ? 'admin' : 'customer';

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
      accountStatus,
    },
  };
}
