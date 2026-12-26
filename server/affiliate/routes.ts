import { Router, type Express, type NextFunction, type Request, type Response } from 'express';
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
} from './adminService.ts';
import {
  applyForAffiliateProgram,
  getAffiliateMe,
  listAffiliateCommissions,
  listAffiliateLedger,
  listAffiliateReferrals,
  listAffiliateWithdrawals,
  updatePayoutBank,
} from './affiliateService.ts';
import { verifyPublicReferralCode } from './attributionService.ts';
import {
  createRequireAffiliateAdmin,
  createRequireVerifiedAffiliateUser,
  defaultAffiliateTokenVerifier,
  resolveAffiliateAdmin,
  toAffiliateUser,
  type AffiliateTokenVerifier,
} from './auth.ts';
import type { AffiliateModuleConfig } from './config.ts';
import { runLedgerConservationAudit } from './ledgerService.ts';
import type { AffiliateMongoContext } from './mongoContext.ts';
import { createRateLimiter, getClientIp } from './rateLimit.ts';
import { AffiliateHttpError } from './types.ts';
import {
  markWithdrawalPaid,
  markWithdrawalProcessing,
  rejectWithdrawal,
  requestWithdrawal,
} from './withdrawalService.ts';

export interface MountAffiliateRoutesDeps {
  getMongo: () => AffiliateMongoContext | null;
  refreshMongo?: () => Promise<AffiliateMongoContext | null>;
  config: AffiliateModuleConfig;
  verifyToken?: AffiliateTokenVerifier;
}

function scopedAffiliateHeaders(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Frame-Options', 'DENY');
  next();
}

function handleAffiliateError(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction
): void {
  if (err instanceof AffiliateHttpError) {
    res.status(err.status).json({ code: err.code, error: err.message });
    return;
  }
  const message = err instanceof Error ? err.message : 'Internal affiliate service error.';
  console.error('[affiliate-routes] error:', message);
  res.status(500).json({ code: 'INTERNAL_ERROR', error: 'Unexpected affiliate service error.' });
}

/**
 * Mounts all Affiliate public, customer, and admin endpoints directly onto PHANTOM's
 * Express app. MUST be called BEFORE `app.use('/api/admin', requireVerifiedUser, requireAdminUser)`
 * so `affiliate_manager` and `affiliate_auditor` roles can access affiliate admin routes
 * without receiving full PHANTOM admin privileges.
 */
