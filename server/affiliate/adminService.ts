import type { Db } from 'mongodb';
import { appendAuditLog } from './auditService.ts';
import type { AffiliateAdminContext } from './auth.ts';
import { buildBootstrapAdminId } from './bootstrap.ts';
import { calculateCommissionMinor } from './commissionService.ts';
import {
  COMMISSION_RATE_BPS,
  DEFAULT_CURRENCY,
  DEFAULT_MIN_WITHDRAWAL_MINOR,
} from './config.ts';
import {
  assertPositiveSafeInteger,
  generateReferralCode,
  isMongoDuplicateKeyError,
  sanitizeMongoSafeString,
} from './crypto.ts';
import { appendLedgerEntry } from './ledgerService.ts';
import type { AffiliateMongoContext } from './mongoContext.ts';
import { AFFILIATE_COLLECTIONS } from './schema.ts';
import {
  AffiliateHttpError,
  type AffiliateAdminDoc,
  type AffiliateAdminRole,
  type AffiliateLedgerDoc,
  type AffiliateProfileDoc,
  type AffiliateProfileStatus,
  type AffiliateSettingsDoc,
  type AffiliateStatsDoc,
  type CommissionDoc,
  type SyncStateDoc,
  type WithdrawalDoc,
  type WithdrawalStatus,
} from './types.ts';

export async function getAdminOverview(db: Db) {
  const profilesCol = db.collection<AffiliateProfileDoc>(
    AFFILIATE_COLLECTIONS.affiliateProfiles
  );
  const statsCol = db.collection<AffiliateStatsDoc>(AFFILIATE_COLLECTIONS.affiliateStats);
  const withdrawalsCol = db.collection<WithdrawalDoc>(AFFILIATE_COLLECTIONS.withdrawals);

  const [
    profileFacets,
    liabilityAgg,
    withdrawalFacets,
    manualReviewCount,
    syncState,
    settings,
  ] = await Promise.all([
    profilesCol
      .aggregate<{
        total: Array<{ n: number }>;
        active: Array<{ n: number }>;
        pending: Array<{ n: number }>;
        rejected: Array<{ n: number }>;
        suspended: Array<{ n: number }>;
      }>([
        {
          $facet: {
            total: [{ $count: 'n' }],
            active: [{ $match: { status: 'active' } }, { $count: 'n' }],
            pending: [{ $match: { status: 'pending' } }, { $count: 'n' }],
            rejected: [{ $match: { status: 'rejected' } }, { $count: 'n' }],
            suspended: [{ $match: { withdrawalSuspended: true } }, { $count: 'n' }],
          },
        },
      ])
      .toArray(),
    statsCol
      .aggregate<{
        totalEarnedMinor: number;
        totalAvailableMinor: number;
        totalReservedMinor: number;
        totalWithdrawnMinor: number;
      }>([
        {
          $group: {
            _id: null,
            totalEarnedMinor: { $sum: '$totalEarnedMinor' },
            totalAvailableMinor: { $sum: '$availableBalanceMinor' },
            totalReservedMinor: { $sum: '$reservedBalanceMinor' },
            totalWithdrawnMinor: { $sum: '$totalWithdrawnMinor' },
          },
        },
      ])
      .toArray(),
    withdrawalsCol
      .aggregate<{
        pending: Array<{ n: number }>;
        processing: Array<{ n: number }>;
        paid: Array<{ n: number }>;
        rejected: Array<{ n: number }>;
      }>([
        {
          $facet: {
            pending: [{ $match: { status: 'pending' } }, { $count: 'n' }],
            processing: [{ $match: { status: 'processing' } }, { $count: 'n' }],
            paid: [{ $match: { status: 'paid' } }, { $count: 'n' }],
            rejected: [{ $match: { status: 'rejected' } }, { $count: 'n' }],
          },
        },
      ])
      .toArray(),
    db
      .collection<CommissionDoc>(AFFILIATE_COLLECTIONS.commissions)
      .countDocuments({ status: 'needs_manual_review' }),
    db.collection<SyncStateDoc>(AFFILIATE_COLLECTIONS.syncState).findOne({ _id: 'phantom_sync' }),
    db
      .collection<AffiliateSettingsDoc>(AFFILIATE_COLLECTIONS.affiliateSettings)
      .findOne({ _id: 'global' }),
  ]);

  const pf = profileFacets[0];
  const wf = withdrawalFacets[0];
  const totals = liabilityAgg[0] ?? {
    totalEarnedMinor: 0,
    totalAvailableMinor: 0,
    totalReservedMinor: 0,
    totalWithdrawnMinor: 0,
  };

  return {
    affiliates: {
      total: pf?.total[0]?.n ?? 0,
      active: pf?.active[0]?.n ?? 0,
      pending: pf?.pending[0]?.n ?? 0,
      rejected: pf?.rejected[0]?.n ?? 0,
      withdrawalSuspended: pf?.suspended[0]?.n ?? 0,
    },
    liability: {
      totalEarnedMinor: totals.totalEarnedMinor,
      totalAvailableMinor: totals.totalAvailableMinor,
      totalReservedMinor: totals.totalReservedMinor,
      totalWithdrawnMinor: totals.totalWithdrawnMinor,
      outstandingMinor: totals.totalAvailableMinor + totals.totalReservedMinor,
    },
    withdrawals: {
      pending: wf?.pending[0]?.n ?? 0,
      processing: wf?.processing[0]?.n ?? 0,
      paid: wf?.paid[0]?.n ?? 0,
      rejected: wf?.rejected[0]?.n ?? 0,
    },
    manualReviewCommissions: manualReviewCount,
    syncState,
    settings,
  };
}

