import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTagAllMentions,
  getTagAllEditText,
  isFromConnectedAccount,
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
