import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_STATUS_AUTOMATION_CONFIG,
  HIDDEN_STATUS_APP_STATE_COLLECTIONS,
  STATUS_EXPIRY_MS,
  STATUS_LIKE_EMOJI,
  buildHiddenStatusStateSummary,
  extractContactRecordsFromMutations,
  extractUserStatusMuteJidsFromMutations,
  isPendingStatusExpired,
  isPosterHiddenFromAutomation,
  isStatusBroadcastJid,
  normalizeStatusContactJid,
  prunePendingStatuses,
  sanitizeExemptedHiddenJids,
  sanitizeStatusAutomationConfig,
  validateHiddenStatusExemptionUpdate,
} from './statusAutomation.ts';

test('sanitizeStatusAutomationConfig makes autoViewEnabled the owner of autoLikeEnabled and locks Like to green heart', () => {
  // Cannot enable Auto-Like while Auto-View is OFF
  const blockedLike = sanitizeStatusAutomationConfig(
    { autoViewEnabled: false, autoLikeEnabled: true, likeEmoji: '👍' },
    DEFAULT_STATUS_AUTOMATION_CONFIG
  );
  assert.equal(blockedLike.autoViewEnabled, false);
  assert.equal(blockedLike.autoLikeEnabled, false);
  assert.equal(blockedLike.likeEmoji, STATUS_LIKE_EMOJI);

  // Turning Auto-Like ON without Auto-View ON stays OFF
  const stillOff = sanitizeStatusAutomationConfig(
    { autoLikeEnabled: true },
    DEFAULT_STATUS_AUTOMATION_CONFIG
  );
  assert.equal(stillOff.autoViewEnabled, false);
  assert.equal(stillOff.autoLikeEnabled, false);

  // Enabling both works and locks Like to green heart
  const bothOn = sanitizeStatusAutomationConfig(
    { autoViewEnabled: true, autoLikeEnabled: true, likeEmoji: '🔥' },
    DEFAULT_STATUS_AUTOMATION_CONFIG
  );
  assert.equal(bothOn.autoViewEnabled, true);
  assert.equal(bothOn.autoLikeEnabled, true);
  assert.equal(bothOn.likeEmoji, '💚');

  // Turning Auto-View OFF automatically turns Auto-Like OFF
  const turnedOffView = sanitizeStatusAutomationConfig(
    { autoViewEnabled: false },
    bothOn
  );
  assert.equal(turnedOffView.autoViewEnabled, false);
  assert.equal(turnedOffView.autoLikeEnabled, false);
  assert.equal(turnedOffView.likeEmoji, '💚');
});

test('baileysManager never likes a status when Auto-View is OFF or before viewing it', () => {
  const source = fs.readFileSync(
    path.resolve(process.cwd(), 'server/baileysManager.ts'),
    'utf8'
  );
  const start = source.indexOf('private async handleIncomingStatus(');
  assert.ok(start >= 0);
  const block = source.slice(start, start + 4500);

  // Inside the !autoViewEnabled branch, there must be no react/sendMessage call
  const offStart = block.indexOf('if (!this.statusAutomationConfig.autoViewEnabled)');
  const offEnd = block.indexOf('this.statusProcessedIds.add(msgId);');
  assert.ok(offStart >= 0 && offEnd > offStart);
  const offBranch = block.slice(offStart, offEnd);
  assert.ok(!offBranch.includes('sendMessage('), 'must not send like when Auto-View is OFF');

  // When Auto-View is ON, liking must require viewed === true and autoViewEnabled === true
  assert.ok(
    block.includes('viewed &&') &&
      block.includes('this.statusAutomationConfig.autoViewEnabled &&') &&
      block.includes('this.statusAutomationConfig.autoLikeEnabled &&'),
    'must require viewed && autoViewEnabled && autoLikeEnabled before liking'
  );
});

test('isStatusBroadcastJid matches status@broadcast strictly', () => {
  assert.equal(isStatusBroadcastJid('status@broadcast'), true);
  assert.equal(isStatusBroadcastJid('12345@g.us'), false);
  assert.equal(isStatusBroadcastJid('2348012345678@s.whatsapp.net'), false);
});

test('prunePendingStatuses deduplicates and removes expired items', () => {
  const now = Date.now();
  const kept = prunePendingStatuses(
    [
      { id: 's1', posterJid: 'a@s.whatsapp.net', posterName: 'A', statusType: 'Image', receivedAt: new Date(now).toISOString(), expiresAtMs: now + STATUS_EXPIRY_MS },
      { id: 's1', posterJid: 'a@s.whatsapp.net', posterName: 'A', statusType: 'Image', receivedAt: new Date(now).toISOString(), expiresAtMs: now + STATUS_EXPIRY_MS },
      { id: 'expired', posterJid: 'b@s.whatsapp.net', posterName: 'B', statusType: 'Text', receivedAt: new Date(now - STATUS_EXPIRY_MS).toISOString(), expiresAtMs: now - 1000 },
    ],
    now
  );
  assert.equal(kept.length, 1);
  assert.equal(kept[0].id, 's1');
  assert.equal(isPendingStatusExpired({ expiresAtMs: now - 1 }, now), true);
  assert.equal(isPendingStatusExpired({ expiresAtMs: now + 1000 }, now), false);
});

