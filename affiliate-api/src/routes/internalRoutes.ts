import { Router } from 'express';
import type { MongoContext } from '../db/mongoClient.ts';
import { createRequireInternalHmac } from '../middleware/hmac.ts';
import {
  finalizeReferralAttribution,
  releaseReferralReservation,
  reserveReferralAttribution,
} from '../services/attributionService.ts';
import { processPurchaseEvent } from '../services/commissionService.ts';
import type { PurchaseEventPayload } from '../types.ts';

export function createInternalRoutes(
  mongo: MongoContext,
  params: {
    affiliateInternalSecret: string;
    referralTokenSecret: string;
    hashSalt: string;
  }
): Router {
  const router = Router();
  const requireHmac = createRequireInternalHmac(params.affiliateInternalSecret);

  router.use('/internal', requireHmac);

  router.post('/internal/attributions/reserve', async (req, res, next) => {
    try {
      const result = await reserveReferralAttribution(mongo, {
        referralTokenSecret: params.referralTokenSecret,
        hashSalt: params.hashSalt,
        confirmationToken: String(req.body?.confirmationToken ?? ''),
        email: typeof req.body?.email === 'string' ? req.body.email : null,
        phone: typeof req.body?.phone === 'string' ? req.body.phone : null,
      });
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/internal/attributions/finalize', async (req, res, next) => {
    try {
      const finalizedVia =
        req.body?.finalizedVia === 'client_retry' || req.body?.finalizedVia === 'reconciler'
          ? req.body.finalizedVia
          : 'inline';
      const result = await finalizeReferralAttribution(mongo, {
        reservationId: String(req.body?.reservationId ?? ''),
        customerUid: String(req.body?.customerUid ?? ''),
        email: typeof req.body?.email === 'string' ? req.body.email : null,
        phone: typeof req.body?.phone === 'string' ? req.body.phone : null,
        hashSalt: params.hashSalt,
        finalizedVia,
      });
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/internal/attributions/release', async (req, res, next) => {
    try {
      const result = await releaseReferralReservation(mongo.db, {
        reservationId: String(req.body?.reservationId ?? ''),
        reason: typeof req.body?.reason === 'string' ? req.body.reason : null,
      });
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/internal/events/purchase', async (req, res, next) => {
    try {
      const result = await processPurchaseEvent(mongo, req.body as PurchaseEventPayload);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
