import {
  hashAffiliateEmail,
  hashAffiliatePhone,
  type InProcessAffiliateHandler,
} from '../affiliateEventClient.ts';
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
  type AffiliateAdminDoc,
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

function isDisconnectedMongoError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: unknown; message?: unknown };
  const name = String(e.name ?? '');
  const message = String(e.message ?? '');
  return (
    /MongoNotConnectedError|MongoClientClosedError|MongoPoolClearedError/i.test(name) ||
    /client must be connected|topology is closed|pool is closed/i.test(message)
  );
}

/**
 * Builds the in-process bridge registered with `registerInProcessAffiliateHandler()`
 * so PHANTOM's registration, payment approval, and paid license redemption flows
 * notify Affiliate directly in-process with zero HTTP overhead.
 */
export function createInProcessAffiliateHandler(
  getMongo: () => AffiliateMongoContext | null,
  config: AffiliateModuleConfig,
  refreshMongo?: () => Promise<AffiliateMongoContext | null>
): InProcessAffiliateHandler {
  const ensureMongo = async (forceRefresh = false): Promise<AffiliateMongoContext | null> => {
    if (!forceRefresh) {
      const current = getMongo();
      if (current) return current;
    }
    if (refreshMongo) {
      return refreshMongo();
    }
    return getMongo();
  };

  return {
    async reserveReferral(params) {
      let mongo = await ensureMongo();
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
      for (let attempt = 0; attempt < 2; attempt += 1) {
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
          if (attempt === 0 && isDisconnectedMongoError(err) && refreshMongo) {
            const refreshed = await ensureMongo(true);
            if (refreshed) {
              mongo = refreshed;
              continue;
            }
          }
          if (err instanceof AffiliateHttpError) {
            return { ok: false, status: err.status, error: err.message };
          }
          if (isDisconnectedMongoError(err)) {
            return {
              ok: false,
              status: 503,
              error: 'Affiliate referral database is reconnecting. Please try signing up again in a moment.',
            };
          }
          return {
            ok: false,
            status: 500,
            error: err instanceof Error ? err.message : 'Referral reservation failed.',
          };
        }
      }
      return {
        ok: false,
        status: 503,
        error: 'Affiliate referral service is temporarily unavailable.',
      };
    },

    async finalizeReferral(params) {
      let mongo = await ensureMongo();
      if (!mongo || !config.hashSalt) return false;
      for (let attempt = 0; attempt < 2; attempt += 1) {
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
          if (attempt === 0 && isDisconnectedMongoError(err) && refreshMongo) {
            const refreshed = await ensureMongo(true);
            if (refreshed) {
              mongo = refreshed;
              continue;
            }
          }
          console.warn(
            '[affiliate] finalizeReferral in-process warning:',
            err instanceof Error ? err.message : String(err)
          );
          return false;
        }
      }
      return false;
    },

    async releaseReferral(params) {
      let mongo = await ensureMongo();
      if (!mongo) return;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          await releaseReferralReservation(mongo.db, {
            reservationId: params.reservationId,
            reason: params.reason,
          });
          return;
        } catch (err) {
          if (attempt === 0 && isDisconnectedMongoError(err) && refreshMongo) {
            const refreshed = await ensureMongo(true);
            if (refreshed) {
              mongo = refreshed;
              continue;
            }
          }
          console.warn(
            '[affiliate] releaseReferral in-process warning:',
            err instanceof Error ? err.message : String(err)
          );
          return;
        }
      }
    },

    async processPurchase(event) {
      let mongo = await ensureMongo();
      if (!mongo) {
        return { ok: false, error: 'Affiliate module is not ready yet.' };
      }
      for (let attempt = 0; attempt < 2; attempt += 1) {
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
          if (attempt === 0 && isDisconnectedMongoError(err) && refreshMongo) {
            const refreshed = await ensureMongo(true);
            if (refreshed) {
              mongo = refreshed;
              continue;
            }
          }
          return {
            ok: false,
            error: err instanceof Error ? err.message : 'In-process commission processing failed.',
          };
        }
      }
      return { ok: false, error: 'Affiliate module is temporarily unavailable.' };
    },

    async checkCanDeleteCustomer(uid) {
      const mongo = await ensureMongo();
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

    async purgeDeletedCustomer(params) {
      let mongo = await ensureMongo();
      if (!mongo) return { deletedTotal: 0 };
      const uid = String(params.uid ?? '').trim();
      const email = String(params.email ?? '').trim().toLowerCase();
      const phone = String(params.phone ?? '').trim();
      if (!uid) return { deletedTotal: 0 };

      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          const db = mongo.db;
          const profileFilter = email
            ? { $or: [{ _id: uid }, { email }] }
            : { _id: uid };
          const adminDeleteFilter =
            email && email !== config.superAdminEmail.trim().toLowerCase()
              ? { $or: [{ _id: uid }, { email }] }
              : { _id: uid, email: { $ne: config.superAdminEmail.trim().toLowerCase() } };

          const reservationOr: Array<Record<string, string>> = [
            { customerUid: uid },
            { affiliateUid: uid },
          ];
          if (email && config.hashSalt) {
            const emailHash = hashAffiliateEmail(email, config.hashSalt);
            if (emailHash) reservationOr.push({ emailHash });
          }
          if (phone && config.hashSalt) {
            const phoneHash = hashAffiliatePhone(phone, config.hashSalt);
            if (phoneHash) reservationOr.push({ phoneHash });
          }

          const results = await Promise.all([
            db.collection<AffiliateProfileDoc>(AFFILIATE_COLLECTIONS.affiliateProfiles).deleteMany(profileFilter),
            db.collection<AffiliateStatsDoc>(AFFILIATE_COLLECTIONS.affiliateStats).deleteMany({ _id: uid }),
            db.collection<AffiliateAdminDoc>(AFFILIATE_COLLECTIONS.affiliateAdmins).deleteMany(adminDeleteFilter),
            db.collection(AFFILIATE_COLLECTIONS.attributions).deleteMany({
              $or: [{ customerUid: uid }, { affiliateUid: uid }],
            }),
            db.collection(AFFILIATE_COLLECTIONS.referralReservations).deleteMany({
              $or: reservationOr,
            }),
            db.collection<CommissionDoc>(AFFILIATE_COLLECTIONS.commissions).deleteMany({
              $or: [{ affiliateUid: uid }, { customerUid: uid }],
            }),
            db.collection(AFFILIATE_COLLECTIONS.affiliateLedger).deleteMany({ affiliateUid: uid }),
            db.collection<WithdrawalDoc>(AFFILIATE_COLLECTIONS.withdrawals).deleteMany({ affiliateUid: uid }),
            db.collection(AFFILIATE_COLLECTIONS.processedEvents).deleteMany({ customerUid: uid }),
          ]);

          const deletedTotal = results.reduce((sum, r) => sum + Number(r.deletedCount ?? 0), 0);
          if (deletedTotal > 0) {
            await appendAuditLog(db, {
              actorUid: params.actorUid,
              actorRole: 'phantom_admin',
              action: 'affiliate_customer_purged',
              targetType: 'customer',
              targetId: uid,
              after: { deletedTotal },
              note: 'Purged all affiliate records during admin account deletion.',
            }).catch(() => undefined);
          }
          return { deletedTotal };
        } catch (err) {
          if (attempt === 0 && isDisconnectedMongoError(err) && refreshMongo) {
            const refreshed = await ensureMongo(true);
            if (refreshed) {
              mongo = refreshed;
              continue;
            }
          }
          console.warn(
            '[affiliate] purgeDeletedCustomer warning:',
            err instanceof Error ? err.message : String(err)
          );
          return { deletedTotal: 0 };
        }
      }
      return { deletedTotal: 0 };
    },

    async notifyPaidLicenseRevoked(params) {
      const mongo = await ensureMongo();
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
