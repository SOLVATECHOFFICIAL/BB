import { appendAuditLog } from './auditService.ts';
import { COMMISSION_RATE_BPS, DEFAULT_CURRENCY } from './config.ts';
import {
  assertPositiveSafeInteger,
  generateId,
  isMongoDuplicateKeyError,
  normalizeOrderPaymentIdentifier,
  sanitizeMongoSafeString,
} from './crypto.ts';
import { appendLedgerEntry } from './ledgerService.ts';
import type { AffiliateMongoContext } from './mongoContext.ts';
import { AFFILIATE_COLLECTIONS } from './schema.ts';
import {
  AffiliateHttpError,
  type AffiliateStatsDoc,
  type AttributionDoc,
  type CommissionDoc,
  type ProcessedEventDoc,
  type PurchaseEventPayload,
  type PurchaseSourceType,
} from './types.ts';

const LIFETIME_PLAN_ID = 'lifetime_unlimited';
const VALID_SOURCE_TYPES = new Set<PurchaseSourceType>([
  'opay_order',
  'bank_transfer',
  'paid_license_key',
]);

export function calculateCommissionMinor(
  eligibleAmountMinor: number,
  rateBps = COMMISSION_RATE_BPS
): number {
  if (!Number.isInteger(eligibleAmountMinor) || eligibleAmountMinor <= 0) return 0;
  return Math.round((eligibleAmountMinor * rateBps) / 10_000);
}

export interface ProcessPurchaseResult {
  ok: true;
  ackEventId: string;
  outcome:
    | 'commission_created'
    | 'needs_manual_review'
    | 'ignored_no_attribution'
    | 'ignored_ineligible'
    | 'duplicate_event'
    | 'duplicate_payment_identifier'
    | 'duplicate_transaction_reference';
  commissionId: string | null;
  commissionAmountMinor: number;
}

function isIneligiblePurchaseEvent(event: PurchaseEventPayload): string | null {
  if (event.isLifetime || event.planId === LIFETIME_PLAN_ID) {
    return 'lifetime_plan';
  }
  if (event.sourceType === 'paid_license_key') {
    if (event.saleType !== 'paid') return 'license_not_paid';
    if (event.isCustomDuration) return 'custom_duration_license';
    const prefix = String(event.licenseCodePrefix ?? '').trim().toUpperCase();
    if (prefix === 'FREE' || prefix.startsWith('FREE-')) return 'free_prefixed_key';
  }
  return null;
}

function clampDiscount(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(90, Math.round(n));
}

function parseValidDate(raw: unknown): Date | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? new Date(ms) : null;
}

