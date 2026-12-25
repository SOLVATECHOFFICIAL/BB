export const FAKE_TYPING_MIN_MS = 10_000;
export const FAKE_TYPING_MAX_MS = 15_000;
export const FAKE_TYPING_BREAK_MS = 30;
export const FAKE_TYPING_KEEPALIVE_MS = 4_000;
export const FAKE_TYPING_AUTOREPLY_WAIT_MS = 10_000;
export const FAKE_TYPING_RESET_GAP_MS = 5_000;
export const FAKE_TYPING_MAX_BURST_QUEUE = 3;

export interface FakeTypingConfig {
  /** Master ON/OFF switch (ON by default for old and new users). */
  enabled: boolean;
  /** 1-on-1 chats (uses 5s per-person reset gap between queued pulses). */
  directEnabled: boolean;
  /** Groups: Everyone mode (uses 5s per-group reset gap, skips stickers). Mutually exclusive with the 3 specific group switches. */
  groupEveryone: boolean;
  /** Groups: When someone replies to your message (instant, no 5s timer). */
  groupReplyTo: boolean;
  /** Groups: When someone runs TagAll including you (instant, no 5s timer). */
  groupTagAll: boolean;
  /** Groups: When someone @mentions you directly (instant, no 5s timer). */
  groupMention: boolean;
}

export const DEFAULT_FAKE_TYPING_CONFIG: FakeTypingConfig = {
  enabled: true,
  directEnabled: true,
  groupEveryone: false,
  groupReplyTo: true,
  groupTagAll: true,
  groupMention: true,
};

/**
 * Safely merges saved or incoming config while preserving default-ON behavior
 * for old users who don't have fakeTypingConfig saved yet, and enforcing mutual exclusion.
 */
export function sanitizeFakeTypingConfig(
  raw?: Partial<FakeTypingConfig> | null
): FakeTypingConfig {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_FAKE_TYPING_CONFIG };
  }
  const enabled = typeof raw.enabled === 'boolean' ? raw.enabled : DEFAULT_FAKE_TYPING_CONFIG.enabled;
  const directEnabled =
    typeof raw.directEnabled === 'boolean'
      ? raw.directEnabled
      : DEFAULT_FAKE_TYPING_CONFIG.directEnabled;
  const rawEveryone =
    typeof raw.groupEveryone === 'boolean'
      ? raw.groupEveryone
      : DEFAULT_FAKE_TYPING_CONFIG.groupEveryone;
  const rawReplyTo =
    typeof raw.groupReplyTo === 'boolean'
      ? raw.groupReplyTo
      : DEFAULT_FAKE_TYPING_CONFIG.groupReplyTo;
  const rawTagAll =
    typeof raw.groupTagAll === 'boolean'
      ? raw.groupTagAll
      : DEFAULT_FAKE_TYPING_CONFIG.groupTagAll;
  const rawMention =
    typeof raw.groupMention === 'boolean'
      ? raw.groupMention
      : DEFAULT_FAKE_TYPING_CONFIG.groupMention;

  if (rawEveryone) {
    return {
      enabled,
      directEnabled,
      groupEveryone: true,
      groupReplyTo: false,
      groupTagAll: false,
      groupMention: false,
    };
  }
  return {
    enabled,
    directEnabled,
    groupEveryone: false,
    groupReplyTo: rawReplyTo,
    groupTagAll: rawTagAll,
    groupMention: rawMention,
  };
}

/**
 * Applies a partial toggle patch with strict mutual exclusion:
 * - Turning groupEveryone ON automatically turns OFF groupReplyTo, groupTagAll, and groupMention.
 * - Turning ANY of groupReplyTo, groupTagAll, or groupMention ON automatically turns OFF groupEveryone.
 */
