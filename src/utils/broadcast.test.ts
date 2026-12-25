import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BROADCAST_MAX_RECIPIENTS,
  BROADCAST_SLOT_GAP_MS,
  canResumeBroadcast,
  canSendBroadcastNow,
  dedupeDirectContacts,
  extractDirectChatJidsFromAppStateMutations,
  findNextAvailableBroadcastSlot,
  getActiveRestBufferUntilMs,
  getBestRescheduleSlot,
  getBroadcastInitials,
  isBroadcastLockedForEdit,
  isoToWatDateTimeInput,
  mergePermanentDirectUser,
  pickBroadcastTemplateVariant,
  renderBroadcastMessage,
  resolveDirectUserDisplayName,
  sanitizeBroadcastTemplates,
  splitBroadcastRecipients,
  validateBroadcastScheduleTime,
  watDateTimeInputToIso,
  type BroadcastRecord,
} from './broadcast.ts';

function makeBroadcast(overrides: Partial<BroadcastRecord> = {}): BroadcastRecord {
  const nowIso = new Date('2026-12-25T10:00:00.000Z').toISOString();
  return {
    id: overrides.id ?? 'b1',
    ownerUid: 'u1',
    title: overrides.title ?? 'Holiday Note',
    message: overrides.message ?? 'Hello {name}',
    directRecipients: [],
    groupRecipients: [],
    totalSelected: 0,
    status: 'scheduled',
    pauseReason: null,
    scheduledAt: overrides.scheduledAt ?? '2026-12-25T13:00:00.000Z',
    startedAt: null,
    activeSendStartedAt: null,
    pausedAt: null,
    completedAt: null,
    cooldownUntil: null,
    offlineSinceAt: null,
    remindersSentCount: 0,
    preparedQueue: [],
    sentKeys: [],
    failedItems: [],
    skippedItems: [],
    createdAt: nowIso,
    updatedAt: nowIso,
    ...overrides,
  };
}

test('Option A 30-min spacing blocks both sides around an existing schedule and allows >= 30m', () => {
  const nowMs = Date.parse('2026-12-25T10:00:00.000Z');
  const existing = [makeBroadcast({ id: 'a', scheduledAt: '2026-12-25T13:00:00.000Z' })]; // 2:00 PM WAT

  // Blocked inside 1:31 PM - 2:29 PM WAT (12:31 - 13:29 UTC)
  assert.equal(
    validateBroadcastScheduleTime({ scheduledAtIso: '2026-12-25T12:31:00.000Z', existing, nowMs }).ok,
    false
  );
  assert.equal(
    validateBroadcastScheduleTime({ scheduledAtIso: '2026-12-25T13:29:00.000Z', existing, nowMs }).ok,
    false
  );
  // Allowed exactly 30 min before & 30 min after
  assert.equal(
    validateBroadcastScheduleTime({ scheduledAtIso: '2026-12-25T12:30:00.000Z', existing, nowMs }).ok,
    true
  );
  assert.equal(
    validateBroadcastScheduleTime({ scheduledAtIso: '2026-12-25T13:30:00.000Z', existing, nowMs }).ok,
    true
  );
  // Editing excludes itself
  assert.equal(
    validateBroadcastScheduleTime({
      scheduledAtIso: '2026-12-25T13:10:00.000Z',
      existing,
      excludeId: 'a',
      nowMs,
    }).ok,
    true
  );
});

test('Schedule validation enforces 1-min minimum and 30-day maximum ahead', () => {
  const nowMs = Date.parse('2026-12-25T10:00:00.000Z');
  assert.equal(
    validateBroadcastScheduleTime({
      scheduledAtIso: new Date(nowMs + 30_000).toISOString(),
      existing: [],
      nowMs,
    }).ok,
    false
  );
  assert.equal(
    validateBroadcastScheduleTime({
      scheduledAtIso: new Date(nowMs + 31 * 24 * 60 * 60_000).toISOString(),
      existing: [],
      nowMs,
    }).ok,
    false
  );
  assert.equal(
    validateBroadcastScheduleTime({
      scheduledAtIso: new Date(nowMs + 29 * 24 * 60 * 60_000).toISOString(),
      existing: [],
      nowMs,
    }).ok,
    true
  );
});

test('findNextAvailableBroadcastSlot jumps over occupied 30-min blocks', () => {
  const nowMs = Date.parse('2026-12-25T10:00:00.000Z');
  const existing = [
    makeBroadcast({ id: 'a', scheduledAt: '2026-12-25T13:00:00.000Z' }),
    makeBroadcast({ id: 'b', scheduledAt: '2026-12-25T13:30:00.000Z' }),
  ];
  const nextIso = findNextAvailableBroadcastSlot({
    afterMs: Date.parse('2026-12-25T13:00:00.000Z') + BROADCAST_SLOT_GAP_MS,
    existing,
    nowMs,
  });
  assert.equal(nextIso, '2026-12-25T14:00:00.000Z');
});

