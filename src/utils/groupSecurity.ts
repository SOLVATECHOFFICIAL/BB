export type ModerationEscalationAction = 'remove' | 'warn_only';

export type WarningSource =
  | 'antilink'
  | 'antispam'
  | 'antibot'
  | 'antistatus'
  | 'manual';

export interface UnifiedModerationPolicy {
  /** Shared maximum warnings across Anti-Link, Anti-Spam, Anti-Bot, Anti-Status, and .warn */
  maxWarnings: number;
  /** Detection window in seconds for repeated messages and rapid bursts */
  spamWindowSeconds: number;
  /** Number of identical messages within the window that triggers Anti-Spam */
  spamRepeatThreshold: number;
  /** Number of rapid messages within the window that triggers Anti-Spam */
  spamBurstThreshold: number;
  /** Action applied when a member reaches maxWarnings */
  escalationAction: ModerationEscalationAction;
  /** Whether to delete offending & associated spam messages during a cleanup incident */
  cleanupSpamMessages: boolean;
}

export interface GroupSecuritySettings {
  antiLinkEnabled: boolean;
  antiSpamEnabled: boolean;
  antiBotEnabled: boolean;
  antiStatusEnabled: boolean;
  /** Toggle enforcing group member mutes (keeps saved muted list intact when paused) */
  muteEnabled?: boolean;
  /** Kept in sync with unified policy maxWarnings for backwards compatibility */
  warnLimit: number;
  allowedDomains: string[];
}

export interface WarningHistoryEntry {
  id: string;
  timestamp: string;
  groupJid: string;
  groupName: string;
  memberJid: string;
  memberName?: string;
  source: WarningSource;
  reason: string;
  actorJid: string;
  actorLabel: string;
  totalWarnings: number;
  maxWarnings: number;
  outcome: 'warned' | 'removed' | 'limit_reached_no_perm' | 'limit_reached_warn_only';
}

export interface GroupSecurityConfig {
  /** Single unified moderation policy shared across the entire PHANTOM system */
  policy: UnifiedModerationPolicy;
  groups: Record<string, GroupSecuritySettings>;
  /** Shared warning count: groupJid -> memberNormalizedJid -> count */
  warnings: Record<string, Record<string, number>>;
  /** Shared moderation warning history (newest first, capped) */
  warningHistory: WarningHistoryEntry[];
}

export interface GroupSecurityLogEntry {
  id: string;
  timestamp: string;
  groupJid: string;
  groupName: string;
  actorJid: string;
  action:
    | 'antilink'
    | 'antispam'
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
    | 'link'
    | 'mute'
    | 'unmute';
  detail: string;
}

export const FIXED_SPAM_WINDOW_SECONDS = 10;
export const FIXED_SPAM_REPEAT_THRESHOLD = 3;
export const FIXED_SPAM_BURST_THRESHOLD = 5;
export const FIXED_SPAM_CLEANUP_ENABLED = true;
export const FIXED_ESCALATION_ACTION: ModerationEscalationAction = 'remove';

export const DEFAULT_UNIFIED_MODERATION_POLICY: UnifiedModerationPolicy = {
  maxWarnings: 3,
  spamWindowSeconds: FIXED_SPAM_WINDOW_SECONDS,
  spamRepeatThreshold: FIXED_SPAM_REPEAT_THRESHOLD,
  spamBurstThreshold: FIXED_SPAM_BURST_THRESHOLD,
  escalationAction: FIXED_ESCALATION_ACTION,
  cleanupSpamMessages: FIXED_SPAM_CLEANUP_ENABLED,
};

export const DEFAULT_GROUP_SECURITY_SETTINGS: GroupSecuritySettings = {
  antiLinkEnabled: false,
  antiSpamEnabled: false,
  antiBotEnabled: false,
  antiStatusEnabled: false,
  muteEnabled: true,
  warnLimit: 3,
  allowedDomains: [],
};

export const MAX_WARNING_HISTORY_ENTRIES = 200;

export function createDefaultGroupSecurityConfig(): GroupSecurityConfig {
  return {
    policy: { ...DEFAULT_UNIFIED_MODERATION_POLICY },
    groups: {},
    warnings: {},
    warningHistory: [],
  };
}

export function sanitizeUnifiedModerationPolicy(
  raw: Partial<UnifiedModerationPolicy> | null | undefined,
  fallback: UnifiedModerationPolicy = DEFAULT_UNIFIED_MODERATION_POLICY
): UnifiedModerationPolicy {
  const clampInt = (val: unknown, fb: number, min: number, max: number): number => {
    const n = Number(val);
    if (!Number.isFinite(n)) return fb;
    return Math.max(min, Math.min(max, Math.floor(n)));
  };

  return {
    maxWarnings: clampInt(raw?.maxWarnings, fallback.maxWarnings, 1, 20),
    // Anti-Spam rules are fixed for everyone and cannot be edited.
    spamWindowSeconds: FIXED_SPAM_WINDOW_SECONDS,
    spamRepeatThreshold: FIXED_SPAM_REPEAT_THRESHOLD,
    spamBurstThreshold: FIXED_SPAM_BURST_THRESHOLD,
    escalationAction: FIXED_ESCALATION_ACTION,
    cleanupSpamMessages: FIXED_SPAM_CLEANUP_ENABLED,
  };
}

