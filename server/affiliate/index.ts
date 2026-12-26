import type { InProcessAffiliateHandler } from '../affiliateEventClient.ts';
import { createNotification } from '../notificationService.ts';
import { appendAuditLog } from './auditService.ts';
import {
  finalizeReferralAttribution,
  releaseReferralReservation,
  reserveReferralAttribution,
} from './attributionService.ts';
import { processPurchaseEvent } from './commissionService.ts';
import type { AffiliateModuleConfig } from './config.ts';
import type { AffiliateMongoContext } from './mongoContext.ts';
import { AFFILIATE_COLLECTIONS } from './schema.ts';
import {
  AffiliateHttpError,
  type AffiliateProfileDoc,
  type AffiliateStatsDoc,
  type CommissionDoc,
  type PurchaseEventPayload,
  type WithdrawalDoc,
} from './types.ts';

export { loadAffiliateConfig, COMMISSION_RATE_BPS, type AffiliateModuleConfig } from './config.ts';
export { AFFILIATE_COLLECTIONS } from './schema.ts';
export {
  createAffiliateMongoContext,
  getAffiliateMongoContext,
  isAffiliateMongoContextFresh,
  type AffiliateMongoContext,
} from './mongoContext.ts';
export {
  buildBootstrapAdminId,
  ensureAffiliateCollectionsAndIndexes,
  seedAffiliateDefaults,
} from './bootstrap.ts';
export { mountAffiliateRoutes, type MountAffiliateRoutesDeps } from './routes.ts';
export {
  runInProcessReconciliationCycle,
  startAffiliateReconciler,
  type ReconcileCycleReport,
} from './reconciler.ts';

/**
 * Builds the in-process bridge registered with `registerInProcessAffiliateHandler()`
 * so PHANTOM's registration, payment approval, and paid license redemption flows
 * notify Affiliate directly in-process with zero HTTP overhead.
 */
