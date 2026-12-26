import { Router, type Express, type NextFunction, type Request, type Response } from 'express';
import { bumpAffiliateSync } from '../adminSyncVersion.ts';
import { createNotification } from '../notificationService.ts';
import {
  approveAffiliateApplication,
  deleteAffiliateCompletely,
  getAdminOverview,
  getAffiliateDetailForAdmin,
  listAffiliateAdmins,
  listAffiliatesForAdmin,
  listCommissionsForAdmin,
  listWithdrawalsForAdmin,
  rejectAffiliateApplication,
  removeAffiliateAdmin,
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
import { isMongoDuplicateKeyError } from './crypto.ts';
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
  const errName = err instanceof Error ? err.name : '';
  const message = err instanceof Error ? err.message : 'Internal affiliate service error.';
  if (isMongoDuplicateKeyError(err)) {
    console.error('[affiliate-routes] duplicate key conflict:', message);
    res.status(409).json({
      code: 'CONFLICT',
      error: 'A conflicting affiliate record already exists. Please refresh and try again.',
    });
    return;
  }
  if (
    errName.includes('MongoNetwork') ||
    errName.includes('MongoServerSelection') ||
    errName.includes('MongoNotConnected') ||
    errName.includes('MongoClientClosed') ||
    /client must be connected|topology is closed|connection timed out|pool is closed/i.test(message)
  ) {
    console.error('[affiliate-routes] database unavailable:', errName, message);
    res.status(503).json({
      code: 'AFFILIATE_UNAVAILABLE',
      error: 'Affiliate service is temporarily unavailable. Please try again in a moment.',
    });
    return;
  }
  console.error('[affiliate-routes] error:', errName, message);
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
    if (!refreshMongo) return null;
    const first = await refreshMongo();
    if (first) return first;
    // Brief retry handles transient Mongo pool rotation mid-request without failing the user click.
    await new Promise((r) => setTimeout(r, 250));
    return refreshMongo();
  };

  const requireMongo: (req: Request, res: Response, next: NextFunction) => void = (
    req,
    res,
    next
  ) => {
    const current = getMongo();
    if (current) {
      req.affiliateMongo = current;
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
    void ensureLiveMongo()
      .then((refreshed) => {
        if (!refreshed) {
          res.status(503).json({
            code: 'AFFILIATE_UNAVAILABLE',
            error: 'Affiliate service is temporarily unavailable. Please try again later.',
          });
          return;
        }
        req.affiliateMongo = refreshed;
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
      const mongo = req.affiliateMongo!;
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
      const user = toAffiliateUser(req);
      const profile = await applyForAffiliateProgram(req.affiliateMongo!.db, user, {
        displayName: req.body?.displayName,
      });
      void createNotification({
        recipientRole: 'admin',
        type: 'affiliate_application',
        title: 'New Affiliate Application',
        message: `${profile.displayName} (${profile.email}) applied to join the Affiliate Program.`,
        severity: 'important',
        linkTab: 'admin',
      }).catch(() => undefined);
      void createNotification({
        recipientUid: profile._id,
        recipientRole: 'customer',
        type: 'affiliate_application_submitted',
        title: 'Affiliate Application Received',
        message: 'Your application is pending admin review. We will notify you as soon as a decision is made.',
        severity: 'info',
        linkTab: 'affiliate',
      }).catch(() => undefined);
      bumpAffiliateSync(profile._id);
      res.status(201).json({ profile });
    } catch (err) {
      next(err);
    }
  });

  customerRouter.patch('/payout-bank', requireUserFresh, payoutBankLimiter, async (req, res, next) => {
    try {
      const payoutBank = await updatePayoutBank(req.affiliateMongo!.db, toAffiliateUser(req), {
        bankName: req.body?.bankName,
        bankCode: req.body?.bankCode,
        accountNumber: req.body?.accountNumber,
        accountName: req.body?.accountName,
        firstName: req.body?.firstName,
        secondName: req.body?.secondName,
        thirdName: req.body?.thirdName,
      });
      bumpAffiliateSync(req.authUser!.uid);
      res.json({ payoutBank });
    } catch (err) {
      next(err);
    }
  });

  customerRouter.get('/referrals', requireUser, async (req, res, next) => {
    try {
      const result = await listAffiliateReferrals(req.affiliateMongo!.db, req.authUser!.uid, {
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
      const result = await listAffiliateCommissions(req.affiliateMongo!.db, req.authUser!.uid, {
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
      const result = await listAffiliateLedger(req.affiliateMongo!.db, req.authUser!.uid, {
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
      const result = await listAffiliateWithdrawals(req.affiliateMongo!.db, req.authUser!.uid, {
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
      const withdrawal = await requestWithdrawal(req.affiliateMongo!, {
        affiliateUid: req.authUser!.uid,
        amountMinor: req.body?.amountMinor,
      });
      const amountNgn = (withdrawal.amountMinor / 100).toLocaleString('en-NG', {
        maximumFractionDigits: 2,
      });
      void createNotification({
        recipientRole: 'admin',
        type: 'affiliate_withdrawal_requested',
        title: 'New Affiliate Withdrawal Request',
        message: `${withdrawal.payoutBankSnapshot.accountName} requested ₦${amountNgn} to ${withdrawal.payoutBankSnapshot.bankName}.`,
        severity: 'important',
        linkTab: 'admin',
      }).catch(() => undefined);
      bumpAffiliateSync(req.authUser!.uid);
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
      const overview = await getAdminOverview(req.affiliateMongo!.db);
      res.json({ ...overview, currentAdminRole: req.affiliateAdmin!.role });
    } catch (err) {
      next(err);
    }
  });

  adminRouter.get('/ledger-audit', requireUser, requireAnyAdmin, async (req, res, next) => {
    try {
      const report = await runLedgerConservationAudit(req.affiliateMongo!.db);
      res.json(report);
    } catch (err) {
      next(err);
    }
  });

  adminRouter.get('/withdrawals', requireUser, requireAnyAdmin, async (req, res, next) => {
    try {
      const data = await listWithdrawalsForAdmin(req.affiliateMongo!.db, {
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
        const withdrawal = await markWithdrawalProcessing(req.affiliateMongo!, {
          withdrawalId: req.params.id,
          actorUid: req.affiliateAdmin!.uid,
          actorRole: req.affiliateAdmin!.role,
          note: typeof req.body?.note === 'string' ? req.body.note : null,
        });
        const amountNgn = (withdrawal.amountMinor / 100).toLocaleString('en-NG', {
          maximumFractionDigits: 2,
        });
        void createNotification({
          recipientUid: withdrawal.affiliateUid,
          recipientRole: 'customer',
          type: 'affiliate_withdrawal_processing',
          title: 'Withdrawal Processing',
          message: `Your withdrawal of ₦${amountNgn} is now being processed by PHANTOM admin.`,
          severity: 'info',
          linkTab: 'affiliate',
        }).catch(() => undefined);
        bumpAffiliateSync(withdrawal.affiliateUid);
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
        const withdrawal = await markWithdrawalPaid(req.affiliateMongo!, {
          withdrawalId: req.params.id,
          payoutReference: String(req.body?.payoutReference ?? ''),
          actorUid: req.affiliateAdmin!.uid,
          actorRole: req.affiliateAdmin!.role,
          note: typeof req.body?.note === 'string' ? req.body.note : null,
        });
        const amountNgn = (withdrawal.amountMinor / 100).toLocaleString('en-NG', {
          maximumFractionDigits: 2,
        });
        void createNotification({
          recipientUid: withdrawal.affiliateUid,
          recipientRole: 'customer',
          type: 'affiliate_withdrawal_paid',
          title: 'Affiliate Payout Sent!',
          message: `Your withdrawal of ₦${amountNgn} has been paid. Ref: ${withdrawal.payoutReference || 'N/A'}.`,
          severity: 'important',
          linkTab: 'affiliate',
        }).catch(() => undefined);
        bumpAffiliateSync(withdrawal.affiliateUid);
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
        const reason = String(req.body?.reason ?? '');
        const withdrawal = await rejectWithdrawal(req.affiliateMongo!, {
          withdrawalId: req.params.id,
          reason,
          actorUid: req.affiliateAdmin!.uid,
          actorRole: req.affiliateAdmin!.role,
        });
        const amountNgn = (withdrawal.amountMinor / 100).toLocaleString('en-NG', {
          maximumFractionDigits: 2,
        });
        void createNotification({
          recipientUid: withdrawal.affiliateUid,
          recipientRole: 'customer',
          type: 'affiliate_withdrawal_rejected',
          title: 'Withdrawal Rejected',
          message: `Your ₦${amountNgn} withdrawal was rejected and reserved funds were returned to your available balance.${reason ? ` Reason: ${reason}` : ''}`,
          severity: 'important',
          linkTab: 'affiliate',
        }).catch(() => undefined);
        bumpAffiliateSync(withdrawal.affiliateUid);
        res.json({ withdrawal });
      } catch (err) {
        next(err);
      }
    }
  );

  adminRouter.get('/commissions', requireUser, requireAnyAdmin, async (req, res, next) => {
    try {
      const data = await listCommissionsForAdmin(req.affiliateMongo!.db, {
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
          req.affiliateMongo!,
          req.params.id,
          req.affiliateAdmin!,
          {
            eligibleAmountMinor: req.body?.eligibleAmountMinor,
            note: req.body?.note,
          }
        );
        const amountNgn = (commission.commissionAmountMinor / 100).toLocaleString('en-NG', {
          maximumFractionDigits: 2,
        });
        void createNotification({
          recipientUid: commission.affiliateUid,
          recipientRole: 'customer',
          type: 'affiliate_commission_credited',
          title: 'Affiliate Commission Credited!',
          message: `Manual review complete: ₦${amountNgn} has been credited to your affiliate balance (${commission.planName}).`,
          severity: 'important',
          linkTab: 'affiliate',
        }).catch(() => undefined);
        bumpAffiliateSync(commission.affiliateUid);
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
        const settings = await updateAffiliateSettings(req.affiliateMongo!.db, req.affiliateAdmin!, {
          minWithdrawalMinor: req.body?.minWithdrawalMinor,
          withdrawalsEnabled: req.body?.withdrawalsEnabled,
          processingScheduleText: req.body?.processingScheduleText,
          programOpen: req.body?.programOpen,
        });
        bumpAffiliateSync();
        res.json({ settings });
      } catch (err) {
        next(err);
      }
    }
  );

  adminRouter.get('/admins', requireUser, requireSuperAdmin, async (req, res, next) => {
    try {
      const items = await listAffiliateAdmins(req.affiliateMongo!.db);
      res.json({
        items,
        primarySuperAdminEmail: config.superAdminEmail.trim().toLowerCase(),
      });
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
          req.affiliateMongo!.db,
          req.affiliateAdmin!,
          config.superAdminEmail,
          {
            email: req.body?.email,
            uid: req.body?.uid,
            role: req.body?.role,
            active: req.body?.active,
          }
        );
        bumpAffiliateSync();
        res.json({ admin });
      } catch (err) {
        next(err);
      }
    }
  );

  adminRouter.delete(
    '/admins/:id',
    requireUserFresh,
    requireSuperAdmin,
    mutationLimiter,
    async (req, res, next) => {
      try {
        const removed = await removeAffiliateAdmin(
          req.affiliateMongo!.db,
          req.affiliateAdmin!,
          config.superAdminEmail,
          req.params.id
        );
        bumpAffiliateSync();
        res.json({ removed });
      } catch (err) {
        next(err);
      }
    }
  );

  adminRouter.get('/', requireUser, requireAnyAdmin, async (req, res, next) => {
    try {
      const data = await listAffiliatesForAdmin(req.affiliateMongo!.db, {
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
      const detail = await getAffiliateDetailForAdmin(req.affiliateMongo!.db, req.params.uid);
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
          req.affiliateMongo!,
          req.params.uid,
          req.affiliateAdmin!
        );
        void createNotification({
          recipientUid: profile._id,
          recipientRole: 'customer',
          type: 'affiliate_approved',
          title: 'Affiliate Application Approved!',
          message: `Welcome to the PHANTOM Affiliate Program! Your referral code is ${profile.referralCode || 'ready'}. Share it to earn 15% on eligible purchases.`,
          severity: 'important',
          linkTab: 'affiliate',
        }).catch(() => undefined);
        bumpAffiliateSync(profile._id);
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
        const cleanReason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
        const profile = await rejectAffiliateApplication(
          req.affiliateMongo!,
          req.params.uid,
          req.affiliateAdmin!,
          req.body?.reason
        );
        void createNotification({
          recipientUid: profile._id,
          recipientRole: 'customer',
          type: 'affiliate_rejected',
          title: 'Affiliate Application Update',
          message: cleanReason
            ? `Your affiliate application was not approved: ${cleanReason}`
            : 'Your affiliate application was rejected by PHANTOM admin.',
          severity: 'important',
          linkTab: 'affiliate',
        }).catch(() => undefined);
        bumpAffiliateSync(profile._id);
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
          req.affiliateMongo!.db,
          req.params.uid,
          req.affiliateAdmin!,
          {
            suspended: req.body.suspended,
            reason: req.body?.reason,
          }
        );
        void createNotification({
          recipientUid: profile._id,
          recipientRole: 'customer',
          type: req.body.suspended
            ? 'affiliate_withdrawal_suspended'
            : 'affiliate_withdrawal_reinstated',
          title: req.body.suspended
            ? 'Affiliate Withdrawals Suspended'
            : 'Affiliate Withdrawals Reinstated',
          message: req.body.suspended
            ? `New withdrawal requests are temporarily paused.${profile.suspensionReason ? ` Reason: ${profile.suspensionReason}` : ''} Your referral link and commissions continue working.`
            : 'Your affiliate withdrawal privileges have been reinstated.',
          severity: 'important',
          linkTab: 'affiliate',
        }).catch(() => undefined);
        bumpAffiliateSync(profile._id);
        res.json({ profile });
      } catch (err) {
        next(err);
      }
    }
  );

  adminRouter.delete(
    '/:uid',
    requireUserFresh,
    requireManager,
    mutationLimiter,
    async (req, res, next) => {
      try {
        if (req.body?.confirm !== 'DELETE_AFFILIATE') {
          res.status(400).json({
            code: 'CONFIRMATION_REQUIRED',
            error: 'Explicit confirmation required to delete an affiliate record.',
          });
          return;
        }
        const cleanReason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
        const result = await deleteAffiliateCompletely(
          req.affiliateMongo!,
          req.params.uid,
          req.affiliateAdmin!,
          cleanReason || undefined
        );
        void createNotification({
          recipientUid: result.deletedUid,
          recipientRole: 'customer',
          type: 'affiliate_deleted',
          title: 'Affiliate Profile Removed',
          message: cleanReason
            ? `Your affiliate profile and referral code were removed by an administrator (${cleanReason}). Your PHANTOM bot account is unaffected. You may submit a new affiliate application anytime.`
            : 'Your affiliate profile and referral code were removed by an administrator. Your PHANTOM bot account is unaffected. You may submit a new affiliate application anytime.',
          severity: 'important',
          linkTab: 'affiliate',
        }).catch(() => undefined);
        bumpAffiliateSync(result.deletedUid);
        res.json({ ok: true, ...result });
      } catch (err) {
        next(err);
      }
    }
  );

  adminRouter.use(handleAffiliateError);
  app.use('/api/admin/affiliates', adminRouter);
}