export function sanitizeGroupSecuritySettings(
  raw: Partial<GroupSecuritySettings> | null | undefined,
  defaultWarnLimit: number = DEFAULT_GROUP_SECURITY_SETTINGS.warnLimit
): GroupSecuritySettings {
  const warnRaw = Number(raw?.warnLimit ?? defaultWarnLimit);
  const warnLimit =
    Number.isFinite(warnRaw) && warnRaw >= 1 && warnRaw <= 20
      ? Math.floor(warnRaw)
      : defaultWarnLimit;
  const allowedDomains = Array.isArray(raw?.allowedDomains)
    ? Array.from(
        new Set(
          raw.allowedDomains
            .filter((v): v is string => typeof v === 'string')
            .map((v) =>
              v
                .trim()
                .toLowerCase()
                .replace(/^https?:\/\//, '')
                .replace(/^www\./, '')
                .split('/')[0]
            )
            .filter(Boolean)
        )
      ).slice(0, 30)
    : [];
  return {
    antiLinkEnabled: Boolean(raw?.antiLinkEnabled),
    antiSpamEnabled: Boolean(raw?.antiSpamEnabled),
    antiBotEnabled: Boolean(raw?.antiBotEnabled),
    antiStatusEnabled: Boolean(raw?.antiStatusEnabled),
    muteEnabled: raw?.muteEnabled === undefined ? true : Boolean(raw.muteEnabled),
    warnLimit,
    allowedDomains,
  };
}

const VALID_WARNING_SOURCES = new Set<WarningSource>([
  'antilink',
  'antispam',
  'antibot',
  'antistatus',
  'manual',
]);

const VALID_WARNING_OUTCOMES = new Set<WarningHistoryEntry['outcome']>([
  'warned',
  'removed',
  'limit_reached_no_perm',
  'limit_reached_warn_only',
]);

function normalizeWarningSource(raw: unknown): WarningSource {
  const s = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (VALID_WARNING_SOURCES.has(s as WarningSource)) return s as WarningSource;
  if (s.includes('link')) return 'antilink';
  if (s.includes('spam')) return 'antispam';
  if (s.includes('bot')) return 'antibot';
  if (s.includes('status')) return 'antistatus';
  return 'manual';
}

function normalizeWarningOutcome(
  raw: unknown,
  totalWarnings: number,
  maxWarnings: number
): WarningHistoryEntry['outcome'] {
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (VALID_WARNING_OUTCOMES.has(s as WarningHistoryEntry['outcome'])) {
    return s as WarningHistoryEntry['outcome'];
  }
  return maxWarnings > 0 && totalWarnings >= maxWarnings ? 'removed' : 'warned';
}

function normalizeTimestampIso(raw: unknown): string {
  if (typeof raw === 'string' && raw.trim()) {
    const parsed = Date.parse(raw);
    return Number.isFinite(parsed) ? new Date(parsed).toISOString() : raw.trim();
  }
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    const ms = raw < 10_000_000_000 ? raw * 1000 : raw;
    return new Date(ms).toISOString();
  }
  if (raw && typeof raw === 'object') {
    const maybeTs = raw as { toDate?: () => Date; seconds?: unknown; _seconds?: unknown };
    if (typeof maybeTs.toDate === 'function') {
      try {
        const d = maybeTs.toDate();
        if (d instanceof Date && Number.isFinite(d.getTime())) return d.toISOString();
      } catch {
        // Fall through
      }
    }
    const secs = Number(maybeTs.seconds ?? maybeTs._seconds);
    if (Number.isFinite(secs) && secs > 0) {
      return new Date(secs * 1000).toISOString();
    }
  }
  return '';
}

function coerceSingleWarningEntry(
  raw: unknown,
  fallbackGroupJid?: string
): WarningHistoryEntry | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;

  const groupJidRaw =
    typeof obj.groupJid === 'string' && obj.groupJid.trim()
      ? obj.groupJid.trim()
      : typeof obj.groupId === 'string' && obj.groupId.trim()
      ? obj.groupId.trim()
      : fallbackGroupJid?.trim() || '';

  const memberJidRaw =
    typeof obj.memberJid === 'string' && obj.memberJid.trim()
      ? obj.memberJid.trim()
      : typeof obj.memberId === 'string' && obj.memberId.trim()
      ? obj.memberId.trim()
      : typeof obj.offenderJid === 'string' && obj.offenderJid.trim()
      ? obj.offenderJid.trim()
      : '';

  const rawId = typeof obj.id === 'string' ? obj.id.trim() : '';
  const hasCoreIdentity = Boolean(rawId || memberJidRaw || obj.reason || obj.action);
  if (!hasCoreIdentity || !groupJidRaw) return null;

  const timestamp =
    normalizeTimestampIso(obj.timestamp ?? obj.createdAt ?? obj.updatedAt) || '';

  const maxWarningsRaw = Number(obj.maxWarnings ?? obj.warnLimit ?? obj.limit ?? 3);
  const maxWarnings =
    Number.isFinite(maxWarningsRaw) && maxWarningsRaw >= 1
      ? Math.min(99, Math.floor(maxWarningsRaw))
      : DEFAULT_GROUP_SECURITY_SETTINGS.warnLimit;

  const totalWarningsRaw = Number(obj.totalWarnings ?? obj.warnCount ?? obj.count ?? 1);
  const totalWarnings =
    Number.isFinite(totalWarningsRaw) && totalWarningsRaw >= 0
      ? Math.min(99, Math.floor(totalWarningsRaw))
      : 1;

  const actorJid =
    typeof obj.actorJid === 'string' && obj.actorJid.trim()
      ? obj.actorJid.trim()
      : typeof obj.issuedBy === 'string' && obj.issuedBy.trim()
      ? obj.issuedBy.trim()
      : typeof obj.adminId === 'string' && obj.adminId.trim()
      ? obj.adminId.trim()
      : 'system';

  const actorLabel =
    typeof obj.actorLabel === 'string' && obj.actorLabel.trim()
      ? obj.actorLabel.trim()
      : actorJid;

  const memberJid = memberJidRaw || 'unknown';
  const memberName =
    typeof obj.memberName === 'string' && obj.memberName.trim()
      ? obj.memberName.trim()
      : undefined;

  const groupName =
    typeof obj.groupName === 'string' && obj.groupName.trim()
      ? obj.groupName.trim()
      : groupJidRaw;

  const reason =
    typeof obj.reason === 'string' && obj.reason.trim()
      ? obj.reason.trim()
      : typeof obj.detail === 'string' && obj.detail.trim()
      ? obj.detail.trim()
      : 'Group rule violation';

  const id =
    rawId || `legacy_${groupJidRaw}_${memberJid}_${timestamp || totalWarnings}`;

  return {
    id,
    timestamp: timestamp || new Date(0).toISOString(),
    groupJid: groupJidRaw,
    groupName,
    memberJid,
    ...(memberName ? { memberName } : {}),
    source: normalizeWarningSource(obj.source ?? obj.rule ?? obj.type),
    reason,
    actorJid,
    actorLabel,
    totalWarnings,
    maxWarnings,
    outcome: normalizeWarningOutcome(obj.outcome ?? obj.action, totalWarnings, maxWarnings),
  };
}