test('10-second edit lock freezes scheduled broadcasts right before send', () => {
  const b = makeBroadcast({ scheduledAt: '2026-12-25T13:00:00.000Z' });
  assert.equal(isBroadcastLockedForEdit(b, Date.parse('2026-12-25T12:59:49.000Z')), false);
  assert.equal(isBroadcastLockedForEdit(b, Date.parse('2026-12-25T12:59:50.000Z')), true);
  assert.equal(isBroadcastLockedForEdit(makeBroadcast({ status: 'sending' }), 0), true);
  assert.equal(isBroadcastLockedForEdit(makeBroadcast({ status: 'paused' }), 0), false);
});

test('canSendBroadcastNow and canResumeBroadcast enforce single active lock, 5m 1s rest buffer, and upcoming schedule clearance', () => {
  const nowMs = Date.parse('2026-12-25T15:00:00.000Z'); // 4:00 PM WAT
  const active = makeBroadcast({ id: 'run', status: 'sending', title: 'Live' });
  const upcoming410 = makeBroadcast({
    id: 'up',
    status: 'scheduled',
    scheduledAt: '2026-12-25T15:10:00.000Z', // 4:10 PM WAT (10 min away)
    title: '4:10 PM Batch',
  });
  const bigPaused = makeBroadcast({
    id: 'p_big',
    status: 'paused',
    title: 'Paused Large',
    totalSelected: 300, // ~12 min remaining — would collide into 4:10 PM!
  });
  const tinyPaused = makeBroadcast({
    id: 'p_tiny',
    status: 'paused',
    title: 'Paused Tiny',
    totalSelected: 20, // ~48s remaining + 5m 1s rest + 10s lock < 10 min -> fits cleanly!
  });
  const coolingCompleted = makeBroadcast({
    id: 'done',
    status: 'completed',
    title: 'Finished',
    cooldownUntil: new Date(nowMs + 4 * 60_000).toISOString(),
  });
  const coolingYielded = makeBroadcast({
    id: 'yld',
    status: 'paused',
    pauseReason: 'yielded',
    title: 'Yielded',
    totalSelected: 20,
    cooldownUntil: new Date(nowMs + 5 * 60_000).toISOString(),
  });

  // Active running always blocks
  assert.equal(canSendBroadcastNow({ existing: [active], nowMs }).ok, false);
  assert.equal(canResumeBroadcast({ target: tinyPaused, existing: [tinyPaused, active], nowMs }).ok, false);

  // Reconnect at 4:00 PM with 4:10 PM schedule: large paused is blocked, tiny paused fits with 5m 1s rest!
  assert.equal(
    canResumeBroadcast({ target: bigPaused, existing: [bigPaused, upcoming410], nowMs }).ok,
    false
  );
  assert.equal(
    canResumeBroadcast({ target: tinyPaused, existing: [tinyPaused, upcoming410], nowMs }).ok,
    true
  );

  // Exact 5m 1s rest buffer blocks Resume & Send Now right after completed or yielded broadcast
  assert.equal(
    canSendBroadcastNow({ existing: [coolingCompleted], nowMs }).ok,
    false
  );
  assert.equal(
    canResumeBroadcast({ target: tinyPaused, existing: [tinyPaused, coolingCompleted], nowMs }).ok,
    false
  );
  assert.equal(
    canResumeBroadcast({ target: coolingYielded, existing: [coolingYielded], nowMs }).ok,
    false
  );
  assert.equal(
    canSendBroadcastNow({
      existing: [upcoming410],
      estimatedDurationMs: 20_000, // 20s + 5m 1s + 10s < 10m
      nowMs,
    }).ok,
    true
  );
  assert.equal(
    canSendBroadcastNow({
      existing: [upcoming410],
      estimatedDurationMs: 8 * 60_000, // 8m + 5m 1s > 10m
      nowMs,
    }).ok,
    false
  );
});

test('splitBroadcastRecipients cleanly caps Batch 1 at 600 and shifts overflow to Batch 2', () => {
  const direct = Array.from({ length: 580 }, (_, i) => ({
    jid: `234800000${String(i).padStart(4, '0')}@s.whatsapp.net`,
    kind: 'direct' as const,
    name: `User ${i}`,
  }));
  const groups = Array.from({ length: 50 }, (_, i) => ({
    jid: `120363000${i}@g.us`,
    kind: 'group' as const,
    name: `Group ${i}`,
  }));
  const res = splitBroadcastRecipients({ direct, groups });
  assert.equal(res.batch1Direct.length, 580);
  assert.equal(res.batch1Groups.length, 20);
  assert.equal(res.batch1Direct.length + res.batch1Groups.length, BROADCAST_MAX_RECIPIENTS);
  assert.equal(res.batch2Direct.length, 0);
  assert.equal(res.batch2Groups.length, 30);
});

