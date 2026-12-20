export interface GroupSecuritySettings {
  antiLinkEnabled: boolean;
  antiBotEnabled: boolean;
  antiStatusEnabled: boolean;
  warnLimit: number;
  allowedDomains: string[];
}

export interface GroupSecurityConfig {
  groups: Record<string, GroupSecuritySettings>;
  /** groupJid -> memberNormalizedJid -> count */
  warnings: Record<string, Record<string, number>>;
}

export interface GroupSecurityLogEntry {
  id: string;
  timestamp: string;
  groupJid: string;
  groupName: string;
  actorJid: string;
  action:
    | 'antilink'
    | 'antibot'
    | 'antistatus'
    | 'warn'
    | 'clearwarns'
    | 'resetwarns'
    | 'kick'
    | 'add'
    | 'promote'
    | 'demote'
    | 'lock'
    | 'unlock'
    | 'pin'
    | 'del'
    | 'admin'
    | 'link';
  detail: string;
}

export const DEFAULT_GROUP_SECURITY_SETTINGS: GroupSecuritySettings = {
  antiLinkEnabled: false,
  antiBotEnabled: false,
  antiStatusEnabled: false,
  warnLimit: 3,
  allowedDomains: [],
};

export function createDefaultGroupSecurityConfig(): GroupSecurityConfig {
  return {
    groups: {},
    warnings: {},
  };
}

export function sanitizeGroupSecuritySettings(
  raw: Partial<GroupSecuritySettings> | null | undefined
): GroupSecuritySettings {
  const warnRaw = Number(raw?.warnLimit);
  const warnLimit =
    Number.isFinite(warnRaw) && warnRaw >= 1 && warnRaw <= 20
      ? Math.floor(warnRaw)
      : 3;
  const allowedDomains = Array.isArray(raw?.allowedDomains)
    ? Array.from(
        new Set(
          raw.allowedDomains
            .filter((v): v is string => typeof v === 'string')
            .map((v) => v.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0])
            .filter(Boolean)
        )
      ).slice(0, 30)
    : [];
  return {
    antiLinkEnabled: Boolean(raw?.antiLinkEnabled),
    antiBotEnabled: Boolean(raw?.antiBotEnabled),
    antiStatusEnabled: Boolean(raw?.antiStatusEnabled),
    warnLimit,
    allowedDomains,
  };
}

export function sanitizeGroupSecurityConfig(
  raw: Partial<GroupSecurityConfig> | null | undefined
): GroupSecurityConfig {
  const groups: Record<string, GroupSecuritySettings> = {};
  if (raw?.groups && typeof raw.groups === 'object') {
    for (const [jid, settings] of Object.entries(raw.groups)) {
      if (jid.endsWith('@g.us')) {
        groups[jid] = sanitizeGroupSecuritySettings(settings);
      }
    }
  }
  const warnings: Record<string, Record<string, number>> = {};
  if (raw?.warnings && typeof raw.warnings === 'object') {
    for (const [groupJid, map] of Object.entries(raw.warnings)) {
      if (!groupJid.endsWith('@g.us') || !map || typeof map !== 'object') continue;
      const cleanMap: Record<string, number> = {};
      for (const [memberJid, count] of Object.entries(map)) {
        const n = Math.floor(Number(count));
        if (memberJid && Number.isFinite(n) && n > 0) {
          cleanMap[memberJid] = Math.min(n, 99);
        }
      }
      if (Object.keys(cleanMap).length > 0) {
        warnings[groupJid] = cleanMap;
      }
    }
  }
  return { groups, warnings };
}

const URL_MATCH_RE =
  /(?:https?:\/\/|www\.)[^\s<>"]+|\b(?:chat\.whatsapp\.com|wa\.me|t\.me|bit\.ly|tinyurl\.com|discord\.gg|instagram\.com|tiktok\.com|youtube\.com|youtu\.be|facebook\.com|x\.com|twitter\.com)\/[^\s<>"]*/gi;

