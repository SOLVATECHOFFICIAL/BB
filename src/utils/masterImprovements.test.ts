import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  ReconnectionQueue,
  WA_DISCONNECT_CODES,
  classifyDisconnectReason,
  computeReconnectBackoffMs,
  formatFailureCategoryLabel,
  shouldTakeOverLease,
} from './connectionRecovery';
import {
  isBotMentionedInJids,
  matchAutoReplyRule,
  normalizeParticipantId,
  resolveGroupReplyMode,
  sanitizeAutoReplyRule,
  stripLeadingTrailingMentionsForMatch,
} from './autoReply';
import { type WhatsAppStateSnapshot, getConnectionSummary } from '../types/whatsapp';
import {
  claimRandomGroupAction,
  getFirestoreCostMetrics,
  getSharedGroupState,
  incrementSharedGroupWarning,
  invalidateSharedGroupCache,
  resetSharedStateForTests,
  saveSharedGroupPatch,
  saveSharedGroupPatchDetailed,
  subscribeSharedGroupUpdates,
} from '../../server/groupSharedStateService';
import {
  UnconfiguredProductionStorageProvider,
  createConfiguredStorageProvider,
  getStorageConfigStatus,
  getStorageMetrics,
} from '../../server/r2StorageProvider';
import { parseServiceAccountEnv } from '../../server/firebaseAdmin';
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  isNotificationTypeAllowedByPrefs,
  sanitizeNotificationPreferences,
} from '../../server/notificationService';

// ---------------------------------------------------------------------------
// 1. WhatsApp Connection Recovery & Failure Classification
// ---------------------------------------------------------------------------

test('classifyDisconnectReason classifies WhatsApp disconnect codes accurately', () => {
  const loggedOut = classifyDisconnectReason(WA_DISCONNECT_CODES.loggedOut);
  assert.equal(loggedOut.category, 'auth_revoked');
  assert.equal(loggedOut.shouldReconnect, false);
  assert.equal(loggedOut.canRestoreBackup, false);

  const badSession = classifyDisconnectReason(WA_DISCONNECT_CODES.badSession);
  assert.equal(badSession.category, 'auth_revoked');
  assert.equal(badSession.shouldReconnect, false);
  assert.equal(badSession.canRestoreBackup, true);

  const mdMismatch = classifyDisconnectReason(WA_DISCONNECT_CODES.multideviceMismatch);
  assert.equal(mdMismatch.category, 'auth_revoked');
  assert.equal(mdMismatch.canRestoreBackup, true);

  const forbidden = classifyDisconnectReason(WA_DISCONNECT_CODES.forbidden);
  assert.equal(forbidden.category, 'forbidden');
  assert.equal(forbidden.shouldReconnect, false);

  const replaced = classifyDisconnectReason(WA_DISCONNECT_CODES.connectionReplaced);
  assert.equal(replaced.category, 'connection_replaced');
  assert.equal(replaced.shouldReconnect, true);

  const restart = classifyDisconnectReason(WA_DISCONNECT_CODES.restartRequired);
  assert.equal(restart.category, 'worker_restart');
  assert.equal(restart.shouldReconnect, true);

  const unavailable = classifyDisconnectReason(WA_DISCONNECT_CODES.unavailableService);
  assert.equal(unavailable.category, 'wa_unavailable');
  assert.equal(unavailable.shouldReconnect, true);

  const lost = classifyDisconnectReason(WA_DISCONNECT_CODES.connectionLost);
  assert.equal(lost.category, 'network_interruption');
  assert.equal(lost.shouldReconnect, true);

  const timedOut = classifyDisconnectReason(WA_DISCONNECT_CODES.timedOut);
  assert.equal(timedOut.category, 'network_interruption');
  assert.equal(timedOut.shouldReconnect, true);

  const manual = classifyDisconnectReason(408, { manualDisconnect: true });
  assert.equal(manual.category, 'none');
  assert.equal(manual.shouldReconnect, false);

  const expired = classifyDisconnectReason(408, { licenseExpired: true });
  assert.equal(expired.category, 'licence_expired');
  assert.equal(expired.shouldReconnect, false);

  const backupFail = classifyDisconnectReason(408, { backupFailed: true });
  assert.equal(backupFail.category, 'backup_unavailable');
  assert.equal(backupFail.shouldReconnect, true);

  assert.ok(formatFailureCategoryLabel('auth_revoked').length > 0);
  assert.ok(formatFailureCategoryLabel('backup_unavailable').length > 0);
});

