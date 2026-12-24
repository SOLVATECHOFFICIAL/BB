export const MIN_MUTE_MINUTES = 1;
export const MAX_MUTE_MINUTES = 1000;
export const MIN_MUTE_WARN_LIMIT = 2;
export const MAX_MUTE_WARN_LIMIT = 20;
export const DEFAULT_MUTE_WARN_LIMIT = 3;
export const MUTE_REMOVAL_DELAY_MS = 10_000;
export const MUTE_LATE_APOLOGY_MS = 2 * 60_000;
export const MUTE_SNAPSHOT_TTL_MS = 10 * 60_000;
export const MUTE_READD_BATCH_SIZE = 20;
export const MUTE_READD_COUNTDOWN_SECONDS = 10;
export const MUTE_READD_SPACE_MS = 1_500;
export const MUTE_TAG_CHUNK_SIZE = 20;
export const MUTE_READD_MAX_ATTEMPTS = 3;
export const MAX_MUTE_AUDIT_HISTORY = 100;

export type MuteAuditAction =
  | 'muted'
  | 'removed'
  | 'unmuted'
  | 're_added'
  | 're_add_invite_sent'
  | 're_add_failed'
  | 'informed';

export type MuteAuditReason =
  | 'manual_mute'
  | 'mute_warn_limit'
  | 'external_remove'
  | 'time_expired'
  | 'admin_unmute'
  | 'admin_clearwarns'
  | 'admin_resetwarns'
  | 'mute_disabled';

export type MuteReAddStatus =
  | 'pending'
  | 'added'
  | 'already_in_group'
  | 'invite_sent'
  | 'failed';

export interface MuteAuditEntry {
  id: string;
  groupJid: string;
  canonicalKey: string;
  memberJid: string;
  displayName: string;
  action: MuteAuditAction;
  reason: MuteAuditReason;
  actorJid: string;
  inGroupBefore?: boolean;
  timestamp: string;
  detail?: string;
}

export interface PendingMuteReAddRecord {
  canonicalKey: string;
  memberJid: string;
  pnJid?: string | null;
  lidJid?: string | null;
  displayName: string;
  reason: MuteAuditReason;
  actorJid: string;
  queuedAt: string;
  /** Epoch ms when the 10-second countdown reaches 0 and spaced adding starts */
  executeAtMs: number;
  /** Last logged countdown second to prevent duplicate console lines */
  lastLoggedSecond?: number;
  attempts: number;
  countdownNoticeSent?: boolean;
  wasLateSleep?: boolean;
}

export interface MutedMemberRecord {
  canonicalKey: string;
  pnJid: string | null;
  lidJid: string | null;
  displayName: string;
  mutedAt: string;
  mutedBy: string;
  /** null = indefinite mute; 1..1000 = timed mute in minutes */
  durationMinutes: number | null;
  /** null when indefinite OR while paused/frozen as an admin */
  expiresAt: string | null;
  /** Stored when frozen as admin so the timed mute pauses instead of expiring */
  remainingMs: number | null;
  frozenAsAdmin: boolean;
  /** Separate warning counter (never mixed with Anti-Link / Anti-Spam warnings) */
  warnings: number;
  /** Single-countdown lock to prevent duplicate 10s removal timers */
  kickScheduledAt: string | null;
  removedAt: string | null;
  removedBy?: string | null;
  reAddPending: boolean;
  reAddBlocked: boolean;
  reAddedAt?: string | null;
  reAddedBy?: string | null;
  reAddStatus?: MuteReAddStatus | null;
  lastNoticeAt: string | null;
}

export interface MuteSnapshotEntry {
  number: number;
  canonicalKey: string;
  mentionJid: string;
  displayName: string;
  phoneLabel: string | null;
  isRemoved: boolean;
  frozenAsAdmin: boolean;
  durationMinutes: number | null;
  expiresAt: string | null;
  remainingMs: number | null;
}

export interface MuteListSnapshot {
  groupJid: string;
  createdAtMs: number;
  entries: MuteSnapshotEntry[];
}

export type ParsedMuteCommandResult =
  | { ok: true; durationMinutes: number | null }
  | { ok: false; error: string };

export type ParsedUnmuteSelection =
  | { mode: 'empty' }
  | { mode: 'range'; start: number; end: number }
  | { mode: 'list'; indices: number[] }
  | { mode: 'invalid'; error: string };

export function normalizeMuteDigits(raw: string | null | undefined): string {
  if (!raw || typeof raw !== 'string') return '';
  const head = raw.split('@')[0]?.split(':')[0] || '';
  return head.replace(/\D/g, '');
}

export function normalizeMuteJid(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const at = trimmed.indexOf('@');
  if (at <= 0) return null;
  const user = trimmed.slice(0, at).split(':')[0];
  const domain = trimmed.slice(at + 1);
  if (!user || !/^\d{5,20}$/.test(user)) return null;
  if (domain !== 's.whatsapp.net' && domain !== 'lid') return null;
  return `${user}@${domain}`;
}

