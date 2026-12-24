export type GreetingAction = 'join' | 'leave';

export interface GroupGreetingClaim {
  groupJid: string;
  adminJid: string;
  adminName: string;
  claimedAt: string;
  updatedAt: string;
}

export interface GroupGreetingSettings {
  enabled: boolean;
  welcomeEnabled: boolean;
  goodbyeEnabled: boolean;
  welcomeTemplate: string;
  goodbyeTemplate: string;
  bulkWelcomeTemplate: string;
  bulkGoodbyeTemplate: string;
  /** Window in seconds to combine multiple joins/leaves into one short bulk message. */
  batchWindowSeconds: number;
}

export interface GroupGreetingsConfig {
  /** Global master switch for welcome/goodbye messages across admin groups. */
  masterEnabled: boolean;
  /** Per-group settings (only allowed where connected user is Admin/Owner). */
  groups: Record<string, GroupGreetingSettings>;
  /**
   * Single-admin claim registry keyed by groupJid.
   * Structured identically to the future Firebase Firestore collection
   * `groupGreetingClaims/{groupJid}` so multi-admin sync plugs in cleanly.
   */
  claims: Record<string, GroupGreetingClaim>;
}

export interface GreetingLogEntry {
  id: string;
  timestamp: string;
  groupJid: string;
  groupName: string;
  action: GreetingAction;
  mode: 'single' | 'bulk';
  source: 'live' | 'catchup_24h';
  participants: Array<{ jid: string; displayName: string }>;
  messagePreview: string;
  status: 'sent' | 'skipped' | 'error';
  detail?: string;
}

export interface PendingGreetingEvent {
  groupJid: string;
  action: GreetingAction;
  participantJid: string;
  displayName: string;
  timestampMs: number;
  source: 'live' | 'catchup_24h';
}

export interface GreetingBatchPlan {
  groupJid: string;
  action: GreetingAction;
  mode: 'single' | 'bulk';
  source: 'live' | 'catchup_24h';
  participants: Array<{ jid: string; displayName: string }>;
  mentions: string[];
  text: string;
  eventKeys: string[];
}

export interface GreetingSyncLedgerEntry {
  key: string;
  timestampMs: number;
}

export const DAY_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_GREETING_EVENT_BUCKET_MS = 60 * 1000;
export const DEFAULT_GREETING_DEDUPE_COOLDOWN_MS = 90 * 1000;
export const DEFAULT_BATCH_WINDOW_SECONDS = 10;
export const MIN_BATCH_WINDOW_SECONDS = 5;
export const MAX_BATCH_WINDOW_SECONDS = 600;

export const DEFAULT_WELCOME_TEMPLATE = 'Welcome {mentions} to *{group}*! 👋';
export const DEFAULT_BULK_WELCOME_TEMPLATE =
  'Welcome {count} new members to *{group}*: {mentions} 👋';
export const DEFAULT_GOODBYE_TEMPLATE = 'Goodbye {mentions}, take care! 👋';
export const DEFAULT_BULK_GOODBYE_TEMPLATE =
  '{count} members left *{group}*: {mentions}. Take care! 👋';

export function createDefaultGroupGreetingSettings(
  overrides?: Partial<GroupGreetingSettings>
): GroupGreetingSettings {
  return {
    enabled: false,
    welcomeEnabled: true,
    goodbyeEnabled: true,
    welcomeTemplate: DEFAULT_WELCOME_TEMPLATE,
    goodbyeTemplate: DEFAULT_GOODBYE_TEMPLATE,
    bulkWelcomeTemplate: DEFAULT_BULK_WELCOME_TEMPLATE,
    bulkGoodbyeTemplate: DEFAULT_BULK_GOODBYE_TEMPLATE,
    batchWindowSeconds: DEFAULT_BATCH_WINDOW_SECONDS,
    ...overrides,
  };
}

export const DEFAULT_GROUP_GREETINGS_CONFIG: GroupGreetingsConfig = {
  masterEnabled: true,
  groups: {},
  claims: {},
};

export function clampBatchWindowSeconds(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return DEFAULT_BATCH_WINDOW_SECONDS;
  return Math.max(MIN_BATCH_WINDOW_SECONDS, Math.min(MAX_BATCH_WINDOW_SECONDS, Math.round(num)));
}