test('computeReconnectBackoffMs grows exponentially with bounded jitter and cap', () => {
  const deterministicLow = computeReconnectBackoffMs(0, {
    baseMs: 1000,
    maxMs: 20_000,
    jitterRatio: 0.25,
    random: () => 0,
  });
  const deterministicHigh = computeReconnectBackoffMs(0, {
    baseMs: 1000,
    maxMs: 20_000,
    jitterRatio: 0.25,
    random: () => 1,
  });
  assert.equal(deterministicLow, 1000); // clamped >= baseMs
  assert.equal(deterministicHigh, 1250);

  const attempt3 = computeReconnectBackoffMs(3, {
    baseMs: 1000,
    maxMs: 20_000,
    jitterRatio: 0,
    random: () => 0.5,
  });
  assert.equal(attempt3, 8000);

  const capped = computeReconnectBackoffMs(12, {
    baseMs: 1000,
    maxMs: 20_000,
    jitterRatio: 0.25,
    random: () => 1,
  });
  assert.equal(capped, 20_000);
});

test('shouldTakeOverLease respects live owner leases and permits stale takeover', () => {
  const now = 1_000_000;
  // Active other worker blocks takeover
  const blocked = shouldTakeOverLease({
    existingOwnerId: 'worker-a',
    existingExpiresAtMs: now + 30_000,
    currentOwnerId: 'worker-b',
    nowMs: now,
  });
  assert.deepEqual(blocked, { allowed: false, staleTakeover: false });

  // Expired lease allows stale takeover
  const stale = shouldTakeOverLease({
    existingOwnerId: 'worker-a',
    existingExpiresAtMs: now - 1000,
    currentOwnerId: 'worker-b',
    nowMs: now,
  });
  assert.deepEqual(stale, { allowed: true, staleTakeover: true });

  // Same owner always allowed
  const same = shouldTakeOverLease({
    existingOwnerId: 'worker-a',
    existingExpiresAtMs: now + 30_000,
    currentOwnerId: 'worker-a',
    nowMs: now,
  });
  assert.deepEqual(same, { allowed: true, staleTakeover: false });

  // Force takeover overrides active other worker
  const forced = shouldTakeOverLease({
    existingOwnerId: 'worker-a',
    existingExpiresAtMs: now + 30_000,
    currentOwnerId: 'worker-b',
    nowMs: now,
    forceTakeover: true,
  });
  assert.deepEqual(forced, { allowed: true, staleTakeover: true });
});

test('ReconnectionQueue prevents duplicate concurrent reconnects and tracks failures', () => {
  const queue = new ReconnectionQueue({
    baseBackoffMs: 2000,
    maxBackoffMs: 30_000,
    maxAttemptsBeforePause: 3,
    random: () => 0.5,
  });

  assert.equal(queue.isDue('uid-1', 1000), true);
  assert.equal(queue.markInFlight('uid-1'), true);
  // Duplicate concurrent attempt blocked while in-flight
  assert.equal(queue.markInFlight('uid-1'), false);
  assert.equal(queue.isDue('uid-1', 1000), false);

  const fail1 = queue.markFailure('uid-1', 'network timeout', 'network_interruption', 1000);
  assert.equal(fail1.attempts, 1);
  assert.equal(fail1.nextAttemptAtMs, 3000);
  assert.equal(queue.isDue('uid-1', 2500), false);
  assert.equal(queue.isDue('uid-1', 3000), true);
  assert.equal(queue.getStats().totalFailedRecoveries, 1);

  queue.markSuccess('uid-1');
  assert.equal(queue.getItem('uid-1'), null);
  assert.equal(queue.getStats().queuedCount, 0);
});

