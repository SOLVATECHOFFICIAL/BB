import assert from 'node:assert/strict';
import test from 'node:test';
import {
  extractQuotedRemoteJid,
  parseSendCommand,
  resolveSendTargetJid,
} from './sendStatus.ts';

test('parseSendCommand strictly matches .send', () => {
  assert.equal(parseSendCommand('.send'), true);
  assert.equal(parseSendCommand('  .SEND  '), true);
  assert.equal(parseSendCommand('.sender'), false);
  assert.equal(parseSendCommand('.send hi'), false);
  assert.equal(parseSendCommand('please .send'), false);
});

test('resolveSendTargetJid sends into the 1v1 chat or falls back to status poster', () => {
  assert.equal(
    resolveSendTargetJid({
      chatJid: '2348012345678@s.whatsapp.net',
      quotedParticipant: '2348012345678@s.whatsapp.net',
    }),
    '2348012345678@s.whatsapp.net'
  );
  assert.equal(
    resolveSendTargetJid({
      chatJid: 'status@broadcast',
      quotedParticipant: '68561166942242@lid',
    }),
    '68561166942242@lid'
  );
  assert.equal(
    resolveSendTargetJid({
      chatJid: 'status@broadcast',
      quotedParticipant: null,
    }),
    null
  );
  assert.equal(
    resolveSendTargetJid({
      chatJid: '12345@newsletter',
      quotedParticipant: null,
    }),
    null
  );
});

test('extractQuotedRemoteJid detects status@broadcast replies', () => {
  const statusReply = {
    extendedTextMessage: {
      text: '.send',
      contextInfo: {
        remoteJid: 'status@broadcast',
        participant: '68561166942242@lid',
        stanzaId: 'ABC123',
        quotedMessage: { conversation: 'Status text' },
      },
    },
  };
  assert.equal(extractQuotedRemoteJid(statusReply), 'status@broadcast');
  assert.equal(extractQuotedRemoteJid({ conversation: '.send' }), null);
});
