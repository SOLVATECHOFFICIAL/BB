import { signOutboundRequest } from '../crypto.ts';
import type { MongoContext } from '../db/mongoClient.ts';
import { COLLECTIONS } from '../db/schema.ts';
import type {
  CommissionDoc,
  PurchaseEventPayload,
  ReferralReservationDoc,
  SyncStateDoc,
} from '../types.ts';
import { finalizeReferralAttribution } from './attributionService.ts';
import { processPurchaseEvent } from './commissionService.ts';

export interface ReconcilerOptions {
  phantomBaseUrl: string;
  phantomInternalSecret: string;
  hashSalt: string;
  intervalMs: number;
  fetchImpl?: typeof fetch;
}

export interface ReconcileCycleReport {
  purchasesFetched: number;
  purchasesCommitted: number;
  purchasesAcked: number;
  reservationsChecked: number;
  reservationsRecovered: number;
  reservationsExpiredUnmatched: number;
  status: 'ok' | 'skipped_unconfigured' | 'error';
  error: string | null;
}

async function signedPhantomRequest<T>(
  options: ReconcilerOptions,
  method: 'GET' | 'POST',
  pathWithQuery: string,
  body?: unknown
): Promise<T> {
  const fetchFn = options.fetchImpl ?? fetch;
  const rawBody = body !== undefined ? JSON.stringify(body) : '';
  const signPath = pathWithQuery.split('?')[0];
  const headers: Record<string, string> = {
    ...signOutboundRequest({
      secret: options.phantomInternalSecret,
      method,
      path: signPath,
      rawBody,
    }),
  };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const res = await fetchFn(`${options.phantomBaseUrl}${pathWithQuery}`, {
      method,
      headers,
      body: body !== undefined ? rawBody : undefined,
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`PHANTOM sync ${method} ${signPath} returned HTTP ${res.status}`);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

export async function runReconciliationCycle(
  mongo: MongoContext,
  options: ReconcilerOptions,
  nowMs = Date.now()
): Promise<ReconcileCycleReport> {
  if (!options.phantomBaseUrl) {
    return {
      purchasesFetched: 0,
      purchasesCommitted: 0,
      purchasesAcked: 0,
      reservationsChecked: 0,
      reservationsRecovered: 0,
      reservationsExpiredUnmatched: 0,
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

  try {
    // 1. Durable registration crash recovery FIRST so any recovered customer is attributed
    // before pending purchases are evaluated on the same cycle.
    const reservationsCol = mongo.db.collection<ReferralReservationDoc>(
      COLLECTIONS.referralReservations
    );
    const unresolved = await reservationsCol
      .find({ status: 'reserved' })
      .sort({ reservedAt: 1 })
      .limit(100)
      .toArray();

    for (const resDoc of unresolved) {
      reservationsChecked += 1;

      if (resDoc.expectedEmailHash || resDoc.expectedPhoneHash) {
        const query = new URLSearchParams();
        if (resDoc.expectedEmailHash) query.set('emailHash', resDoc.expectedEmailHash);
        if (resDoc.expectedPhoneHash) query.set('phoneHash', resDoc.expectedPhoneHash);
        query.set('afterIso', new Date(resDoc.reservedAt.getTime() - 60_000).toISOString());
        query.set('beforeIso', resDoc.confirmWindowEndsAt.toISOString());

        const match = await signedPhantomRequest<{
          found: boolean;
          customerUid?: string;
          email?: string;
          phone?: string;
        }>(
          options,
          'GET',
          `/api/internal/affiliate-sync/verify-registration?${query.toString()}`
        );

        if (match.found && match.customerUid) {
          await finalizeReferralAttribution(mongo, {
            reservationId: resDoc._id,
            customerUid: match.customerUid,
            email: match.email ?? null,
            phone: match.phone ?? null,
            hashSalt: options.hashSalt,
            finalizedVia: 'reconciler',
            nowMs,
          });
          reservationsRecovered += 1;
          continue;
        }
      }

      // Only transition to expired_unmatched after full durable retention window passes.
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
    }

    // 2. Pull all pending eligible purchases (zero cursor gaps) and commit idempotently.
    const pendingRes = await signedPhantomRequest<{ events: PurchaseEventPayload[] }>(
      options,
      'GET',
      '/api/internal/affiliate-sync/purchases?limit=100'
    );
    const events = Array.isArray(pendingRes.events) ? pendingRes.events : [];
    purchasesFetched = events.length;

    const ackItems: Array<{ eventId: string; sourceType: string; sourceId: string }> = [];
    for (const ev of events) {
      const result = await processPurchaseEvent(mongo, ev, nowMs);
      if (result.ok) {
        purchasesCommitted += 1;
        ackItems.push({
          eventId: result.ackEventId,
          sourceType: ev.sourceType,
          sourceId: ev.sourceId,
        });
      }
    }

    // Acknowledge ONLY events durably committed in Affiliate MongoDB.
    if (ackItems.length > 0) {
      await signedPhantomRequest<{ ok: boolean }>(
        options,
        'POST',
        '/api/internal/affiliate-sync/ack',
        { acks: ackItems }
      );
      purchasesAcked = ackItems.length;
    }

    const pendingReviewCount = (
      await mongo.db
        .collection<CommissionDoc>(COLLECTIONS.commissions)
        .find({ status: 'needs_manual_review' })
        .toArray()
    ).length;

    await mongo.db.collection<SyncStateDoc>(COLLECTIONS.syncState).updateOne(
      { _id: 'phantom_sync' },
      {
        $set: {
          lastPurchaseReconcileAt: now,
          lastAttributionReconcileAt: now,
          lastStatus: 'ok',
          lastError: null,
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
      status: 'ok',
      error: null,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message.slice(0, 400) : 'reconcile_failed';
    await mongo.db.collection<SyncStateDoc>(COLLECTIONS.syncState).updateOne(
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
      status: 'error',
      error: message,
    };
  }
}

export function startReconciler(mongo: MongoContext, options: ReconcilerOptions): { stop(): void } {
  let inFlight = false;
  let stopped = false;

  const tick = async () => {
    if (stopped || inFlight) return;
    inFlight = true;
    try {
      const report = await runReconciliationCycle(mongo, options);
      if (report.status === 'error') {
        console.error(`[affiliate-reconciler] cycle error: ${report.error}`);
      } else if (report.purchasesCommitted > 0 || report.reservationsRecovered > 0) {
        console.log(
          `[affiliate-reconciler] synced=${report.purchasesCommitted} acked=${report.purchasesAcked} recoveredAttr=${report.reservationsRecovered}`
        );
      }
    } finally {
      inFlight = false;
    }
  };

  const timer = setInterval(() => {
    void tick();
  }, options.intervalMs);
  timer.unref();

  return {
    stop() {
      stopped = true;
      clearInterval(timer);
    },
  };
}