test('getConnectionSummary returns specific human-readable reasons', () => {
  const base = {
    status: 'disconnected',
    socketLive: false,
    hasSavedSession: false,
    removedFromPhone: false,
  } as WhatsAppStateSnapshot;

  const revoked = getConnectionSummary(
    { ...base, status: 'disconnected', removedFromPhone: true, failureCategory: 'auth_revoked' },
    true
  );
  assert.equal(revoked.tone, 'error');
  assert.match(revoked.label, /unlinked|re-pair/i);

  const recovering = getConnectionSummary(
    {
      ...base,
      status: 'connecting',
      recoveryInProgress: true,
      retryAttempts: 2,
      failureCategory: 'network_interruption',
    },
    true
  );
  assert.equal(recovering.tone, 'pending');
  assert.match(recovering.label, /recovering|connecting/i);

  const expired = getConnectionSummary(
    { ...base, status: 'disconnected', failureCategory: 'licence_expired' },
    true
  );
  assert.equal(expired.tone, 'error');
  assert.match(expired.label, /licence/i);

  const backupMissing = getConnectionSummary(
    { ...base, status: 'disconnected', failureCategory: 'backup_unavailable' },
    true
  );
  assert.equal(backupMissing.tone, 'error');
  assert.match(backupMissing.label, /backup/i);

  const serverDown = getConnectionSummary(base, false);
  assert.equal(serverDown.label, 'Server Offline');
});

// ---------------------------------------------------------------------------
// 2. Auto-Reply Strict Participant Mention & Group Modes
// ---------------------------------------------------------------------------

test('normalizeParticipantId and isBotMentionedInJids enforce real participant IDs', () => {
  assert.equal(normalizeParticipantId('2348012345678:12@s.whatsapp.net'), '2348012345678@s.whatsapp.net');
  assert.equal(normalizeParticipantId('9911223344:1@lid'), '9911223344@lid');

  const botIds = ['2348012345678:4@s.whatsapp.net', '9911223344@lid'];

  // Real JID match (including device suffix difference)
  assert.equal(
    isBotMentionedInJids(['2348012345678@s.whatsapp.net'], botIds),
    true
  );
  // Real LID match
  assert.equal(isBotMentionedInJids(['9911223344:9@lid'], botIds), true);
  // Mention of a DIFFERENT participant must return false
  assert.equal(
    isBotMentionedInJids(['2349099999999@s.whatsapp.net'], botIds),
    false
  );
  // Empty mention metadata must return false
  assert.equal(isBotMentionedInJids([], botIds), false);
});

test('auto-reply fixtures: mentioned_only ignores text-only @, other users, and @all', () => {
  const ruleMentionedOnly = sanitizeAutoReplyRule({
    id: 'r1',
    trigger: 'wassup',
    reply: 'Hey there!',
    matchMode: 'contains',
    scope: 'all',
    groupReplyMode: 'mentioned_only',
    cooldownSeconds: 0,
    enabled: true,
  });
  assert.ok(ruleMentionedOnly);
  assert.equal(resolveGroupReplyMode(ruleMentionedOnly), 'mentioned_only');
  assert.equal(ruleMentionedOnly.groupOnlyWhenTagged, true);

  const cfg = { enabled: true, rules: [ruleMentionedOnly] };

  // Fixture 1: "Wassup @Awoyinfa Solomon" (mention metadata only has another user)
  const otherUserMention = matchAutoReplyRule({
    config: cfg,
    text: 'Wassup @Awoyinfa Solomon',
    isFromMe: false,
    isOwnerTagged: false,
    isReplyToOwner: false,
    chatJid: '12345@g.us',
  });
  assert.equal(otherUserMention, null);

  // Fixture 2: "Wassup @all" without bot in mentionedJid
  const atAllMention = matchAutoReplyRule({
    config: cfg,
    text: 'Wassup @all',
    isFromMe: false,
    isOwnerTagged: false,
    isReplyToOwner: false,
    chatJid: '12345@g.us',
  });
  assert.equal(atAllMention, null);

  // Fixture 3: Plain text "@bot" without mentionedJid metadata
  const plainTextAt = matchAutoReplyRule({
    config: cfg,
    text: 'Wassup @phantom',
    isFromMe: false,
    isOwnerTagged: false,
    isReplyToOwner: false,
    chatJid: '12345@g.us',
  });
  assert.equal(plainTextAt, null);

  // Fixture 4: Real bot participant mention metadata -> MUST reply
  const realBotMention = matchAutoReplyRule({
    config: cfg,
    text: 'Wassup @2348012345678',
    isFromMe: false,
    isOwnerTagged: true,
    isReplyToOwner: false,
    chatJid: '12345@g.us',
  });
  assert.ok(realBotMention);
  assert.equal(realBotMention.rule.id, 'r1');

  // Fixture 5: Private 1-to-1 chat unaffected by group mention restriction
  const directChat = matchAutoReplyRule({
    config: cfg,
    text: 'Wassup',
    isFromMe: false,
    isOwnerTagged: false,
    isReplyToOwner: false,
    chatJid: '2348099999999@s.whatsapp.net',
  });
  assert.ok(directChat);
  assert.equal(directChat.rule.id, 'r1');
});

