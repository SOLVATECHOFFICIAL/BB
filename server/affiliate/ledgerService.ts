import type { ClientSession, Db } from 'mongodb';
import { generateId } from './crypto.ts';
import { AFFILIATE_COLLECTIONS } from './schema.ts';
import type {
  AffiliateLedgerDoc,
  AffiliateStatsDoc,
  LedgerEntryType,
} from './types.ts';

export interface AppendLedgerInput {
  affiliateUid: string;
  entryType: LedgerEntryType;
  deltaAvailableMinor: number;
  deltaReservedMinor: number;
  deltaTotalEarnedMinor: number;
  deltaTotalWithdrawnMinor: number;
  balanceAfterAvailableMinor: number;
  balanceAfterReservedMinor: number;
  currency: string;
  refType: 'commission' | 'withdrawal';
  refId: string;
  actorUid: string;
  note: string;
  createdAt?: Date;
}

export async function appendLedgerEntry(
  db: Db,
  input: AppendLedgerInput,
  session: ClientSession
): Promise<AffiliateLedgerDoc> {
  const entry: AffiliateLedgerDoc = {
    _id: generateId('ldg', 10),
    affiliateUid: input.affiliateUid,
    entryType: input.entryType,
    deltaAvailableMinor: input.deltaAvailableMinor,
    deltaReservedMinor: input.deltaReservedMinor,
    deltaTotalEarnedMinor: input.deltaTotalEarnedMinor,
    deltaTotalWithdrawnMinor: input.deltaTotalWithdrawnMinor,
    balanceAfterAvailableMinor: input.balanceAfterAvailableMinor,
    balanceAfterReservedMinor: input.balanceAfterReservedMinor,
    currency: input.currency,
    refType: input.refType,
    refId: input.refId,
    actorUid: input.actorUid,
    note: input.note.slice(0, 500),
    createdAt: input.createdAt ?? new Date(),
  };
  await db
    .collection<AffiliateLedgerDoc>(AFFILIATE_COLLECTIONS.affiliateLedger)
    .insertOne(entry, { session });
  return entry;
}

export interface AffiliateAuditMismatch {
  affiliateUid: string;
  stats: {
    availableBalanceMinor: number;
    reservedBalanceMinor: number;
    totalEarnedMinor: number;
    totalWithdrawnMinor: number;
  };
  ledgerSums: {
    availableBalanceMinor: number;
    reservedBalanceMinor: number;
    totalEarnedMinor: number;
    totalWithdrawnMinor: number;
  };
  failedInvariants: string[];
}

export interface LedgerAuditReport {
  checkedAffiliates: number;
  allValid: boolean;
  mismatches: AffiliateAuditMismatch[];
  totals: {
    totalEarnedMinor: number;
    availableBalanceMinor: number;
    reservedBalanceMinor: number;
    totalWithdrawnMinor: number;
    conservationDeltaMinor: number;
  };
  auditedAt: string;
}

/**
 * Verifies all 5 provable dual-bucket ledger invariants for every affiliate:
 * 1. SUM(deltaAvailableMinor) === availableBalanceMinor (>= 0)
 * 2. SUM(deltaReservedMinor) === reservedBalanceMinor (>= 0)
 * 3. SUM(deltaTotalEarnedMinor) === totalEarnedMinor (>= 0)
 * 4. SUM(deltaTotalWithdrawnMinor) === totalWithdrawnMinor (>= 0)
 * 5. totalEarnedMinor === availableBalanceMinor + reservedBalanceMinor + totalWithdrawnMinor
 */
