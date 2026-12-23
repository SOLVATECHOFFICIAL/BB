import assert from 'node:assert/strict';
import { test, afterEach } from 'node:test';
import {
  MAX_MONGO_SCHEDULED_STATUSES,
  MAX_MONGO_WARNING_HISTORY,
  capWarningHistoryForMongo,
  deleteUserMongoState,
  isFirestoreQuotaLikeError,
  mongoGetBotConfigDoc,
  mongoLoadAccessCache,
  mongoSaveAccessCache,
  mongoUpsertBotConfigDoc,
  pruneZeroWarnings,
  sanitizeScheduledStatusesForMongo,
  setMongoAppStateAdapterForTests,
  type MongoAppStateAdapter,
  type MongoAppStateDoc,
} from '../../server/mongoAppStateStore.ts';
import {
  clearSharedGroupWarnings,
  getFirestoreCostMetrics,
  getSharedGroupState,
  incrementSharedGroupWarning,
  loadUserBotConfig,
  resetSharedStateForTests,
  saveSharedGroupPatchDetailed,
  saveUserBotConfigPatch,
} from '../../server/groupSharedStateService.ts';

function createMemoryMongoAdapter(): {
  adapter: MongoAppStateAdapter;
  docs: Map<string, MongoAppStateDoc>;
} {
  const docs = new Map<string, MongoAppStateDoc>();
  const adapter: MongoAppStateAdapter = {
    async findOne({ _id }) {
      const hit = docs.get(_id);
      return hit ? structuredClone(hit) : null;
    },
    async findManyByIds(ids) {
      const out: MongoAppStateDoc[] = [];
      for (const id of ids) {
        const hit = docs.get(id);
        if (hit) out.push(structuredClone(hit));
      }
      return out;
    },
    async upsert(doc) {
      docs.set(doc._id, structuredClone(doc));
    },
    async deleteOne({ _id }) {
      docs.delete(_id);
    },
    async unsetAccessCacheUid(uid) {
      const existing = docs.get('system:paid_access_cache');
      if (existing && existing.data) {
        delete existing.data[uid];
        existing.updatedAt = new Date().toISOString();
      }
    },
  };
  return { adapter, docs };
}

afterEach(() => {
  setMongoAppStateAdapterForTests(null);
  resetSharedStateForTests();
});

test('pruneZeroWarnings removes zero/negative/invalid counts and caps active counts', () => {
  const pruned = pruneZeroWarnings({
    'a@s.whatsapp.net': 0,
    'b@s.whatsapp.net': -2,
    'c@s.whatsapp.net': 'bad',
    'd@s.whatsapp.net': 2,
    'e@s.whatsapp.net': 250,
  });
  assert.deepEqual(pruned, {
    'd@s.whatsapp.net': 2,
    'e@s.whatsapp.net': 99,
  });
});

test('capWarningHistoryForMongo enforces max history entries per group', () => {
  const items = Array.from({ length: 40 }, (_, i) => ({ id: `w${i}` }));
  const capped = capWarningHistoryForMongo(items);
  assert.equal(capped.length, MAX_MONGO_WARNING_HISTORY);
  assert.equal(capped[0].id, 'w0');
});

test('sanitizeScheduledStatusesForMongo strips extra media blobs and caps size', () => {
  const input = Array.from({ length: 55 }, (_, i) => ({
    id: `sch_${i}`,
    createdAt: '2026-12-21T00:00:00.000Z',
    scheduledFor: '2026-12-22T00:00:00.000Z',
    chatJid: 'owner@s.whatsapp.net',
    quotedMsgId: `msg_${i}`,
    mediaType: 'image',
    captionPreview: 'A'.repeat(500),
    mediaBase64: 'SHOULD_BE_STRIPPED_LARGE_BLOB',
    status: 'pending',
    postedAt: null,
    error: 'E'.repeat(400),
  }));
  const clean = sanitizeScheduledStatusesForMongo(input);
  assert.equal(clean.length, MAX_MONGO_SCHEDULED_STATUSES);
  assert.equal(clean[0].captionPreview.length, 300);
  assert.equal((clean[0].error || '').length, 240);
  assert.equal('mediaBase64' in clean[0], false);
});

test('isFirestoreQuotaLikeError detects gRPC code 8 and RESOURCE_EXHAUSTED', () => {
  assert.equal(isFirestoreQuotaLikeError({ code: 8, message: 'Quota exceeded.' }), true);
  assert.equal(isFirestoreQuotaLikeError({ code: 'RESOURCE_EXHAUSTED' }), true);
  assert.equal(isFirestoreQuotaLikeError({ message: 'Some other error' }), false);
});

