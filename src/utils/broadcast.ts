export const BROADCAST_MAX_RECIPIENTS = 600;
export const BROADCAST_INTERVAL_MS = 2_000;
export const BROADCAST_MAX_SEND_MS = 25 * 60_000;
/** Exact 5 min 1 sec rest buffer between broadcasts (after finish/yield and before next schedule). */
export const BROADCAST_COOLDOWN_MS = 5 * 60_000 + 1_000;
/** Option A spacing: schedules must be at least 30 minutes apart on both sides. */
export const BROADCAST_SLOT_GAP_MS = 30 * 60_000;
export const BROADCAST_LOCK_BEFORE_MS = 10_000;
export const BROADCAST_MAX_AHEAD_MS = 30 * 24 * 60 * 60_000;
export const BROADCAST_MIN_AHEAD_MS = 60_000;
export const BROADCAST_OFFLINE_EXPIRE_MS = 6 * 60 * 60_000;
export const BROADCAST_MAX_MESSAGE_LEN = 3_500;
export const BROADCAST_MAX_TITLE_LEN = 80;
export const BROADCAST_MAX_SCHEDULES_PER_USER = 25;
export const BROADCAST_MAX_VARIANTS = 4;

/** Smart disconnect / overdue reminders across the 6-hour pause window (first waits 25s to ignore tiny blips). */
export const BROADCAST_REMINDER_MARKS_MS = [
  25_000,
  30 * 60_000,
  2 * 60 * 60_000,
  5 * 60 * 60_000,
] as const;

export type BroadcastStatus =
  | 'scheduled'
  | 'preparing'
  | 'sending'
  | 'paused'
  | 'completed'
  | 'expired';

export type BroadcastPauseReason =
  | 'manual'
  | 'disconnected'
  | 'yielded'
  | 'missed_window'
  | 'server_restart'
  | null;

export interface BroadcastRecipientItem {
  jid: string;
  kind: 'direct' | 'group';
  name: string;
  subtitle?: string;
}

export interface BroadcastSkippedItem {
  jid: string;
  name: string;
  kind: 'direct' | 'group';
  reason: string;
}

export interface BroadcastAudienceDirect {
  jid: string;
  name: string;
  phone: string;
  hasChatted: boolean;
  lastChatAt?: number;
  /** undefined = not fetched yet, null = confirmed no photo / hidden, string = preview thumbnail URL */
  avatarUrl?: string | null;
}

export interface BroadcastAudienceGroup {
  jid: string;
  subject: string;
  participantCount: number;
  isAdmin: boolean;
  announce: boolean;
  pictureUrl?: string | null;
}

export interface BroadcastAudienceSnapshot {
  directChats: BroadcastAudienceDirect[];
  groups: BroadcastAudienceGroup[];
  fetchedAt: string;
  connected: boolean;
}

export interface StoredDirectUser {
  key: string;
  jid: string;
  /** Saved contact name (never overwritten with empty). */
  name?: string;
  /** Username or WhatsApp display/push name. */
  username?: string;
  /** Phone number formatted with leading + (e.g. +2348012345678). */
  phone?: string;
  /** Latest known 1-on-1 chat timestamp in ms (only moves forward). */
  lastChatAt: number;
  /** First time this user was recorded (never erased). */
  firstSeenAt: number;
}

export interface BroadcastDirectChatsPage {
  directChats: BroadcastAudienceDirect[];
  total: number;
  offset: number;
  limit: number;
  hasMore: boolean;
  fetchedAt: string;
  connected: boolean;
}

export interface BroadcastAvatarsResponse {
  avatars: Record<string, string | null>;
}

export const BROADCAST_CHAT_PAGE_SIZE = 25;
export const BROADCAST_AVATAR_BATCH_SIZE = 5;

