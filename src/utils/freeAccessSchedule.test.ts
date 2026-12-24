import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MANUAL_OFF_GREY_MESSAGE,
  computeDueFreeAccessScheduleAction,
  evaluateFreeAccessSchedules,
  formatLagosInputValue,
  lagosPartsToMs,
  parseLagosDateTimeToIso,
  validateFreeAccessScheduleCandidate,
  validateScheduleBatch,
  type FreeAccessScheduleItem,
} from './freeAccessSchedule.ts';

function makeItem(overrides: Partial<FreeAccessScheduleItem>): FreeAccessScheduleItem {
  return {
    id: overrides.id || 's1',
    kind: overrides.kind || 'window',
    title: overrides.title || 'Test Event',
    announcementMessage: overrides.announcementMessage || 'Free access!',
    dailyMessages: overrides.dailyMessages || [],
    startAt: overrides.startAt !== undefined ? overrides.startAt : null,
    endAt: overrides.endAt !== undefined ? overrides.endAt : null,
    notifyInApp: overrides.notifyInApp ?? true,
    source: overrides.source || 'manual',
    createdAt: overrides.createdAt || '2026-12-24T11:00:00.000Z',
    createdBy: overrides.createdBy ?? null,
    onFiredAt: overrides.onFiredAt ?? null,
    offFiredAt: overrides.offFiredAt ?? null,
    manuallyStoppedAt: overrides.manuallyStoppedAt ?? null,
  };
}

// 2026-12-24 13:00:00 WAT (Africa/Lagos, UTC+1) === 12:00:00Z
const NOW_LAGOS_1PM = lagosPartsToMs({ year: 2026, month: 12, day: 24, hour: 13, minute: 0 });

test('Africa/Lagos (+01:00) naive datetime parsing and formatting round-trip cleanly', () => {
  const iso = parseLagosDateTimeToIso('2026-12-24T16:00');
  assert.equal(iso, '2026-12-24T15:00:00.000Z');
  assert.equal(formatLagosInputValue(iso!), '2026-12-24T16:00');

  const explicit = parseLagosDateTimeToIso('2026-12-25T00:00:00+01:00');
  assert.equal(explicit, '2026-12-24T23:00:00.000Z');
  assert.equal(formatLagosInputValue(explicit!), '2026-12-25T00:00');
});

test('blocks past dates and past times in Lagos time', () => {
  const pastDay = validateFreeAccessScheduleCandidate({
    candidate: {
      kind: 'window',
      startAt: '2026-12-23T16:00',
      endAt: '2026-12-23T18:00',
    },
    existingSchedules: [],
    isSwitchCurrentlyOn: false,
    nowMs: NOW_LAGOS_1PM,
  });
  assert.equal(pastDay.ok, false);
  assert.match(pastDay.error || '', /past date or time/i);

  const pastHourToday = validateFreeAccessScheduleCandidate({
    candidate: {
      kind: 'window',
      startAt: '2026-12-24T12:00',
      endAt: '2026-12-24T18:00',
    },
    existingSchedules: [],
    isSwitchCurrentlyOn: false,
    nowMs: NOW_LAGOS_1PM,
  });
  assert.equal(pastHourToday.ok, false);
  assert.match(pastHourToday.error || '', /past date or time/i);
});

test('blocks overlapping schedules (4pm-6pm blocks 5pm-8pm, 4:30-5:30, and touching 6pm-8pm)', () => {
  const existing = [
    makeItem({
      id: 'w1',
      title: 'Evening Window',
      startAt: parseLagosDateTimeToIso('2026-12-24T16:00')!,
      endAt: parseLagosDateTimeToIso('2026-12-24T18:00')!,
    }),
  ];

  // 5 PM -> 8 PM overlaps 4 PM -> 6 PM
  const partial = validateFreeAccessScheduleCandidate({
    candidate: { kind: 'window', startAt: '2026-12-24T17:00', endAt: '2026-12-24T20:00' },
    existingSchedules: existing,
    isSwitchCurrentlyOn: false,
    nowMs: NOW_LAGOS_1PM,
  });
  assert.equal(partial.ok, false);
  assert.match(partial.error || '', /conflicts with/i);

  // 4:30 PM -> 5:30 PM sits inside 4 PM -> 6 PM
  const inside = validateFreeAccessScheduleCandidate({
    candidate: { kind: 'window', startAt: '2026-12-24T16:30', endAt: '2026-12-24T17:30' },
    existingSchedules: existing,
    isSwitchCurrentlyOn: false,
    nowMs: NOW_LAGOS_1PM,
  });
  assert.equal(inside.ok, false);

  // 6:00 PM -> 8:00 PM lacks 1-minute gap
  const touching = validateFreeAccessScheduleCandidate({
    candidate: { kind: 'window', startAt: '2026-12-24T18:00', endAt: '2026-12-24T20:00' },
    existingSchedules: existing,
    isSwitchCurrentlyOn: false,
    nowMs: NOW_LAGOS_1PM,
  });
  assert.equal(touching.ok, false);

  // 6:01 PM -> 8:00 PM is allowed cleanly
  const valid = validateFreeAccessScheduleCandidate({
    candidate: { kind: 'window', startAt: '2026-12-24T18:01', endAt: '2026-12-24T20:00' },
    existingSchedules: existing,
    isSwitchCurrentlyOn: false,
    nowMs: NOW_LAGOS_1PM,
  });
  assert.equal(valid.ok, true);
});

