import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MAX_MUTE_AUDIT_HISTORY,
  MUTE_READD_BATCH_SIZE,
  MUTE_READD_COUNTDOWN_SECONDS,
  MUTE_TAG_CHUNK_SIZE,
  appendMuteAuditEntries,
  buildFunnySleepingApology,
  buildMuteAppliedMessage,
  buildMuteCountdownMessage,
  buildMuteFirstWarnMessage,
  buildMuteInGroupGreetingMessages,
  buildMuteReAddCountdownMessages,
  buildMuteUnmutedBatchMessage,
  buildMuteUnmutedBatchMessages,
  buildMutedListMessage,
  chunkMuteReAddBatch,
  clampMuteWarnLimit,
  findMutedMemberKey,
  freezeMutedMember,
  getMuteRemainingMs,
  isMentioningAllToken,
  isMuteExpired,
  isParticipantInGroupList,
  parseMuteCommandArgs,
  parseUnmuteCommandArgs,
  resolveMuteReAddJid,
  resolveUnmuteSelection,
  sanitizeMuteAuditHistory,
  sanitizeMutedMemberRecord,
  sanitizePendingMuteReAddRecord,
  sanitizePendingMuteReAddsMap,
  unfreezeMutedMember,
  type MuteAuditEntry,
  type MuteSnapshotEntry,
  type MutedMemberRecord,
} from './groupMute.ts';

function makeRecord(overrides: Partial<MutedMemberRecord> = {}): MutedMemberRecord {
  return {
    canonicalKey: '2348011112222',
    pnJid: '2348011112222@s.whatsapp.net',
    lidJid: '111222333444@lid',
    displayName: 'Tunde',
    mutedAt: '2026-01-01T10:00:00.000Z',
    mutedBy: '2348099998888@s.whatsapp.net',
    durationMinutes: 60,
    expiresAt: '2026-01-01T11:00:00.000Z',
    remainingMs: null,
    frozenAsAdmin: false,
    warnings: 0,
    kickScheduledAt: null,
    removedAt: null,
    reAddPending: false,
    reAddBlocked: false,
    lastNoticeAt: null,
    ...overrides,
  };
}

test('parseMuteCommandArgs enforces minutes only (1..1000) or indefinite', () => {
  assert.deepEqual(parseMuteCommandArgs(''), { ok: true, durationMinutes: null });
  assert.deepEqual(parseMuteCommandArgs('@2348011112222 @2348022223333'), {
    ok: true,
    durationMinutes: null,
  });
  assert.deepEqual(parseMuteCommandArgs('1'), { ok: true, durationMinutes: 1 });
  assert.deepEqual(parseMuteCommandArgs('12 @2348011112222'), { ok: true, durationMinutes: 12 });
  assert.deepEqual(parseMuteCommandArgs('1000'), { ok: true, durationMinutes: 1000 });

  assert.equal(parseMuteCommandArgs('0').ok, false);
  assert.equal(parseMuteCommandArgs('-5').ok, false);
  assert.equal(parseMuteCommandArgs('1001').ok, false);
  assert.equal(parseMuteCommandArgs('3h').ok, false);
  assert.equal(parseMuteCommandArgs('2d').ok, false);
  assert.equal(parseMuteCommandArgs('30m').ok, false);
  assert.equal(parseMuteCommandArgs('10 20').ok, false);
});

test('isMentioningAllToken rejects @all / @everyone / @here tokens', () => {
  assert.equal(isMentioningAllToken('.mute @all'), true);
  assert.equal(isMentioningAllToken('.mute 10 @Everyone'), true);
  assert.equal(isMentioningAllToken('@here'), true);
  assert.equal(isMentioningAllToken('.mute 15 @2348011112222'), false);
  assert.equal(isMentioningAllToken('email@allstar.com'), false);
});