export async function listAffiliatesForAdmin(
  db: Db,
  query: { status?: unknown; limit?: unknown; skip?: unknown }
) {
  const filter: Record<string, unknown> = {};
  const status = String(query.status ?? '').trim();
  if (status === 'pending' || status === 'active' || status === 'rejected') {
    filter.status = status as AffiliateProfileStatus;
  }
  const limit = Math.max(1, Math.min(100, Math.floor(Number(query.limit ?? 50) || 50)));
  const skip = Math.max(0, Math.floor(Number(query.skip ?? 0) || 0));

  const profiles = await db
    .collection<AffiliateProfileDoc>(AFFILIATE_COLLECTIONS.affiliateProfiles)
    .find(filter)
    .sort({ appliedAt: -1 })
    .skip(skip)
    .limit(limit)
    .toArray();

  const statsMap = new Map<string, AffiliateStatsDoc>();
  if (profiles.length > 0) {
    const pageIds = profiles.map((p) => p._id);
    const stats = await db
      .collection<AffiliateStatsDoc>(AFFILIATE_COLLECTIONS.affiliateStats)
      .find({ _id: { $in: pageIds } })
      .toArray();
    for (const s of stats) {
      statsMap.set(s._id, s);
    }
  }

  return {
    items: profiles.map((p) => ({
      ...p,
      stats: statsMap.get(p._id) ?? null,
    })),
    limit,
    skip,
  };
}

export async function getAffiliateDetailForAdmin(db: Db, affiliateUid: string) {
  const cleanUid = sanitizeMongoSafeString(affiliateUid, 128);
  const [profile, stats, commissions, ledger, withdrawals] = await Promise.all([
    db
      .collection<AffiliateProfileDoc>(AFFILIATE_COLLECTIONS.affiliateProfiles)
      .findOne({ _id: cleanUid }),
    db
      .collection<AffiliateStatsDoc>(AFFILIATE_COLLECTIONS.affiliateStats)
      .findOne({ _id: cleanUid }),
    db
      .collection<CommissionDoc>(AFFILIATE_COLLECTIONS.commissions)
      .find({ affiliateUid: cleanUid })
      .sort({ createdAt: -1 })
      .limit(50)
      .toArray(),
    db
      .collection<AffiliateLedgerDoc>(AFFILIATE_COLLECTIONS.affiliateLedger)
      .find({ affiliateUid: cleanUid })
      .sort({ createdAt: -1 })
      .limit(100)
      .toArray(),
    db
      .collection<WithdrawalDoc>(AFFILIATE_COLLECTIONS.withdrawals)
      .find({ affiliateUid: cleanUid })
      .sort({ requestedAt: -1 })
      .limit(50)
      .toArray(),
  ]);

  if (!profile) {
    throw new AffiliateHttpError(404, 'AFFILIATE_NOT_FOUND', 'Affiliate profile not found.');
  }

  return { profile, stats, commissions, ledger, withdrawals };
}

