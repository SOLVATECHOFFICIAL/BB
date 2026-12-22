import {
  MAX_AUTO_REACT_EMOJIS,
  isReactableContentMessage,
  parseEmojiPool,
  pickRandomEmoji,
} from './autoReact.ts';

export const DEFAULT_CHANNEL_REACT_EMOJIS = ['❤️', '🔥', '👍', '😂', '👏', '🎉'];
export const MAX_CHANNEL_REACT_LOGS = 50;

export interface FollowedChannelSummary {
  jid: string;
  name: string;
  subscribers?: number | null;
  pictureUrl?: string | null;
  description?: string | null;
  inviteCode?: string | null;
  muted?: boolean;
  lastPostAt?: string | null;
}

export interface ChannelAutoReactConfig {
  enabled: boolean;
  /** When true, every followed channel reacts automatically unless explicitly set to false (exempted). */
  reactToAllByDefault: boolean;
  emojis: string[];
  /** Per-channel override map keyed by `@newsletter` JID. `false` = exempted, `true` = enabled. */
  channels: Record<string, boolean>;
}

export interface ChannelAutoReactLogEntry {
  id: string;
  timestamp: string;
  emoji: string;
  channelJid: string;
  channelName: string;
  serverId: string;
  status: 'reacted' | 'error';
  error?: string;
}

export const DEFAULT_CHANNEL_AUTO_REACT_CONFIG: ChannelAutoReactConfig = {
  enabled: false,
  reactToAllByDefault: true,
  emojis: [...DEFAULT_CHANNEL_REACT_EMOJIS],
  channels: {},
};

export function createDefaultChannelAutoReactConfig(): ChannelAutoReactConfig {
  return {
    enabled: false,
    reactToAllByDefault: true,
    emojis: [...DEFAULT_CHANNEL_REACT_EMOJIS],
    channels: {},
  };
}

export function isChannelJid(jid: unknown): jid is string {
  return typeof jid === 'string' && jid.trim().endsWith('@newsletter');
}

export function normalizeChannelJid(jid: unknown): string | null {
  if (typeof jid !== 'string') return null;
  const trimmed = jid.trim();
  if (!trimmed.endsWith('@newsletter')) return null;
  return trimmed;
}

/**
 * Coerces WhatsApp MEX/API newsletter identifiers (either `120363...@newsletter`
 * or bare numeric IDs like `"120363..."`) into a canonical `@newsletter` JID.
 */
export function coerceChannelJid(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.endsWith('@newsletter')) return trimmed;
  if (/^\d{10,24}$/.test(trimmed)) return `${trimmed}@newsletter`;
  return null;
}

/**
 * Safely decodes Baileys binary node content (Buffer, Uint8Array, ArrayBufferView, or string)
 * to UTF-8 text without calling `String(uint8Array)` (which yields comma-separated numbers).
 */
export function decodeBinaryNodeContentToText(content: unknown): string | null {
  if (content == null) return null;
  if (typeof content === 'string') return content;
  if (Buffer.isBuffer(content)) return content.toString('utf8');
  if (ArrayBuffer.isView(content)) {
    return Buffer.from(content.buffer, content.byteOffset, content.byteLength).toString('utf8');
  }
  return null;
}

export interface MexNewsletterListItem {
  id?: string | number;
  jid?: string;
  newsletter_jid?: string;
  key?: string;
  newsletter?: MexNewsletterListItem;
  thread_metadata?: {
    name?: string | { text?: string };
    description?: string | { text?: string };
    subscribers_count?: string | number;
    invite?: string;
    picture?: { direct_path?: string; url?: string };
  };
  viewer_metadata?: { mute?: string; role?: string };
}

/**
 * Extracts the array of subscribed channels from any known WhatsApp w:mex JSON shape.
 * Returns `null` if the payload does not contain a subscribed-newsletters list.
 */
