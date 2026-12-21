import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTagAllMentions,
  isFromConnectedAccount,
  parseTagAllCommand,
  shouldEditTagAllInPlace,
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

test('shouldEditTagAllInPlace always returns false so WhatsApp fires real mention notifications', () => {
  assert.equal(shouldEditTagAllInPlace({ mode: 'text', fromMe: true, hasText: true }), false);
  assert.equal(shouldEditTagAllInPlace({ mode: 'text', fromMe: false, hasText: true }), false);
  assert.equal(shouldEditTagAllInPlace({ mode: 'text', fromMe: true, hasText: false }), false);
  assert.equal(shouldEditTagAllInPlace({ mode: 'reply', fromMe: true, hasText: false }), false);
  assert.equal(shouldEditTagAllInPlace({ mode: 'bare', fromMe: true, hasText: false }), false);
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

test('buildTagAllMentions excludes owner (PN/LID) and deduplicates participant JIDs', () => {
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
});