export function applyFakeTypingPatch(
  current: FakeTypingConfig,
  patch: Partial<FakeTypingConfig>
): FakeTypingConfig {
  const base = sanitizeFakeTypingConfig(current);
  const next: FakeTypingConfig = {
    enabled: typeof patch.enabled === 'boolean' ? patch.enabled : base.enabled,
    directEnabled:
      typeof patch.directEnabled === 'boolean' ? patch.directEnabled : base.directEnabled,
    groupEveryone:
      typeof patch.groupEveryone === 'boolean' ? patch.groupEveryone : base.groupEveryone,
    groupReplyTo:
      typeof patch.groupReplyTo === 'boolean' ? patch.groupReplyTo : base.groupReplyTo,
    groupTagAll:
      typeof patch.groupTagAll === 'boolean' ? patch.groupTagAll : base.groupTagAll,
    groupMention:
      typeof patch.groupMention === 'boolean' ? patch.groupMention : base.groupMention,
  };

  if (patch.groupEveryone === true) {
    next.groupEveryone = true;
    next.groupReplyTo = false;
    next.groupTagAll = false;
    next.groupMention = false;
    return next;
  }

  if (
    patch.groupReplyTo === true ||
    patch.groupTagAll === true ||
    patch.groupMention === true
  ) {
    next.groupEveryone = false;
  }

  return sanitizeFakeTypingConfig(next);
}

/**
 * Random natural typing pulse duration between 10,000 ms and 15,000 ms (inclusive).
 */
export function pickFakeTypingDurationMs(randomFn: () => number = Math.random): number {
  const r = Math.max(0, Math.min(0.999999, randomFn()));
  return (
    FAKE_TYPING_MIN_MS +
    Math.floor(r * (FAKE_TYPING_MAX_MS - FAKE_TYPING_MIN_MS + 1))
  );
}

/**
 * Splits a typing duration cleanly in half with a single 30ms midpoint break.
 * Example: 14,000 ms -> { firstHalfMs: 7000, breakMs: 30, secondHalfMs: 7000 }.
 */
export function splitFakeTypingDuration(totalMs: number): {
  firstHalfMs: number;
  breakMs: number;
  secondHalfMs: number;
} {
  const safeTotal = Math.max(FAKE_TYPING_MIN_MS, Math.floor(totalMs));
  const firstHalfMs = Math.round(safeTotal / 2);
  const secondHalfMs = Math.max(0, safeTotal - firstHalfMs);
  return {
    firstHalfMs,
    breakMs: FAKE_TYPING_BREAK_MS,
    secondHalfMs,
  };
}

/**
 * Broad TagAll detector for Fake Typing:
 * - Native WhatsApp @all / @everyone (`nonJidMentions` / `groupMentions`) always counts.
 * - Large mention lists (>=3 and >=55% of group, or when group size isn't loaded yet) count
 *   even if the bot's own JID was missed due to an unmapped LID or split exclusion.
 * - When the bot IS matched in `mentionedJid`, a softer 40% threshold handles split tag lists
 *   and stale member counts, and small 2–4 member groups match when tagging most members.
 */
export function isGroupTagAllMatch(params: {
  mentionedCount: number;
  participantCount: number;
  isMentionedOwner: boolean;
  hasGroupBroadcastMention: boolean;
}): boolean {
  if (params.hasGroupBroadcastMention) return true;
  const mentioned = Math.max(0, Math.floor(params.mentionedCount));
  const members = Math.max(0, Math.floor(params.participantCount));
  if (mentioned >= 3 && (members <= 0 || mentioned >= Math.max(3, Math.floor(members * 0.55)))) {
    return true;
  }
  if (params.isMentionedOwner) {
    if (mentioned >= 3 && (members <= 0 || mentioned >= Math.max(2, Math.floor(members * 0.4)))) {
      return true;
    }
    if (members > 0 && members <= 4 && mentioned >= Math.max(2, members - 1)) {
      return true;
    }
  }
  return false;
}

export type FakeTypingTriggerReason =
  | 'direct'
  | 'group_everyone'
  | 'group_reply'
  | 'group_tagall'
  | 'group_mention'
  | 'none';