test('dedupeDirectContacts merges duplicate phone entries and prefers real names + PN JID', () => {
  const list = dedupeDirectContacts([
    { jid: '12345@lid', name: '', phone: '+2348012345678', hasChatted: false },
    { jid: '2348012345678@s.whatsapp.net', name: 'Ada Obi', phone: '+2348012345678', hasChatted: true },
  ]);
  assert.equal(list.length, 1);
  assert.equal(list[0].jid, '2348012345678@s.whatsapp.net');
  assert.equal(list[0].name, 'Ada Obi');
  assert.equal(list[0].hasChatted, true);
});

test('renderBroadcastMessage substitutes placeholders with safe fallbacks and WAT helpers round-trip', () => {
  assert.equal(
    renderBroadcastMessage('Happy New Year {name}!', { kind: 'direct', name: 'Chidi Eze' }),
    'Happy New Year Chidi!'
  );
  assert.equal(
    renderBroadcastMessage('Happy New Year {name}!', { kind: 'direct', name: '+2348012345678' }),
    'Happy New Year there!'
  );
  assert.equal(
    renderBroadcastMessage('Hello {group}!', { kind: 'group', name: 'VIP Club' }),
    'Hello VIP Club!'
  );
  const input = '2027-01-01T00:00';
  const iso = watDateTimeInputToIso(input);
  assert.equal(iso, '2026-12-31T23:00:00.000Z');
  assert.equal(isoToWatDateTimeInput(iso), input);
});

test('getActiveRestBufferUntilMs and getBestRescheduleSlot respect manual/yielded cooldowns and 30-min spacing', () => {
  const nowMs = Date.parse('2026-12-25T15:00:00.000Z'); // 4:00 PM WAT
  const manualPaused = makeBroadcast({
    id: 'm1',
    status: 'paused',
    pauseReason: 'manual',
    cooldownUntil: new Date(nowMs + 4 * 60_000 + 30_000).toISOString(),
  });
  const upcoming410 = makeBroadcast({
    id: 's1',
    status: 'scheduled',
    scheduledAt: '2026-12-25T15:10:00.000Z', // 4:10 PM WAT
  });
  const missed = makeBroadcast({
    id: 'miss',
    status: 'paused',
    pauseReason: 'missed_window',
    totalSelected: 300,
  });

  const restUntil = getActiveRestBufferUntilMs([manualPaused, upcoming410], nowMs);
  assert.equal(restUntil, Date.parse(manualPaused.cooldownUntil!));

  const slot = getBestRescheduleSlot({
    target: missed,
    existing: [manualPaused, upcoming410, missed],
    nowMs,
  });
  assert.ok(Date.parse(slot.iso) >= Date.parse(upcoming410.scheduledAt!) + BROADCAST_SLOT_GAP_MS);
  assert.ok(slot.label.length > 0);
});

test('dedupeDirectContacts preserves newest lastChatAt and avatarUrl while sorting recent first, and getBroadcastInitials handles names and phones', () => {
  const list = dedupeDirectContacts([
    { jid: '2348011111111@s.whatsapp.net', name: 'Old Chat', phone: '+2348011111111', hasChatted: true, lastChatAt: 1000, avatarUrl: null },
    { jid: '2348022222222@s.whatsapp.net', name: 'New Chat', phone: '+2348022222222', hasChatted: true, lastChatAt: 5000, avatarUrl: 'https://img.example/a.jpg' },
    { jid: '2348022222222@s.whatsapp.net', name: '', phone: '+2348022222222', hasChatted: true, lastChatAt: 9000, avatarUrl: null },
  ]);
  assert.equal(list.length, 2);
  assert.equal(list[0].name, 'New Chat');
  assert.equal(list[0].lastChatAt, 9000);
  assert.equal(list[0].avatarUrl, 'https://img.example/a.jpg');
  assert.equal(list[1].name, 'Old Chat');

  assert.equal(getBroadcastInitials('Ada Obi'), 'AO');
  assert.equal(getBroadcastInitials('Chidi'), 'CH');
  assert.equal(getBroadcastInitials('', '+2348012345678'), '78');
});

