import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_BATCH_WINDOW_SECONDS,
  DEFAULT_GREETING_DEDUPE_COOLDOWN_MS,
  MIN_BATCH_WINDOW_SECONDS,
  buildGreetingBatchPlans,
  createDefaultGroupGreetingSettings,
  diffGroupParticipants,
  electGroupGreetingAdmin,
  evaluateGreetingAdminAccess,
  isGroupGreetingFullyEnabled,
  isParticipantRecentlyGreeted,
  buildGreetingEventKey,
} from './groupGreetings';

test('single join (+1) formats single welcome message with mention', () => {
  const settings = createDefaultGroupGreetingSettings({ enabled: true, batchWindowSeconds: 90 });
  const plans = buildGreetingBatchPlans({
    events: [
      {
        groupJid: '123@g.us',
        action: 'join',
        participantJid: '2348011111111@s.whatsapp.net',
        displayName: 'Tunde',
        timestampMs: 1_000_000,
        source: 'live',
      },
    ],
    settingsByGroup: { '123@g.us': settings },
    groupNames: { '123@g.us': 'VIP Hub' },
  });

  assert.equal(plans.length, 1);
  assert.equal(plans[0].mode, 'single');
  assert.equal(plans[0].mentions.length, 1);
  assert.match(plans[0].text, /@2348011111111/);
  assert.match(plans[0].text, /VIP Hub/);
});

test('bulk joins (+2 / +3) within short window combine into one short message', () => {
  const settings = createDefaultGroupGreetingSettings({ enabled: true, batchWindowSeconds: 120 });
  const base = 2_000_000;
  const plans = buildGreetingBatchPlans({
    events: [
      {
        groupJid: '123@g.us',
        action: 'join',
        participantJid: '2348011111111@s.whatsapp.net',
        displayName: 'Ada',
        timestampMs: base,
        source: 'live',
      },
      {
        groupJid: '123@g.us',
        action: 'join',
        participantJid: '2348022222222@s.whatsapp.net',
        displayName: 'Bola',
        timestampMs: base + 30_000,
        source: 'live',
      },
      {
        groupJid: '123@g.us',
        action: 'join',
        participantJid: '2348033333333@s.whatsapp.net',
        displayName: 'Chidi',
        timestampMs: base + 60_000,
        source: 'catchup_24h',
      },
    ],
    settingsByGroup: { '123@g.us': settings },
    groupNames: { '123@g.us': 'Devs' },
  });

  assert.equal(plans.length, 1);
  assert.equal(plans[0].mode, 'bulk');
  assert.equal(plans[0].source, 'catchup_24h');
  assert.equal(plans[0].participants.length, 3);
  assert.match(plans[0].text, /3 new members/);
  assert.match(plans[0].text, /@2348011111111/);
  assert.match(plans[0].text, /@2348022222222/);
  assert.match(plans[0].text, /@2348033333333/);
});

test('spaced-apart leaves (-1 then -1 later) stay separate individual goodbyes', () => {
  const settings = createDefaultGroupGreetingSettings({ enabled: true, batchWindowSeconds: 60 });
  const plans = buildGreetingBatchPlans({
    events: [
      {
        groupJid: '123@g.us',
        action: 'leave',
        participantJid: '2348011111111@s.whatsapp.net',
        displayName: 'Musa',
        timestampMs: 1_000_000,
        source: 'live',
      },
      {
        groupJid: '123@g.us',
        action: 'leave',
        participantJid: '2348022222222@s.whatsapp.net',
        displayName: 'Kemi',
        timestampMs: 1_000_000 + 180_000,
        source: 'live',
      },
    ],
    settingsByGroup: { '123@g.us': settings },
    groupNames: { '123@g.us': 'Family' },
  });

  assert.equal(plans.length, 2);
  assert.equal(plans[0].mode, 'single');
  assert.equal(plans[1].mode, 'single');
});

test('bulk leaves (-2 within short window) combine into one goodbye message', () => {
  const settings = createDefaultGroupGreetingSettings({ enabled: true, batchWindowSeconds: 90 });
  const plans = buildGreetingBatchPlans({
    events: [
      {
        groupJid: '123@g.us',
        action: 'leave',
        participantJid: '2348011111111@s.whatsapp.net',
        displayName: 'Musa',
        timestampMs: 5_000_000,
        source: 'live',
      },
      {
        groupJid: '123@g.us',
        action: 'leave',
        participantJid: '2348022222222@s.whatsapp.net',
        displayName: 'Kemi',
        timestampMs: 5_020_000,
        source: 'live',
      },
    ],
    settingsByGroup: { '123@g.us': settings },
    groupNames: { '123@g.us': 'Squad' },
  });

  assert.equal(plans.length, 1);
  assert.equal(plans[0].mode, 'bulk');
  assert.match(plans[0].text, /2 members left/);
});

test('non-admin members are blocked from enabling greetings', () => {
  const result = evaluateGreetingAdminAccess({
    groupJid: '123@g.us',
    isAdmin: false,
    connectedAdminJid: '2348011111111@s.whatsapp.net',
  });
  assert.equal(result.allowed, false);
  assert.match(result.reason ?? '', /Only group admins/i);
});