test('auto-reply supports everyone and both group modes and ignores bot commands', () => {
  const everyoneRule = sanitizeAutoReplyRule({
    id: 'r-everyone',
    trigger: 'hello',
    reply: 'Hi!',
    matchMode: 'contains',
    scope: 'groups',
    groupReplyMode: 'everyone',
    cooldownSeconds: 0,
    enabled: true,
  });
  const bothRule = sanitizeAutoReplyRule({
    id: 'r-both',
    trigger: 'pingcheck',
    reply: 'Pong!',
    matchMode: 'contains',
    scope: 'groups',
    groupReplyMode: 'both',
    cooldownSeconds: 0,
    enabled: true,
  });
  assert.ok(everyoneRule && bothRule);

  const everyoneCfg = { enabled: true, rules: [everyoneRule] };
  const bothCfg = { enabled: true, rules: [bothRule] };

  // everyone mode replies without mention
  assert.ok(
    matchAutoReplyRule({
      config: everyoneCfg,
      text: 'hello team',
      isFromMe: false,
      isOwnerTagged: false,
      chatJid: 'g1@g.us',
    })
  );

  // both mode replies with or without mention
  assert.ok(
    matchAutoReplyRule({
      config: bothCfg,
      text: 'pingcheck',
      isFromMe: false,
      isOwnerTagged: false,
      chatJid: 'g1@g.us',
    })
  );
  assert.ok(
    matchAutoReplyRule({
      config: bothCfg,
      text: 'pingcheck',
      isFromMe: false,
      isOwnerTagged: true,
      chatJid: 'g1@g.us',
    })
  );

  // Expanded bot commands are ignored
  for (const cmd of ['.menu', '.warnlimit 4', '.anti_status on', '.cancel_schedule abc']) {
    assert.equal(
      matchAutoReplyRule({
        config: everyoneCfg,
        text: `${cmd} hello`,
        isFromMe: false,
        isOwnerTagged: true,
        chatJid: 'g1@g.us',
      }),
      null,
      `Command "${cmd}" must never trigger auto-reply`
    );
  }
});

// ---------------------------------------------------------------------------
// 3. Shared Group State, TTL Caching, No-Op Skip, Multi-Admin Claims & Warnings
// ---------------------------------------------------------------------------

test('groupSharedStateService skips no-op writes, broadcasts patches, and enforces dynamic warnLimit', async () => {
  resetSharedStateForTests();
  const groupJid = '120363000000001@g.us';

  const events: Array<{ groupJid: string; antiDelete?: boolean }> = [];
  const unsub = subscribeSharedGroupUpdates((updatedJid, state) => {
    events.push({ groupJid: updatedJid, antiDelete: state.antiDeleteEnabled });
  });

  try {
    const first = await saveSharedGroupPatch(groupJid, {
      antiDeleteEnabled: true,
      security: {
        antiLinkEnabled: true,
        antiSpamEnabled: false,
        antiBotEnabled: false,
        antiStatusEnabled: false,
        warnLimit: 4,
        allowedDomains: ['github.com'],
      },
    });
    assert.equal(first.antiDeleteEnabled, true);
    assert.equal(first.security.warnLimit, 4);
    assert.equal(events.length, 1);

    // Identical patch must skip redundant write and broadcast
    const beforeSkip = getFirestoreCostMetrics().skippedNoOpWrites;
    await saveSharedGroupPatch(groupJid, { antiDeleteEnabled: true });
    assert.equal(getFirestoreCostMetrics().skippedNoOpWrites, beforeSkip + 1);
    assert.equal(events.length, 1);

    // Dynamic warnLimit=4 respected during warning increments
    const warnResult = await incrementSharedGroupWarning({
      groupJid,
      memberJid: '2348011111111@s.whatsapp.net',
      defaultLimit: 3,
      historyEntry: {
        id: 'w-1',
        timestamp: new Date().toISOString(),
        groupJid,
        groupName: 'Test Group',
        memberJid: '2348011111111@s.whatsapp.net',
        memberName: 'Member',
        reason: 'link',
        source: 'antilink',
        actorJid: 'system@s.whatsapp.net',
        actorLabel: 'system',
        totalWarnings: 1,
        maxWarnings: 4,
        outcome: 'warned',
      },
    });
    assert.equal(warnResult.count, 1);
    assert.equal(warnResult.limit, 4);

    // Cache hit / invalidation verification
    const loaded = await getSharedGroupState(groupJid);
    assert.equal(loaded.security.warnLimit, 4);
    invalidateSharedGroupCache(groupJid);
    const reloaded = await getSharedGroupState(groupJid);
    assert.equal(reloaded.antiDeleteEnabled, true);
  } finally {
    unsub();
  }
});