test('groupSharedStateService routes reads, writes, and warnings to MongoDB with 0 Firestore ops', async () => {
  const { adapter, docs } = createMemoryMongoAdapter();
  setMongoAppStateAdapterForTests(adapter);
  resetSharedStateForTests();

  const groupJid = '123456@g.us';
  const patchRes = await saveSharedGroupPatchDetailed(groupJid, {
    antiDeleteEnabled: true,
    antiEditEnabled: true,
  });
  assert.equal(patchRes.persisted, true);
  assert.equal(patchRes.state.antiDeleteEnabled, true);

  // Increment warnings beyond history cap
  for (let i = 0; i < MAX_MONGO_WARNING_HISTORY + 5; i += 1) {
    await incrementSharedGroupWarning({
      groupJid,
      memberJid: 'member@s.whatsapp.net',
      historyEntry: {
        id: `wh_${i}`,
        timestamp: new Date().toISOString(),
        groupJid,
        groupName: 'Test Group',
        memberJid: 'member@s.whatsapp.net',
        memberName: 'Member',
        source: 'manual',
        reason: 'Rule test',
        actorJid: 'admin@s.whatsapp.net',
        actorLabel: 'Admin',
        totalWarnings: i + 1,
        maxWarnings: 30,
        outcome: 'warned',
      },
      defaultLimit: 30,
    });
  }

  // Wait a tick for fire-and-forget Mongo upsert
  await new Promise((r) => setTimeout(r, 20));
  resetSharedStateForTests();

  const loaded = await getSharedGroupState(groupJid);
  assert.equal(loaded.antiDeleteEnabled, true);
  assert.equal(loaded.warnings['member@s.whatsapp.net'], MAX_MONGO_WARNING_HISTORY + 5);
  assert.equal(loaded.warningHistory.length, MAX_MONGO_WARNING_HISTORY);

  // Clearing warnings removes the key cleanly from MongoDB
  const afterClear = await clearSharedGroupWarnings(groupJid, ['member@s.whatsapp.net']);
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(afterClear, {});
  const rawDoc = docs.get(`group_shared:${groupJid}`);
  assert.deepEqual(rawDoc?.data?.warnings, {});

  const metrics = getFirestoreCostMetrics();
  assert.equal(metrics.firestoreReads, 0);
  assert.equal(metrics.firestoreWrites, 0);
  assert.equal(metrics.mongoPrimary, true);
});

test('user bot config and paid access cache persist in MongoDB and deleteUserMongoState cleans both', async () => {
  const { adapter } = createMemoryMongoAdapter();
  setMongoAppStateAdapterForTests(adapter);
  resetSharedStateForTests();

  await saveUserBotConfigPatch('uid_abc', {
    antiDeleteDirectEnabled: true,
    spamDelayMs: 900,
    scheduledStatuses: [
      {
        id: 'sch_1',
        createdAt: '2026-12-21T00:00:00.000Z',
        scheduledFor: '2026-12-22T00:00:00.000Z',
        chatJid: 'owner@s.whatsapp.net',
        quotedMsgId: 'q_1',
        mediaType: 'text',
        captionPreview: 'Hello world',
        status: 'pending',
        postedAt: null,
        error: null,
      },
    ],
  });
  await mongoSaveAccessCache({
    uid_abc: { allowed: true, expiresAtMs: Date.now() + 60_000 },
    uid_other: { allowed: true, expiresAtMs: Date.now() + 120_000 },
  });

  // Reload fresh without RAM cache
  resetSharedStateForTests();
  const cfg = await loadUserBotConfig('uid_abc');
  assert.equal(cfg?.antiDeleteDirectEnabled, true);
  assert.equal(cfg?.spamDelayMs, 900);
  assert.equal(cfg?.scheduledStatuses?.length, 1);

  await deleteUserMongoState('uid_abc');
  assert.equal(await mongoGetBotConfigDoc('uid_abc'), null);
  const cacheAfter = await mongoLoadAccessCache();
  assert.equal(cacheAfter?.uid_abc, undefined);
  assert.ok(cacheAfter?.uid_other);

  // Confirm direct upsert helper also strips extra keys
  await mongoUpsertBotConfigDoc('uid_xyz', {
    scheduledStatuses: [{ id: 's1', chatJid: 'c', quotedMsgId: 'q', mediaType: 'text', status: 'awaiting_time', mediaBase64: 'x' }],
  });
  const doc = await mongoGetBotConfigDoc('uid_xyz');
  const first = (doc?.scheduledStatuses as Array<Record<string, unknown>>)[0];
  assert.equal('mediaBase64' in first, false);
});

test('missing group and user configs in MongoDB mode create defaults on Mongo with 0 Firestore reads', async () => {
  const { adapter, docs } = createMemoryMongoAdapter();
  setMongoAppStateAdapterForTests(adapter);
  resetSharedStateForTests();

  const missingGroup = '999888777@g.us';
  const groupState = await getSharedGroupState(missingGroup);
  const userCfg = await loadUserBotConfig('uid_new_user');
  await new Promise((r) => setTimeout(r, 20));

  assert.equal(groupState.groupJid, missingGroup);
  assert.equal(docs.has(`group_shared:${missingGroup}`), true);
  assert.ok(userCfg && typeof userCfg.updatedAt === 'string');
  assert.equal(docs.has('bot_config:uid_new_user'), true);

  const metrics = getFirestoreCostMetrics();
  assert.equal(metrics.firestoreReads, 0);
  assert.equal(metrics.firestoreWrites, 0);
});
