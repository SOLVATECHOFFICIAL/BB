import crypto from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';
import {
  acknowledgeSyncedAffiliateEvents,
  collectPendingAffiliatePurchaseEvents,
  hashAffiliateEmail,
  hashAffiliatePhone,
  type AffiliateAckItem,
} from '../affiliateEventClient.ts';
import { isMongoAppStateConfigured, mongoListCollectionDocs } from '../mongoAppStateStore.ts';
import { finalizeReferralAttribution } from './attributionService.ts';
import { processPurchaseEvent } from './commissionService.ts';
import type { AffiliateMongoContext } from './mongoContext.ts';
import { AFFILIATE_COLLECTIONS } from './schema.ts';
import type {
  CommissionDoc,
  PurchaseEventPayload,
  ReferralReservationDoc,
  SyncStateDoc,
} from './types.ts';

export interface ReconcileCycleReport {
  purchasesFetched: number;
  purchasesCommitted: number;
  purchasesAcked: number;
  reservationsChecked: number;
  reservationsRecovered: number;
  reservationsExpiredUnmatched: number;
  itemErrors: number;
  status: 'ok' | 'skipped_unconfigured' | 'error';
  error: string | null;
}

export interface InProcessReconcilerDeps {
  hashSalt: string;
  getFirestoreDb: () => Firestore | null;
  listUserCandidates?: () => Promise<Array<{ id: string; data: Record<string, unknown> }>>;
  collectPendingEvents?: (db: Firestore, limit: number) => Promise<PurchaseEventPayload[]>;
  ackEvents?: (db: Firestore, acks: AffiliateAckItem[]) => Promise<{ updated: number }>;
}

