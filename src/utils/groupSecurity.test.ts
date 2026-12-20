import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_UNIFIED_MODERATION_POLICY,
  SpamIncidentTracker,
  WARN_LIMIT_REMOVAL_DELAY_MS,
  buildModerationNotice,
  buildWarnLimitChangeNotice,
  createDefaultGroupSecurityConfig,
  detectDisallowedLink,
  findOverLimitMembers,
  formatGroupAge,
  parseExtendedCommand,
  sanitizeGroupSecurityConfig,
  sanitizeUnifiedModerationPolicy,
} from './groupSecurity';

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

test('parseExtendedCommand supports antispam, antidelete, antiedit, and warnlimit', () => {
  assert.deepEqual(parseExtendedCommand('.antispam on'), { kind: 'toggle_security', feature: 'antispam', enabled: true });
  assert.deepEqual(parseExtendedCommand('.antidelete off'), { kind: 'toggle_security', feature: 'antidelete', enabled: false });
  assert.deepEqual(parseExtendedCommand('.antiedit on'), { kind: 'toggle_security', feature: 'antiedit', enabled: true });
  assert.deepEqual(parseExtendedCommand('.warnlimit 5'), { kind: 'warnlimit', limit: 5 });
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

