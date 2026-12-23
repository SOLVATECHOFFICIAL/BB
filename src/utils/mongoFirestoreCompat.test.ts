import assert from 'node:assert/strict';
import test from 'node:test';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import type { Db } from 'mongodb';
import {
  MONGO_OPERATIONAL_COLLECTION_MAP,
  createMongoRoutedFirestore,
} from '../../server/mongoFirestoreCompat.ts';

function matchesFilter(doc: { _id: string; data: Record<string, unknown> }, filter: Record<string, unknown>): boolean {
  if (!filter || Object.keys(filter).length === 0) return true;
  if (Array.isArray(filter.$and)) {
    return (filter.$and as Array<Record<string, unknown>>).every((sub) => matchesFilter(doc, sub));
  }
  for (const [k, cond] of Object.entries(filter)) {
    const val =
      k === '_id'
        ? doc._id
        : k.startsWith('data.')
          ? k
              .slice(5)
              .split('.')
              .reduce<unknown>(
                (acc, part) =>
                  acc && typeof acc === 'object' ? (acc as Record<string, unknown>)[part] : undefined,
                doc.data
              )
          : undefined;
    if (cond && typeof cond === 'object' && !Array.isArray(cond)) {
      const ops = cond as Record<string, unknown>;
      if ('$ne' in ops && val === ops.$ne) return false;
      if ('$lt' in ops && !(val !== undefined && val !== null && String(val) < String(ops.$lt))) return false;
      if ('$lte' in ops && !(val !== undefined && val !== null && String(val) <= String(ops.$lte))) return false;
      if ('$gt' in ops && !(val !== undefined && val !== null && String(val) > String(ops.$gt))) return false;
      if ('$gte' in ops && !(val !== undefined && val !== null && String(val) >= String(ops.$gte))) return false;
      if ('$in' in ops && !(Array.isArray(ops.$in) && ops.$in.includes(val))) return false;
      if ('$nin' in ops && Array.isArray(ops.$nin) && ops.$nin.includes(val)) return false;
    } else if (val !== cond) {
      return false;
    }
  }
  return true;
}

function createFakeMongoDb() {
  const store = new Map<string, Map<string, { _id: string; data: Record<string, unknown>; syncedAt: string }>>();
  const getCol = (name: string) => {
    let map = store.get(name);
    if (!map) {
      map = new Map();
      store.set(name, map);
    }
    return map;
  };
  return {
    store,
    db: {
      collection(name: string) {
        const col = getCol(name);
        return {
          async findOne(filter: { _id: string }) {
            const found = col.get(filter._id);
            return found ? structuredClone(found) : null;
          },
          find(filter: Record<string, unknown>) {
            return {
              async toArray() {
                return [...col.values()]
                  .filter((d) => matchesFilter(d, filter))
                  .map((d) => structuredClone(d));
              },
            };
          },
          async countDocuments(filter: Record<string, unknown>) {
            return [...col.values()].filter((d) => matchesFilter(d, filter)).length;
          },
          async replaceOne(
            filter: { _id: string },
            doc: { data: Record<string, unknown>; syncedAt: string },
            opts?: { upsert?: boolean }
          ) {
            if (!col.has(filter._id) && opts?.upsert === false) return { modifiedCount: 0 };
            col.set(filter._id, {
              _id: filter._id,
              data: structuredClone(doc.data),
              syncedAt: doc.syncedAt,
            });
            return { modifiedCount: 1 };
          },
          async insertOne(doc: { _id: string; data: Record<string, unknown>; syncedAt: string }) {
            if (col.has(doc._id)) {
              const err = new Error('E11000 duplicate key') as Error & { code: number };
              err.code = 11000;
              throw err;
            }
            col.set(doc._id, structuredClone(doc));
            return { insertedId: doc._id };
          },
          async deleteOne(filter: { _id: string }) {
            col.delete(filter._id);
            return { deletedCount: 1 };
          },
        };
      },
    } as unknown as Db,
  };
}

