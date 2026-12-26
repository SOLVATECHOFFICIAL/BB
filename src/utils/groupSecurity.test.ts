import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_UNIFIED_MODERATION_POLICY,
  SpamIncidentTracker,
  WARN_LIMIT_REMOVAL_DELAY_MS,
  buildModerationNotice,
  buildOfflineDmReviewPromptMessage,
  buildOfflineReviewPromptMessage,
  buildWarnLimitChangeNotice,
  createDefaultGroupSecurityConfig,
  detectDisallowedLink,
  findOverLimitMembers,
  formatGroupAge,
  getRogueBotReason,
  hasUnparsedWarningHistoryData,
  isLikelyRogueBotMessage,
  mergeWarningHistory,
  normalizeWarningHistory,
  parseExtendedCommand,
  parseOfflineReviewCommand,
  sanitizeGroupSecurityConfig,
  sanitizeUnifiedModerationPolicy,
} from './groupSecurity';
import {
  claimOfflineDmReviewDecision,
  claimOfflineReviewDecision,
  clearSharedGroupWarnings,
  finishOfflineDmReviewDecision,
  finishOfflineReviewDecision,
  getConnectedPhantomAdminJidsForGroup,
  incrementSharedGroupWarning,
  isOfflineEventAlreadyHandled,
  recordOfflineDmEvent,
  recordOfflineGroupViolation,
  registerConnectedPhantomBot,
  unregisterConnectedPhantomBot,
} from '../../server/groupSharedStateService';
import {
  setMongoAppStateAdapterForTests,
  type MongoAppStateDoc,
} from '../../server/mongoAppStateStore';

test('unified moderation policy defaults to 3 warnings and locks Anti-Spam rules', () => {
  const cfg = createDefaultGroupSecurityConfig();
  assert.equal(cfg.policy.maxWarnings, 3);
  assert.equal(cfg.policy.spamWindowSeconds, 10);
  assert.equal(cfg.policy.spamRepeatThreshold, 3);
  assert.equal(cfg.policy.spamBurstThreshold, 5);
  assert.equal(cfg.policy.cleanupSpamMessages, true);
  assert.equal(cfg.policy.escalationAction, 'remove');

  const sanitized = sanitizeUnifiedModerationPolicy({
    maxWarnings: 99,
    spamWindowSeconds: 1,
    spamRepeatThreshold: 0,
    spamBurstThreshold: 200,
    escalationAction: 'warn_only',
    cleanupSpamMessages: false,
  });
  assert.equal(sanitized.maxWarnings, 20);
  assert.equal(sanitized.spamWindowSeconds, 10);
  assert.equal(sanitized.spamRepeatThreshold, 3);
  assert.equal(sanitized.spamBurstThreshold, 5);
  assert.equal(sanitized.escalationAction, 'remove');
  assert.equal(sanitized.cleanupSpamMessages, true);
});

test('sanitizeGroupSecurityConfig preserves independent per-group warnLimit values', () => {
  const cfg = sanitizeGroupSecurityConfig({
    policy: { ...DEFAULT_UNIFIED_MODERATION_POLICY, maxWarnings: 3 },
    groups: {
      '123@g.us': {
        antiLinkEnabled: true,
        antiSpamEnabled: true,
        antiBotEnabled: false,
        antiStatusEnabled: false,
        warnLimit: 5,
        allowedDomains: ['https://www.Example.com/path'],
      },
      '456@g.us': {
        antiLinkEnabled: false,
        antiSpamEnabled: true,
        antiBotEnabled: false,
        antiStatusEnabled: false,
        warnLimit: 2,
        allowedDomains: [],
      },
    },
    warnings: {
      '123@g.us': { '111@s.whatsapp.net': 2 },
    },
    warningHistory: [],
  });
  assert.equal(cfg.groups['123@g.us'].warnLimit, 5);
  assert.equal(cfg.groups['456@g.us'].warnLimit, 2);
  assert.equal(cfg.groups['123@g.us'].antiSpamEnabled, true);
  assert.deepEqual(cfg.groups['123@g.us'].allowedDomains, ['example.com']);
  assert.equal(cfg.warnings['123@g.us']['111@s.whatsapp.net'], 2);
});

