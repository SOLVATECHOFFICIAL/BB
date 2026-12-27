import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  buildTagAllMentions,
  buildVisibleTagAllText,
  getHideTagEditText,
  getTagAllEditText,
  isFromConnectedAccount,
  isStrictOwnerCommandTrigger,
  parseGroupMentionCommand,
  parseHideTagCommand,
  parseTagAllCommand,
  shouldEditTagAllInPlace,
  TAG_ALL_EMPTY_TEXT,
} from './tagAll';

test('parseTagAllCommand matches .tagall, .tag all, @tagall, and @tag all with optional text', () => {
  assert.deepEqual(parseTagAllCommand('.tagall'), { matched: true, text: '' });
  assert.deepEqual(parseTagAllCommand('  .TAGALL   hello team  '), {
    matched: true,
    text: 'hello team',
  });
  assert.deepEqual(parseTagAllCommand('.tag all check this\nline 2'), {
    matched: true,
    text: 'check this\nline 2',
  });
  assert.deepEqual(parseTagAllCommand('@tagall whatsapp'), {
    matched: true,
    text: 'whatsapp',
  });
  assert.deepEqual(parseTagAllCommand('@tag all how far'), {
    matched: true,
    text: 'how far',
  });
  assert.equal(parseTagAllCommand('tagall'), null);
  assert.equal(parseTagAllCommand('hello .tagall'), null);
  assert.equal(parseTagAllCommand('hello @tagall'), null);
  assert.equal(parseTagAllCommand('.tagallnow'), null);
});

test('parseHideTagCommand and parseGroupMentionCommand distinguish visible .tagall from silent .hidetag', () => {
  assert.deepEqual(parseHideTagCommand('.hidetag'), { matched: true, text: '' });
  assert.deepEqual(parseHideTagCommand(".hidetag what's up?"), { matched: true, text: "what's up?" });
  assert.deepEqual(parseHideTagCommand(".hidetagall what's up?"), { matched: true, text: "what's up?" });
  assert.deepEqual(parseHideTagCommand(".hide tagall what's up?"), { matched: true, text: "what's up?" });
  assert.deepEqual(parseHideTagCommand('.hide tag all hello'), { matched: true, text: 'hello' });
  assert.deepEqual(parseHideTagCommand('.hide meeting now'), { matched: true, text: 'meeting now' });
  assert.equal(parseHideTagCommand('.hideout'), null);
  assert.equal(parseHideTagCommand('hidetag hi'), null);

  assert.deepEqual(parseGroupMentionCommand('.tagall hey'), { kind: 'tagall', text: 'hey' });
  assert.deepEqual(parseGroupMentionCommand('.hide tagall hey'), { kind: 'hidetag', text: 'hey' });
  assert.deepEqual(parseGroupMentionCommand('.hidetag'), { kind: 'hidetag', text: '' });
  assert.equal(parseGroupMentionCommand('.ping'), null);
});

test('buildVisibleTagAllText lists visible mentions vertically with numbering and getHideTagEditText shows only text', () => {
  const mentions = ['2348011112222@s.whatsapp.net', '333444555:2@lid'];
  const visible = buildVisibleTagAllText('Team update', mentions);
  assert.equal(visible, 'Team update\n\n1. @2348011112222\n2. @333444555');

  const bareVisible = buildVisibleTagAllText('', mentions);
  assert.equal(bareVisible, '📢 *Tag All (2)*\n\n1. @2348011112222\n2. @333444555');

  assert.equal(getHideTagEditText("  what's up?  ", 'quoted'), "what's up?");
  assert.equal(getHideTagEditText('', 'quoted msg'), 'quoted msg');
  assert.equal(getHideTagEditText('', ''), TAG_ALL_EMPTY_TEXT);
});

test('shouldEditTagAllInPlace edits owner triggers into no-message for text, reply, and bare modes', () => {
  assert.equal(shouldEditTagAllInPlace({ mode: 'text', fromMe: true, hasText: true }), true);
  assert.equal(shouldEditTagAllInPlace({ mode: 'text', fromMe: false, hasText: true }), false);
  assert.equal(shouldEditTagAllInPlace({ mode: 'text', fromMe: true, hasText: false }), true);
  assert.equal(shouldEditTagAllInPlace({ mode: 'reply', fromMe: true, hasText: false }), true);
  assert.equal(shouldEditTagAllInPlace({ mode: 'bare', fromMe: true, hasText: false }), true);
  assert.equal(getTagAllEditText(''), TAG_ALL_EMPTY_TEXT);
  assert.equal(getTagAllEditText('   '), TAG_ALL_EMPTY_TEXT);
  assert.equal(getTagAllEditText('  hello team  '), 'hello team');
});

