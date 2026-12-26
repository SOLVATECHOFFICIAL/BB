import type { Db } from 'mongodb';
import {
  COMMISSION_RATE_BPS,
  DEFAULT_MIN_WITHDRAWAL_MINOR,
  loadConfig,
} from '../config.ts';
import { sha256Hex } from '../crypto.ts';
import type {
  AffiliateAdminDoc,
  AffiliateSettingsDoc,
  SyncStateDoc,
} from '../types.ts';
import { connectAffiliateMongo } from './mongoClient.ts';
import { COLLECTIONS, COLLECTION_INDEXES, COLLECTION_VALIDATORS } from './schema.ts';

export function buildBootstrapAdminId(email: string): string {
  return `bootstrap:${sha256Hex(email.trim().toLowerCase()).slice(0, 24)}`;
}

export async function ensureCollectionsAndIndexes(db: Db): Promise<void> {
  const existing = await db.listCollections({}, { nameOnly: true }).toArray();
  const existingNames = new Set(existing.map((c) => c.name));

  for (const name of Object.values(COLLECTIONS)) {
    const validator = COLLECTION_VALIDATORS[name];
    if (!existingNames.has(name)) {
      await db.createCollection(
        name,
        validator
          ? { validator, validationLevel: 'strict', validationAction: 'error' }
          : undefined
      );
    } else if (validator) {
      await db.command({
        collMod: name,
        validator,
        validationLevel: 'strict',
        validationAction: 'error',
      });
    }

    const indexes = COLLECTION_INDEXES[name];
    if (indexes && indexes.length > 0) {
      await db.collection(name).createIndexes(indexes);
    }
  }
}

export async function seedAffiliateDefaults(db: Db, superAdminEmail: string): Promise<void> {
  const now = new Date();
  const cleanEmail = superAdminEmail.trim().toLowerCase();

  await db.collection<AffiliateSettingsDoc>(COLLECTIONS.affiliateSettings).updateOne(
    { _id: 'global' },
    {
      $setOnInsert: {
        _id: 'global',
        minWithdrawalMinor: DEFAULT_MIN_WITHDRAWAL_MINOR,
        withdrawalsEnabled: true,
        processingScheduleText: 'Withdrawals are reviewed and paid manually by PHANTOM admin.',
        programOpen: false, // Safety default: must remain false until staging tests pass
        commissionRateBps: COMMISSION_RATE_BPS,
        updatedBy: 'system:bootstrap',
        updatedAt: now,
      },
    },
    { upsert: true }
  );

  await db.collection<SyncStateDoc>(COLLECTIONS.syncState).updateOne(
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
    .collection<AffiliateAdminDoc>(COLLECTIONS.affiliateAdmins)
    .findOne({ email: cleanEmail });

  if (!existingSuper) {
    await db.collection<AffiliateAdminDoc>(COLLECTIONS.affiliateAdmins).insertOne({
      _id: buildBootstrapAdminId(cleanEmail),
      email: cleanEmail,
      role: 'super_admin',
      active: true,
      createdBy: 'system:bootstrap',
      createdAt: now,
    });
  }
}

const isMainModule =
  typeof process.argv[1] === 'string' && process.argv[1].endsWith('bootstrap.ts');

if (isMainModule) {
  const config = loadConfig();
  const mongo = await connectAffiliateMongo(config.mongoUri, config.mongoDbName);
  try {
    await ensureCollectionsAndIndexes(mongo.db);
    await seedAffiliateDefaults(mongo.db, config.superAdminEmail);
    console.log(
      `[affiliate-bootstrap] Ready: db=${config.mongoDbName} collections=${Object.keys(COLLECTIONS).length} superAdmin=${config.superAdminEmail} programOpen=false`
    );
  } finally {
    await mongo.close();
  }
}