export async function approveAffiliateApplication(
  mongo: AffiliateMongoContext,
  affiliateUid: string,
  admin: AffiliateAdminContext
): Promise<AffiliateProfileDoc> {
  const cleanUid = sanitizeMongoSafeString(affiliateUid, 128);
  const now = new Date();

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const candidateCode = generateReferralCode(8);
    try {
      return await mongo.runInTransaction(async (session) => {
        const profiles = mongo.db.collection<AffiliateProfileDoc>(
          AFFILIATE_COLLECTIONS.affiliateProfiles
        );
        const statsCol = mongo.db.collection<AffiliateStatsDoc>(
          AFFILIATE_COLLECTIONS.affiliateStats
        );
        const existing = await profiles.findOne({ _id: cleanUid }, { session });
        if (!existing) {
          throw new AffiliateHttpError(404, 'AFFILIATE_NOT_FOUND', 'Affiliate profile not found.');
        }
        if (existing.status === 'active') {
          return existing;
        }
        if (existing.status !== 'pending' && existing.status !== 'rejected') {
          throw new AffiliateHttpError(
            409,
            'INVALID_STATUS_TRANSITION',
            `Cannot approve an affiliate in status "${existing.status}".`
          );
        }

        const referralCode = existing.referralCode || candidateCode;
        await profiles.updateOne(
          { _id: cleanUid, status: { $in: ['pending', 'rejected'] } },
          {
            $set: {
              status: 'active',
              referralCode,
              reviewedAt: now,
              reviewedBy: admin.uid,
              updatedAt: now,
            },
          },
          { session }
        );

        const existingStats = await statsCol.findOne({ _id: cleanUid }, { session });
        if (!existingStats) {
          await statsCol.insertOne(
            {
              _id: cleanUid,
              totalEarnedMinor: 0,
              availableBalanceMinor: 0,
              reservedBalanceMinor: 0,
              totalWithdrawnMinor: 0,
              referredCustomersCount: 0,
              paidConversionsCount: 0,
              updatedAt: now,
            },
            { session }
          );
        }

        await appendAuditLog(
          mongo.db,
          {
            actorUid: admin.uid,
            actorRole: admin.role,
            action: existing.status === 'rejected' ? 'affiliate_reapproved' : 'affiliate_approved',
            targetType: 'affiliate_profile',
            targetId: cleanUid,
            before: { status: existing.status },
            after: { status: 'active', referralCode },
          },
          session
        );

        return {
          ...existing,
          status: 'active',
          referralCode,
          reviewedAt: now,
          reviewedBy: admin.uid,
          updatedAt: now,
        };
      });
    } catch (err) {
      if (isMongoDuplicateKeyError(err) && attempt < 4) continue;
      throw err;
    }
  }
  throw new AffiliateHttpError(
    500,
    'CODE_GENERATION_FAILED',
    'Unable to allocate unique referral code.'
  );
}

export async function rejectAffiliateApplication(
  mongo: AffiliateMongoContext,
  affiliateUid: string,
  admin: AffiliateAdminContext,
  reason: unknown
): Promise<AffiliateProfileDoc> {
  const cleanUid = sanitizeMongoSafeString(affiliateUid, 128);
  const cleanReason = sanitizeMongoSafeString(reason, 500);
  const now = new Date();

  return mongo.runInTransaction(async (session) => {
    const profiles = mongo.db.collection<AffiliateProfileDoc>(
      AFFILIATE_COLLECTIONS.affiliateProfiles
    );
    const existing = await profiles.findOne({ _id: cleanUid }, { session });
    if (!existing) {
      throw new AffiliateHttpError(404, 'AFFILIATE_NOT_FOUND', 'Affiliate profile not found.');
    }
    if (existing.status === 'rejected') {
      return existing;
    }
    if (existing.status === 'active') {
      throw new AffiliateHttpError(
        409,
        'INVALID_STATUS_TRANSITION',
        'Approved affiliates cannot be rejected. Use withdrawal suspension instead if needed.'
      );
    }
    if (existing.status !== 'pending') {
      throw new AffiliateHttpError(
        409,
        'INVALID_STATUS_TRANSITION',
        `Cannot reject an affiliate in status "${existing.status}".`
      );
    }

    await profiles.updateOne(
      { _id: cleanUid, status: 'pending' },
      {
        $set: {
          status: 'rejected',
          reviewedAt: now,
          reviewedBy: admin.uid,
          updatedAt: now,
        },
      },
      { session }
    );

    await appendAuditLog(
      mongo.db,
      {
        actorUid: admin.uid,
        actorRole: admin.role,
        action: 'affiliate_rejected',
        targetType: 'affiliate_profile',
        targetId: cleanUid,
        before: { status: existing.status },
        after: { status: 'rejected' },
        note: cleanReason || null,
      },
      session
    );

    return {
      ...existing,
      status: 'rejected',
      reviewedAt: now,
      reviewedBy: admin.uid,
      updatedAt: now,
    };
  });
}