test('detectDisallowedLink blocks unlisted links and allows allowlisted domains', () => {
  assert.equal(detectDisallowedLink('check https://evil.example/spam', ['ok.com']), 'https://evil.example/spam');
  assert.equal(detectDisallowedLink('visit https://sub.ok.com/info', ['ok.com']), null);
  assert.equal(detectDisallowedLink('join chat.whatsapp.com/ABC123', []), 'chat.whatsapp.com/ABC123');
});

test('buildModerationNotice never leaks deleted content or links', () => {
  const notice = buildModerationNotice({
    source: 'antilink',
    memberTag: '@234801',
    count: 1,
    maxWarnings: 3,
    outcome: 'warned',
  });
  assert.equal(notice.includes('http'), false);
  assert.match(notice, /Links are not allowed/);
  assert.match(notice, /1\/3/);

  const spamRemoved = buildModerationNotice({
    source: 'antispam',
    memberTag: '@234801',
    count: 3,
    maxWarnings: 3,
    outcome: 'removed',
  });
  assert.match(spamRemoved, /removed/i);
  assert.match(spamRemoved, /Spam is not allowed/);
  const continuedRemoved = buildModerationNotice({
    source: 'antispam',
    memberTag: '@234801',
    count: 1,
    maxWarnings: 3,
    outcome: 'removed',
    removedForContinuedSpam: true,
  });
  assert.match(continuedRemoved, /removed/i);
  assert.match(continuedRemoved, /continuing to spam/i);
});

test('SpamIncidentTracker warns once on first trigger and removes immediately if spam continues during cleanup', () => {
  const tracker = new SpamIncidentTracker();

  const r1 = tracker.recordAndEvaluate({ groupJid: 'g@g.us', memberJid: 'u@s.whatsapp.net', messageId: 'm1', messageKey: { id: 'm1' }, text: 'buy now', nowMs: 1000 });
  assert.equal(r1.isSpam, false);
  const r2 = tracker.recordAndEvaluate({ groupJid: 'g@g.us', memberJid: 'u@s.whatsapp.net', messageId: 'm2', messageKey: { id: 'm2' }, text: 'buy now', nowMs: 2000 });
  assert.equal(r2.isSpam, false);
  const r3 = tracker.recordAndEvaluate({ groupJid: 'g@g.us', memberJid: 'u@s.whatsapp.net', messageId: 'm3', messageKey: { id: 'm3' }, text: 'buy now', nowMs: 3000 });
  assert.equal(r3.isSpam, true);
  assert.equal(r3.shouldWarn, true);
  assert.equal(r3.shouldRemoveImmediately, false);
  assert.equal(r3.reason, 'repeat');
  assert.equal(r3.messagesToDelete.length, 3);

  // Follow-up spam message while bot is cleaning up removes immediately WITHOUT duplicate warning
  const r4 = tracker.recordAndEvaluate({ groupJid: 'g@g.us', memberJid: 'u@s.whatsapp.net', messageId: 'm4', messageKey: { id: 'm4' }, text: 'buy now', nowMs: 4000 });
  assert.equal(r4.isSpam, true);
  assert.equal(r4.shouldWarn, false);
  assert.equal(r4.shouldRemoveImmediately, true);
  assert.equal(r4.reason, 'ongoing_incident');
  assert.equal(r4.messagesToDelete.length, 1);

  // Additional concurrent message during the same removal still deletes silently without double-removal
  const r4b = tracker.recordAndEvaluate({ groupJid: 'g@g.us', memberJid: 'u@s.whatsapp.net', messageId: 'm4b', messageKey: { id: 'm4b' }, text: 'buy now', nowMs: 4200 });
  assert.equal(r4b.isSpam, true);
  assert.equal(r4b.shouldWarn, false);
  assert.equal(r4b.shouldRemoveImmediately, false);
  assert.equal(r4b.messagesToDelete.length, 1);

  // After the fixed 10s window expires, a 5-message rapid burst triggers a fresh incident warning
  const base = 25000;
  for (let i = 0; i < 4; i++) {
    const res = tracker.recordAndEvaluate({ groupJid: 'g@g.us', memberJid: 'u@s.whatsapp.net', messageId: `b${i}`, messageKey: { id: `b${i}` }, text: `msg ${i}`, nowMs: base + i * 1000 });
    assert.equal(res.isSpam, false);
  }
  const rBurst = tracker.recordAndEvaluate({ groupJid: 'g@g.us', memberJid: 'u@s.whatsapp.net', messageId: 'b4', messageKey: { id: 'b4' }, text: 'msg 4', nowMs: base + 4000 });
  assert.equal(rBurst.isSpam, true);
  assert.equal(rBurst.shouldWarn, true);
  assert.equal(rBurst.shouldRemoveImmediately, false);
  assert.equal(rBurst.reason, 'burst');
  assert.equal(rBurst.messagesToDelete.length, 5);

  // Single non-matching message after cleanup finishes does not unfairly remove
  const apology = tracker.recordAndEvaluate({ groupJid: 'g@g.us', memberJid: 'u@s.whatsapp.net', messageId: 'b5', messageKey: { id: 'b5' }, text: 'sorry', nowMs: base + 5500 });
  assert.equal(apology.isSpam, false);

  // Sending while bot is actively deleting triggers immediate removal
  tracker.setCleanupInProgress('g@g.us', 'u@s.whatsapp.net', true);
  const midDelete = tracker.recordAndEvaluate({ groupJid: 'g@g.us', memberJid: 'u@s.whatsapp.net', messageId: 'b6', messageKey: { id: 'b6' }, text: 'still going', nowMs: base + 6000 });
  tracker.setCleanupInProgress('g@g.us', 'u@s.whatsapp.net', false);
  assert.equal(midDelete.isSpam, true);
  assert.equal(midDelete.shouldRemoveImmediately, true);
});

