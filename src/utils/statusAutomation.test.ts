import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_STATUS_AUTOMATION_CONFIG,
  STATUS_LIKE_EMOJI,
  isStatusBroadcastJid,
  sanitizeStatusAutomationConfig,
} from './statusAutomation.ts';

test('sanitizeStatusAutomationConfig forces autoLikeEnabled off when autoViewEnabled is off and locks Like to green heart', () => {
  const blocked = sanitizeStatusAutomationConfig(
    { autoViewEnabled: false, autoLikeEnabled: true, likeEmoji: '👍' },
    DEFAULT_STATUS_AUTOMATION_CONFIG
  );
  assert.equal(blocked.autoViewEnabled, false);
  assert.equal(blocked.autoLikeEnabled, false);
  assert.equal(blocked.likeEmoji, STATUS_LIKE_EMOJI);

  const enabled = sanitizeStatusAutomationConfig(
    { autoViewEnabled: true, autoLikeEnabled: true, likeEmoji: '🔥' },
    blocked
  );
  assert.equal(enabled.autoViewEnabled, true);
  assert.equal(enabled.autoLikeEnabled, true);
  assert.equal(enabled.likeEmoji, '💚');

  const turnedOffView = sanitizeStatusAutomationConfig(
    { autoViewEnabled: false },
    enabled
  );
  assert.equal(turnedOffView.autoViewEnabled, false);
  assert.equal(turnedOffView.autoLikeEnabled, false);
  assert.equal(turnedOffView.likeEmoji, '💚');
});

test('isStatusBroadcastJid matches status@broadcast strictly', () => {
  assert.equal(isStatusBroadcastJid('status@broadcast'), true);
  assert.equal(isStatusBroadcastJid('12345@g.us'), false);
  assert.equal(isStatusBroadcastJid('2348012345678@s.whatsapp.net'), false);
});
