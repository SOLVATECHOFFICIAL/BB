import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_STATUS_BACKGROUND_COLOR,
  MAX_STATUS_AUDIENCE,
  MAX_STATUS_MEDIA_SECONDS,
  MAX_STATUS_VOICE_SECONDS,
  buildStatusJidList,
  chunkStatusAudience,
  extractStatusPrivacyFromMutations,
  formatStatusPrivacySummary,
  inferAudioExtension,
  isAudioDocumentMeta,
  parseBaileysStatusPrivacyAction,
  parseInstantStatusCommand,
  parseScheduleCommand,
  resolveStatusBackgroundColor,
  verifyAndFilterStatusAudienceByPrivacy,
} from './statusScheduler.ts';
import { sanitizeScheduledStatusesForMongo } from '../../server/mongoAppStateStore.ts';

test('buildStatusJidList puts owner PN and LID first, deduplicates, and filters invalid JIDs', () => {
  const list = buildStatusJidList({
    ownerJid: '2348011112222:14@s.whatsapp.net',
    ownerLid: '123456789012345:2@lid',
    contactJids: [
      '2348011112222@s.whatsapp.net', // duplicate owner
      '2348099998888@s.whatsapp.net',
      '120363000000000@g.us', // group excluded
      'status@broadcast', // broadcast excluded
      '999888777666@lid', // non-owner LID excluded
      '120363111111111@newsletter', // channel excluded
    ],
    lidToPnValues: ['2348077776666@s.whatsapp.net', '2348099998888@s.whatsapp.net'],
  });

  assert.deepEqual(list, [
    '2348011112222@s.whatsapp.net',
    '123456789012345@lid',
    '2348099998888@s.whatsapp.net',
    '2348077776666@s.whatsapp.net',
  ]);
});

test('buildStatusJidList single-mode LID/PN addressing avoids duplicate owner & aliased contacts', () => {
  const lidToPnEntries: Array<[string, string]> = [
    ['111222333444@lid', '2348099998888@s.whatsapp.net'],
    ['555666777888@lid', '2348077776666@s.whatsapp.net'],
  ];

  const lidMode = buildStatusJidList({
    ownerJid: '2348011112222:14@s.whatsapp.net',
    ownerLid: '123456789012345:2@lid',
    ownerAddressing: 'lid',
    contactLids: ['111222333444@lid', '123456789012345@lid'],
    contactJids: [
      '2348011112222@s.whatsapp.net', // owner PN must NOT be added in LID mode
      '2348099998888@s.whatsapp.net', // aliased to 111222333444@lid
      '2348077776666@s.whatsapp.net', // should map to 555666777888@lid
      '2348055554444@s.whatsapp.net', // unmapped PN kept as fallback
    ],
    lidToPnEntries,
  });

  assert.deepEqual(lidMode, [
    '123456789012345@lid',
    '111222333444@lid',
    '555666777888@lid',
    '2348055554444@s.whatsapp.net',
  ]);

  const pnMode = buildStatusJidList({
    ownerJid: '2348011112222:14@s.whatsapp.net',
    ownerLid: '123456789012345:2@lid',
    ownerAddressing: 'pn',
    contactJids: ['2348099998888@s.whatsapp.net', '2348011112222@s.whatsapp.net'],
    lidToPnEntries,
  });

  assert.deepEqual(pnMode, [
    '2348011112222@s.whatsapp.net',
    '2348099998888@s.whatsapp.net',
  ]);
});

test('resolveStatusBackgroundColor handles ARGB ints, zero-alpha RGB ints, hex strings, and default fallback', () => {
  assert.equal(resolveStatusBackgroundColor(0xff6d28d9), '#FF6D28D9');
  assert.equal(resolveStatusBackgroundColor(0x001b5e20), '#FF1B5E20');
  assert.equal(resolveStatusBackgroundColor('#22C55E'), '#22C55E');
  assert.equal(resolveStatusBackgroundColor(null), DEFAULT_STATUS_BACKGROUND_COLOR);
  assert.equal(resolveStatusBackgroundColor('not-a-color'), DEFAULT_STATUS_BACKGROUND_COLOR);
});

test('sanitizeScheduledStatusesForMongo preserves text/caption/style fields while excluding mediaBase64', () => {
  const sanitized = sanitizeScheduledStatusesForMongo([
    {
      id: 'st1',
      chatJid: '2348011112222@s.whatsapp.net',
      quotedMsgId: 'MSG1',
      mediaType: 'text',
      captionPreview: 'Hello world',
      fullText: 'Hello world full scheduled status text',
      captionText: 'Video caption here',
      backgroundArgb: 0xff1b5e20,
      font: 2,
      mediaBase64: 'SHOULD_BE_DROPPED',
      status: 'pending',
    },
  ]);

  assert.equal(sanitized.length, 1);
  assert.equal(sanitized[0].fullText, 'Hello world full scheduled status text');
  assert.equal(sanitized[0].captionText, 'Video caption here');
  assert.equal(sanitized[0].backgroundArgb, 0xff1b5e20);
  assert.equal(sanitized[0].font, 2);
  assert.equal('mediaBase64' in sanitized[0], false);
});