test('claimRandomGroupAction ensures only one admin handles an autoreply event', async () => {
  resetSharedStateForTests();
  const groupJid = '120363000000002@g.us';
  const results = await Promise.all([
    claimRandomGroupAction({
      groupJid,
      kind: 'autoreply',
      eventKey: 'msg-xyz-1',
      ownerUid: 'admin-1',
      maxJitterMs: 5,
    }),
    claimRandomGroupAction({
      groupJid,
      kind: 'autoreply',
      eventKey: 'msg-xyz-1',
      ownerUid: 'admin-2',
      maxJitterMs: 5,
    }),
    claimRandomGroupAction({
      groupJid,
      kind: 'autoreply',
      eventKey: 'msg-xyz-1',
      ownerUid: 'admin-3',
      maxJitterMs: 5,
    }),
  ]);
  const winners = results.filter(Boolean).length;
  assert.equal(winners, 1, 'Exactly one admin worker should win the autoreply claim');
});

// ---------------------------------------------------------------------------
// 4. Scalability Simulation (300+ User Records & Bounded Queue/Cache)
//    NOTE: This simulates data structures & queues in-memory — NOT 300 live WA sockets.
// ---------------------------------------------------------------------------

test('300+ user record simulation keeps ReconnectionQueue and group cache bounded and responsive', async () => {
  resetSharedStateForTests();
  const queue = new ReconnectionQueue({ baseBackoffMs: 1000, maxBackoffMs: 60_000, random: () => 0.5 });

  const USER_COUNT = 320;
  for (let i = 0; i < USER_COUNT; i += 1) {
    queue.markFailure(`user-${i}`, 'simulated disconnect', 'network_interruption', 1000 + i);
  }
  const stats = queue.getStats();
  assert.equal(stats.queuedCount, USER_COUNT);
  assert.equal(stats.totalFailedRecoveries, USER_COUNT);
  // Returned entries slice is bounded to 50 for fast admin payloads
  assert.ok(stats.entries.length <= 50);

  // Cache 320 group records (half changed, half no-op default false) to verify cost-skipping & bounds
  const beforeMetrics = getFirestoreCostMetrics();
  for (let g = 0; g < USER_COUNT; g += 1) {
    await saveSharedGroupPatch(`120363${String(g).padStart(9, '0')}@g.us`, {
      antiDeleteEnabled: g % 2 === 0,
    });
  }
  const metrics = getFirestoreCostMetrics();
  assert.equal(metrics.cachedGroups, USER_COUNT / 2);
  assert.equal(metrics.skippedNoOpWrites - beforeMetrics.skippedNoOpWrites, USER_COUNT / 2);
  assert.equal(typeof metrics.cacheHitRatePct, 'number');
});

// ---------------------------------------------------------------------------
// 5. Storage Portability (B2 Aliases & Fail-Closed Production Guard)
// ---------------------------------------------------------------------------