/**
 * Toggles withdrawal-only suspension strictly inside Affiliate collections.
 * Never blocks referral links, new referrals, eligible commissions, pending payouts,
 * or the customer's PHANTOM account / WhatsApp bot.
 */
export async function setAffiliateWithdrawalSuspension(
  db: Db,
  affiliateUid: string,
  admin: AffiliateAdminContext,
  input: { suspended: boolean; reason?: unknown }
): Promise<AffiliateProfileDoc> {
  const cleanUid = sanitizeMongoSafeString(affiliateUid, 128);
  const suspended = Boolean(input.suspended);
  const reason = suspended ? sanitizeMongoSafeString(input.reason, 500) || null : null;
  const now = new Date();

  const col = db.collection<AffiliateProfileDoc>(AFFILIATE_COLLECTIONS.affiliateProfiles);
  const existing = await col.findOne({ _id: cleanUid });
  if (!existing) {
    throw new AffiliateHttpError(404, 'AFFILIATE_NOT_FOUND', 'Affiliate profile not found.');
  }

  await col.updateOne(
    { _id: cleanUid },
    {
      $set: {
        withdrawalSuspended: suspended,
        suspensionReason: reason,
        updatedAt: now,
      },
    }
  );

  await appendAuditLog(db, {
    actorUid: admin.uid,
    actorRole: admin.role,
    action: suspended ? 'affiliate_withdrawals_suspended' : 'affiliate_withdrawals_reinstated',
    targetType: 'affiliate_profile',
    targetId: cleanUid,
    before: { withdrawalSuspended: existing.withdrawalSuspended },
    after: { withdrawalSuspended: suspended },
    note: reason,
  });

  return {
    ...existing,
    withdrawalSuspended: suspended,
    suspensionReason: reason,
    updatedAt: now,
  };
}

export interface DeleteAffiliateResult {
  deletedUid: string;
  deletedCode: string | null;
  deletedEmail: string | null;
  deletedDisplayName: string | null;
  deletedCounts: {
    profiles: number;
    stats: number;
    withdrawals: number;
    ledger: number;
    commissions: number;
    attributions: number;
    referralReservations: number;
  };
  deletedTotal: number;
}

/**
 * Permanently erases a single user's entire affiliate marketing footprint from MongoDB:
 * profile & referral code, stats/balances, ALL withdrawals (including pending/processing/paid/rejected),
 * ledger entries, commissions, attributions, and referral reservations.
 * Never touches the user's PHANTOM bot account, subscriptions, licences, WhatsApp session, or admin roles.
 */
