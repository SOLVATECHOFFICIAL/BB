import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_NEW_YEAR_WISH_CONFIG,
  NEW_YEAR_WISH_EDIT_DELAY_MS,
  buildNewYearWishSteps,
  formatNewYearWishStatusReply,
  hasNewYearWishKeywordHint,
  isLikelyObviousNewYearWish,
  isOneOnOneWishCandidateJid,
  sanitizeNewYearWishConfig,
  sanitizeWishDisplayName,
} from './newYearWish';
import { parseExtendedCommand } from './groupSecurity';

test('New Year Auto-Wish defaults ON and honors saved false toggle', () => {
  assert.equal(DEFAULT_NEW_YEAR_WISH_CONFIG.enabled, true);
  assert.equal(sanitizeNewYearWishConfig(undefined).enabled, true);
  assert.equal(sanitizeNewYearWishConfig({}).enabled, true);
  assert.equal(sanitizeNewYearWishConfig({ enabled: false }).enabled, false);
  assert.equal(sanitizeNewYearWishConfig({ enabled: true }).enabled, true);
});

test('isOneOnOneWishCandidateJid allows strictly 1-on-1 DMs and blocks groups/channels/status', () => {
  assert.equal(isOneOnOneWishCandidateJid('2348012345678@s.whatsapp.net'), true);
  assert.equal(isOneOnOneWishCandidateJid('123456789012345@lid'), true);
  assert.equal(isOneOnOneWishCandidateJid('120363012345@g.us'), false);
  assert.equal(isOneOnOneWishCandidateJid('status@broadcast'), false);
  assert.equal(isOneOnOneWishCandidateJid('1203630999@newsletter'), false);
  assert.equal(isOneOnOneWishCandidateJid(''), false);
});

test('hasNewYearWishKeywordHint catches multilingual wishes and ignores unrelated chat', () => {
  assert.equal(hasNewYearWishKeywordHint('Happy New Year bro!'), true);
  assert.equal(hasNewYearWishKeywordHint('HNY 2027 🎉'), true);
  assert.equal(hasNewYearWishKeywordHint('Happy crossover!'), true);
  assert.equal(hasNewYearWishKeywordHint('Barka da sabuwar shekara'), true);
  assert.equal(hasNewYearWishKeywordHint('Eku odun tuntun!'), true);
  assert.equal(hasNewYearWishKeywordHint('Cheers to 2027 🥂'), true);
  assert.equal(hasNewYearWishKeywordHint('How much is the plan?'), false);
  assert.equal(hasNewYearWishKeywordHint('Ok thanks'), false);
});

test('isLikelyObviousNewYearWish avoids false positives on transactional new year texts', () => {
  assert.equal(isLikelyObviousNewYearWish('Happy New Year!'), true);
  assert.equal(isLikelyObviousNewYearWish('Happy new year bro!'), true);
  assert.equal(isLikelyObviousNewYearWish('Happy new year mom ❤️'), true);
  assert.equal(isLikelyObviousNewYearWish('happy new yearrr everyone'), true);
  assert.equal(isLikelyObviousNewYearWish('hapy new yr'), true);
  assert.equal(isLikelyObviousNewYearWish('HNY dear!'), true);
  assert.equal(isLikelyObviousNewYearWish('I will pay your invoice in the new year'), false);
  assert.equal(isLikelyObviousNewYearWish('Let us schedule the meeting in the new year'), false);
});

test('buildNewYearWishSteps produces 5 clean progressive frames and skips raw phone numbers', () => {
  const withName = buildNewYearWishSteps('Ada');
  assert.equal(withName.length, 5);
  assert.match(withName[0], /Ada/);
  assert.match(withName[1], /2027/);
  assert.match(withName[4], /HAPPY NEW YEAR 2027, Ada!/);

  assert.equal(sanitizeWishDisplayName('+234 801 234 5678'), null);
  assert.equal(sanitizeWishDisplayName('Unknown'), null);
  const withoutName = buildNewYearWishSteps('2348012345678');
  assert.equal(withoutName.length, 5);
  assert.doesNotMatch(withoutName[4], /2348012345678/);
  assert.match(withoutName[4], /HAPPY NEW YEAR 2027!/);
  assert.equal(NEW_YEAR_WISH_EDIT_DELAY_MS, 3000);
});

test('parseExtendedCommand supports .newyear/.wish/.hny/.autowish on/off/status', () => {
  assert.deepEqual(parseExtendedCommand('.newyear off'), {
    kind: 'toggle_setting',
    setting: 'newyear',
    enabled: false,
  });
  assert.deepEqual(parseExtendedCommand('.newyear on'), {
    kind: 'toggle_setting',
    setting: 'newyear',
    enabled: true,
  });
  assert.deepEqual(parseExtendedCommand('.wish status'), { kind: 'newyear_status' });
  assert.deepEqual(parseExtendedCommand('.hny off'), {
    kind: 'toggle_setting',
    setting: 'newyear',
    enabled: false,
  });
  assert.deepEqual(parseExtendedCommand('.autowish'), { kind: 'newyear_status' });

  assert.match(formatNewYearWishStatusReply({ enabled: true }, true), /ON/i);
  assert.match(formatNewYearWishStatusReply({ enabled: false }, true), /OFF/i);
  assert.match(formatNewYearWishStatusReply({ enabled: true }, false), /off|paused|inactive/i);
});
