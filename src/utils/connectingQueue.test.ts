import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyUserForConnectingQueue,
  type ConnectingCandidateInput,
} from './connectingQueue';
import {
  CONNECTING_QUEUE_DOC_ID,
  ConnectingQueueService,
} from '../../server/connectingQueueService';
import {
  setMongoAppStateAdapterForTests,
  type MongoAppStateDoc,
} from '../../server/mongoAppStateStore';

test('classifyUserForConnectingQueue eliminates suspended, unlicensed, and never-linked users first', () => {
  const now = Date.parse('2026-12-23T12:00:00.000Z');
  const future = '2027-01-23T12:00:00.000Z';
  const past = '2026-12-01T12:00:00.000Z';

  const make = (over: Partial<ConnectingCandidateInput>): ConnectingCandidateInput => ({
    uid: 'u1',
    accountStatus: 'active',
    subscriptionStatus: 'active',
    expiresAt: future,
    hasSavedSession: true,
    sessionRevoked: false,
    isAlreadyConnected: false,
    ...over,
  });

  assert.equal(classifyUserForConnectingQueue(make({ accountStatus: 'suspended' }), now), 'eliminated_suspended');
  assert.equal(classifyUserForConnectingQueue(make({ subscriptionStatus: 'expired', expiresAt: past }), now), 'eliminated_no_license');
  assert.equal(classifyUserForConnectingQueue(make({ subscriptionStatus: 'none', expiresAt: null }), now), 'eliminated_no_license');
  assert.equal(classifyUserForConnectingQueue(make({ hasSavedSession: false }), now), 'eliminated_never_linked');
  assert.equal(classifyUserForConnectingQueue(make({ sessionRevoked: true }), now), 'logged_out');
  assert.equal(classifyUserForConnectingQueue(make({ isAlreadyConnected: true }), now), 'connected');
  assert.equal(classifyUserForConnectingQueue(make({}), now), 'waiting');
});

test('ConnectingQueueService runs strictly 1-by-1, pauses after 5 attempts, retries on Pass 2, notifies logged-out once, and persists to MongoDB', async () => {
  const mongoStore = new Map<string, MongoAppStateDoc>();
  setMongoAppStateAdapterForTests({
    findOne: async ({ _id }) => mongoStore.get(_id) ?? null,
    findManyByIds: async (ids) => ids.map((id) => mongoStore.get(id)).filter((d): d is MongoAppStateDoc => Boolean(d)),
    upsert: async (doc) => {
      mongoStore.set(doc._id, doc);
    },
    deleteOne: async ({ _id }) => {
      mongoStore.delete(_id);
    },
    unsetAccessCacheUid: async () => undefined,
  });

  try {
    const future = new Date(Date.now() + 86_400_000).toISOString();
    let activeNow = 0;
    let maxConcurrent = 0;
    const callOrder: string[] = [];
    const attemptsByUid = new Map<string, number>();
    const notifiedLoggedOut: string[] = [];

    const svc = new ConnectingQueueService({
      maxAttemptsPerPass: 5,
      betweenUsersMs: 0,
      betweenRetriesMs: 0,
      passCooldownMs: () => 0,
      loadCandidates: async () => [
        { uid: 'no-lic', fullName: 'Expired', subscriptionStatus: 'expired', hasSavedSession: true },
        { uid: 'susp', fullName: 'Suspended', accountStatus: 'suspended', subscriptionStatus: 'active', expiresAt: future, hasSavedSession: true },
        { uid: 'never', fullName: 'Never Linked', subscriptionStatus: 'active', expiresAt: future, hasSavedSession: false },
        { uid: 'flaky', fullName: 'Flaky User', subscriptionStatus: 'active', expiresAt: future, hasSavedSession: true },
        { uid: 'fast', fullName: 'Fast User', subscriptionStatus: 'active', expiresAt: future, hasSavedSession: true },
        { uid: 'revoked', fullName: 'Logged Out User', subscriptionStatus: 'active', expiresAt: future, hasSavedSession: true },
      ],
      reconnectOne: async (uid) => {
        activeNow += 1;
        maxConcurrent = Math.max(maxConcurrent, activeNow);
        callOrder.push(uid);
        await Promise.resolve();
        const attempt = (attemptsByUid.get(uid) ?? 0) + 1;
        attemptsByUid.set(uid, attempt);
        try {
          if (uid === 'flaky') {
            // Fails all 5 attempts in Pass 1 -> paused -> moves on to fast & revoked -> succeeds on Pass 2!
            return attempt <= 5 ? { status: 'retry', reason: 'Phone offline' } : { status: 'connected' };
          }
          if (uid === 'fast') return { status: 'connected' };
          if (uid === 'revoked') return { status: 'logged_out', reason: 'Unlinked from WhatsApp' };
          return { status: 'connected' };
        } finally {
          activeNow -= 1;
        }
      },
      notifyLoggedOut: async (uid) => {
        notifiedLoggedOut.push(uid);
      },
    });

    const snap = await svc.runToCompletion();

    // Strictly sequential — never bulk!
    assert.equal(maxConcurrent, 1);
    assert.equal(snap.phase, 'completed');
    assert.equal(snap.passNumber, 2);
    assert.equal(snap.totalUsers, 6);
    assert.equal(snap.processedCount, 6);
    assert.deepEqual(snap.counts, {
      connected: 2,
      waiting: 0,
      connecting: 0,
      paused: 0,
      loggedOut: 1,
      eliminatedNoLicense: 1,
      eliminatedSuspended: 1,
      eliminatedNeverLinked: 1,
    });

    // Flaky ran 5 times, paused, fast & revoked ran next, then flaky succeeded on Pass 2
    assert.deepEqual(callOrder, [
      'flaky', 'flaky', 'flaky', 'flaky', 'flaky',
      'fast',
      'revoked',
      'flaky',
    ]);
    assert.deepEqual(notifiedLoggedOut, ['revoked']);

    // Persisted cleanly in MongoDB and visible to a fresh instance
    assert.equal(mongoStore.has(CONNECTING_QUEUE_DOC_ID), true);
    const reader = new ConnectingQueueService({
      loadCandidates: async () => [],
      reconnectOne: async () => ({ status: 'connected' }),
    });
    const hydrated = await reader.getSnapshot();
    assert.equal(hydrated.phase, 'completed');
    assert.equal(hydrated.counts.connected, 2);
  } finally {
    setMongoAppStateAdapterForTests(null);
  }
});