test('SpamIncidentTracker ignores duplicate IDs, allows 5-item media albums, blocks out-of-order kicks, and clears on reconnect', () => {
  const tracker = new SpamIncidentTracker();

  // Retransmitted message IDs must never double-count toward spam
  for (let i = 0; i < 6; i++) {
    const res = tracker.recordAndEvaluate({
      groupJid: 'g@g.us',
      memberJid: 'u1@s.whatsapp.net',
      messageId: 'same-id-1',
      messageKey: { id: 'same-id-1' },
      text: 'hello',
      nowMs: 1000 + i * 100,
    });
    assert.equal(res.isSpam, false);
  }

  // A normal 5-photo/sticker album (captionless) must NOT trigger the 5-message text burst kick
  for (let i = 0; i < 5; i++) {
    const res = tracker.recordAndEvaluate({
      groupJid: 'g@g.us',
      memberJid: 'u2@s.whatsapp.net',
      messageId: `album-${i}`,
      messageKey: { id: `album-${i}` },
      text: '',
      nowMs: 5000,
    });
    assert.equal(res.isSpam, false);
  }

  // Out-of-order message sent BEFORE an incident started must NOT trigger immediate removal
  tracker.recordAndEvaluate({ groupJid: 'g@g.us', memberJid: 'u3@s.whatsapp.net', messageId: 'r1', messageKey: { id: 'r1' }, text: 'spam', nowMs: 10000 });
  tracker.recordAndEvaluate({ groupJid: 'g@g.us', memberJid: 'u3@s.whatsapp.net', messageId: 'r2', messageKey: { id: 'r2' }, text: 'spam', nowMs: 11000 });
  const triggered = tracker.recordAndEvaluate({ groupJid: 'g@g.us', memberJid: 'u3@s.whatsapp.net', messageId: 'r3', messageKey: { id: 'r3' }, text: 'spam', nowMs: 12000 });
  assert.equal(triggered.isSpam, true);
  tracker.setCleanupInProgress('g@g.us', 'u3@s.whatsapp.net', true);
  const olderMessage = tracker.recordAndEvaluate({ groupJid: 'g@g.us', memberJid: 'u3@s.whatsapp.net', messageId: 'old-1', messageKey: { id: 'old-1' }, text: 'normal earlier chat', nowMs: 9500 });
  assert.equal(olderMessage.isSpam, false);
  assert.equal(olderMessage.shouldRemoveImmediately, false);

  // clearAll wipes stale history & incidents cleanly on socket open
  tracker.clearAll();
  const afterClear = tracker.recordAndEvaluate({ groupJid: 'g@g.us', memberJid: 'u3@s.whatsapp.net', messageId: 'fresh-1', messageKey: { id: 'fresh-1' }, text: 'spam', nowMs: 12500 });
  assert.equal(afterClear.isSpam, false);
});

