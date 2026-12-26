import { appendAuditLog } from './auditService.ts';
import { DEFAULT_CURRENCY } from './config.ts';
import {
  assertPositiveSafeInteger,
  generateId,
  isMongoDuplicateKeyError,
  sanitizeMongoSafeString,
} from './crypto.ts';
import { appendLedgerEntry } from './ledgerService.ts';
import type { AffiliateMongoContext } from './mongoContext.ts';
import { AFFILIATE_COLLECTIONS } from './schema.ts';
import {
  AffiliateHttpError,
  type AffiliateProfileDoc,
  type AffiliateSettingsDoc,
  type AffiliateStatsDoc,
  type WithdrawalDoc,
} from './types.ts';

export async function requestWithdrawal(
  mongo: AffiliateMongoContext,
  params: { affiliateUid: string; amountMinor: unknown; nowMs?: number }
): Promise<WithdrawalDoc> {
  const amountMinor = assertPositiveSafeInteger(params.amountMinor);
  if (!amountMinor) {
    throw new AffiliateHttpError(
      400,
      'INVALID_WITHDRAWAL_AMOUNT',
      'Withdrawal amount must be a positive whole number in minor units (kobo).'
    );
  }
  const now = new Date(params.nowMs ?? Date.now());

  return mongo.runInTransaction(async (session) => {
    const profiles = mongo.db.collection<AffiliateProfileDoc>(
      AFFILIATE_COLLECTIONS.affiliateProfiles
    );
    const settingsCol = mongo.db.collection<AffiliateSettingsDoc>(
      AFFILIATE_COLLECTIONS.affiliateSettings
    );
    const statsCol = mongo.db.collection<AffiliateStatsDoc>(
      AFFILIATE_COLLECTIONS.affiliateStats
    );
    const withdrawals = mongo.db.collection<WithdrawalDoc>(AFFILIATE_COLLECTIONS.withdrawals);

    const [profile, settings] = await Promise.all([
      profiles.findOne({ _id: params.affiliateUid }, { session }),
      settingsCol.findOne({ _id: 'global' }, { session }),
    ]);

    if (!profile || profile.status !== 'active') {
      throw new AffiliateHttpError(
        403,
        'AFFILIATE_NOT_ACTIVE',
        'Only active affiliates can request withdrawals.'
      );
    }
    if (profile.withdrawalSuspended) {
      throw new AffiliateHttpError(
        403,
        'WITHDRAWAL_SUSPENDED',
        profile.suspensionReason
          ? `Withdrawals are currently suspended: ${profile.suspensionReason}`
          : 'New withdrawal requests are currently suspended for your affiliate account.'
      );
    }
    if (!profile.payoutBank) {
      throw new AffiliateHttpError(
        400,
        'PAYOUT_BANK_REQUIRED',
        'Save your payout bank account details before requesting a withdrawal.'
      );
    }
    const BANK_CHANGE_COOLDOWN_MS = 24 * 60 * 60_000;
    if (
      profile.payoutBankChangedAt instanceof Date &&
      now.getTime() - profile.payoutBankChangedAt.getTime() < BANK_CHANGE_COOLDOWN_MS
    ) {
      const unlockAt = new Date(profile.payoutBankChangedAt.getTime() + BANK_CHANGE_COOLDOWN_MS);
      throw new AffiliateHttpError(
        403,
        'PAYOUT_BANK_COOLDOWN',
        `For your security, withdrawals are paused for 24 hours after changing payout bank details (available after ${unlockAt.toISOString()}).`
      );
    }
    if (!settings || !settings.withdrawalsEnabled) {
      throw new AffiliateHttpError(
        403,
        'WITHDRAWALS_DISABLED',
        'Affiliate withdrawals are temporarily paused by administration.'
      );
    }
    if (amountMinor < settings.minWithdrawalMinor) {
      throw new AffiliateHttpError(
        400,
        'BELOW_MINIMUM_WITHDRAWAL',
        `Minimum withdrawal amount is ${settings.minWithdrawalMinor} minor units.`
      );
    }

    // Atomic conditional debit prevents concurrent withdrawals from double-spending the same balance.
    const statsDoc = await statsCol.findOne({ _id: params.affiliateUid }, { session });
    if (!statsDoc || statsDoc.availableBalanceMinor < amountMinor) {
      throw new AffiliateHttpError(
        409,
        'INSUFFICIENT_BALANCE',
        'Insufficient available affiliate balance for this withdrawal.'
      );
    }

    const updated = await statsCol.updateOne(
      {
        _id: params.affiliateUid,
        availableBalanceMinor: { $gte: amountMinor },
      },
      {
        $inc: {
          availableBalanceMinor: -amountMinor,
          reservedBalanceMinor: amountMinor,
        },
        $set: { updatedAt: now },
      },
      { session }
    );

    if (updated.modifiedCount !== 1) {
      throw new AffiliateHttpError(
        409,
        'INSUFFICIENT_BALANCE',
        'Balance changed concurrently; please refresh and try again.'
      );
    }

    const nextAvailable = statsDoc.availableBalanceMinor - amountMinor;
    const nextReserved = statsDoc.reservedBalanceMinor + amountMinor;

    // Omit payoutReference when unset so legacy sparse unique indexes never collide on explicit null.
    const withdrawal: WithdrawalDoc = {
      _id: generateId('wdr', 10),
      affiliateUid: params.affiliateUid,
      amountMinor,
      currency: DEFAULT_CURRENCY,
      payoutBankSnapshot: { ...profile.payoutBank },
      status: 'pending',
      adminNote: null,
      requestedAt: now,
      reviewedBy: null,
      reviewedAt: null,
      paidAt: null,
      updatedAt: now,
    };

    await withdrawals.insertOne(withdrawal, { session });

    // Dual-bucket ledger: -W available, +W reserved, 0 earned, 0 withdrawn.
    await appendLedgerEntry(
      mongo.db,
      {
        affiliateUid: params.affiliateUid,
        entryType: 'withdrawal_reserved',
        deltaAvailableMinor: -amountMinor,
        deltaReservedMinor: amountMinor,
        deltaTotalEarnedMinor: 0,
        deltaTotalWithdrawnMinor: 0,
        balanceAfterAvailableMinor: nextAvailable,
        balanceAfterReservedMinor: nextReserved,
        currency: DEFAULT_CURRENCY,
        refType: 'withdrawal',
        refId: withdrawal._id,
        actorUid: params.affiliateUid,
        note: 'Withdrawal requested and amount reserved.',
        createdAt: now,
      },
      session
    );

    return withdrawal;
  });
}

