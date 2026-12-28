import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_FAKE_TYPING_CONFIG,
  FAKE_ONLINE_KEEPALIVE_MS,
  FAKE_TYPING_AUTOREPLY_WAIT_MS,
  FAKE_TYPING_BREAK_MS,
  FAKE_TYPING_KEEPALIVE_MS,
  FAKE_TYPING_MAX_MS,
  FAKE_TYPING_MIN_MS,
  applyFakeTypingPatch,
  classifyFakeTypingTrigger,
  formatFakeOnlineStatusReply,
  formatFakeTypingStatusReply,
  formatFakeTypingSummary,
  isGroupTagAllMatch,
  pickFakeTypingDurationMs,
  sanitizeFakeTypingConfig,
  splitFakeTypingDuration,
} from './fakeTyping.ts';
import { hasGroupBroadcastMention } from './autoReact.ts';
import { parseExtendedCommand } from './groupSecurity.ts';
import { buildBotMenuText } from './antiDelete.ts';

const ACTIVE_FAKE_TYPING_CONFIG = {
  ...DEFAULT_FAKE_TYPING_CONFIG,
  onlineEnabled: true,
  enabled: true,
};

test('DEFAULT_FAKE_TYPING_CONFIG starts OFF for new users & users who never toggled Fake Online, preserving saved ON', () => {
  assert.equal(FAKE_ONLINE_KEEPALIVE_MS, 8_000);
  assert.equal(DEFAULT_FAKE_TYPING_CONFIG.onlineEnabled, false);
  assert.equal(DEFAULT_FAKE_TYPING_CONFIG.enabled, false);
  assert.equal(DEFAULT_FAKE_TYPING_CONFIG.directEnabled, true);
  assert.equal(DEFAULT_FAKE_TYPING_CONFIG.groupEveryone, false);
  assert.equal(DEFAULT_FAKE_TYPING_CONFIG.groupReplyTo, true);
  assert.equal(DEFAULT_FAKE_TYPING_CONFIG.groupTagAll, true);
  assert.equal(DEFAULT_FAKE_TYPING_CONFIG.groupMention, true);
  assert.deepEqual(sanitizeFakeTypingConfig(undefined), DEFAULT_FAKE_TYPING_CONFIG);
  assert.deepEqual(sanitizeFakeTypingConfig({}), DEFAULT_FAKE_TYPING_CONFIG);
  // 1-on-1 Fake Typing (calm 5s gap) is always locked ON in the background
  assert.equal(sanitizeFakeTypingConfig({ directEnabled: false }).directEnabled, true);
  assert.equal(
    applyFakeTypingPatch(ACTIVE_FAKE_TYPING_CONFIG, { directEnabled: false }).directEnabled,
    true
  );
  // Legacy config missing onlineEnabled defaults Fake Online OFF and locks Fake Typing OFF
  assert.equal(sanitizeFakeTypingConfig({ enabled: true }).onlineEnabled, false);
  assert.equal(sanitizeFakeTypingConfig({ enabled: true }).enabled, false);
  assert.equal(sanitizeFakeTypingConfig({ enabled: false }).onlineEnabled, false);
  // Users who previously turned Fake Online ON keep onlineEnabled: true untouched
  const preservedOn = sanitizeFakeTypingConfig({
    onlineEnabled: true,
    enabled: true,
    groupMention: false,
  });
  assert.equal(preservedOn.onlineEnabled, true);
  assert.equal(preservedOn.enabled, true);
  assert.equal(preservedOn.groupMention, false);
  // Saved onlineEnabled: false forces enabled: false
  assert.equal(
    sanitizeFakeTypingConfig({ onlineEnabled: false, enabled: true }).enabled,
    false
  );
});

