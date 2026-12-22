import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildAdminWhatsAppSupportUrl,
  matchEntitiesByQuery,
  redactAdminPhone,
  sanitizeHistoryTurns,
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
  assert.equal(sanitizeNavigateTab('controls'), 'automation');
  assert.equal(sanitizeNavigateTab('alerts'), 'notifications');
  assert.equal(sanitizeNavigateTab('reply'), 'autoreply');
  assert.equal(sanitizeNavigateTab('plans'), 'subscription');
  assert.equal(sanitizeNavigateTab('channels'), 'channel_check');
  assert.equal(sanitizeNavigateTab('groups'), 'groups');
  assert.equal(sanitizeNavigateTab('invalid_tab'), null);
});

test('sanitizeHistoryTurns redacts phone numbers and bounds history length', () => {
  const raw = Array.from({ length: 20 }, (_, i) => ({
    role: i % 2 === 0 ? 'user' : 'assistant',
    text: i === 19 ? 'Reach admin at 09063285877' : `msg ${i}`,
  }));
  const cleaned = sanitizeHistoryTurns(raw);
  assert.equal(cleaned.length, 14);
  assert.ok(!cleaned[cleaned.length - 1].text.includes('09063285877'));
});
