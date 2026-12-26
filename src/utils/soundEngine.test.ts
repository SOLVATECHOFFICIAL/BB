import assert from 'node:assert/strict';
import test from 'node:test';
import {
  SOUND_CATALOG,
  appendPushSoundParam,
  createDefaultSoundPreferences,
  getVibrationPatternForPush,
  isValidSoundEventId,
  resolveSoundForNotificationType,
  sanitizeSoundPreferences,
} from './soundEngine.ts';

test('default sound preferences enable automatic sounds with all 8 core events', () => {
  const prefs = createDefaultSoundPreferences();
  assert.equal(prefs.enabled, true);
  assert.equal(SOUND_CATALOG.length, 8);
  assert.ok(prefs.volume > 0 && prefs.volume <= 1);
  for (const item of SOUND_CATALOG) {
    assert.equal(prefs.events[item.id].enabled, true);
    assert.equal(prefs.events[item.id].preset, 'classic');
  }
});

test('resolveSoundForNotificationType maps real PHANTOM events accurately', () => {
  assert.equal(resolveSoundForNotificationType('whatsapp_connected'), 'connected');
  assert.equal(resolveSoundForNotificationType('whatsapp_disconnected'), 'disconnected');
  assert.equal(resolveSoundForNotificationType('session_revoked'), 'disconnected');
  assert.equal(resolveSoundForNotificationType('license_expired'), 'license_expired');
  assert.equal(resolveSoundForNotificationType('account_suspended'), 'license_expired');
  assert.equal(resolveSoundForNotificationType('payment_approved'), 'success');
  assert.equal(resolveSoundForNotificationType('licence_extended'), 'success');
  assert.equal(resolveSoundForNotificationType('payment_rejected'), 'error');
  assert.equal(resolveSoundForNotificationType('payment_submitted'), 'admin_payment');
  assert.equal(resolveSoundForNotificationType('admin_broadcast'), 'notification');
  assert.equal(resolveSoundForNotificationType('affiliate_application'), 'admin_payment');
  assert.equal(resolveSoundForNotificationType('affiliate_withdrawal_requested'), 'admin_payment');
  assert.equal(resolveSoundForNotificationType('affiliate_approved'), 'success');
  assert.equal(resolveSoundForNotificationType('affiliate_commission_credited'), 'success');
  assert.equal(resolveSoundForNotificationType('affiliate_withdrawal_paid'), 'success');
  assert.equal(resolveSoundForNotificationType('affiliate_rejected'), 'error');
  assert.equal(resolveSoundForNotificationType('affiliate_withdrawal_suspended'), 'license_expired');
  assert.equal(resolveSoundForNotificationType('affiliate_withdrawal_reinstated'), 'success');
  assert.equal(resolveSoundForNotificationType('affiliate_withdrawal_processing'), 'notification');
  assert.equal(resolveSoundForNotificationType('unknown_type', 'important'), 'notification');
  assert.equal(resolveSoundForNotificationType('', 'important'), 'license_expired');
});

test('getVibrationPatternForPush returns stronger patterns for urgent alerts', () => {
  const expired = getVibrationPatternForPush('license_expired');
  const normal = getVibrationPatternForPush('admin_broadcast', 'info');
  assert.ok(expired.length > normal.length);
  assert.deepEqual(getVibrationPatternForPush('whatsapp_disconnected'), [260, 100, 260]);
  assert.deepEqual(getVibrationPatternForPush('payment_approved'), [90, 60, 140]);
});

test('appendPushSoundParam attaches phantom_sound cleanly without breaking existing params or hashes', () => {
  assert.equal(
    appendPushSoundParam('/subscription', 'license_expired'),
    '/subscription?phantom_sound=license_expired'
  );
  assert.equal(
    appendPushSoundParam('/subscription?tab=plans#top', 'success'),
    '/subscription?tab=plans&phantom_sound=success#top'
  );
  assert.equal(
    appendPushSoundParam('/pair?phantom_sound=connected', 'error'),
    '/pair?phantom_sound=connected'
  );
  assert.equal(
    appendPushSoundParam('https://phantom.app/adm?x=1', 'admin_payment'),
    'https://phantom.app/adm?x=1&phantom_sound=admin_payment'
  );
});

test('sanitizeSoundPreferences clamps volume and falls back safely if custom audio is missing', () => {
  const clean = sanitizeSoundPreferences({
    enabled: true,
    volume: 99,
    events: {
      connected: { enabled: false, preset: 'custom', customDataUrl: null },
      success: {
        enabled: true,
        preset: 'custom',
        customDataUrl: 'data:audio/mpeg;base64,AAAA',
        customName: 'boom.mp3',
      },
    },
  });
  assert.equal(clean.volume, 1);
  assert.equal(clean.events.connected.enabled, false);
  assert.equal(clean.events.connected.preset, 'classic');
  assert.equal(clean.events.success.preset, 'custom');
  assert.equal(clean.events.success.customName, 'boom.mp3');
  assert.equal(isValidSoundEventId('license_expired'), true);
  assert.equal(isValidSoundEventId('nope'), false);
});