export function parseMexSubscribedNewslettersPayload(
  raw: unknown
): MexNewsletterListItem[] | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const root = raw as Record<string, unknown>;
  const data =
    root.data && typeof root.data === 'object' && !Array.isArray(root.data)
      ? (root.data as Record<string, unknown>)
      : root;
  const nestedData =
    data.data && typeof data.data === 'object' && !Array.isArray(data.data)
      ? (data.data as Record<string, unknown>)
      : null;
  const sources = nestedData ? [data, nestedData] : [data];

  const candidateKeys = [
    'xwa2_newsletter_subscribed',
    'xwa2_newsletters_subscribed',
    'newsletter_subscribed',
    'xwa2_newsletter_list',
    'xwa2_newsletter_get_subscribed',
    'xwa2_newsletter_my_newsletters',
    'subscribed_newsletters',
    'newsletters',
  ];

  for (const source of sources) {
    for (const key of candidateKeys) {
      const candidate = source[key];
      if (!candidate) continue;
      if (Array.isArray(candidate)) {
        return candidate as MexNewsletterListItem[];
      }
      if (typeof candidate === 'object') {
        const obj = candidate as Record<string, unknown>;
        for (const listKey of ['nodes', 'newsletters', 'items', 'list', 'results']) {
          if (Array.isArray(obj[listKey])) {
            return obj[listKey] as MexNewsletterListItem[];
          }
        }
        if (Array.isArray(obj.edges)) {
          return obj.edges
            .map((edge) =>
              edge && typeof edge === 'object' ? (edge as { node?: unknown }).node : null
            )
            .filter((node): node is MexNewsletterListItem => Boolean(node && typeof node === 'object'));
        }
      }
    }
  }
  return null;
}

/**
 * Recursively walks an unknown WhatsApp JSON response to recover any newsletter
 * objects or `@newsletter` JIDs when the top-level field name changes.
 */
export function extractChannelsDeepFromPayload(
  raw: unknown,
  maxDepth = 8
): MexNewsletterListItem[] {
  const results: MexNewsletterListItem[] = [];
  const seenJids = new Set<string>();
  const visited = new WeakSet<object>();

  const walk = (node: unknown, depth: number) => {
    if (depth > maxDepth || node == null) return;
    if (typeof node === 'string') {
      const jid = normalizeChannelJid(node);
      if (jid && !seenJids.has(jid)) {
        seenJids.add(jid);
        results.push({ id: jid, jid });
      }
      return;
    }
    if (typeof node !== 'object') return;
    if (visited.has(node as object)) return;
    visited.add(node as object);

    if (Array.isArray(node)) {
      for (const item of node) walk(item, depth + 1);
      return;
    }

    const obj = node as Record<string, unknown>;
    const maybeId = obj.id ?? obj.jid ?? obj.newsletter_jid;
    const coerced =
      typeof maybeId === 'string'
        ? coerceChannelJid(maybeId)
        : typeof maybeId === 'number' && Number.isFinite(maybeId)
        ? coerceChannelJid(String(Math.floor(maybeId)))
        : null;
    if (
      coerced &&
      (obj.thread_metadata || obj.viewer_metadata || coerced.endsWith('@newsletter'))
    ) {
      if (!seenJids.has(coerced)) {
        seenJids.add(coerced);
        results.push({
          ...(obj as MexNewsletterListItem),
          id: coerced,
          jid: coerced,
        });
      }
    }

    for (const val of Object.values(obj)) {
      walk(val, depth + 1);
    }
  };

  walk(raw, 0);
  return results;
}

export function sanitizeChannelAutoReactConfig(
  raw: unknown
): ChannelAutoReactConfig {
  const base = createDefaultChannelAutoReactConfig();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return base;
  }
  const obj = raw as Record<string, unknown>;
  const enabled = typeof obj.enabled === 'boolean' ? obj.enabled : false;
  const reactToAllByDefault =
    typeof obj.reactToAllByDefault === 'boolean' ? obj.reactToAllByDefault : true;

  const parsedEmojis = Array.isArray(obj.emojis)
    ? parseEmojiPool(
        obj.emojis.filter((v): v is string => typeof v === 'string'),
        MAX_AUTO_REACT_EMOJIS
      )
    : typeof obj.emojis === 'string'
    ? parseEmojiPool(obj.emojis, MAX_AUTO_REACT_EMOJIS)
    : [...DEFAULT_CHANNEL_REACT_EMOJIS];

  const channels: Record<string, boolean> = {};
  if (obj.channels && typeof obj.channels === 'object' && !Array.isArray(obj.channels)) {
    for (const [rawJid, val] of Object.entries(obj.channels as Record<string, unknown>)) {
      const jid = normalizeChannelJid(rawJid);
      if (!jid || typeof val !== 'boolean') continue;
      channels[jid] = val;
    }
  }

  return {
    enabled,
    reactToAllByDefault,
    emojis: parsedEmojis.length > 0 ? parsedEmojis : [...DEFAULT_CHANNEL_REACT_EMOJIS],
    channels,
  };
}