export function buildMuteCanonicalKey(params: {
  pnJid?: string | null;
  lidJid?: string | null;
  fallbackJid?: string | null;
}): string {
  const pn = normalizeMuteJid(params.pnJid);
  if (pn && pn.endsWith('@s.whatsapp.net')) {
    return pn.split('@')[0];
  }
  const fb = normalizeMuteJid(params.fallbackJid);
  if (fb && fb.endsWith('@s.whatsapp.net')) {
    return fb.split('@')[0];
  }
  const lid = normalizeMuteJid(params.lidJid) || (fb && fb.endsWith('@lid') ? fb : null);
  if (lid) {
    return `lid_${lid.split('@')[0]}`;
  }
  return '';
}

export function clampMuteWarnLimit(raw: unknown, fallback = DEFAULT_MUTE_WARN_LIMIT): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(MIN_MUTE_WARN_LIMIT, Math.min(MAX_MUTE_WARN_LIMIT, Math.floor(n)));
}

export function sanitizeMutedMemberRecord(raw: unknown): MutedMemberRecord | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const e = raw as Record<string, unknown>;
  const pnJid = normalizeMuteJid(typeof e.pnJid === 'string' ? e.pnJid : null);
  const lidJid = normalizeMuteJid(typeof e.lidJid === 'string' ? e.lidJid : null);
  const rawKey = typeof e.canonicalKey === 'string' ? e.canonicalKey.trim() : '';
  const canonicalKey =
    rawKey || buildMuteCanonicalKey({ pnJid, lidJid });
  if (!canonicalKey) return null;

  const durationRaw =
    e.durationMinutes === null || e.durationMinutes === undefined
      ? null
      : Number(e.durationMinutes);
  const durationMinutes =
    durationRaw !== null && Number.isFinite(durationRaw) && durationRaw >= MIN_MUTE_MINUTES
      ? Math.min(MAX_MUTE_MINUTES, Math.floor(durationRaw))
      : null;

  const remainingRaw =
    e.remainingMs === null || e.remainingMs === undefined ? null : Number(e.remainingMs);
  const remainingMs =
    remainingRaw !== null && Number.isFinite(remainingRaw) && remainingRaw >= 0
      ? Math.floor(remainingRaw)
      : null;

  const warningsRaw = Number(e.warnings ?? 0);
  const warnings =
    Number.isFinite(warningsRaw) && warningsRaw >= 0
      ? Math.min(99, Math.floor(warningsRaw))
      : 0;

  return {
    canonicalKey,
    pnJid,
    lidJid,
    displayName:
      typeof e.displayName === 'string' && e.displayName.trim()
        ? e.displayName.trim().slice(0, 80)
        : pnJid
          ? `+${pnJid.split('@')[0]}`
          : canonicalKey,
    mutedAt:
      typeof e.mutedAt === 'string' && e.mutedAt.trim()
        ? e.mutedAt.trim()
        : new Date().toISOString(),
    mutedBy: typeof e.mutedBy === 'string' ? e.mutedBy.trim().slice(0, 100) : '',
    durationMinutes,
    expiresAt:
      typeof e.expiresAt === 'string' && e.expiresAt.trim() ? e.expiresAt.trim() : null,
    remainingMs,
    frozenAsAdmin: Boolean(e.frozenAsAdmin),
    warnings,
    kickScheduledAt:
      typeof e.kickScheduledAt === 'string' && e.kickScheduledAt.trim()
        ? e.kickScheduledAt.trim()
        : null,
    removedAt:
      typeof e.removedAt === 'string' && e.removedAt.trim() ? e.removedAt.trim() : null,
    ...(typeof e.removedBy === 'string' && e.removedBy.trim()
      ? { removedBy: e.removedBy.trim().slice(0, 100) }
      : {}),
    reAddPending: Boolean(e.reAddPending),
    reAddBlocked: Boolean(e.reAddBlocked),
    ...(typeof e.reAddedAt === 'string' && e.reAddedAt.trim()
      ? { reAddedAt: e.reAddedAt.trim() }
      : {}),
    ...(typeof e.reAddedBy === 'string' && e.reAddedBy.trim()
      ? { reAddedBy: e.reAddedBy.trim().slice(0, 100) }
      : {}),
    ...(e.reAddStatus === 'pending' ||
    e.reAddStatus === 'added' ||
    e.reAddStatus === 'already_in_group' ||
    e.reAddStatus === 'invite_sent' ||
    e.reAddStatus === 'failed'
      ? { reAddStatus: e.reAddStatus }
      : {}),
    lastNoticeAt:
      typeof e.lastNoticeAt === 'string' && e.lastNoticeAt.trim()
        ? e.lastNoticeAt.trim()
        : null,
  };
}

