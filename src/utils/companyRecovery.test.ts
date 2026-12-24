import assert from 'node:assert/strict';
import test from 'node:test';
import {
  classifyRecoveryCandidate,
  formatRelativeDuration,
  renderRecoveryMessage,
} from './companyRecovery.ts';
import {
  clearCompanyPendingQueue,
  dispatchCompanyRecoveryMessages,
  getCompanyHubSnapshot,
  runCompanyAutoSendTick,
  updateCompanyGroupRule,
} from '../../server/companyRecoveryService.ts';

test('license_expired strictly overrides whatsapp_unlinked, reconnect_failed, and phone_offline', () => {
  const nowMs = Date.parse('2026-12-23T12:00:00.000Z');
  const res = classifyRecoveryCandidate({
    uid: 'cust-exp-override',
    role: 'user',
    accountStatus: 'active',
    emailVerified: true,
    subscriptionStatus: 'active',
    expiresAt: '2026-12-23T10:00:00.000Z', // 2h ago
    sessionRevoked: true,
    removedFromPhone: true,
    failureCategory: 'auth_revoked',
    retryAttempts: 8,
    hasSavedSession: true,
    nowMs,
  });
  assert.ok(res);
  assert.equal(res.groupId, 'license_expired');
});

test('suspended and admin accounts are never placed in any recovery group', () => {
  assert.equal(
    classifyRecoveryCandidate({
      uid: 'cust-suspended',
      role: 'user',
      accountStatus: 'suspended',
      subscriptionStatus: 'expired',
    }),
    null
  );
  assert.equal(
    classifyRecoveryCandidate({
      uid: 'admin-1',
      role: 'admin',
      accountStatus: 'active',
      subscriptionStatus: 'expired',
    }),
    null
  );
});

test('whatsapp_unlinked is separated from reconnect_failed and active_not_connected', () => {
  const unlinked = classifyRecoveryCandidate({
    uid: 'u1',
    subscriptionStatus: 'active',
    isLifetime: true,
    emailVerified: true,
    sessionRevoked: true,
  });
  assert.equal(unlinked?.groupId, 'whatsapp_unlinked');

  const failed = classifyRecoveryCandidate({
    uid: 'u2',
    subscriptionStatus: 'active',
    isLifetime: true,
    emailVerified: true,
    failureCategory: 'backup_unavailable',
    hasSavedSession: true,
  });
  assert.equal(failed?.groupId, 'reconnect_failed');

  const neverPaired = classifyRecoveryCandidate({
    uid: 'u3',
    subscriptionStatus: 'active',
    isLifetime: true,
    emailVerified: true,
    hasSavedSession: false,
  });
  assert.equal(neverPaired?.groupId, 'active_not_connected');
});

test('formatRelativeDuration and renderRecoveryMessage include timeAgo and deep link', () => {
  const nowMs = Date.parse('2026-12-23T12:00:00.000Z');
  assert.equal(formatRelativeDuration('2026-12-23T09:00:00.000Z', nowMs), '3 hours ago');
  const rendered = renderRecoveryMessage({
    template: 'Hi {name}, your license ended {timeAgo}.',
    linkKey: 'subscription',
    siteUrl: 'https://phantom.example',
    name: 'Sam',
    incidentStartedAt: '2026-12-23T09:00:00.000Z',
    nowMs,
  });
  assert.ok(rendered.includes('Hi Sam, your license ended 3 hours ago.'));
  assert.ok(rendered.includes('https://phantom.example/s'));
});

