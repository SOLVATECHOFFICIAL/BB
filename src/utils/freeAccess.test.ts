import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildPublicFreeAccessStatus,
  computeEffectiveExpiryMs,
  ensurePreviewUrlInMessage,
  resolveActiveFreeAccessMessage,
  resolveSubscriptionPauseInfo,
  type FreeAccessState,
} from './freeAccess.ts';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

test('active user with 2 minutes left stays frozen through a 3-day event and resumes with exact 2 minutes', () => {
  const t0 = Date.parse('2026-12-24T12:00:00.000Z');
  const rawExpiry = t0 + 2 * MIN;
  const anchorStart = t0 - 5 * DAY;

  const activeDuringEvent: FreeAccessState = {
    active: true,
    currentEvent: {
      id: 'ev1',
      title: 'Christmas Free Access',
      announcementMessage: 'Merry Christmas! Free access for everyone.',
      whatsappMessage: 'Merry Christmas! https://example.com',
      dailyMessages: [],
      plannedDurationLabel: '3 days',
      startedAt: new Date(t0).toISOString(),
      startedBy: 'admin@example.com',
      notifyInApp: true,
      notifyWhatsapp: false,
    },
    windows: [],
    updatedAt: new Date(t0).toISOString(),
  };

  // Mid-event (2 days later): STILL exactly 2 minutes left!
  const mid = computeEffectiveExpiryMs({
    rawExpiresAtMs: rawExpiry,
    anchorStartMs: anchorStart,
    freeState: activeDuringEvent,
    nowMs: t0 + 2 * DAY,
  });
  assert.equal(mid.isPausedNow, true);
  assert.equal(mid.effectiveExpiresAtMs! - (t0 + 2 * DAY), 2 * MIN);

  // Turned OFF after 3 days
  const endedAt = t0 + 3 * DAY;
  const afterEvent: FreeAccessState = {
    active: false,
    currentEvent: null,
    windows: [
      {
        id: 'ev1',
        title: 'Christmas Free Access',
        startedAt: new Date(t0).toISOString(),
        endedAt: new Date(endedAt).toISOString(),
      },
    ],
    updatedAt: new Date(endedAt).toISOString(),
  };

  const after1m = computeEffectiveExpiryMs({
    rawExpiresAtMs: rawExpiry,
    anchorStartMs: anchorStart,
    freeState: afterEvent,
    nowMs: endedAt + 1 * MIN,
  });
  assert.equal(after1m.isPausedNow, false);
  assert.equal(after1m.effectiveExpiresAtMs! - (endedAt + 1 * MIN), 1 * MIN);

  const after2m = computeEffectiveExpiryMs({
    rawExpiresAtMs: rawExpiry,
    anchorStartMs: anchorStart,
    freeState: afterEvent,
    nowMs: endedAt + 2 * MIN,
  });
  assert.equal(after2m.effectiveExpiresAtMs, endedAt + 2 * MIN);
});

test('brand-new user signing up during an active event has their 30-minute trial completely paused until OFF', () => {
  const eventStart = Date.parse('2026-12-24T12:00:00.000Z');
  const signupAt = eventStart + 10 * HOUR;
  const rawTrialExpiry = signupAt + 30 * MIN;
  const eventEnd = eventStart + 24 * HOUR;

  const duringState: FreeAccessState = {
    active: true,
    currentEvent: {
      id: 'ev-new',
      title: 'Holiday',
      announcementMessage: 'Free!',
      whatsappMessage: 'Free!',
      dailyMessages: [],
      plannedDurationLabel: '1 day',
      startedAt: new Date(eventStart).toISOString(),
      startedBy: null,
      notifyInApp: true,
      notifyWhatsapp: false,
    },
    windows: [],
    updatedAt: new Date(eventStart).toISOString(),
  };

  const checkMid = computeEffectiveExpiryMs({
    rawExpiresAtMs: rawTrialExpiry,
    anchorStartMs: signupAt,
    freeState: duringState,
    nowMs: eventStart + 18 * HOUR,
  });
  assert.equal(checkMid.isPausedNow, true);
  assert.equal(checkMid.effectiveExpiresAtMs! - (eventStart + 18 * HOUR), 30 * MIN);

  const afterState: FreeAccessState = {
    active: false,
    currentEvent: null,
    windows: [
      {
        id: 'ev-new',
        title: 'Holiday',
        startedAt: new Date(eventStart).toISOString(),
        endedAt: new Date(eventEnd).toISOString(),
      },
    ],
    updatedAt: new Date(eventEnd).toISOString(),
  };
  const checkAfter = computeEffectiveExpiryMs({
    rawExpiresAtMs: rawTrialExpiry,
    anchorStartMs: signupAt,
    freeState: afterState,
    nowMs: eventEnd,
  });
  assert.equal(checkAfter.effectiveExpiresAtMs! - eventEnd, 30 * MIN);
});