/**
 * Shared normalization helper for `warningHistory` across frontend, backend, and Firestore.
 * Safely extracts and preserves valid warning records from:
 * - standard arrays (`WarningHistoryEntry[]`)
 * - corrupted spread objects (`{ "0": entryA, "120363...@g.us": [entryB] }`)
 * - keyed maps (`{ "120363...@g.us": WarningHistoryEntry[] }`)
 * - single legacy warning entry objects
 * - JSON-encoded string arrays/objects
 * Never throws on malformed values, deduplicates by entry `id`, sorts newest-first,
 * and caps at `MAX_WARNING_HISTORY_ENTRIES`.
 */
export function normalizeWarningHistory(
  raw: unknown,
  fallbackGroupJid?: string,
  maxEntries: number = MAX_WARNING_HISTORY_ENTRIES
): WarningHistoryEntry[] {
  const byId = new Map<string, WarningHistoryEntry>();
  const visited = new Set<object>();

  const collect = (value: unknown, hintGroupJid?: string, depth = 0): void => {
    if (value === null || value === undefined || depth > 4) return;

    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (!trimmed || (trimmed[0] !== '[' && trimmed[0] !== '{')) return;
      try {
        const parsed = JSON.parse(trimmed);
        collect(parsed, hintGroupJid, depth + 1);
      } catch {
        // Ignore malformed non-JSON strings safely without crashing
      }
      return;
    }

    if (typeof value !== 'object') return;
    if (visited.has(value as object)) return;
    visited.add(value as object);

    if (Array.isArray(value)) {
      for (const item of value) {
        collect(item, hintGroupJid, depth + 1);
      }
      return;
    }

    // Attempt to interpret as a single WarningHistoryEntry first
    const direct = coerceSingleWarningEntry(value, hintGroupJid);
    if (direct) {
      if (!byId.has(direct.id)) {
        byId.set(direct.id, direct);
      }
      return;
    }

    // Otherwise traverse keyed containers (e.g. `{ [groupJid]: entries[] }` or `{ "0": entry, [groupJid]: entries[] }`)
    for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
      const nextHint = key.endsWith('@g.us') ? key : hintGroupJid;
      collect(nested, nextHint, depth + 1);
    }
  };

  collect(raw, fallbackGroupJid, 0);

  return Array.from(byId.values())
    .sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''))
    .slice(0, Math.max(1, maxEntries));
}

/**
 * Merges multiple `warningHistory` sources (arrays or legacy objects) into one
 * deduplicated, newest-first array capped at `MAX_WARNING_HISTORY_ENTRIES`.
 * Earlier sources take precedence on duplicate `id` values.
 */
export function mergeWarningHistory(
  ...sources: Array<{ raw: unknown; fallbackGroupJid?: string } | unknown>
): WarningHistoryEntry[] {
  const byId = new Map<string, WarningHistoryEntry>();
  for (const src of sources) {
    const isWrapped =
      src &&
      typeof src === 'object' &&
      !Array.isArray(src) &&
      'raw' in (src as Record<string, unknown>) &&
      Object.keys(src as Record<string, unknown>).every(
        (k) => k === 'raw' || k === 'fallbackGroupJid'
      );
    const items = isWrapped
      ? normalizeWarningHistory(
          (src as { raw: unknown; fallbackGroupJid?: string }).raw,
          (src as { raw: unknown; fallbackGroupJid?: string }).fallbackGroupJid,
          MAX_WARNING_HISTORY_ENTRIES * 2
        )
      : normalizeWarningHistory(src, undefined, MAX_WARNING_HISTORY_ENTRIES * 2);
    for (const entry of items) {
      if (!byId.has(entry.id)) {
        byId.set(entry.id, entry);
      }
    }
  }
  return Array.from(byId.values())
    .sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''))
    .slice(0, MAX_WARNING_HISTORY_ENTRIES);
}

/**
 * Returns true if raw value contains non-empty unexpected data that must NOT
 * be silently overwritten with an empty array during a Firestore write.
 */
export function hasUnparsedWarningHistoryData(
  raw: unknown,
  normalized: WarningHistoryEntry[]
): boolean {
  if (normalized.length > 0 || raw === null || raw === undefined) return false;
  if (Array.isArray(raw)) return false;
  if (typeof raw === 'string') return raw.trim().length > 0;
  if (typeof raw === 'object') return Object.keys(raw as Record<string, unknown>).length > 0;
  return false;
}