export async function markWithdrawalProcessing(
  mongo: AffiliateMongoContext,
  params: {
    withdrawalId: string;
    actorUid: string;
    actorRole: string;
    note?: string | null;
    nowMs?: number;
  }
): Promise<WithdrawalDoc> {
  const withdrawalId = sanitizeMongoSafeString(params.withdrawalId, 128);
  const now = new Date(params.nowMs ?? Date.now());
  const note = params.note ? sanitizeMongoSafeString(params.note, 500) : null;

  return mongo.runInTransaction(async (session) => {
    const col = mongo.db.collection<WithdrawalDoc>(AFFILIATE_COLLECTIONS.withdrawals);
    const doc = await col.findOne({ _id: withdrawalId }, { session });
    if (!doc) {
      throw new AffiliateHttpError(404, 'WITHDRAWAL_NOT_FOUND', 'Withdrawal request not found.');
    }
    if (doc.status !== 'pending') {
      throw new AffiliateHttpError(
        409,
        'INVALID_STATUS_TRANSITION',
        `Withdrawal is already ${doc.status}.`
      );
    }

    await col.updateOne(
      { _id: withdrawalId, status: 'pending' },
      {
        $set: {
          status: 'processing',
          adminNote: note ?? doc.adminNote,
          reviewedBy: params.actorUid,
          reviewedAt: now,
          updatedAt: now,
        },
      },
      { session }
    );

    await appendAuditLog(
      mongo.db,
      {
        actorUid: params.actorUid,
        actorRole: params.actorRole,
        action: 'withdrawal_processing',
        targetType: 'withdrawal',
        targetId: withdrawalId,
        before: { status: doc.status },
        after: { status: 'processing' },
        note,
      },
      session
    );

    return {
      ...doc,
      status: 'processing',
      reviewedBy: params.actorUid,
      reviewedAt: now,
      updatedAt: now,
      adminNote: note ?? doc.adminNote,
    };
  });
}

