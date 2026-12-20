import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_UNIFIED_MODERATION_POLICY,
  SpamIncidentTracker,
  buildModerationNotice,
  createDefaultGroupSecurityConfig,
  detectDisallowedLink,
  formatGroupAge,
  parseExtendedCommand,
  sanitizeGroupSecurityConfig,
  sanitizeUnifiedModerationPolicy,
} from './groupSecurity';

test('unified moderation policy defaults to 3 warnings and sanitizes bounds', () => {
  const cfg = createDefaultGroupSecurityConfig();
  assert.equal(cfg.policy.maxWarnings, 3);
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
  assert.equal(sanitized.spamWindowSeconds, 3);
  assert.equal(sanitized.spamRepeatThreshold, 2);
  assert.equal(sanitized.spamBurstThreshold, 50);
  assert.equal(sanitized.escalationAction, 'warn_only');
  assert.equal(sanitized.cleanupSpamMessages, false);
});

test('sanitizeGroupSecurityConfig keeps per-group warnLimit synced to unified policy', () => {
  const cfg = sanitizeGroupSecurityConfig({
    policy: { ...DEFAULT_UNIFIED_MODERATION_POLICY, maxWarnings: 4 },
    groups: {
      '123@g.us': {
        antiLinkEnabled: true,
        antiSpamEnabled: true,
        antiBotEnabled: false,
        antiStatusEnabled: false,
        warnLimit: 9,
        allowedDomains: ['https://www.Example.com/path'],
      },
    },
    warnings: {
      '123@g.us': { '111@s.whatsapp.net': 2 },
    },
    warningHistory: [],
  });
  assert.equal(cfg.policy.maxWarnings, 4);
  assert.equal(cfg.groups['123@g.us'].warnLimit, 4);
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
});

test('SpamIncidentTracker warns once per repeat incident and continues cleaning up', () => {
  const tracker = new SpamIncidentTracker();
  const policy = { ...DEFAULT_UNIFIED_MODERATION_POLICY, spamRepeatThreshold: 3, spamBurstThreshold: 10, spamWindowSeconds: 10 };

  const r1 = tracker.recordAndEvaluate({ groupJid: 'g@g.us', memberJid: 'u@s.whatsapp.net', messageId: 'm1', messageKey: { id: 'm1' }, text: 'buy now', nowMs: 1000, policy });
  assert.equal(r1.isSpam, false);
  const r2 = tracker.recordAndEvaluate({ groupJid: 'g@g.us', memberJid: 'u@s.whatsapp.net', messageId: 'm2', messageKey: { id: 'm2' }, text: 'buy now', nowMs: 2000, policy });
  assert.equal(r2.isSpam, false);
  const r3 = tracker.recordAndEvaluate({ groupJid: 'g@g.us', memberJid: 'u@s.whatsapp.net', messageId: 'm3', messageKey: { id: 'm3' }, text: 'buy now', nowMs: 3000, policy });
  assert.equal(r3.isSpam, true);
  assert.equal(r3.shouldWarn, true);
  assert.equal(r3.reason, 'repeat');
  assert.equal(r3.messagesToDelete.length, 3);

  // Follow-up spam message in the same incident should be deleted WITHOUT adding another warning
  const r4 = tracker.recordAndEvaluate({ groupJid: 'g@g.us', memberJid: 'u@s.whatsapp.net', messageId: 'm4', messageKey: { id: 'm4' }, text: 'buy now', nowMs: 4000, policy });
  assert.equal(r4.isSpam, true);
  assert.equal(r4.shouldWarn, false);
  assert.equal(r4.reason, 'ongoing_incident');
  assert.equal(r4.messagesToDelete.length, 1);

  // After window expires, a new burst triggers a fresh incident warning
  const r5 = tracker.recordAndEvaluate({ groupJid: 'g@g.us', memberJid: 'u@s.whatsapp.net', messageId: 'm5', messageKey: { id: 'm5' }, text: 'hey', nowMs: 25000, policy: { ...policy, spamBurstThreshold: 3 } });
  assert.equal(r5.isSpam, false);
  tracker.recordAndEvaluate({ groupJid: 'g@g.us', memberJid: 'u@s.whatsapp.net', messageId: 'm6', messageKey: { id: 'm6' }, text: 'yo', nowMs: 26000, policy: { ...policy, spamBurstThreshold: 3 } });
  const r7 = tracker.recordAndEvaluate({ groupJid: 'g@g.us', memberJid: 'u@s.whatsapp.net', messageId: 'm7', messageKey: { id: 'm7' }, text: 'hi', nowMs: 27000, policy: { ...policy, spamBurstThreshold: 3 } });
  assert.equal(r7.isSpam, true);
  assert.equal(r7.shouldWarn, true);
  assert.equal(r7.reason, 'burst');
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
