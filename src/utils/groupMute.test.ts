import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildFunnySleepingApology,
  buildMuteAppliedMessage,
  buildMuteCountdownMessage,
  buildMuteFirstWarnMessage,
  buildMuteUnmutedBatchMessage,
  buildMutedListMessage,
  clampMuteWarnLimit,
  findMutedMemberKey,
  freezeMutedMember,
  getMuteRemainingMs,
  isMentioningAllToken,
  isMuteExpired,
  parseMuteCommandArgs,
  parseUnmuteCommandArgs,
  resolveUnmuteSelection,
  sanitizeMutedMemberRecord,
  unfreezeMutedMember,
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
});
