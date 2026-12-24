import assert from 'node:assert/strict';
import test from 'node:test';
import { extractDeletedContent } from './antiDelete.ts';
import {
  type StickerOriginalRecord,
  canChatCarryStickerSound,
  extractStickerRemainderText,
  findStickerOriginal,
  getStickerFpsFromDelays,
  normalizeFileSha256Hex,
  parseStickerCommand,
  validateStickerTarget,
} from './stickers.ts';

test('parseStickerCommand matches .sticker and .antisticker with optional trailing text', () => {
  assert.equal(parseStickerCommand('.sticker'), '.sticker');
  assert.equal(parseStickerCommand('  .STICKER '), '.sticker');
  assert.equal(parseStickerCommand('.sticker wassup'), '.sticker');
  assert.equal(parseStickerCommand('.antisticker'), '.antisticker');
  assert.equal(parseStickerCommand('.AntiSticker hi there'), '.antisticker');
  assert.equal(parseStickerCommand('.stickers'), null);
  assert.equal(parseStickerCommand('make .sticker'), null);

  assert.equal(extractStickerRemainderText('.sticker'), '');
  assert.equal(extractStickerRemainderText('.sticker wassup'), 'wassup');
  assert.equal(extractStickerRemainderText('.antisticker   nice one '), 'nice one');
});

test('validateStickerTarget enforces reply-only and blocks sticker/media crossover', () => {
  assert.equal(
    validateStickerTarget({ command: '.sticker', hasQuotedReply: false, sourceType: 'image' }).ok,
    false
  );
  assert.equal(
    validateStickerTarget({ command: '.sticker', hasQuotedReply: true, sourceType: 'sticker' }).ok,
    false
  );
  assert.equal(
    validateStickerTarget({ command: '.sticker', hasQuotedReply: true, sourceType: 'image' }).ok,
    true
  );
  assert.equal(
    validateStickerTarget({ command: '.sticker', hasQuotedReply: true, sourceType: 'video' }).ok,
    true
  );

  assert.equal(
    validateStickerTarget({ command: '.antisticker', hasQuotedReply: false, sourceType: 'sticker' }).ok,
    false
  );
  assert.equal(
    validateStickerTarget({ command: '.antisticker', hasQuotedReply: true, sourceType: 'image' }).ok,
    false
  );
  assert.equal(
    validateStickerTarget({ command: '.antisticker', hasQuotedReply: true, sourceType: 'video' }).ok,
    false
  );
  assert.equal(
    validateStickerTarget({ command: '.antisticker', hasQuotedReply: true, sourceType: 'sticker' }).ok,
    true
  );
});

test('canChatCarryStickerSound allows 1v1 and groups while excluding statuses/channels/bots', () => {
  assert.equal(canChatCarryStickerSound('2348012345678@s.whatsapp.net'), true);
  assert.equal(canChatCarryStickerSound('123456@g.us'), true);
  assert.equal(canChatCarryStickerSound('status@broadcast'), false);
  assert.equal(canChatCarryStickerSound('999@newsletter'), false);
});

test('extractDeletedContent unwraps audioStickerMessage with embedded audioMessage', () => {
  const extracted = extractDeletedContent({
    audioStickerMessage: {
      message: {
        stickerMessage: {
          mimetype: 'image/webp',
          isAnimated: true,
          url: 'https://mmg.whatsapp.net/stk',
          mediaKey: new Uint8Array([1, 2, 3]),
          audioMessage: {
            mimetype: 'audio/ogg; codecs=opus',
            url: 'https://mmg.whatsapp.net/aud',
            mediaKey: new Uint8Array([4, 5, 6]),
          },
        },
      },
    },
  });
  assert.equal(extracted.messageType, 'sticker');
  assert.equal(extracted.downloadableType, 'sticker');
  assert.ok(extracted.stickerAudioNode);
  assert.equal(extracted.stickerAudioNode?.mimetype, 'audio/ogg; codecs=opus');
});

test('findStickerOriginal matches saved uncropped source by msgId, webpSha256, or fileSha256Hex', () => {
  const sampleSha = Buffer.alloc(32, 0xab);
  const shaHex = normalizeFileSha256Hex(sampleSha);
  const records: StickerOriginalRecord[] = [
    {
      id: 'orig-1',
      filename: 'orig-1.mp4',
      sourceType: 'video',
      mimetype: 'video/mp4',
      sentMsgIds: ['MSG_AAA'],
      webpSha256: '11112222',
      fileSha256Hex: shaHex,
      sizeBytes: 123456,
      createdAt: '2026-12-20T00:00:00.000Z',
    },
  ];
  assert.equal(findStickerOriginal(records, { msgId: 'MSG_AAA' })?.id, 'orig-1');
  assert.equal(
    findStickerOriginal(records, { msgId: 'DIFFERENT_FWD_ID', webpSha256: '11112222' })?.id,
    'orig-1'
  );
  assert.equal(
    findStickerOriginal(records, { msgId: 'OTHER', fileSha256Hex: shaHex })?.id,
    'orig-1'
  );
  assert.equal(
    findStickerOriginal(records, { msgId: 'STRANGER', webpSha256: '999999' }),
    null
  );
});

test('getStickerFpsFromDelays computes bounded natural playback fps', () => {
  assert.equal(getStickerFpsFromDelays([8, 8, 8, 8]), 13);
  assert.equal(getStickerFpsFromDelays([10, 10, 10]), 10);
  assert.equal(getStickerFpsFromDelays([0, -1]), 12);
  assert.equal(getStickerFpsFromDelays([1]), 30);
});
