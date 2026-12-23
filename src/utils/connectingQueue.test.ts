import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyUserForConnectingQueue,
  type ConnectingCandidateInput,
} from './connectingQueue';
import {
  CONNECTING_QUEUE_DOC_ID,
  ConnectingQueueService,
  resolveConnectingQueueConcurrency,
} from '../../server/connectingQueueService';
import {
  setMongoAppStateAdapterForTests,
  type MongoAppStateDoc,
} from '../../server/mongoAppStateStore';

function setupMemoryMongo() {
  const mongoStore = new Map<string, MongoAppStateDoc>();
  setMongoAppStateAdapterForTests({
    findOne: async ({ _id }) => mongoStore.get(_id) ?? null,
    findManyByIds: async (ids) =>
      ids.map((id) => mongoStore.get(id)).filter((d): d is MongoAppStateDoc => Boolean(d)),
    upsert: async (doc) => {
      mongoStore.set(doc._id, doc);
    },
    deleteOne: async ({ _id }) => {
      mongoStore.delete(_id);
    },
    unsetAccessCacheUid: async () => undefined,
  });
  return mongoStore;
}

test('resolveConnectingQueueConcurrency defaults safely to 3 and clamps bounds', () => {
  assert.equal(resolveConnectingQueueConcurrency(undefined), 3);
  assert.equal(resolveConnectingQueueConcurrency(''), 3);
  assert.equal(resolveConnectingQueueConcurrency('0'), 3);
  assert.equal(resolveConnectingQueueConcurrency('5'), 5);
  assert.equal(resolveConnectingQueueConcurrency('99'), 25);
});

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

test('ConnectingQueueService respects concurrency=1, pauses after 5 attempts, retries on Pass 2, notifies logged-out once, and persists to MongoDB', async () => {
  const mongoStore = setupMemoryMongo();

  try {
    const future = new Date(Date.now() + 86_400_000).toISOString();
    let activeNow = 0;
    let maxConcurrent = 0;
    const callOrder: string[] = [];
    const attemptsByUid = new Map<string, number>();
    const notifiedLoggedOut: string[] = [];

    const svc = new ConnectingQueueService({
      concurrency: 1,
      staggerMs: 0,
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

    assert.equal(maxConcurrent, 1);
    assert.equal(snap.concurrency, 1);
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

    assert.deepEqual(callOrder, [
      'flaky', 'flaky', 'flaky', 'flaky', 'flaky',
      'fast',
      'revoked',
      'flaky',
    ]);
    assert.deepEqual(notifiedLoggedOut, ['revoked']);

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

test('ConnectingQueueService runs up to 3 concurrent slots, prioritizes website visitors, protects active handshakes, and skips retries on provider mismatch', async () => {
  setupMemoryMongo();

  try {
    const future = new Date(Date.now() + 86_400_000).toISOString();
    let activeNow = 0;
    let maxConcurrent = 0;
    let providerAttempts = 0;
    const startedOrder: string[] = [];
    const resolvers = new Map<string, () => void>();
    let releaseStarted!: () => void;
    const firstThreeStarted = new Promise<void>((r) => {
      releaseStarted = r;
    });

    const svc = new ConnectingQueueService({
      concurrency: 3,
      staggerMs: 0,
      maxAttemptsPerPass: 3,
      betweenUsersMs: 0,
      betweenRetriesMs: 0,
      passCooldownMs: () => 0,
      loadCandidates: async () => [
        { uid: 'u1', fullName: 'U1', subscriptionStatus: 'active', expiresAt: future, hasSavedSession: true, lastActiveAtMs: 500 },
        { uid: 'u2', fullName: 'U2', subscriptionStatus: 'active', expiresAt: future, hasSavedSession: true, lastActiveAtMs: 400 },
        { uid: 'u3', fullName: 'U3', subscriptionStatus: 'active', expiresAt: future, hasSavedSession: true, lastActiveAtMs: 300 },
        { uid: 'u4', fullName: 'U4', subscriptionStatus: 'active', expiresAt: future, hasSavedSession: true, lastActiveAtMs: 200 },
        { uid: 'vip', fullName: 'VIP Visitor', subscriptionStatus: 'active', expiresAt: future, hasSavedSession: true, lastActiveAtMs: 10 },
        { uid: 'mismatch', fullName: 'Old R2 User', subscriptionStatus: 'active', expiresAt: future, hasSavedSession: true, providerMismatch: 'Saved backup is on R2, not MONGODB.', lastActiveAtMs: 5 },
      ],
      reconnectOne: async (uid) => {
        activeNow += 1;
        maxConcurrent = Math.max(maxConcurrent, activeNow);
        startedOrder.push(uid);
        if (startedOrder.length === 3) {
          releaseStarted();
        }
        try {
          if (uid === 'mismatch') {
            providerAttempts += 1;
            return { status: 'retry', reason: 'PROVIDER_MISMATCH: Saved backup is on R2, not MONGODB.', skipRetriesInPass: true };
          }
          await new Promise<void>((resolve) => {
            resolvers.set(uid, resolve);
            if (startedOrder.length > 3) resolve();
          });
          return { status: 'connected' };
        } finally {
          activeNow -= 1;
        }
      },
    });

    const completion = svc.runToCompletion();
    await firstThreeStarted;

    // 3 slots actively running in parallel (never more than 3)
    assert.equal(maxConcurrent, 3);
    assert.deepEqual(startedOrder.slice(0, 3), ['u1', 'u2', 'u3']);

    // Trying to bump an already-connecting user must NEVER tear down their handshake
    assert.deepEqual(svc.prioritizeUser('u1'), { action: 'already_connecting' });

    // Waiting user status reports exact position, then tapping Reconnect jumps them straight to #1
    assert.equal(svc.getUserStatus('vip').position, 2);
    const bump = svc.prioritizeUser('vip');
    assert.equal(bump.action, 'prioritized');
    if (bump.action === 'prioritized') {
      assert.equal(bump.position, 1);
      assert.equal(bump.queueStatus.priority, true);
    }

    // Release the first three slots so the prioritized VIP runs ahead of u4
    for (const r of resolvers.values()) r();
    const snap = await completion;

    assert.equal(maxConcurrent, 3);
    assert.equal(startedOrder[3], 'vip');
    assert.equal(providerAttempts, 1);
    assert.equal(snap.phase, 'completed');
    assert.equal(snap.counts.connected, 5);
    assert.equal(snap.counts.paused, 1);
    const mismatchRow = snap.users.find((u) => u.uid === 'mismatch');
    assert.match(mismatchRow?.lastError ?? '', /R2/);
  } finally {
    setMongoAppStateAdapterForTests(null);
  }
});