test('offline queue cancels stale reconnect message when user license expires', async () => {
  await clearCompanyPendingQueue();
  const uid = `cust-queue-shift-${Date.now()}`;
  const baseCustomer = {
    uid,
    fullName: 'Ada',
    email: 'ada@example.com',
    phoneNumberNormalized: '2348012345678',
    role: 'user',
    accountStatus: 'active',
    emailVerified: true,
    planName: '7 Days',
    isLifetime: false,
    createdAt: '2026-12-01T00:00:00.000Z',
    hasSavedSession: true,
    sessionRevoked: true,
    trialExpiresAt: null,
  };

  // Step 1: Queue an "unlinked" reminder while Admin WhatsApp is offline
  const qRes = await dispatchCompanyRecoveryMessages({
    uids: [uid],
    customers: [
      {
        ...baseCustomer,
        subscriptionStatus: 'active',
        expiresAt: '2026-12-30T00:00:00.000Z',
      },
    ],
    workers: [],
    sendTextMessage: null,
    queueIfOffline: true,
  });
  assert.equal(qRes.queued, 1);

  // Step 2: Before admin reconnects, Ada's license expires!
  const snapAfterExpiry = await getCompanyHubSnapshot({
    customers: [
      {
        ...baseCustomer,
        subscriptionStatus: 'expired',
        expiresAt: '2026-12-23T00:00:00.000Z',
      },
    ],
    workers: [],
    adminBotConnected: true,
  });
  assert.equal(
    snapAfterExpiry.pendingQueue.some((q) => q.uid === uid && q.groupId === 'whatsapp_unlinked'),
    false,
    'Stale unlinked message must be cancelled once license expires'
  );
  const expGroup = snapAfterExpiry.groups.find((g) => g.meta.id === 'license_expired');
  assert.ok(expGroup?.newItems.some((i) => i.uid === uid));
  await clearCompanyPendingQueue();
});

test('missing timestamps keep incidentKey stable across minutes', () => {
  const r1 = classifyRecoveryCandidate({
    uid: 'u-no-ts',
    subscriptionStatus: 'expired',
    emailVerified: true,
    nowMs: Date.parse('2026-12-23T12:00:00.000Z'),
  });
  const r2 = classifyRecoveryCandidate({
    uid: 'u-no-ts',
    subscriptionStatus: 'expired',
    emailVerified: true,
    nowMs: Date.parse('2026-12-23T12:15:00.000Z'),
  });
  assert.equal(r1?.incidentKey, r2?.incidentKey);
  assert.equal(r1?.incidentKey, 'license_expired:unknown');
});

test('expectedGroupId prevents sending or moving a user classified in another group', async () => {
  const uid = `cust-group-iso-${Date.now()}`;
  let sentCount = 0;
  const res = await dispatchCompanyRecoveryMessages({
    uids: [uid],
    expectedGroupId: 'email_unverified', // Admin thought user was Unverified
    customers: [
      {
        uid,
        fullName: 'Tolu',
        email: 'tolu@example.com',
        phoneNumberNormalized: '2348011112222',
        role: 'user',
        accountStatus: 'active',
        emailVerified: true,
        subscriptionStatus: 'trial_expired', // Actually Trial Ended!
        planName: null,
        isLifetime: false,
        expiresAt: null,
        trialExpiresAt: '2026-12-23T00:00:00.000Z',
        hasSavedSession: false,
        sessionRevoked: false,
        createdAt: '2026-12-22T00:00:00.000Z',
      },
    ],
    workers: [],
    sendTextMessage: async () => {
      sentCount += 1;
    },
  });
  assert.equal(sentCount, 0);
  assert.equal(res.sent, 0);
  assert.equal(res.skipped, 1);
});

test('all 5 active unlinked users are fetched regardless of workerStatus', async () => {
  const nowMs = Date.parse('2026-12-23T12:00:00.000Z');
  const statuses: Array<string | null> = [null, 'disconnected', 'pairing', 'qr', 'connecting'];
  const prefix = `five-unlinked-${Date.now()}`;
  const customers = statuses.map((_, idx) => ({
    uid: `${prefix}-${idx}`,
    fullName: `User ${idx + 1}`,
    email: `user${idx + 1}@example.com`,
    phoneNumberNormalized: `234801000000${idx}`,
    role: 'user',
    accountStatus: 'active',
    emailVerified: true,
    subscriptionStatus: 'active',
    planName: '7 Days',
    isLifetime: false,
    expiresAt: '2026-12-30T00:00:00.000Z',
    trialExpiresAt: null,
    hasSavedSession: false,
    sessionRevoked: false,
    createdAt: '2026-12-20T00:00:00.000Z',
  }));
  const workers = statuses.map((st, idx) => ({
    uid: `${prefix}-${idx}`,
    status: st ?? 'disconnected',
    socketLive: false,
    hasSavedSession: false,
  })).filter((_, idx) => statuses[idx] !== null);

  const snap = await getCompanyHubSnapshot({
    customers,
    workers,
    adminBotConnected: true,
    nowMs,
  });
  const group = snap.groups.find((g) => g.meta.id === 'active_not_connected');
  assert.ok(group);
  for (const c of customers) {
    assert.ok(
      group.newItems.some((item) => item.uid === c.uid) ||
        group.pastItems.some((item) => item.uid === c.uid),
      `Expected ${c.uid} to appear in active_not_connected`
    );
  }
});

