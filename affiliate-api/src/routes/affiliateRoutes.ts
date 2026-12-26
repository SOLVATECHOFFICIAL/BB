import { Router } from 'express';
import type { MongoContext } from '../db/mongoClient.ts';
import { createRequireVerifiedUser, type TokenVerifier } from '../middleware/auth.ts';
import { createRateLimiter } from '../middleware/rateLimit.ts';
import {
  applyForAffiliateProgram,
  getAffiliateMe,
  listAffiliateCommissions,
  listAffiliateLedger,
  listAffiliateReferrals,
  listAffiliateWithdrawals,
  updatePayoutBank,
} from '../services/affiliateService.ts';
import { requestWithdrawal } from '../services/withdrawalService.ts';

export function createAffiliateRoutes(
  mongo: MongoContext,
  verifyToken: TokenVerifier
): Router {
  const router = Router();
  const requireUser = createRequireVerifiedUser(verifyToken, { checkRevoked: false });
  const requireUserFresh = createRequireVerifiedUser(verifyToken, { checkRevoked: true });

  const withdrawalLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 5,
    keyFn: (req) => `wdr:${req.authUser?.uid ?? 'anon'}`,
    code: 'RATE_LIMITED',
    message: 'Too many withdrawal requests. Please wait a minute.',
  });

  router.get('/api/affiliate/me', requireUser, async (req, res, next) => {
    try {
      const data = await getAffiliateMe(mongo.db, req.authUser!);
      res.json(data);
    } catch (err) {
      next(err);
    }
  });

  router.post('/api/affiliate/apply', requireUser, async (req, res, next) => {
    try {
      const profile = await applyForAffiliateProgram(mongo.db, req.authUser!, {
        displayName: req.body?.displayName,
      });
      res.status(201).json({ profile });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/api/affiliate/payout-bank', requireUserFresh, async (req, res, next) => {
    try {
      const payoutBank = await updatePayoutBank(mongo.db, req.authUser!, {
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

  router.get('/api/affiliate/referrals', requireUser, async (req, res, next) => {
    try {
      const result = await listAffiliateReferrals(mongo.db, req.authUser!.uid, {
        limit: req.query.limit,
        skip: req.query.skip,
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.get('/api/affiliate/commissions', requireUser, async (req, res, next) => {
    try {
      const result = await listAffiliateCommissions(mongo.db, req.authUser!.uid, {
        limit: req.query.limit,
        skip: req.query.skip,
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.get('/api/affiliate/ledger', requireUser, async (req, res, next) => {
    try {
      const result = await listAffiliateLedger(mongo.db, req.authUser!.uid, {
        limit: req.query.limit,
        skip: req.query.skip,
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.get('/api/affiliate/withdrawals', requireUser, async (req, res, next) => {
    try {
      const result = await listAffiliateWithdrawals(mongo.db, req.authUser!.uid, {
        limit: req.query.limit,
        skip: req.query.skip,
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/api/affiliate/withdrawals',
    requireUserFresh,
    withdrawalLimiter,
    async (req, res, next) => {
      try {
        const withdrawal = await requestWithdrawal(mongo, {
          affiliateUid: req.authUser!.uid,
          amountMinor: req.body?.amountMinor,
        });
        res.status(201).json({ withdrawal });
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
}
