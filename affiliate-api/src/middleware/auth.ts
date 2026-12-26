import type { Request, Response, NextFunction } from 'express';
import { cert, getApps, initializeApp, type App, type ServiceAccount } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import type { Db } from 'mongodb';
import { isMongoDuplicateKeyError } from '../crypto.ts';
import { COLLECTIONS } from '../db/schema.ts';
import type { AffiliateAdminDoc, AffiliateAdminRole, VerifiedAuthUser } from '../types.ts';

export type TokenVerifier = (idToken: string, checkRevoked: boolean) => Promise<VerifiedAuthUser>;

export interface AffiliateAdminContext {
  uid: string;
  email: string;
  role: AffiliateAdminRole;
}

declare global {
  namespace Express {
    interface Request {
      authUser?: VerifiedAuthUser;
      affiliateAdmin?: AffiliateAdminContext;
      rawBody?: string;
    }
  }
}

const VERIFIER_APP_NAME = 'phantom-affiliate-verifier';

let verifierApp: App | null = null;

function parseServiceAccountFromEnv(): ServiceAccount | null {
  const raw = String(
    process.env.FIREBASE_SERVICE_ACCOUNT_JSON ?? process.env.FIREBASE_SERVICE_ACCOUNT ?? ''
  ).trim();
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as ServiceAccount;
    if (parsed && typeof parsed === 'object' && parsed.projectId && parsed.privateKey) {
      return parsed;
    }
    // Support snake_case Firebase service account JSON keys as well.
    const snake = parsed as unknown as {
      project_id?: string;
      client_email?: string;
      private_key?: string;
    };
    if (snake.project_id && snake.client_email && snake.private_key) {
      return {
        projectId: snake.project_id,
        clientEmail: snake.client_email,
        privateKey: snake.private_key,
      };
    }
  } catch {
    return null;
  }
  return null;
}

export function hasFirebaseAdminRevocationCredentials(): boolean {
  if (String(process.env.GOOGLE_APPLICATION_CREDENTIALS ?? '').trim()) {
    return true;
  }
  return parseServiceAccountFromEnv() !== null;
}

function getVerifierApp(projectId: string): App {
  if (verifierApp) return verifierApp;
  const existing = getApps().find((a) => a.name === VERIFIER_APP_NAME);
  if (existing) {
    verifierApp = existing;
    return existing;
  }
  if (!projectId) {
    throw new Error('FIREBASE_PROJECT_ID is not configured.');
  }
  const serviceAccount = parseServiceAccountFromEnv();
  if (serviceAccount) {
    verifierApp = initializeApp({ projectId, credential: cert(serviceAccount) }, VERIFIER_APP_NAME);
    return verifierApp;
  }
  // projectId-only mode: no Firestore reads; revocation lookup requires service account / ADC.
  verifierApp = initializeApp({ projectId }, VERIFIER_APP_NAME);
  return verifierApp;
}

const EMAIL_VERIFIED_TRUE_TTL_MS = 10 * 60_000;
const EMAIL_VERIFIED_FALSE_TTL_MS = 10_000;
const EMAIL_VERIFIED_CACHE_MAX = 500;
const emailVerifiedFallbackCache = new Map<string, { verified: boolean; expiresAtMs: number }>();

export function createFirebaseTokenVerifier(projectId: string): TokenVerifier {
  return async (idToken: string, checkRevoked: boolean): Promise<VerifiedAuthUser> => {
    const app = getVerifierApp(projectId);
    const hasAdminCreds = hasFirebaseAdminRevocationCredentials();
    // verifyIdToken(..., true) calls getUser(sub) internally, which fails in projectId-only mode.
    const shouldCheckRevoked = checkRevoked && hasAdminCreds;
    const decoded = await getAuth(app).verifyIdToken(idToken, shouldCheckRevoked);
    let emailVerified = Boolean(decoded.email_verified);
    if (!emailVerified && hasAdminCreds && decoded.uid) {
      const now = Date.now();
      const cached = emailVerifiedFallbackCache.get(decoded.uid);
      if (cached && cached.expiresAtMs > now) {
        emailVerified = cached.verified;
      } else {
        try {
          const fbUser = await getAuth(app).getUser(decoded.uid);
          emailVerified = Boolean(fbUser.emailVerified && !fbUser.disabled);
          if (emailVerifiedFallbackCache.size >= EMAIL_VERIFIED_CACHE_MAX) {
            const oldest = emailVerifiedFallbackCache.keys().next().value;
            if (oldest) emailVerifiedFallbackCache.delete(oldest);
          }
          emailVerifiedFallbackCache.set(decoded.uid, {
            verified: emailVerified,
            expiresAtMs:
              now + (emailVerified ? EMAIL_VERIFIED_TRUE_TTL_MS : EMAIL_VERIFIED_FALSE_TTL_MS),
          });
        } catch {
          emailVerified = false;
        }
      }
    }
    return {
      uid: decoded.uid,
      email: typeof decoded.email === 'string' ? decoded.email.trim().toLowerCase() : '',
      emailVerified,
      name: typeof decoded.name === 'string' ? decoded.name.trim() : '',
    };
  };
}

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  const token = header.slice('Bearer '.length).trim();
  return token.length > 0 ? token : null;
}