export async function deleteAffiliateCompletely(
  mongo: AffiliateMongoContext,
  affiliateUid: string,
  admin: AffiliateAdminContext,
  reason?: unknown
): Promise<DeleteAffiliateResult> {
  const cleanUid = sanitizeMongoSafeString(affiliateUid, 128);
  if (!cleanUid) {
    throw new AffiliateHttpError(400, 'INVALID_AFFILIATE_UID', 'Invalid affiliate user ID.');
  }
  const cleanReason = sanitizeMongoSafeString(reason, 500) || null;

  return mongo.runInTransaction(async (session) => {
    const profilesCol = mongo.db.collection<AffiliateProfileDoc>(
      AFFILIATE_COLLECTIONS.affiliateProfiles
    );
    const statsCol = mongo.db.collection<AffiliateStatsDoc>(AFFILIATE_COLLECTIONS.affiliateStats);
    const withdrawalsCol = mongo.db.collection<WithdrawalDoc>(AFFILIATE_COLLECTIONS.withdrawals);
    const ledgerCol = mongo.db.collection<AffiliateLedgerDoc>(AFFILIATE_COLLECTIONS.affiliateLedger);
    const commissionsCol = mongo.db.collection<CommissionDoc>(AFFILIATE_COLLECTIONS.commissions);
    const attributionsCol = mongo.db.collection(AFFILIATE_COLLECTIONS.attributions);
    const reservationsCol = mongo.db.collection(AFFILIATE_COLLECTIONS.referralReservations);

    const existing = await profilesCol.findOne({ _id: cleanUid }, { session });

    const [
      profDel,
      statsDel,
      withdrawalsDel,
      ledgerDel,
      commissionsDel,
      attributionsDel,
      reservationsDel,
    ] = await Promise.all([
      profilesCol.deleteOne({ _id: cleanUid }, { session }),
      statsCol.deleteOne({ _id: cleanUid }, { session }),
      withdrawalsCol.deleteMany({ affiliateUid: cleanUid }, { session }),
      ledgerCol.deleteMany({ affiliateUid: cleanUid }, { session }),
      commissionsCol.deleteMany({ affiliateUid: cleanUid }, { session }),
      attributionsCol.deleteMany({ affiliateUid: cleanUid }, { session }),
      reservationsCol.deleteMany({ affiliateUid: cleanUid }, { session }),
    ]);

    const deletedCounts = {
      profiles: profDel.deletedCount ?? 0,
      stats: statsDel.deletedCount ?? 0,
      withdrawals: withdrawalsDel.deletedCount ?? 0,
      ledger: ledgerDel.deletedCount ?? 0,
      commissions: commissionsDel.deletedCount ?? 0,
      attributions: attributionsDel.deletedCount ?? 0,
      referralReservations: reservationsDel.deletedCount ?? 0,
    };
    const deletedTotal =
      deletedCounts.profiles +
      deletedCounts.stats +
      deletedCounts.withdrawals +
      deletedCounts.ledger +
      deletedCounts.commissions +
      deletedCounts.attributions +
      deletedCounts.referralReservations;

    if (deletedTotal === 0) {
      throw new AffiliateHttpError(404, 'AFFILIATE_NOT_FOUND', 'Affiliate profile not found.');
    }

    await appendAuditLog(
      mongo.db,
      {
        actorUid: admin.uid,
        actorRole: admin.role,
        action: 'affiliate_deleted_by_admin',
        targetType: 'affiliate_profile',
        targetId: cleanUid,
        before: existing
          ? {
              email: existing.email,
              displayName: existing.displayName,
              referralCode: existing.referralCode,
              status: existing.status,
              withdrawalSuspended: existing.withdrawalSuspended,
            }
          : { uid: cleanUid },
        after: { deleted: true, deletedCounts },
        note: cleanReason,
      },
      session
    );

    return {
      deletedUid: cleanUid,
      deletedCode: existing?.referralCode ?? null,
      deletedEmail: existing?.email ?? null,
      deletedDisplayName: existing?.displayName ?? null,
      deletedCounts,
      deletedTotal,
    };
  });
}

export async function listWithdrawalsForAdmin(
  db: Db,
  query: { status?: unknown; limit?: unknown; skip?: unknown }
) {
  const filter: Record<string, unknown> = {};
  const status = String(query.status ?? '').trim();
  if (status === 'pending' || status === 'processing' || status === 'paid' || status === 'rejected') {
    filter.status = status as WithdrawalStatus;
  }
  const limit = Math.max(1, Math.min(100, Math.floor(Number(query.limit ?? 50) || 50)));
  const skip = Math.max(0, Math.floor(Number(query.skip ?? 0) || 0));

  const items = await db
    .collection<WithdrawalDoc>(AFFILIATE_COLLECTIONS.withdrawals)
    .find(filter)
    .sort({ requestedAt: 1 })
    .skip(skip)
    .limit(limit)
    .toArray();

  return { items, limit, skip };
}

