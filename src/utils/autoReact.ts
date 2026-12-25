import { extractMessageText, extractQuotedContext, normalizeOwnerDmJid, unwrapContainer } from './vivParser.ts';

export const MAX_AUTO_REACT_EMOJIS = 20;

export const CURATED_RANDOM_EMOJIS: readonly string[] = [
  '❤️', '🔥', '😂', '😍', '👍', '🎉', '👏', '🤩', '💯', '🙌',
  '🥰', '😎', '✨', '🚀', '💎', '🥳', '🤣', '💥', '🌟', '⚡',
  '🫶', '💖', '💙', '💚', '💜', '🧡', '💛', '👑', '🏆', '🎯',
  '😄', '😁', '🤗', '😊', '😇', '😜', '🤪', '😮', '😱', '🤯',
  '🙏', '💪', '👌', '✌️', '🤞', '🤙', '🫡', '💃', '🕺', '🎶',
  '🎵', '🍀', '🌈', '☀️', '🌙', '💫', '🎊', '🎁', '💐', '🌹',
  '🦋', '🦁', '🐼', '🍓', '🍕', '☕', '🥂', '💸', '📈', '✅',
];

/**
 * Picks random unique emojis from the curated pool.
 * - If `existing.length < max`, keeps all existing emojis and tops up with random unique emojis to reach `max`.
 * - If `existing.length >= max`, returns a fresh shuffled set of `max` random unique emojis.
 */
export function pickRandomEmojis(
  existing: readonly string[],
  max: number = MAX_AUTO_REACT_EMOJIS
): string[] {
  const safeMax = Math.max(1, Math.floor(max));
  const cleanedExisting = parseEmojiPool([...existing], safeMax);
  const base = cleanedExisting.length >= safeMax ? [] : [...cleanedExisting];
  const used = new Set(base);
  const candidates = CURATED_RANDOM_EMOJIS.filter((e) => !used.has(e));
  for (let i = candidates.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
  }
  const result = [...base];
  for (const emoji of candidates) {
    if (result.length >= safeMax) break;
    result.push(emoji);
  }
  return result;
}

export type AutoReactMode = 'all' | 'reply_or_mention';

export interface AutoReactGroupConfig {
  enabled: boolean;
  mode: AutoReactMode;
}

export interface AutoReactConfig {
  /** Global master switch for Group Auto-React. Defaults to true when omitted. */
  enabled?: boolean;
  emojis: string[];
  groups: Record<string, AutoReactGroupConfig>;
}

export interface WhatsAppGroupAdminSummary {
  jid: string;
  name: string;
  role: 'owner' | 'admin';
}

export interface WhatsAppGroupSummary {
  jid: string;
  subject: string;
  participantCount: number;
  isAdmin: boolean;
  isSuperAdmin: boolean;
  pictureUrl?: string | null;
  description?: string | null;
  owner?: string | null;
  ownerName?: string | null;
  creation?: number | null;
  adminCount?: number;
  admins?: WhatsAppGroupAdminSummary[];
  /** True when only admins can send messages */
  announce?: boolean;
  /** True when only admins can edit group info */
  restrict?: boolean;
  joinApprovalMode?: boolean;
  ephemeralDuration?: number | null;
  activityScore?: number;
  lastActivityAt?: string | null;
  profileFetchedAt?: string | null;
}

export interface AutoReactLogEntry {
  id: string;
  timestamp: string;
  emoji: string;
  reason: 'all' | 'reply' | 'mention';
  chatJid: string;
  chatLabel: string;
  senderJid: string;
  status: 'reacted' | 'error';
  error?: string;
}

export type AutoReactReason = 'all' | 'reply' | 'mention';

function asRecord(value: unknown): Record<string, unknown> | null {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return null;
}

function splitGraphemes(text: string): string[] {
  if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
    const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
    return Array.from(segmenter.segment(text), (part) => part.segment);
  }
  return Array.from(text);
}