test('normalizeStatusContactJid and sanitizeExemptedHiddenJids clean device suffixes and reject non-contacts', () => {
  assert.equal(
    normalizeStatusContactJid('2348012345678:4@s.whatsapp.net'),
    '2348012345678@s.whatsapp.net'
  );
  assert.equal(normalizeStatusContactJid('123@g.us'), null);
  assert.equal(normalizeStatusContactJid('status@broadcast'), null);
  assert.equal(normalizeStatusContactJid('99@newsletter'), null);
  assert.equal(normalizeStatusContactJid(''), null);

  assert.deepEqual(
    sanitizeExemptedHiddenJids([
      '2348012345678:2@s.whatsapp.net',
      '2348012345678@s.whatsapp.net',
      '123@g.us',
      42,
      '68561166942242@lid',
    ]),
    ['2348012345678@s.whatsapp.net', '68561166942242@lid']
  );
});

test('extractUserStatusMuteJidsFromMutations tracks userStatusMute, Uint8Array indexes, unmute, and REMOVE actions', () => {
  const enc = new TextEncoder();
  const hidden = extractUserStatusMuteJidsFromMutations([
    {
      operation: 0,
      index: ['userStatusMute', '2348000000001@s.whatsapp.net'],
      syncAction: { value: { userStatusMuteAction: { muted: true } } },
    },
    {
      operation: 0,
      syncAction: {
        index: enc.encode(JSON.stringify(['userStatusMute', '2348000000005@s.whatsapp.net'])),
        value: { userStatusMuteAction: { muted: true } },
      },
    },
    {
      operation: 0,
      index: ['user_status_mute', '2348000000006@s.whatsapp.net'],
      syncAction: { value: { userStatusMuteAction: { muted: true } } },
    },
    {
      operation: 0,
      syncAction: {
        index: ['userStatusMute', '2348000000002@s.whatsapp.net'],
        value: { userStatusMuteAction: { muted: true } },
      },
    },
    {
      operation: 0,
      syncAction: {
        index: ['userStatusMute', '2348000000003@s.whatsapp.net'],
        value: { userStatusMuteAction: { muted: true } },
      },
    },
    {
      operation: 0,
      syncAction: {
        index: ['userStatusMute', '2348000000002@s.whatsapp.net'],
        value: { userStatusMuteAction: { muted: false } },
      },
    },
    {
      operation: 1,
      syncAction: {
        index: enc.encode(JSON.stringify(['userStatusMute', '2348000000003@s.whatsapp.net'])),
      },
    },
    {
      operation: 0,
      syncAction: {
        index: ['mute', '2348000000004@s.whatsapp.net'],
        value: {},
      },
    },
  ]);

  assert.deepEqual(
    [...hidden].sort(),
    [
      '2348000000001@s.whatsapp.net',
      '2348000000005@s.whatsapp.net',
      '2348000000006@s.whatsapp.net',
    ].sort()
  );
  assert.equal(HIDDEN_STATUS_APP_STATE_COLLECTIONS[0], 'regular_high');
});

test('baileysManager scans regular_high and critical_unblock_low, checks error nodes, and deduplicates aliases', () => {
  const source = fs.readFileSync(
    path.resolve(process.cwd(), 'server/baileysManager.ts'),
    'utf8'
  );
  const start = source.indexOf('public async scanHiddenStatuses(');
  assert.ok(start >= 0);
  const block = source.slice(start, start + 6500);
  assert.ok(block.includes("'regular_high'"), 'must scan regular_high');
  assert.ok(block.includes("'regular_low'"), 'must scan regular_low');
  assert.ok(block.includes("'regular'"), 'must scan regular');
  assert.ok(block.includes("'critical_unblock_low'"), 'must scan critical_unblock_low for contact names');
  assert.ok(block.includes("colNode?.attrs?.type === 'error'"), 'must check error nodes');
  assert.ok(block.includes('extractContactRecordsFromMutations('), 'must extract contact names');
  const rebuildStart = source.indexOf('private rebuildHiddenStatusState(');
  const rebuildBlock = source.slice(rebuildStart, rebuildStart + 2500);
  assert.ok(
    rebuildBlock.includes('for (const a of aliases) seen.add(a);'),
    'must deduplicate across all PN/LID aliases'
  );
});