test('parseExtendedCommand supports antispam, antidelete, antiedit, warnlimit, and timer-only mute', () => {
  assert.deepEqual(parseExtendedCommand('.antispam on'), { kind: 'toggle_security', feature: 'antispam', enabled: true });
  assert.deepEqual(parseExtendedCommand('.antidelete off'), { kind: 'toggle_security', feature: 'antidelete', enabled: false });
  assert.deepEqual(parseExtendedCommand('.antiedit on'), { kind: 'toggle_security', feature: 'antiedit', enabled: true });
  assert.deepEqual(parseExtendedCommand('.warnlimit 5'), { kind: 'warnlimit', limit: 5 });
  assert.equal(parseExtendedCommand('.mutelimit 4'), null);
  assert.equal(parseExtendedCommand('.mutewarn 6'), null);
  assert.equal(parseExtendedCommand('.mutewarns 8'), null);
  assert.deepEqual(parseExtendedCommand('.mute @user 10'), { kind: 'mute', rawArgs: '@user 10' });
  assert.deepEqual(parseExtendedCommand('.mute on'), { kind: 'toggle_security', feature: 'mute', enabled: true });
  assert.deepEqual(parseExtendedCommand('.mute off'), { kind: 'toggle_security', feature: 'mute', enabled: false });
});

test('formatGroupAge formats elapsed time cleanly', () => {
  assert.equal(formatGroupAge(undefined), 'Unknown');
  const fiveDaysAgo = Math.floor((Date.now() - 5 * 86_400_000) / 1000);
  assert.equal(formatGroupAge(fiveDaysAgo), '5d');
});

test('findOverLimitMembers and buildWarnLimitChangeNotice tag everyone over the new lowered limit', () => {
  assert.equal(WARN_LIMIT_REMOVAL_DELAY_MS, 5000);
  const affected = findOverLimitMembers(
    {
      '234801@s.whatsapp.net': 4,
      '234802@s.whatsapp.net': 2,
      '234803@s.whatsapp.net': 1,
    },
    2
  );
  assert.deepEqual(affected, [
    { memberJid: '234801@s.whatsapp.net', count: 4 },
    { memberJid: '234802@s.whatsapp.net', count: 2 },
  ]);

  const notice = buildWarnLimitChangeNotice({ newLimit: 2, affected });
  assert.deepEqual(notice.mentions, ['234801@s.whatsapp.net', '234802@s.whatsapp.net']);
  assert.match(notice.text, /@234801/);
  assert.match(notice.text, /@234802/);
  assert.match(notice.text, /4\/2/);
  assert.match(notice.text, /2\/2/);
  assert.match(notice.text, /5 seconds/i);
});