export function createInProcessAffiliateHandler(
  getMongo: () => AffiliateMongoContext | null,
  config: AffiliateModuleConfig
): InProcessAffiliateHandler {
  return {
    async reserveReferral(params) {
      const mongo = getMongo();
      if (!mongo) {
        return {
          ok: false,
          status: 503,
          error: 'Affiliate referral service is temporarily unavailable.',
        };
      }
      if (!config.secretsReady || !config.referralTokenSecret || !config.hashSalt) {
        return {
          ok: false,
          status: 503,
          error: 'Affiliate referral signing is not configured on this server.',
        };
      }
      try {
        const result = await reserveReferralAttribution(mongo, {
          referralTokenSecret: config.referralTokenSecret,
          hashSalt: config.hashSalt,
          confirmationToken: params.confirmationToken,
          email: params.email,
          phone: params.phone,
        });
        return { ok: true, reservationId: result.reservationId };
      } catch (err) {
        if (err instanceof AffiliateHttpError) {
          return { ok: false, status: err.status, error: err.message };
        }
        return {
          ok: false,
          status: 500,
          error: err instanceof Error ? err.message : 'Referral reservation failed.',
        };
      }
    },

    async finalizeReferral(params) {
      const mongo = getMongo();
      if (!mongo || !config.hashSalt) return false;
      try {
        const result = await finalizeReferralAttribution(mongo, {
          reservationId: params.reservationId,
          customerUid: params.customerUid,
          email: params.email,
          phone: params.phone,
          hashSalt: config.hashSalt,
          finalizedVia: params.finalizedVia,
        });
        return result.outcome === 'attributed' || result.outcome === 'already_attributed';
      } catch (err) {
        console.warn(
          '[affiliate] finalizeReferral in-process warning:',
          err instanceof Error ? err.message : String(err)
        );
        return false;
      }
    },

    async releaseReferral(params) {
      const mongo = getMongo();
      if (!mongo) return;
      try {
        await releaseReferralReservation(mongo.db, {
          reservationId: params.reservationId,
          reason: params.reason,
        });
      } catch (err) {
        console.warn(
          '[affiliate] releaseReferral in-process warning:',
          err instanceof Error ? err.message : String(err)
        );
      }
    },

    async processPurchase(event) {
      const mongo = getMongo();
      if (!mongo) {
        return { ok: false, error: 'Affiliate module is not ready yet.' };
      }
      try {
        const result = await processPurchaseEvent(mongo, event as PurchaseEventPayload);
        if (result.outcome === 'commission_created' && result.commissionId) {
          void mongo.db
            .collection<CommissionDoc>(AFFILIATE_COLLECTIONS.commissions)
            .findOne({ _id: result.commissionId })
            .then((com) => {
              if (!com) return;
              const amountNgn = (com.commissionAmountMinor / 100).toLocaleString('en-NG', {
                maximumFractionDigits: 2,
              });
              void createNotification({
                recipientUid: com.affiliateUid,
                recipientRole: 'customer',
                type: 'affiliate_commission_credited',
                title: 'New Affiliate Commission!',
                message: `You earned ₦${amountNgn} from a ${com.planName} purchase.`,
                severity: 'important',
                linkTab: 'affiliate',
              }).catch(() => undefined);
            })
            .catch(() => undefined);
        } else if (result.outcome === 'needs_manual_review' && result.commissionId) {
          void createNotification({
            recipientRole: 'admin',
            type: 'affiliate_commission_review',
            title: 'Commission Needs Manual Review',
            message: 'An affiliate commission event was flagged for manual review in Admin Hub.',
            severity: 'important',
            linkTab: 'admin',
          }).catch(() => undefined);
        }
        return { ok: result.ok, ackEventId: result.ackEventId, error: null };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'In-process commission processing failed.',
        };
      }
    },

    async checkCanDeleteCustomer(uid) {
      const mongo = getMongo();
      if (!mongo) return { ok: true };
      try {
        const [profile, stats, activeWithdrawal] = await Promise.all([
          mongo.db
            .collection<AffiliateProfileDoc>(AFFILIATE_COLLECTIONS.affiliateProfiles)
            .findOne({ _id: uid }),
          mongo.db
            .collection<AffiliateStatsDoc>(AFFILIATE_COLLECTIONS.affiliateStats)
            .findOne({ _id: uid }),
          mongo.db
            .collection<WithdrawalDoc>(AFFILIATE_COLLECTIONS.withdrawals)
            .findOne({ affiliateUid: uid, status: { $in: ['pending', 'processing'] } }),
        ]);
        if (activeWithdrawal) {
          return {
            ok: false,
            reason:
              'This user has a pending or processing affiliate withdrawal. Settle or reject it before deleting the account.',
          };
        }
        if (
          profile &&
          (profile.status === 'active' || profile.status === 'pending') &&
          ((stats?.availableBalanceMinor ?? 0) > 0 || (stats?.reservedBalanceMinor ?? 0) > 0)
        ) {
          return {
            ok: false,
            reason:
              'This user is an affiliate with an unpaid balance. Settle their affiliate balance before deleting the account.',
          };
        }
        return { ok: true };
      } catch (err) {
        console.warn(
          '[affiliate] checkCanDeleteCustomer warning:',
          err instanceof Error ? err.message : String(err)
        );
        return { ok: true };
      }
    },

    async notifyPaidLicenseRevoked(params) {
      const mongo = getMongo();
      if (!mongo || params.revokedCodeHashes.length === 0) return;
      try {
        const commissionsCol = mongo.db.collection<CommissionDoc>(AFFILIATE_COLLECTIONS.commissions);
        const matches = await commissionsCol
          .find({
            sourceType: 'paid_license_key',
            sourceId: { $in: params.revokedCodeHashes },
          })
          .toArray();
        const nowIso = new Date().toISOString();
        for (const com of matches) {
          await commissionsCol.updateOne(
            { _id: com._id },
            {
              $set: {
                'metadata.licenseRevokedAt': nowIso,
                'metadata.licenseRevokedBy': params.actorUid,
                'metadata.licenseRevokedNote': params.note ?? null,
                'metadata.revocationReviewNeeded': true,
              },
            }
          );
          await appendAuditLog(mongo.db, {
            actorUid: params.actorUid,
            actorRole: 'phantom_admin',
            action: 'paid_license_revoked_review_alert',
            targetType: 'commission',
            targetId: com._id,
            before: { status: com.status, commissionAmountMinor: com.commissionAmountMinor },
            after: { revocationReviewNeeded: true, licenseRevokedAt: nowIso },
            note: params.note ?? 'Redeemed paid license key was revoked by admin.',
          });
        }
      } catch (err) {
        console.warn(
          '[affiliate] notifyPaidLicenseRevoked warning:',
          err instanceof Error ? err.message : String(err)
        );
      }
    },
  };
}