test('extractContactRecordsFromMutations parses contactAction and lidContactAction saved WhatsApp names', () => {
  const enc = new TextEncoder();
  const records = extractContactRecordsFromMutations([
    {
      operation: 0,
      index: ['contact', '2348012345678@s.whatsapp.net'],
      syncAction: {
        value: {
          contactAction: {
            fullName: 'Big Bro ❤️💯',
            lidJid: '1234567890@lid',
          },
        },
      },
    },
    {
      operation: 0,
      syncAction: {
        index: enc.encode(JSON.stringify(['lid_contact', '9876543210@lid'])),
        value: {
          lidContactAction: {
            fullName: 'Layothriftwear',
          },
        },
      },
    },
    {
      operation: 1,
      index: ['contact', '2348099999999@s.whatsapp.net'],
      syncAction: { value: { contactAction: { fullName: 'Removed Contact' } } },
    },
  ]);

  assert.equal(records.length, 2);
  assert.deepEqual(records[0], {
    id: '2348012345678@s.whatsapp.net',
    lid: '1234567890@lid',
    phoneNumber: '2348012345678@s.whatsapp.net',
    name: 'Big Bro ❤️💯',
  });
  assert.deepEqual(records[1], {
    id: '9876543210@lid',
    lid: '9876543210@lid',
    name: 'Layothriftwear',
  });
});

test('isPosterHiddenFromAutomation respects LID/PN aliases and exemptions', () => {
  const waHidden = new Set(['2348011111111@s.whatsapp.net']);
  const exempted = new Set(['1111122222@lid']);

  // Hidden by PN alias, not exempted -> blocked
  assert.equal(
    isPosterHiddenFromAutomation({
      candidateJids: ['999999@lid', '2348011111111@s.whatsapp.net'],
      whatsappHiddenJids: waHidden,
      exemptedJids: new Set(),
    }),
    true
  );

  // Hidden by PN, exempted by LID alias -> allowed
  assert.equal(
    isPosterHiddenFromAutomation({
      candidateJids: ['1111122222@lid', '2348011111111@s.whatsapp.net'],
      whatsappHiddenJids: waHidden,
      exemptedJids: exempted,
    }),
    false
  );

  // Not hidden in WhatsApp -> allowed
  assert.equal(
    isPosterHiddenFromAutomation({
      candidateJids: ['2348099999999@s.whatsapp.net'],
      whatsappHiddenJids: waHidden,
      exemptedJids: new Set(),
    }),
    false
  );
});

test('validateHiddenStatusExemptionUpdate enforces one-way rule', () => {
  const waHidden = new Set(['2348011111111@s.whatsapp.net']);
  const exempted = new Set(['2348022222222@s.whatsapp.net']);

  // Cannot exempt a normal contact
  const exemptNormal = validateHiddenStatusExemptionUpdate({
    targetJid: '2348099999999@s.whatsapp.net',
    exempted: true,
    whatsappHiddenJids: waHidden,
    currentExemptedJids: exempted,
  });
  assert.equal(exemptNormal.ok, false);

  // Cannot put a normal contact into hidden
  const hideNormal = validateHiddenStatusExemptionUpdate({
    targetJid: '2348099999999@s.whatsapp.net',
    exempted: false,
    whatsappHiddenJids: waHidden,
    currentExemptedJids: exempted,
  });
  assert.equal(hideNormal.ok, false);

  // Can exempt a real hidden WhatsApp contact
  const exemptHidden = validateHiddenStatusExemptionUpdate({
    targetJid: '2348011111111:5@s.whatsapp.net',
    exempted: true,
    whatsappHiddenJids: waHidden,
    currentExemptedJids: exempted,
  });
  assert.deepEqual(exemptHidden, { ok: true, canonicalJid: '2348011111111@s.whatsapp.net' });

  // Can return a previously exempted contact back to hidden even before next scan
  const returnExempt = validateHiddenStatusExemptionUpdate({
    targetJid: '2348022222222@s.whatsapp.net',
    exempted: false,
    whatsappHiddenJids: waHidden,
    currentExemptedJids: exempted,
  });
  assert.deepEqual(returnExempt, { ok: true, canonicalJid: '2348022222222@s.whatsapp.net' });
});

test('buildHiddenStatusStateSummary counts skipped vs exempted and sorts skipped first', () => {
  const summary = buildHiddenStatusStateSummary({
    contacts: [
      { jid: '3@s.whatsapp.net', displayName: 'Zoe', exempted: true },
      { jid: '1@s.whatsapp.net', displayName: 'Bola', exempted: false },
      { jid: '2@s.whatsapp.net', displayName: 'Ada', exempted: false },
    ],
    exemptedJids: ['3@s.whatsapp.net'],
    scanning: false,
    lastScannedAt: '2026-12-21T00:00:00.000Z',
    scanError: null,
  });
  assert.equal(summary.totalHiddenCount, 3);
  assert.equal(summary.blockedCount, 2);
  assert.equal(summary.exemptedCount, 1);
  assert.deepEqual(
    summary.contacts.map((c) => c.displayName),
    ['Ada', 'Bola', 'Zoe']
  );
});