export async function runLedgerConservationAudit(db: Db): Promise<LedgerAuditReport> {
  const statsDocs = await db
    .collection<AffiliateStatsDoc>(AFFILIATE_COLLECTIONS.affiliateStats)
    .find({})
    .toArray();

  const ledgerByUid = new Map<
    string,
    { available: number; reserved: number; earned: number; withdrawn: number }
  >();
  const ledgerCol = db.collection<AffiliateLedgerDoc>(AFFILIATE_COLLECTIONS.affiliateLedger);

  if (typeof ledgerCol.aggregate === 'function') {
    const aggregated = await ledgerCol
      .aggregate<{
        _id: string;
        available: number;
        reserved: number;
        earned: number;
        withdrawn: number;
      }>([
        {
          $group: {
            _id: '$affiliateUid',
            available: { $sum: '$deltaAvailableMinor' },
            reserved: { $sum: '$deltaReservedMinor' },
            earned: { $sum: '$deltaTotalEarnedMinor' },
            withdrawn: { $sum: '$deltaTotalWithdrawnMinor' },
          },
        },
      ])
      .toArray();
    for (const row of aggregated) {
      ledgerByUid.set(row._id, {
        available: Number(row.available ?? 0),
        reserved: Number(row.reserved ?? 0),
        earned: Number(row.earned ?? 0),
        withdrawn: Number(row.withdrawn ?? 0),
      });
    }
  } else {
    const ledgerDocs = await ledgerCol.find({}).toArray();
    for (const row of ledgerDocs) {
      const acc = ledgerByUid.get(row.affiliateUid) ?? {
        available: 0,
        reserved: 0,
        earned: 0,
        withdrawn: 0,
      };
      acc.available += row.deltaAvailableMinor;
      acc.reserved += row.deltaReservedMinor;
      acc.earned += row.deltaTotalEarnedMinor;
      acc.withdrawn += row.deltaTotalWithdrawnMinor;
      ledgerByUid.set(row.affiliateUid, acc);
    }
  }

  const allUids = new Set<string>([
    ...statsDocs.map((s) => s._id),
    ...ledgerByUid.keys(),
  ]);
  const statsByUid = new Map(statsDocs.map((s) => [s._id, s]));

  const mismatches: AffiliateAuditMismatch[] = [];
  let totalEarnedMinor = 0;
  let availableBalanceMinor = 0;
  let reservedBalanceMinor = 0;
  let totalWithdrawnMinor = 0;

  for (const uid of allUids) {
    const s = statsByUid.get(uid);
    const statsAvail = s?.availableBalanceMinor ?? 0;
    const statsRes = s?.reservedBalanceMinor ?? 0;
    const statsEarned = s?.totalEarnedMinor ?? 0;
    const statsWithdrawn = s?.totalWithdrawnMinor ?? 0;

    const sum = ledgerByUid.get(uid) ?? {
      available: 0,
      reserved: 0,
      earned: 0,
      withdrawn: 0,
    };

    totalEarnedMinor += statsEarned;
    availableBalanceMinor += statsAvail;
    reservedBalanceMinor += statsRes;
    totalWithdrawnMinor += statsWithdrawn;

    const failed: string[] = [];
    if (statsAvail < 0) failed.push('available_negative');
    if (statsRes < 0) failed.push('reserved_negative');
    if (statsEarned < 0) failed.push('earned_negative');
    if (statsWithdrawn < 0) failed.push('withdrawn_negative');
    if (sum.available !== statsAvail) failed.push('available_ledger_mismatch');
    if (sum.reserved !== statsRes) failed.push('reserved_ledger_mismatch');
    if (sum.earned !== statsEarned) failed.push('earned_ledger_mismatch');
    if (sum.withdrawn !== statsWithdrawn) failed.push('withdrawn_ledger_mismatch');
    if (statsEarned !== statsAvail + statsRes + statsWithdrawn) {
      failed.push('conservation_of_funds_violated');
    }

    if (failed.length > 0) {
      mismatches.push({
        affiliateUid: uid,
        stats: {
          availableBalanceMinor: statsAvail,
          reservedBalanceMinor: statsRes,
          totalEarnedMinor: statsEarned,
          totalWithdrawnMinor: statsWithdrawn,
        },
        ledgerSums: {
          availableBalanceMinor: sum.available,
          reservedBalanceMinor: sum.reserved,
          totalEarnedMinor: sum.earned,
          totalWithdrawnMinor: sum.withdrawn,
        },
        failedInvariants: failed,
      });
    }
  }

  return {
    checkedAffiliates: allUids.size,
    allValid: mismatches.length === 0,
    mismatches,
    totals: {
      totalEarnedMinor,
      availableBalanceMinor,
      reservedBalanceMinor,
      totalWithdrawnMinor,
      conservationDeltaMinor:
        totalEarnedMinor - (availableBalanceMinor + reservedBalanceMinor + totalWithdrawnMinor),
    },
    auditedAt: new Date().toISOString(),
  };
}