test('second admin is warned and blocked when another admin already claimed the group', () => {
  const claim = {
    groupJid: '123@g.us',
    adminJid: '2348099999999@s.whatsapp.net',
    adminName: 'Solomon',
    claimedAt: '2026-12-20T00:00:00.000Z',
    updatedAt: '2026-12-20T00:00:00.000Z',
  };
  const otherAdmin = evaluateGreetingAdminAccess({
    groupJid: '123@g.us',
    isAdmin: true,
    connectedAdminJid: '2348011111111@s.whatsapp.net',
    existingClaim: claim,
  });
  assert.equal(otherAdmin.allowed, false);
  assert.equal(otherAdmin.claimedByOther?.adminName, 'Solomon');

  const sameAdmin = evaluateGreetingAdminAccess({
    groupJid: '123@g.us',
    isAdmin: true,
    connectedAdminJid: '2348099999999:12@s.whatsapp.net',
    existingClaim: claim,
  });
  assert.equal(sameAdmin.allowed, true);
});

test('electGroupGreetingAdmin picks earliest claim deterministically across multiple admins', () => {
  const winner = electGroupGreetingAdmin([
    {
      groupJid: '123@g.us',
      adminJid: '2348022222222@s.whatsapp.net',
      adminName: 'Second',
      claimedAt: '2026-12-20T00:05:00.000Z',
      updatedAt: '2026-12-20T00:05:00.000Z',
    },
    {
      groupJid: '123@g.us',
      adminJid: '2348011111111@s.whatsapp.net',
      adminName: 'First',
      claimedAt: '2026-12-20T00:01:00.000Z',
      updatedAt: '2026-12-20T00:01:00.000Z',
    },
  ]);
  assert.equal(winner?.adminName, 'First');
});

test('diffGroupParticipants creates baseline safely first, then detects offline joins & leaves', () => {
  const baseline = diffGroupParticipants({
    previousJids: undefined,
    currentJids: ['a@s.whatsapp.net', 'b@s.whatsapp.net'],
  });
  assert.equal(baseline.hasBaseline, false);
  assert.equal(baseline.joined.length, 0);
  assert.equal(baseline.left.length, 0);

  const delta = diffGroupParticipants({
    previousJids: ['a@s.whatsapp.net', 'b@s.whatsapp.net'],
    currentJids: ['b@s.whatsapp.net', 'c@s.whatsapp.net', 'd@s.whatsapp.net'],
  });
  assert.equal(delta.hasBaseline, true);
  assert.deepEqual(delta.joined, ['c@s.whatsapp.net', 'd@s.whatsapp.net']);
  assert.deepEqual(delta.left, ['a@s.whatsapp.net']);
});

test('recent greeting ledger prevents double-greeting same participant', () => {
  const now = 10_000_000;
  const ledger = [
    {
      key: buildGreetingEventKey({
        groupJid: '123@g.us',
        action: 'join',
        participantJid: '2348011111111@s.whatsapp.net',
        bucketMs: now,
      }),
      timestampMs: now,
    },
  ];
  assert.equal(
    isParticipantRecentlyGreeted({
      ledger,
      groupJid: '123@g.us',
      action: 'join',
      participantJid: '2348011111111:5@s.whatsapp.net',
      nowMs: now + 60_000,
    }),
    true
  );
  assert.equal(
    isParticipantRecentlyGreeted({
      ledger,
      groupJid: '123@g.us',
      action: 'join',
      participantJid: '2348011111111@s.whatsapp.net',
      nowMs: now + 30 * 60 * 1000,
    }),
    false
  );
});

test('default group greeting batch window is 10s with 5s minimum and 90s dedupe cooldown', () => {
  assert.equal(DEFAULT_BATCH_WINDOW_SECONDS, 10);
  assert.equal(MIN_BATCH_WINDOW_SECONDS, 5);
  assert.equal(DEFAULT_GREETING_DEDUPE_COOLDOWN_MS, 90 * 1000);
  const defaults = createDefaultGroupGreetingSettings();
  assert.equal(defaults.batchWindowSeconds, 10);
});

test('isGroupGreetingFullyEnabled enforces master, admin, group enabled, and action flags identically', () => {
  const settings = createDefaultGroupGreetingSettings({
    enabled: false,
    welcomeEnabled: true,
    goodbyeEnabled: false,
  });
  assert.equal(
    isGroupGreetingFullyEnabled({ masterEnabled: true, isAdmin: true, settings, action: 'join' }),
    false
  );
  assert.equal(
    isGroupGreetingFullyEnabled({
      masterEnabled: true,
      isAdmin: true,
      settings: { ...settings, enabled: true },
      action: 'join',
    }),
    true
  );
  assert.equal(
    isGroupGreetingFullyEnabled({
      masterEnabled: true,
      isAdmin: true,
      settings: { ...settings, enabled: true },
      action: 'leave',
    }),
    false
  );
  assert.equal(
    isGroupGreetingFullyEnabled({
      masterEnabled: false,
      isAdmin: true,
      settings: { ...settings, enabled: true },
      action: 'join',
    }),
    false
  );
  assert.equal(
    isGroupGreetingFullyEnabled({
      masterEnabled: true,
      isAdmin: false,
      settings: { ...settings, enabled: true },
      action: 'join',
    }),
    false
  );
});

test('whitespace in @lid display name is sanitized so mention token stays intact', () => {
  const settings = createDefaultGroupGreetingSettings({ enabled: true });
  const plans = buildGreetingBatchPlans({
    events: [
      {
        groupJid: '123@g.us',
        action: 'join',
        participantJid: '998877665544@lid',
        displayName: 'John Doe',
        timestampMs: 5_000_000,
        source: 'live',
      },
    ],
    settingsByGroup: { '123@g.us': settings },
    groupNames: { '123@g.us': 'Builders' },
  });
  assert.equal(plans.length, 1);
  assert.match(plans[0].text, /@John_Doe/);
});