test('getStorageConfigStatus supports Backblaze B2 env aliases and fails closed in production', () => {
  const b2Status = getStorageConfigStatus({
    NODE_ENV: 'production',
    STORAGE_PROVIDER: 'b2',
    B2_BUCKET: 'phantom-sessions',
    B2_APPLICATION_KEY_ID: 'key-id-123',
    B2_APPLICATION_KEY: 'app-key-secret',
    B2_REGION: 'us-east-005',
  });
  assert.equal(b2Status.provider, 'b2');
  assert.equal(b2Status.configured, true);
  assert.equal(b2Status.b2Configured, true);
  assert.equal(b2Status.bucketName, 'phantom-sessions');
  assert.equal(b2Status.productionError, null);

  // Missing storage secrets in production must fail closed (never Mock provider)
  const prodUnconfigured = createConfiguredStorageProvider({
    NODE_ENV: 'production',
    STORAGE_PROVIDER: 'b2',
  });
  assert.ok(prodUnconfigured instanceof UnconfiguredProductionStorageProvider);

  const storageMetrics = getStorageMetrics();
  assert.equal(typeof storageMetrics.uploads, 'number');
  assert.equal(typeof storageMetrics.downloads, 'number');
  assert.equal(typeof storageMetrics.failures, 'number');
});

// ---------------------------------------------------------------------------
// 6. Firebase Service Account Parser Diagnostics
// ---------------------------------------------------------------------------

test('parseServiceAccountEnv parses valid JSON, base64, and rejects malformed inputs safely', () => {
  const fakePem = '-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQ==\n-----END PRIVATE KEY-----\n';
  const validObj = {
    project_id: 'phantom-platform-2026',
    client_email: 'firebase-adminsdk@phantom-platform-2026.iam.gserviceaccount.com',
    private_key: fakePem,
  };

  // Raw JSON
  const parsedRaw = parseServiceAccountEnv(JSON.stringify(validObj));
  assert.equal(parsedRaw.project_id, 'phantom-platform-2026');
  assert.equal(parsedRaw.client_email, validObj.client_email);

  // Base64-encoded JSON
  const b64 = Buffer.from(JSON.stringify(validObj), 'utf8').toString('base64');
  const parsedB64 = parseServiceAccountEnv(b64);
  assert.equal(parsedB64.project_id, 'phantom-platform-2026');

  // Single-quoted env value
  const parsedQuoted = parseServiceAccountEnv(`'${JSON.stringify(validObj)}'`);
  assert.equal(parsedQuoted.project_id, 'phantom-platform-2026');

  // Missing fields rejected
  assert.throws(() => parseServiceAccountEnv(JSON.stringify({ project_id: 'only-id' })));
  // Invalid PEM rejected
  assert.throws(() =>
    parseServiceAccountEnv(
      JSON.stringify({
        project_id: 'phantom-platform-2026',
        client_email: 'a@b.iam.gserviceaccount.com',
        private_key: 'not-a-pem-key',
      })
    )
  );
});

// ---------------------------------------------------------------------------
// 7. Notification Preferences Filtering
// ---------------------------------------------------------------------------

test('notification preferences sanitize cleanly and filter push types accurately', () => {
  const prefs = sanitizeNotificationPreferences({
    disconnects: false,
    payments: true,
    invalidKey: 'ignored',
  });
  assert.equal(prefs.disconnects, false);
  assert.equal(prefs.payments, true);
  assert.equal(prefs.licenceExpiry, DEFAULT_NOTIFICATION_PREFERENCES.licenceExpiry);

  assert.equal(isNotificationTypeAllowedByPrefs('whatsapp_disconnected', prefs), false);
  assert.equal(isNotificationTypeAllowedByPrefs('payment_approved', prefs), true);
  assert.equal(isNotificationTypeAllowedByPrefs('push_test', prefs), true);
  assert.equal(isNotificationTypeAllowedByPrefs('license_expired', prefs), true);
});

// ---------------------------------------------------------------------------
// 8. Final Polish Regression Tests
// ---------------------------------------------------------------------------