export function createRequireVerifiedUser(
  verifyToken: TokenVerifier,
  options: { checkRevoked?: boolean } = {}
) {
  const checkRevoked = Boolean(options.checkRevoked);
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({ code: 'UNAUTHORIZED', error: 'Authentication required.' });
      return;
    }
    try {
      const user = await verifyToken(token, checkRevoked);
      if (!user.uid) {
        res.status(401).json({ code: 'INVALID_TOKEN', error: 'Invalid authentication token.' });
        return;
      }
      if (!user.emailVerified) {
        res.status(403).json({
          code: 'EMAIL_NOT_VERIFIED',
          error: 'Verify your email address before accessing the PHANTOM Affiliate program.',
        });
        return;
      }
      req.authUser = user;
      next();
    } catch {
      res.status(401).json({ code: 'INVALID_TOKEN', error: 'Authentication token expired or invalid.' });
    }
  };
}

/**
 * Resolves an active admin record from dedicated Affiliate MongoDB `affiliate_admins`.
 * If the configured `superAdminEmail` logs in for the first time while still stored
 * under a `bootstrap:<hash>` placeholder ID, atomically promotes `_id` to the real
 * Firebase UID without inventing any UID beforehand.
 */
export async function resolveAffiliateAdmin(
  db: Db,
  user: VerifiedAuthUser,
  superAdminEmail: string
): Promise<AffiliateAdminContext | null> {
  const col = db.collection<AffiliateAdminDoc>(COLLECTIONS.affiliateAdmins);
  const direct = await col.findOne({ _id: user.uid, active: true });
  if (direct) {
    return { uid: user.uid, email: direct.email, role: direct.role };
  }

  const normalizedEmail = user.email.trim().toLowerCase();
  if (!normalizedEmail) return null;

  const byEmail = await col.findOne({ email: normalizedEmail, active: true });
  if (byEmail && byEmail._id.startsWith('bootstrap:')) {
    const promoted: AffiliateAdminDoc = {
      _id: user.uid,
      email: normalizedEmail,
      role: byEmail.role,
      active: true,
      createdBy: byEmail.createdBy,
      createdAt: byEmail.createdAt,
    };
    await col.deleteOne({ _id: byEmail._id });
    try {
      await col.insertOne(promoted);
    } catch (err) {
      if (isMongoDuplicateKeyError(err)) {
        // Another concurrent login may have already promoted the record.
        const raced = await col.findOne({ _id: user.uid, active: true });
        if (raced) return { uid: user.uid, email: raced.email, role: raced.role };
      }
      // Restore bootstrap record on non-duplicate failures so admin access is never lost.
      await col.insertOne(byEmail).catch(() => undefined);
      throw err;
    }
    return { uid: user.uid, email: promoted.email, role: promoted.role };
  }

  // Defensive check: ensure configured superAdminEmail retains authority if active.
  if (normalizedEmail === superAdminEmail.trim().toLowerCase() && byEmail) {
    return { uid: user.uid, email: byEmail.email, role: 'super_admin' };
  }

  return null;
}

export function createRequireAffiliateAdmin(
  db: Db,
  superAdminEmail: string,
  allowedRoles: readonly AffiliateAdminRole[]
) {
  const allowed = new Set<AffiliateAdminRole>(allowedRoles);
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const user = req.authUser;
    if (!user) {
      res.status(401).json({ code: 'UNAUTHORIZED', error: 'Authentication required.' });
      return;
    }
    try {
      const admin = await resolveAffiliateAdmin(db, user, superAdminEmail);
      if (!admin || !allowed.has(admin.role)) {
        res.status(403).json({
          code: 'FORBIDDEN_ADMIN',
          error: 'You do not have permission to perform this affiliate admin action.',
        });
        return;
      }
      req.affiliateAdmin = admin;
      next();
    } catch {
      res.status(503).json({
        code: 'AUTH_CHECK_FAILED',
        error: 'Unable to verify affiliate admin permissions right now.',
      });
    }
  };
}