const EMOJI_TEST_RE = /\p{Extended_Pictographic}|\p{Regional_Indicator}/u;

export function isLikelyEmoji(segment: string): boolean {
  const trimmed = segment.trim();
  if (!trimmed) return false;
  // Reject plain ASCII letters, digits, punctuation, and separators
  if (/^[\x00-\x7F]+$/.test(trimmed)) return false;
  if (EMOJI_TEST_RE.test(trimmed)) return true;
  // Accept keycap sequences like 1️⃣ or variation-selector symbols like ❤️
  if (trimmed.includes('\uFE0F') || trimmed.includes('\u20E3')) return true;
  return false;
}

export function parseEmojiPool(
  input: string | string[],
  max: number = MAX_AUTO_REACT_EMOJIS
): string[] {
  const rawList = Array.isArray(input) ? input : [input];
  const result: string[] = [];
  const seen = new Set<string>();

  for (const item of rawList) {
    if (typeof item !== 'string') continue;
    for (const seg of splitGraphemes(item)) {
      const candidate = seg.trim();
      if (!isLikelyEmoji(candidate)) continue;
      if (seen.has(candidate)) continue;
      seen.add(candidate);
      result.push(candidate);
      if (result.length >= max) {
        return result;
      }
    }
  }

  return result;
}

export function pickRandomEmoji(pool: string[]): string | null {
  if (!pool.length) return null;
  const idx = Math.floor(Math.random() * pool.length);
  return pool[idx] ?? pool[0] ?? null;
}

export function extractMentionedJids(message: unknown): string[] {
  const rec = asRecord(message);
  if (!rec) return [];

  const unwrapped = unwrapContainer(rec);
  if (!unwrapped) return [];

  const mentions = new Set<string>();
  const candidates = [
    'extendedTextMessage',
    'imageMessage',
    'videoMessage',
    'audioMessage',
    'documentMessage',
    'stickerMessage',
  ];

  const collectFrom = (node: unknown) => {
    const obj = asRecord(node);
    const ctx = asRecord(obj?.contextInfo);
    if (!ctx) return;
    if (Array.isArray(ctx.mentionedJid)) {
      for (const jid of ctx.mentionedJid) {
        if (typeof jid === 'string' && jid.trim()) {
          mentions.add(jid.trim());
        }
      }
    }
  };

  for (const key of candidates) {
    collectFrom(unwrapped[key]);
  }
  for (const val of Object.values(unwrapped)) {
    collectFrom(val);
  }

  return Array.from(mentions);
}

/**
 * Detects WhatsApp's newer @all / @everyone metadata flags (`nonJidMentions` / `groupMentions`)
 * inside any message variant's `contextInfo`.
 */
export function hasGroupBroadcastMention(message: unknown): boolean {
  const rec = asRecord(message);
  if (!rec) return false;

  const unwrapped = unwrapContainer(rec);
  if (!unwrapped) return false;

  const hasFlagOn = (node: unknown): boolean => {
    const obj = asRecord(node);
    const ctx = asRecord(obj?.contextInfo);
    if (!ctx) return false;
    const nonJid = ctx.nonJidMentions;
    if (typeof nonJid === 'number' && nonJid > 0) return true;
    if (typeof nonJid === 'boolean' && nonJid) return true;
    if (typeof nonJid === 'string' && nonJid.trim() && nonJid.trim() !== '0') return true;
    if (Array.isArray(ctx.groupMentions) && ctx.groupMentions.length > 0) return true;
    return false;
  };

  if (hasFlagOn(unwrapped)) return true;
  for (const val of Object.values(unwrapped)) {
    if (hasFlagOn(val)) return true;
  }
  return false;
}