export function sanitizeGroupGreetingSettings(
  raw: Partial<GroupGreetingSettings> | null | undefined,
  base?: GroupGreetingSettings
): GroupGreetingSettings {
  const fallback = base ?? createDefaultGroupGreetingSettings();
  const cleanText = (val: unknown, fb: string, maxLen = 320): string => {
    if (typeof val !== 'string') return fb;
    const trimmed = val.trim();
    return trimmed ? trimmed.slice(0, maxLen) : fb;
  };
  return {
    enabled: typeof raw?.enabled === 'boolean' ? raw.enabled : fallback.enabled,
    welcomeEnabled:
      typeof raw?.welcomeEnabled === 'boolean' ? raw.welcomeEnabled : fallback.welcomeEnabled,
    goodbyeEnabled:
      typeof raw?.goodbyeEnabled === 'boolean' ? raw.goodbyeEnabled : fallback.goodbyeEnabled,
    welcomeTemplate: cleanText(raw?.welcomeTemplate, fallback.welcomeTemplate),
    goodbyeTemplate: cleanText(raw?.goodbyeTemplate, fallback.goodbyeTemplate),
    bulkWelcomeTemplate: cleanText(raw?.bulkWelcomeTemplate, fallback.bulkWelcomeTemplate),
    bulkGoodbyeTemplate: cleanText(raw?.bulkGoodbyeTemplate, fallback.bulkGoodbyeTemplate),
    batchWindowSeconds:
      raw?.batchWindowSeconds !== undefined
        ? clampBatchWindowSeconds(raw.batchWindowSeconds)
        : fallback.batchWindowSeconds,
  };
}

export function sanitizeGroupGreetingsConfig(
  raw: Partial<GroupGreetingsConfig> | null | undefined
): GroupGreetingsConfig {
  const groups: Record<string, GroupGreetingSettings> = {};
  if (raw?.groups && typeof raw.groups === 'object') {
    for (const [jid, val] of Object.entries(raw.groups)) {
      if (!jid.endsWith('@g.us') || !val || typeof val !== 'object') continue;
      groups[jid] = sanitizeGroupGreetingSettings(val as Partial<GroupGreetingSettings>);
    }
  }
  const claims: Record<string, GroupGreetingClaim> = {};
  if (raw?.claims && typeof raw.claims === 'object') {
    for (const [jid, val] of Object.entries(raw.claims)) {
      if (!jid.endsWith('@g.us') || !val || typeof val !== 'object') continue;
      const entry = val as Partial<GroupGreetingClaim>;
      if (typeof entry.adminJid === 'string' && entry.adminJid.trim()) {
        claims[jid] = {
          groupJid: jid,
          adminJid: entry.adminJid.trim(),
          adminName:
            typeof entry.adminName === 'string' && entry.adminName.trim()
              ? entry.adminName.trim().slice(0, 80)
              : entry.adminJid.split('@')[0] || 'Admin',
          claimedAt:
            typeof entry.claimedAt === 'string' ? entry.claimedAt : new Date().toISOString(),
          updatedAt:
            typeof entry.updatedAt === 'string' ? entry.updatedAt : new Date().toISOString(),
        };
      }
    }
  }
  return {
    masterEnabled: typeof raw?.masterEnabled === 'boolean' ? raw.masterEnabled : true,
    groups,
    claims,
  };
}

export function normalizeAdminJid(jid: string | null | undefined): string {
  if (!jid) return '';
  return jid.trim().toLowerCase().replace(/:\d+@/, '@');
}

/**
 * Checks whether the connected account is allowed to enable/send greetings for a group.
 * Rules:
 *  1. Must be an admin/owner in that group (members can NEVER send greetings).
 *  2. If another admin already holds the active claim, return blocked with claimant info.
 */
export function evaluateGreetingAdminAccess(params: {
  groupJid: string;
  isAdmin: boolean;
  connectedAdminJid: string;
  existingClaim?: GroupGreetingClaim | null;
}): {
  allowed: boolean;
  reason?: string;
  claimedByOther?: GroupGreetingClaim;
} {
  if (!params.isAdmin) {
    return {
      allowed: false,
      reason: 'Only group admins can turn on Welcome/Goodbye messages.',
    };
  }
  const me = normalizeAdminJid(params.connectedAdminJid);
  if (!me) {
    return {
      allowed: false,
      reason: 'Connect your WhatsApp account first.',
    };
  }
  if (params.existingClaim) {
    const holder = normalizeAdminJid(params.existingClaim.adminJid);
    if (holder && holder !== me) {
      return {
        allowed: false,
        claimedByOther: params.existingClaim,
        reason: `Already turned ON by admin ${params.existingClaim.adminName}. Only one admin handles greetings per group.`,
      };
    }
  }
  return { allowed: true };
}

