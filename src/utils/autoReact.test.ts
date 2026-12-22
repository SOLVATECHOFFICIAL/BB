import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_AUTO_REACT_EMOJIS,
  evaluateAutoReactTrigger,
  extractMentionedJids,
  isOwnerAdminInParticipants,
  parseEmojiPool,
  pickRandomEmojis,
} from './autoReact';

test('parseEmojiPool splits consecutive and separated emojis, deduplicates, ignores ASCII, and caps at 20', () => {
  const parsed = parseEmojiPool('🔥😂❤️, 🔥 abc 123 👍🏽 🇳🇬 👨‍👩‍👧‍👦 1️⃣');
  assert.deepEqual(parsed, ['🔥', '😂', '❤️', '👍🏽', '🇳🇬', '👨‍👩‍👧‍👦', '1️⃣']);

  const twentyFive = '😀😁😂🤣😃😄😅😆😉😊😋😎😍😘🥰😗😙😚☺️🙂🤗🤩🤔🤨😐';
  const capped = parseEmojiPool(twentyFive);
  assert.equal(capped.length, MAX_AUTO_REACT_EMOJIS);
  assert.equal(capped[0], '😀');
});

test('extractMentionedJids extracts mentions across wrapped messages', () => {
  const msg = {
    ephemeralMessage: {
      message: {
        extendedTextMessage: {
          text: 'yo @2349063285877 check this',
          contextInfo: {
            mentionedJid: ['2349063285877@s.whatsapp.net', '12345@lid'],
          },
        },
      },
    },
  };
  assert.deepEqual(extractMentionedJids(msg), [
    '2349063285877@s.whatsapp.net',
    '12345@lid',
  ]);
});

test('evaluateAutoReactTrigger handles all, reply_or_mention, self messages, and non-content packets', () => {
  const ownerDmJid = '2349063285877@s.whatsapp.net';
  const ownerLidJid = '141365191176356@lid';

  // Self message never triggers
  assert.deepEqual(
    evaluateAutoReactTrigger({
      mode: 'all',
      message: { conversation: 'hi' },
      fromMe: true,
      ownerDmJid,
      ownerLidJid,
    }),
    { shouldReact: false, reason: null }
  );

  // Reaction message never triggers
  assert.deepEqual(
    evaluateAutoReactTrigger({
      mode: 'all',
      message: { reactionMessage: { text: '🔥' } },
      fromMe: false,
      ownerDmJid,
      ownerLidJid,
    }),
    { shouldReact: false, reason: null }
  );

  // Mode 'all' reacts to normal messages
  assert.deepEqual(
    evaluateAutoReactTrigger({
      mode: 'all',
      message: { conversation: 'good morning group' },
      fromMe: false,
      ownerDmJid,
      ownerLidJid,
    }),
    { shouldReact: true, reason: 'all' }
  );

  // Mode 'reply_or_mention' skips unrelated messages
  assert.deepEqual(
    evaluateAutoReactTrigger({
      mode: 'reply_or_mention',
      message: { conversation: 'random message' },
      fromMe: false,
      ownerDmJid,
      ownerLidJid,
    }),
    { shouldReact: false, reason: null }
  );

  // Mode 'reply_or_mention' detects reply via LID participant
  assert.deepEqual(
    evaluateAutoReactTrigger({
      mode: 'reply_or_mention',
      message: {
        extendedTextMessage: {
          text: 'yes bro',
          contextInfo: {
            stanzaId: 'MSG1',
            participant: '141365191176356@lid',
            quotedMessage: { conversation: 'my earlier msg' },
          },
        },
      },
      fromMe: false,
      ownerDmJid,
      ownerLidJid,
    }),
    { shouldReact: true, reason: 'reply' }
  );

  // Mode 'reply_or_mention' detects @mention via mentionedJid
  assert.deepEqual(
    evaluateAutoReactTrigger({
      mode: 'reply_or_mention',
      message: {
        extendedTextMessage: {
          text: '@2349063285877 look',
          contextInfo: {
            mentionedJid: ['2349063285877:4@s.whatsapp.net'],
          },
        },
      },
      fromMe: false,
      ownerDmJid,
      ownerLidJid,
    }),
    { shouldReact: true, reason: 'mention' }
  );

  // Mode 'reply_or_mention' detects raw @phone text fallback
  assert.deepEqual(
    evaluateAutoReactTrigger({
      mode: 'reply_or_mention',
      message: { conversation: 'hey @2349063285877!' },
      fromMe: false,
      ownerDmJid,
      ownerLidJid,
    }),
    { shouldReact: true, reason: 'mention' }
  );
});

test('isOwnerAdminInParticipants detects admin and superadmin across PN and LID', () => {
  assert.deepEqual(
    isOwnerAdminInParticipants(
      [
        { id: '111@s.whatsapp.net', admin: null },
        { id: '141365191176356@lid', admin: 'superadmin' },
      ],
      '2349063285877@s.whatsapp.net',
      '141365191176356@lid'
    ),
    { isAdmin: true, isSuperAdmin: true }
  );

  assert.deepEqual(
    isOwnerAdminInParticipants(
      [
        {
          id: '999@lid',
          phoneNumber: '2349063285877@s.whatsapp.net',
          admin: 'admin',
        },
      ],
      '2349063285877@s.whatsapp.net',
      '141365191176356@lid'
    ),
    { isAdmin: true, isSuperAdmin: false }
  );

  assert.deepEqual(
    isOwnerAdminInParticipants(
      [{ id: '2349063285877@s.whatsapp.net', admin: null }],
      '2349063285877@s.whatsapp.net',
      '141365191176356@lid'
    ),
    { isAdmin: false, isSuperAdmin: false }
  );
});

test('pickRandomEmojis tops up existing emojis uniquely to 20 and refreshes when full', () => {
  const existing = ['🔥', '❤️', '😂'];
  const toppedUp = pickRandomEmojis(existing, MAX_AUTO_REACT_EMOJIS);
  assert.equal(toppedUp.length, MAX_AUTO_REACT_EMOJIS);
  assert.equal(new Set(toppedUp).size, MAX_AUTO_REACT_EMOJIS);
  assert.deepEqual(toppedUp.slice(0, 3), existing);

  const refreshed = pickRandomEmojis(toppedUp, MAX_AUTO_REACT_EMOJIS);
  assert.equal(refreshed.length, MAX_AUTO_REACT_EMOJIS);
  assert.equal(new Set(refreshed).size, MAX_AUTO_REACT_EMOJIS);
});