test('normalizeWarningHistory handles arrays, null/empty, corrupted spread objects, keyed maps, legacy entries, and strings', () => {
  const entryA = {
    id: 'w-a',
    timestamp: '2026-12-20T10:00:00.000Z',
    groupJid: '120363000000001@g.us',
    groupName: 'Group One',
    memberJid: '2348011111111@s.whatsapp.net',
    memberName: 'Alice',
    source: 'antilink' as const,
    reason: 'Posted disallowed link',
    actorJid: '2348000000000@s.whatsapp.net',
    actorLabel: 'Admin One',
    totalWarnings: 1,
    maxWarnings: 3,
    outcome: 'warned' as const,
  };
  const entryB = {
    id: 'w-b',
    timestamp: '2026-12-20T11:00:00.000Z',
    groupJid: '120363000000002@g.us',
    groupName: 'Group Two',
    memberJid: '2348022222222@s.whatsapp.net',
    source: 'antispam' as const,
    reason: 'Repeated spam',
    actorJid: 'system',
    actorLabel: 'PHANTOM',
    totalWarnings: 2,
    maxWarnings: 3,
    outcome: 'warned' as const,
  };

  // Standard array (newest-first, deduplicated, ignores null/non-objects)
  const fromArray = normalizeWarningHistory([entryA, entryB, entryA, null, 'bad']);
  assert.equal(Array.isArray(fromArray), true);
  assert.equal(fromArray.length, 2);
  assert.equal(fromArray[0].id, 'w-b');
  assert.equal(fromArray[1].id, 'w-a');

  // Empty, null, undefined, primitives
  assert.deepEqual(normalizeWarningHistory(null), []);
  assert.deepEqual(normalizeWarningHistory(undefined), []);
  assert.deepEqual(normalizeWarningHistory([]), []);
  assert.deepEqual(normalizeWarningHistory(42), []);
  assert.deepEqual(normalizeWarningHistory(true), []);
  assert.deepEqual(normalizeWarningHistory(''), []);

  // Exact runtime shape created by `{ ...this.groupSecurityConfig.warningHistory, [groupJid]: shared.warningHistory }`
  const corruptedSpreadObj = {
    '0': entryA,
    '120363000000002@g.us': [entryB],
  };
  const recovered = normalizeWarningHistory(corruptedSpreadObj);
  assert.equal(Array.isArray(recovered), true);
  assert.equal(recovered.length, 2);
  assert.equal(recovered[0].id, 'w-b');
  assert.equal(recovered[1].id, 'w-a');
  // Must support .filter() and .slice() without throwing
  assert.equal(recovered.filter((e) => e.groupJid === '120363000000001@g.us').length, 1);
  assert.equal(recovered.slice(0, 1).length, 1);

  // Keyed map of arrays with legacy aliases
  const fromKeyedMap = normalizeWarningHistory({
    '120363000000009@g.us': [
      {
        memberId: '2348099999999@s.whatsapp.net',
        issuedBy: '2348000000001@s.whatsapp.net',
        createdAt: '2026-12-19T08:30:00.000Z',
        warnCount: 2,
        limit: 4,
        rule: 'anti-link',
        detail: 'Legacy link warning',
      },
    ],
  });
  assert.equal(fromKeyedMap.length, 1);
  assert.equal(fromKeyedMap[0].groupJid, '120363000000009@g.us');
  assert.equal(fromKeyedMap[0].memberJid, '2348099999999@s.whatsapp.net');
  assert.equal(fromKeyedMap[0].actorJid, '2348000000001@s.whatsapp.net');
  assert.equal(fromKeyedMap[0].totalWarnings, 2);
  assert.equal(fromKeyedMap[0].maxWarnings, 4);
  assert.equal(fromKeyedMap[0].source, 'antilink');
  assert.equal(fromKeyedMap[0].reason, 'Legacy link warning');

  // JSON-encoded strings and malformed strings
  const fromJsonString = normalizeWarningHistory(JSON.stringify([entryA]));
  assert.equal(fromJsonString.length, 1);
  assert.equal(fromJsonString[0].id, 'w-a');
  assert.deepEqual(normalizeWarningHistory('not-json'), []);
  assert.deepEqual(normalizeWarningHistory('{broken json'), []);

  // Non-empty unrecognized data must never be silently overwritten with []
  assert.equal(hasUnparsedWarningHistoryData('{broken json', []), true);
  assert.equal(hasUnparsedWarningHistoryData({ mysteryBlob: 123 }, []), true);
  assert.equal(hasUnparsedWarningHistoryData([], []), false);
  assert.equal(hasUnparsedWarningHistoryData(null, []), false);
  assert.equal(hasUnparsedWarningHistoryData([entryA], [entryA]), false);

  // sanitizeGroupSecurityConfig preserves records from corrupted warningHistory objects
  const sanitized = sanitizeGroupSecurityConfig({
    warningHistory: corruptedSpreadObj as unknown as [],
  });
  assert.equal(Array.isArray(sanitized.warningHistory), true);
  assert.equal(sanitized.warningHistory.length, 2);

  // mergeWarningHistory preserves entries across groups without duplicating
  const merged = mergeWarningHistory([entryB], corruptedSpreadObj, [entryA]);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].id, 'w-b');
  assert.equal(merged[1].id, 'w-a');
});