export function getBroadcastInitials(name?: string | null, fallback?: string | null): string {
  const source = (name || fallback || '').trim();
  if (!source) return '?';
  if (/^\+?\d[\d\s-]{5,}$/.test(source)) {
    const digits = source.replace(/\D/g, '');
    return digits.slice(-2) || '#';
  }
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] || ''}${parts[parts.length - 1][0] || ''}`.toUpperCase();
}

export interface BroadcastRecord {
  id: string;
  ownerUid: string;
  title: string;
  message: string;
  /** Optional shuffled variations sent ONLY to 1-on-1 chats. */
  directTemplates?: string[];
  /** Optional shuffled variations sent ONLY to WhatsApp groups. */
  groupTemplates?: string[];
  directRecipients: BroadcastRecipientItem[];
  groupRecipients: BroadcastRecipientItem[];
  totalSelected: number;
  status: BroadcastStatus;
  pauseReason: BroadcastPauseReason;
  scheduledAt: string | null;
  startedAt: string | null;
  activeSendStartedAt: string | null;
  pausedAt: string | null;
  completedAt: string | null;
  cooldownUntil: string | null;
  offlineSinceAt: string | null;
  remindersSentCount: number;
  /** Prepared queue captured during the 10-second pre-send lock (strictly a subset of saved selection). */
  preparedQueue: BroadcastRecipientItem[];
  sentKeys: string[];
  failedItems: BroadcastSkippedItem[];
  skippedItems: BroadcastSkippedItem[];
  createdAt: string;
  updatedAt: string;
}

export interface BroadcastListResponse {
  broadcasts: BroadcastRecord[];
  activeBroadcastId: string | null;
  serverNowMs: number;
  limits: {
    maxRecipients: number;
    slotGapMinutes: number;
    maxSendMinutes: number;
    cooldownMinutes: number;
    maxAheadDays: number;
    lockBeforeSeconds: number;
  };
}

export function normalizeBroadcastKey(rawJid: string): string {
  const trimmed = String(rawJid || '').trim();
  if (!trimmed) return '';
  if (trimmed.endsWith('@g.us')) return trimmed.toLowerCase();
  const [userPart, domainPart] = trimmed.split('@');
  const cleanUser = (userPart || '').split(':')[0]?.trim() || '';
  if (!cleanUser) return '';
  const domain = (domainPart || 's.whatsapp.net').toLowerCase();
  if (domain === 's.whatsapp.net' || domain === 'c.us') {
    const digits = cleanUser.replace(/\D/g, '');
    return digits ? `${digits}@s.whatsapp.net` : '';
  }
  return `${cleanUser}@${domain}`;
}

/**
 * Strict 3-source display name priority (no verified or business badges):
 * 1) Saved contact name  2) Username / display name  3) Phone number
 */
export function resolveDirectUserDisplayName(params: {
  savedName?: string | null;
  username?: string | null;
  phone?: string | null;
  fallback?: string | null;
}): string {
  const saved = typeof params.savedName === 'string' ? params.savedName.trim() : '';
  if (saved) return saved;
  const user = typeof params.username === 'string' ? params.username.trim() : '';
  if (user) return user;
  const phone = typeof params.phone === 'string' ? params.phone.trim() : '';
  if (phone) return phone;
  return typeof params.fallback === 'string' ? params.fallback.trim() : '';
}

export function extractDirectUserPhone(jid?: string | null): string {
  const norm = normalizeBroadcastKey(String(jid || ''));
  if (!norm.endsWith('@s.whatsapp.net')) return '';
  const digits = norm.split('@')[0]?.replace(/\D/g, '') || '';
  return digits ? `+${digits}` : '';
}

export function getDirectUserKey(jid: string, phone?: string | null): string {
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits.length >= 6) return digits;
  const norm = normalizeBroadcastKey(jid);
  if (norm.endsWith('@s.whatsapp.net')) {
    const jidDigits = norm.split('@')[0]?.replace(/\D/g, '') || '';
    if (jidDigits.length >= 6) return jidDigits;
  }
  return norm;
}

/**
 * Append/merge helper for permanent MongoDB user storage:
 * - Never deletes or blanks out an existing name, username, or phone.
 * - Always upgrades @lid -> @s.whatsapp.net when phone-number JID is known.
 * - lastChatAt only moves forward; firstSeenAt preserves the earliest seen time.
 */
export function mergePermanentDirectUser(
  existing: StoredDirectUser | undefined,
  incoming: {
    jid: string;
    name?: string | null;
    username?: string | null;
    phone?: string | null;
    lastChatAt?: number;
    seenAt?: number;
  }
): StoredDirectUser | null {
  const normJid = normalizeBroadcastKey(incoming.jid);
  if (!normJid) return null;
  if (
    normJid.endsWith('@g.us') ||
    normJid.endsWith('@newsletter') ||
    normJid.endsWith('@broadcast') ||
    normJid === 'status@broadcast'
  ) {
    return null;
  }

  const incomingPhone =
    (typeof incoming.phone === 'string' ? incoming.phone.trim() : '') ||
    extractDirectUserPhone(normJid);
  const key = getDirectUserKey(normJid, incomingPhone || existing?.phone);
  if (!key) return null;

  const cleanName = typeof incoming.name === 'string' ? incoming.name.trim() : '';
  const cleanUsername = typeof incoming.username === 'string' ? incoming.username.trim() : '';
  const nextTs = Number(incoming.lastChatAt || 0) || 0;
  const nowFallback = Number(incoming.seenAt || 0) || Date.now();

  if (!existing) {
    return {
      key,
      jid: normJid,
      ...(cleanName ? { name: cleanName } : {}),
      ...(cleanUsername ? { username: cleanUsername } : {}),
      ...(incomingPhone ? { phone: incomingPhone } : {}),
      lastChatAt: nextTs > 0 ? nextTs : 0,
      firstSeenAt: nowFallback,
    };
  }

  const preferIncomingJid =
    normJid.endsWith('@s.whatsapp.net') && !existing.jid.endsWith('@s.whatsapp.net');
  const nextName = cleanName || existing.name;
  const nextUsername = cleanUsername || existing.username;
  const nextPhone = incomingPhone || existing.phone;
  const nextLastChatAt = Math.max(existing.lastChatAt || 0, nextTs);
  const nextFirstSeenAt =
    existing.firstSeenAt > 0
      ? Math.min(existing.firstSeenAt, nowFallback)
      : nowFallback;
  // Always upgrade an @lid key to canonical phone digits once known so duplicates collapse cleanly.
  const upgradedKey =
    key && !key.includes('@')
      ? key
      : existing.key && !existing.key.includes('@')
      ? existing.key
      : key || existing.key;

  return {
    key: upgradedKey,
    jid: preferIncomingJid ? normJid : existing.jid,
    ...(nextName ? { name: nextName } : {}),
    ...(nextUsername ? { username: nextUsername } : {}),
    ...(nextPhone ? { phone: nextPhone } : {}),
    lastChatAt: nextLastChatAt,
    firstSeenAt: nextFirstSeenAt,
  };
}

export function dedupeDirectContacts(
  items: BroadcastAudienceDirect[]
): BroadcastAudienceDirect[] {
  const seen = new Map<string, BroadcastAudienceDirect>();
  for (const item of items) {
    const key = item.phone
      ? item.phone.replace(/\D/g, '')
      : normalizeBroadcastKey(item.jid);
    if (!key) continue;
    const existing = seen.get(key);
    if (!existing) {
      seen.set(key, item);
      continue;
    }
    // Prefer @s.whatsapp.net JID, chatted entries, higher lastChatAt, and real names over placeholders
    const nextTs = item.lastChatAt ?? 0;
    const prevTs = existing.lastChatAt ?? 0;
    const preferNext =
      (item.jid.endsWith('@s.whatsapp.net') && !existing.jid.endsWith('@s.whatsapp.net')) ||
      (item.hasChatted && !existing.hasChatted) ||
      nextTs > prevTs ||
      (!existing.name && Boolean(item.name));
    const mergedAvatarUrl =
      item.avatarUrl || existing.avatarUrl || (item.avatarUrl === null || existing.avatarUrl === null ? null : undefined);
    if (preferNext) {
      seen.set(key, {
        ...item,
        name: item.name || existing.name,
        phone: item.phone || existing.phone,
        hasChatted: item.hasChatted || existing.hasChatted,
        lastChatAt: Math.max(nextTs, prevTs) || undefined,
        avatarUrl: mergedAvatarUrl,
      });
    } else if (mergedAvatarUrl !== existing.avatarUrl) {
      seen.set(key, { ...existing, avatarUrl: mergedAvatarUrl });
    }
  }
  return Array.from(seen.values()).sort((a, b) => {
    if (a.hasChatted !== b.hasChatted) return a.hasChatted ? -1 : 1;
    const tsDiff = (b.lastChatAt ?? 0) - (a.lastChatAt ?? 0);
    if (tsDiff !== 0) return tsDiff;
    return (a.name || a.phone || a.jid).localeCompare(b.name || b.phone || b.jid);
  });
}

export function getReservedBlockMs(b: BroadcastRecord): number | null {
  if (b.status === 'scheduled' || b.status === 'preparing') {
    if (!b.scheduledAt) return null;
    const ms = Date.parse(b.scheduledAt);
    return Number.isFinite(ms) ? ms : null;
  }
  if (b.status === 'sending') {
    const ms = Date.parse(b.startedAt || b.scheduledAt || '');
    return Number.isFinite(ms) ? ms : null;
  }
  return null;
}

export function validateBroadcastScheduleTime(params: {
  scheduledAtIso: string | null | undefined;
  existing: BroadcastRecord[];
  excludeId?: string | null;
  nowMs?: number;
}): { ok: true; scheduledMs: number; scheduledIso: string } | { ok: false; error: string } {
  const nowMs = params.nowMs ?? Date.now();
  const raw = String(params.scheduledAtIso || '').trim();
  if (!raw) {
    return { ok: false, error: 'Choose a valid date and time.' };
  }
  const scheduledMs = Date.parse(raw);
  if (!Number.isFinite(scheduledMs)) {
    return { ok: false, error: 'Invalid schedule date or time.' };
  }
  if (scheduledMs < nowMs + BROADCAST_MIN_AHEAD_MS) {
    return { ok: false, error: 'Schedule time must be at least 1 minute from now.' };
  }
  if (scheduledMs > nowMs + BROADCAST_MAX_AHEAD_MS) {
    return { ok: false, error: 'You can schedule up to 30 days (1 month) ahead.' };
  }

  for (const other of params.existing) {
    if (params.excludeId && other.id === params.excludeId) continue;
    // Completed broadcasts only block during their brief 5-minute cooldown window
    if (other.status === 'completed') {
      const cooldownMs = other.cooldownUntil ? Date.parse(other.cooldownUntil) : 0;
      if (Number.isFinite(cooldownMs) && scheduledMs < cooldownMs) {
        return {
          ok: false,
          error: `Please wait until ${formatWatShortTime(cooldownMs)} while the previous broadcast cools down.`,
        };
      }
      continue;
    }
    if (other.status === 'paused' || other.status === 'expired') continue;
    const otherMs = getReservedBlockMs(other);
    if (otherMs === null) continue;
    if (Math.abs(scheduledMs - otherMs) < BROADCAST_SLOT_GAP_MS) {
      const blockedStart = otherMs - BROADCAST_SLOT_GAP_MS + 60_000;
      const blockedEnd = otherMs + BROADCAST_SLOT_GAP_MS - 60_000;
      return {
        ok: false,
        error: `Conflicts with "${other.title}" (${formatWatShortTime(otherMs)}). Keep at least 30 minutes apart — avoid ${formatWatShortTime(blockedStart)} to ${formatWatShortTime(blockedEnd)}.`,
      };
    }
  }

  return { ok: true, scheduledMs, scheduledIso: new Date(scheduledMs).toISOString() };
}

export function findNextAvailableBroadcastSlot(params: {
  afterMs: number;
  existing: BroadcastRecord[];
  excludeId?: string | null;
  nowMs?: number;
}): string {
  const nowMs = params.nowMs ?? Date.now();
  // Round up to next clean minute
  let candidateMs = Math.max(
    Math.ceil(params.afterMs / 60_000) * 60_000,
    Math.ceil((nowMs + 2 * 60_000) / 60_000) * 60_000
  );
  const maxMs = nowMs + BROADCAST_MAX_AHEAD_MS;
  for (let i = 0; i < 1500 && candidateMs <= maxMs; i += 1) {
    const check = validateBroadcastScheduleTime({
      scheduledAtIso: new Date(candidateMs).toISOString(),
      existing: params.existing,
      excludeId: params.excludeId,
      nowMs,
    });
    if (check.ok) return check.scheduledIso;
    candidateMs += 5 * 60_000;
  }
  return new Date(Math.min(maxMs, nowMs + BROADCAST_SLOT_GAP_MS)).toISOString();
}

/**
 * Returns the latest active 5 min 1 sec rest buffer timestamp (in ms) across all
 * completed or paused broadcasts, or null if no rest buffer is currently active.
 */
export function getActiveRestBufferUntilMs(
  existing: BroadcastRecord[],
  nowMs = Date.now(),
  excludeId?: string | null
): number | null {
  let latest: number | null = null;
  for (const b of existing) {
    if (excludeId && b.id === excludeId) continue;
    if ((b.status === 'completed' || b.status === 'paused') && b.cooldownUntil) {
      const cdMs = Date.parse(b.cooldownUntil);
      if (Number.isFinite(cdMs) && cdMs > nowMs) {
        if (latest === null || cdMs > latest) latest = cdMs;
      }
    }
  }
  return latest;
}

/**
 * Suggests the next valid 30-min-spaced slot for a paused broadcast that cannot resume right now.
 */
export function getBestRescheduleSlot(params: {
  target: BroadcastRecord;
  existing: BroadcastRecord[];
  nowMs?: number;
}): { iso: string; label: string } {
  const nowMs = params.nowMs ?? Date.now();
  const restUntil = getActiveRestBufferUntilMs(params.existing, nowMs);
  const earliestMs = Math.max(
    nowMs + 2 * 60_000,
    restUntil !== null ? restUntil + 60_000 : 0
  );
  const iso = findNextAvailableBroadcastSlot({
    afterMs: earliestMs,
    existing: params.existing,
    excludeId: params.target.id,
    nowMs,
  });
  return { iso, label: formatWatShortTime(Date.parse(iso)) };
}

export function canSendBroadcastNow(params: {
  existing: BroadcastRecord[];
  excludeId?: string | null;
  estimatedDurationMs?: number;
  nowMs?: number;
}): { ok: true } | { ok: false; error: string } {
  const nowMs = params.nowMs ?? Date.now();
  const minClearWindowMs =
    typeof params.estimatedDurationMs === 'number' && params.estimatedDurationMs > 0
      ? params.estimatedDurationMs + BROADCAST_COOLDOWN_MS + BROADCAST_LOCK_BEFORE_MS
      : BROADCAST_SLOT_GAP_MS;

  for (const other of params.existing) {
    if (params.excludeId && other.id === params.excludeId) continue;
    if (other.status === 'preparing' || other.status === 'sending') {
      return {
        ok: false,
        error: `Wait for "${other.title}" to finish or pause it before starting another broadcast.`,
      };
    }
    if ((other.status === 'completed' || other.status === 'paused') && other.cooldownUntil) {
      const cdMs = Date.parse(other.cooldownUntil);
      if (Number.isFinite(cdMs) && nowMs < cdMs) {
        const secs = Math.max(1, Math.ceil((cdMs - nowMs) / 1000));
        const waitLabel =
          secs >= 60
            ? `${Math.floor(secs / 60)}m ${secs % 60}s`
            : `${secs}s`;
        return {
          ok: false,
          error: `Rest buffer active (${waitLabel} left) before starting another broadcast.`,
        };
      }
    }
    if (other.status === 'scheduled' && other.scheduledAt) {
      const ms = Date.parse(other.scheduledAt);
      if (Number.isFinite(ms) && ms >= nowMs - 60_000 && ms - nowMs < minClearWindowMs) {
        const mins = Math.max(1, Math.ceil((ms - nowMs) / 60_000));
        return {
          ok: false,
          error: `"${other.title}" is scheduled in ${mins} min. Wait until after it completes and rests 5 min.`,
        };
      }
    }
  }
  return { ok: true };
}

export function canResumeBroadcast(params: {
  target: BroadcastRecord;
  existing: BroadcastRecord[];
  nowMs?: number;
}): { ok: true } | { ok: false; error: string } {
  if (params.target.status !== 'paused') {
    return { ok: false, error: 'Only a paused broadcast can be resumed.' };
  }
  const nowMs = params.nowMs ?? Date.now();

  // Check if the paused broadcast itself is still in a yield rest buffer
  if (params.target.cooldownUntil) {
    const selfCdMs = Date.parse(params.target.cooldownUntil);
    if (Number.isFinite(selfCdMs) && nowMs < selfCdMs) {
      const secs = Math.max(1, Math.ceil((selfCdMs - nowMs) / 1000));
      const waitLabel =
        secs >= 60
          ? `${Math.floor(secs / 60)}m ${secs % 60}s`
          : `${secs}s`;
      return {
        ok: false,
        error: `Rest buffer active (${waitLabel} left) before resuming.`,
      };
    }
  }

  const totalPlanned =
    params.target.preparedQueue.length > 0
      ? params.target.preparedQueue.length
      : params.target.totalSelected;
  const remainingCount = Math.max(
    1,
    totalPlanned - params.target.sentKeys.length - params.target.failedItems.length
  );
  const estRemainingMs = estimateBroadcastDurationMs(remainingCount);
  const requiredWindowMs = estRemainingMs + BROADCAST_COOLDOWN_MS + BROADCAST_LOCK_BEFORE_MS;

  for (const other of params.existing) {
    if (other.id === params.target.id) continue;
    if (other.status === 'preparing' || other.status === 'sending') {
      return {
        ok: false,
        error: `Another broadcast ("${other.title}") is currently running. Resume unlocks after it finishes and rests 5 min.`,
      };
    }
    if ((other.status === 'completed' || other.status === 'paused') && other.cooldownUntil) {
      const cdMs = Date.parse(other.cooldownUntil);
      if (Number.isFinite(cdMs) && nowMs < cdMs) {
        const secs = Math.max(1, Math.ceil((cdMs - nowMs) / 1000));
        const waitLabel =
          secs >= 60
            ? `${Math.floor(secs / 60)}m ${secs % 60}s`
            : `${secs}s`;
        return {
          ok: false,
          error: `Rest buffer active (${waitLabel} left) after "${other.title}".`,
        };
      }
    }
    if (other.status === 'scheduled' && other.scheduledAt) {
      const ms = Date.parse(other.scheduledAt);
      if (Number.isFinite(ms) && ms >= nowMs - 60_000 && ms - nowMs < requiredWindowMs) {
        const minsLeft = Math.max(1, Math.ceil((ms - nowMs) / 60_000));
        return {
          ok: false,
          error: `"${other.title}" starts in ${minsLeft} min. Resume unlocks after it finishes and rests 5 min.`,
        };
      }
    }
  }
  return { ok: true };
}

export function isBroadcastLockedForEdit(
  b: Pick<BroadcastRecord, 'status' | 'scheduledAt'>,
  nowMs = Date.now()
): boolean {
  if (b.status === 'preparing' || b.status === 'sending' || b.status === 'completed' || b.status === 'expired') {
    return true;
  }
  if (b.status === 'scheduled' && b.scheduledAt) {
    const ms = Date.parse(b.scheduledAt);
    if (Number.isFinite(ms) && ms - nowMs <= BROADCAST_LOCK_BEFORE_MS) {
      return true;
    }
  }
  return false;
}

export function splitBroadcastRecipients(params: {
  direct: BroadcastRecipientItem[];
  groups: BroadcastRecipientItem[];
  maxPerBatch?: number;
}): {
  batch1Direct: BroadcastRecipientItem[];
  batch1Groups: BroadcastRecipientItem[];
  batch2Direct: BroadcastRecipientItem[];
  batch2Groups: BroadcastRecipientItem[];
} {
  const max = params.maxPerBatch ?? BROADCAST_MAX_RECIPIENTS;
  const batch1Direct: BroadcastRecipientItem[] = [];
  const batch1Groups: BroadcastRecipientItem[] = [];
  const batch2Direct: BroadcastRecipientItem[] = [];
  const batch2Groups: BroadcastRecipientItem[] = [];
  let used = 0;

  for (const item of params.direct) {
    if (used < max) {
      batch1Direct.push(item);
      used += 1;
    } else {
      batch2Direct.push(item);
    }
  }
  for (const item of params.groups) {
    if (used < max) {
      batch1Groups.push(item);
      used += 1;
    } else {
      batch2Groups.push(item);
    }
  }
  return { batch1Direct, batch1Groups, batch2Direct, batch2Groups };
}

export function renderBroadcastMessage(
  template: string,
  recipient: { kind: 'direct' | 'group'; name: string }
): string {
  const cleanName = recipient.name.trim();
  const safeDirectName =
    cleanName && !/^\+?\d{7,}$/.test(cleanName) ? cleanName.split(/\s+/)[0] || cleanName : 'there';
  const safeGroupName = cleanName || 'everyone';
  return template
    .replace(/\{name\}/gi, recipient.kind === 'direct' ? safeDirectName : safeGroupName)
    .replace(/\{group\}/gi, recipient.kind === 'group' ? safeGroupName : 'our chat');
}

export function estimateBroadcastDurationMs(totalRecipients: number): number {
  const count = Math.max(0, Math.floor(totalRecipients));
  if (count === 0) return 0;
  // 2s spacing + ~0.4s average dispatch overhead per recipient
  return Math.round(count * (BROADCAST_INTERVAL_MS + 400));
}

export function formatBroadcastDurationLabel(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  if (totalSec < 60) return `~${totalSec}s`;
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return secs > 0 ? `~${mins}m ${secs}s` : `~${mins}m`;
}

export function formatBroadcastCountdown(targetIso: string | null, nowMs = Date.now()): string {
  if (!targetIso) return '—';
  const targetMs = Date.parse(targetIso);
  if (!Number.isFinite(targetMs)) return '—';
  const diffMs = Math.max(0, targetMs - nowMs);
  const totalSec = Math.floor(diffMs / 1000);
  if (totalSec <= 0) return '0s';
  const days = Math.floor(totalSec / 86_400);
  const hrs = Math.floor((totalSec % 86_400) / 3_600);
  const mins = Math.floor((totalSec % 3_600) / 60);
  const secs = totalSec % 60;
  if (days > 0) return `${days}d ${hrs}h ${mins}m`;
  if (hrs > 0) return `${hrs}h ${mins}m ${secs}s`;
  if (mins > 0) return `${mins}m ${secs}s`;
  return `${secs}s`;
}

/** Formats a timestamp in Africa/Lagos (WAT, UTC+1) cleanly for conflict & reminder text. */
export function formatWatShortTime(ms: number): string {
  try {
    return new Intl.DateTimeFormat('en-NG', {
      timeZone: 'Africa/Lagos',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    }).format(new Date(ms));
  } catch {
    return new Date(ms).toISOString();
  }
}

/** Convert ISO UTC timestamp to WAT datetime-local input value (YYYY-MM-DDTHH:mm). */
export function isoToWatDateTimeInput(iso: string | null): string {
  const ms = iso ? Date.parse(iso) : Date.now() + 10 * 60_000;
  const safeMs = Number.isFinite(ms) ? ms : Date.now() + 10 * 60_000;
  // Nigeria is UTC+1 year-round (no DST)
  const wat = new Date(safeMs + 3_600_000);
  return wat.toISOString().slice(0, 16);
}

/** Convert WAT datetime-local input value (YYYY-MM-DDTHH:mm) to UTC ISO string. */
export function watDateTimeInputToIso(value: string): string | null {
  const trimmed = value.trim();
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})$/.exec(trimmed);
  if (!match) return null;
  const ms = Date.parse(`${match[1]}T${match[2]}:00+01:00`);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString();
}

export function sanitizeBroadcastTemplates(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim().slice(0, BROADCAST_MAX_MESSAGE_LEN);
    if (!trimmed) continue;
    out.push(trimmed);
    if (out.length >= BROADCAST_MAX_VARIANTS) break;
  }
  return out;
}

export function getEffectiveTemplates(
  record: Pick<BroadcastRecord, 'message' | 'directTemplates' | 'groupTemplates'>,
  kind: 'direct' | 'group'
): string[] {
  const specific =
    kind === 'direct'
      ? sanitizeBroadcastTemplates(record.directTemplates)
      : sanitizeBroadcastTemplates(record.groupTemplates);
  if (specific.length > 0) return specific;
  const fallback = typeof record.message === 'string' ? record.message.trim() : '';
  return fallback ? [fallback] : [];
}

function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Picks a message variation strictly from the matching audience list (1-on-1 vs Group)
 * and cycles through a seeded shuffle order so consecutive recipients get natural variety.
 */
export function pickBroadcastTemplateVariant(params: {
  record: Pick<BroadcastRecord, 'message' | 'directTemplates' | 'groupTemplates'>;
  kind: 'direct' | 'group';
  index: number;
  seed?: string;
}): { template: string; variantIndex: number; variantCount: number } {
  const variants = getEffectiveTemplates(params.record, params.kind);
  if (variants.length === 0) {
    return { template: '', variantIndex: 0, variantCount: 0 };
  }
  if (variants.length === 1) {
    return { template: variants[0], variantIndex: 0, variantCount: 1 };
  }
  const n = variants.length;
  const safeIdx = Math.max(0, Math.floor(params.index));
  const cycle = Math.floor(safeIdx / n);
  const posInCycle = safeIdx % n;
  const order = Array.from({ length: n }, (_, i) => i);
  let state = hashSeed(`${params.seed || ''}:${params.kind}:${cycle}`);
  for (let i = n - 1; i > 0; i -= 1) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const j = state % (i + 1);
    const tmp = order[i];
    order[i] = order[j];
    order[j] = tmp;
  }
  const chosenIdx = order[posInCycle];
  return {
    template: variants[chosenIdx],
    variantIndex: chosenIdx,
    variantCount: n,
  };
}

const DIRECT_CHAT_APP_STATE_INDEX_NAMES = new Set([
  'pin',
  'pin_v1',
  'archive',
  'mute',
  'markchatasread',
  'mark_chat_as_read',
  'clearchat',
  'clear_chat',
  'deletechat',
  'delete_chat',
  'chatlock',
  'lockchat',
  'lock_chat',
  'star',
  'deletemessageforme',
  'delete_message_for_me',
  'label_jid',
  'note_action',
  'userstatusmute',
  'user_status_mute',
]);

function toTimestampMs(raw: unknown): number {
  let num = NaN;
  if (typeof raw === 'number') {
    num = raw;
  } else if (typeof raw === 'string' && raw.trim()) {
    num = Number(raw);
  } else if (raw && typeof raw === 'object') {
    const maybe = raw as { toNumber?: () => number; low?: number };
    if (typeof maybe.toNumber === 'function') {
      try {
        num = maybe.toNumber();
      } catch {
        num = NaN;
      }
    } else if (typeof maybe.low === 'number') {
      num = maybe.low;
    }
  }
  if (!Number.isFinite(num) || num <= 0) return 0;
  return num < 10_000_000_000 ? num * 1000 : num;
}

/**
 * Extracts real 1-on-1 chat JIDs and timestamps from WhatsApp App-State sync mutations
 * (pin, archive, mute, markChatAsRead, clearChat, deleteChat, star, deleteMessageForMe, etc.)
 * so already-paired accounts discover their active 1-on-1 chats without full history sync.
 */
export function extractDirectChatJidsFromAppStateMutations(
  mutations: unknown[]
): Array<{ jid: string; timestampMs: number }> {
  const best = new Map<string, number>();
  for (const raw of mutations) {
    if (!raw || typeof raw !== 'object') continue;
    const mutation = raw as {
      index?: Array<unknown> | null;
      syncAction?: {
        index?: Array<unknown> | Uint8Array | string | null;
        value?: {
          timestamp?: unknown;
          pinAction?: unknown;
          archiveChatAction?: { messageRange?: { lastMessageTimestamp?: unknown } | null } | null;
          muteAction?: unknown;
          markChatAsReadAction?: { messageRange?: { lastMessageTimestamp?: unknown } | null } | null;
          clearChatAction?: { messageRange?: { lastMessageTimestamp?: unknown } | null } | null;
          deleteChatAction?: { messageRange?: { lastMessageTimestamp?: unknown } | null } | null;
          starAction?: unknown;
          deleteMessageForMeAction?: { messageTimestamp?: unknown } | null;
          lockChatAction?: unknown;
          labelAssociationAction?: unknown;
        } | null;
      } | null;
    };

    let parts: Array<unknown> | null = null;
    if (Array.isArray(mutation.index)) {
      parts = mutation.index;
    } else {
      const idxRaw = mutation.syncAction?.index;
      if (Array.isArray(idxRaw)) {
        parts = idxRaw;
      } else if (
        idxRaw &&
        typeof idxRaw === 'object' &&
        typeof (idxRaw as Uint8Array).byteLength === 'number'
      ) {
        try {
          const parsed = JSON.parse(new TextDecoder('utf-8').decode(idxRaw as Uint8Array));
          if (Array.isArray(parsed)) parts = parsed;
        } catch {
          parts = null;
        }
      } else if (typeof idxRaw === 'string' && idxRaw.trim().startsWith('[')) {
        try {
          const parsed = JSON.parse(idxRaw);
          if (Array.isArray(parsed)) parts = parsed;
        } catch {
          parts = null;
        }
      }
    }

    const indexName = typeof parts?.[0] === 'string' ? parts[0].trim().toLowerCase() : '';
    const value = mutation.syncAction?.value;
    const hasChatAction = Boolean(
      value?.pinAction ||
        value?.archiveChatAction ||
        value?.muteAction ||
        value?.markChatAsReadAction ||
        value?.clearChatAction ||
        value?.deleteChatAction ||
        value?.starAction ||
        value?.deleteMessageForMeAction ||
        value?.lockChatAction ||
        value?.labelAssociationAction
    );
    if (!DIRECT_CHAT_APP_STATE_INDEX_NAMES.has(indexName) && !hasChatAction) continue;

    const rawJid = typeof parts?.[1] === 'string' ? parts[1].trim() : '';
    if (!rawJid) continue;
    const lower = rawJid.toLowerCase();
    if (
      lower.endsWith('@g.us') ||
      lower.endsWith('@newsletter') ||
      lower.endsWith('@broadcast') ||
      lower === 'status@broadcast'
    ) {
      continue;
    }
    if (!lower.endsWith('@s.whatsapp.net') && !lower.endsWith('@lid')) continue;

    const key = normalizeBroadcastKey(rawJid);
    if (!key) continue;

    const ts = Math.max(
      toTimestampMs(value?.archiveChatAction?.messageRange?.lastMessageTimestamp),
      toTimestampMs(value?.markChatAsReadAction?.messageRange?.lastMessageTimestamp),
      toTimestampMs(value?.clearChatAction?.messageRange?.lastMessageTimestamp),
      toTimestampMs(value?.deleteChatAction?.messageRange?.lastMessageTimestamp),
      toTimestampMs(value?.deleteMessageForMeAction?.messageTimestamp),
      toTimestampMs(value?.timestamp)
    );
    const prev = best.get(key) ?? 0;
    if (ts >= prev) {
      best.set(key, ts);
    }
  }
  return Array.from(best.entries()).map(([jid, timestampMs]) => ({ jid, timestampMs }));
}