/**
 * Deterministic multi-admin election for future Firebase cross-admin sync:
 * if 2–10 admins somehow claim the same group at once, the earliest `claimedAt`
 * wins, with normalized JID lexicographical order breaking ties.
 */
export function electGroupGreetingAdmin(
  claims: GroupGreetingClaim[]
): GroupGreetingClaim | null {
  if (claims.length === 0) return null;
  const sorted = [...claims].sort((a, b) => {
    const tA = Date.parse(a.claimedAt) || 0;
    const tB = Date.parse(b.claimedAt) || 0;
    if (tA !== tB) return tA - tB;
    return normalizeAdminJid(a.adminJid).localeCompare(normalizeAdminJid(b.adminJid));
  });
  return sorted[0] ?? null;
}

export function isGroupGreetingFullyEnabled(params: {
  masterEnabled: boolean;
  isAdmin: boolean;
  settings?: Partial<GroupGreetingSettings> | null;
  action?: GreetingAction;
}): boolean {
  if (!params.masterEnabled || !params.isAdmin) return false;
  if (!params.settings?.enabled) return false;
  if (params.action === 'join') return Boolean(params.settings.welcomeEnabled);
  if (params.action === 'leave') return Boolean(params.settings.goodbyeEnabled);
  return Boolean(params.settings.welcomeEnabled || params.settings.goodbyeEnabled);
}

export function buildGreetingEventKey(params: {
  groupJid: string;
  action: GreetingAction;
  participantJid: string;
  bucketMs?: number;
}): string {
  // Bucket to 1-minute windows tied to the actual event timestamp so fast rejoins/leaves
  // are never silently suppressed for 15 minutes while reconnect duplicates stay blocked.
  const bucket = Math.floor((params.bucketMs ?? Date.now()) / DEFAULT_GREETING_EVENT_BUCKET_MS);
  return `${params.groupJid}::${params.action}::${normalizeAdminJid(params.participantJid)}::${bucket}`;
}

export function isParticipantRecentlyGreeted(params: {
  ledger: GreetingSyncLedgerEntry[];
  groupJid: string;
  action: GreetingAction;
  participantJid: string;
  nowMs?: number;
  cooldownMs?: number;
}): boolean {
  const now = params.nowMs ?? Date.now();
  const windowMs = params.cooldownMs ?? DEFAULT_GREETING_DEDUPE_COOLDOWN_MS;
  const prefix = `${params.groupJid}::${params.action}::${normalizeAdminJid(params.participantJid)}::`;
  return params.ledger.some(
    (entry) =>
      entry.key.startsWith(prefix) &&
      now >= entry.timestampMs &&
      now - entry.timestampMs < windowMs
  );
}

export function pruneGreetingLedger(
  ledger: GreetingSyncLedgerEntry[],
  nowMs: number = Date.now(),
  maxAgeMs: number = DAY_MS
): GreetingSyncLedgerEntry[] {
  const cutoff = nowMs - maxAgeMs;
  return ledger.filter((entry) => entry.timestampMs >= cutoff).slice(-2000);
}

function formatMentionToken(jid: string, displayName: string): string {
  const numPart = jid.split('@')[0]?.split(':')[0]?.replace(/\D/g, '') ?? '';
  if (numPart && jid.endsWith('@s.whatsapp.net')) {
    return `@${numPart}`;
  }
  const clean = displayName.trim().replace(/^@+/, '').replace(/\s+/g, '_');
  if (clean) return `@${clean}`;
  return numPart ? `@${numPart}` : '@member';
}

function joinFormattedNames(tokens: string[]): string {
  if (tokens.length === 0) return '';
  if (tokens.length === 1) return tokens[0];
  if (tokens.length === 2) return `${tokens[0]} and ${tokens[1]}`;
  return `${tokens.slice(0, -1).join(', ')}, and ${tokens[tokens.length - 1]}`;
}

export function formatGreetingBatchMessage(params: {
  settings: GroupGreetingSettings;
  groupName: string;
  action: GreetingAction;
  participants: Array<{ jid: string; displayName: string }>;
}): { text: string; mentions: string[] } {
  const uniqueMap = new Map<string, { jid: string; displayName: string }>();
  for (const p of params.participants) {
    const key = normalizeAdminJid(p.jid);
    if (!key || uniqueMap.has(key)) continue;
    uniqueMap.set(key, p);
  }
  const unique = Array.from(uniqueMap.values());
  const isBulk = unique.length > 1;
  const template =
    params.action === 'join'
      ? isBulk
        ? params.settings.bulkWelcomeTemplate
        : params.settings.welcomeTemplate
      : isBulk
      ? params.settings.bulkGoodbyeTemplate
      : params.settings.goodbyeTemplate;

  const tokens = unique.map((p) => formatMentionToken(p.jid, p.displayName));
  const mentionsText = joinFormattedNames(tokens);
  const mentions = unique.map((p) => p.jid);

  const text = template
    .replace(/\{mentions\}/g, mentionsText)
    .replace(/\{user\}/g, mentionsText)
    .replace(/\{group\}/g, params.groupName || 'this group')
    .replace(/\{count\}/g, String(unique.length));

  return { text, mentions };
}