export function mountAffiliateRoutes(app: Express, deps: MountAffiliateRoutesDeps): void {
  const { getMongo, refreshMongo, config } = deps;
  const verifyToken = deps.verifyToken ?? defaultAffiliateTokenVerifier;

  const ensureLiveMongo = async (): Promise<AffiliateMongoContext | null> => {
    const current = getMongo();
    if (current) return current;
    if (refreshMongo) return refreshMongo();
    return null;
  };

  const requireMongo: (req: Request, res: Response, next: NextFunction) => void = (
    _req,
    res,
    next
  ) => {
    const current = getMongo();
    if (current) {
      next();
      return;
    }
    if (!refreshMongo) {
      res.status(503).json({
        code: 'AFFILIATE_UNAVAILABLE',
        error: 'Affiliate service is temporarily unavailable. Please try again later.',
      });
      return;
    }
    void refreshMongo()
      .then((refreshed) => {
        if (!refreshed) {
          res.status(503).json({
            code: 'AFFILIATE_UNAVAILABLE',
            error: 'Affiliate service is temporarily unavailable. Please try again later.',
          });
          return;
        }
        next();
      })
      .catch(() => {
        res.status(503).json({
          code: 'AFFILIATE_UNAVAILABLE',
          error: 'Affiliate service is temporarily unavailable. Please try again later.',
        });
      });
  };

  const requireUser = createRequireVerifiedAffiliateUser(verifyToken, { checkRevoked: false });
  const requireUserFresh = createRequireVerifiedAffiliateUser(verifyToken, { checkRevoked: true });

  const getDb = () => getMongo()?.db ?? null;
  const getRunInTx = () => getMongo()?.runInTransaction;

  const requireAnyAdmin = createRequireAffiliateAdmin(
    getDb,
    config.superAdminEmail,
    ['super_admin', 'affiliate_manager', 'affiliate_auditor'],
    getRunInTx
  );
  const requireManager = createRequireAffiliateAdmin(
    getDb,
    config.superAdminEmail,
    ['super_admin', 'affiliate_manager'],
    getRunInTx
  );
  const requireSuperAdmin = createRequireAffiliateAdmin(
    getDb,
    config.superAdminEmail,
    ['super_admin'],
    getRunInTx
  );

  const verifyLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 20,
    keyFn: (req) => `ref_verify:${getClientIp(req)}`,
    code: 'RATE_LIMITED',
    message: 'Too many referral verification attempts. Please wait a minute.',
  });

  const applyLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 5,
    keyFn: (req) => `aff_apply:${req.authUser?.uid ?? getClientIp(req)}`,
    code: 'RATE_LIMITED',
    message: 'Too many affiliate application attempts. Please wait a minute.',
  });

  const payoutBankLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 10,
    keyFn: (req) => `aff_bank:${req.authUser?.uid ?? getClientIp(req)}`,
    code: 'RATE_LIMITED',
    message: 'Too many payout bank update attempts. Please wait a minute.',
  });

  const withdrawalLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 5,
    keyFn: (req) => `wdr:${req.authUser?.uid ?? 'anon'}`,
    code: 'RATE_LIMITED',
    message: 'Too many withdrawal requests. Please wait a minute.',
  });

  const mutationLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 30,
    keyFn: (req) => `adm:${req.authUser?.uid ?? 'anon'}`,
    code: 'RATE_LIMITED',
    message: 'Too many admin mutations. Please slow down.',
  });

  // --- Public referral verification (same-origin + legacy alias) ---
  const publicRouter = Router();
  publicRouter.use(scopedAffiliateHeaders);

  const handlePublicVerify = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const mongo = await ensureLiveMongo();
      if (!mongo) {
        res.status(503).json({
          code: 'AFFILIATE_UNAVAILABLE',
          error: 'Referral verification is temporarily unavailable.',
        });
        return;
      }
      if (!config.secretsReady || !config.referralTokenSecret) {
        res.status(503).json({
          code: 'AFFILIATE_CONFIG_MISSING',
          error: 'Referral verification is not configured on this server yet.',
        });
        return;
      }
      const code = req.body?.referralCode;
      const result = await verifyPublicReferralCode(mongo.db, config.referralTokenSecret, code);
      if (!result.valid) {
        res.status(200).json({ valid: false });
        return;
      }
      res.status(200).json({
        valid: true,
        displayName: result.displayName,
        confirmationToken: result.confirmationToken,
        expiresAt: result.expiresAt,
      });
    } catch (err) {
      next(err);
    }
  };

  publicRouter.post('/api/public/referrals/verify', verifyLimiter, handlePublicVerify);
  publicRouter.post('/public/referrals/verify', verifyLimiter, handlePublicVerify);
  publicRouter.use(handleAffiliateError);
  app.use(publicRouter);

  // --- Customer Affiliate routes (/api/affiliate/*) ---
  const customerRouter = Router();
  customerRouter.use(scopedAffiliateHeaders, requireMongo);

  customerRouter.get('/me', requireUser, async (req, res, next) => {
    try {
      const mongo = getMongo()!;
      const user = toAffiliateUser(req);
      const data = await getAffiliateMe(mongo.db, user);
      let adminRole: string | null = null;
      try {
        const admin = await resolveAffiliateAdmin(
          mongo.db,
          user,
          config.superAdminEmail,
          mongo.runInTransaction
        );
        adminRole = admin?.role ?? null;
      } catch {
        adminRole = null;
      }
      res.json({ ...data, adminRole });
    } catch (err) {
      next(err);
    }
  });

  customerRouter.post('/apply', requireUser, applyLimiter, async (req, res, next) => {
    try {
      const profile = await applyForAffiliateProgram(getMongo()!.db, toAffiliateUser(req), {
        displayName: req.body?.displayName,
      });
      res.status(201).json({ profile });
    } catch (err) {
      next(err);
    }
  });

  customerRouter.patch('/payout-bank', requireUserFresh, payoutBankLimiter, async (req, res, next) => {
    try {
      const payoutBank = await updatePayoutBank(getMongo()!.db, toAffiliateUser(req), {
        bankName: req.body?.bankName,
        bankCode: req.body?.bankCode,
        accountNumber: req.body?.accountNumber,
        accountName: req.body?.accountName,
      });
      res.json({ payoutBank });
    } catch (err) {
      next(err);
    }
  });

  customerRouter.get('/referrals', requireUser, async (req, res, next) => {
    try {
      const result = await listAffiliateReferrals(getMongo()!.db, req.authUser!.uid, {
        limit: req.query.limit,
        skip: req.query.skip,
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  customerRouter.get('/commissions', requireUser, async (req, res, next) => {
    try {
      const result = await listAffiliateCommissions(getMongo()!.db, req.authUser!.uid, {
        limit: req.query.limit,
        skip: req.query.skip,
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  customerRouter.get('/ledger', requireUser, async (req, res, next) => {
    try {
      const result = await listAffiliateLedger(getMongo()!.db, req.authUser!.uid, {
        limit: req.query.limit,
        skip: req.query.skip,
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  customerRouter.get('/withdrawals', requireUser, async (req, res, next) => {
    try {
      const result = await listAffiliateWithdrawals(getMongo()!.db, req.authUser!.uid, {
        limit: req.query.limit,
        skip: req.query.skip,
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  customerRouter.post('/withdrawals', requireUserFresh, withdrawalLimiter, async (req, res, next) => {
    try {
      const withdrawal = await requestWithdrawal(getMongo()!, {
        affiliateUid: req.authUser!.uid,
        amountMinor: req.body?.amountMinor,
      });
      res.status(201).json({ withdrawal });
    } catch (err) {
      next(err);
    }
  });

  customerRouter.use(handleAffiliateError);
  app.use('/api/affiliate', customerRouter);

  // --- Admin Affiliate routes (/api/admin/affiliates/*) ---
  const adminRouter = Router();
  adminRouter.use(scopedAffiliateHeaders, requireMongo);

  adminRouter.get('/overview', requireUser, requireAnyAdmin, async (req, res, next) => {
    try {
      const overview = await getAdminOverview(getMongo()!.db);
      res.json({ ...overview, currentAdminRole: req.affiliateAdmin!.role });
    } catch (err) {
      next(err);
    }
  });

  adminRouter.get('/ledger-audit', requireUser, requireAnyAdmin, async (_req, res, next) => {
    try {
      const report = await runLedgerConservationAudit(getMongo()!.db);
      res.json(report);
    } catch (err) {
      next(err);
    }
  });

  adminRouter.get('/withdrawals', requireUser, requireAnyAdmin, async (req, res, next) => {
    try {
      const data = await listWithdrawalsForAdmin(getMongo()!.db, {
        status: req.query.status,
        limit: req.query.limit,
        skip: req.query.skip,
      });
      res.json(data);
    } catch (err) {
      next(err);
    }
  });

  adminRouter.post(
    '/withdrawals/:id/mark-processing',
    requireUserFresh,
    requireManager,
    mutationLimiter,
    async (req, res, next) => {
      try {
        const withdrawal = await markWithdrawalProcessing(getMongo()!, {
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

  adminRouter.post(
    '/withdrawals/:id/mark-paid',
    requireUserFresh,
    requireManager,
    mutationLimiter,
    async (req, res, next) => {
      try {
        const withdrawal = await markWithdrawalPaid(getMongo()!, {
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

  adminRouter.post(
    '/withdrawals/:id/reject',
    requireUserFresh,
    requireManager,
    mutationLimiter,
    async (req, res, next) => {
      try {
        const withdrawal = await rejectWithdrawal(getMongo()!, {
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

  adminRouter.get('/commissions', requireUser, requireAnyAdmin, async (req, res, next) => {
    try {
      const data = await listCommissionsForAdmin(getMongo()!.db, {
        status: req.query.status,
        limit: req.query.limit,
        skip: req.query.skip,
      });
      res.json(data);
    } catch (err) {
      next(err);
    }
  });

  adminRouter.post(
    '/commissions/:id/resolve',
    requireUserFresh,
    requireManager,
    mutationLimiter,
    async (req, res, next) => {
      try {
        const commission = await resolveManualReviewCommission(
          getMongo()!,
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

  adminRouter.patch(
    '/settings',
    requireUserFresh,
    requireSuperAdmin,
    mutationLimiter,
    async (req, res, next) => {
      try {
        const settings = await updateAffiliateSettings(getMongo()!.db, req.affiliateAdmin!, {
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

  adminRouter.get('/admins', requireUser, requireSuperAdmin, async (_req, res, next) => {
    try {
      const items = await listAffiliateAdmins(getMongo()!.db);
      res.json({ items });
    } catch (err) {
      next(err);
    }
  });

  adminRouter.put(
    '/admins',
    requireUserFresh,
    requireSuperAdmin,
    mutationLimiter,
    async (req, res, next) => {
      try {
        const admin = await upsertAffiliateAdmin(
          getMongo()!.db,
          req.affiliateAdmin!,
          config.superAdminEmail,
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

  adminRouter.get('/', requireUser, requireAnyAdmin, async (req, res, next) => {
    try {
      const data = await listAffiliatesForAdmin(getMongo()!.db, {
        status: req.query.status,
        limit: req.query.limit,
        skip: req.query.skip,
      });
      res.json(data);
    } catch (err) {
      next(err);
    }
  });

  adminRouter.get('/:uid', requireUser, requireAnyAdmin, async (req, res, next) => {
    try {
      const detail = await getAffiliateDetailForAdmin(getMongo()!.db, req.params.uid);
      res.json(detail);
    } catch (err) {
      next(err);
    }
  });

  adminRouter.post(
    '/:uid/approve',
    requireUserFresh,
    requireManager,
    mutationLimiter,
    async (req, res, next) => {
      try {
        const profile = await approveAffiliateApplication(
          getMongo()!,
          req.params.uid,
          req.affiliateAdmin!
        );
        res.json({ profile });
      } catch (err) {
        next(err);
      }
    }
  );

  adminRouter.post(
    '/:uid/reject',
    requireUserFresh,
    requireManager,
    mutationLimiter,
    async (req, res, next) => {
      try {
        const profile = await rejectAffiliateApplication(
          getMongo()!,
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

  adminRouter.post(
    '/:uid/suspension',
    requireUserFresh,
    requireManager,
    mutationLimiter,
    async (req, res, next) => {
      try {
        if (typeof req.body?.suspended !== 'boolean') {
          res.status(400).json({
            code: 'INVALID_INPUT',
            error: 'suspended must be a boolean (true or false).',
          });
          return;
        }
        const profile = await setAffiliateWithdrawalSuspension(
          getMongo()!.db,
          req.params.uid,
          req.affiliateAdmin!,
          {
            suspended: req.body.suspended,
            reason: req.body?.reason,
          }
        );
        res.json({ profile });
      } catch (err) {
        next(err);
      }
    }
  );

  adminRouter.use(handleAffiliateError);
  app.use('/api/admin/affiliates', adminRouter);
}
