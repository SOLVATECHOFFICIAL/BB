import type { Db } from 'mongodb';
import { COMMISSION_RATE_BPS, DEFAULT_MIN_WITHDRAWAL_MINOR } from '../config.ts';
import { sanitizeMongoSafeString } from '../crypto.ts';
import { COLLECTIONS } from '../db/schema.ts';
import {
  AffiliateHttpError,
  type AffiliateLedgerDoc,
  type AffiliateProfileDoc,
  type AffiliateSettingsDoc,
  type AffiliateStatsDoc,
  type AttributionDoc,
  type CommissionDoc,
  type PayoutBankDetails,
  type VerifiedAuthUser,
  type WithdrawalDoc,
} from '../types.ts';
import { appendAuditLog } from './auditService.ts';

function normalizePagination(rawLimit: unknown, rawSkip: unknown): { limit: number; skip: number } {
  const limitRaw = Number(rawLimit ?? 25);
  const skipRaw = Number(rawSkip ?? 0);
  const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(100, Math.floor(limitRaw))) : 25;
  const skip = Number.isFinite(skipRaw) ? Math.max(0, Math.floor(skipRaw)) : 0;
  return { limit, skip };
}

export async function getAffiliateMe(db: Db, user: VerifiedAuthUser) {
  const [profile, stats, settings] = await Promise.all([
    db.collection<AffiliateProfileDoc>(COLLECTIONS.affiliateProfiles).findOne({ _id: user.uid }),
    db.collection<AffiliateStatsDoc>(COLLECTIONS.affiliateStats).findOne({ _id: user.uid }),
    db.collection<AffiliateSettingsDoc>(COLLECTIONS.affiliateSettings).findOne({ _id: 'global' }),
  ]);

  return {
    profile,
    stats: stats ?? {
      _id: user.uid,
      totalEarnedMinor: 0,
      availableBalanceMinor: 0,
      reservedBalanceMinor: 0,
      totalWithdrawnMinor: 0,
      referredCustomersCount: 0,
      paidConversionsCount: 0,
      updatedAt: null,
    },
    settings: {
      minWithdrawalMinor: settings?.minWithdrawalMinor ?? DEFAULT_MIN_WITHDRAWAL_MINOR,
      withdrawalsEnabled: Boolean(settings?.withdrawalsEnabled ?? false),
      processingScheduleText:
        settings?.processingScheduleText ??
        'Withdrawals are reviewed and paid manually by PHANTOM admin.',
      programOpen: Boolean(settings?.programOpen ?? false),
      commissionRateBps: settings?.commissionRateBps ?? COMMISSION_RATE_BPS,
    },
  };
}

export async function applyForAffiliateProgram(
  db: Db,
  user: VerifiedAuthUser,
  input: { displayName?: unknown }
): Promise<AffiliateProfileDoc> {
  const settings = await db
    .collection<AffiliateSettingsDoc>(COLLECTIONS.affiliateSettings)
    .findOne({ _id: 'global' });

  if (!settings || !settings.programOpen) {
    throw new AffiliateHttpError(
      403,
      'PROGRAM_CLOSED',
      'The PHANTOM Affiliate program is not open for new applications yet.'
    );
  }

  const displayName = sanitizeMongoSafeString(input.displayName || user.name, 80);
  if (displayName.length < 2) {
    throw new AffiliateHttpError(
      400,
      'INVALID_DISPLAY_NAME',
      'Provide a display name of at least 2 characters.'
    );
  }

  const col = db.collection<AffiliateProfileDoc>(COLLECTIONS.affiliateProfiles);
  const existing = await col.findOne({ _id: user.uid });
  if (existing) {
    throw new AffiliateHttpError(
      409,
      'APPLICATION_EXISTS',
      `You already have an affiliate profile (${existing.status}).`
    );
  }

  const now = new Date();
  const doc: AffiliateProfileDoc = {
    _id: user.uid,
    email: user.email,
    displayName,
    referralCode: null,
    status: 'pending',
    withdrawalSuspended: false,
    suspensionReason: null,
    payoutBank: null,
    appliedAt: now,
    reviewedAt: null,
    reviewedBy: null,
    createdAt: now,
    updatedAt: now,
  };

  await col.insertOne(doc);
  return doc;
}

