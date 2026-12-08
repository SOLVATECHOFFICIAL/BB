import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractMessageText,
  extractQuotedContext,
  extractQuotedMessage,
  isVivCommand,
  mergeQuotedWithStoredMessage,
  normalizeOwnerDmJid,
  sanitizePhoneForPairing,
  unwrapViewOnceMedia,
} from './vivParser';

test('isVivCommand matches open, .vv, and .viv commands strictly', () => {
  assert.equal(isVivCommand('.viv'), true);
  assert.equal(isVivCommand('  .VIV  '), true);
  assert.equal(isVivCommand('.vv'), true);
  assert.equal(isVivCommand('  .VV '), true);
  assert.equal(isVivCommand('open'), true);
  assert.equal(isVivCommand('  OPEN  '), true);
  assert.equal(isVivCommand('.ping'), false);
  assert.equal(isVivCommand('hello open'), false);
  assert.equal(isVivCommand('opened'), false);
});

test('sanitizePhoneForPairing strips formatting and validates digit length', () => {
  const valid = sanitizePhoneForPairing('+1 (555) 234-5678');
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal(valid.digits, '15552345678');
  }

  const short = sanitizePhoneForPairing('12345');
  assert.equal(short.ok, false);
});

test('normalizeOwnerDmJid strips device suffix for DM delivery', () => {
  assert.equal(
    normalizeOwnerDmJid('15551234567:18@s.whatsapp.net'),
    '15551234567@s.whatsapp.net'
  );
  assert.equal(
    normalizeOwnerDmJid('15551234567@s.whatsapp.net'),
    '15551234567@s.whatsapp.net'
  );
  assert.equal(normalizeOwnerDmJid(''), null);
});

test('extractMessageText and extractQuotedContext extract stanzaId, participant, and viewOnce payload', () => {
  const msg = {
    ephemeralMessage: {
      message: {
        extendedTextMessage: {
          text: 'open',
          contextInfo: {
            stanzaId: 'ABC123STANZA',
            participant: '15559876543@s.whatsapp.net',
            quotedMessage: {
              viewOnceMessageV2: {
                message: {
                  imageMessage: {
                    caption: 'secret photo',
                    mimetype: 'image/jpeg',
                    mediaKey: 'keybytes',
                    directPath: '/v/t62.7118-24/123',
                  },
                },
              },
            },
          },
        },
      },
    },
  };

  assert.equal(extractMessageText(msg), 'open');
  const ctx = extractQuotedContext(msg);
  assert.equal(ctx.stanzaId, 'ABC123STANZA');
  assert.equal(ctx.participant, '15559876543@s.whatsapp.net');

  const quoted = extractQuotedMessage(msg);
  assert.ok(quoted);
  const unwrapped = unwrapViewOnceMedia(quoted);
  assert.ok(unwrapped);
  assert.equal(unwrapped?.mediaType, 'image');
  assert.equal(unwrapped?.caption, 'secret photo');
  assert.equal(unwrapped?.wasViewOnceFlagged, true);
});

test('unwrapViewOnceMedia recovers previously opened or older view-once media with mediaKey', () => {
  const openedOldMessage = {
    imageMessage: {
      caption: 'old pic from last year',
      mimetype: 'image/jpeg',
      mediaKey: new Uint8Array([1, 2, 3]),
      directPath: '/v/t62.7118-24/old',
    },
  };
  const recovered = unwrapViewOnceMedia(openedOldMessage);
  assert.ok(recovered);
  assert.equal(recovered?.mediaType, 'image');
  assert.equal(recovered?.wasViewOnceFlagged, false);

  const merged = mergeQuotedWithStoredMessage(
    { imageMessage: { mimetype: 'image/jpeg' } },
    openedOldMessage
  );
  const unwrappedMerged = unwrapViewOnceMedia(merged);
  assert.ok(unwrappedMerged);
  assert.equal(unwrappedMerged?.mediaNode.directPath, '/v/t62.7118-24/old');
  assert.equal(unwrappedMerged?.mediaNode.url, 'https://mmg.whatsapp.net/v/t62.7118-24/old');
});

test('unwrapViewOnceMedia and mergeQuotedWithStoredMessage handle viewOnce voice notes, deviceSentMessage, and empty keys', () => {
  const voiceOriginal = {
    deviceSentMessage: {
      message: {
        viewOnceMessageV2Extension: {
          message: {
            audioMessage: {
              mimetype: 'audio/ogg; codecs=opus',
              ptt: true,
              mediaKey: new Uint8Array([9, 8, 7]),
              directPath: '/v/t62.7117-24/ptt-vo',
            },
          },
        },
      },
    },
  };

  const strippedQuotedWithEmptyKeys = {
    audioMessage: {
      mimetype: '',
      ptt: true,
      viewOnce: true,
      mediaKey: new Uint8Array(0),
      directPath: '',
      url: '',
    },
  };

  const merged = mergeQuotedWithStoredMessage(strippedQuotedWithEmptyKeys, voiceOriginal);
  const unwrapped = unwrapViewOnceMedia(merged);
  assert.ok(unwrapped);
  assert.equal(unwrapped?.mediaType, 'audio');
  assert.equal(unwrapped?.ptt, true);
  assert.equal(unwrapped?.mediaNode.directPath, '/v/t62.7117-24/ptt-vo');
  assert.equal(unwrapped?.mediaNode.url, 'https://mmg.whatsapp.net/v/t62.7117-24/ptt-vo');
});


test('unwrapViewOnceMedia and mergeQuotedWithStoredMessage handle viewOnce voice notes, deviceSentMessage, and empty keys', () => {
  const voiceOriginal = {
    deviceSentMessage: {
      message: {
        viewOnceMessageV2Extension: {
          message: {
            audioMessage: {
              mimetype: 'audio/ogg; codecs=opus',
              ptt: true,
              mediaKey: new Uint8Array([9, 8, 7]),
              directPath: '/v/t62.7117-24/ptt-vo',
            },
          },
        },
      },
    },
  };

  const strippedQuotedWithEmptyKeys = {
    audioMessage: {
      mimetype: '',
      ptt: true,
      viewOnce: true,
      mediaKey: new Uint8Array(0),
      directPath: '',
      url: '',
    },
  };

  const merged = mergeQuotedWithStoredMessage(strippedQuotedWithEmptyKeys, voiceOriginal);
  const unwrapped = unwrapViewOnceMedia(merged);
  assert.ok(unwrapped);
  assert.equal(unwrapped?.mediaType, 'audio');
  assert.equal(unwrapped?.ptt, true);
  assert.equal(unwrapped?.mediaNode.directPath, '/v/t62.7117-24/ptt-vo');
  assert.equal(unwrapped?.mediaNode.url, 'https://mmg.whatsapp.net/v/t62.7117-24/ptt-vo');
});