test('auto-send strictly enforces 24h cooldown across changing timestamps and sends to all 5 users once each', async () => {
  await updateCompanyGroupRule('active_not_connected', {
    autoSend: true,
    cooldownHours: 24,
    maxReminders: 2,
  });
  await updateCompanyGroupRule('reconnect_failed', {
    autoSend: true,
    cooldownHours: 24,
    maxReminders: 2,
  });

  const stamp = Date.now();
  const prefix = `antispam-${stamp}`;
  const phonePrefix = `234802${String(stamp).slice(-6)}`;
  const customers = [0, 1, 2, 3, 4].map((idx) => ({
    uid: `${prefix}-${idx}`,
    fullName: `Buyer ${idx + 1}`,
    email: `buyer${idx + 1}@example.com`,
    phoneNumberNormalized: `${phonePrefix}${idx}`,
    role: 'user',
    accountStatus: 'active',
    emailVerified: true,
    subscriptionStatus: 'active',
    planName: '30 Days',
    isLifetime: false,
    expiresAt: '2027-01-15T00:00:00.000Z',
    trialExpiresAt: null,
    hasSavedSession: false,
    sessionRevoked: false,
    createdAt: '2026-12-20T00:00:00.000Z',
  }));

  const sentTo: string[] = [];
  const firstTick = await runCompanyAutoSendTick({
    customers,
    workers: [],
    delayMs: 0,
    ignoreFreeAccessPause: true,
    sendTextMessage: async (phone) => {
      sentTo.push(phone);
    },
  });
  assert.equal(firstTick.sent, 5);
  assert.equal(new Set(sentTo).size, 5, 'Every one of the 5 users must receive 1 message');

  // Second tick immediately afterwards (even with mutated createdAt crossing midnight) MUST send 0!
  const mutatedCustomers = customers.map((c) => ({
    ...c,
    createdAt: '2026-12-23T01:00:00.000Z',
  }));
  const secondTick = await runCompanyAutoSendTick({
    customers: mutatedCustomers,
    workers: [],
    delayMs: 0,
    ignoreFreeAccessPause: true,
    sendTextMessage: async (phone) => {
      sentTo.push(phone);
    },
  });
  assert.equal(secondTick.sent, 0, 'Must NOT spam any of the 5 users again within 24h');

  // Restore safe default autoSend = false
  await updateCompanyGroupRule('active_not_connected', { autoSend: false });
  await updateCompanyGroupRule('reconnect_failed', { autoSend: false });
});

test('classifyRecoveryCandidate treats expired users as active_not_connected during Global Free Access', () => {
  const res = classifyRecoveryCandidate({
    uid: 'free-unpaired-1',
    role: 'user',
    accountStatus: 'active',
    emailVerified: true,
    subscriptionStatus: 'expired',
    expiresAt: '2026-12-20T00:00:00.000Z',
    hasSavedSession: false,
    freeAccessActive: true,
    freeAccessTitle: 'Christmas Eve Free Access',
    nowMs: Date.parse('2026-12-24T12:00:00.000Z'),
  });
  assert.equal(res?.groupId, 'active_not_connected');
  assert.match(res?.reasonDetail || '', /Christmas Eve Free Access/);
});

