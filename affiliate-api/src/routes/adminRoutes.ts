import { Router } from 'express';
import type { MongoContext } from '../db/mongoClient.ts';
import {
  createRequireAffiliateAdmin,
  createRequireVerifiedUser,
  type TokenVerifier,
} from '../middleware/auth.ts';
import { createRateLimiter } from '../middleware/rateLimit.ts';
import {
  approveAffiliateApplication,
  getAdminOverview,
  getAffiliateDetailForAdmin,
  listAffiliateAdmins,
  listAffiliatesForAdmin,
  listCommissionsForAdmin,
  listWithdrawalsForAdmin,
  rejectAffiliateApplication,
  resolveManualReviewCommission,
  setAffiliateWithdrawalSuspension,
  updateAffiliateSettings,
  upsertAffiliateAdmin,
} from '../services/adminService.ts';
import { runLedgerConservationAudit } from '../services/ledgerService.ts';
import {
  markWithdrawalPaid,
  markWithdrawalProcessing,
  rejectWithdrawal,
} from '../services/withdrawalService.ts';

export function createAdminRoutes(
  mongo: MongoContext,
  verifyToken: TokenVerifier,
  superAdminEmail: string
): Router {
  const router = Router();
  const requireUserRead = createRequireVerifiedUser(verifyToken, { checkRevoked: false });
  const requireUserWrite = createRequireVerifiedUser(verifyToken, { checkRevoked: true });

  const requireAnyAdmin = createRequireAffiliateAdmin(mongo.db, superAdminEmail, [
    'super_admin',
    'affiliate_manager',
    'affiliate_auditor',
  ]);
  const requireManager = createRequireAffiliateAdmin(mongo.db, superAdminEmail, [
    'super_admin',
    'affiliate_manager',
  ]);
  const requireSuperAdmin = createRequireAffiliateAdmin(mongo.db, superAdminEmail, [
    'super_admin',
  ]);

  const mutationLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 30,
    keyFn: (req) => `adm:${req.authUser?.uid ?? 'anon'}`,
    code: 'RATE_LIMITED',
    message: 'Too many admin mutations. Please slow down.',
  });

  router.get('/api/admin/affiliates/overview', requireUserRead, requireAnyAdmin, async (_req, res, next) => {
    try {
      const overview = await getAdminOverview(mongo.db);
      res.json(overview);
    } catch (err) {
      next(err);
    }
  });

  router.get('/api/admin/affiliates/ledger-audit', requireUserRead, requireAnyAdmin, async (_req, res, next) => {
    try {
      const report = await runLedgerConservationAudit(mongo.db);
      res.json(report);
    } catch (err) {
      next(err);
    }
  });

  router.get('/api/admin/affiliates/withdrawals', requireUserRead, requireAnyAdmin, async (req, res, next) => {
    try {
      const data = await listWithdrawalsForAdmin(mongo.db, {
        status: req.query.status,
        limit: req.query.limit,
        skip: req.query.skip,
      });
      res.json(data);
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/api/admin/affiliates/withdrawals/:id/mark-processing',
    requireUserWrite,
    requireManager,
    mutationLimiter,
    async (req, res, next) => {
      try {
        const withdrawal = await markWithdrawalProcessing(mongo, {
          withdrawalId: req.params.id,
          actorUid: req.affiliateAdmin!.uid,
          actorRole: req.affiliateAdmin!.role,
          note: typeof req.body?.note === 'string' ? req.body.note : null,
        });
        res.json({ withdrawal });
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    '/api/admin/affiliates/withdrawals/:id/mark-paid',
    requireUserWrite,
    requireManager,
    mutationLimiter,
    async (req, res, next) => {
      try {
        const withdrawal = await markWithdrawalPaid(mongo, {
          withdrawalId: req.params.id,
          payoutReference: String(req.body?.payoutReference ?? ''),
          actorUid: req.affiliateAdmin!.uid,
          actorRole: req.affiliateAdmin!.role,
          note: typeof req.body?.note === 'string' ? req.body.note : null,
        });
        res.json({ withdrawal });
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    '/api/admin/affiliates/withdrawals/:id/reject',
    requireUserWrite,
    requireManager,
    mutationLimiter,
    async (req, res, next) => {
      try {
        const withdrawal = await rejectWithdrawal(mongo, {
          withdrawalId: req.params.id,
          reason: String(req.body?.reason ?? ''),
          actorUid: req.affiliateAdmin!.uid,
          actorRole: req.affiliateAdmin!.role,
        });
        res.json({ withdrawal });
      } catch (err) {
        next(err);
      }
    }
  );

  router.get('/api/admin/affiliates/commissions', requireUserRead, requireAnyAdmin, async (req, res, next) => {
    try {
      const data = await listCommissionsForAdmin(mongo.db, {
        status: req.query.status,
        limit: req.query.limit,
        skip: req.query.skip,
      });
      res.json(data);
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/api/admin/affiliates/commissions/:id/resolve',
    requireUserWrite,
    requireManager,
    mutationLimiter,
    async (req, res, next) => {
      try {
        const commission = await resolveManualReviewCommission(
          mongo,
          req.params.id,
          req.affiliateAdmin!,
          {
            eligibleAmountMinor: req.body?.eligibleAmountMinor,
            note: req.body?.note,
          }
        );
        res.json({ commission });
      } catch (err) {
        next(err);
      }
    }
  );

  router.patch(
    '/api/admin/affiliates/settings',
    requireUserWrite,
    requireSuperAdmin,
    mutationLimiter,
    async (req, res, next) => {
      try {
        const settings = await updateAffiliateSettings(mongo.db, req.affiliateAdmin!, {
          minWithdrawalMinor: req.body?.minWithdrawalMinor,
          withdrawalsEnabled: req.body?.withdrawalsEnabled,
          processingScheduleText: req.body?.processingScheduleText,
          programOpen: req.body?.programOpen,
        });
        res.json({ settings });
      } catch (err) {
        next(err);
      }
    }
  );

  router.get('/api/admin/affiliates/admins', requireUserRead, requireSuperAdmin, async (_req, res, next) => {
    try {
      const items = await listAffiliateAdmins(mongo.db);
      res.json({ items });
    } catch (err) {
      next(err);
    }
  });

  router.put(
    '/api/admin/affiliates/admins',
    requireUserWrite,
    requireSuperAdmin,
    mutationLimiter,
    async (req, res, next) => {
      try {
        const admin = await upsertAffiliateAdmin(
          mongo.db,
          req.affiliateAdmin!,
          superAdminEmail,
          {
            email: req.body?.email,
            uid: req.body?.uid,
            role: req.body?.role,
            active: req.body?.active,
          }
        );
        res.json({ admin });
      } catch (err) {
        next(err);
      }
    }
  );

  router.get('/api/admin/affiliates', requireUserRead, requireAnyAdmin, async (req, res, next) => {
    try {
      const data = await listAffiliatesForAdmin(mongo.db, {
        status: req.query.status,
        limit: req.query.limit,
        skip: req.query.skip,
      });
      res.json(data);
    } catch (err) {
      next(err);
    }
  });

  router.get('/api/admin/affiliates/:uid', requireUserRead, requireAnyAdmin, async (req, res, next) => {
    try {
      const detail = await getAffiliateDetailForAdmin(mongo.db, req.params.uid);
      res.json(detail);
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/api/admin/affiliates/:uid/approve',
    requireUserWrite,
    requireManager,
    mutationLimiter,
    async (req, res, next) => {
      try {
        const profile = await approveAffiliateApplication(
          mongo,
          req.params.uid,
          req.affiliateAdmin!
        );
        res.json({ profile });
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    '/api/admin/affiliates/:uid/reject',
    requireUserWrite,
    requireManager,
    mutationLimiter,
    async (req, res, next) => {
      try {
        const profile = await rejectAffiliateApplication(
          mongo,
          req.params.uid,
          req.affiliateAdmin!,
          req.body?.reason
        );
        res.json({ profile });
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    '/api/admin/affiliates/:uid/suspension',
    requireUserWrite,
    requireManager,
    mutationLimiter,
    async (req, res, next) => {
      try {
        const profile = await setAffiliateWithdrawalSuspension(
          mongo.db,
          req.params.uid,
          req.affiliateAdmin!,
          {
            suspended: Boolean(req.body?.suspended),
            reason: req.body?.reason,
          }
        );
        res.json({ profile });
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
}