function resolveAuthoritativePricing(event: PurchaseEventPayload): {
  needsManualReview: boolean;
  reviewReason: string | null;
  basePriceMinor: number;
  discountPercent: number;
  eligibleAmountMinor: number;
  currency: string;
  pricingSource: string;
  pricingTimestamp: Date;
} {
  const defaultCurrency =
    sanitizeMongoSafeString(event.currency ?? DEFAULT_CURRENCY, 10).toUpperCase() ||
    DEFAULT_CURRENCY;
  const occurredAt = parseValidDate(event.sourceOccurredAtIso) ?? new Date();

  if (event.sourceType === 'paid_license_key') {
    const snap = event.redemptionPricing;
    if (!snap) {
      return {
        needsManualReview: true,
        reviewReason: 'missing_redemption_pricing_snapshot',
        basePriceMinor: 0,
        discountPercent: 0,
        eligibleAmountMinor: 0,
        currency: defaultCurrency,
        pricingSource: 'missing_redemption_snapshot',
        pricingTimestamp: occurredAt,
      };
    }
    if (snap.needsManualReview) {
      return {
        needsManualReview: true,
        reviewReason: 'plan_missing_or_unset_at_redemption',
        basePriceMinor: Math.max(0, Math.round(Number(snap.basePriceMinor) || 0)),
        discountPercent: clampDiscount(snap.discountPercent),
        eligibleAmountMinor: Math.max(0, Math.round(Number(snap.eligibleAmountMinor) || 0)),
        currency: sanitizeMongoSafeString(snap.currency || defaultCurrency, 10).toUpperCase(),
        pricingSource: sanitizeMongoSafeString(snap.pricingSource || 'redemption_snapshot', 80),
        pricingTimestamp: parseValidDate(snap.computedAtIso) ?? occurredAt,
      };
    }
    const eligible = assertPositiveSafeInteger(snap.eligibleAmountMinor);
    if (!eligible) {
      return {
        needsManualReview: true,
        reviewReason: 'invalid_redemption_eligible_amount',
        basePriceMinor: Math.max(0, Math.round(Number(snap.basePriceMinor) || 0)),
        discountPercent: clampDiscount(snap.discountPercent),
        eligibleAmountMinor: 0,
        currency: sanitizeMongoSafeString(snap.currency || defaultCurrency, 10).toUpperCase(),
        pricingSource: sanitizeMongoSafeString(snap.pricingSource || 'redemption_snapshot', 80),
        pricingTimestamp: parseValidDate(snap.computedAtIso) ?? occurredAt,
      };
    }
    return {
      needsManualReview: false,
      reviewReason: null,
      basePriceMinor: Math.max(eligible, Math.round(Number(snap.basePriceMinor) || eligible)),
      discountPercent: clampDiscount(snap.discountPercent),
      eligibleAmountMinor: eligible,
      currency: sanitizeMongoSafeString(snap.currency || defaultCurrency, 10).toUpperCase(),
      pricingSource: sanitizeMongoSafeString(snap.pricingSource || 'redemption_snapshot', 80),
      pricingTimestamp: parseValidDate(snap.computedAtIso) ?? occurredAt,
    };
  }

  // Automatic OPay order or manual bank transfer: strictly use server-computed order-time expectedAmountMinor.
  const expected = assertPositiveSafeInteger(event.expectedAmountMinor);
  if (!expected) {
    return {
      needsManualReview: true,
      reviewReason: 'missing_or_invalid_expected_amount',
      basePriceMinor: Math.max(0, Math.round(Number(event.originalAmountMinor) || 0)),
      discountPercent: clampDiscount(event.discountPercent),
      eligibleAmountMinor: 0,
      currency: defaultCurrency,
      pricingSource:
        event.sourceType === 'opay_order'
          ? 'order_expected_amount_missing'
          : 'bank_transfer_expected_amount_missing',
      pricingTimestamp: occurredAt,
    };
  }

  return {
    needsManualReview: false,
    reviewReason: null,
    basePriceMinor: Math.max(expected, Math.round(Number(event.originalAmountMinor) || expected)),
    discountPercent: clampDiscount(event.discountPercent),
    eligibleAmountMinor: expected,
    currency: defaultCurrency,
    pricingSource:
      event.sourceType === 'opay_order'
        ? 'order_created_expected_amount'
        : 'submission_expected_amount',
    pricingTimestamp: occurredAt,
  };
}