/**
 * Groups pending join/leave events into single (+1 / -1) or bulk (+2, +3... / -2, -3...)
 * greeting batches per group and action, based on `batchWindowSeconds`.
 */
export function buildGreetingBatchPlans(params: {
  events: PendingGreetingEvent[];
  settingsByGroup: Record<string, GroupGreetingSettings>;
  groupNames: Record<string, string>;
}): GreetingBatchPlan[] {
  const grouped = new Map<string, PendingGreetingEvent[]>();

  for (const event of params.events) {
    const key = `${event.groupJid}::${event.action}`;
    const list = grouped.get(key) ?? [];
    list.push(event);
    grouped.set(key, list);
  }

  const plans: GreetingBatchPlan[] = [];

  for (const events of grouped.values()) {
    const ordered = [...events].sort((a, b) => a.timestampMs - b.timestampMs);
    const first = ordered[0];
    if (!first) continue;
    const settings = params.settingsByGroup[first.groupJid] ?? createDefaultGroupGreetingSettings();
    const windowMs = clampBatchWindowSeconds(settings.batchWindowSeconds) * 1000;

    // Partition into time clusters so spaced-apart events stay single, close ones batch into bulk
    const clusters: PendingGreetingEvent[][] = [];
    for (const evt of ordered) {
      const current = clusters[clusters.length - 1];
      if (!current) {
        clusters.push([evt]);
        continue;
      }
      const prev = current[current.length - 1];
      if (evt.timestampMs - prev.timestampMs <= windowMs) {
        current.push(evt);
      } else {
        clusters.push([evt]);
      }
    }

    for (const cluster of clusters) {
      const unique = new Map<string, PendingGreetingEvent>();
      for (const evt of cluster) {
        const key = normalizeAdminJid(evt.participantJid);
        if (!key || unique.has(key)) continue;
        unique.set(key, evt);
      }
      const deduped = Array.from(unique.values());
      if (deduped.length === 0) continue;

      const participants = deduped.map((e) => ({
        jid: e.participantJid,
        displayName: e.displayName,
      }));
      const source: 'live' | 'catchup_24h' = deduped.some((e) => e.source === 'catchup_24h')
        ? 'catchup_24h'
        : 'live';
      const formatted = formatGreetingBatchMessage({
        settings,
        groupName: params.groupNames[first.groupJid] || first.groupJid,
        action: first.action,
        participants,
      });

      plans.push({
        groupJid: first.groupJid,
        action: first.action,
        mode: deduped.length > 1 ? 'bulk' : 'single',
        source,
        participants,
        mentions: formatted.mentions,
        text: formatted.text,
        eventKeys: deduped.map((e) =>
          buildGreetingEventKey({
            groupJid: e.groupJid,
            action: e.action,
            participantJid: e.participantJid,
            bucketMs: e.timestampMs,
          })
        ),
      });
    }
  }

  return plans;
}

/**
 * Compares previous saved group member list against current live list to catch
 * joins (+N) and leaves (-N) that happened while the bot was offline.
 * If no previous snapshot exists for a group, returns empty diffs (baseline first!).
 */
export function diffGroupParticipants(params: {
  previousJids: string[] | undefined;
  currentJids: string[];
}): { joined: string[]; left: string[]; hasBaseline: boolean } {
  if (!params.previousJids || params.previousJids.length === 0) {
    return { joined: [], left: [], hasBaseline: false };
  }
  const prevMap = new Map<string, string>();
  for (const jid of params.previousJids) {
    const key = normalizeAdminJid(jid);
    if (key) prevMap.set(key, jid);
  }
  const currMap = new Map<string, string>();
  for (const jid of params.currentJids) {
    const key = normalizeAdminJid(jid);
    if (key) currMap.set(key, jid);
  }

  const joined: string[] = [];
  for (const [key, jid] of currMap.entries()) {
    if (!prevMap.has(key)) joined.push(jid);
  }

  const left: string[] = [];
  for (const [key, jid] of prevMap.entries()) {
    if (!currMap.has(key)) left.push(jid);
  }

  return { joined, left, hasBaseline: true };
}