test('parseInstantStatusCommand, parseScheduleCommand remainder, and 90s cap work cleanly', () => {
  assert.equal(MAX_STATUS_MEDIA_SECONDS, 90);
  assert.deepEqual(parseScheduleCommand('.schedule'), { hasExtraArgs: false, remainder: '' });
  assert.deepEqual(parseScheduleCommand('schedule check this'), {
    hasExtraArgs: true,
    remainder: 'check this',
  });
  assert.equal(parseScheduleCommand('.schedules'), null);

  assert.deepEqual(parseInstantStatusCommand('.post'), { remainder: '' });
  assert.deepEqual(parseInstantStatusCommand('  .POST   nice clip '), {
    remainder: 'nice clip',
  });
  assert.equal(parseInstantStatusCommand('.status'), null);
  assert.equal(parseInstantStatusCommand('post'), null);
  assert.equal(parseInstantStatusCommand('.posts'), null);
});

test('parseBaileysStatusPrivacyAction and formatStatusPrivacySummary handle real WhatsApp enum modes cleanly', () => {
  const whitelistFromEnum = parseBaileysStatusPrivacyAction({
    mode: 0, // ALLOW_LIST
    userJid: ['2348033333333@s.whatsapp.net'],
  });
  assert.ok(whitelistFromEnum);
  assert.equal(whitelistFromEnum?.mode, 'whitelist');
  assert.equal(formatStatusPrivacySummary(whitelistFromEnum), 'Only share with 1');

  const blacklist = parseBaileysStatusPrivacyAction({
    mode: 1, // DENY_LIST
    userJid: ['2348011111111@s.whatsapp.net', '2348022222222@s.whatsapp.net'],
  });
  assert.ok(blacklist);
  assert.equal(blacklist?.mode, 'blacklist');
  assert.equal(blacklist?.list.length, 2);
  assert.equal(formatStatusPrivacySummary(blacklist), 'My contacts except 2');

  const contactsFromEnum = parseBaileysStatusPrivacyAction({
    mode: 2, // CONTACTS
    userJid: [],
  });
  assert.ok(contactsFromEnum);
  assert.equal(contactsFromEnum?.mode, 'contacts');
  assert.equal(formatStatusPrivacySummary(contactsFromEnum), 'My contacts');

  const customList = parseBaileysStatusPrivacyAction({
    mode: 4, // CUSTOM_LIST
    customLists: [
      { isSelected: false, userJid: ['2348099990000@s.whatsapp.net'] },
      { isSelected: true, userJid: ['2348044445555@s.whatsapp.net', '2348066667777@s.whatsapp.net'] },
    ],
  });
  assert.ok(customList);
  assert.equal(customList?.mode, 'whitelist');
  assert.deepEqual(customList?.list, ['2348044445555@s.whatsapp.net', '2348066667777@s.whatsapp.net']);

  const extracted = extractStatusPrivacyFromMutations([
    { syncAction: { value: { statusPrivacy: { mode: 2, userJid: [] } } } },
    { syncAction: { value: { statusPrivacy: { mode: 1, userJid: ['2348012345678@s.whatsapp.net'] } } } },
  ]);
  assert.equal(extracted?.mode, 'blacklist');
  assert.deepEqual(extracted?.list, ['2348012345678@s.whatsapp.net']);
});

test('buildStatusJidList and verifyAndFilterStatusAudienceByPrivacy scale to 300,000+ contacts with strict rule enforcement', () => {
  assert.ok(MAX_STATUS_AUDIENCE >= 300_000);
  const total = 300_000;
  const contacts = new Array<string>(total);
  for (let i = 0; i < total; i += 1) {
    contacts[i] = `23481${String(10000000 + i)}@s.whatsapp.net`;
  }
  const owner = '2348099998888@s.whatsapp.net';
  const excludedA = contacts[1234];
  const excludedB = contacts[295_123];
  const excludedALid = '777888999000111@lid';

  const blacklistAudience = buildStatusJidList({
    ownerJid: owner,
    contactJids: contacts,
    lidToPnEntries: [[excludedALid, excludedA]],
    statusPrivacy: {
      mode: 'blacklist',
      list: [excludedALid, excludedB],
      updatedAt: null,
      source: 'whatsapp_sync',
    },
  });
  assert.equal(blacklistAudience.length, total - 2 + 1); // all 299,998 non-excluded + owner
  assert.equal(blacklistAudience.includes(excludedA), false);
  assert.equal(blacklistAudience.includes(excludedB), false);

  const verifiedBlacklist = verifyAndFilterStatusAudienceByPrivacy({
    audience: [owner, excludedA, excludedB, contacts[250_000]],
    ownerJid: owner,
    lidToPnEntries: [[excludedALid, excludedA]],
    statusPrivacy: {
      mode: 'blacklist',
      list: [excludedALid, excludedB],
      updatedAt: null,
      source: 'whatsapp_sync',
    },
  });
  assert.deepEqual(verifiedBlacklist, [owner, contacts[250_000]]);

  const verifiedWhitelist = verifyAndFilterStatusAudienceByPrivacy({
    audience: [owner, contacts[1], contacts[2], contacts[250_000]],
    ownerJid: owner,
    statusPrivacy: {
      mode: 'whitelist',
      list: [contacts[2]],
      updatedAt: null,
      source: 'whatsapp_sync',
    },
  });
  assert.deepEqual(verifiedWhitelist, [owner, contacts[2]]);
});