test('Fake Online acts as parent switch over Fake Typing while allowing Fake Online ON + Fake Typing OFF', () => {
  // Keep Fake Online ON, turn Fake Typing OFF alone
  const onlineOnly = applyFakeTypingPatch(ACTIVE_FAKE_TYPING_CONFIG, { enabled: false });
  assert.equal(onlineOnly.onlineEnabled, true);
  assert.equal(onlineOnly.enabled, false);
  assert.equal(formatFakeTypingSummary(onlineOnly), 'Online only · Typing OFF');

  // Turn Fake Online OFF -> forces Fake Typing OFF
  const allOff = applyFakeTypingPatch(ACTIVE_FAKE_TYPING_CONFIG, { onlineEnabled: false });
  assert.equal(allOff.onlineEnabled, false);
  assert.equal(allOff.enabled, false);
  assert.equal(formatFakeTypingSummary(allOff), 'Offline · Typing locked');

  // Cannot turn Fake Typing ON while Fake Online is OFF
  const stillLocked = applyFakeTypingPatch(allOff, { enabled: true });
  assert.equal(stillLocked.onlineEnabled, false);
  assert.equal(stillLocked.enabled, false);

  // Turning Fake Online back ON does NOT force Fake Typing ON
  const backOnlineOnly = applyFakeTypingPatch(allOff, { onlineEnabled: true });
  assert.equal(backOnlineOnly.onlineEnabled, true);
  assert.equal(backOnlineOnly.enabled, false);

  // Once Fake Online is ON, Fake Typing can be turned ON
  const bothBackOn = applyFakeTypingPatch(backOnlineOnly, { enabled: true });
  assert.equal(bothBackOn.onlineEnabled, true);
  assert.equal(bothBackOn.enabled, true);

  // Status text mentions Fake Online caveat and commands
  const onlineReply = formatFakeOnlineStatusReply(allOff);
  assert.match(onlineReply, /Fake Online.*OFF/);
  assert.match(onlineReply, /Fake Typing.*OFF/);
  assert.match(onlineReply, /notifications may pause/i);
  assert.match(onlineReply, /\.fake online on/);
});