function timingMatch(a: string | null, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

function toIsoString(raw: unknown): string {
  if (typeof raw === 'string' && raw.trim()) return raw;
  if (raw && typeof (raw as { toDate?: () => Date }).toDate === 'function') {
    return (raw as { toDate: () => Date }).toDate().toISOString();
  }
  return '';
}

async function defaultListUserCandidates(
  firestoreDb: Firestore | null,
  window?: { afterIso?: string; beforeIso?: string }
): Promise<Array<{ id: string; data: Record<string, unknown> }>> {
  const merged = new Map<string, { id: string; data: Record<string, unknown> }>();

  if (isMongoAppStateConfigured()) {
    try {
      const mirror = await mongoListCollectionDocs('fs_users_mirror');
      for (const doc of mirror) {
        merged.set(doc.id, doc);
      }
    } catch {
      // Non-fatal: still query Firestore below
    }
  }

  if (firestoreDb) {
    try {
      let query = firestoreDb.collection('users').orderBy('createdAt', 'desc');
      if (window?.afterIso) {
        query = query.where('createdAt', '>=', window.afterIso);
      }
      if (window?.beforeIso) {
        query = query.where('createdAt', '<=', window.beforeIso);
      }
      const snap = await query.limit(1000).get();
      for (const d of snap.docs) {
        if (!merged.has(d.id)) {
          merged.set(d.id, { id: d.id, data: d.data() as Record<string, unknown> });
        }
      }
    } catch {
      // Fallback if composite index or mixed Timestamp/string createdAt prevents ranged query
      try {
        const snap = await firestoreDb.collection('users').orderBy('createdAt', 'desc').limit(1000).get();
        for (const d of snap.docs) {
          if (!merged.has(d.id)) {
            merged.set(d.id, { id: d.id, data: d.data() as Record<string, unknown> });
          }
        }
      } catch {
        const snap = await firestoreDb.collection('users').limit(1000).get();
        for (const d of snap.docs) {
          if (!merged.has(d.id)) {
            merged.set(d.id, { id: d.id, data: d.data() as Record<string, unknown> });
          }
        }
      }
    }
  }

  return Array.from(merged.values()).sort((a, b) => {
    const aMs = Date.parse(toIsoString(a.data.createdAt));
    const bMs = Date.parse(toIsoString(b.data.createdAt));
    return (Number.isFinite(bMs) ? bMs : 0) - (Number.isFinite(aMs) ? aMs : 0);
  });
}

/**
 * In-process reconciler: zero loopback HTTP calls.
 * Reads directly from PHANTOM's authoritative collections and commits
 * idempotently into `affiliate_*` collections inside `phantom_sessions`.
 */
export async function runInProcessReconciliationCycle(
  mongo: AffiliateMongoContext,
  deps: InProcessReconcilerDeps,
  nowMs = Date.now()
): Promise<ReconcileCycleReport> {
  const firestoreDb = deps.getFirestoreDb();
  if (!firestoreDb && !deps.collectPendingEvents) {
    return {
      purchasesFetched: 0,
      purchasesCommitted: 0,
      purchasesAcked: 0,
      reservationsChecked: 0,
      reservationsRecovered: 0,
      reservationsExpiredUnmatched: 0,
      itemErrors: 0,
      status: 'skipped_unconfigured',
      error: null,
    };
  }

  const now = new Date(nowMs);
  let purchasesFetched = 0;
  let purchasesCommitted = 0;
  let purchasesAcked = 0;
  let reservationsChecked = 0;
  let reservationsRecovered = 0;
  let reservationsExpiredUnmatched = 0;
  let itemErrors = 0;

  try {
    // 1. Durable registration crash recovery FIRST so recovered customers are attributed
    // before pending purchases are evaluated on the same cycle.
    const reservationsCol = mongo.db.collection<ReferralReservationDoc>(
      AFFILIATE_COLLECTIONS.referralReservations
    );
    const unresolved = await reservationsCol
      .find({ status: 'reserved' })
      .sort({ reservedAt: 1 })
      .limit(100)
      .toArray();

    let candidatesCache: Array<{ id: string; data: Record<string, unknown> }> | null = null;
    const minAfterMs =
      unresolved.length > 0
        ? Math.min(...unresolved.map((r) => r.reservedAt.getTime() - 60_000))
        : NaN;
    const maxBeforeMs =
      unresolved.length > 0
        ? Math.max(...unresolved.map((r) => r.confirmWindowEndsAt.getTime()))
        : NaN;

    for (const resDoc of unresolved) {
      reservationsChecked += 1;
      try {
        if (deps.hashSalt && (resDoc.expectedEmailHash || resDoc.expectedPhoneHash)) {
          if (!candidatesCache) {
            candidatesCache = deps.listUserCandidates
              ? await deps.listUserCandidates()
              : await defaultListUserCandidates(firestoreDb, {
                  afterIso: Number.isFinite(minAfterMs) ? new Date(minAfterMs).toISOString() : undefined,
                  beforeIso: Number.isFinite(maxBeforeMs) ? new Date(maxBeforeMs).toISOString() : undefined,
                });
          }

          const afterMs = resDoc.reservedAt.getTime() - 60_000;
          const beforeMs = resDoc.confirmWindowEndsAt.getTime();

          let matched: { customerUid: string; email?: string; phone?: string } | null = null;
          for (const doc of candidatesCache) {
            const createdMs = Date.parse(toIsoString(doc.data.createdAt));
            // Strictly require a valid createdAt timestamp inside the reservation window.
            if (!Number.isFinite(createdMs) || createdMs < afterMs || createdMs > beforeMs) {
              continue;
            }
            const email =
              typeof doc.data.email === 'string' ? doc.data.email.trim().toLowerCase() : null;
            const phone =
              typeof doc.data.phoneNumberNormalized === 'string'
                ? doc.data.phoneNumberNormalized.trim()
                : typeof doc.data.phoneNumber === 'string'
                ? doc.data.phoneNumber.trim()
                : null;

            const candidateEmailHash = hashAffiliateEmail(email, deps.hashSalt);
            const candidatePhoneHash = hashAffiliatePhone(phone, deps.hashSalt);

            const hasExpectedEmail = Boolean(resDoc.expectedEmailHash);
            const hasExpectedPhone = Boolean(resDoc.expectedPhoneHash);

            const emailMatches = !hasExpectedEmail
              ? true
              : Boolean(candidateEmailHash && timingMatch(candidateEmailHash, resDoc.expectedEmailHash!));
            const phoneMatches = !hasExpectedPhone
              ? true
              : Boolean(candidatePhoneHash && timingMatch(candidatePhoneHash, resDoc.expectedPhoneHash!));

            // Require ALL present expected hashes to match (prevents OR-match vs AND-finalize crash loop).
            if (emailMatches && phoneMatches && (hasExpectedEmail || hasExpectedPhone)) {
              matched = {
                customerUid: typeof doc.data.uid === 'string' ? doc.data.uid : doc.id,
                email: email || undefined,
                phone: phone || undefined,
              };
              break;
            }
          }

          if (matched) {
            await finalizeReferralAttribution(mongo, {
              reservationId: resDoc._id,
              customerUid: matched.customerUid,
              email: matched.email ?? null,
              phone: matched.phone ?? null,
              hashSalt: deps.hashSalt,
              finalizedVia: 'reconciler',
              nowMs,
            });
            reservationsRecovered += 1;
            continue;
          }
        }

        if (resDoc.retainUntil.getTime() <= nowMs) {
          await reservationsCol.updateOne(
            { _id: resDoc._id, status: 'reserved' },
            {
              $set: {
                status: 'expired_unmatched',
                resolutionNote: 'no_matching_registration_within_retention_window',
              },
            }
          );
          reservationsExpiredUnmatched += 1;
        }
      } catch (itemErr) {
        itemErrors += 1;
        console.warn(
          `[affiliate-reconciler] reservation ${resDoc._id} skipped after error:`,
          itemErr instanceof Error ? itemErr.message : String(itemErr)
        );
      }
    }

    // 2. Collect pending eligible purchases directly in-process and commit idempotently.
    const collectFn =
      deps.collectPendingEvents ??
      ((db: Firestore, limit: number) =>
        collectPendingAffiliatePurchaseEvents(db, limit) as Promise<PurchaseEventPayload[]>);
    const ackFn = deps.ackEvents ?? acknowledgeSyncedAffiliateEvents;

    const events = firestoreDb
      ? await collectFn(firestoreDb, 100)
      : await collectFn(null as unknown as Firestore, 100);
    purchasesFetched = events.length;

    const ackItems: AffiliateAckItem[] = [];
    for (const ev of events) {
      try {
        const result = await processPurchaseEvent(mongo, ev, nowMs);
        if (result.ok) {
          purchasesCommitted += 1;
          ackItems.push({
            eventId: result.ackEventId,
            sourceType: ev.sourceType,
            sourceId: ev.sourceId,
          });
        }
      } catch (itemErr) {
        itemErrors += 1;
        console.warn(
          `[affiliate-reconciler] purchase ${ev.sourceType}:${ev.sourceId} skipped after error:`,
          itemErr instanceof Error ? itemErr.message : String(itemErr)
        );
      }
    }

    // Acknowledge ONLY events durably committed in `phantom_sessions`.
    if (ackItems.length > 0 && (firestoreDb || deps.ackEvents)) {
      await ackFn(firestoreDb as Firestore, ackItems);
      purchasesAcked = ackItems.length;
    }

    const pendingReviewCount = await mongo.db
      .collection<CommissionDoc>(AFFILIATE_COLLECTIONS.commissions)
      .countDocuments({ status: 'needs_manual_review' });

    await mongo.db.collection<SyncStateDoc>(AFFILIATE_COLLECTIONS.syncState).updateOne(
      { _id: 'phantom_sync' },
      {
        $set: {
          lastPurchaseReconcileAt: now,
          lastAttributionReconcileAt: now,
          lastStatus: 'ok',
          lastError: itemErrors > 0 ? `${itemErrors} item(s) deferred with errors` : null,
          pendingReviewCount,
        },
      },
      { upsert: true }
    );

    return {
      purchasesFetched,
      purchasesCommitted,
      purchasesAcked,
      reservationsChecked,
      reservationsRecovered,
      reservationsExpiredUnmatched,
      itemErrors,
      status: 'ok',
      error: null,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message.slice(0, 400) : 'reconcile_failed';
    await mongo.db.collection<SyncStateDoc>(AFFILIATE_COLLECTIONS.syncState).updateOne(
      { _id: 'phantom_sync' },
      {
        $set: {
          lastStatus: 'error',
          lastError: message,
        },
      },
      { upsert: true }
    );
    return {
      purchasesFetched,
      purchasesCommitted,
      purchasesAcked,
      reservationsChecked,
      reservationsRecovered,
      reservationsExpiredUnmatched,
      itemErrors,
      status: 'error',
      error: message,
    };
  }
}

export function startAffiliateReconciler(
  getMongo: () => AffiliateMongoContext | null | Promise<AffiliateMongoContext | null>,
  deps: InProcessReconcilerDeps & { intervalMs: number }
): { stop(): void } {
  let inFlight = false;
  let stopped = false;

  const tick = async () => {
    if (stopped || inFlight) return;
    inFlight = true;
    try {
      const mongo = await getMongo();
      if (!mongo) return;
      const report = await runInProcessReconciliationCycle(mongo, deps);
      if (report.status === 'error') {
        console.error(`[affiliate-reconciler] cycle error: ${report.error}`);
      } else if (report.purchasesCommitted > 0 || report.reservationsRecovered > 0) {
        console.log(
          `[affiliate-reconciler] synced=${report.purchasesCommitted} acked=${report.purchasesAcked} recoveredAttr=${report.reservationsRecovered}`
        );
      }
    } catch (err) {
      console.error(
        `[affiliate-reconciler] tick error: ${err instanceof Error ? err.message : String(err)}`
      );
    } finally {
      inFlight = false;
    }
  };

  const timer = setInterval(() => {
    void tick();
  }, deps.intervalMs);
  if (typeof timer.unref === 'function') {
    timer.unref();
  }

  return {
    stop() {
      stopped = true;
      clearInterval(timer);
    },
  };
}
