import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_FAKE_TYPING_CONFIG,
  FAKE_TYPING_MAX_MS,
  FAKE_TYPING_MIN_MS,
  applyFakeTypingPatch,
  classifyFakeTypingTrigger,
  formatFakeTypingSummary,
  pickFakeTypingDurationMs,
  sanitizeFakeTypingConfig,
} from './fakeTyping.ts';

test('DEFAULT_FAKE_TYPING_CONFIG starts ON for old & new users with 1v1 + Reply/TagAll/Mention', () => {
  assert.equal(DEFAULT_FAKE_TYPING_CONFIG.enabled, true);
  assert.equal(DEFAULT_FAKE_TYPING_CONFIG.directEnabled, true);
  assert.equal(DEFAULT_FAKE_TYPING_CONFIG.groupEveryone, false);
  assert.equal(DEFAULT_FAKE_TYPING_CONFIG.groupReplyTo, true);
  assert.equal(DEFAULT_FAKE_TYPING_CONFIG.groupTagAll, true);
  assert.equal(DEFAULT_FAKE_TYPING_CONFIG.groupMention, true);
  assert.deepEqual(sanitizeFakeTypingConfig(undefined), DEFAULT_FAKE_TYPING_CONFIG);
  assert.deepEqual(sanitizeFakeTypingConfig({}), DEFAULT_FAKE_TYPING_CONFIG);
});

test('applyFakeTypingPatch enforces mutual exclusion between groupEveryone and the 3 specific group switches', () => {
  const everyoneOn = applyFakeTypingPatch(DEFAULT_FAKE_TYPING_CONFIG, { groupEveryone: true });
  assert.equal(everyoneOn.groupEveryone, true);
  assert.equal(everyoneOn.groupReplyTo, false);
  assert.equal(everyoneOn.groupTagAll, false);
  assert.equal(everyoneOn.groupMention, false);

  const replyOn = applyFakeTypingPatch(everyoneOn, { groupReplyTo: true });
  assert.equal(replyOn.groupEveryone, false);
  assert.equal(replyOn.groupReplyTo, true);
  assert.equal(replyOn.groupTagAll, false);
  assert.equal(replyOn.groupMention, false);

  const bothReplyAndMention = applyFakeTypingPatch(replyOn, { groupMention: true });
  assert.equal(bothReplyAndMention.groupEveryone, false);
  assert.equal(bothReplyAndMention.groupReplyTo, true);
  assert.equal(bothReplyAndMention.groupMention, true);
  assert.equal(bothReplyAndMention.groupTagAll, false);
});

test('pickFakeTypingDurationMs stays strictly within 3000-5000ms inclusive', () => {
  assert.equal(pickFakeTypingDurationMs(() => 0), FAKE_TYPING_MIN_MS);
  assert.equal(pickFakeTypingDurationMs(() => 0.999999), FAKE_TYPING_MAX_MS);
  const mid = pickFakeTypingDurationMs(() => 0.5);
  assert.ok(mid >= FAKE_TYPING_MIN_MS && mid <= FAKE_TYPING_MAX_MS);
});

test('classifyFakeTypingTrigger applies 5s timer only to 1v1 and group Everyone, instant to Reply/TagAll/Mention, and skips stickers in Everyone', () => {
  const base = {
    isLiveNotify: true,
    fromMe: false,
    isSelfChat: false,
    isGroup: false,
    isChannelOrStatus: false,
    isIgnoredEvent: false,
    isSticker: false,
    isReplyToOwner: false,
    isTagAll: false,
    isMentionedOwner: false,
  };

  // 1v1 uses 5s timer and allows stickers
  assert.deepEqual(
    classifyFakeTypingTrigger({ ...base, config: DEFAULT_FAKE_TYPING_CONFIG, isSticker: true }),
    { shouldTrigger: true, useResetTimer: true, reason: 'direct' }
  );

  // Disabled master switch, fromMe, append, self-chat, channel/status never trigger
  assert.equal(
    classifyFakeTypingTrigger({
      ...base,
      config: { ...DEFAULT_FAKE_TYPING_CONFIG, enabled: false },
    }).shouldTrigger,
    false
  );
  assert.equal(
    classifyFakeTypingTrigger({ ...base, config: DEFAULT_FAKE_TYPING_CONFIG, fromMe: true }).shouldTrigger,
    false
  );
  assert.equal(
    classifyFakeTypingTrigger({ ...base, config: DEFAULT_FAKE_TYPING_CONFIG, isLiveNotify: false }).shouldTrigger,
    false
  );
  assert.equal(
    classifyFakeTypingTrigger({ ...base, config: DEFAULT_FAKE_TYPING_CONFIG, isSelfChat: true }).shouldTrigger,
    false
  );
  assert.equal(
    classifyFakeTypingTrigger({ ...base, config: DEFAULT_FAKE_TYPING_CONFIG, isChannelOrStatus: true }).shouldTrigger,
    false
  );

  // Group Reply / TagAll / Mention are instant (useResetTimer = false)
  assert.deepEqual(
    classifyFakeTypingTrigger({
      ...base,
      config: DEFAULT_FAKE_TYPING_CONFIG,
      isGroup: true,
      isReplyToOwner: true,
    }),
    { shouldTrigger: true, useResetTimer: false, reason: 'group_reply' }
  );
  assert.deepEqual(
    classifyFakeTypingTrigger({
      ...base,
      config: DEFAULT_FAKE_TYPING_CONFIG,
      isGroup: true,
      isTagAll: true,
    }),
    { shouldTrigger: true, useResetTimer: false, reason: 'group_tagall' }
  );
  assert.deepEqual(
    classifyFakeTypingTrigger({
      ...base,
      config: DEFAULT_FAKE_TYPING_CONFIG,
      isGroup: true,
      isMentionedOwner: true,
    }),
    { shouldTrigger: true, useResetTimer: false, reason: 'group_mention' }
  );

  // Ordinary group message ignored when groupEveryone is OFF
  assert.equal(
    classifyFakeTypingTrigger({
      ...base,
      config: DEFAULT_FAKE_TYPING_CONFIG,
      isGroup: true,
    }).shouldTrigger,
    false
  );

  // Group Everyone uses 5s reset timer and skips stickers
  const everyoneCfg = applyFakeTypingPatch(DEFAULT_FAKE_TYPING_CONFIG, { groupEveryone: true });
  assert.deepEqual(
    classifyFakeTypingTrigger({
      ...base,
      config: everyoneCfg,
      isGroup: true,
    }),
    { shouldTrigger: true, useResetTimer: true, reason: 'group_everyone' }
  );
  assert.equal(
    classifyFakeTypingTrigger({
      ...base,
      config: everyoneCfg,
      isGroup: true,
      isSticker: true,
    }).shouldTrigger,
    false
  );

  assert.equal(formatFakeTypingSummary(DEFAULT_FAKE_TYPING_CONFIG), '1v1 · Groups: Reply, TagAll, Mention');
  assert.equal(formatFakeTypingSummary(everyoneCfg), '1v1 · All Groups');
  assert.equal(formatFakeTypingSummary({ ...everyoneCfg, enabled: false }), 'OFF');
});