test('parseExtendedCommand parses .fake online and .fakeonline variants and menu lists Fake Online', () => {
  assert.deepEqual(parseExtendedCommand('.fake online on'), {
    kind: 'toggle_setting',
    setting: 'fakeonline',
    enabled: true,
  });
  assert.deepEqual(parseExtendedCommand('.fake online off'), {
    kind: 'toggle_setting',
    setting: 'fakeonline',
    enabled: false,
  });
  assert.deepEqual(parseExtendedCommand('.fake online'), { kind: 'fakeonline_status' });
  assert.deepEqual(parseExtendedCommand('.fake online status'), { kind: 'fakeonline_status' });
  assert.deepEqual(parseExtendedCommand('.fakeonline on'), {
    kind: 'toggle_setting',
    setting: 'fakeonline',
    enabled: true,
  });
  assert.deepEqual(parseExtendedCommand('.fakeonline off'), {
    kind: 'toggle_setting',
    setting: 'fakeonline',
    enabled: false,
  });
  assert.deepEqual(parseExtendedCommand('.fakeonline'), { kind: 'fakeonline_status' });
  assert.deepEqual(parseExtendedCommand('.fakeonline status'), { kind: 'fakeonline_status' });

  const menu = buildBotMenuText({
    autoReactEmojiCount: 2,
    autoReactEnabledGroups: 1,
    totalGroups: 2,
    antiDeleteDirectEnabled: true,
    antiDeleteEnabledGroups: 1,
    fakeOnlineEnabled: true,
    fakeTypingSummary: formatFakeTypingSummary(ACTIVE_FAKE_TYPING_CONFIG),
  });
  assert.match(menu, /`\.fake online`/);
  assert.match(menu, /\*Fake Online:\* _ON \(Always Online\)_/);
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

test('pickFakeTypingDurationMs stays strictly within 10000-15000ms inclusive with 30ms midpoint split and wait cap', () => {
  assert.equal(FAKE_TYPING_MIN_MS, 10_000);
  assert.equal(FAKE_TYPING_MAX_MS, 15_000);
  assert.equal(FAKE_TYPING_BREAK_MS, 30);
  assert.ok(FAKE_TYPING_KEEPALIVE_MS > 0 && FAKE_TYPING_KEEPALIVE_MS < FAKE_TYPING_MIN_MS / 2);
  assert.ok(FAKE_TYPING_AUTOREPLY_WAIT_MS > FAKE_TYPING_MAX_MS / 2);
  assert.equal(pickFakeTypingDurationMs(() => 0), FAKE_TYPING_MIN_MS);
  assert.equal(pickFakeTypingDurationMs(() => 0.999999), FAKE_TYPING_MAX_MS);
  const mid = pickFakeTypingDurationMs(() => 0.5);
  assert.ok(mid >= FAKE_TYPING_MIN_MS && mid <= FAKE_TYPING_MAX_MS);
  assert.deepEqual(splitFakeTypingDuration(14_000), {
    firstHalfMs: 7_000,
    breakMs: 30,
    secondHalfMs: 7_000,
  });
  assert.deepEqual(splitFakeTypingDuration(13_000), {
    firstHalfMs: 6_500,
    breakMs: 30,
    secondHalfMs: 6_500,
  });
  assert.match(formatFakeTypingStatusReply(DEFAULT_FAKE_TYPING_CONFIG), /10–15s/);
  assert.match(formatFakeTypingStatusReply(DEFAULT_FAKE_TYPING_CONFIG), /30ms/);
});

test('isGroupTagAllMatch handles native @all/@everyone, large lists without owner match, split lists, and small groups', () => {
  assert.equal(
    isGroupTagAllMatch({
      mentionedCount: 0,
      participantCount: 50,
      isMentionedOwner: false,
      hasGroupBroadcastMention: true,
    }),
    true
  );
  // Large mention list (>=55% of group) triggers even if owner LID was missed
  assert.equal(
    isGroupTagAllMatch({
      mentionedCount: 28,
      participantCount: 50,
      isMentionedOwner: false,
      hasGroupBroadcastMention: false,
    }),
    true
  );
  // Split TagAll list (>=40%) triggers when owner is matched
  assert.equal(
    isGroupTagAllMatch({
      mentionedCount: 20,
      participantCount: 50,
      isMentionedOwner: true,
      hasGroupBroadcastMention: false,
    }),
    true
  );
  // Casual 2-person mention in large group does NOT trigger TagAll
  assert.equal(
    isGroupTagAllMatch({
      mentionedCount: 2,
      participantCount: 50,
      isMentionedOwner: true,
      hasGroupBroadcastMention: false,
    }),
    false
  );
  // Tiny 3-person group tagging 2 people incl. owner counts as TagAll
  assert.equal(
    isGroupTagAllMatch({
      mentionedCount: 2,
      participantCount: 3,
      isMentionedOwner: true,
      hasGroupBroadcastMention: false,
    }),
    true
  );
  // Missing participantCount falls back cleanly when >=3 people tagged
  assert.equal(
    isGroupTagAllMatch({
      mentionedCount: 3,
      participantCount: 0,
      isMentionedOwner: false,
      hasGroupBroadcastMention: false,
    }),
    true
  );
});

test('hasGroupBroadcastMention detects nonJidMentions and groupMentions across message wrappers', () => {
  assert.equal(hasGroupBroadcastMention({ conversation: 'hello @all' }), false);
  assert.equal(
    hasGroupBroadcastMention({
      extendedTextMessage: { text: '@everyone', contextInfo: { nonJidMentions: 1 } },
    }),
    true
  );
  assert.equal(
    hasGroupBroadcastMention({
      ephemeralMessage: {
        message: {
          imageMessage: { contextInfo: { groupMentions: [{ groupJid: '123@g.us' }] } },
        },
      },
    }),
    true
  );
  assert.equal(
    hasGroupBroadcastMention({
      extendedTextMessage: { text: 'hi', contextInfo: { nonJidMentions: 0, groupMentions: [] } },
    }),
    false
  );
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

  // Default (OFF) never triggers
  assert.equal(
    classifyFakeTypingTrigger({ ...base, config: DEFAULT_FAKE_TYPING_CONFIG }).shouldTrigger,
    false
  );

  // 1v1 uses 5s timer and allows stickers when active
  assert.deepEqual(
    classifyFakeTypingTrigger({ ...base, config: ACTIVE_FAKE_TYPING_CONFIG, isSticker: true }),
    { shouldTrigger: true, useResetTimer: true, reason: 'direct' }
  );

  // Disabled master switch, fromMe, append, self-chat, channel/status never trigger
  assert.equal(
    classifyFakeTypingTrigger({
      ...base,
      config: { ...ACTIVE_FAKE_TYPING_CONFIG, enabled: false },
    }).shouldTrigger,
    false
  );
  assert.equal(
    classifyFakeTypingTrigger({ ...base, config: ACTIVE_FAKE_TYPING_CONFIG, fromMe: true }).shouldTrigger,
    false
  );
  assert.equal(
    classifyFakeTypingTrigger({ ...base, config: ACTIVE_FAKE_TYPING_CONFIG, isLiveNotify: false }).shouldTrigger,
    false
  );
  assert.equal(
    classifyFakeTypingTrigger({ ...base, config: ACTIVE_FAKE_TYPING_CONFIG, isSelfChat: true }).shouldTrigger,
    false
  );
  assert.equal(
    classifyFakeTypingTrigger({ ...base, config: ACTIVE_FAKE_TYPING_CONFIG, isChannelOrStatus: true }).shouldTrigger,
    false
  );

  // Group Reply / TagAll / Mention are instant (useResetTimer = false)
  assert.deepEqual(
    classifyFakeTypingTrigger({
      ...base,
      config: ACTIVE_FAKE_TYPING_CONFIG,
      isGroup: true,
      isReplyToOwner: true,
    }),
    { shouldTrigger: true, useResetTimer: false, reason: 'group_reply' }
  );
  assert.deepEqual(
    classifyFakeTypingTrigger({
      ...base,
      config: ACTIVE_FAKE_TYPING_CONFIG,
      isGroup: true,
      isTagAll: true,
    }),
    { shouldTrigger: true, useResetTimer: false, reason: 'group_tagall' }
  );
  assert.deepEqual(
    classifyFakeTypingTrigger({
      ...base,
      config: ACTIVE_FAKE_TYPING_CONFIG,
      isGroup: true,
      isMentionedOwner: true,
    }),
    { shouldTrigger: true, useResetTimer: false, reason: 'group_mention' }
  );

  // Ordinary group message ignored when groupEveryone is OFF
  assert.equal(
    classifyFakeTypingTrigger({
      ...base,
      config: ACTIVE_FAKE_TYPING_CONFIG,
      isGroup: true,
    }).shouldTrigger,
    false
  );

  // Group Everyone uses 5s reset timer and skips stickers
  const everyoneCfg = applyFakeTypingPatch(ACTIVE_FAKE_TYPING_CONFIG, { groupEveryone: true });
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

  assert.equal(
    classifyFakeTypingTrigger({
      ...base,
      config: { ...ACTIVE_FAKE_TYPING_CONFIG, onlineEnabled: false },
    }).shouldTrigger,
    false
  );
  assert.equal(formatFakeTypingSummary(DEFAULT_FAKE_TYPING_CONFIG), 'Offline · Typing locked');
  assert.equal(
    formatFakeTypingSummary(ACTIVE_FAKE_TYPING_CONFIG),
    'Online · Typing: 1v1 · Groups: Reply, TagAll, Mention'
  );
  assert.equal(formatFakeTypingSummary(everyoneCfg), 'Online · Typing: 1v1 · All Groups');
  assert.equal(
    formatFakeTypingSummary({ ...everyoneCfg, enabled: false }),
    'Online only · Typing OFF'
  );
  assert.equal(
    formatFakeTypingSummary({ ...everyoneCfg, onlineEnabled: false }),
    'Offline · Typing locked'
  );
});
