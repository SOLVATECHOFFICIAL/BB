import type { Db } from 'mongodb';
import { COMMISSION_RATE_BPS, DEFAULT_MIN_WITHDRAWAL_MINOR } from './config.ts';
import { sha256Hex } from './crypto.ts';
import {
  AFFILIATE_COLLECTIONS,
  AFFILIATE_COLLECTION_INDEXES,
  AFFILIATE_COLLECTION_VALIDATORS,
} from './schema.ts';
import type {
  AffiliateAdminDoc,
  AffiliateSettingsDoc,
  SyncStateDoc,
} from './types.ts';

export function buildBootstrapAdminId(email: string): string {
  return `bootstrap:${sha256Hex(email.trim().toLowerCase()).slice(0, 24)}`;
}

export async function ensureAffiliateCollectionsAndIndexes(db: Db): Promise<void> {
  const existing = await db.listCollections({}, { nameOnly: true }).toArray();
  const existingNames = new Set(existing.map((c) => c.name));

  for (const name of Object.values(AFFILIATE_COLLECTIONS)) {
    const validator = AFFILIATE_COLLECTION_VALIDATORS[name];
    if (!existingNames.has(name)) {
      await db.createCollection(
        name,
        validator
          ? { validator, validationLevel: 'strict', validationAction: 'error' }
          : undefined
      );
    } else if (validator) {
      try {
        await db.command({
          collMod: name,
          validator,
          validationLevel: 'moderate',
          validationAction: 'error',
        });
      } catch (err) {
        console.warn(
          `[affiliate-bootstrap] collMod skipped for ${name}:`,
          err instanceof Error ? err.message : String(err)
        );
      }
    }

    const indexes = AFFILIATE_COLLECTION_INDEXES[name];
    if (indexes && indexes.length > 0) {
      const col = db.collection(name);
      try {
        const currentIndexes = await col.indexes();
        const byName = new Map(currentIndexes.map((idx) => [idx.name, idx]));
        for (const desired of indexes) {
          if (!desired.name) continue;
          const existingIdx = byName.get(desired.name);
          if (!existingIdx) continue;
          const wantsPartial = Boolean(desired.partialFilterExpression);
          const hasPartial = Boolean(existingIdx.partialFilterExpression);
          const sparseMismatch = Boolean(desired.sparse) !== Boolean(existingIdx.sparse);
          if (wantsPartial && (!hasPartial || sparseMismatch)) {
            await col.dropIndex(desired.name).catch((dropErr) => {
              console.warn(
                `[affiliate-bootstrap] dropIndex skipped for ${name}.${desired.name}:`,
                dropErr instanceof Error ? dropErr.message : String(dropErr)
              );
            });
          }
        }
      } catch (idxListErr) {
        console.warn(
          `[affiliate-bootstrap] index inspection skipped for ${name}:`,
          idxListErr instanceof Error ? idxListErr.message : String(idxListErr)
        );
      }
      await col.createIndexes(indexes);
    }
  }
}

export async function seedAffiliateDefaults(db: Db, superAdminEmail: string): Promise<void> {
  const now = new Date();
  const cleanEmail = superAdminEmail.trim().toLowerCase();

  await db.collection<AffiliateSettingsDoc>(AFFILIATE_COLLECTIONS.affiliateSettings).updateOne(
    { _id: 'global' },
    {
      $setOnInsert: {
        _id: 'global',
        minWithdrawalMinor: DEFAULT_MIN_WITHDRAWAL_MINOR,
        withdrawalsEnabled: true,
        processingScheduleText: 'Withdrawals are reviewed and paid manually by PHANTOM admin.',
        programOpen: false, // Safety default: must remain false until super admin explicitly turns it ON
        commissionRateBps: COMMISSION_RATE_BPS,
        updatedBy: 'system:bootstrap',
        updatedAt: now,
      },
    },
    { upsert: true }
  );

  await db.collection<SyncStateDoc>(AFFILIATE_COLLECTIONS.syncState).updateOne(
    { _id: 'phantom_sync' },
    {
      $setOnInsert: {
        _id: 'phantom_sync',
        lastPurchaseReconcileAt: null,
        lastAttributionReconcileAt: null,
        lastStatus: 'idle',
        lastError: null,
        pendingReviewCount: 0,
      },
    },
    { upsert: true }
  );

  const existingSuper = await db
    .collection<AffiliateAdminDoc>(AFFILIATE_COLLECTIONS.affiliateAdmins)
    .findOne({ email: cleanEmail });

  if (!existingSuper) {
    await db.collection<AffiliateAdminDoc>(AFFILIATE_COLLECTIONS.affiliateAdmins).insertOne({
      _id: buildBootstrapAdminId(cleanEmail),
      email: cleanEmail,
      role: 'super_admin',
      active: true,
      createdBy: 'system:bootstrap',
      createdAt: now,
    });
  }
}