export async function listCommissionsForAdmin(
  db: Db,
  query: { status?: unknown; limit?: unknown; skip?: unknown }
) {
  const filter: Record<string, unknown> = {};
  const status = String(query.status ?? '').trim();
  if (status === 'earned' || status === 'needs_manual_review') {
    filter.status = status;
  }
  const limit = Math.max(1, Math.min(100, Math.floor(Number(query.limit ?? 50) || 50)));
  const skip = Math.max(0, Math.floor(Number(query.skip ?? 0) || 0));

  const items = await db
    .collection<CommissionDoc>(AFFILIATE_COLLECTIONS.commissions)
    .find(filter)
    .sort({ createdAt: -1 })
    .skip(skip)
    .limit(limit)
    .toArray();

  return { items, limit, skip };
}

export async function resolveManualReviewCommission(
  mongo: AffiliateMongoContext,
  commissionId: string,
  admin: AffiliateAdminContext,
  input: { eligibleAmountMinor: unknown; note: unknown }
): Promise<CommissionDoc> {
  const cleanId = sanitizeMongoSafeString(commissionId, 128);
  const eligibleAmountMinor = assertPositiveSafeInteger(input.eligibleAmountMinor);
  const note = sanitizeMongoSafeString(input.note, 500);
  if (!eligibleAmountMinor) {
    throw new AffiliateHttpError(
      400,
      'INVALID_AMOUNT',
      'Provide a positive eligibleAmountMinor in kobo.'
    );
  }
  if (note.length < 3) {
    throw new AffiliateHttpError(
      400,
      'NOTE_REQUIRED',
      'Provide an audit note explaining the resolution.'
    );
  }

  const now = new Date();
  return mongo.runInTransaction(async (session) => {
    const commissions = mongo.db.collection<CommissionDoc>(AFFILIATE_COLLECTIONS.commissions);
    const statsCol = mongo.db.collection<AffiliateStatsDoc>(
      AFFILIATE_COLLECTIONS.affiliateStats
    );

    const doc = await commissions.findOne({ _id: cleanId }, { session });
    if (!doc) {
      throw new AffiliateHttpError(404, 'COMMISSION_NOT_FOUND', 'Commission record not found.');
    }
    if (doc.status !== 'needs_manual_review') {
      throw new AffiliateHttpError(
        409,
        'ALREADY_RESOLVED',
        'Only needs_manual_review commissions can be resolved here.'
      );
    }

    const commissionAmountMinor = calculateCommissionMinor(
      eligibleAmountMinor,
      doc.commissionRateBps || COMMISSION_RATE_BPS
    );
    await commissions.updateOne(
      { _id: cleanId, status: 'needs_manual_review' },
      {
        $set: {
          eligibleAmountMinor,
          commissionAmountMinor,
          status: 'earned',
          metadata: {
            ...doc.metadata,
            resolvedBy: admin.uid,
            resolvedAt: now.toISOString(),
            resolutionNote: note,
          },
        },
      },
      { session }
    );

    const priorStats = await statsCol.findOne({ _id: doc.affiliateUid }, { session });
    const nextAvailable = (priorStats?.availableBalanceMinor ?? 0) + commissionAmountMinor;
    const nextReserved = priorStats?.reservedBalanceMinor ?? 0;
    const nextEarned = (priorStats?.totalEarnedMinor ?? 0) + commissionAmountMinor;
    const nextConversions = (priorStats?.paidConversionsCount ?? 0) + 1;

    if (!priorStats) {
      await statsCol.insertOne(
        {
          _id: doc.affiliateUid,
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
      await statsCol.updateOne(
        { _id: doc.affiliateUid },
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

    await appendLedgerEntry(
      mongo.db,
      {
        affiliateUid: doc.affiliateUid,
        entryType: 'commission_earned',
        deltaAvailableMinor: commissionAmountMinor,
        deltaReservedMinor: 0,
        deltaTotalEarnedMinor: commissionAmountMinor,
        deltaTotalWithdrawnMinor: 0,
        balanceAfterAvailableMinor: nextAvailable,
        balanceAfterReservedMinor: nextReserved,
        currency: doc.currency || DEFAULT_CURRENCY,
        refType: 'commission',
        refId: cleanId,
        actorUid: admin.uid,
        note: `Manual review resolved: ${note}`,
        createdAt: now,
      },
      session
    );

    await appendAuditLog(
      mongo.db,
      {
        actorUid: admin.uid,
        actorRole: admin.role,
        action: 'commission_manual_review_resolved',
        targetType: 'commission',
        targetId: cleanId,
        before: { status: 'needs_manual_review', eligibleAmountMinor: doc.eligibleAmountMinor },
        after: { status: 'earned', eligibleAmountMinor, commissionAmountMinor },
        note,
      },
      session
    );

    return {
      ...doc,
      eligibleAmountMinor,
      commissionAmountMinor,
      status: 'earned',
    };
  });
}

export async function updateAffiliateSettings(
  db: Db,
  admin: AffiliateAdminContext,
  input: {
    minWithdrawalMinor?: unknown;
    withdrawalsEnabled?: unknown;
    processingScheduleText?: unknown;
    programOpen?: unknown;
  }
): Promise<AffiliateSettingsDoc> {
  const col = db.collection<AffiliateSettingsDoc>(AFFILIATE_COLLECTIONS.affiliateSettings);
  const current = (await col.findOne({ _id: 'global' })) ?? {
    _id: 'global' as const,
    minWithdrawalMinor: DEFAULT_MIN_WITHDRAWAL_MINOR,
    withdrawalsEnabled: false,
    processingScheduleText: 'Withdrawals are reviewed and paid manually by PHANTOM admin.',
    programOpen: false,
    commissionRateBps: COMMISSION_RATE_BPS,
    updatedBy: 'system:bootstrap',
    updatedAt: new Date(),
  };

  let minWithdrawalMinor = current.minWithdrawalMinor;
  if (input.minWithdrawalMinor !== undefined) {
    const parsed = assertPositiveSafeInteger(input.minWithdrawalMinor);
    if (!parsed || parsed < 100) {
      throw new AffiliateHttpError(
        400,
        'INVALID_MIN_WITHDRAWAL',
        'minWithdrawalMinor must be an integer >= 100 kobo.'
      );
    }
    minWithdrawalMinor = parsed;
  }

  const next: AffiliateSettingsDoc = {
    ...current,
    minWithdrawalMinor,
    withdrawalsEnabled:
      typeof input.withdrawalsEnabled === 'boolean'
        ? input.withdrawalsEnabled
        : current.withdrawalsEnabled,
    processingScheduleText:
      typeof input.processingScheduleText === 'string'
        ? sanitizeMongoSafeString(input.processingScheduleText, 300)
        : current.processingScheduleText,
    programOpen:
      typeof input.programOpen === 'boolean' ? input.programOpen : current.programOpen,
    commissionRateBps: COMMISSION_RATE_BPS, // Fixed 15% per business rules
    updatedBy: admin.uid,
    updatedAt: new Date(),
  };

  await col.updateOne({ _id: 'global' }, { $set: next }, { upsert: true });
  await appendAuditLog(db, {
    actorUid: admin.uid,
    actorRole: admin.role,
    action: 'settings_updated',
    targetType: 'affiliate_settings',
    targetId: 'global',
    before: {
      minWithdrawalMinor: current.minWithdrawalMinor,
      withdrawalsEnabled: current.withdrawalsEnabled,
      programOpen: current.programOpen,
    },
    after: {
      minWithdrawalMinor: next.minWithdrawalMinor,
      withdrawalsEnabled: next.withdrawalsEnabled,
      programOpen: next.programOpen,
    },
  });

  return next;
}

export async function listAffiliateAdmins(db: Db) {
  return db
    .collection<AffiliateAdminDoc>(AFFILIATE_COLLECTIONS.affiliateAdmins)
    .find({})
    .sort({ createdAt: 1 })
    .toArray();
}

export async function upsertAffiliateAdmin(
  db: Db,
  actor: AffiliateAdminContext,
  superAdminEmail: string,
  input: { email: unknown; uid?: unknown; role: unknown; active?: unknown }
): Promise<AffiliateAdminDoc> {
  const email = String(input.email ?? '').trim().toLowerCase();
  if (!email || !email.includes('@')) {
    throw new AffiliateHttpError(400, 'INVALID_EMAIL', 'Provide a valid admin email address.');
  }
  const role = String(input.role ?? '') as AffiliateAdminRole;
  if (role !== 'super_admin' && role !== 'affiliate_manager' && role !== 'affiliate_auditor') {
    throw new AffiliateHttpError(400, 'INVALID_ROLE', 'Invalid affiliate admin role.');
  }
  const active = typeof input.active === 'boolean' ? input.active : true;
  if (email === superAdminEmail.trim().toLowerCase() && (!active || role !== 'super_admin')) {
    throw new AffiliateHttpError(
      403,
      'CANNOT_DEMOTE_SUPER_ADMIN',
      'Primary super admin account cannot be deactivated or demoted.'
    );
  }

  const col = db.collection<AffiliateAdminDoc>(AFFILIATE_COLLECTIONS.affiliateAdmins);
  const existing = await col.findOne({ email });
  const now = new Date();
  const explicitUid = sanitizeMongoSafeString(input.uid, 128);
  const normalizedPrimary = superAdminEmail.trim().toLowerCase();
  const actorEmail = actor.email.trim().toLowerCase();
  const isPrimaryOwner = actorEmail === normalizedPrimary;

  if (existing) {
    if (
      existing.role === 'super_admin' &&
      !isPrimaryOwner &&
      existing._id !== actor.uid &&
      existing.email.trim().toLowerCase() !== actorEmail &&
      (!active || role !== 'super_admin')
    ) {
      throw new AffiliateHttpError(
        403,
        'FORBIDDEN_SUPER_ADMIN_UPDATE',
        'Only the primary owner can demote or deactivate another super admin.'
      );
    }
    await col.updateOne({ _id: existing._id }, { $set: { role, active } });
    await appendAuditLog(db, {
      actorUid: actor.uid,
      actorRole: actor.role,
      action: 'affiliate_admin_updated',
      targetType: 'affiliate_admin',
      targetId: existing._id,
      before: { role: existing.role, active: existing.active },
      after: { role, active },
    });
    return { ...existing, role, active };
  }

  const doc: AffiliateAdminDoc = {
    _id: explicitUid || buildBootstrapAdminId(email),
    email,
    role,
    active,
    createdBy: actor.uid,
    createdAt: now,
  };
  await col.insertOne(doc);
  await appendAuditLog(db, {
    actorUid: actor.uid,
    actorRole: actor.role,
    action: 'affiliate_admin_added',
    targetType: 'affiliate_admin',
    targetId: doc._id,
    after: { email, role, active },
  });
  return doc;
}

export async function removeAffiliateAdmin(
  db: Db,
  actor: AffiliateAdminContext,
  superAdminEmail: string,
  targetId: unknown
): Promise<AffiliateAdminDoc> {
  const cleanId = sanitizeMongoSafeString(targetId, 200);
  if (!cleanId) {
    throw new AffiliateHttpError(400, 'INVALID_ADMIN_ID', 'Invalid affiliate admin ID.');
  }
  const col = db.collection<AffiliateAdminDoc>(AFFILIATE_COLLECTIONS.affiliateAdmins);
  const existing = await col.findOne({ _id: cleanId });
  if (!existing) {
    throw new AffiliateHttpError(404, 'ADMIN_NOT_FOUND', 'Affiliate admin record not found.');
  }

  const normalizedPrimary = superAdminEmail.trim().toLowerCase();
  const targetEmail = existing.email.trim().toLowerCase();
  const actorEmail = actor.email.trim().toLowerCase();
  const isPrimaryOwner = actorEmail === normalizedPrimary;

  if (targetEmail === normalizedPrimary) {
    throw new AffiliateHttpError(
      403,
      'CANNOT_REMOVE_SUPER_ADMIN',
      'Primary super admin account cannot be removed.'
    );
  }

  if (
    existing.role === 'super_admin' &&
    !isPrimaryOwner &&
    existing._id !== actor.uid &&
    targetEmail !== actorEmail
  ) {
    throw new AffiliateHttpError(
      403,
      'FORBIDDEN_SUPER_ADMIN_REMOVAL',
      'Only the primary owner can remove another super admin.'
    );
  }

  await col.deleteOne({ _id: existing._id });
  await appendAuditLog(db, {
    actorUid: actor.uid,
    actorRole: actor.role,
    action: 'affiliate_admin_removed',
    targetType: 'affiliate_admin',
    targetId: existing._id,
    before: { email: existing.email, role: existing.role, active: existing.active },
    after: { removed: true },
  });
  return existing;
}