export function detectDisallowedLink(
  text: string,
  allowedDomains: string[] = []
): string | null {
  if (!text) return null;
  const matches = text.match(URL_MATCH_RE);
  if (!matches || matches.length === 0) return null;

  const allowed = allowedDomains.map((d) => d.toLowerCase());
  for (const rawUrl of matches) {
    const cleaned = rawUrl
      .toLowerCase()
      .replace(/^https?:\/\//, '')
      .replace(/^www\./, '');
    const host = cleaned.split('/')[0]?.split('?')[0]?.split(':')[0] || '';
    const isAllowed = allowed.some(
      (domain) => host === domain || host.endsWith(`.${domain}`)
    );
    if (!isAllowed) {
      return rawUrl;
    }
  }
  return null;
}

export function isLikelyRogueBotMessage(params: {
  messageId?: string | null;
  isFromMe?: boolean;
}): boolean {
  if (params.isFromMe) return false;
  const id = (params.messageId || '').trim();
  if (!id) return false;
  // Common Baileys / automated bot message ID prefixes
  if (id.startsWith('BAE5') && id.length === 16) return true;
  if (id.startsWith('3EB0') && id.length >= 20) return true;
  return false;
}

export function hasGroupStatusMention(message: unknown): boolean {
  if (!message || typeof message !== 'object') return false;
  const rec = message as Record<string, unknown>;
  if ('groupStatusMentionMessage' in rec && rec.groupStatusMentionMessage) return true;
  if ('statusMentionMessage' in rec && rec.statusMentionMessage) return true;
  const eph = rec.ephemeralMessage as { message?: Record<string, unknown> } | undefined;
  if (eph?.message && hasGroupStatusMention(eph.message)) return true;
  return false;
}

export type ParsedUtilityCommand =
  | { kind: 'ping' }
  | { kind: 'uptime' }
  | { kind: 'owner' }
  | { kind: 'signature' }
  | { kind: 'share' }
  | { kind: 'plans' }
  | { kind: 'expire' }
  | { kind: 'ai'; prompt: string }
  | { kind: 'read' }
  | { kind: 'link' }
  | { kind: 'groupinfo' }
  | { kind: 'profile' }
  | { kind: 'pin'; durationSeconds: number }
  | { kind: 'del'; count: number }
  | { kind: 'admins' }
  | { kind: 'kick' }
  | { kind: 'add'; phone: string }
  | { kind: 'promote' }
  | { kind: 'demote' }
  | { kind: 'lock' }
  | { kind: 'unlock' }
  | { kind: 'toggle_security'; feature: 'antilink' | 'antibot' | 'antistatus' | 'autowelcome' | 'autogoodbye' | 'autoon'; enabled: boolean }
  | { kind: 'anti_status' }
  | { kind: 'warn'; reason: string }
  | { kind: 'warns' }
  | { kind: 'clearwarns' }
  | { kind: 'resetwarns' }
  | { kind: 'spam'; message: string; count: number }
  | { kind: 'stop_spam' }
  | { kind: 'schedules' }
  | { kind: 'cancel_schedule'; target: string };

export function parseExtendedCommand(rawText: string): ParsedUtilityCommand | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;
  const parts = trimmed.split(/\s+/);
  const cmd = parts[0].toLowerCase();
  const rest = trimmed.slice(parts[0].length).trim();

  switch (cmd) {
    case '.ping':
      return { kind: 'ping' };
    case '.uptime':
      return { kind: 'uptime' };
    case '.owner':
      return { kind: 'owner' };
    case '.signature':
      return { kind: 'signature' };
    case '.share':
      return { kind: 'share' };
    case '.plans':
    case '.buy':
      return { kind: 'plans' };
    case '.expire':
      return { kind: 'expire' };
    case '.ai':
      return { kind: 'ai', prompt: rest };
    case '.read':
      return { kind: 'read' };
    case '.link':
      return { kind: 'link' };
    case '.groupinfo':
      return { kind: 'groupinfo' };
    case '.profile':
      return { kind: 'profile' };
    case '.pin': {
      const arg = rest.toLowerCase();
      if (arg === '24h' || arg === '1d') return { kind: 'pin', durationSeconds: 86400 };
      if (arg === '30d') return { kind: 'pin', durationSeconds: 2592000 };
      return { kind: 'pin', durationSeconds: 604800 };
    }
    case '.del': {
      const n = Number.parseInt(parts[1] || '1', 10);
      return { kind: 'del', count: Number.isFinite(n) && n > 0 ? Math.min(n, 50) : 1 };
    }
    case '.admin':
    case '.admins':
      return { kind: 'admins' };
    case '.kick':
      return { kind: 'kick' };
    case '.add': {
      const phone = rest.replace(/[^\d]/g, '');
      return phone.length >= 6 ? { kind: 'add', phone } : null;
    }
    case '.promote':
      return { kind: 'promote' };
    case '.demote':
      return { kind: 'demote' };
    case '.lock':
      return { kind: 'lock' };
    case '.unlock':
      return { kind: 'unlock' };
    case '.anti': {
      if (!rest) return { kind: 'anti_status' };
      const arg = rest.toLowerCase();
      if (arg === 'on' || arg === 'off') {
        return { kind: 'toggle_security', feature: 'antilink', enabled: arg === 'on' };
      }
      return { kind: 'anti_status' };
    }
    case '.antilink': {
      const arg = rest.toLowerCase();
      if (arg === 'on' || arg === 'off') {
        return { kind: 'toggle_security', feature: 'antilink', enabled: arg === 'on' };
      }
      return { kind: 'anti_status' };
    }
    case '.antibot': {
      const arg = rest.toLowerCase();
      if (arg === 'on' || arg === 'off') {
        return { kind: 'toggle_security', feature: 'antibot', enabled: arg === 'on' };
      }
      return { kind: 'anti_status' };
    }
    case '.antistatus': {
      const arg = rest.toLowerCase();
      if (arg === 'on' || arg === 'off') {
        return { kind: 'toggle_security', feature: 'antistatus', enabled: arg === 'on' };
      }
      return { kind: 'anti_status' };
    }
    case '.autowelcome': {
      const arg = rest.toLowerCase();
      if (arg === 'on' || arg === 'off') {
        return { kind: 'toggle_security', feature: 'autowelcome', enabled: arg === 'on' };
      }
      return null;
    }
    case '.autogoodbye': {
      const arg = rest.toLowerCase();
      if (arg === 'on' || arg === 'off') {
        return { kind: 'toggle_security', feature: 'autogoodbye', enabled: arg === 'on' };
      }
      return null;
    }
    case '.autoon': {
      const arg = rest.toLowerCase();
      if (arg === 'on' || arg === 'off') {
        return { kind: 'toggle_security', feature: 'autoon', enabled: arg === 'on' };
      }
      return { kind: 'toggle_security', feature: 'autoon', enabled: true };
    }
    case '.warn':
      return { kind: 'warn', reason: rest.replace(/@\d+/g, '').trim() };
    case '.warns':
      return { kind: 'warns' };
    case '.clearwarns':
      return { kind: 'clearwarns' };
    case '.resetwarns':
      return { kind: 'resetwarns' };
    case '.spam': {
      if (!rest) return null;
      const tailMatch = rest.match(/^(.*?)\s+(\d+)$/);
      if (tailMatch && tailMatch[1].trim()) {
        const count = Math.max(1, Math.min(200, Number.parseInt(tailMatch[2], 10)));
        return { kind: 'spam', message: tailMatch[1].trim(), count };
      }
      return { kind: 'spam', message: rest, count: 5 };
    }
    case '.stop':
      return { kind: 'stop_spam' };
    case '.schedules':
      return { kind: 'schedules' };
    case '.cancelstatus':
      return { kind: 'cancel_schedule', target: rest };
    default:
      return null;
  }
}

export function formatDurationMs(ms: number): string {
  const safe = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(safe / 86400);
  const hours = Math.floor((safe % 86400) / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  const parts: string[] = [];
  if (days > 0) parts.push(`${days}d`);
  if (hours > 0 || days > 0) parts.push(`${hours}h`);
  if (minutes > 0 || hours > 0 || days > 0) parts.push(`${minutes}m`);
  parts.push(`${seconds}s`);
  return parts.join(' ');
}
