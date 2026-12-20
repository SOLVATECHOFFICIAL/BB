import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_STATUS_AUTOMATION_CONFIG,
  STATUS_EXPIRY_MS,
  STATUS_LIKE_EMOJI,
  isPendingStatusExpired,
  isStatusBroadcastJid,
  prunePendingStatuses,
  sanitizeStatusAutomationConfig,
} from './statusAutomation.ts';

test('sanitizeStatusAutomationConfig lets autoLikeEnabled toggle independently and locks Like to green heart', () => {
  const independentLike = sanitizeStatusAutomationConfig(
    { autoViewEnabled: false, autoLikeEnabled: true, likeEmoji: '👍' },
    DEFAULT_STATUS_AUTOMATION_CONFIG
  );
  assert.equal(independentLike.autoViewEnabled, false);
  assert.equal(independentLike.autoLikeEnabled, true);
  assert.equal(independentLike.likeEmoji, STATUS_LIKE_EMOJI);

  const bothOn = sanitizeStatusAutomationConfig(
    { autoViewEnabled: true, autoLikeEnabled: true, likeEmoji: '🔥' },
    independentLike
  );
  assert.equal(bothOn.autoViewEnabled, true);
  assert.equal(bothOn.autoLikeEnabled, true);
  assert.equal(bothOn.likeEmoji, '💚');

  const turnedOffView = sanitizeStatusAutomationConfig(
    { autoViewEnabled: false },
    bothOn
  );
  assert.equal(turnedOffView.autoViewEnabled, false);
  assert.equal(turnedOffView.autoLikeEnabled, true);
  assert.equal(turnedOffView.likeEmoji, '💚');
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
