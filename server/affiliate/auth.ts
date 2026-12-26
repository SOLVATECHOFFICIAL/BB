import type { NextFunction, Request, Response } from 'express';
import type { Db } from 'mongodb';
import {
  resolveEffectiveEmailVerified,
  verifyIdTokenWithRevocation,
} from '../firebaseAdmin.ts';
import { isMongoDuplicateKeyError } from './crypto.ts';
import { AFFILIATE_COLLECTIONS } from './schema.ts';
import type {
  AffiliateAdminDoc,
  AffiliateAdminRole,
  VerifiedAffiliateUser,
} from './types.ts';

export type AffiliateTokenVerifier = (
  idToken: string,
  checkRevoked: boolean
) => Promise<VerifiedAffiliateUser>;

export interface AffiliateAdminContext {
  uid: string;
  email: string;
  role: AffiliateAdminRole;
}

declare global {
  namespace Express {
    interface Request {
      affiliateAdmin?: AffiliateAdminContext;
      affiliateMongo?: import('./mongoContext.ts').AffiliateMongoContext;
    }
  }
}

export const defaultAffiliateTokenVerifier: AffiliateTokenVerifier = async (
  idToken: string,
  checkRevoked: boolean
): Promise<VerifiedAffiliateUser> => {
  const verified = await verifyIdTokenWithRevocation(idToken, checkRevoked);
  if (!verified) {
    throw new Error('Invalid authentication token.');
  }
  const emailVerified = await resolveEffectiveEmailVerified(verified);
  return {
    uid: verified.uid,
    email: typeof verified.email === 'string' ? verified.email.trim().toLowerCase() : '',
    emailVerified,
    name: typeof verified.name === 'string' ? verified.name.trim() : '',
  };
};

export function toAffiliateUser(req: Request): VerifiedAffiliateUser {
  const user = req.authUser;
  return {
    uid: user?.uid ?? '',
    email: typeof user?.email === 'string' ? user.email.trim().toLowerCase() : '',
    emailVerified: Boolean(user?.emailVerified),
    name: typeof user?.name === 'string' ? user.name.trim() : '',
  };
}

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  const token = header.slice('Bearer '.length).trim();
  return token.length > 0 ? token : null;
}

export function createRequireVerifiedAffiliateUser(
  verifyToken: AffiliateTokenVerifier,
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
      req.authUser = {
        uid: user.uid,
        email: user.email || null,
        emailVerified: user.emailVerified,
        name: user.name || null,
      };
      next();
    } catch {
      res.status(401).json({
        code: 'INVALID_TOKEN',
        error: 'Authentication token expired or invalid.',
      });
    }
  };
}

/**
 * Resolves an active admin record from `affiliate_admins` in `phantom_sessions`.
 * If the configured `superAdminEmail` logs in for the first time while still stored
 * under a `bootstrap:<hash>` placeholder ID, atomically promotes `_id` to the real
 * Firebase UID without inventing any UID beforehand.
 */
export async function resolveAffiliateAdmin(
  db: Db,
  user: VerifiedAffiliateUser,
  superAdminEmail: string,
  runInTransaction?: <T>(fn: (session: import('mongodb').ClientSession) => Promise<T>) => Promise<T>
): Promise<AffiliateAdminContext | null> {
  const col = db.collection<AffiliateAdminDoc>(AFFILIATE_COLLECTIONS.affiliateAdmins);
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
    if (runInTransaction) {
      try {
        return await runInTransaction(async (session) => {
          const existingDirect = await col.findOne({ _id: user.uid, active: true }, { session });
          if (existingDirect) {
            return { uid: user.uid, email: existingDirect.email, role: existingDirect.role };
          }
          await col.deleteOne({ _id: byEmail._id }, { session });
          await col.insertOne(promoted, { session });
          return { uid: user.uid, email: promoted.email, role: promoted.role };
        });
      } catch (err) {
        if (isMongoDuplicateKeyError(err)) {
          const raced = await col.findOne({ _id: user.uid, active: true });
          if (raced) return { uid: user.uid, email: raced.email, role: raced.role };
        }
        throw err;
      }
    }
    await col.deleteOne({ _id: byEmail._id });
    try {
      await col.insertOne(promoted);
    } catch (err) {
      if (isMongoDuplicateKeyError(err)) {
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
  getDb: () => Db | null,
  superAdminEmail: string,
  allowedRoles: readonly AffiliateAdminRole[],
  getRunInTransaction?: () =>
    | (<T>(fn: (session: import('mongodb').ClientSession) => Promise<T>) => Promise<T>)
    | undefined
) {
  const allowed = new Set<AffiliateAdminRole>(allowedRoles);
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const db = req.affiliateMongo?.db ?? getDb();
    if (!db) {
      res.status(503).json({
        code: 'AFFILIATE_UNAVAILABLE',
        error: 'Affiliate service is temporarily unavailable.',
      });
      return;
    }
    const user = req.authUser;
    if (!user) {
      res.status(401).json({ code: 'UNAUTHORIZED', error: 'Authentication required.' });
      return;
    }
    try {
      const admin = await resolveAffiliateAdmin(
        db,
        toAffiliateUser(req),
        superAdminEmail,
        req.affiliateMongo?.runInTransaction ?? getRunInTransaction?.()
      );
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
