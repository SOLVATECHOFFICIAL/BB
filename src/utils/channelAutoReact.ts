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