test('close_live is only allowed when switch is ON and locks the span before it turns OFF', () => {
  const whileOff = validateFreeAccessScheduleCandidate({
    candidate: { kind: 'close_live', endAt: '2026-12-24T18:00' },
    existingSchedules: [],
    isSwitchCurrentlyOn: false,
    nowMs: NOW_LAGOS_1PM,
  });
  assert.equal(whileOff.ok, false);
  assert.match(whileOff.error || '', /must start with ON/i);

  const whileOn = validateFreeAccessScheduleCandidate({
    candidate: { kind: 'close_live', endAt: '2026-12-24T18:00' },
    existingSchedules: [],
    isSwitchCurrentlyOn: true,
    nowMs: NOW_LAGOS_1PM,
  });
  assert.equal(whileOn.ok, true);

  const liveClosing = [
    makeItem({
      id: 'live1',
      kind: 'close_live',
      title: 'End Live Event',
      startAt: null,
      endAt: parseLagosDateTimeToIso('2026-12-24T18:00')!,
    }),
  ];

  // Cannot squeeze a new schedule inside live span [1 PM -> 6 PM]
  const insideLive = validateFreeAccessScheduleCandidate({
    candidate: { kind: 'window', startAt: '2026-12-24T15:00', endAt: '2026-12-24T17:00' },
    existingSchedules: liveClosing,
    isSwitchCurrentlyOn: true,
    nowMs: NOW_LAGOS_1PM,
  });
  assert.equal(insideLive.ok, false);
  assert.match(insideLive.error || '', /active live window/i);

  // Midnight Christmas open-ended schedule after live close IS allowed
  const afterLive = validateFreeAccessScheduleCandidate({
    candidate: { kind: 'window', startAt: '2026-12-25T00:00', endAt: null },
    existingSchedules: liveClosing,
    isSwitchCurrentlyOn: true,
    nowMs: NOW_LAGOS_1PM,
  });
  assert.equal(afterLive.ok, true);
});

test('Until further notice is allowed ONLY on the very last schedule', () => {
  const openEndedLast = [
    makeItem({
      id: 'xmas',
      title: 'Christmas Day',
      startAt: parseLagosDateTimeToIso('2026-12-25T00:00')!,
      endAt: null,
    }),
  ];

  const afterOpenEnded = validateFreeAccessScheduleCandidate({
    candidate: { kind: 'window', startAt: '2026-12-26T00:00', endAt: '2026-12-26T12:00' },
    existingSchedules: openEndedLast,
    isSwitchCurrentlyOn: false,
    nowMs: NOW_LAGOS_1PM,
  });
  assert.equal(afterOpenEnded.ok, false);
  assert.match(afterOpenEnded.error || '', /Until further notice/i);

  const beforeOpenEnded = validateFreeAccessScheduleCandidate({
    candidate: { kind: 'window', startAt: '2026-12-24T16:00', endAt: null },
    existingSchedules: openEndedLast,
    isSwitchCurrentlyOn: false,
    nowMs: NOW_LAGOS_1PM,
  });
  assert.equal(beforeOpenEnded.ok, false);
  assert.match(beforeOpenEnded.error || '', /very last schedule/i);
});

test('batch validator accepts Christmas Eve 4-6pm + Midnight Christmas until further notice', () => {
  const batch = validateScheduleBatch({
    candidates: [
      {
        kind: 'window',
        title: 'Christmas Eve Free Access',
        startAt: '2026-12-24T16:00:00+01:00',
        endAt: '2026-12-24T18:00:00+01:00',
      },
      {
        kind: 'window',
        title: 'Christmas Day Free Access',
        startAt: '2026-12-25T00:00:00+01:00',
        endAt: null,
      },
    ],
    existingSchedules: [],
    isSwitchCurrentlyOn: false,
    nowMs: NOW_LAGOS_1PM,
  });
  assert.equal(batch.accepted.length, 2);
  assert.equal(batch.rejected.length, 0);
});