export async function markWithdrawalPaid(
  mongo: AffiliateMongoContext,
  params: {
    withdrawalId: string;
    payoutReference: string;
    actorUid: string;
    actorRole: string;
    note?: string | null;
    nowMs?: number;
  }
): Promise<WithdrawalDoc> {
  const withdrawalId = sanitizeMongoSafeString(params.withdrawalId, 128);
  const payoutReference = sanitizeMongoSafeString(params.payoutReference, 160);
  if (!payoutReference || payoutReference.length < 3) {
    throw new AffiliateHttpError(
      400,
      'PAYOUT_REFERENCE_REQUIRED',
      'Record a valid payout reference before marking a withdrawal as paid.'
    );
  }
  const now = new Date(params.nowMs ?? Date.now());
  const note = params.note ? sanitizeMongoSafeString(params.note, 500) : null;

  return mongo.runInTransaction(async (session) => {
    const col = mongo.db.collection<WithdrawalDoc>(AFFILIATE_COLLECTIONS.withdrawals);
    const statsCol = mongo.db.collection<AffiliateStatsDoc>(
      AFFILIATE_COLLECTIONS.affiliateStats
    );

    const doc = await col.findOne({ _id: withdrawalId }, { session });
    if (!doc) {
      throw new AffiliateHttpError(404, 'WITHDRAWAL_NOT_FOUND', 'Withdrawal request not found.');
    }
    if (doc.status !== 'pending' && doc.status !== 'processing') {
      throw new AffiliateHttpError(
        409,
        'INVALID_STATUS_TRANSITION',
        `Withdrawal is already ${doc.status} and cannot be marked paid.`
      );
    }

    const statsDoc = await statsCol.findOne({ _id: doc.affiliateUid }, { session });
    if (!statsDoc || statsDoc.reservedBalanceMinor < doc.amountMinor) {
      throw new AffiliateHttpError(
        409,
        'RESERVED_BALANCE_MISMATCH',
        'Reserved balance is insufficient to settle this withdrawal.'
      );
    }

    const res = await statsCol.updateOne(
      { _id: doc.affiliateUid, reservedBalanceMinor: { $gte: doc.amountMinor } },
      {
        $inc: {
          reservedBalanceMinor: -doc.amountMinor,
          totalWithdrawnMinor: doc.amountMinor,
        },
        $set: { updatedAt: now },
      },
      { session }
    );
    if (res.modifiedCount !== 1) {
      throw new AffiliateHttpError(
        409,
        'RESERVED_BALANCE_MISMATCH',
        'Reserved balance changed concurrently.'
      );
    }

    const existingRef = await col.findOne(
      { payoutReference, _id: { $ne: withdrawalId } },
      { session, projection: { _id: 1 } }
    );
    if (existingRef) {
      throw new AffiliateHttpError(
        409,
        'DUPLICATE_PAYOUT_REFERENCE',
        'This payout reference has already been used for another withdrawal.'
      );
    }

    try {
      await col.updateOne(
        { _id: withdrawalId, status: { $in: ['pending', 'processing'] } },
        {
          $set: {
            status: 'paid',
            payoutReference,
            adminNote: note ?? doc.adminNote,
            reviewedBy: params.actorUid,
            reviewedAt: doc.reviewedAt ?? now,
            paidAt: now,
            updatedAt: now,
          },
        },
        { session }
      );
    } catch (err) {
      if (isMongoDuplicateKeyError(err)) {
        throw new AffiliateHttpError(
          409,
          'DUPLICATE_PAYOUT_REFERENCE',
          'This payout reference has already been used for another withdrawal.'
        );
      }
      throw err;
    }

    const nextAvailable = statsDoc.availableBalanceMinor;
    const nextReserved = statsDoc.reservedBalanceMinor - doc.amountMinor;

    // Dual-bucket ledger: 0 available, -W reserved, 0 earned, +W withdrawn.
    await appendLedgerEntry(
      mongo.db,
      {
        affiliateUid: doc.affiliateUid,
        entryType: 'withdrawal_paid',
        deltaAvailableMinor: 0,
        deltaReservedMinor: -doc.amountMinor,
        deltaTotalEarnedMinor: 0,
        deltaTotalWithdrawnMinor: doc.amountMinor,
        balanceAfterAvailableMinor: nextAvailable,
        balanceAfterReservedMinor: nextReserved,
        currency: doc.currency,
        refType: 'withdrawal',
        refId: withdrawalId,
        actorUid: params.actorUid,
        note: `Withdrawal paid (ref: ${payoutReference}).`,
        createdAt: now,
      },
      session
    );

    await appendAuditLog(
      mongo.db,
      {
        actorUid: params.actorUid,
        actorRole: params.actorRole,
        action: 'withdrawal_paid',
        targetType: 'withdrawal',
        targetId: withdrawalId,
        before: { status: doc.status },
        after: { status: 'paid', payoutReference, amountMinor: doc.amountMinor },
        note,
      },
      session
    );

    return {
      ...doc,
      status: 'paid',
      payoutReference,
      adminNote: note ?? doc.adminNote,
      reviewedBy: params.actorUid,
      reviewedAt: doc.reviewedAt ?? now,
      paidAt: now,
      updatedAt: now,
    };
  });
}

