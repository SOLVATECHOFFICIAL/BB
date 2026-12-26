import type { Db } from 'mongodb';
import { appendAuditLog } from './auditService.ts';
import { COMMISSION_RATE_BPS, DEFAULT_MIN_WITHDRAWAL_MINOR } from './config.ts';
import { isMongoDuplicateKeyError, sanitizeMongoSafeString } from './crypto.ts';
import {
  findAllowedPayoutBank,
  validateAndFormatPayoutAccountName,
} from '../../src/utils/payoutBank.ts';
import { AFFILIATE_COLLECTIONS } from './schema.ts';
import {
  AffiliateHttpError,
  type AffiliateLedgerDoc,
  type AffiliateProfileDoc,
  type AffiliateSettingsDoc,
  type AffiliateStatsDoc,
  type AttributionDoc,
  type CommissionDoc,
  type PayoutBankDetails,
  type VerifiedAffiliateUser,
  type WithdrawalDoc,
} from './types.ts';

function normalizePagination(rawLimit: unknown, rawSkip: unknown): { limit: number; skip: number } {
  const limitRaw = Number(rawLimit ?? 25);
  const skipRaw = Number(rawSkip ?? 0);
  const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(100, Math.floor(limitRaw))) : 25;
  const skip = Number.isFinite(skipRaw) ? Math.max(0, Math.floor(skipRaw)) : 0;
  return { limit, skip };
}

export async function getAffiliateMe(db: Db, user: VerifiedAffiliateUser) {
  const [profile, stats, settings] = await Promise.all([
    db
      .collection<AffiliateProfileDoc>(AFFILIATE_COLLECTIONS.affiliateProfiles)
      .findOne({ _id: user.uid }),
    db
      .collection<AffiliateStatsDoc>(AFFILIATE_COLLECTIONS.affiliateStats)
      .findOne({ _id: user.uid }),
    db
      .collection<AffiliateSettingsDoc>(AFFILIATE_COLLECTIONS.affiliateSettings)
      .findOne({ _id: 'global' }),
  ]);

  return {
    profile: profile ? { ...profile, referralCode: profile.referralCode ?? null } : null,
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
  user: VerifiedAffiliateUser,
  input: { displayName?: unknown }
): Promise<AffiliateProfileDoc> {
  const settings = await db
    .collection<AffiliateSettingsDoc>(AFFILIATE_COLLECTIONS.affiliateSettings)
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

  const col = db.collection<AffiliateProfileDoc>(AFFILIATE_COLLECTIONS.affiliateProfiles);
  const existing = await col.findOne({ _id: user.uid });
  if (existing) {
    throw new AffiliateHttpError(
      409,
      'APPLICATION_EXISTS',
      `You already have an affiliate profile (${existing.status}).`
    );
  }

  const now = new Date();
  // Omit referralCode when unset so legacy sparse unique indexes never collide on explicit null.
  const doc: AffiliateProfileDoc = {
    _id: user.uid,
    email: user.email,
    displayName,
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

  try {
    await col.insertOne(doc);
  } catch (err) {
    if (isMongoDuplicateKeyError(err)) {
      const raced = await col.findOne({ _id: user.uid });
      if (raced) {
        throw new AffiliateHttpError(
          409,
          'APPLICATION_EXISTS',
          `You already have an affiliate profile (${raced.status}).`
        );
      }
      throw new AffiliateHttpError(
        409,
        'DUPLICATE_APPLICATION_CONFLICT',
        'Could not submit application due to a duplicate record conflict. Please try again.'
      );
    }
    throw err;
  }
  return { ...doc, referralCode: null };
}

export async function updatePayoutBank(
  db: Db,
  user: VerifiedAffiliateUser,
  input: {
    bankName?: unknown;
    bankCode?: unknown;
    accountNumber?: unknown;
    accountName?: unknown;
    firstName?: unknown;
    secondName?: unknown;
    thirdName?: unknown;
  }
): Promise<PayoutBankDetails> {
  const allowedBank = findAllowedPayoutBank({
    bankName: input.bankName,
    bankCode: input.bankCode,
  });
  if (!allowedBank) {
    throw new AffiliateHttpError(
      400,
      'INVALID_BANK_NAME',
      'Only Moniepoint, OPay, and PalmPay are accepted payout banks.'
    );
  }
  const bankName = allowedBank.bankName;
  const bankCode = allowedBank.bankCode;
  const accountNumber = String(input.accountNumber ?? '').replace(/\D/g, '');

  if (!/^\d{10}$/.test(accountNumber)) {
    throw new AffiliateHttpError(
      400,
      'INVALID_ACCOUNT_NUMBER',
      'Enter a valid 10-digit account number.'
    );
  }

  const nameValidation = validateAndFormatPayoutAccountName({
    firstName: input.firstName,
    secondName: input.secondName,
    thirdName: input.thirdName,
    accountName: input.accountName,
  });
  if (!nameValidation.ok) {
    throw new AffiliateHttpError(400, 'INVALID_ACCOUNT_NAME', nameValidation.error);
  }

  const { firstName, secondName, thirdName, accountName } = nameValidation;

  const col = db.collection<AffiliateProfileDoc>(AFFILIATE_COLLECTIONS.affiliateProfiles);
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
    firstName,
    secondName,
    thirdName,
    updatedAt: now,
  };
  const isReplacingExistingBank = Boolean(
    profile.payoutBank &&
      (profile.payoutBank.accountNumber !== accountNumber ||
        profile.payoutBank.bankCode !== bankCode ||
        profile.payoutBank.bankName !== bankName)
  );

  await col.updateOne(
    { _id: user.uid },
    {
      $set: {
        payoutBank,
        ...(isReplacingExistingBank ? { payoutBankChangedAt: now } : {}),
        updatedAt: now,
      },
    }
  );

  await appendAuditLog(db, {
    actorUid: user.uid,
    actorRole: 'affiliate',
    action: isReplacingExistingBank ? 'payout_bank_changed' : 'payout_bank_updated',
    targetType: 'affiliate_profile',
    targetId: user.uid,
    before: profile.payoutBank
      ? {
          bankName: profile.payoutBank.bankName,
          accountNumberLast4: profile.payoutBank.accountNumber.slice(-4),
        }
      : null,
    after: {
      bankName,
      accountNumberLast4: accountNumber.slice(-4),
      cooldownApplied: isReplacingExistingBank,
    },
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
    .collection<AttributionDoc>(AFFILIATE_COLLECTIONS.attributions)
    .find({ affiliateUid })
    .sort({ attributedAt: -1 })
    .skip(skip)
    .limit(limit)
    .toArray();

  const convertedUids = new Set<string>();
  if (attributions.length > 0) {
    const pageCustomerUids = attributions.map((a) => a._id);
    const commissions = await db
      .collection<CommissionDoc>(AFFILIATE_COLLECTIONS.commissions)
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
    .collection<CommissionDoc>(AFFILIATE_COLLECTIONS.commissions)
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
    .collection<AffiliateLedgerDoc>(AFFILIATE_COLLECTIONS.affiliateLedger)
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
    .collection<WithdrawalDoc>(AFFILIATE_COLLECTIONS.withdrawals)
    .find({ affiliateUid })
    .sort({ requestedAt: -1 })
    .skip(skip)
    .limit(limit)
    .toArray();

  return {
    items: items.map((w) => ({ ...w, payoutReference: w.payoutReference ?? null })),
    limit,
    skip,
  };
}