export interface FakeTypingDecision {
  shouldTrigger: boolean;
  /** true = uses 5s reset gap + max 3 burst queue; false = fires immediately with no timer. */
  useResetTimer: boolean;
  reason: FakeTypingTriggerReason;
}

export function classifyFakeTypingTrigger(params: {
  config: FakeTypingConfig;
  isLiveNotify: boolean;
  fromMe: boolean;
  isSelfChat: boolean;
  isGroup: boolean;
  isChannelOrStatus: boolean;
  isIgnoredEvent: boolean;
  isSticker: boolean;
  isReplyToOwner: boolean;
  isTagAll: boolean;
  isMentionedOwner: boolean;
}): FakeTypingDecision {
  const no: FakeTypingDecision = {
    shouldTrigger: false,
    useResetTimer: false,
    reason: 'none',
  };

  if (
    !params.config.enabled ||
    !params.isLiveNotify ||
    params.fromMe ||
    params.isSelfChat ||
    params.isChannelOrStatus ||
    params.isIgnoredEvent
  ) {
    return no;
  }

  if (!params.isGroup) {
    if (!params.config.directEnabled) return no;
    return {
      shouldTrigger: true,
      useResetTimer: true,
      reason: 'direct',
    };
  }

  // Group mode: Everyone (uses 5s per-group reset gap and skips stickers)
  if (params.config.groupEveryone) {
    if (params.isSticker) return no;
    return {
      shouldTrigger: true,
      useResetTimer: true,
      reason: 'group_everyone',
    };
  }

  // Group mode: Specific triggers (instant, NO 5s reset timer)
  if (params.isReplyToOwner && params.config.groupReplyTo) {
    return {
      shouldTrigger: true,
      useResetTimer: false,
      reason: 'group_reply',
    };
  }
  if (params.isTagAll && params.config.groupTagAll) {
    return {
      shouldTrigger: true,
      useResetTimer: false,
      reason: 'group_tagall',
    };
  }
  if (params.isMentionedOwner && params.config.groupMention) {
    return {
      shouldTrigger: true,
      useResetTimer: false,
      reason: 'group_mention',
    };
  }

  return no;
}

export function formatFakeTypingSummary(config: FakeTypingConfig): string {
  if (!config.enabled) return 'OFF';
  const parts: string[] = [];
  if (config.directEnabled) parts.push('1v1');
  if (config.groupEveryone) {
    parts.push('All Groups');
  } else {
    const groupParts: string[] = [];
    if (config.groupReplyTo) groupParts.push('Reply');
    if (config.groupTagAll) groupParts.push('TagAll');
    if (config.groupMention) groupParts.push('Mention');
    if (groupParts.length > 0) parts.push(`Groups: ${groupParts.join(', ')}`);
  }
  return parts.length > 0 ? parts.join(' · ') : 'No targets selected';
}

export function formatFakeTypingStatusReply(config: FakeTypingConfig): string {
  const lines = [
    `⌨️ *Fake Typing:* *${config.enabled ? 'ON' : 'OFF'}* (10–15s random pulse, 30ms midpoint break)`,
    `• 1-on-1 Chats: *${config.directEnabled ? 'ON' : 'OFF'}* (5s gap)`,
  ];
  if (config.groupEveryone) {
    lines.push('• Groups: *Everyone ON* (5s gap, skips stickers)');
  } else {
    lines.push(
      `• Groups Reply To: *${config.groupReplyTo ? 'ON' : 'OFF'}* (instant)`,
      `• Groups TagAll: *${config.groupTagAll ? 'ON' : 'OFF'}* (instant)`,
      `• Groups Mention: *${config.groupMention ? 'ON' : 'OFF'}* (instant)`
    );
  }
  lines.push('', '_Use *.typing on* or *.typing off* to toggle._');
  return lines.join('\n');
}