const VALID_MUTE_AUDIT_ACTIONS = new Set<MuteAuditAction>([
  'muted',
  'removed',
  'unmuted',
  're_added',
  're_add_invite_sent',
  're_add_failed',
  'informed',
]);

const VALID_MUTE_AUDIT_REASONS = new Set<MuteAuditReason>([
  'manual_mute',
  'mute_warn_limit',
  'external_remove',
  'time_expired',
  'admin_unmute',
  'admin_clearwarns',
  'admin_resetwarns',
  'mute_disabled',
]);

export function sanitizeMuteAuditEntry(
  raw: unknown,
  fallbackGroupJid = ''
): MuteAuditEntry | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const e = raw as Record<string, unknown>;
  const action = String(e.action || '') as MuteAuditAction;
  const reason = String(e.reason || '') as MuteAuditReason;
  if (!VALID_MUTE_AUDIT_ACTIONS.has(action) || !VALID_MUTE_AUDIT_REASONS.has(reason)) {
    return null;
  }
  const groupJid =
    typeof e.groupJid === 'string' && e.groupJid.trim()
      ? e.groupJid.trim().slice(0, 120)
      : fallbackGroupJid;
  const canonicalKey =
    typeof e.canonicalKey === 'string' && e.canonicalKey.trim()
      ? e.canonicalKey.trim().slice(0, 80)
      : '';
  const memberJid =
    typeof e.memberJid === 'string' && e.memberJid.trim()
      ? e.memberJid.trim().slice(0, 120)
      : '';
  if (!groupJid || (!canonicalKey && !memberJid)) return null;
  const timestamp =
    typeof e.timestamp === 'string' && e.timestamp.trim()
      ? e.timestamp.trim()
      : new Date().toISOString();
  const id =
    typeof e.id === 'string' && e.id.trim()
      ? e.id.trim().slice(0, 80)
      : `ma_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

  return {
    id,
    groupJid,
    canonicalKey: canonicalKey || normalizeMuteDigits(memberJid) || memberJid,
    memberJid: memberJid || `${canonicalKey}@s.whatsapp.net`,
    displayName:
      typeof e.displayName === 'string' && e.displayName.trim()
        ? e.displayName.trim().slice(0, 80)
        : canonicalKey || memberJid,
    action,
    reason,
    actorJid:
      typeof e.actorJid === 'string' && e.actorJid.trim()
        ? e.actorJid.trim().slice(0, 120)
        : 'system',
    ...(typeof e.inGroupBefore === 'boolean' ? { inGroupBefore: e.inGroupBefore } : {}),
    timestamp,
    ...(typeof e.detail === 'string' && e.detail.trim()
      ? { detail: e.detail.trim().slice(0, 240) }
      : {}),
  };
}

export function sanitizeMuteAuditHistory(
  raw: unknown,
  fallbackGroupJid = '',
  maxEntries = MAX_MUTE_AUDIT_HISTORY
): MuteAuditEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: MuteAuditEntry[] = [];
  for (const item of raw) {
    const clean = sanitizeMuteAuditEntry(item, fallbackGroupJid);
    if (clean) out.push(clean);
    if (out.length >= maxEntries) break;
  }
  return out;
}

export function appendMuteAuditEntries(
  existing: MuteAuditEntry[] | undefined,
  additions: MuteAuditEntry[],
  maxEntries = MAX_MUTE_AUDIT_HISTORY
): MuteAuditEntry[] {
  const cleanAdditions = additions
    .map((entry) => sanitizeMuteAuditEntry(entry, entry.groupJid))
    .filter((entry): entry is MuteAuditEntry => entry !== null);
  const base = Array.isArray(existing) ? existing : [];
  if (cleanAdditions.length === 0) return base.slice(0, maxEntries);
  const seen = new Set<string>();
  const merged: MuteAuditEntry[] = [];
  for (const entry of [...cleanAdditions, ...base]) {
    if (seen.has(entry.id)) continue;
    seen.add(entry.id);
    merged.push(entry);
    if (merged.length >= maxEntries) break;
  }
  return merged;
}

export function chunkMuteReAddBatch<T>(
  items: T[],
  batchSize = MUTE_READD_BATCH_SIZE
): T[][] {
  const safeSize = Math.max(1, Math.floor(batchSize || MUTE_READD_BATCH_SIZE));
  const batches: T[][] = [];
  for (let i = 0; i < items.length; i += safeSize) {
    batches.push(items.slice(i, i + safeSize));
  }
  return batches;
}

export function resolveMuteReAddJid(rec: MutedMemberRecord): string | null {
  const pn = normalizeMuteJid(rec.pnJid);
  if (pn) return pn;
  if (rec.canonicalKey && /^\d{5,20}$/.test(rec.canonicalKey)) {
    return `${rec.canonicalKey}@s.whatsapp.net`;
  }
  const lid = normalizeMuteJid(rec.lidJid);
  if (lid) return lid;
  return null;
}

export function isParticipantInGroupList(
  rec: MutedMemberRecord,
  participants: Array<{ id?: string; jid?: string; phoneNumber?: string }>
): boolean {
  if (!Array.isArray(participants) || participants.length === 0) {
    return !rec.removedAt;
  }
  const recDigits = new Set<string>();
  if (rec.pnJid) {
    const d = normalizeMuteDigits(rec.pnJid);
    if (d.length >= 5) recDigits.add(d);
  }
  if (rec.lidJid) {
    const d = normalizeMuteDigits(rec.lidJid);
    if (d.length >= 5) recDigits.add(d);
  }
  if (rec.canonicalKey) {
    const raw = rec.canonicalKey.startsWith('lid_')
      ? rec.canonicalKey.slice(4)
      : rec.canonicalKey;
    const d = normalizeMuteDigits(raw);
    if (d.length >= 5) recDigits.add(d);
  }

  return participants.some((p) => {
    const candidates = [p.id, p.jid, p.phoneNumber];
    for (const c of candidates) {
      if (!c) continue;
      const norm = normalizeMuteJid(c);
      if (rec.pnJid && norm === rec.pnJid) return true;
      if (rec.lidJid && norm === rec.lidJid) return true;
      const d = normalizeMuteDigits(c);
      if (d.length >= 5 && recDigits.has(d)) return true;
    }
    return false;
  });
}

export function sanitizePendingMuteReAddRecord(
  raw: unknown
): PendingMuteReAddRecord | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const e = raw as Record<string, unknown>;
  const canonicalKey =
    typeof e.canonicalKey === 'string' && e.canonicalKey.trim()
      ? e.canonicalKey.trim().slice(0, 80)
      : '';
  const memberJid =
    typeof e.memberJid === 'string' && e.memberJid.trim()
      ? e.memberJid.trim().slice(0, 120)
      : '';
  if (!canonicalKey || !memberJid) return null;
  const rawReason = String(e.reason || 'time_expired') as MuteAuditReason;
  const reason: MuteAuditReason = VALID_MUTE_AUDIT_REASONS.has(rawReason)
    ? rawReason
    : 'time_expired';
  const execRaw = Number(e.executeAtMs);
  const executeAtMs = Number.isFinite(execRaw) && execRaw > 0 ? Math.floor(execRaw) : Date.now();
  const attemptsRaw = Number(e.attempts ?? 0);
  const attempts =
    Number.isFinite(attemptsRaw) && attemptsRaw >= 0
      ? Math.min(10, Math.floor(attemptsRaw))
      : 0;
  const lastLoggedRaw =
    typeof e.lastLoggedSecond === 'number' && Number.isFinite(e.lastLoggedSecond)
      ? Math.max(0, Math.floor(e.lastLoggedSecond))
      : undefined;

  const pnJid = normalizeMuteJid(typeof e.pnJid === 'string' ? e.pnJid : null);
  const lidJid = normalizeMuteJid(typeof e.lidJid === 'string' ? e.lidJid : null);

  return {
    canonicalKey,
    memberJid,
    ...(pnJid ? { pnJid } : {}),
    ...(lidJid ? { lidJid } : {}),
    displayName:
      typeof e.displayName === 'string' && e.displayName.trim()
        ? e.displayName.trim().slice(0, 80)
        : memberJid,
    reason,
    actorJid:
      typeof e.actorJid === 'string' && e.actorJid.trim()
        ? e.actorJid.trim().slice(0, 120)
        : 'system',
    queuedAt:
      typeof e.queuedAt === 'string' && e.queuedAt.trim()
        ? e.queuedAt.trim()
        : new Date().toISOString(),
    executeAtMs,
    ...(lastLoggedRaw !== undefined ? { lastLoggedSecond: lastLoggedRaw } : {}),
    attempts,
    ...(typeof e.countdownNoticeSent === 'boolean'
      ? { countdownNoticeSent: e.countdownNoticeSent }
      : {}),
    ...(typeof e.wasLateSleep === 'boolean' ? { wasLateSleep: e.wasLateSleep } : {}),
  };
}

export function sanitizePendingMuteReAddsMap(
  raw: unknown
): Record<string, PendingMuteReAddRecord> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, PendingMuteReAddRecord> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const clean = sanitizePendingMuteReAddRecord(v);
    if (clean) {
      out[clean.canonicalKey || k] = clean;
    }
  }
  return out;
}

export function sanitizeMutedMembersMap(raw: unknown): Record<string, MutedMemberRecord> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, MutedMemberRecord> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const clean = sanitizeMutedMemberRecord(v);
    if (clean) {
      out[clean.canonicalKey || k] = clean;
    }
  }
  return out;
}

export function findMutedMemberKey(
  mutedMembers: Record<string, MutedMemberRecord> | undefined,
  candidateJids: Array<string | null | undefined>
): string | null {
  if (!mutedMembers) return null;
  const normSet = new Set<string>();
  const digitSet = new Set<string>();
  for (const raw of candidateJids) {
    if (!raw || typeof raw !== 'string') continue;
    const norm = normalizeMuteJid(raw);
    if (norm) normSet.add(norm);
    const digits = normalizeMuteDigits(raw);
    if (digits.length >= 5) digitSet.add(digits);
  }
  if (normSet.size === 0 && digitSet.size === 0) return null;

  for (const [key, rec] of Object.entries(mutedMembers)) {
    if (rec.pnJid && normSet.has(rec.pnJid)) return key;
    if (rec.lidJid && normSet.has(rec.lidJid)) return key;
    if (digitSet.has(key)) return key;
    if (key.startsWith('lid_') && digitSet.has(key.slice(4))) return key;
    if (rec.pnJid && digitSet.has(normalizeMuteDigits(rec.pnJid))) return key;
    if (rec.lidJid && digitSet.has(normalizeMuteDigits(rec.lidJid))) return key;
  }
  return null;
}

export function isMentioningAllToken(rawText: string): boolean {
  if (!rawText) return false;
  return /(^|\s)@(?:all|everyone|here)\b/i.test(rawText);
}

/**
 * Parses duration for `.mute` — strictly MINUTES ONLY (1..1000) or indefinite (no number).
 * Strips `@mention` tokens before looking for a numeric duration.
 */
export function parseMuteCommandArgs(rawArgs: string): ParsedMuteCommandResult {
  const withoutMentions = rawArgs.replace(/@[^\s]+/g, ' ').trim();
  if (!withoutMentions) {
    return { ok: true, durationMinutes: null };
  }
  if (/[a-zA-Z]/.test(withoutMentions)) {
    return {
      ok: false,
      error: `Mute time must be in minutes only (${MIN_MUTE_MINUTES} to ${MAX_MUTE_MINUTES}), or leave blank for indefinite.`,
    };
  }
  const match = withoutMentions.match(/^-?\d+$/);
  if (!match) {
    return {
      ok: false,
      error: `Invalid mute duration. Use a whole number of minutes (${MIN_MUTE_MINUTES} to ${MAX_MUTE_MINUTES}), or leave blank for indefinite.`,
    };
  }
  const mins = Number.parseInt(match[0], 10);
  if (!Number.isFinite(mins) || mins < MIN_MUTE_MINUTES) {
    return {
      ok: false,
      error: `Minimum mute time is ${MIN_MUTE_MINUTES} minute.`,
    };
  }
  if (mins > MAX_MUTE_MINUTES) {
    return {
      ok: false,
      error: `Maximum mute time is ${MAX_MUTE_MINUTES} minutes (${formatMuteDurationMinutes(MAX_MUTE_MINUTES)}).`,
    };
  }
  return { ok: true, durationMinutes: mins };
}

/**
 * Parses `.unmute` arguments:
 * - empty -> show numbered list (or unmute replied/mentioned targets)
 * - `1 to 12` or `1-12` -> range selection
 * - `1,2,3,5,7` -> strict NO-SPACE comma list
 * - `3` -> single item
 */
export function parseUnmuteCommandArgs(rawArgs: string): ParsedUnmuteSelection {
  const trimmed = rawArgs.trim();
  if (!trimmed) {
    return { mode: 'empty' };
  }
  const rangeMatch = trimmed.match(/^(\d+)\s*(?:to|-)\s*(\d+)$/i);
  if (rangeMatch) {
    const a = Number.parseInt(rangeMatch[1], 10);
    const b = Number.parseInt(rangeMatch[2], 10);
    if (!Number.isFinite(a) || !Number.isFinite(b) || a < 1 || b < 1) {
      return { mode: 'invalid', error: 'Mute list numbers must start from 1.' };
    }
    return {
      mode: 'range',
      start: Math.min(a, b),
      end: Math.max(a, b),
    };
  }
  if (/\d,\s+\d/.test(trimmed) || /\d\s+,\d/.test(trimmed)) {
    return {
      mode: 'invalid',
      error: 'Do not put spaces next to commas. Example: *.unmute 1,2,3,5,7*',
    };
  }
  if (/^\d+(?:,\d+)*$/.test(trimmed)) {
    const indices = Array.from(
      new Set(
        trimmed
          .split(',')
          .map((s) => Number.parseInt(s, 10))
          .filter((n) => Number.isFinite(n) && n >= 1)
      )
    ).sort((a, b) => a - b);
    return indices.length > 0
      ? { mode: 'list', indices }
      : { mode: 'invalid', error: 'Provide valid numbers from the muted list.' };
  }
  // Ignore plain @mentions here (handled directly by target extraction)
  if (/^@/.test(trimmed)) {
    return { mode: 'empty' };
  }
  return {
    mode: 'invalid',
    error: 'Use *.unmute 1 to 12* or *.unmute 1,2,3,5,7* (no spaces in commas).',
  };
}

export function resolveUnmuteSelection(
  selection: Extract<ParsedUnmuteSelection, { mode: 'range' | 'list' }>,
  entries: MuteSnapshotEntry[]
): {
  selected: MuteSnapshotEntry[];
  missingNumbers: number[];
  capNote: string | null;
} {
  const total = entries.length;
  if (total === 0) {
    return { selected: [], missingNumbers: [], capNote: 'No muted members exist in this group.' };
  }
  const byNumber = new Map<number, MuteSnapshotEntry>();
  for (const e of entries) {
    byNumber.set(e.number, e);
  }
  if (selection.mode === 'range') {
    const cappedEnd = Math.min(selection.end, total);
    const selected: MuteSnapshotEntry[] = [];
    for (let n = selection.start; n <= cappedEnd; n++) {
      const hit = byNumber.get(n);
      if (hit) selected.push(hit);
    }
    const capNote =
      selection.end > total
        ? `Only *${total}* muted member${total === 1 ? '' : 's'} exist — I will unmute those *${selected.length}*.`
        : null;
    return { selected, missingNumbers: [], capNote };
  }

  const selected: MuteSnapshotEntry[] = [];
  const missingNumbers: number[] = [];
  for (const n of selection.indices) {
    const hit = byNumber.get(n);
    if (hit) selected.push(hit);
    else missingNumbers.push(n);
  }
  return { selected, missingNumbers, capNote: null };
}

export function formatMuteDurationMinutes(minutes: number): string {
  const safe = Math.max(1, Math.floor(minutes));
  const hrs = Math.floor(safe / 60);
  const mins = safe % 60;
  if (hrs === 0) return `${mins} min`;
  if (mins === 0) return `${hrs}h`;
  return `${hrs}h ${mins}m`;
}

export function formatMuteRemainingMs(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  if (totalSec < 60) return `${totalSec}s`;
  const totalMin = Math.ceil(totalSec / 60);
  return formatMuteDurationMinutes(totalMin);
}

export function getMuteRemainingMs(record: MutedMemberRecord, nowMs = Date.now()): number | null {
  if (record.durationMinutes === null) return null;
  if (record.frozenAsAdmin) {
    return typeof record.remainingMs === 'number' ? Math.max(0, record.remainingMs) : 0;
  }
  if (!record.expiresAt) return null;
  const expMs = Date.parse(record.expiresAt);
  if (!Number.isFinite(expMs)) return null;
  return Math.max(0, expMs - nowMs);
}

export function isMuteExpired(record: MutedMemberRecord, nowMs = Date.now()): boolean {
  if (record.durationMinutes === null) return false;
  if (record.frozenAsAdmin) return false;
  if (!record.expiresAt) return false;
  const expMs = Date.parse(record.expiresAt);
  return Number.isFinite(expMs) && nowMs >= expMs;
}

export function freezeMutedMember(
  record: MutedMemberRecord,
  nowMs = Date.now()
): MutedMemberRecord {
  if (record.frozenAsAdmin) return record;
  let remainingMs: number | null = record.remainingMs;
  if (record.durationMinutes !== null && record.expiresAt) {
    const expMs = Date.parse(record.expiresAt);
    if (Number.isFinite(expMs)) {
      remainingMs = Math.max(0, expMs - nowMs);
    }
  }
  return {
    ...record,
    frozenAsAdmin: true,
    expiresAt: null,
    remainingMs,
    kickScheduledAt: null,
  };
}

export function unfreezeMutedMember(
  record: MutedMemberRecord,
  nowMs = Date.now()
): MutedMemberRecord {
  if (!record.frozenAsAdmin) return record;
  let expiresAt: string | null = null;
  if (record.durationMinutes !== null) {
    const rem =
      typeof record.remainingMs === 'number' && Number.isFinite(record.remainingMs)
        ? Math.max(0, record.remainingMs)
        : record.durationMinutes * 60_000;
    expiresAt = new Date(nowMs + rem).toISOString();
  }
  return {
    ...record,
    frozenAsAdmin: false,
    expiresAt,
    remainingMs: null,
  };
}

export function formatMentionTag(jid: string): string {
  return `@${jid.split('@')[0].split(':')[0]}`;
}

export function buildMutedListMessage(entries: MuteSnapshotEntry[], nowMs = Date.now()): {
  text: string;
  mentions: string[];
} {
  if (entries.length === 0) {
    return {
      text: '✅ No members are currently muted in this group.',
      mentions: [],
    };
  }
  const mentions = entries.map((e) => e.mentionJid);
  const lines: string[] = [
    `🔇 *Muted Members (${entries.length})*`,
    '',
    'Which one(s) do you want to unmute?',
    '',
  ];
  for (const e of entries) {
    const tag = formatMentionTag(e.mentionJid);
    const phonePart =
      e.phoneLabel && !e.displayName.includes(e.phoneLabel)
        ? ` (${e.phoneLabel})`
        : '';
    const statusLabel = e.frozenAsAdmin
      ? '⏸️ Frozen (Admin)'
      : e.isRemoved
        ? '🚫 Removed'
        : 'In group';
    let timeLabel = 'Indefinite';
    if (e.durationMinutes !== null) {
      if (e.frozenAsAdmin) {
        const rem = typeof e.remainingMs === 'number' ? formatMuteRemainingMs(e.remainingMs) : formatMuteDurationMinutes(e.durationMinutes);
        timeLabel = `Paused · ${rem} left`;
      } else if (e.expiresAt) {
        const expMs = Date.parse(e.expiresAt);
        timeLabel = Number.isFinite(expMs) && expMs > nowMs
          ? `${formatMuteRemainingMs(expMs - nowMs)} left`
          : 'Expiring';
      }
    }
    lines.push(
      `*${e.number}.* *${e.displayName}*${phonePart}`,
      `   ${tag} · ${statusLabel} · _${timeLabel}_`,
      ''
    );
  }
  lines.push(
    'Reply with:',
    '• *.unmute 1 to 5* _(range)_',
    '• *.unmute 1,2,3,5,7* _(no spaces in commas)_',
    '• *.unmute 3* _(single number)_'
  );
  return {
    text: lines.join('\n'),
    mentions: Array.from(new Set(mentions)),
  };
}

export function buildFunnySleepingApology(memberJids: string[]): {
  text: string;
  mentions: string[];
} {
  const unique = Array.from(new Set(memberJids.filter(Boolean)));
  const tags = unique.map(formatMentionTag).join(' ');
  return {
    text: `😴😅 Oops ${tags}! I fell fast asleep while disconnected and missed unmuting you on time. Please forgive me — you’re unmuted now, you can talk and type freely! 👄🙏😂`,
    mentions: unique,
  };
}

export function buildMuteAppliedMessage(params: {
  mutedJids: string[];
  durationMinutes: number | null;
  skippedAdmins: string[];
  skippedOwner: boolean;
  remainder?: string;
}): { text: string; mentions: string[] } {
  const mentions = Array.from(
    new Set([...params.mutedJids, ...params.skippedAdmins].filter(Boolean))
  );
  const lines: string[] = [];
  if (params.remainder && params.remainder.trim()) {
    lines.push(params.remainder.trim(), '');
  }
  if (params.mutedJids.length > 0) {
    const tags = params.mutedJids.map(formatMentionTag).join(' ');
    const durText =
      params.durationMinutes === null
        ? '*indefinitely* until an admin unmutes you'
        : `for *${formatMuteDurationMinutes(params.durationMinutes)}*`;
    lines.push(
      `🔇 ${tags} ${params.mutedJids.length === 1 ? 'has' : 'have'} been muted ${durText}.`
    );
  }
  if (params.skippedAdmins.length > 0) {
    lines.push(
      `🛡️ Skipped admin(s) — admins can never be muted: ${params.skippedAdmins.map(formatMentionTag).join(' ')}`
    );
  }
  if (params.skippedOwner) {
    lines.push('🛡️ Skipped connected bot owner account.');
  }
  return { text: lines.join('\n'), mentions };
}

export function buildMuteFirstWarnMessage(params: {
  mentionJid: string;
  durationMinutes: number | null;
  remainingMs: number | null;
  warnings: number;
  limit: number;
}): { text: string; mentions: string[] } {
  const tag = formatMentionTag(params.mentionJid);
  const durLine =
    params.durationMinutes === null
      ? 'indefinitely until an admin unmutes you'
      : `for *${params.remainingMs !== null ? formatMuteRemainingMs(params.remainingMs) : formatMuteDurationMinutes(params.durationMinutes)}*`;
  return {
    text: `🔇 ${tag}, you are muted ${durLine}. Your message was deleted (warn *${params.warnings}/${params.limit}*).`,
    mentions: [params.mentionJid],
  };
}

export function buildMuteCountdownMessage(params: {
  mentionJid: string;
  durationMinutes: number | null;
  warnings: number;
  limit: number;
  delaySeconds?: number;
}): { text: string; mentions: string[] } {
  const tag = formatMentionTag(params.mentionJid);
  const secs = Math.max(1, Math.round(params.delaySeconds ?? MUTE_REMOVAL_DELAY_MS / 1000));
  const after =
    params.durationMinutes !== null
      ? 'and will be added back automatically once your mute time is up'
      : 'until an admin unmutes you';
  return {
    text: `🚫 ${tag}, you reached mute warning *${params.warnings}/${params.limit}*. You will be removed in *${secs} seconds* ${after}.`,
    mentions: [params.mentionJid],
  };
}

export function buildMuteReAddCountdownMessages(params: {
  memberJids: string[];
  countdownSeconds?: number;
  wasLateSleep?: boolean;
}): Array<{ text: string; mentions: string[] }> {
  const unique = Array.from(new Set(params.memberJids.filter(Boolean)));
  if (unique.length === 0) return [];
  const secs = Math.max(1, Math.round(params.countdownSeconds ?? MUTE_READD_COUNTDOWN_SECONDS));
  const chunks = chunkMuteReAddBatch(unique, MUTE_TAG_CHUNK_SIZE);
  return chunks.map((chunk) => {
    const tags = chunk.map(formatMentionTag).join(' ');
    const text = params.wasLateSleep
      ? `😴😅 Oops! I fell asleep and missed unmuting ${tags} on time — adding ${chunk.length === 1 ? 'them' : 'them'} back in *${secs} seconds* first, then I will greet ${chunk.length === 1 ? 'them' : 'them'}!`
      : `⏳ Unmuted! ${tags} ${chunk.length === 1 ? 'is' : 'are'} outside the group — adding ${chunk.length === 1 ? 'them' : 'them'} back in *${secs} seconds* first, then I will greet ${chunk.length === 1 ? 'them' : 'them'}.`;
    return { text, mentions: chunk };
  });
}

export function buildMuteInGroupGreetingMessages(params: {
  memberJids: string[];
  remainder?: string;
  wasLateSleep?: boolean;
}): Array<{ text: string; mentions: string[] }> {
  const unique = Array.from(new Set(params.memberJids.filter(Boolean)));
  if (unique.length === 0) return [];
  const chunks = chunkMuteReAddBatch(unique, MUTE_TAG_CHUNK_SIZE);
  return chunks.map((chunk, idx) => {
    const tags = chunk.map(formatMentionTag).join(' ');
    const prefix = idx === 0 && params.remainder?.trim() ? `${params.remainder.trim()}\n\n` : '';
    const body = params.wasLateSleep
      ? buildFunnySleepingApology(chunk).text
      : `🔊 ${tags} ${chunk.length === 1 ? 'has' : 'have'} been unmuted — you can now talk and type in this group! 👄`;
    return {
      text: `${prefix}${body}`,
      mentions: chunk,
    };
  });
}

export function buildMuteUnmutedBatchMessages(params: {
  alreadyInGroup: string[];
  addedBack: string[];
  failedInviteSent: string[];
  failedNoLink: string[];
  wasLateSleep?: boolean;
  remainder?: string;
}): Array<{ text: string; mentions: string[] }> {
  const out: Array<{ text: string; mentions: string[] }> = [];
  if (params.alreadyInGroup.length > 0) {
    out.push(
      ...buildMuteInGroupGreetingMessages({
        memberJids: params.alreadyInGroup,
        remainder: params.remainder,
      })
    );
  }
  if (params.addedBack.length > 0) {
    const chunks = chunkMuteReAddBatch(
      Array.from(new Set(params.addedBack.filter(Boolean))),
      MUTE_TAG_CHUNK_SIZE
    );
    chunks.forEach((chunk, idx) => {
      const tags = chunk.map(formatMentionTag).join(' ');
      const prefix =
        out.length === 0 && idx === 0 && params.remainder?.trim()
          ? `${params.remainder.trim()}\n\n`
          : '';
      const body = params.wasLateSleep
        ? buildFunnySleepingApology(chunk).text
        : `✅ Welcome back ${tags}! You are unmuted and added back — you can now talk and type! 👄`;
      out.push({ text: `${prefix}${body}`, mentions: chunk });
    });
  }
  if (params.failedInviteSent.length > 0) {
    const chunks = chunkMuteReAddBatch(
      Array.from(new Set(params.failedInviteSent.filter(Boolean))),
      MUTE_TAG_CHUNK_SIZE
    );
    chunks.forEach((chunk) => {
      const tags = chunk.map(formatMentionTag).join(' ');
      out.push({
        text: `📩 Could not add ${tags} directly (privacy settings) — group invite link was sent to them privately.`,
        mentions: chunk,
      });
    });
  }
  if (params.failedNoLink.length > 0) {
    const chunks = chunkMuteReAddBatch(
      Array.from(new Set(params.failedNoLink.filter(Boolean))),
      MUTE_TAG_CHUNK_SIZE
    );
    chunks.forEach((chunk) => {
      const tags = chunk.map(formatMentionTag).join(' ');
      out.push({
        text: `⚠️ Unmuted ${tags}, but could not add them back or send an invite link automatically.`,
        mentions: chunk,
      });
    });
  }
  return out;
}

export function buildMuteUnmutedBatchMessage(params: {
  alreadyInGroup: string[];
  addedBack: string[];
  failedInviteSent: string[];
  failedNoLink: string[];
  wasLateSleep?: boolean;
  remainder?: string;
}): { text: string; mentions: string[] } {
  const parts = buildMuteUnmutedBatchMessages(params);
  if (parts.length === 0) return { text: '', mentions: [] };
  return {
    text: parts.map((p) => p.text).join('\n'),
    mentions: Array.from(new Set(parts.flatMap((p) => p.mentions))),
  };
}
