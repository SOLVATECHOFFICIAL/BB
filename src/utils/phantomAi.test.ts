import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MAX_AI_HISTORY_TURNS,
  buildAdminWhatsAppSupportUrl,
  matchEntitiesByQuery,
  redactAdminPhone,
  sanitizeAuthAction,
  sanitizeAuthStageContext,
  sanitizeHistoryTurns,
  sanitizeLinkButtons,
  sanitizeNavigateTab,
} from './phantomAi.ts';

test('matchEntitiesByQuery resolves unique group cleanly including stop words', () => {
  const groups = [
    { jid: '1@g.us', name: 'Grace Chapel Choir', isAdmin: true, participantCount: 40 },
    { jid: '2@g.us', name: 'Crypto Alpha Traders', isAdmin: false, participantCount: 120 },
  ];
  const res = matchEntitiesByQuery(groups, 'the grace chapel group');
  assert.equal(res.ambiguous, false);
  assert.equal(res.uniqueMatch?.jid, '1@g.us');
});

test('matchEntitiesByQuery flags multiple church groups as ambiguous', () => {
  const groups = [
    { jid: '1@g.us', name: 'Church Youth Fellowship', isAdmin: true, participantCount: 35 },
    { jid: '2@g.us', name: 'Church Workers Hub', isAdmin: true, participantCount: 60 },
    { jid: '3@g.us', name: 'Football Banter', isAdmin: false, participantCount: 90 },
  ];
  const res = matchEntitiesByQuery(groups, 'church group');
  assert.equal(res.ambiguous, true);
  assert.equal(res.uniqueMatch, null);
  assert.equal(res.matches.length, 2);
});

test('matchEntitiesByQuery prefers exact/startsWith match over weaker substring', () => {
  const groups = [
    { jid: '1@g.us', name: 'Family', isAdmin: true, participantCount: 12 },
    { jid: '2@g.us', name: 'My Big Family Vacation', isAdmin: false, participantCount: 25 },
  ];
  const res = matchEntitiesByQuery(groups, 'family');
  assert.equal(res.ambiguous, false);
  assert.equal(res.uniqueMatch?.jid, '1@g.us');
});

test('redactAdminPhone strips raw phone numbers in any formatting', () => {
  const inputs = [
    'Call 09063285877 right now',
    'Message +234 906 328 5877',
    'Link: https://wa.me/2349063285877?text=hi',
    'Try 0906-328-5877 or 2349063285877',
  ];
  for (const input of inputs) {
    const clean = redactAdminPhone(input);
    assert.ok(!clean.includes('9063285877'), `Leaked digits in: ${clean}`);
    assert.ok(!clean.includes('906 328 5877'), `Leaked spaced digits in: ${clean}`);
    assert.ok(!clean.includes('906-328-5877'), `Leaked dashed digits in: ${clean}`);
    assert.ok(clean.includes('Chat Real Admin button below'));
  }
});

test('buildAdminWhatsAppSupportUrl builds encoded WhatsApp support URL without leaking digits in text', () => {
  const url = buildAdminWhatsAppSupportUrl('My View-Once failed');
  assert.ok(url.startsWith('https://wa.me/'));
  assert.ok(url.includes('My%20View-Once%20failed'));
});

test('sanitizeNavigateTab maps friendly aliases to real AppTabId values', () => {
  assert.equal(sanitizeNavigateTab('home'), 'pair');
  assert.equal(sanitizeNavigateTab('bot'), 'automation');
  assert.equal(sanitizeNavigateTab('controls'), 'automation');
  assert.equal(sanitizeNavigateTab('account'), 'settings');
  assert.equal(sanitizeNavigateTab('alerts'), 'notifications');
  assert.equal(sanitizeNavigateTab('sounds'), 'notifications');
  assert.equal(sanitizeNavigateTab('reply'), 'autoreply');
  assert.equal(sanitizeNavigateTab('plans'), 'subscription');
  assert.equal(sanitizeNavigateTab('licence'), 'subscription');
  assert.equal(sanitizeNavigateTab('affiliate'), 'affiliate');
  assert.equal(sanitizeNavigateTab('referrals'), 'affiliate');
  assert.equal(sanitizeNavigateTab('commissions'), 'affiliate');
  assert.equal(sanitizeNavigateTab('guides'), 'guides');
  assert.equal(sanitizeNavigateTab('tutorials'), 'guides');
  assert.equal(sanitizeNavigateTab('videos'), 'guides');
  assert.equal(sanitizeNavigateTab('channels'), 'channel_check');
  assert.equal(sanitizeNavigateTab('admin_hub'), 'admin');
  assert.equal(sanitizeNavigateTab('recovery'), 'company');
  assert.equal(sanitizeNavigateTab('groups'), 'groups');
  assert.equal(sanitizeNavigateTab('invalid_tab'), null);
});

test('sanitizeHistoryTurns redacts phone numbers and bounds history length', () => {
  const raw = Array.from({ length: MAX_AI_HISTORY_TURNS + 8 }, (_, i) => ({
    role: i % 2 === 0 ? 'user' : 'assistant',
    text: i === MAX_AI_HISTORY_TURNS + 7 ? 'Reach admin at 09063285877' : `msg ${i}`,
  }));
  const cleaned = sanitizeHistoryTurns(raw);
  assert.equal(cleaned.length, MAX_AI_HISTORY_TURNS);
  assert.ok(!cleaned[cleaned.length - 1].text.includes('09063285877'));
});

test('sanitizeAuthAction allows only whitelisted auth actions', () => {
  assert.equal(sanitizeAuthAction('switch_register'), 'switch_register');
  assert.equal(sanitizeAuthAction('resend_verification'), 'resend_verification');
  assert.equal(sanitizeAuthAction('delete_account'), null);
  assert.equal(sanitizeAuthAction(null), null);
});

test('sanitizeLinkButtons keeps valid tab, group, and auth action cards and drops empty ones', () => {
  const links = sanitizeLinkButtons([
    { label: 'Open Licence Plans', tab: 'licence', badge: 'Billing' },
    { label: 'Open Silver Tech', groupJid: '12345@g.us', groupName: 'Silver Tech' },
    { label: 'Go Register', authAction: 'switch_register' },
    { label: 'Invalid Empty', tab: 'nope', authAction: 'nope' },
    { label: 'Call 09063285877', tab: 'pair' },
  ]);
  assert.equal(links.length, 4);
  assert.equal(links[0].tab, 'subscription');
  assert.equal(links[1].groupJid, '12345@g.us');
  assert.equal(links[2].authAction, 'switch_register');
  assert.ok(!links[3].label.includes('9063285877'));
});

test('sanitizeAuthStageContext strips unexpected fields and preserves password-free flags', () => {
  const ctx = sanitizeAuthStageContext({
    stage: 'register',
    hasFullName: true,
    fullNameLength: 10,
    hasEmail: true,
    emailPreview: 'user@example.com',
    emailValid: true,
    hasPassword: true,
    passwordLength: 9,
    passwordStrong: true,
    password: 'SHOULD_NOT_BE_KEPT',
    lastError: 'Contact 09063285877',
  });
  assert.ok(ctx);
  assert.equal(ctx.stage, 'register');
  assert.equal('password' in ctx, false);
  assert.ok(!String(ctx.lastError || '').includes('9063285877'));
});