test('pickBroadcastTemplateVariant strictly separates 1-on-1 chats from groups and shuffles cleanly across variations', () => {
  const b = makeBroadcast({
    id: 'bc_shuffle_1',
    message: 'Fallback',
    directTemplates: ['DM style A {name}', 'DM style B {name}'],
    groupTemplates: ['Group style 1 {group}', 'Group style 2 {group}'],
  });

  const d0 = pickBroadcastTemplateVariant({ record: b, kind: 'direct', index: 0, seed: b.id });
  const d1 = pickBroadcastTemplateVariant({ record: b, kind: 'direct', index: 1, seed: b.id });
  assert.ok(d0.template.startsWith('DM style'));
  assert.ok(d1.template.startsWith('DM style'));
  assert.notEqual(d0.variantIndex, d1.variantIndex);

  const g0 = pickBroadcastTemplateVariant({ record: b, kind: 'group', index: 0, seed: b.id });
  const g1 = pickBroadcastTemplateVariant({ record: b, kind: 'group', index: 1, seed: b.id });
  assert.ok(g0.template.startsWith('Group style'));
  assert.ok(g1.template.startsWith('Group style'));
  assert.notEqual(g0.variantIndex, g1.variantIndex);

  assert.deepEqual(sanitizeBroadcastTemplates(['  one ', '', 'two', 'three', 'four', 'five']), [
    'one',
    'two',
    'three',
    'four',
  ]);
});

test('extractDirectChatJidsFromAppStateMutations extracts 1-on-1 chat JIDs and timestamps while excluding groups and newsletters', () => {
  const encodedIdx = new TextEncoder().encode(
    JSON.stringify(['archive', '2348012345678@s.whatsapp.net'])
  );
  const res = extractDirectChatJidsFromAppStateMutations([
    {
      syncAction: {
        index: encodedIdx,
        value: {
          archiveChatAction: {
            messageRange: { lastMessageTimestamp: 1735000000 },
          },
        },
      },
    },
    {
      index: ['pin_v1', '999888777@lid'],
      syncAction: {
        value: {
          pinAction: { pinned: true },
          timestamp: 1735000500,
        },
      },
    },
    {
      index: ['mute', '120363000000@g.us'],
      syncAction: { value: { muteAction: { muted: true } } },
    },
    {
      index: ['markChatAsRead', '120363999@newsletter'],
      syncAction: { value: { markChatAsReadAction: {} } },
    },
    {
      index: ['archive', 'status@broadcast'],
      syncAction: { value: { archiveChatAction: {} } },
    },
  ]);

  assert.equal(res.length, 2);
  const byJid = new Map(res.map((r) => [r.jid, r.timestampMs]));
  assert.equal(byJid.get('2348012345678@s.whatsapp.net'), 1735000000 * 1000);
  assert.equal(byJid.get('999888777@lid'), 1735000500 * 1000);
});

test('resolveDirectUserDisplayName enforces strict 3-source priority: saved name -> username -> phone', () => {
  assert.equal(
    resolveDirectUserDisplayName({
      savedName: 'Mama',
      username: 'Grace',
      phone: '+2348012345678',
    }),
    'Mama'
  );
  assert.equal(
    resolveDirectUserDisplayName({
      savedName: '   ',
      username: 'Grace',
      phone: '+2348012345678',
    }),
    'Grace'
  );
  assert.equal(
    resolveDirectUserDisplayName({
      savedName: '',
      username: '',
      phone: '+2348012345678',
    }),
    '+2348012345678'
  );
});

test('mergePermanentDirectUser never blanks fields, upgrades @lid to PN, keeps earliest firstSeenAt and max lastChatAt', () => {
  const initial = mergePermanentDirectUser(undefined, {
    jid: '12345@lid',
    name: 'Brother David',
    username: 'david_o',
    lastChatAt: 1000,
    seenAt: 900,
  });
  assert.ok(initial);
  assert.equal(initial.jid, '12345@lid');
  assert.equal(initial.name, 'Brother David');
  assert.equal(initial.firstSeenAt, 900);

  const merged = mergePermanentDirectUser(initial, {
    jid: '2348099988877@s.whatsapp.net',
    name: '',
    username: '',
    phone: '+2348099988877',
    lastChatAt: 2500,
    seenAt: 2000,
  });
  assert.ok(merged);
  assert.equal(merged.jid, '2348099988877@s.whatsapp.net');
  assert.equal(merged.name, 'Brother David');
  assert.equal(merged.username, 'david_o');
  assert.equal(merged.phone, '+2348099988877');
  assert.equal(merged.lastChatAt, 2500);
  assert.equal(merged.firstSeenAt, 900);

  const olderUpdate = mergePermanentDirectUser(merged, {
    jid: '2348099988877@s.whatsapp.net',
    lastChatAt: 500,
    seenAt: 3000,
  });
  assert.ok(olderUpdate);
  assert.equal(olderUpdate.lastChatAt, 2500);
  assert.equal(olderUpdate.firstSeenAt, 900);

  assert.equal(
    mergePermanentDirectUser(undefined, { jid: '120363000000@g.us', name: 'Group' }),
    null
  );
  assert.equal(
    mergePermanentDirectUser(undefined, { jid: '120363999@newsletter', name: 'Channel' }),
    null
  );
  assert.equal(
    mergePermanentDirectUser(undefined, { jid: 'status@broadcast', name: 'Status' }),
    null
  );
});