test('mid-event purchase stacks on frozen balance and stays paused with zero double-counting', () => {
  const eventStart = Date.parse('2026-12-24T12:00:00.000Z');
  const oldRawExpiry = eventStart + 1 * DAY; // 1 day left when event began
  const buyAt = eventStart + 10 * HOUR;
  const eventEnd = eventStart + 24 * HOUR;

  const activeState: FreeAccessState = {
    active: true,
    currentEvent: {
      id: 'ev-buy',
      title: 'Holiday',
      announcementMessage: 'Free!',
      whatsappMessage: 'Free!',
      dailyMessages: [],
      plannedDurationLabel: '1 day',
      startedAt: new Date(eventStart).toISOString(),
      startedBy: null,
      notifyInApp: true,
      notifyWhatsapp: false,
    },
    windows: [],
    updatedAt: new Date(eventStart).toISOString(),
  };

  // At purchase time, subscriptionService computes effective current expiry and adds +30d, anchored at buyAt
  const effAtBuy = resolveSubscriptionPauseInfo({
    status: 'active',
    expiresAt: new Date(oldRawExpiry).toISOString(),
    freeAccessClockAnchorMs: eventStart - 5 * DAY,
    freeState: activeState,
    nowMs: buyAt,
  });
  assert.equal(effAtBuy.effectiveExpiresAtMs! - buyAt, 1 * DAY);

  const storedAfterPurchase = effAtBuy.effectiveExpiresAtMs! + 30 * DAY;

  // When event turns OFF at eventEnd (14h after purchase), remaining must be EXACTLY 31 days!
  const closedState: FreeAccessState = {
    active: false,
    currentEvent: null,
    windows: [
      {
        id: 'ev-buy',
        title: 'Holiday',
        startedAt: new Date(eventStart).toISOString(),
        endedAt: new Date(eventEnd).toISOString(),
      },
    ],
    updatedAt: new Date(eventEnd).toISOString(),
  };
  const afterClose = resolveSubscriptionPauseInfo({
    status: 'active',
    expiresAt: new Date(storedAfterPurchase).toISOString(),
    freeAccessClockAnchorMs: buyAt,
    freeState: closedState,
    nowMs: eventEnd,
  });
  assert.equal(afterClose.effectiveExpiresAtMs! - eventEnd, 31 * DAY);
});

test('expired user receives zero credit when event closes', () => {
  const eventStart = Date.parse('2026-12-24T12:00:00.000Z');
  const eventEnd = eventStart + 3 * HOUR;
  const expiredAt = eventStart - 1 * DAY;

  const state: FreeAccessState = {
    active: false,
    currentEvent: null,
    windows: [
      {
        id: 'ev-exp',
        title: 'Flash Event',
        startedAt: new Date(eventStart).toISOString(),
        endedAt: new Date(eventEnd).toISOString(),
      },
    ],
    updatedAt: new Date(eventEnd).toISOString(),
  };

  const result = computeEffectiveExpiryMs({
    rawExpiresAtMs: expiredAt,
    anchorStartMs: expiredAt - 30 * DAY,
    freeState: state,
    nowMs: eventEnd,
  });
  assert.equal(result.creditedMs, 0);
  assert.equal(result.effectiveExpiresAtMs, expiredAt);
});