test('parseUnmuteCommandArgs supports ranges, strict no-space comma lists, and rejects spaced commas', () => {
  assert.deepEqual(parseUnmuteCommandArgs(''), { mode: 'empty' });
  assert.deepEqual(parseUnmuteCommandArgs('1 to 12'), { mode: 'range', start: 1, end: 12 });
  assert.deepEqual(parseUnmuteCommandArgs('5-2'), { mode: 'range', start: 2, end: 5 });
  assert.deepEqual(parseUnmuteCommandArgs('1,2,3,5,7'), {
    mode: 'list',
    indices: [1, 2, 3, 5, 7],
  });
  assert.deepEqual(parseUnmuteCommandArgs('4'), { mode: 'list', indices: [4] });

  assert.equal(parseUnmuteCommandArgs('1, 2, 3').mode, 'invalid');
  assert.equal(parseUnmuteCommandArgs('1 ,2').mode, 'invalid');
  assert.equal(parseUnmuteCommandArgs('0 to 5').mode, 'invalid');
  assert.equal(parseUnmuteCommandArgs('abc').mode, 'invalid');
});

test('resolveUnmuteSelection caps range when end exceeds total muted count', () => {
  const entries: MuteSnapshotEntry[] = Array.from({ length: 6 }, (_, i) => ({
    number: i + 1,
    canonicalKey: `k${i + 1}`,
    mentionJid: `234800000000${i}@s.whatsapp.net`,
    displayName: `User ${i + 1}`,
    phoneLabel: `+234800000000${i}`,
    isRemoved: i % 2 === 0,
    frozenAsAdmin: false,
    durationMinutes: null,
    expiresAt: null,
    remainingMs: null,
  }));

  const capped = resolveUnmuteSelection({ mode: 'range', start: 1, end: 12 }, entries);
  assert.equal(capped.selected.length, 6);
  assert.equal(capped.missingNumbers.length, 0);
  assert.ok(capped.capNote && capped.capNote.includes('Only *6* muted'));

  const listPick = resolveUnmuteSelection({ mode: 'list', indices: [1, 3, 9] }, entries);
  assert.deepEqual(
    listPick.selected.map((e) => e.number),
    [1, 3]
  );
  assert.deepEqual(listPick.missingNumbers, [9]);
});

test('freezeMutedMember pauses remaining time and unfreezeMutedMember resumes cleanly', () => {
  const start = Date.parse('2026-01-01T10:00:00.000Z');
  const freezeAt = start + 15 * 60_000; // 45 min left
  const resumeAt = start + 2 * 60 * 60_000; // promoted for 1h45m

  const active = makeRecord({
    mutedAt: new Date(start).toISOString(),
    expiresAt: new Date(start + 60 * 60_000).toISOString(),
    durationMinutes: 60,
  });

  const frozen = freezeMutedMember(active, freezeAt);
  assert.equal(frozen.frozenAsAdmin, true);
  assert.equal(frozen.expiresAt, null);
  assert.equal(frozen.remainingMs, 45 * 60_000);
  assert.equal(isMuteExpired(frozen, resumeAt + 24 * 60 * 60_000), false);
  assert.equal(getMuteRemainingMs(frozen, resumeAt), 45 * 60_000);

  const resumed = unfreezeMutedMember(frozen, resumeAt);
  assert.equal(resumed.frozenAsAdmin, false);
  assert.equal(resumed.remainingMs, null);
  assert.equal(resumed.expiresAt, new Date(resumeAt + 45 * 60_000).toISOString());
  assert.equal(isMuteExpired(resumed, resumeAt + 44 * 60_000), false);
  assert.equal(isMuteExpired(resumed, resumeAt + 46 * 60_000), true);
});

test('findMutedMemberKey matches both PN and LID aliases', () => {
  const record = makeRecord();
  const map = { [record.canonicalKey]: record };

  assert.equal(findMutedMemberKey(map, ['2348011112222:14@s.whatsapp.net']), record.canonicalKey);
  assert.equal(findMutedMemberKey(map, ['111222333444:2@lid']), record.canonicalKey);
  assert.equal(findMutedMemberKey(map, ['2348099999999@s.whatsapp.net']), null);
});