test('Anti-Bot detects bot IDs, dot/bang commands, quoted bot commands, and bot-like messages', () => {
  // Known automated bot IDs
  assert.equal(getRogueBotReason({ messageId: 'BAE51234567890AB', isFromMe: false }), 'bot_id');
  assert.equal(getRogueBotReason({ messageId: '3EB01234567890ABCDEF', isFromMe: false }), 'bot_id');

  // Commands starting with . or !
  assert.equal(getRogueBotReason({ messageId: 'NORMAL1', text: '.bot' }), 'bot_command');
  assert.equal(getRogueBotReason({ messageId: 'NORMAL2', text: '.menu' }), 'bot_command');
  assert.equal(getRogueBotReason({ messageId: 'NORMAL3', text: '.anything hello' }), 'bot_command');
  assert.equal(getRogueBotReason({ messageId: 'NORMAL4', text: '!ping' }), 'bot_command');

  // Replies quoting a bot command
  assert.equal(
    getRogueBotReason({ messageId: 'NORMAL5', text: 'nice', quotedText: '.bot help' }),
    'quoted_bot_command'
  );
  assert.equal(
    getRogueBotReason({ messageId: 'NORMAL6', text: 'ok', quotedText: '.menu' }),
    'quoted_bot_command'
  );

  // Bot-like message templates/menus
  assert.equal(
    getRogueBotReason({ messageId: 'NORMAL7', text: '╭── BOT MENU ──\n│ .ping\n╰──' }),
    'bot_behavior'
  );
  assert.equal(
    getRogueBotReason({ messageId: 'NORMAL8', text: 'Command not found. Usage: .menu' }),
    'bot_behavior'
  );
  assert.equal(
    getRogueBotReason({ messageId: 'NORMAL9', text: 'Powered by Alpha Bot' }),
    'bot_behavior'
  );

  // Safe normal human messages and owner self-messages
  assert.equal(isLikelyRogueBotMessage({ messageId: 'BAE51234567890AB', isFromMe: true, text: '.menu' }), false);
  assert.equal(isLikelyRogueBotMessage({ messageId: 'HUMAN1', text: 'hello everyone' }), false);
  assert.equal(isLikelyRogueBotMessage({ messageId: 'HUMAN2', text: '...' }), false);
  assert.equal(isLikelyRogueBotMessage({ messageId: 'HUMAN3', text: '.50 cents' }), false);
  assert.equal(isLikelyRogueBotMessage({ messageId: 'HUMAN4', text: 'see you later', quotedText: 'okay bro' }), false);
});