test('isStrictOwnerCommandTrigger allows ONLY fromMe messages and ignores bot-generated IDs', () => {
  const botIds = new Set(['BOT_MSG_1']);
  assert.equal(
    isStrictOwnerCommandTrigger({ fromMe: true, msgId: 'OWNER_1', botGeneratedIds: [botIds] }),
    true
  );
  assert.equal(
    isStrictOwnerCommandTrigger({ fromMe: false, msgId: 'OTHER_USER', botGeneratedIds: [botIds] }),
    false
  );
  assert.equal(
    isStrictOwnerCommandTrigger({ fromMe: undefined, msgId: 'UNKNOWN', botGeneratedIds: [botIds] }),
    false
  );
  assert.equal(
    isStrictOwnerCommandTrigger({ fromMe: true, msgId: 'BOT_MSG_1', botGeneratedIds: [botIds] }),
    false
  );

  const ownerJids = ['2349063285877@s.whatsapp.net', '141365191176356@lid'];
  assert.equal(
    isStrictOwnerCommandTrigger({
      fromMe: true,
      msgId: 'OWNER_GRP_1',
      participant: '2349063285877:5@s.whatsapp.net',
      ownerJids,
    }),
    true
  );
  assert.equal(
    isStrictOwnerCommandTrigger({
      fromMe: true,
      msgId: 'OWNER_GRP_2',
      participant: '141365191176356:2@lid',
      ownerJids,
    }),
    true
  );
  assert.equal(
    isStrictOwnerCommandTrigger({
      fromMe: true,
      msgId: 'SPOOFED_OTHER_PN',
      participant: '2348099999999@s.whatsapp.net',
      ownerJids,
    }),
    false
  );
  assert.equal(
    isStrictOwnerCommandTrigger({
      fromMe: true,
      msgId: 'SPOOFED_OTHER_LID',
      participant: '999888777666@lid',
      ownerJids,
    }),
    false
  );
  // Allow freshly-paired owner LID when only PN is registered so owner commands never break
  assert.equal(
    isStrictOwnerCommandTrigger({
      fromMe: true,
      msgId: 'FRESH_PAIR_LID',
      participant: '555444333222@lid',
      ownerJids: ['2349063285877@s.whatsapp.net'],
    }),
    true
  );
});

test('baileysManager strictly enforces owner-only commands and edit-in-place without text fallback', () => {
  const bmSrc = fs.readFileSync('server/baileysManager.ts', 'utf8');
  assert.match(bmSrc, /private isOwnerCommand\(msg:/);
  assert.match(bmSrc, /const fromOwner = this\.isOwnerCommand\(msg\);/);
  assert.match(bmSrc, /parseGroupMentionCommand\(text\)/);
  assert.match(bmSrc, /buildVisibleTagAllText\(parsed\.text, mentions, quotedText\)/);
  assert.match(bmSrc, /getHideTagEditText\(parsed\.text, quotedText\)/);
  assert.match(
    bmSrc,
    /if \(options\?\.fallbackSend !== true\) \{\s*if \(chatJid\.endsWith\('@g\.us'\)\) \{[\s\S]*?\.sendMessage\(dmTarget,[\s\S]*?return undefined;\s*\}/
  );
  assert.doesNotMatch(bmSrc, /Fallback only if trigger cannot be edited/);
});

test('isFromConnectedAccount strictly allows only the connected account', () => {
  assert.equal(
    isFromConnectedAccount({
      fromMe: true,
      participant: null,
      ownerDmJid: '2349063285877@s.whatsapp.net',
      ownerLidJid: '141365191176356@lid',
    }),
    true
  );

  assert.equal(
    isFromConnectedAccount({
      fromMe: false,
      participant: '141365191176356:4@lid',
      ownerDmJid: '2349063285877@s.whatsapp.net',
      ownerLidJid: '141365191176356@lid',
    }),
    true
  );

  assert.equal(
    isFromConnectedAccount({
      fromMe: false,
      participant: '999999999@s.whatsapp.net',
      ownerDmJid: '2349063285877@s.whatsapp.net',
      ownerLidJid: '141365191176356@lid',
    }),
    false
  );
});

test('buildTagAllMentions excludes owner (PN/LID), deduplicates, and honors addressingMode', () => {
  const mentions = buildTagAllMentions(
    [
      { id: '2349063285877:1@s.whatsapp.net' },
      { id: '141365191176356@lid', phoneNumber: '2349063285877@s.whatsapp.net' },
      { id: '111111111@lid' },
      { id: '111111111@lid' },
      { id: '222222222@s.whatsapp.net' },
    ],
    '2349063285877@s.whatsapp.net',
    '141365191176356@lid'
  );
  assert.deepEqual(mentions, ['111111111@lid', '222222222@s.whatsapp.net']);

  const pnMentions = buildTagAllMentions(
    [
      { id: '333@lid', phoneNumber: '2348011112222@s.whatsapp.net', lid: '333@lid' },
      { id: '2348033334444@s.whatsapp.net', lid: '444@lid' },
    ],
    '2349063285877@s.whatsapp.net',
    '141365191176356@lid',
    { addressingMode: 'pn' }
  );
  assert.deepEqual(pnMentions, ['2348011112222@s.whatsapp.net', '2348033334444@s.whatsapp.net']);

  const lidMentions = buildTagAllMentions(
    [
      { id: '2348011112222@s.whatsapp.net', lid: '333@lid' },
      { id: '2348033334444@s.whatsapp.net', lid: '444@lid' },
    ],
    '2349063285877@s.whatsapp.net',
    '141365191176356@lid',
    { addressingMode: 'lid' }
  );
  assert.deepEqual(lidMentions, ['333@lid', '444@lid']);
});
