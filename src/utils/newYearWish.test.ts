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

test('isLikelyObviousNewYearWish catches 200+ typos, variants, slang, and avoids ordinary chat false positives', () => {
  const positiveSamples = [
    'Happy New Year!',
    'Happy new year bro!',
    'Happy new year mom ❤️',
    'Happy new year mummy',
    'happy new yearrr everyone',
    'hapy new yr',
    'hppy nw yer',
    'happi nwe yaer boss',
    'hapi nuw yera sir',
    'hzppy nwe ywar',
    'hpapy mew yera',
    'jappy new yewr fam',
    'gappy nrw yeat',
    'ahppy nwu yaer',
    'happynewyear',
    'hapynewyr',
    'happynewyearbro',
    'happeynewyearmummy',
    'hpapynewyear',
    'hapy27',
    'hny',
    'H.N.Y 2027',
    'h-n-y dear',
    'hpny',
    'happy2027',
    'happy 2k27',
    'HNY27',
    'Blessed new year my love',
    'Prosperous new year to you',
    'Goodbye 2026!',
    'Welcome to 2027',
    'Hello 2027',
    '2027 don enter o!',
    'We made it to 2027',
    'Happy crossover!',
    'Eku odun tuntun mummy',
    'Barka da sabuwar shekara',
    'Afo ohuru oma',
    'Bonne année!',
    'Feliz año nuevo!',
    'Feliz ano novo!',
    'May 2027 bring you peace and wins',
  ];
  for (const sample of positiveSamples) {
    assert.equal(hasNewYearWishKeywordHint(sample), true, `hint missed: ${sample}`);
    assert.equal(isLikelyObviousNewYearWish(sample), true, `obvious missed: ${sample}`);
  }

  const longWish = `Happy New Year 2027! ${'May God bless you with peace, joy, health, and abundance. '.repeat(25)}Cheers to a bright year ahead!`;
  assert.equal(hasNewYearWishKeywordHint(longWish), true);
  assert.equal(isLikelyObviousNewYearWish(longWish), true);

  const negativeSamples = [
    'I will pay your invoice in the new year',
    'Let us schedule the meeting in the new year',
    'How much is the plan?',
    'Good morning how are you',
    'Have a nice weekend bro',
    'Help me check my order now',
  ];
  for (const sample of negativeSamples) {
    assert.equal(isLikelyObviousNewYearWish(sample), false, `false positive: ${sample}`);
  }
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
  assert.equal(NEW_YEAR_WISH_EDIT_DELAY_MS, 2000);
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
  assert.deepEqual(parseExtendedCommand('.newyear reset'), { kind: 'newyear_reset' });
  assert.deepEqual(parseExtendedCommand('.wish clear'), { kind: 'newyear_reset' });

  assert.match(formatNewYearWishStatusReply({ enabled: true }, true), /ON/i);
  assert.match(formatNewYearWishStatusReply({ enabled: false }, true), /OFF/i);
  assert.match(formatNewYearWishStatusReply({ enabled: true }, false), /off|paused|inactive/i);
});
