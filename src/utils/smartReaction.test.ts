import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectReactionIntent,
  extractMessageTextForReaction,
  pickSmartReactionEmoji,
} from './smartReaction.ts';

test('detectReactionIntent recognizes negative, celebratory, prayer, and funny messages', () => {
  assert.equal(detectReactionIntent('are you mad? stop this nonsense'), 'anger');
  assert.equal(detectReactionIntent('RIP my uncle passed away yesterday 😢'), 'sad');
  assert.equal(detectReactionIntent('Congratulations on the promotion!! 🎉'), 'celebrate');
  assert.equal(detectReactionIntent('God bless you, amen!'), 'prayer');
  assert.equal(detectReactionIntent('lmao that joke cracked me up'), 'funny');
  assert.equal(detectReactionIntent('received the payment alert today'), 'money');
  assert.equal(detectReactionIntent('see you around later'), 'neutral');
});

test('pickSmartReactionEmoji never laughs at anger or sad news even when pool only has laughing emojis', () => {
  const angerEmoji = pickSmartReactionEmoji({
    text: 'you are mad, shut up fool',
    configuredEmojis: ['😂', '🤣', '🥳'],
    seed: 'm1',
  });
  assert.ok(angerEmoji);
  assert.ok(!['😂', '🤣', '🥳'].includes(angerEmoji), `Unexpected emoji ${angerEmoji}`);

  const sadEmoji = pickSmartReactionEmoji({
    text: 'bad news, I failed and I am crying',
    configuredEmojis: ['😂', '🔥', '🎉'],
    seed: 'm2',
  });
  assert.ok(sadEmoji);
  assert.ok(!['😂', '🔥', '🎉'].includes(sadEmoji), `Unexpected emoji ${sadEmoji}`);
});

test('pickSmartReactionEmoji prefers matching emojis from user configured pool', () => {
  const emoji = pickSmartReactionEmoji({
    text: 'thank you so much, really appreciate it',
    configuredEmojis: ['😂', '🙏', '🔥'],
    seed: 'm3',
  });
  assert.equal(emoji, '🙏');
});

test('extractMessageTextForReaction unwraps ephemeral and view-once captions', () => {
  const msg = {
    ephemeralMessage: {
      message: {
        imageMessage: { caption: 'Happy birthday legend 🎉' },
      },
    },
  };
  assert.equal(extractMessageTextForReaction(msg), 'Happy birthday legend 🎉');

  const viewOnce = {
    viewOnceMessageV2: {
      message: {
        extendedTextMessage: { text: 'Need help urgently!' },
      },
    },
  };
  assert.equal(extractMessageTextForReaction(viewOnce), 'Need help urgently!');
});