test('multiple sequential events credit accurately without double-counting', () => {
  const w1Start = Date.parse('2026-12-01T12:00:00.000Z');
  const w1End = w1Start + 2 * MIN;
  const w2Start = Date.parse('2026-12-05T12:00:00.000Z');
  const w2End = w2Start + 3 * HOUR;
  const rawExpiry = w1Start + 10 * DAY;

  const state: FreeAccessState = {
    active: false,
    currentEvent: null,
    windows: [
      { id: 'w1', title: '2-min test', startedAt: new Date(w1Start).toISOString(), endedAt: new Date(w1End).toISOString() },
      { id: 'w2', title: '3-hour party', startedAt: new Date(w2Start).toISOString(), endedAt: new Date(w2End).toISOString() },
    ],
    updatedAt: new Date(w2End).toISOString(),
  };

  const res = computeEffectiveExpiryMs({
    rawExpiresAtMs: rawExpiry,
    anchorStartMs: w1Start - DAY,
    freeState: state,
    nowMs: w2End,
  });
  assert.equal(res.creditedMs, 2 * MIN + 3 * HOUR);
  assert.equal(res.effectiveExpiresAtMs, rawExpiry + 2 * MIN + 3 * HOUR);
});

test('resolveActiveFreeAccessMessage rotates daily messages cleanly', () => {
  const start = new Date(2026, 11, 24, 10, 0, 0).getTime();
  const state: FreeAccessState = {
    active: true,
    currentEvent: {
      id: 'ev-xmas',
      title: 'Holiday Celebration',
      announcementMessage: 'Default free message',
      whatsappMessage: 'Default free message',
      dailyMessages: [
        { dayOffset: 0, label: 'Christmas Eve', message: 'Happy Christmas Eve! Free access today.' },
        { dayOffset: 1, label: 'Christmas Day', message: 'Merry Christmas! Enjoy free access.' },
        { dayOffset: 2, label: 'Boxing Day', message: 'Happy Boxing Day! Still free.' },
      ],
      plannedDurationLabel: '3 days',
      startedAt: new Date(start).toISOString(),
      startedBy: null,
      notifyInApp: true,
      notifyWhatsapp: false,
    },
    windows: [],
    updatedAt: new Date(start).toISOString(),
  };

  const day0 = resolveActiveFreeAccessMessage(state.currentEvent, new Date(2026, 11, 24, 22, 0, 0).getTime());
  assert.equal(day0?.dayLabel, 'Christmas Eve');
  assert.equal(day0?.message, 'Happy Christmas Eve! Free access today.');

  const day1 = resolveActiveFreeAccessMessage(state.currentEvent, new Date(2026, 11, 25, 8, 0, 0).getTime());
  assert.equal(day1?.dayLabel, 'Christmas Day');
  assert.equal(day1?.message, 'Merry Christmas! Enjoy free access.');

  const day4 = buildPublicFreeAccessStatus(state, new Date(2026, 11, 28, 8, 0, 0).getTime());
  assert.equal(day4.dayLabel, 'Boxing Day');
  assert.equal(day4.message, 'Happy Boxing Day! Still free.');
});

test('ensurePreviewUrlInMessage appends website URL when missing and avoids duplicating', () => {
  assert.equal(
    ensurePreviewUrlInMessage('Merry Christmas!', 'https://phantom.example.com/'),
    'Merry Christmas!\n\nhttps://phantom.example.com'
  );
  assert.equal(
    ensurePreviewUrlInMessage('Visit https://phantom.example.com now!', 'https://phantom.example.com'),
    'Visit https://phantom.example.com now!'
  );
});