export function sanitizeGroupSecurityConfig(
  raw: Partial<GroupSecurityConfig> | null | undefined
): GroupSecurityConfig {
  const policy = sanitizeUnifiedModerationPolicy(raw?.policy);
  const groups: Record<string, GroupSecuritySettings> = {};
  if (raw?.groups && typeof raw.groups === 'object' && !Array.isArray(raw.groups)) {
    for (const [jid, settings] of Object.entries(raw.groups)) {
      if (jid.endsWith('@g.us')) {
        groups[jid] = sanitizeGroupSecuritySettings(settings, policy.maxWarnings);
      }
    }
  }
  const warnings: Record<string, Record<string, number>> = {};
  if (raw?.warnings && typeof raw.warnings === 'object' && !Array.isArray(raw.warnings)) {
    for (const [groupJid, map] of Object.entries(raw.warnings)) {
      if (!groupJid.endsWith('@g.us') || !map || typeof map !== 'object' || Array.isArray(map)) continue;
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
  const warningHistory = normalizeWarningHistory(raw?.warningHistory);
  return { policy, groups, warnings, warningHistory };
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

export type RogueBotReason =
  | 'bot_id'
  | 'bot_command'
  | 'quoted_bot_command'
  | 'bot_behavior';

const BOT_PREFIX_COMMAND_RE = /^[.!][a-zA-Z][a-zA-Z0-9_-]*(?:\s|$)/;
const BOT_BOX_MENU_RE = /[╭╰┏┗╔╚┌└][─━═]{2,}/;
const BOT_BEHAVIOR_SIGNATURE_RE =
  /\b(?:powered by\s+[a-z0-9_-]*\s*bot|command not found|unknown command|usage:\s*[.!][a-z]+|bot\s+(?:uptime|latency|ping|version)\s*[:=-]|response time:\s*\d+\s*ms|pong!?\s*\d+\s*ms|multi-device\s+bot|whatsapp\s+bot\s+menu)\b/i;

const INVISIBLE_UNICODE_RE = /[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;

function normalizeTextForBotCheck(text: string): string {
  return text.replace(INVISIBLE_UNICODE_RE, '').trim();
}

export function isBotCommandText(text: string | null | undefined): boolean {
  if (!text || typeof text !== 'string') return false;
  const trimmed = normalizeTextForBotCheck(text);
  if (!trimmed) return false;
  return BOT_PREFIX_COMMAND_RE.test(trimmed);
}

export function isBotLikeMessageText(text: string | null | undefined): boolean {
  if (!text || typeof text !== 'string') return false;
  const trimmed = normalizeTextForBotCheck(text);
  if (!trimmed) return false;
  if (BOT_BOX_MENU_RE.test(trimmed)) return true;
  if (BOT_BEHAVIOR_SIGNATURE_RE.test(trimmed)) return true;
  return false;
}

export function getRogueBotReason(params: {
  messageId?: string | null;
  isFromMe?: boolean;
  text?: string | null;
  quotedText?: string | null;
}): RogueBotReason | null {
  if (params.isFromMe) return null;
  const id = (params.messageId || '').trim();
  // Common Baileys / automated bot message ID prefixes
  if (id && ((id.startsWith('BAE5') && id.length === 16) || (id.startsWith('3EB0') && id.length >= 20))) {
    return 'bot_id';
  }
  if (isBotCommandText(params.text)) {
    return 'bot_command';
  }
  if (isBotCommandText(params.quotedText)) {
    return 'quoted_bot_command';
  }
  if (isBotLikeMessageText(params.text)) {
    return 'bot_behavior';
  }
  return null;
}

export function isLikelyRogueBotMessage(params: {
  messageId?: string | null;
  isFromMe?: boolean;
  text?: string | null;
  quotedText?: string | null;
}): boolean {
  return getRogueBotReason(params) !== null;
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

/**
 * Safe group moderation notification builder.
 * CRITICAL PRIVACY RULE (Part 9):
 * Never include deleted links, text, media, captions, or status content in any group notification.
 */
export function buildModerationNotice(params: {
  source: WarningSource;
  memberTag: string;
  count: number;
  maxWarnings: number;
  outcome: WarningHistoryEntry['outcome'];
  removedForContinuedSpam?: boolean;
}): string {
  const ruleLine: Record<WarningSource, string> = {
    antilink: 'Links are not allowed in this group.',
    antispam: 'Spam is not allowed in this group.',
    antibot: 'Automated bot messages are not allowed in this group.',
    antistatus: 'Group status mentions are not allowed in this group.',
    manual: 'Your message was removed because it violated group rules.',
  };
  const label = ruleLine[params.source];

  if (params.removedForContinuedSpam) {
    return `🚫 ${params.memberTag} was removed for continuing to spam while messages were being deleted. ${label}`;
  }
  if (params.outcome === 'removed') {
    return `🚫 ${params.memberTag} was removed after reaching ${params.count}/${params.maxWarnings} warnings. ${label}`;
  }
  if (params.outcome === 'limit_reached_no_perm') {
    return `⚠️ ${params.memberTag} reached ${params.count}/${params.maxWarnings} warnings. ${label} Admin permission is required to remove members.`;
  }
  if (params.outcome === 'limit_reached_warn_only') {
    return `⚠️ ${params.memberTag} reached ${params.count}/${params.maxWarnings} warnings. ${label}`;
  }
  return `⚠️ ${params.memberTag} warning ${params.count}/${params.maxWarnings}. ${label}`;
}

export function parseOfflineReviewCommand(text: string | null | undefined): 'yes' | 'no' | null {
  if (!text || typeof text !== 'string') return null;
  const trimmed = text.trim().toLowerCase();
  if (trimmed === '.yes') return 'yes';
  if (trimmed === '.no') return 'no';
  return null;
}

export type OfflineReviewSummaryKind =
  | 'antilink'
  | 'antispam'
  | 'antibot'
  | 'antistatus'
  | 'antidelete'
  | 'antiedit';

export interface OfflineReviewSummaryItem {
  senderJid: string;
  rawSenderJid: string;
  kind: OfflineReviewSummaryKind;
}

function stripDigitsForCompare(jid: string | null | undefined): string {
  if (!jid || typeof jid !== 'string') return '';
  return (jid.split('@')[0]?.split(':')[0] || '').replace(/\D/g, '');
}

/**
 * Builds one clean group prompt asking ONLY connected PHANTOM bot admins to reply
 * `.yes` or `.no` to handle violations collected while the bot was offline.
 *
 * - Never tags the sending bot itself — uses its display name (`senderName`).
 * - If only 1 connected bot admin exists, addresses them directly by name with no tags.
 * - If multiple connected bot admins exist, uses the sender's name and tags the other connected admins.
 * - Lists both what happened AND what actions will be taken.
 * - Privacy rule: NEVER includes deleted URLs or message contents.
 */
export function buildOfflineReviewPromptMessage(params: {
  items: OfflineReviewSummaryItem[];
  connectedAdminJids: string[];
  senderJid?: string | null;
  senderName?: string | null;
}): { text: string; mentions: string[] } {
  const bySender = new Map<
    string,
    { rawJid: string; counts: Record<OfflineReviewSummaryKind, number> }
  >();
  let hasMessageDeletes = false;
  let hasWarningActions = false;
  let hasAntiDelete = false;
  let hasAntiEdit = false;

  for (const item of params.items) {
    const key = item.senderJid || item.rawSenderJid;
    if (!key) continue;
    let entry = bySender.get(key);
    if (!entry) {
      entry = {
        rawJid: item.rawSenderJid || key,
        counts: {
          antilink: 0,
          antispam: 0,
          antibot: 0,
          antistatus: 0,
          antidelete: 0,
          antiedit: 0,
        },
      };
      bySender.set(key, entry);
    }
    entry.counts[item.kind] += 1;
    if (
      item.kind === 'antilink' ||
      item.kind === 'antispam' ||
      item.kind === 'antibot' ||
      item.kind === 'antistatus'
    ) {
      hasMessageDeletes = true;
      hasWarningActions = true;
    } else if (item.kind === 'antidelete') {
      hasAntiDelete = true;
    } else if (item.kind === 'antiedit') {
      hasAntiEdit = true;
    }
  }

  const labelKind = (kind: OfflineReviewSummaryKind, count: number): string => {
    if (kind === 'antilink') return count === 1 ? '1 link' : `${count} links`;
    if (kind === 'antispam') return count === 1 ? '1 spam burst' : `${count} spam bursts`;
    if (kind === 'antibot') return count === 1 ? '1 bot message' : `${count} bot messages`;
    if (kind === 'antistatus') return count === 1 ? '1 status mention' : `${count} status mentions`;
    if (kind === 'antidelete') return count === 1 ? '1 deleted message' : `${count} deleted messages`;
    return count === 1 ? '1 edited message' : `${count} edited messages`;
  };

  const mentionsSet = new Set<string>();
  const summaryLines: string[] = [];
  for (const { rawJid, counts } of bySender.values()) {
    mentionsSet.add(rawJid);
    const parts: string[] = [];
    if (counts.antilink > 0) parts.push(labelKind('antilink', counts.antilink));
    if (counts.antispam > 0) parts.push(labelKind('antispam', counts.antispam));
    if (counts.antibot > 0) parts.push(labelKind('antibot', counts.antibot));
    if (counts.antistatus > 0) parts.push(labelKind('antistatus', counts.antistatus));
    if (counts.antidelete > 0) parts.push(labelKind('antidelete', counts.antidelete));
    if (counts.antiedit > 0) parts.push(labelKind('antiedit', counts.antiedit));
    const tag = `@${rawJid.split('@')[0]}`;
    summaryLines.push(`• ${tag} — ${parts.join(', ')}`);
  }

  const senderDigits = stripDigitsForCompare(params.senderJid);
  const cleanSenderName = (params.senderName || '').trim() || (senderDigits ? senderDigits : 'Admin');
  const otherAdminJids = Array.from(new Set(params.connectedAdminJids.filter(Boolean)))
    .filter((jid) => {
      if (!senderDigits) return true;
      return stripDigitsForCompare(jid) !== senderDigits;
    })
    .slice(0, 99);

  for (const jid of otherAdminJids) {
    mentionsSet.add(jid);
  }
  const otherAdminTags = otherAdminJids.map((jid) => `@${jid.split('@')[0]}`).join(' ');

  const plannedActions: string[] = [];
  if (hasMessageDeletes) plannedActions.push('• Delete the flagged rule-breaking message(s)');
  if (hasWarningActions) {
    plannedActions.push('• Apply warning(s) (and remove if a member hits the warn limit)');
  }
  if (hasAntiDelete) plannedActions.push('• Log & forward anti-delete summary to admin DM');
  if (hasAntiEdit) plannedActions.push('• Log & forward anti-edit summary to admin DM');
  if (plannedActions.length === 0) plannedActions.push('• Review the flagged events above');

  const greetingLine = otherAdminTags
    ? `Hey *${cleanSenderName}* & ${otherAdminTags},`
    : `Hey *${cleanSenderName}*,`;

  const lines = [
    '🛡️ *Offline Security Check*',
    greetingLine,
    '',
    'While the bot was offline, we detected:',
    ...summaryLines.slice(0, 20),
    ...(summaryLines.length > 20 ? [`• …and ${summaryLines.length - 20} more member(s)`] : []),
    '',
    '*Actions I want to take:*',
    ...plannedActions,
    '',
    'Should I take these actions now?',
    'Reply *.yes* to proceed, or *.no* to ignore.',
    otherAdminTags
      ? `_Only connected bot admins (including ${cleanSenderName}) can reply. First reply wins._`
      : '_Only you (the connected bot admin) can reply with .yes or .no._',
  ];

  return {
    text: lines.join('\n'),
    mentions: Array.from(mentionsSet),
  };
}

export interface OfflineDmSummaryItem {
  kind: 'antidelete' | 'antiedit' | 'autoreply';
  senderLabel: string;
  preview?: string;
}

/**
 * Builds one clean private DM prompt sent directly to the user's own Saved Messages.
 * No admin tagging is used for DM reviews.
 */
export function buildOfflineDmReviewPromptMessage(params: {
  items: OfflineDmSummaryItem[];
}): string {
  const counts = { antidelete: 0, antiedit: 0, autoreply: 0 };
  const sampleLines: string[] = [];
  for (const item of params.items) {
    counts[item.kind] += 1;
    if (sampleLines.length < 12) {
      const label =
        item.kind === 'antidelete'
          ? 'Deleted message'
          : item.kind === 'antiedit'
          ? 'Edited message'
          : 'Auto-reply match';
      const detail = item.preview ? ` (${item.preview.slice(0, 48)})` : '';
      sampleLines.push(`• ${label} from *${item.senderLabel || 'Contact'}*${detail}`);
    }
  }
  const planned: string[] = [];
  if (counts.antidelete > 0) {
    planned.push(`• Send ${counts.antidelete} deleted-message report(s) here`);
  }
  if (counts.antiedit > 0) {
    planned.push(`• Send ${counts.antiedit} edited-message report(s) here`);
  }
  if (counts.autoreply > 0) {
    planned.push(`• Send ${counts.autoreply} missed auto-reply message(s)`);
  }
  const lines = [
    '📬 *Offline DM Activity Check*',
    '',
    'While the bot was offline, I caught:',
    ...sampleLines,
    ...(params.items.length > sampleLines.length
      ? [`• …and ${params.items.length - sampleLines.length} more item(s)`]
      : []),
    '',
    '*Actions I want to take:*',
    ...planned,
    '',
    'Should I handle these now?',
    'Reply *.yes* to proceed, or *.no* to ignore.',
  ];
  return lines.join('\n');
}

export const WARN_LIMIT_REMOVAL_DELAY_MS = 5000;

export function findOverLimitMembers(
  groupWarnings: Record<string, number> | undefined,
  newLimit: number
): Array<{ memberJid: string; count: number }> {
  if (!groupWarnings || typeof groupWarnings !== 'object') return [];
  const limit = Math.max(1, Math.floor(newLimit));
  return Object.entries(groupWarnings)
    .filter(([jid, count]) => Boolean(jid) && Number.isFinite(count) && count >= limit)
    .map(([memberJid, count]) => ({ memberJid, count: Math.floor(count) }))
    .sort((a, b) => b.count - a.count);
}

export function buildWarnLimitChangeNotice(params: {
  newLimit: number;
  affected: Array<{ memberJid: string; count: number }>;
  delaySeconds?: number;
}): { text: string; mentions: string[] } {
  const seconds = Math.max(1, Math.round(params.delaySeconds ?? WARN_LIMIT_REMOVAL_DELAY_MS / 1000));
  const lines = params.affected.map(
    (entry) =>
      `• @${entry.memberJid.split('@')[0]} — *${entry.count}/${params.newLimit}* warnings`
  );
  const text = [
    `⚠️ *New Group Rule — Max Warnings Set to ${params.newLimit}*`,
    '',
    'The following member(s) have already reached or passed the new warning limit:',
    ...lines,
    '',
    `You will be removed in *${seconds} seconds*.`,
  ].join('\n');
  return {
    text,
    mentions: params.affected.map((entry) => entry.memberJid),
  };
}

export interface TrackedSpamMessage {
  key: unknown;
  id: string;
  fingerprint: string;
  timestampMs: number;
}

export interface SpamEvaluationResult {
  isSpam: boolean;
  shouldWarn: boolean;
  /** True when the user kept spamming while the bot was deleting/cleaning up their spam */
  shouldRemoveImmediately: boolean;
  reason: 'repeat' | 'burst' | 'ongoing_incident' | null;
  messagesToDelete: TrackedSpamMessage[];
}

interface ActiveSpamIncident {
  startedAtMs: number;
  lastSeenMs: number;
  spamFingerprint: string | null;
  followUpCount: number;
  cleanupInProgress: boolean;
  warned: boolean;
  removed: boolean;
}

/**
 * Tracks per-(groupJid, memberJid) repeated messages and rapid bursts within
 * the fixed 10-second Anti-Spam window.
 * - First trigger: deletes spam messages and adds 1 shared warning (removed if max reached).
 * - Continued spam while the bot is deleting their spam (or repeating/flooding during the active 10s incident):
 *   deletes the new message and removes the user immediately.
 */
export class SpamIncidentTracker {
  private readonly history = new Map<string, TrackedSpamMessage[]>();
  private readonly incidents = new Map<string, ActiveSpamIncident>();

  private keyOf(groupJid: string, memberJid: string): string {
    return `${groupJid}::${memberJid}`;
  }

  public setCleanupInProgress(
    groupJid: string,
    memberJid: string,
    inProgress: boolean
  ): void {
    const incident = this.incidents.get(this.keyOf(groupJid, memberJid));
    if (incident) {
      incident.cleanupInProgress = inProgress;
    }
  }

  public clearAll(): void {
    this.history.clear();
    this.incidents.clear();
  }

  public recordAndEvaluate(params: {
    groupJid: string;
    memberJid: string;
    messageId: string;
    messageKey: unknown;
    text: string;
    nowMs?: number;
    policy?: UnifiedModerationPolicy;
  }): SpamEvaluationResult {
    const nowMs = params.nowMs ?? Date.now();
    const windowMs = FIXED_SPAM_WINDOW_SECONDS * 1000;
    const mapKey = this.keyOf(params.groupJid, params.memberJid);

    const normalizedContent = params.text
      .trim()
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .slice(0, 200);
    const isNonText = !normalizedContent;
    const fingerprint = normalizedContent || '__non_text__';

    const prevRaw = this.history.get(mapKey) ?? [];
    // Deduplicate retransmitted/retried WhatsApp messages with the same messageId
    if (params.messageId && prevRaw.some((m) => m.id === params.messageId)) {
      return {
        isSpam: false,
        shouldWarn: false,
        shouldRemoveImmediately: false,
        reason: null,
        messagesToDelete: [],
      };
    }

    const prev = prevRaw.filter((m) => Math.abs(nowMs - m.timestampMs) <= windowMs && m.timestampMs <= nowMs + 2000);

    const currentEntry: TrackedSpamMessage = {
      key: params.messageKey,
      id: params.messageId,
      fingerprint,
      timestampMs: nowMs,
    };
    const next = [...prev, currentEntry]
      .sort((a, b) => a.timestampMs - b.timestampMs)
      .slice(-60);
    this.history.set(mapKey, next);

    // Check active spam incident
    const activeIncident = this.incidents.get(mapKey);
    if (activeIncident && nowMs - activeIncident.lastSeenMs <= windowMs) {
      // Never treat an out-of-order/older message sent BEFORE the incident started as "continued spamming"!
      if (nowMs < activeIncident.startedAtMs) {
        return {
          isSpam: false,
          shouldWarn: false,
          shouldRemoveImmediately: false,
          reason: null,
          messagesToDelete: [],
        };
      }
      activeIncident.followUpCount += 1;
      const isRepeatedSpam =
        activeIncident.spamFingerprint !== null &&
        fingerprint === activeIncident.spamFingerprint;
      const continuedSpam =
        activeIncident.cleanupInProgress ||
        isRepeatedSpam ||
        activeIncident.followUpCount >= 2;

      if (continuedSpam) {
        activeIncident.lastSeenMs = Math.max(activeIncident.lastSeenMs, nowMs);
        const shouldRemoveImmediately = !activeIncident.removed;
        if (shouldRemoveImmediately) {
          activeIncident.removed = true;
        }
        return {
          isSpam: true,
          shouldWarn: false,
          shouldRemoveImmediately,
          reason: 'ongoing_incident',
          messagesToDelete: [currentEntry],
        };
      }

      // Single non-matching message after cleanup finished (e.g. "sorry") does not trigger removal
      return {
        isSpam: false,
        shouldWarn: false,
        shouldRemoveImmediately: false,
        reason: null,
        messagesToDelete: [],
      };
    }

    // Expired incident cleanup
    if (activeIncident) {
      this.incidents.delete(mapKey);
    }

    // Repeat identical text detection (skip generic non-text bucket for repeats)
    const identical =
      !isNonText
        ? next.filter((m) => m.fingerprint === fingerprint)
        : [];
    const isRepeat = identical.length >= FIXED_SPAM_REPEAT_THRESHOLD;
    // Prevent normal photo albums / sticker replies (5 captionless media items at the same timestamp)
    // from falsely triggering the 5-message text burst kick. Require 10+ pure non-text items in 10s.
    const textMessages = next.filter((m) => m.fingerprint !== '__non_text__');
    const isBurst =
      textMessages.length >= FIXED_SPAM_BURST_THRESHOLD ||
      next.length >= FIXED_SPAM_BURST_THRESHOLD * 2;

    if (!isRepeat && !isBurst) {
      return {
        isSpam: false,
        shouldWarn: false,
        shouldRemoveImmediately: false,
        reason: null,
        messagesToDelete: [],
      };
    }

    this.incidents.set(mapKey, {
      startedAtMs: nowMs,
      lastSeenMs: nowMs,
      spamFingerprint: isRepeat ? fingerprint : null,
      followUpCount: 0,
      cleanupInProgress: false,
      warned: true,
      removed: false,
    });

    const toDelete = isRepeat ? identical : next;

    return {
      isSpam: true,
      shouldWarn: true,
      shouldRemoveImmediately: false,
      reason: isRepeat ? 'repeat' : 'burst',
      messagesToDelete: toDelete,
    };
  }

  public clear(groupJid: string, memberJid?: string): void {
    if (memberJid) {
      const k = this.keyOf(groupJid, memberJid);
      this.history.delete(k);
      this.incidents.delete(k);
      return;
    }
    const prefix = `${groupJid}::`;
    for (const key of this.history.keys()) {
      if (key.startsWith(prefix)) this.history.delete(key);
    }
    for (const key of this.incidents.keys()) {
      if (key.startsWith(prefix)) this.incidents.delete(key);
    }
  }
}

export function formatGroupAge(creationUnixSeconds?: number | null): string {
  if (!creationUnixSeconds || !Number.isFinite(creationUnixSeconds) || creationUnixSeconds <= 0) {
    return 'Unknown';
  }
  const diffMs = Math.max(0, Date.now() - creationUnixSeconds * 1000);
  const days = Math.floor(diffMs / 86_400_000);
  if (days < 1) return 'Today';
  if (days < 30) return `${days}d`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months}mo ${days % 30}d`;
  const years = Math.floor(days / 365);
  const remMonths = Math.floor((days % 365) / 30);
  return remMonths > 0 ? `${years}y ${remMonths}mo` : `${years}y`;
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
  | { kind: 'groupinfo'; full?: boolean }
  | { kind: 'profile'; full?: boolean }
  | { kind: 'profile_groups' }
  | { kind: 'profile_group_item'; index: number; full?: boolean }
  | { kind: 'pin'; durationSeconds: number }
  | { kind: 'del'; count: number }
  | { kind: 'admins' }
  | { kind: 'kick' }
  | { kind: 'add'; phone: string }
  | { kind: 'promote' }
  | { kind: 'demote' }
  | { kind: 'lock' }
  | { kind: 'unlock' }
  | {
      kind: 'toggle_security';
      feature:
        | 'antilink'
        | 'antispam'
        | 'antibot'
        | 'antistatus'
        | 'antidelete'
        | 'antiedit'
        | 'autowelcome'
        | 'autogoodbye'
        | 'autoon'
        | 'mute';
      enabled: boolean;
    }
  | { kind: 'warnlimit'; limit: number }
  | { kind: 'mute'; rawArgs: string }
  | { kind: 'unmute'; rawArgs: string }
  | { kind: 'muted' }
  | { kind: 'anti_status' }
  | { kind: 'warn'; reason: string }
  | { kind: 'warns' }
  | { kind: 'clearwarns' }
  | { kind: 'resetwarns' }
  | { kind: 'spam'; message: string; count: number }
  | { kind: 'stop_spam' }
  | {
      kind: 'toggle_setting';
      setting:
        | 'autoreact'
        | 'autoreact_global'
        | 'channelreact'
        | 'autoreply'
        | 'autostatus'
        | 'statuslike'
        | 'autoviewonce'
        | 'greetings'
        | 'fakeonline'
        | 'typing'
        | 'newyear';
      enabled: boolean;
    }
  | { kind: 'fakeonline_status' }
  | { kind: 'typing_status' }
  | { kind: 'newyear_status' }
  | { kind: 'newyear_reset' }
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
    case '.website':
      return { kind: 'share' };
    case '.plan':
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
    case '.groupinfo': {
      const arg = rest.toLowerCase();
      return arg === 'full' || arg === 'report' || arg === 'deep'
        ? { kind: 'groupinfo', full: true }
        : { kind: 'groupinfo' };
    }
    case '.groupreport':
      return { kind: 'groupinfo', full: true };
    case '.profile': {
      const rawTokens = rest.split(/\s+/).filter(Boolean);
      const tokens = rawTokens.map((t) => t.toLowerCase());
      if (tokens[0] === 'group' || tokens[0] === 'groups') {
        if (tokens[1] && /^\d+$/.test(tokens[1])) {
          const num = Number.parseInt(tokens[1], 10);
          if (Number.isFinite(num) && num >= 1) {
            const isFull = tokens.slice(2).some((t) => t === 'full' || t === 'report' || t === 'deep');
            return isFull
              ? { kind: 'profile_group_item', index: num, full: true }
              : { kind: 'profile_group_item', index: num };
          }
        }
        return { kind: 'profile_groups' };
      }
      const isFull = tokens.some((t) => t === 'full' || t === 'report' || t === 'deep');
      return isFull ? { kind: 'profile', full: true } : { kind: 'profile' };
    }
    case '.profilereport':
      return { kind: 'profile', full: true };
    case '.pin': {
      const arg = rest.toLowerCase();
      if (arg === '24h' || arg === '1d') return { kind: 'pin', durationSeconds: 86400 };
      if (arg === '30d') return { kind: 'pin', durationSeconds: 2592000 };
      return { kind: 'pin', durationSeconds: 604800 };
    }
    case '.del':
    case '.delete': {
      const n = Number.parseInt(parts[1] || '1', 10);
      return { kind: 'del', count: Number.isFinite(n) && n > 0 ? Math.min(n, 100) : 1 };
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
    case '.close':
      return { kind: 'lock' };
    case '.unlock':
    case '.open':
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
    case '.antispam': {
      const arg = rest.toLowerCase();
      if (arg === 'on' || arg === 'off') {
        return { kind: 'toggle_security', feature: 'antispam', enabled: arg === 'on' };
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
    case '.antidelete': {
      const arg = rest.toLowerCase();
      if (arg === 'on' || arg === 'off') {
        return { kind: 'toggle_security', feature: 'antidelete', enabled: arg === 'on' };
      }
      return { kind: 'anti_status' };
    }
    case '.antiedit': {
      const arg = rest.toLowerCase();
      if (arg === 'on' || arg === 'off') {
        return { kind: 'toggle_security', feature: 'antiedit', enabled: arg === 'on' };
      }
      return { kind: 'anti_status' };
    }
    case '.warnlimit': {
      const n = Number.parseInt(parts[1] || '', 10);
      if (Number.isFinite(n) && n >= 1 && n <= 20) {
        return { kind: 'warnlimit', limit: n };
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
    case '.autoreact':
    case '.react': {
      const subParts = rest.toLowerCase().split(/\s+/).filter(Boolean);
      if (subParts[0] === 'global' && (subParts[1] === 'on' || subParts[1] === 'off')) {
        return { kind: 'toggle_setting', setting: 'autoreact_global', enabled: subParts[1] === 'on' };
      }
      if (subParts[0] === 'on' || subParts[0] === 'off') {
        return { kind: 'toggle_setting', setting: 'autoreact', enabled: subParts[0] === 'on' };
      }
      return null;
    }
    case '.globalreact': {
      const arg = rest.toLowerCase();
      if (arg === 'on' || arg === 'off') {
        return { kind: 'toggle_setting', setting: 'autoreact_global', enabled: arg === 'on' };
      }
      return null;
    }
    case '.channelreact':
    case '.autoreactchannel':
    case '.channelautoreact': {
      const arg = rest.toLowerCase();
      if (arg === 'on' || arg === 'off') {
        return { kind: 'toggle_setting', setting: 'channelreact', enabled: arg === 'on' };
      }
      return null;
    }
    case '.channel': {
      const subParts = rest.toLowerCase().split(/\s+/).filter(Boolean);
      if (subParts[0] === 'react' && (subParts[1] === 'on' || subParts[1] === 'off')) {
        return { kind: 'toggle_setting', setting: 'channelreact', enabled: subParts[1] === 'on' };
      }
      return null;
    }
    case '.autoreply': {
      const arg = rest.toLowerCase();
      if (arg === 'on' || arg === 'off') {
        return { kind: 'toggle_setting', setting: 'autoreply', enabled: arg === 'on' };
      }
      return null;
    }
    case '.autostatus':
    case '.statusview': {
      const arg = rest.toLowerCase();
      if (arg === 'on' || arg === 'off') {
        return { kind: 'toggle_setting', setting: 'autostatus', enabled: arg === 'on' };
      }
      return null;
    }
    case '.statuslike': {
      const arg = rest.toLowerCase();
      if (arg === 'on' || arg === 'off') {
        return { kind: 'toggle_setting', setting: 'statuslike', enabled: arg === 'on' };
      }
      return null;
    }
    case '.autoviewonce':
    case '.autovv': {
      const arg = rest.toLowerCase();
      if (arg === 'on' || arg === 'off') {
        return { kind: 'toggle_setting', setting: 'autoviewonce', enabled: arg === 'on' };
      }
      return null;
    }
    case '.greetings':
    case '.autogreetings': {
      const arg = rest.toLowerCase();
      if (arg === 'on' || arg === 'off') {
        return { kind: 'toggle_setting', setting: 'greetings', enabled: arg === 'on' };
      }
      return null;
    }
    case '.fakeonline': {
      const arg = rest.toLowerCase();
      if (arg === 'on' || arg === 'off') {
        return { kind: 'toggle_setting', setting: 'fakeonline', enabled: arg === 'on' };
      }
      if (!arg || arg === 'status') {
        return { kind: 'fakeonline_status' };
      }
      return null;
    }
    case '.fake': {
      const subParts = rest.toLowerCase().split(/\s+/).filter(Boolean);
      if (subParts[0] === 'online') {
        if (subParts[1] === 'on' || subParts[1] === 'off') {
          return { kind: 'toggle_setting', setting: 'fakeonline', enabled: subParts[1] === 'on' };
        }
        if (!subParts[1] || subParts[1] === 'status') {
          return { kind: 'fakeonline_status' };
        }
      }
      return null;
    }
    case '.typing':
    case '.faketyping': {
      const arg = rest.toLowerCase();
      if (arg === 'on' || arg === 'off') {
        return { kind: 'toggle_setting', setting: 'typing', enabled: arg === 'on' };
      }
      if (!arg || arg === 'status') {
        return { kind: 'typing_status' };
      }
      return null;
    }
    case '.newyear':
    case '.wish':
    case '.hny':
    case '.autowish': {
      const arg = rest.toLowerCase();
      if (arg === 'on' || arg === 'off') {
        return { kind: 'toggle_setting', setting: 'newyear', enabled: arg === 'on' };
      }
      if (!arg || arg === 'status') {
        return { kind: 'newyear_status' };
      }
      if (arg === 'reset' || arg === 'clear') {
        return { kind: 'newyear_reset' };
      }
      return null;
    }
    case '.mute': {
      const arg = rest.toLowerCase();
      if (arg === 'on' || arg === 'off') {
        return { kind: 'toggle_security', feature: 'mute', enabled: arg === 'on' };
      }
      return { kind: 'mute', rawArgs: rest };
    }
    case '.unmute':
      return { kind: 'unmute', rawArgs: rest };
    case '.muted':
    case '.mutelist':
      return { kind: 'muted' };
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