test('clampMuteWarnLimit and sanitizeMutedMemberRecord clamp invalid inputs safely', () => {
  assert.equal(clampMuteWarnLimit(1), 2);
  assert.equal(clampMuteWarnLimit(25), 20);
  assert.equal(clampMuteWarnLimit(undefined), 3);

  const bad = sanitizeMutedMemberRecord({ canonicalKey: '' });
  assert.equal(bad, null);

  const good = sanitizeMutedMemberRecord({
    canonicalKey: '2348011112222',
    pnJid: '2348011112222:5@s.whatsapp.net',
    durationMinutes: 1500,
    warnings: -3,
  });
  assert.ok(good);
  assert.equal(good?.durationMinutes, 1000);
  assert.equal(good?.warnings, 0);
});

test('mute message builders always tag users and format list, warning, countdown, apology, and batch unmute', () => {
  const jid = '2348011112222@s.whatsapp.net';
  const adminJid = '2348099998888@s.whatsapp.net';
  const applied = buildMuteAppliedMessage({
    mutedJids: [jid],
    durationMinutes: null,
    skippedAdmins: [adminJid],
    skippedOwner: false,
  });
  assert.ok(applied.mentions.includes(jid));
  assert.ok(applied.mentions.includes(adminJid));
  assert.ok(applied.text.includes('indefinitely'));

  const firstWarn = buildMuteFirstWarnMessage({
    mentionJid: jid,
    durationMinutes: null,
    remainingMs: null,
    warnings: 1,
    limit: 3,
  });
  assert.deepEqual(firstWarn.mentions, [jid]);
  assert.ok(firstWarn.text.includes('1/3'));

  const countdown = buildMuteCountdownMessage({
    mentionJid: jid,
    durationMinutes: 30,
    warnings: 3,
    limit: 3,
  });
  assert.deepEqual(countdown.mentions, [jid]);
  assert.ok(countdown.text.includes('10 seconds'));
  assert.ok(countdown.text.includes('added back'));

  const apology = buildFunnySleepingApology([jid]);
  assert.deepEqual(apology.mentions, [jid]);
  assert.ok(/sleep/i.test(apology.text));

  const listMsg = buildMutedListMessage([
    {
      number: 1,
      canonicalKey: 'k1',
      mentionJid: jid,
      displayName: 'Tunde',
      phoneLabel: '+2348011112222',
      isRemoved: true,
      frozenAsAdmin: false,
      durationMinutes: null,
      expiresAt: null,
      remainingMs: null,
    },
  ]);
  assert.ok(listMsg.text.includes('*1.*'));
  assert.ok(listMsg.text.includes('Removed'));
  assert.ok(listMsg.mentions.includes(jid));

  const batch = buildMuteUnmutedBatchMessage({
    alreadyInGroup: [],
    addedBack: [],
    failedInviteSent: [jid],
    failedNoLink: [],
    remainder: 'Only *1* muted member exist.',
  });
  assert.ok(batch.mentions.includes(jid));
  assert.ok(batch.text.includes('invite link'));

  const inGroupMsg = buildMuteUnmutedBatchMessage({
    alreadyInGroup: [jid],
    addedBack: [],
    failedInviteSent: [],
    failedNoLink: [],
  });
  assert.ok(inGroupMsg.text.includes('talk and type'));
  assert.ok(inGroupMsg.text.includes('👄'));

  const addedMsg = buildMuteUnmutedBatchMessage({
    alreadyInGroup: [],
    addedBack: [jid],
    failedInviteSent: [],
    failedNoLink: [],
  });
  assert.ok(addedMsg.text.includes('added back'));
  assert.ok(addedMsg.text.includes('talk and type'));
  assert.ok(addedMsg.text.includes('👄'));
});

test('chunkMuteReAddBatch splits bulk re-adds into batches of 20 users', () => {
  assert.equal(MUTE_READD_BATCH_SIZE, 20);
  const users = Array.from({ length: 45 }, (_, i) => `user_${i}`);
  const chunks = chunkMuteReAddBatch(users);
  assert.deepEqual(
    chunks.map((c) => c.length),
    [20, 20, 5]
  );
});