export function isChannelAutoReactActive(
  config: ChannelAutoReactConfig,
  channelJid: string
): boolean {
  const jid = normalizeChannelJid(channelJid);
  if (!jid) return false;
  if (Object.prototype.hasOwnProperty.call(config.channels, jid)) {
    return Boolean(config.channels[jid]);
  }
  return config.reactToAllByDefault;
}

export function shouldAutoReactToChannel(
  config: ChannelAutoReactConfig,
  channelJid: string
): boolean {
  if (!config.enabled) return false;
  return isChannelAutoReactActive(config, channelJid);
}

export function pickChannelReactionEmoji(config: ChannelAutoReactConfig): string {
  const pool =
    Array.isArray(config.emojis) && config.emojis.length > 0
      ? config.emojis
      : DEFAULT_CHANNEL_REACT_EMOJIS;
  return pickRandomEmoji(pool) || '❤️';
}

export function extractNewsletterServerId(msg: unknown): string | null {
  if (!msg || typeof msg !== 'object') return null;
  const key = (msg as { key?: Record<string, unknown> }).key;
  if (!key || typeof key !== 'object') return null;
  const raw = key.server_id ?? key.serverId;
  if (typeof raw === 'string' && raw.trim()) {
    return raw.trim();
  }
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return String(Math.floor(raw));
  }
  // Baileys v7 emits plaintext newsletter notifications (messages-recv.js) with
  // key.id set to child.attrs.message_id || child.attrs.server_id and no key.server_id.
  if (isChannelJid(key.remoteJid) && typeof key.id === 'string') {
    const trimmedId = key.id.trim();
    if (/^\d{1,18}$/.test(trimmedId) && Number(trimmedId) > 0) {
      return trimmedId;
    }
  }
  return null;
}

export function isReactableChannelPost(msg: unknown): {
  valid: boolean;
  channelJid: string | null;
  serverId: string | null;
} {
  if (!msg || typeof msg !== 'object') {
    return { valid: false, channelJid: null, serverId: null };
  }
  const rec = msg as { key?: Record<string, unknown>; message?: unknown };
  const channelJid = normalizeChannelJid(rec.key?.remoteJid);
  if (!channelJid) {
    return { valid: false, channelJid: null, serverId: null };
  }
  const serverId = extractNewsletterServerId(msg);
  if (!serverId) {
    return { valid: false, channelJid, serverId: null };
  }
  if (!isReactableContentMessage(rec.message)) {
    return { valid: false, channelJid, serverId };
  }
  return { valid: true, channelJid, serverId };
}

export function countChannelReactStats(
  channels: FollowedChannelSummary[],
  config: ChannelAutoReactConfig
): { total: number; active: number; exempted: number } {
  let active = 0;
  let exempted = 0;
  for (const ch of channels) {
    if (isChannelAutoReactActive(config, ch.jid)) {
      active += 1;
    } else {
      exempted += 1;
    }
  }
  return { total: channels.length, active, exempted };
}

export function sortChannelsForDisplay(
  channels: FollowedChannelSummary[]
): FollowedChannelSummary[] {
  return [...channels].sort((a, b) => {
    const aTime = a.lastPostAt ? Date.parse(a.lastPostAt) : 0;
    const bTime = b.lastPostAt ? Date.parse(b.lastPostAt) : 0;
    if (Number.isFinite(aTime) && Number.isFinite(bTime) && aTime !== bTime) {
      return bTime - aTime;
    }
    return a.name.localeCompare(b.name);
  });
}