test('custom 6-hour per-group cooldown works and survives group shifts without 5-minute spam bursts', async () => {
  await updateCompanyGroupRule('license_expired', {
    autoSend: true,
    cooldownHours: 6,
    maxReminders: 3,
  });
  await updateCompanyGroupRule('active_not_connected', {
    autoSend: true,
    cooldownHours: 6,
    maxReminders: 3,
  });

  const t0 = Date.parse('2026-12-24T10:00:00.000Z');
  const uid = `six-hour-${Date.now()}`;
  const phone = `234809${String(Date.now()).slice(-7)}`;
  const expiredCustomer = {
    uid,
    fullName: 'Chidi',
    email: 'chidi@example.com',
    phoneNumberNormalized: phone,
    role: 'user',
    accountStatus: 'active',
    emailVerified: true,
    subscriptionStatus: 'expired',
    planName: '7 Days',
    isLifetime: false,
    expiresAt: '2026-12-23T00:00:00.000Z',
    trialExpiresAt: null,
    hasSavedSession: false,
    sessionRevoked: false,
    createdAt: '2026-12-01T00:00:00.000Z',
  };

  let sends = 0;
  const sender = async () => {
    sends += 1;
  };

  // First send in license_expired at t0
  const r1 = await runCompanyAutoSendTick({
    customers: [expiredCustomer],
    workers: [],
    delayMs: 0,
    nowMs: t0,
    ignoreFreeAccessPause: true,
    sendTextMessage: sender,
  });
  assert.equal(r1.sent, 1);

  // Flips to active_not_connected 10 minutes later: blocked by 30m cross-group flap guard (no instant spam!)
  const activeCustomer = {
    ...expiredCustomer,
    subscriptionStatus: 'active',
    expiresAt: '2027-01-10T00:00:00.000Z',
  };
  const rFlap = await runCompanyAutoSendTick({
    customers: [activeCustomer],
    workers: [],
    delayMs: 0,
    nowMs: t0 + 10 * 60_000,
    ignoreFreeAccessPause: true,
    sendTextMessage: sender,
  });
  assert.equal(rFlap.sent, 0);

  // Flips back to license_expired at +2h: still blocked by license_expired's 6h cooldown!
  const rBack2h = await runCompanyAutoSendTick({
    customers: [expiredCustomer],
    workers: [],
    delayMs: 0,
    nowMs: t0 + 2 * 3_600_000,
    ignoreFreeAccessPause: true,
    sendTextMessage: sender,
  });
  assert.equal(rBack2h.sent, 0);

  // At +6h 1m: custom 6h reminder fires cleanly (proving there is NO rigid 24h global lock!)
  const r6h = await runCompanyAutoSendTick({
    customers: [expiredCustomer],
    workers: [],
    delayMs: 0,
    nowMs: t0 + 6 * 3_600_000 + 60_000,
    ignoreFreeAccessPause: true,
    sendTextMessage: sender,
  });
  assert.equal(r6h.sent, 1);
  assert.equal(sends, 2);

  await updateCompanyGroupRule('license_expired', { autoSend: false, cooldownHours: 24 });
  await updateCompanyGroupRule('active_not_connected', { autoSend: false, cooldownHours: 24 });
});

test('runCompanyAutoSendTick pauses automatically while Global Free Access is active', async () => {
  const { activateFreeAccess, deactivateFreeAccess } = await import('../../server/freeAccessService.ts');
  await updateCompanyGroupRule('active_not_connected', { autoSend: true, cooldownHours: 6 });

  const nowMs = Date.parse('2026-12-24T12:00:00.000Z');
  await activateFreeAccess({
    title: 'Pause Test Event',
    announcementMessage: 'Testing free access auto-send pause.',
    nowMs,
  });

  let sends = 0;
  const pausedRes = await runCompanyAutoSendTick({
    customers: [
      {
        uid: `fa-pause-${Date.now()}`,
        fullName: 'Kemi',
        email: 'kemi@example.com',
        phoneNumberNormalized: '2348055554444',
        role: 'user',
        accountStatus: 'active',
        emailVerified: true,
        subscriptionStatus: 'expired',
        planName: null,
        isLifetime: false,
        expiresAt: '2026-12-20T00:00:00.000Z',
        trialExpiresAt: null,
        hasSavedSession: false,
        sessionRevoked: false,
        createdAt: '2026-12-01T00:00:00.000Z',
      },
    ],
    workers: [],
    delayMs: 0,
    nowMs: nowMs + 60_000,
    sendTextMessage: async () => {
      sends += 1;
    },
  });
  assert.equal(pausedRes.pausedByFreeAccess, true);
  assert.equal(pausedRes.sent, 0);
  assert.equal(sends, 0);

  // Clean up test state
  await deactivateFreeAccess(nowMs + 120_000);
  await updateCompanyGroupRule('active_not_connected', { autoSend: false, cooldownHours: 24 });
});