test('createMongoRoutedFirestore routes all 17 operational collections exclusively to MongoDB with 0 raw Firestore calls', async () => {
  let rawFirestoreCalls = 0;
  const rawDb = {
    collection(name: string) {
      rawFirestoreCalls += 1;
      return { name };
    },
    doc(path: string) {
      rawFirestoreCalls += 1;
      return { path };
    },
  } as unknown as Parameters<typeof createMongoRoutedFirestore>[0];

  const fake = createFakeMongoDb();
  const db = createMongoRoutedFirestore(rawDb, async () => fake.db);

  // Create/write + merge + dot-notation + increment + serverTimestamp
  const subRef = db.collection('subscriptions').doc('u1');
  await subRef.set({
    uid: 'u1',
    status: 'active',
    expiresAt: Timestamp.fromDate(new Date('2027-01-10T00:00:00.000Z')),
    updatedAt: FieldValue.serverTimestamp(),
    meta: { count: 1, keep: true },
  });
  await subRef.update({
    'meta.count': FieldValue.increment(4),
    note: 'renewed',
  });

  const subSnap = await subRef.get();
  assert.equal(subSnap.exists, true);
  assert.equal(subSnap.data()?.uid, 'u1');
  assert.equal(subSnap.data()?.note, 'renewed');
  assert.equal((subSnap.data()?.meta as Record<string, unknown>)?.count, 5);
  assert.equal((subSnap.data()?.meta as Record<string, unknown>)?.keep, true);
  assert.equal(subSnap.data()?.expiresAt, '2027-01-10T00:00:00.000Z');
  assert.equal(typeof subSnap.data()?.updatedAt, 'string');

  // Verify stored in fs_subscriptions inside MongoDB
  assert.equal(fake.store.get('fs_subscriptions')?.has('u1'), true);

  // create() fails with code 6 when doc already exists
  await assert.rejects(
    async () => subRef.create({ uid: 'u1' }),
    (err: unknown) => (err as { code?: number }).code === 6
  );

  // Querying with where('=='), where('in'), where('<='), orderBy, limit, startAfter, count
  await db.collection('subscriptions').doc('u2').set({
    uid: 'u2',
    status: 'trial_active',
    expiresAt: '2026-12-01T00:00:00.000Z',
  });
  await db.collection('subscriptions').doc('u3').set({
    uid: 'u3',
    status: 'expired',
    expiresAt: '2026-11-01T00:00:00.000Z',
  });

  const activeSnap = await db
    .collection('subscriptions')
    .where('status', 'in', ['active', 'trial_active'])
    .orderBy('expiresAt', 'asc')
    .get();
  assert.deepEqual(
    activeSnap.docs.map((d) => d.id),
    ['u2', 'u1']
  );

  const countSnap = await db.collection('subscriptions').where('status', '==', 'expired').count().get();
  assert.equal(countSnap.data().count, 1);

  const paged = await db
    .collection('subscriptions')
    .orderBy('expiresAt', 'asc')
    .startAfter(activeSnap.docs[0])
    .limit(1)
    .get();
  assert.equal(paged.docs.length, 1);
  assert.equal(paged.docs[0].id, 'u1');

  // Every operational collection routes exclusively to MongoDB (0 raw calls)
  for (const colName of Object.keys(MONGO_OPERATIONAL_COLLECTION_MAP)) {
    const ref = await db.collection(colName).add({ ok: true });
    assert.ok(ref.id.length === 20);
  }
  assert.equal(rawFirestoreCalls, 0);

  // Also reads users/admins mirrors from MongoDB with 0 raw calls
  fake.store.set(
    'fs_admins_mirror',
    new Map([['admin1', { _id: 'admin1', data: { uid: 'admin1', role: 'admin' }, syncedAt: new Date().toISOString() }]])
  );
  const adminSnap = await db.collection('admins').doc('admin1').get();
  assert.equal(adminSnap.exists, true);
  assert.equal(rawFirestoreCalls, 0);

  // Non-moved identity locks still route to raw Firestore
  db.collection('phoneRegistry');
  assert.equal(rawFirestoreCalls, 1);
});

test('createMongoRoutedFirestore serializes concurrent runTransaction redemptions', async () => {
  const fake = createFakeMongoDb();
  const db = createMongoRoutedFirestore(null, async () => fake.db);
  const keyRef = db.collection('licenseCodes').doc('KEY1');
  await keyRef.set({ status: 'unused', redeemedBy: null });

  const redeemAs = async (uid: string) =>
    db.runTransaction(async (tx) => {
      const snap = await tx.get(keyRef);
      if (snap.data()?.status !== 'unused') {
        throw new Error('ALREADY_REDEEMED');
      }
      await new Promise((r) => setTimeout(r, 15));
      tx.update(keyRef, { status: 'redeemed', redeemedBy: uid });
      return uid;
    });

  const results = await Promise.allSettled([redeemAs('userA'), redeemAs('userB')]);
  const fulfilled = results.filter((r) => r.status === 'fulfilled');
  const rejected = results.filter((r) => r.status === 'rejected');
  assert.equal(fulfilled.length, 1);
  assert.equal(rejected.length, 1);

  const finalSnap = await keyRef.get();
  assert.equal(finalSnap.data()?.status, 'redeemed');
});