test('offline violation review parses .yes/.no, tags only connected admins, and lets first reply win', async () => {
  assert.equal(parseOfflineReviewCommand('.yes'), 'yes');
  assert.equal(parseOfflineReviewCommand('  .YES  '), 'yes');
  assert.equal(parseOfflineReviewCommand('.no'), 'no');
  assert.equal(parseOfflineReviewCommand('yes'), null);
  assert.equal(parseOfflineReviewCommand('no'), null);
  assert.equal(parseOfflineReviewCommand('.yes please'), null);

  registerConnectedPhantomBot({ ownerUid: 'adm-1', dmJid: '2348000000001@s.whatsapp.net' });
  registerConnectedPhantomBot({ ownerUid: 'adm-2', dmJid: '2348000000002@s.whatsapp.net' });

  const participants = [
    { id: '2348000000001@s.whatsapp.net', admin: 'admin' }, // connected admin
    { id: '2348000000002@s.whatsapp.net', admin: 'superadmin' }, // connected superadmin
    { id: '2348000000099@s.whatsapp.net', admin: 'admin' }, // NOT connected to bot!
    { id: '2348000000003@s.whatsapp.net', admin: null }, // regular member
  ];
  const connectedAdmins = getConnectedPhantomAdminJidsForGroup(participants);
  assert.deepEqual(connectedAdmins.sort(), [
    '2348000000001@s.whatsapp.net',
    '2348000000002@s.whatsapp.net',
  ]);

  const groupJid = `offline-review-${Date.now()}@g.us`;
  recordOfflineGroupViolation(groupJid, {
    id: 'ov-1',
    messageKey: { id: 'ov-1' },
    senderJid: '2348011111111@s.whatsapp.net',
    rawSenderJid: '2348011111111@s.whatsapp.net',
    kind: 'antilink',
    timestampMs: Date.now() - 60_000,
    reason: 'Prohibited link removed',
  });
  recordOfflineGroupViolation(groupJid, {
    id: 'ov-2',
    messageKey: { id: 'ov-2' },
    senderJid: '2348011111111@s.whatsapp.net',
    rawSenderJid: '2348011111111@s.whatsapp.net',
    kind: 'antispam',
    timestampMs: Date.now() - 55_000,
    reason: 'Repeated spam messages while offline',
  });

  const prompt = buildOfflineReviewPromptMessage({
    items: [
      { senderJid: '2348011111111@s.whatsapp.net', rawSenderJid: '2348011111111@s.whatsapp.net', kind: 'antilink' },
      { senderJid: '2348011111111@s.whatsapp.net', rawSenderJid: '2348011111111@s.whatsapp.net', kind: 'antispam' },
    ],
    connectedAdminJids: connectedAdmins,
    senderJid: '2348000000001@s.whatsapp.net',
    senderName: 'AlphaBot',
  });
  assert.match(prompt.text, /Offline Security Check/);
  assert.match(prompt.text, /Hey \*AlphaBot\* & @2348000000002/);
  assert.match(prompt.text, /Actions I want to take:/);
  assert.match(prompt.text, /\.yes/);
  assert.match(prompt.text, /\.no/);
  assert.match(prompt.text, /1 link, 1 spam burst/);
  // Sender bot MUST NOT tag itself, only the OTHER connected admins
  assert.equal(prompt.mentions.includes('2348000000001@s.whatsapp.net'), false);
  assert.ok(prompt.mentions.includes('2348000000002@s.whatsapp.net'));
  assert.equal(prompt.mentions.includes('2348000000099@s.whatsapp.net'), false);

  // Single connected admin case: uses name only, no admin tags at all
  const soloPrompt = buildOfflineReviewPromptMessage({
    items: [
      { senderJid: '2348011111111@s.whatsapp.net', rawSenderJid: '2348011111111@s.whatsapp.net', kind: 'antidelete' },
    ],
    connectedAdminJids: ['2348000000001@s.whatsapp.net'],
    senderJid: '2348000000001@s.whatsapp.net',
    senderName: 'SoloAdmin',
  });
  assert.match(soloPrompt.text, /Hey \*SoloAdmin\*,/);
  assert.equal(soloPrompt.text.includes('@2348000000001'), false);
  assert.match(soloPrompt.text, /1 deleted message/);

  // First connected admin to reply wins; all other 99 connected admins are ignored
  const first = claimOfflineReviewDecision({ groupJid, ownerUid: 'adm-1', decision: 'yes' });
  assert.equal(first.claimed, true);
  const second = claimOfflineReviewDecision({ groupJid, ownerUid: 'adm-2', decision: 'no' });
  assert.equal(second.claimed, false);
  if (first.claimed) {
    await finishOfflineReviewDecision(groupJid, first.review.reviewId, ['ov-1', 'ov-2']);
  }
  const third = claimOfflineReviewDecision({ groupJid, ownerUid: 'adm-2', decision: 'yes' });
  assert.equal(third.claimed, false);

  // Already-handled event IDs must never be re-queued
  assert.equal(isOfflineEventAlreadyHandled(groupJid, 'ov-1'), true);
  const requeued = recordOfflineGroupViolation(groupJid, {
    id: 'ov-1',
    messageKey: { id: 'ov-1' },
    senderJid: '2348011111111@s.whatsapp.net',
    rawSenderJid: '2348011111111@s.whatsapp.net',
    kind: 'antilink',
    timestampMs: Date.now() - 30_000,
    reason: 'Prohibited link removed',
  });
  assert.equal(requeued, null);

  unregisterConnectedPhantomBot('adm-1');
  unregisterConnectedPhantomBot('adm-2');
});

