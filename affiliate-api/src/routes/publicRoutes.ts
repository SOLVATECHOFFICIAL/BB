import { Router } from 'express';
import type { MongoContext } from '../db/mongoClient.ts';
import { createRateLimiter, getClientIp } from '../middleware/rateLimit.ts';
import { verifyPublicReferralCode } from '../services/attributionService.ts';

export function createPublicRoutes(mongo: MongoContext, referralTokenSecret: string): Router {
  const router = Router();

  const verifyLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 20,
    keyFn: (req) => `ref_verify:${getClientIp(req)}`,
    code: 'RATE_LIMITED',
    message: 'Too many referral verification attempts. Please wait a minute.',
  });

  router.get('/health', async (_req, res) => {
    try {
      await mongo.db.command({ ping: 1 });
      res.status(200).json({ ok: true, service: 'phantom-affiliate-api' });
    } catch {
      res.status(503).json({ ok: false, service: 'phantom-affiliate-api' });
    }
  });

  router.post('/public/referrals/verify', verifyLimiter, async (req, res, next) => {
    try {
      const code = req.body?.referralCode;
      const result = await verifyPublicReferralCode(mongo.db, referralTokenSecret, code);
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
  });

  return router;
}