export async function updatePayoutBank(
  db: Db,
  user: VerifiedAuthUser,
  input: {
    bankName?: unknown;
    bankCode?: unknown;
    accountNumber?: unknown;
    accountName?: unknown;
  }
): Promise<PayoutBankDetails> {
  const bankName = sanitizeMongoSafeString(input.bankName, 100);
  const bankCode = sanitizeMongoSafeString(input.bankCode ?? '', 20);
  const accountNumber = String(input.accountNumber ?? '').replace(/\D/g, '');
  const accountName = sanitizeMongoSafeString(input.accountName, 120);

  if (bankName.length < 2) {
    throw new AffiliateHttpError(400, 'INVALID_BANK_NAME', 'Enter a valid bank name.');
  }
  if (!/^\d{6,20}$/.test(accountNumber)) {
    throw new AffiliateHttpError(400, 'INVALID_ACCOUNT_NUMBER', 'Enter a valid numeric account number.');
  }
  if (accountName.length < 2) {
    throw new AffiliateHttpError(400, 'INVALID_ACCOUNT_NAME', 'Enter the account holder name.');
  }

  const col = db.collection<AffiliateProfileDoc>(COLLECTIONS.affiliateProfiles);
  const profile = await col.findOne({ _id: user.uid });
  if (!profile) {
    throw new AffiliateHttpError(404, 'AFFILIATE_NOT_FOUND', 'Affiliate profile not found.');
  }

  const now = new Date();
  const payoutBank: PayoutBankDetails = {
    bankName,
    bankCode,
    accountNumber,
    accountName,
    updatedAt: now,
  };

  await col.updateOne(
    { _id: user.uid },
    { $set: { payoutBank, updatedAt: now } }
  );

  await appendAuditLog(db, {
    actorUid: user.uid,
    actorRole: 'affiliate',
    action: 'payout_bank_updated',
    targetType: 'affiliate_profile',
    targetId: user.uid,
    before: profile.payoutBank
      ? { bankName: profile.payoutBank.bankName, accountNumberLast4: profile.payoutBank.accountNumber.slice(-4) }
      : null,
    after: { bankName, accountNumberLast4: accountNumber.slice(-4) },
  });

  return payoutBank;
}

export async function listAffiliateReferrals(
  db: Db,
  affiliateUid: string,
  query: { limit?: unknown; skip?: unknown }
) {
  const { limit, skip } = normalizePagination(query.limit, query.skip);
  const attributions = await db
    .collection<AttributionDoc>(COLLECTIONS.attributions)
    .find({ affiliateUid })
    .sort({ attributedAt: -1 })
    .skip(skip)
    .limit(limit)
    .toArray();

  const convertedUids = new Set<string>();
  if (attributions.length > 0) {
    const pageCustomerUids = attributions.map((a) => a._id);
    const commissions = await db
      .collection<CommissionDoc>(COLLECTIONS.commissions)
      .find(
        { affiliateUid, status: 'earned', customerUid: { $in: pageCustomerUids } },
        { projection: { customerUid: 1 } }
      )
      .toArray();
    for (const c of commissions) {
      convertedUids.add(c.customerUid);
    }
  }

  // Strictly masked summary: zero customer email, phone, or raw UID exposed.
  return {
    items: attributions.map((a) => ({
      reference: `CUST-${a._id.slice(-6).toUpperCase()}`,
      attributedAt: a.attributedAt.toISOString(),
      converted: convertedUids.has(a._id),
    })),
    limit,
    skip,
  };
}

export async function listAffiliateCommissions(
  db: Db,
  affiliateUid: string,
  query: { limit?: unknown; skip?: unknown }
) {
  const { limit, skip } = normalizePagination(query.limit, query.skip);
  const items = await db
    .collection<CommissionDoc>(COLLECTIONS.commissions)
    .find({ affiliateUid })
    .sort({ createdAt: -1 })
    .skip(skip)
    .limit(limit)
    .toArray();

  return {
    items: items.map((c) => ({
      id: c._id,
      sourceType: c.sourceType,
      planName: c.planName,
      currency: c.currency,
      eligibleAmountMinor: c.eligibleAmountMinor,
      discountPercent: c.discountPercent,
      commissionRateBps: c.commissionRateBps,
      commissionAmountMinor: c.commissionAmountMinor,
      status: c.status,
      sourceOccurredAt: c.sourceOccurredAt.toISOString(),
      createdAt: c.createdAt.toISOString(),
    })),
    limit,
    skip,
  };
}

export async function listAffiliateLedger(
  db: Db,
  affiliateUid: string,
  query: { limit?: unknown; skip?: unknown }
) {
  const { limit, skip } = normalizePagination(query.limit, query.skip);
  const items = await db
    .collection<AffiliateLedgerDoc>(COLLECTIONS.affiliateLedger)
    .find({ affiliateUid })
    .sort({ createdAt: -1 })
    .skip(skip)
    .limit(limit)
    .toArray();

  return {
    items: items.map((l) => ({
      id: l._id,
      entryType: l.entryType,
      deltaAvailableMinor: l.deltaAvailableMinor,
      deltaReservedMinor: l.deltaReservedMinor,
      deltaTotalEarnedMinor: l.deltaTotalEarnedMinor,
      deltaTotalWithdrawnMinor: l.deltaTotalWithdrawnMinor,
      balanceAfterAvailableMinor: l.balanceAfterAvailableMinor,
      balanceAfterReservedMinor: l.balanceAfterReservedMinor,
      currency: l.currency,
      refType: l.refType,
      refId: l.refId,
      note: l.note,
      createdAt: l.createdAt.toISOString(),
    })),
    limit,
    skip,
  };
}

export async function listAffiliateWithdrawals(
  db: Db,
  affiliateUid: string,
  query: { limit?: unknown; skip?: unknown }
) {
  const { limit, skip } = normalizePagination(query.limit, query.skip);
  const items = await db
    .collection<WithdrawalDoc>(COLLECTIONS.withdrawals)
    .find({ affiliateUid })
    .sort({ requestedAt: -1 })
    .skip(skip)
    .limit(limit)
    .toArray();

  return { items, limit, skip };
}