test('isParticipantInGroupList and resolveMuteReAddJid match PN/LID aliases cleanly', () => {
  const rec = makeRecord();
  assert.equal(resolveMuteReAddJid(rec), '2348011112222@s.whatsapp.net');
  assert.equal(
    isParticipantInGroupList(rec, [{ id: '111222333444:2@lid' }]),
    true
  );
  assert.equal(
    isParticipantInGroupList(rec, [{ id: '999@lid', phoneNumber: '2348011112222@s.whatsapp.net' }]),
    true
  );
  assert.equal(
    isParticipantInGroupList(rec, [{ id: '2348099999999@s.whatsapp.net' }]),
    false
  );
});

test('mute audit history preserves removedBy/re-add actors and enforces max cap', () => {
  const entries: MuteAuditEntry[] = Array.from({ length: MAX_MUTE_AUDIT_HISTORY + 10 }, (_, i) => ({
    id: `ma_${i}`,
    groupJid: '12345@g.us',
    canonicalKey: '2348011112222',
    memberJid: '2348011112222@s.whatsapp.net',
    displayName: 'Tunde',
    action: i % 2 === 0 ? 'removed' : 're_added',
    reason: i % 2 === 0 ? 'mute_warn_limit' : 'time_expired',
    actorJid: i % 2 === 0 ? 'system_mute_limit' : 'system',
    inGroupBefore: i % 2 === 0,
    timestamp: new Date(1700000000000 + i * 1000).toISOString(),
  }));
  const merged = appendMuteAuditEntries([], entries);
  assert.equal(merged.length, MAX_MUTE_AUDIT_HISTORY);
  assert.equal(merged[0].actorJid, 'system_mute_limit');
  const sanitized = sanitizeMuteAuditHistory([...merged, { invalid: true }], '12345@g.us');
  assert.equal(sanitized.length, MAX_MUTE_AUDIT_HISTORY);

  const rec = sanitizeMutedMemberRecord({
    canonicalKey: '2348011112222',
    removedAt: '2026-01-01T10:15:00.000Z',
    removedBy: 'admin@s.whatsapp.net',
    reAddedAt: '2026-01-01T11:00:00.000Z',
    reAddedBy: 'system',
    reAddStatus: 'added',
  });
  assert.equal(rec?.removedBy, 'admin@s.whatsapp.net');
  assert.equal(rec?.reAddedBy, 'system');
  assert.equal(rec?.reAddStatus, 'added');
});

test('sanitizePendingMuteReAddRecord and sanitizePendingMuteReAddsMap validate and clamp fields', () => {
  assert.equal(sanitizePendingMuteReAddRecord(null), null);
  assert.equal(sanitizePendingMuteReAddRecord({ canonicalKey: '', memberJid: 'x@s.whatsapp.net' }), null);
  assert.equal(sanitizePendingMuteReAddRecord({ canonicalKey: '123', memberJid: '' }), null);

  const valid = sanitizePendingMuteReAddRecord({
    canonicalKey: '2348011112222',
    memberJid: '2348011112222@s.whatsapp.net',
    pnJid: '2348011112222@s.whatsapp.net',
    lidJid: '12345678901234@lid',
    displayName: 'Tunde',
    reason: 'unknown_reason',
    executeAtMs: 1700000010000,
    attempts: 99,
    lastLoggedSecond: -4,
    countdownNoticeSent: true,
    wasLateSleep: false,
  });
  assert.ok(valid);
  assert.equal(valid?.pnJid, '2348011112222@s.whatsapp.net');
  assert.equal(valid?.lidJid, '12345678901234@lid');
  assert.equal(valid?.reason, 'time_expired');
  assert.equal(valid?.actorJid, 'system');
  assert.equal(valid?.attempts, 10);
  assert.equal(valid?.lastLoggedSecond, 0);
  assert.equal(valid?.countdownNoticeSent, true);
  assert.equal(valid?.wasLateSleep, false);

  const map = sanitizePendingMuteReAddsMap({
    bad: { canonicalKey: '' },
    good: valid,
  });
  assert.deepEqual(Object.keys(map), ['2348011112222']);
});