test('auto-reply matches triggers when bot is genuinely mentioned before message text', () => {
  const exactRule = sanitizeAutoReplyRule({
    id: 'r-exact',
    trigger: 'wassup',
    reply: 'Hey!',
    matchMode: 'exact',
    scope: 'groups',
    groupReplyMode: 'mentioned_only',
    cooldownSeconds: 0,
    enabled: true,
  });
  const startsRule = sanitizeAutoReplyRule({
    id: 'r-starts',
    trigger: 'wassup',
    reply: 'Hey there!',
    matchMode: 'starts_with',
    scope: 'groups',
    groupReplyMode: 'mentioned_only',
    cooldownSeconds: 0,
    enabled: true,
  });
  assert.ok(exactRule && startsRule);

  assert.equal(stripLeadingTrailingMentionsForMatch('@2348012345678 Wassup'), 'Wassup');
  assert.equal(
    stripLeadingTrailingMentionsForMatch('@Awoyinfa Solomon Wassup', ['Awoyinfa Solomon']),
    'Wassup'
  );

  // Genuine phone mention before exact keyword
  assert.ok(
    matchAutoReplyRule({
      config: { enabled: true, rules: [exactRule] },
      text: '@2348012345678 Wassup',
      chatJid: '12345@g.us',
      isFromMe: false,
      isOwnerTagged: true,
    })
  );

  // Genuine multi-word display name mention before starts_with keyword
  assert.ok(
    matchAutoReplyRule({
      config: { enabled: true, rules: [startsRule] },
      text: '@Awoyinfa Solomon Wassup bro',
      chatJid: '12345@g.us',
      isFromMe: false,
      isOwnerTagged: true,
      ownerDisplayNames: ['Awoyinfa Solomon'],
    })
  );

  // Unverified mention metadata must STILL return null
  assert.equal(
    matchAutoReplyRule({
      config: { enabled: true, rules: [exactRule] },
      text: '@2348012345678 Wassup',
      chatJid: '12345@g.us',
      isFromMe: false,
      isOwnerTagged: false,
    }),
    null
  );
  assert.equal(
    matchAutoReplyRule({
      config: { enabled: true, rules: [startsRule] },
      text: '@Awoyinfa Solomon Wassup bro',
      chatJid: '12345@g.us',
      isFromMe: false,
      isOwnerTagged: false,
      ownerDisplayNames: ['Awoyinfa Solomon'],
    }),
    null
  );
});

test('saveSharedGroupPatchDetailed reports honest persistence outcomes and no-op skips', async () => {
  resetSharedStateForTests();
  const invalid = await saveSharedGroupPatchDetailed('not-a-group', { antiDeleteEnabled: true });
  assert.equal(invalid.persisted, false);
  assert.ok(invalid.error);

  const first = await saveSharedGroupPatchDetailed('120363999000111@g.us', {
    antiDeleteEnabled: true,
  });
  // Without live Firestore Admin in unit tests, persistence is honestly false
  assert.equal(first.state.antiDeleteEnabled, true);
  assert.equal(first.persisted, false);
  assert.match(first.error ?? '', /not configured/i);

  // Identical repeat is a safe no-op skip
  const repeat = await saveSharedGroupPatchDetailed('120363999000111@g.us', {
    antiDeleteEnabled: true,
  });
  assert.equal(repeat.skipped, true);
  assert.equal(repeat.persisted, true);
});

test('Controls (AutomationTabView) holds bulk ToggleSwitch controls and GroupsTabView exposes Goodbye + warn limit', () => {
  const autoSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/AutomationTabView.tsx'),
    'utf8'
  );
  const groupsSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/GroupsTabView.tsx'),
    'utf8'
  );
  assert.ok(autoSrc.includes('testId="universal-toggle-group-react"'));
  assert.equal(autoSrc.includes('testId="bulk-toggle-group-react"'), false);
  assert.ok(autoSrc.includes('testId="bulk-toggle-anti-delete"'));
  assert.ok(autoSrc.includes('testId="bulk-toggle-anti-edit"'));
  assert.equal(groupsSrc.includes('data-testid="bulk-controls-panel"'), false);
  assert.ok(groupsSrc.includes('globalAutoReactEnabled'));
  assert.ok(groupsSrc.includes("label: 'Goodbye'"));
  assert.ok(groupsSrc.includes('Max {sec.warnLimit}'));
  for (const legacyLabel of [
    'React ON',
    'React OFF',
    'Anti-Del ON',
    'Anti-Del OFF',
    'Anti-Edit ON',
    'Anti-Edit OFF',
  ]) {
    assert.equal(
      groupsSrc.includes(legacyLabel),
      false,
      `Legacy split bulk button "${legacyLabel}" should be replaced with a ToggleSwitch`
    );
  }
});

test('server.ts registers unhandledRejection and uncaughtException safety handlers and pwa.ts reuses granted permission', () => {
  const serverSrc = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
  assert.ok(serverSrc.includes("process.on('unhandledRejection'"));
  assert.ok(serverSrc.includes("process.on('uncaughtException'"));

  const pwaSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/utils/pwa.ts'), 'utf8');
  assert.ok(pwaSrc.includes("if (permission !== 'granted')"));
});