test('strict vice-versa state evaluation greys out non-applicable steps accurately', () => {
  const schedules = [
    makeItem({
      id: 'live_off',
      kind: 'close_live',
      title: 'End Christmas Eve',
      startAt: null,
      endAt: parseLagosDateTimeToIso('2026-12-24T18:00')!,
    }),
    makeItem({
      id: 'xmas_on',
      kind: 'window',
      title: 'Christmas Day',
      startAt: parseLagosDateTimeToIso('2026-12-25T00:00')!,
      endAt: null,
    }),
  ];

  // When switch is ON: only OFF is armed; ON stays grey
  const evalOn = evaluateFreeAccessSchedules({
    schedules,
    isSwitchCurrentlyOn: true,
    nowMs: NOW_LAGOS_1PM,
  });
  assert.equal(evalOn.nextAction?.type, 'off');
  assert.equal(evalOn.nextAction?.scheduleId, 'live_off');
  assert.equal(evalOn.items[0].offStepStatus, 'armed');
  assert.equal(evalOn.items[1].onStepStatus, 'grey_already_on');

  // After manual OFF: OFF turns grey with exact manual-off message; next ON becomes armed!
  const evalOff = evaluateFreeAccessSchedules({
    schedules,
    isSwitchCurrentlyOn: false,
    nowMs: NOW_LAGOS_1PM,
  });
  assert.equal(evalOff.nextAction?.type, 'on');
  assert.equal(evalOff.nextAction?.scheduleId, 'xmas_on');
  assert.equal(evalOff.items[0].offStepStatus, 'grey_already_off');
  assert.equal(evalOff.items[0].offStepReason, MANUAL_OFF_GREY_MESSAGE);
  assert.equal(evalOff.items[1].onStepStatus, 'armed');
});

test('computeDueFreeAccessScheduleAction enforces strict ON/OFF transitions and retires stale items', () => {
  const w1 = makeItem({
    id: 'w1',
    title: 'Christmas Eve',
    startAt: parseLagosDateTimeToIso('2026-12-24T16:00')!,
    endAt: parseLagosDateTimeToIso('2026-12-24T18:00')!,
  });

  // Switch OFF at 4:00 PM -> activates w1
  const dueOn = computeDueFreeAccessScheduleAction({
    schedules: [w1],
    isSwitchCurrentlyOn: false,
    nowMs: lagosPartsToMs({ year: 2026, month: 12, day: 24, hour: 16, minute: 0 }),
  });
  assert.equal(dueOn?.type, 'activate');

  // Switch already ON at 4:00 PM -> never double-fires ON
  const skipOn = computeDueFreeAccessScheduleAction({
    schedules: [w1],
    isSwitchCurrentlyOn: true,
    nowMs: lagosPartsToMs({ year: 2026, month: 12, day: 24, hour: 16, minute: 0 }),
  });
  assert.equal(skipOn, null);

  // Switch ON at 6:00 PM -> deactivates w1
  const dueOff = computeDueFreeAccessScheduleAction({
    schedules: [{ ...w1, onFiredAt: w1.startAt }],
    isSwitchCurrentlyOn: true,
    nowMs: lagosPartsToMs({ year: 2026, month: 12, day: 24, hour: 18, minute: 0 }),
  });
  assert.equal(dueOff?.type, 'deactivate');

  // Switch OFF after manual stop at 5:00 PM -> never bounces back ON before 6:00 PM
  const stayOff = computeDueFreeAccessScheduleAction({
    schedules: [{ ...w1, onFiredAt: w1.startAt, manuallyStoppedAt: '2026-12-24T16:00:00.000Z' }],
    isSwitchCurrentlyOn: false,
    nowMs: lagosPartsToMs({ year: 2026, month: 12, day: 24, hour: 17, minute: 0 }),
  });
  assert.equal(stayOff, null);

  // Switch OFF after 6:00 PM -> retires stale item cleanly
  const retire = computeDueFreeAccessScheduleAction({
    schedules: [w1],
    isSwitchCurrentlyOn: false,
    nowMs: lagosPartsToMs({ year: 2026, month: 12, day: 24, hour: 18, minute: 5 }),
  });
  assert.equal(retire?.type, 'retire_past');
  assert.deepEqual(retire?.type === 'retire_past' ? retire.retireIds : [], ['w1']);
});
