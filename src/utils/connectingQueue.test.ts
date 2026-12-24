import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyUserForConnectingQueue,
  getAttemptTimeoutMsForPass,
  type ConnectingCandidateInput,
} from './connectingQueue';
import { classifyRecoveryCandidate } from './companyRecovery';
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

test('getAttemptTimeoutMsForPass uses 75s on Pass 1 and 120s on Passes 2+', () => {
  assert.equal(getAttemptTimeoutMsForPass(1), 75_000);
  assert.equal(getAttemptTimeoutMsForPass(2), 120_000);
  assert.equal(getAttemptTimeoutMsForPass(3), 120_000);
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

test('Company Recovery Hub excludes solved and actively-connecting users and includes needs_attention/logged_out', () => {
  const future = '2027-01-23T12:00:00.000Z';
  const base = {
    uid: 'cust-1',
    accountStatus: 'active',
    subscriptionStatus: 'active',
    expiresAt: future,
    hasSavedSession: true,
    socketLive: false,
    workerStatus: 'disconnected',
  };

  assert.equal(classifyRecoveryCandidate({ ...base, queueState: 'connected' }), null);
  assert.equal(classifyRecoveryCandidate({ ...base, queueState: 'active' }), null);

  const failed = classifyRecoveryCandidate({
    ...base,
    queueState: 'needs_attention',
    queueReason: 'Timed out after 120s',
  });
  assert.equal(failed?.groupId, 'reconnect_failed');
  assert.equal(failed?.reasonDetail, 'Timed out after 120s');

  const unlinked = classifyRecoveryCandidate({
    ...base,
    queueState: 'logged_out',
    queueReason: 'Unlinked from phone',
  });
  assert.equal(unlinked?.groupId, 'whatsapp_unlinked');
  assert.equal(unlinked?.reasonDetail, 'Unlinked from phone');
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
      maxPasses: 3,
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
      needsAttention: 0,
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

test('ConnectingQueueService runs 3 passes (75s/120s/120s), stops permanently as needs_attention, notifies once, and cancels on fresh pairing', async () => {
  setupMemoryMongo();

  try {
    const future = new Date(Date.now() + 86_400_000).toISOString();
    const timeoutsSeen: number[] = [];
    const notifiedAttention: string[] = [];

    const svc = new ConnectingQueueService({
      concurrency: 3,
      staggerMs: 0,
      maxPasses: 3,
      maxAttemptsPerPass: 1,
      betweenUsersMs: 0,
      betweenRetriesMs: 0,
      passCooldownMs: () => 0,
      loadCandidates: async () => [
        { uid: 'stuck', fullName: 'Stuck Bot', subscriptionStatus: 'active', expiresAt: future, hasSavedSession: true },
        { uid: 'pair-me', fullName: 'Repairing', subscriptionStatus: 'active', expiresAt: future, hasSavedSession: true },
      ],
      reconnectOne: async (uid, ctx) => {
        if (uid === 'stuck') {
          timeoutsSeen.push(ctx?.timeoutMs ?? 0);
          return { status: 'retry', reason: `Slow handshake pass ${ctx?.passNumber}` };
        }
        // User starts requesting a fresh pairing code mid-Pass-1
        svc.cancelUserForFreshPairing('pair-me');
        return { status: 'retry', reason: 'Cancelled' };
      },
      notifyNeedsAttention: async (uid) => {
        notifiedAttention.push(uid);
      },
    });

    const snap = await svc.runToCompletion();

    // Pass 1 = 75s, Pass 2 = 120s, Pass 3 = 120s -> STOPPED!
    assert.deepEqual(timeoutsSeen, [75_000, 120_000, 120_000]);
    assert.equal(snap.phase, 'completed');
    assert.equal(snap.passNumber, 3);
    assert.equal(snap.counts.needsAttention, 1);
    assert.equal(snap.counts.paused, 0);
    assert.deepEqual(notifiedAttention, ['stuck']);

    // pair-me was cleanly removed so queue never fights fresh pairing
    assert.equal(snap.users.some((u) => u.uid === 'pair-me'), false);

    // Company queue context exposes stuck under needsAttentionByUid
    const companyCtx = svc.getCompanyQueueContext();
    assert.equal(companyCtx.needsAttentionByUid.has('stuck'), true);
    assert.equal(companyCtx.activeUids.size, 0);

    // Once user reconnects manually, markUserConnected flips them to solved for Company too
    svc.markUserConnected('stuck');
    const solvedCtx = svc.getCompanyQueueContext();
    assert.equal(solvedCtx.connectedUids.has('stuck'), true);
    assert.equal(solvedCtx.needsAttentionByUid.has('stuck'), false);
  } finally {
    setMongoAppStateAdapterForTests(null);
  }
});

test('ConnectingQueueService runs up to 3 concurrent slots, prioritizes website visitors, protects active handshakes, and marks provider mismatch needs_attention immediately', async () => {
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
      maxPasses: 3,
      maxAttemptsPerPass: 2,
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

    assert.equal(maxConcurrent, 3);
    assert.deepEqual(startedOrder.slice(0, 3), ['u1', 'u2', 'u3']);

    assert.deepEqual(svc.prioritizeUser('u1'), { action: 'already_connecting' });

    assert.equal(svc.getUserStatus('vip').position, 2);
    const bump = svc.prioritizeUser('vip');
    assert.equal(bump.action, 'prioritized');
    if (bump.action === 'prioritized') {
      assert.equal(bump.position, 1);
      assert.equal(bump.queueStatus.priority, true);
    }

    for (const r of resolvers.values()) r();
    const snap = await completion;

    assert.equal(maxConcurrent, 3);
    assert.equal(startedOrder[3], 'vip');
    assert.equal(providerAttempts, 1);
    assert.equal(snap.phase, 'completed');
    assert.equal(snap.counts.connected, 5);
    assert.equal(snap.counts.needsAttention, 1);
    const mismatchRow = snap.users.find((u) => u.uid === 'mismatch');
    assert.match(mismatchRow?.lastError ?? '', /R2/);
  } finally {
    setMongoAppStateAdapterForTests(null);
  }
});

test('ConnectingQueueService runs at most 1 quiet delayed safety retry and cancels it immediately on fresh pairing', async () => {
  setupMemoryMongo();

  try {
    const future = new Date(Date.now() + 86_400_000).toISOString();
    const attempts = new Map<string, number>();

    const svc = new ConnectingQueueService({
      concurrency: 2,
      staggerMs: 0,
      maxPasses: 1,
      maxAttemptsPerPass: 1,
      betweenUsersMs: 0,
      betweenRetriesMs: 0,
      passCooldownMs: () => 0,
      delayedRetryDelayMs: 25,
      loadCandidates: async () => [
        { uid: 'retry-once', fullName: 'Timeout User', subscriptionStatus: 'active', expiresAt: future, hasSavedSession: true },
        { uid: 'repair-during-wait', fullName: 'Repair User', subscriptionStatus: 'active', expiresAt: future, hasSavedSession: true },
      ],
      reconnectOne: async (uid) => {
        attempts.set(uid, (attempts.get(uid) ?? 0) + 1);
        return { status: 'retry', reason: 'TIMEOUT: Restoring saved session timed out after 180s.' };
      },
    });

    const snapAfterMain = await svc.runToCompletion();
    assert.equal(snapAfterMain.counts.needsAttention, 2);
    assert.ok(svc.getUserStatus('retry-once').delayedRetryAt);
    assert.ok(svc.getUserStatus('repair-during-wait').delayedRetryAt);

    // User comes back and starts fresh pairing before the delayed retry fires
    svc.cancelUserForFreshPairing('repair-during-wait');

    // Wait long enough for delayed retry timer to fire (and verify it does NOT loop again)
    await new Promise((r) => setTimeout(r, 90));

    assert.equal(attempts.get('retry-once'), 2, 'Should run 1 main pass + 1 quiet delayed retry only');
    assert.equal(attempts.get('repair-during-wait'), 1, 'Fresh pairing must cancel delayed retry');
    const finalSnap = await svc.getSnapshot();
    const retryRow = finalSnap.users.find((u) => u.uid === 'retry-once');
    assert.equal(retryRow?.status, 'needs_attention');
    assert.equal(retryRow?.delayedRetryUsed, true);
    assert.equal(retryRow?.delayedRetryAt, null);
  } finally {
    setMongoAppStateAdapterForTests(null);
  }
});

test('classifyUserForConnectingQueue treats expired/no-license users as waiting during Global Free Access', () => {
  const now = Date.parse('2026-12-24T12:00:00.000Z');
  const expiredWithBackup = {
    uid: 'exp-1',
    accountStatus: 'active',
    subscriptionStatus: 'expired',
    expiresAt: '2026-12-20T00:00:00.000Z',
    hasSavedSession: true,
    sessionRevoked: false,
    isAlreadyConnected: false,
  };
  assert.equal(classifyUserForConnectingQueue(expiredWithBackup, now), 'eliminated_no_license');
  assert.equal(
    classifyUserForConnectingQueue({ ...expiredWithBackup, freeAccessActive: true }, now),
    'waiting'
  );
  assert.equal(
    classifyUserForConnectingQueue(
      { ...expiredWithBackup, subscriptionStatus: 'none', expiresAt: null, freeAccessActive: true },
      now
    ),
    'waiting'
  );
  assert.equal(
    classifyUserForConnectingQueue(
      { ...expiredWithBackup, accountStatus: 'suspended', freeAccessActive: true },
      now
    ),
    'eliminated_suspended'
  );
  assert.equal(
    classifyUserForConnectingQueue(
      { ...expiredWithBackup, isAlreadyConnected: true, freeAccessActive: true },
      now
    ),
    'connected'
  );
});