test('buildMuteReAddCountdownMessages chunks 30 users into 20 + 10 with 10s countdown copy', () => {
  assert.equal(MUTE_READD_COUNTDOWN_SECONDS, 10);
  assert.equal(MUTE_TAG_CHUNK_SIZE, 20);
  const users = Array.from({ length: 30 }, (_, i) => `2348000000${String(i).padStart(2, '0')}@s.whatsapp.net`);

  const msgs = buildMuteReAddCountdownMessages({ memberJids: users });
  assert.equal(msgs.length, 2);
  assert.equal(msgs[0].mentions.length, 20);
  assert.equal(msgs[1].mentions.length, 10);
  assert.ok(msgs[0].text.includes('10 seconds'));
  assert.ok(msgs[0].text.includes('adding'));
  assert.ok(msgs[0].text.includes('greet'));
  assert.ok(!msgs[0].text.includes('talk and type'));

  const lateMsgs = buildMuteReAddCountdownMessages({
    memberJids: users.slice(0, 2),
    countdownSeconds: 8,
    wasLateSleep: true,
  });
  assert.equal(lateMsgs.length, 1);
  assert.ok(lateMsgs[0].text.includes('fell asleep'));
  assert.ok(lateMsgs[0].text.includes('8 seconds'));
  assert.ok(!lateMsgs[0].text.includes('talk and type'));
});

test('buildMuteInGroupGreetingMessages chunks 30 users into 20 + 10 and includes remainder only on first chunk', () => {
  const users = Array.from({ length: 30 }, (_, i) => `2348011111${String(i).padStart(2, '0')}@s.whatsapp.net`);
  const msgs = buildMuteInGroupGreetingMessages({
    memberJids: users,
    remainder: 'Only 30 muted members exist.',
  });
  assert.equal(msgs.length, 2);
  assert.equal(msgs[0].mentions.length, 20);
  assert.equal(msgs[1].mentions.length, 10);
  assert.ok(msgs[0].text.startsWith('Only 30 muted members exist.'));
  assert.ok(!msgs[1].text.includes('Only 30 muted members exist.'));
  assert.ok(msgs[0].text.includes('talk and type'));
  assert.ok(msgs[0].text.includes('👄'));

  const lateMsgs = buildMuteInGroupGreetingMessages({
    memberJids: users.slice(0, 2),
    wasLateSleep: true,
  });
  assert.equal(lateMsgs.length, 1);
  assert.ok(lateMsgs[0].text.includes('fell fast asleep'));
  assert.ok(lateMsgs[0].text.includes('talk and type'));
  assert.ok(!lateMsgs[0].text.includes('add you back'));
});

test('buildMuteUnmutedBatchMessages returns separate chunked messages for in-group, added-back, invite-sent, and failed', () => {
  const inGroup = Array.from({ length: 21 }, (_, i) => `2348100000${String(i).padStart(2, '0')}@s.whatsapp.net`);
  const addedBack = ['2348200000001@s.whatsapp.net'];
  const inviteSent = ['2348300000001@s.whatsapp.net'];
  const failedNoLink = ['2348400000001@s.whatsapp.net'];

  const msgs = buildMuteUnmutedBatchMessages({
    alreadyInGroup: inGroup,
    addedBack,
    failedInviteSent: inviteSent,
    failedNoLink,
  });
  assert.equal(msgs.length, 5);
  assert.equal(msgs[0].mentions.length, 20);
  assert.equal(msgs[1].mentions.length, 1);
  assert.ok(msgs[2].text.includes('Welcome back'));
  assert.ok(msgs[2].text.includes('👄'));
  assert.ok(msgs[3].text.includes('invite link'));
  assert.ok(msgs[4].text.includes('could not add them back'));
});