export async function processPurchaseEvent(
  mongo: AffiliateMongoContext,
  rawEvent: PurchaseEventPayload,
  nowMs = Date.now()
): Promise<ProcessPurchaseResult> {
  const eventId = sanitizeMongoSafeString(rawEvent.eventId, 160);
  const sourceType = rawEvent.sourceType;
  const sourceId = sanitizeMongoSafeString(rawEvent.sourceId, 160);
  const customerUid = sanitizeMongoSafeString(rawEvent.customerUid, 128);
  const planId = sanitizeMongoSafeString(rawEvent.planId, 120);
  const planName = sanitizeMongoSafeString(rawEvent.planName || planId, 160);

  if (!eventId || !sourceId || !customerUid || !VALID_SOURCE_TYPES.has(sourceType)) {
    throw new AffiliateHttpError(
      400,
      'INVALID_PURCHASE_EVENT',
      'eventId, valid sourceType, sourceId, and customerUid are required.'
    );
  }

  const idempotencyKey = `${sourceType}:${sourceId}`;
  const sourceOccurredAt = parseValidDate(rawEvent.sourceOccurredAtIso) ?? new Date(nowMs);
  const now = new Date(nowMs);

  const orderPaymentIdentifier =
    sourceType === 'opay_order'
      ? normalizeOrderPaymentIdentifier(rawEvent.orderPaymentIdentifier)
      : null;

  // Manual PAID keys MUST NEVER store a transactionReferenceHash.
  const txRefHashRaw =
    sourceType !== 'paid_license_key'
      ? sanitizeMongoSafeString(rawEvent.transactionReferenceHash, 128).toLowerCase()
      : '';
  const transactionReferenceHash =
    /^[a-f0-9]{64}$/.test(txRefHashRaw) ? txRefHashRaw : null;

  try {
    return await mongo.runInTransaction(async (session) => {
      const processedEvents = mongo.db.collection<ProcessedEventDoc>(
        AFFILIATE_COLLECTIONS.processedEvents
      );
      const attributions = mongo.db.collection<AttributionDoc>(
        AFFILIATE_COLLECTIONS.attributions
      );
      const commissions = mongo.db.collection<CommissionDoc>(AFFILIATE_COLLECTIONS.commissions);
      const stats = mongo.db.collection<AffiliateStatsDoc>(AFFILIATE_COLLECTIONS.affiliateStats);

      // 1. Lightweight idempotency receipt check (never duplicates purchase/license documents).
      const priorEvent =
        (await processedEvents.findOne({ _id: eventId }, { session })) ??
        (await processedEvents.findOne({ sourceType, sourceId }, { session }));
      if (priorEvent) {
        return {
          ok: true as const,
          ackEventId: priorEvent._id,
          outcome: 'duplicate_event' as const,
          commissionId: priorEvent.resultCommissionId,
          commissionAmountMinor: 0,
        };
      }

      // 2. Existing commission check by idempotencyKey.
      const priorCommission = await commissions.findOne({ idempotencyKey }, { session });
      if (priorCommission) {
        return {
          ok: true as const,
          ackEventId: eventId,
          outcome: 'duplicate_event' as const,
          commissionId: priorCommission._id,
          commissionAmountMinor: 0,
        };
      }

      // 3. Enforce unique orderPaymentIdentifier & transactionReferenceHash across channels.
      if (orderPaymentIdentifier) {
        const dupOrder = await commissions.findOne({ orderPaymentIdentifier }, { session });
        if (dupOrder) {
          await processedEvents.insertOne(
            {
              _id: eventId,
              sourceType,
              sourceId,
              status: 'needs_manual_review',
              receivedAt: now,
              processedAt: now,
              resultCommissionId: dupOrder._id,
            },
            { session }
          );
          return {
            ok: true as const,
            ackEventId: eventId,
            outcome: 'duplicate_payment_identifier' as const,
            commissionId: dupOrder._id,
            commissionAmountMinor: 0,
          };
        }
      }

      if (transactionReferenceHash) {
        const dupRef = await commissions.findOne({ transactionReferenceHash }, { session });
        if (dupRef) {
          await processedEvents.insertOne(
            {
              _id: eventId,
              sourceType,
              sourceId,
              status: 'needs_manual_review',
              receivedAt: now,
              processedAt: now,
              resultCommissionId: dupRef._id,
            },
            { session }
          );
          return {
            ok: true as const,
            ackEventId: eventId,
            outcome: 'duplicate_transaction_reference' as const,
            commissionId: dupRef._id,
            commissionAmountMinor: 0,
          };
        }
      }

      // 4. Reject non-commissionable events strictly server-side (0% commission).
      const ineligibleReason = isIneligiblePurchaseEvent(rawEvent);
      if (ineligibleReason) {
        await processedEvents.insertOne(
          {
            _id: eventId,
            sourceType,
            sourceId,
            status: 'ignored_no_attribution',
            receivedAt: now,
            processedAt: now,
            resultCommissionId: null,
          },
          { session }
        );
        return {
          ok: true as const,
          ackEventId: eventId,
          outcome: 'ignored_ineligible' as const,
          commissionId: null,
          commissionAmountMinor: 0,
        };
      }

      // 5. Resolve permanent original referrer (suspended affiliates STILL earn eligible commissions!).
      const attribution = await attributions.findOne({ _id: customerUid }, { session });
      if (!attribution) {
        await processedEvents.insertOne(
          {
            _id: eventId,
            sourceType,
            sourceId,
            status: 'ignored_no_attribution',
            receivedAt: now,
            processedAt: now,
            resultCommissionId: null,
          },
          { session }
        );
        return {
          ok: true as const,
          ackEventId: eventId,
          outcome: 'ignored_no_attribution' as const,
          commissionId: null,
          commissionAmountMinor: 0,
        };
      }

      // 6. Compute authoritative amount strictly per sourceType.
      const pricing = resolveAuthoritativePricing(rawEvent);
      const commissionId = generateId('com', 10);
      const normalizedCurrency = String(pricing.currency || '').trim().toUpperCase();
      const nonDefaultCurrency = normalizedCurrency !== DEFAULT_CURRENCY;
      const effectiveNeedsManualReview = pricing.needsManualReview || nonDefaultCurrency;
      const effectiveReviewReason = nonDefaultCurrency
        ? `non_default_currency:${normalizedCurrency || 'MISSING'}`
        : pricing.reviewReason;

      if (effectiveNeedsManualReview) {
        const reviewCommission: CommissionDoc = {
          _id: commissionId,
          eventId,
          idempotencyKey,
          sourceType,
          sourceId,
          customerUid,
          affiliateUid: attribution.affiliateUid,
          planId,
          planName,
          currency: pricing.currency,
          basePriceMinor: pricing.basePriceMinor,
          discountPercent: pricing.discountPercent,
          eligibleAmountMinor: pricing.eligibleAmountMinor,
          commissionRateBps: COMMISSION_RATE_BPS,
          commissionAmountMinor: 0,
          ...(orderPaymentIdentifier ? { orderPaymentIdentifier } : {}),
          ...(transactionReferenceHash ? { transactionReferenceHash } : {}),
          pricingSource: pricing.pricingSource,
          pricingTimestamp: pricing.pricingTimestamp,
          sourceOccurredAt,
          status: 'needs_manual_review',
          metadata: {
            ...(rawEvent.metadata ?? {}),
            reviewReason: effectiveReviewReason,
          },
          createdAt: now,
        };

        await commissions.insertOne(reviewCommission, { session });
        await processedEvents.insertOne(
          {
            _id: eventId,
            sourceType,
            sourceId,
            status: 'needs_manual_review',
            receivedAt: now,
            processedAt: now,
            resultCommissionId: commissionId,
          },
          { session }
        );
        await appendAuditLog(
          mongo.db,
          {
            actorUid: 'system:phantom',
            actorRole: 'internal_service',
            action: 'commission_flagged_manual_review',
            targetType: 'commission',
            targetId: commissionId,
            after: {
              sourceType,
              sourceId,
              affiliateUid: attribution.affiliateUid,
              reviewReason: effectiveReviewReason,
            },
          },
          session
        );
        return {
          ok: true as const,
          ackEventId: eventId,
          outcome: 'needs_manual_review' as const,
          commissionId,
          commissionAmountMinor: 0,
        };
      }

      const commissionAmountMinor = calculateCommissionMinor(
        pricing.eligibleAmountMinor,
        COMMISSION_RATE_BPS
      );

      if (commissionAmountMinor <= 0) {
        await processedEvents.insertOne(
          {
            _id: eventId,
            sourceType,
            sourceId,
            status: 'ignored_no_attribution',
            receivedAt: now,
            processedAt: now,
            resultCommissionId: null,
          },
          { session }
        );
        return {
          ok: true as const,
          ackEventId: eventId,
          outcome: 'ignored_ineligible' as const,
          commissionId: null,
          commissionAmountMinor: 0,
        };
      }

      const commissionDoc: CommissionDoc = {
        _id: commissionId,
        eventId,
        idempotencyKey,
        sourceType,
        sourceId,
        customerUid,
        affiliateUid: attribution.affiliateUid,
        planId,
        planName,
        currency: pricing.currency,
        basePriceMinor: pricing.basePriceMinor,
        discountPercent: pricing.discountPercent,
        eligibleAmountMinor: pricing.eligibleAmountMinor,
        commissionRateBps: COMMISSION_RATE_BPS,
        commissionAmountMinor,
        ...(orderPaymentIdentifier ? { orderPaymentIdentifier } : {}),
        ...(transactionReferenceHash ? { transactionReferenceHash } : {}),
        pricingSource: pricing.pricingSource,
        pricingTimestamp: pricing.pricingTimestamp,
        sourceOccurredAt,
        status: 'earned',
        metadata: rawEvent.metadata ?? {},
        createdAt: now,
      };

      await commissions.insertOne(commissionDoc, { session });

      await processedEvents.insertOne(
        {
          _id: eventId,
          sourceType,
          sourceId,
          status: 'processed',
          receivedAt: now,
          processedAt: now,
          resultCommissionId: commissionId,
        },
        { session }
      );

      const priorEarnedForCustomer = await commissions.findOne(
        {
          affiliateUid: attribution.affiliateUid,
          customerUid,
          status: 'earned',
          _id: { $ne: commissionId },
        },
        { session, projection: { _id: 1 } }
      );
      const priorStats = await stats.findOne({ _id: attribution.affiliateUid }, { session });
      const nextAvailable = (priorStats?.availableBalanceMinor ?? 0) + commissionAmountMinor;
      const nextReserved = priorStats?.reservedBalanceMinor ?? 0;
      const nextEarned = (priorStats?.totalEarnedMinor ?? 0) + commissionAmountMinor;
      const nextConversions =
        (priorStats?.paidConversionsCount ?? 0) + (priorEarnedForCustomer ? 0 : 1);

      if (!priorStats) {
        await stats.insertOne(
          {
            _id: attribution.affiliateUid,
            totalEarnedMinor: nextEarned,
            availableBalanceMinor: nextAvailable,
            reservedBalanceMinor: nextReserved,
            totalWithdrawnMinor: 0,
            referredCustomersCount: 0,
            paidConversionsCount: nextConversions,
            updatedAt: now,
          },
          { session }
        );
      } else {
        await stats.updateOne(
          { _id: attribution.affiliateUid },
          {
            $set: {
              totalEarnedMinor: nextEarned,
              availableBalanceMinor: nextAvailable,
              paidConversionsCount: nextConversions,
              updatedAt: now,
            },
          },
          { session }
        );
      }

      // Append-only dual-bucket ledger entry: commission_earned (+C available, 0 reserved, +C earned, 0 withdrawn).
      await appendLedgerEntry(
        mongo.db,
        {
          affiliateUid: attribution.affiliateUid,
          entryType: 'commission_earned',
          deltaAvailableMinor: commissionAmountMinor,
          deltaReservedMinor: 0,
          deltaTotalEarnedMinor: commissionAmountMinor,
          deltaTotalWithdrawnMinor: 0,
          balanceAfterAvailableMinor: nextAvailable,
          balanceAfterReservedMinor: nextReserved,
          currency: pricing.currency,
          refType: 'commission',
          refId: commissionId,
          actorUid: 'system:phantom',
          note: `15% commission on ${sourceType} (${planName})`,
          createdAt: now,
        },
        session
      );

      return {
        ok: true as const,
        ackEventId: eventId,
        outcome: 'commission_created' as const,
        commissionId,
        commissionAmountMinor,
      };
    });
  } catch (err) {
    if (isMongoDuplicateKeyError(err)) {
      const existing = await mongo.db
        .collection<CommissionDoc>(AFFILIATE_COLLECTIONS.commissions)
        .findOne({ idempotencyKey });
      if (existing) {
        return {
          ok: true,
          ackEventId: existing.eventId,
          outcome: 'duplicate_event',
          commissionId: existing._id,
          commissionAmountMinor: 0,
        };
      }
      if (orderPaymentIdentifier) {
        const dupOrder = await mongo.db
          .collection<CommissionDoc>(AFFILIATE_COLLECTIONS.commissions)
          .findOne({ orderPaymentIdentifier });
        if (dupOrder) {
          return {
            ok: true,
            ackEventId: eventId,
            outcome: 'duplicate_payment_identifier',
            commissionId: dupOrder._id,
            commissionAmountMinor: 0,
          };
        }
      }
      if (transactionReferenceHash) {
        const dupRef = await mongo.db
          .collection<CommissionDoc>(AFFILIATE_COLLECTIONS.commissions)
          .findOne({ transactionReferenceHash });
        if (dupRef) {
          return {
            ok: true,
            ackEventId: eventId,
            outcome: 'duplicate_transaction_reference',
            commissionId: dupRef._id,
            commissionAmountMinor: 0,
          };
        }
      }
    }
    throw err;
  }
}