test('DM offline review builds tag-free prompt, saves to MongoDB, deletes pending doc on resolve, and blocks repeats', async () => {
  const store = new Map<string, MongoAppStateDoc>();
  const deletedIds: string[] = [];
  setMongoAppStateAdapterForTests({
    findOne: async ({ _id }) => store.get(_id) ?? null,
    findManyByIds: async (ids) => ids.map((id) => store.get(id)).filter((d): d is MongoAppStateDoc => Boolean(d)),
    upsert: async (doc) => {
      store.set(doc._id, doc);
    },
    deleteOne: async ({ _id }) => {
      deletedIds.push(_id);
      store.delete(_id);
    },
    unsetAccessCacheUid: async () => undefined,
  });

  try {
    const uid = `dm-test-${Date.now()}`;
    const dmPrompt = buildOfflineDmReviewPromptMessage({
      items: [
        { kind: 'antidelete', senderLabel: 'David' },
        { kind: 'antiedit', senderLabel: 'Ada' },
        { kind: 'autoreply', senderLabel: 'Sam', preview: 'hi' },
      ],
    });
    assert.match(dmPrompt, /Offline DM Activity Check/);
    assert.match(dmPrompt, /1 deleted-message report/);
    assert.match(dmPrompt, /1 edited-message report/);
    assert.match(dmPrompt, /1 missed auto-reply/);
    assert.equal(dmPrompt.includes('@'), false);

    recordOfflineDmEvent(uid, {
      id: 'dm-ev-1',
      kind: 'autoreply',
      chatJid: '2348022222222@s.whatsapp.net',
      senderLabel: 'Sam',
      preview: 'hi',
      timestampMs: Date.now() - 20_000,
      payload: { autoReplyText: 'Hello!' },
    });
    const claimed = claimOfflineDmReviewDecision(uid, 'yes');
    assert.equal(claimed.claimed, true);
    if (claimed.claimed) {
      await finishOfflineDmReviewDecision(uid, claimed.review.reviewId, ['dm-ev-1']);
    }

    assert.ok(deletedIds.includes(`offline_review:dm:${uid}`));
    assert.equal(store.has(`offline_review:dm:${uid}`), false);
    assert.equal(store.has(`offline_review_done:dm:${uid}`), true);
    assert.equal(recordOfflineDmEvent(uid, {
      id: 'dm-ev-1',
      kind: 'autoreply',
      chatJid: '2348022222222@s.whatsapp.net',
      senderLabel: 'Sam',
      preview: 'hi',
      timestampMs: Date.now() - 10_000,
      payload: { autoReplyText: 'Hello!' },
    }), null);
  } finally {
    setMongoAppStateAdapterForTests(null);
  }
});

test('Anti-Bot catches invisible Unicode prefixed bot commands like zero-width .menu', () => {
  assert.equal(getRogueBotReason({ messageId: 'ZW1', text: '\u200B.menu' }), 'bot_command');
  assert.equal(getRogueBotReason({ messageId: 'ZW2', text: '\uFEFF\u200E!ping' }), 'bot_command');
  assert.equal(
    getRogueBotReason({ messageId: 'ZW3', text: 'ok', quotedText: '\u200B.help' }),
    'quoted_bot_command'
  );
  assert.equal(
    getRogueBotReason({ messageId: 'ZW4', text: '\u200BPowered by Alpha Bot' }),
    'bot_behavior'
  );
});

test('incrementSharedGroupWarning serializes 20 concurrent burst warnings without losing counts', async () => {
  const store = new Map<string, MongoAppStateDoc>();
  setMongoAppStateAdapterForTests({
    findOne: async ({ _id }) => {
      await new Promise((r) => setTimeout(r, 2));
      return store.get(_id) ?? null;
    },
    findManyByIds: async (ids) => ids.map((id) => store.get(id)).filter((d): d is MongoAppStateDoc => Boolean(d)),
    upsert: async (doc) => {
      await new Promise((r) => setTimeout(r, 2));
      store.set(doc._id, doc);
    },
    deleteOne: async ({ _id }) => {
      store.delete(_id);
    },
    unsetAccessCacheUid: async () => undefined,
  });

  try {
    const groupJid = `120363999999${Date.now()}@g.us`;
    const memberJid = '2348011122233@s.whatsapp.net';

    const results = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        incrementSharedGroupWarning({
          groupJid,
          memberJid,
          defaultLimit: 20,
          historyEntry: {
            id: `wh-burst-${i}`,
            timestamp: new Date().toISOString(),
            groupJid,
            groupName: 'Burst Test Group',
            memberJid,
            source: 'antibot',
            reason: 'Bot command message removed',
            actorJid: 'system',
            actorLabel: 'ANTIBOT',
            totalWarnings: 0,
            maxWarnings: 20,
            outcome: 'warned',
          },
        })
      )
    );

    const counts = results.map((r) => r.count).sort((a, b) => a - b);
    assert.deepEqual(
      counts,
      Array.from({ length: 20 }, (_, i) => i + 1)
    );
    assert.equal(results[results.length - 1]?.warnings[memberJid], 20);

    const afterClear = await clearSharedGroupWarnings(groupJid, [memberJid]);
    assert.equal(afterClear[memberJid], undefined);
  } finally {
    setMongoAppStateAdapterForTests(null);
  }
});