export function isReactableContentMessage(message: unknown): boolean {
  const rec = asRecord(message);
  if (!rec) return false;
  const unwrapped = unwrapContainer(rec);
  if (!unwrapped) return false;

  const ignoredOnlyKeys = new Set([
    'protocolMessage',
    'reactionMessage',
    'encReactionMessage',
    'senderKeyDistributionMessage',
    'messageContextInfo',
    'keepInChatMessage',
    'pinInChatMessage',
    'pollUpdateMessage',
  ]);

  const keys = Object.keys(unwrapped).filter((k) => unwrapped[k] != null);
  if (keys.length === 0) return false;
  return keys.some((k) => !ignoredOnlyKeys.has(k));
}

export function evaluateAutoReactTrigger(params: {
  mode: AutoReactMode;
  message: unknown;
  fromMe?: boolean | null;
  ownerDmJid: string | null;
  ownerLidJid: string | null;
  quotedIsFromMe?: boolean;
}): { shouldReact: boolean; reason: AutoReactReason | null } {
  if (params.fromMe) {
    return { shouldReact: false, reason: null };
  }
  if (!isReactableContentMessage(params.message)) {
    return { shouldReact: false, reason: null };
  }

  if (params.mode === 'all') {
    return { shouldReact: true, reason: 'all' };
  }

  const ownerJids = new Set<string>();
  const ownerUsers = new Set<string>();
  for (const raw of [params.ownerDmJid, params.ownerLidJid]) {
    const normalized = normalizeOwnerDmJid(raw ?? undefined);
    if (normalized) {
      ownerJids.add(normalized);
      const user = normalized.split('@')[0];
      if (user) ownerUsers.add(user);
    }
  }

  // 1. Check reply to my message
  if (params.quotedIsFromMe) {
    return { shouldReact: true, reason: 'reply' };
  }
  const quotedCtx = extractQuotedContext(params.message);
  const quotedParticipant = normalizeOwnerDmJid(quotedCtx.participant ?? undefined);
  if (quotedParticipant && ownerJids.has(quotedParticipant)) {
    return { shouldReact: true, reason: 'reply' };
  }

  // 2. Check @mention of me
  const mentionedJids = extractMentionedJids(params.message);
  for (const rawMention of mentionedJids) {
    const normalized = normalizeOwnerDmJid(rawMention);
    if (normalized && ownerJids.has(normalized)) {
      return { shouldReact: true, reason: 'mention' };
    }
  }

  // 3. Fallback: check raw text for @<phone> or @<lid>
  const text = extractMessageText(params.message);
  if (text && ownerUsers.size > 0) {
    for (const user of ownerUsers) {
      const escaped = user.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const re = new RegExp(`@${escaped}(?!\\d)`);
      if (re.test(text)) {
        return { shouldReact: true, reason: 'mention' };
      }
    }
  }

  return { shouldReact: false, reason: null };
}

export function isOwnerAdminInParticipants(
  participants: Array<{
    id?: string;
    phoneNumber?: string;
    lid?: string;
    admin?: 'admin' | 'superadmin' | null;
    isAdmin?: boolean;
    isSuperAdmin?: boolean;
  }>,
  ownerDmJid: string | null,
  ownerLidJid: string | null
): { isAdmin: boolean; isSuperAdmin: boolean } {
  const ownerJids = new Set<string>();
  for (const raw of [ownerDmJid, ownerLidJid]) {
    const normalized = normalizeOwnerDmJid(raw ?? undefined);
    if (normalized) ownerJids.add(normalized);
  }
  if (ownerJids.size === 0) {
    return { isAdmin: false, isSuperAdmin: false };
  }

  for (const p of participants) {
    const candidates = [p.id, p.phoneNumber, p.lid]
      .map((j) => normalizeOwnerDmJid(j))
      .filter((j): j is string => Boolean(j));
    const matchesOwner = candidates.some((j) => ownerJids.has(j));
    if (!matchesOwner) continue;
    const isSuperAdmin = p.admin === 'superadmin' || Boolean(p.isSuperAdmin);
    const isAdmin = isSuperAdmin || p.admin === 'admin' || Boolean(p.isAdmin);
    return { isAdmin, isSuperAdmin };
  }

  return { isAdmin: false, isSuperAdmin: false };
}
