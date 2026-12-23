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
  assert.ok(rendered.includes('https://phantom.example/?tab=subscription'));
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