test('buildStatusJidList enforces blacklist/whitelist with PN↔LID aliases and keeps >250 contacts', () => {
  const manyContacts = Array.from(
    { length: 320 },
    (_, i) => `23480${String(10000000 + i)}@s.whatsapp.net`
  );
  const excludedPn = manyContacts[5];
  const excludedLid = '999000111222@lid';

  const blacklistAudience = buildStatusJidList({
    ownerJid: '2348099998888@s.whatsapp.net',
    contactJids: manyContacts,
    lidToPnEntries: [[excludedLid, excludedPn]],
    statusPrivacy: {
      mode: 'blacklist',
      list: [excludedLid],
      updatedAt: null,
      source: 'whatsapp_sync',
    },
  });
  assert.equal(blacklistAudience.includes(excludedPn), false);
  assert.equal(blacklistAudience.length, 320); // owner + 319 contacts (no 250 cap!)

  const whitelistAudience = buildStatusJidList({
    ownerJid: '2348099998888@s.whatsapp.net',
    contactJids: manyContacts,
    statusPrivacy: {
      mode: 'whitelist',
      list: [manyContacts[2], '2348077771111@s.whatsapp.net'],
      updatedAt: null,
      source: 'whatsapp_sync',
    },
  });
  assert.deepEqual(whitelistAudience, [
    '2348099998888@s.whatsapp.net',
    manyContacts[2],
    '2348077771111@s.whatsapp.net',
  ]);

  const chunks = chunkStatusAudience(blacklistAudience, '2348099998888@s.whatsapp.net', 150);
  assert.equal(chunks.length, 3);
  for (const ch of chunks) {
    assert.equal(ch[0], '2348099998888@s.whatsapp.net');
  }
});

test('isAudioDocumentMeta and inferAudioExtension detect MP3/audio documents even with octet-stream mime', () => {
  assert.equal(MAX_STATUS_VOICE_SECONDS, 90);
  assert.equal(isAudioDocumentMeta({ mimetype: 'audio/mpeg', fileName: 'song.mp3' }), true);
  assert.equal(isAudioDocumentMeta({ mimetype: 'application/octet-stream', fileName: 'MySong.MP3' }), true);
  assert.equal(isAudioDocumentMeta({ mimetype: 'application/x-mp3', fileName: 'track' }), true);
  assert.equal(isAudioDocumentMeta({ mimetype: '', fileName: 'beat.m4a' }), true);
  assert.equal(isAudioDocumentMeta({ mimetype: 'application/octet-stream', fileName: 'voice.caf' }), true);
  assert.equal(isAudioDocumentMeta({ mimetype: 'application/octet-stream', fileName: 'studio.aiff' }), true);
  assert.equal(isAudioDocumentMeta({ mimetype: 'application/octet-stream', fileName: 'track.mka' }), true);
  assert.equal(isAudioDocumentMeta({ mimetype: 'application/pdf', fileName: 'doc.pdf' }), false);
  assert.equal(isAudioDocumentMeta(null), false);

  assert.equal(inferAudioExtension('application/octet-stream', 'MySong.MP3'), 'mp3');
  assert.equal(inferAudioExtension('audio/mpeg', undefined), 'mp3');
  assert.equal(inferAudioExtension('audio/mp4', undefined), 'm4a');
  assert.equal(inferAudioExtension('audio/ogg; codecs=opus', undefined), 'ogg');
  assert.equal(inferAudioExtension('audio/x-aiff', undefined), 'aiff');
  assert.equal(inferAudioExtension('audio/x-caf', undefined), 'caf');
  assert.equal(inferAudioExtension('audio/x-matroska', undefined), 'mka');
  assert.equal(inferAudioExtension('application/octet-stream', 'noext'), 'audio');
});