export async function rejectWithdrawal(
  mongo: AffiliateMongoContext,
  params: {
    withdrawalId: string;
    reason: string;
    actorUid: string;
    actorRole: string;
    nowMs?: number;
  }
): Promise<WithdrawalDoc> {
  const withdrawalId = sanitizeMongoSafeString(params.withdrawalId, 128);
  const reason = sanitizeMongoSafeString(params.reason, 500);
  if (!reason || reason.length < 3) {
    throw new AffiliateHttpError(
      400,
      'REJECTION_REASON_REQUIRED',
      'Provide a clear reason when rejecting a withdrawal.'
    );
  }
  const now = new Date(params.nowMs ?? Date.now());

  return mongo.runInTransaction(async (session) => {
    const col = mongo.db.collection<WithdrawalDoc>(AFFILIATE_COLLECTIONS.withdrawals);
    const statsCol = mongo.db.collection<AffiliateStatsDoc>(
      AFFILIATE_COLLECTIONS.affiliateStats
    );

    const doc = await col.findOne({ _id: withdrawalId }, { session });
    if (!doc) {
      throw new AffiliateHttpError(404, 'WITHDRAWAL_NOT_FOUND', 'Withdrawal request not found.');
    }
    if (doc.status !== 'pending' && doc.status !== 'processing') {
      throw new AffiliateHttpError(
        409,
        'INVALID_STATUS_TRANSITION',
        `Withdrawal is already ${doc.status} and cannot be rejected.`
      );
    }

    const statsDoc = await statsCol.findOne({ _id: doc.affiliateUid }, { session });
    if (!statsDoc || statsDoc.reservedBalanceMinor < doc.amountMinor) {
      throw new AffiliateHttpError(
        409,
        'RESERVED_BALANCE_MISMATCH',
        'Reserved balance is insufficient to release this withdrawal.'
      );
    }

    const res = await statsCol.updateOne(
      { _id: doc.affiliateUid, reservedBalanceMinor: { $gte: doc.amountMinor } },
      {
        $inc: {
          reservedBalanceMinor: -doc.amountMinor,
          availableBalanceMinor: doc.amountMinor,
        },
        $set: { updatedAt: now },
      },
      { session }
    );
    if (res.modifiedCount !== 1) {
      throw new AffiliateHttpError(
        409,
        'RESERVED_BALANCE_MISMATCH',
        'Reserved balance changed concurrently.'
      );
    }

    await col.updateOne(
      { _id: withdrawalId, status: { $in: ['pending', 'processing'] } },
      {
        $set: {
          status: 'rejected',
          adminNote: reason,
          reviewedBy: params.actorUid,
          reviewedAt: now,
          updatedAt: now,
        },
      },
      { session }
    );

    const nextAvailable = statsDoc.availableBalanceMinor + doc.amountMinor;
    const nextReserved = statsDoc.reservedBalanceMinor - doc.amountMinor;

    // Dual-bucket ledger: +W available, -W reserved, 0 earned, 0 withdrawn.
    await appendLedgerEntry(
      mongo.db,
      {
        affiliateUid: doc.affiliateUid,
        entryType: 'withdrawal_released',
        deltaAvailableMinor: doc.amountMinor,
        deltaReservedMinor: -doc.amountMinor,
        deltaTotalEarnedMinor: 0,
        deltaTotalWithdrawnMinor: 0,
        balanceAfterAvailableMinor: nextAvailable,
        balanceAfterReservedMinor: nextReserved,
        currency: doc.currency,
        refType: 'withdrawal',
        refId: withdrawalId,
        actorUid: params.actorUid,
        note: `Withdrawal rejected and funds released: ${reason}`,
        createdAt: now,
      },
      session
    );

    await appendAuditLog(
      mongo.db,
      {
        actorUid: params.actorUid,
        actorRole: params.actorRole,
        action: 'withdrawal_rejected',
        targetType: 'withdrawal',
        targetId: withdrawalId,
        before: { status: doc.status },
        after: { status: 'rejected', amountMinor: doc.amountMinor },
        note: reason,
      },
      session
    );

    return {
      ...doc,
      status: 'rejected',
      adminNote: reason,
      reviewedBy: params.actorUid,
      reviewedAt: now,
      updatedAt: now,
    };
  });
}
