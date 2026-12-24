import type {
  FreeAccessScheduleEvaluation,
  FreeAccessScheduleInput,
  FreeAccessScheduleItem,
} from './freeAccessSchedule.ts';

export interface FreeAccessDailyMessage {
  dayOffset: number;
  label: string;
  message: string;
}

export interface FreeAccessWindow {
  id: string;
  title: string;
  startedAt: string;
  endedAt: string;
}

export interface FreeAccessActiveEvent {
  id: string;
  title: string;
  announcementMessage: string;
  whatsappMessage: string;
  dailyMessages: FreeAccessDailyMessage[];
  plannedDurationLabel: string | null;
  startedAt: string;
  startedBy: string | null;
  notifyInApp: boolean;
  notifyWhatsapp: boolean;
  /** Optional schedule item ID when activated automatically by the scheduler. */
  scheduleId?: string | null;
}

export interface FreeAccessState {
  active: boolean;
  currentEvent: FreeAccessActiveEvent | null;
  windows: FreeAccessWindow[];
  schedules?: FreeAccessScheduleItem[];
  updatedAt: string | null;
}

export interface FreeAccessPublicStatus {
  active: boolean;
  eventId: string | null;
  title: string | null;
  message: string | null;
  dayLabel: string | null;
  dayOffset: number | null;
  plannedDurationLabel: string | null;
  startedAt: string | null;
  dailyMessages: FreeAccessDailyMessage[];
  windows: FreeAccessWindow[];
  scheduledOffAt?: string | null;
  updatedAt: string | null;
}

export interface FreeAccessAdminStatus extends FreeAccessPublicStatus {
  schedules: FreeAccessScheduleItem[];
  scheduleEvaluation: FreeAccessScheduleEvaluation;
  adminBotConnected?: boolean;
}

export interface FreeAccessRejectedScheduleDraft {
  title: string;
  error: string;
}

export interface FreeAccessDraft {
  title: string;
  announcementMessage: string;
  whatsappMessage: string;
  dailyMessages: FreeAccessDailyMessage[];
  plannedDurationLabel: string | null;
  schedules?: FreeAccessScheduleInput[];
  rejectedSchedules?: FreeAccessRejectedScheduleDraft[];
}

export interface FreeAccessChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export const EMPTY_FREE_ACCESS_STATE: FreeAccessState = {
  active: false,
  currentEvent: null,
  windows: [],
  schedules: [],
  updatedAt: null,
};

const DAY_MS = 86_400_000;
export const MAX_STORED_WINDOWS = 120;

function parseFiniteMs(iso: string | number | null | undefined): number | null {
  if (typeof iso === 'number') return Number.isFinite(iso) ? iso : null;
  if (typeof iso !== 'string' || !iso.trim()) return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

function getLocalCalendarDayKey(ms: number): number {
  const d = new Date(ms);
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
}

/**
 * Resolves the active message for the current day offset (Day 0 = start day,
 * Day 1 = next day, etc.). Falls back to the latest defined day message or
 * the main announcement message.
 */
export function resolveActiveFreeAccessMessage(
  event: FreeAccessActiveEvent | null | undefined,
  nowMs = Date.now()
): { message: string; dayLabel: string | null; dayOffset: number } | null {
  if (!event) return null;
  const startMs = parseFiniteMs(event.startedAt) ?? nowMs;
  const startDayUtc = getLocalCalendarDayKey(startMs);
  const nowDayUtc = getLocalCalendarDayKey(nowMs);
  const dayOffset = Math.max(0, Math.floor((nowDayUtc - startDayUtc) / DAY_MS));

  const sorted = [...(event.dailyMessages || [])]
    .filter(
      (d) =>
        d &&
        typeof d.dayOffset === 'number' &&
        Number.isFinite(d.dayOffset) &&
        typeof d.message === 'string' &&
        d.message.trim().length > 0
    )
    .sort((a, b) => a.dayOffset - b.dayOffset);

  const exact = sorted.find((d) => d.dayOffset === dayOffset);
  if (exact) {
    return {
      message: exact.message.trim(),
      dayLabel: exact.label?.trim() || null,
      dayOffset,
    };
  }

  // If the event runs longer than the defined day schedule, hold the last scheduled day's message
  const latestPast = [...sorted].reverse().find((d) => d.dayOffset < dayOffset);
  if (latestPast) {
    return {
      message: latestPast.message.trim(),
      dayLabel: latestPast.label?.trim() || null,
      dayOffset,
    };
  }

  return {
    message: event.announcementMessage.trim(),
    dayLabel: null,
    dayOffset,
  };
}

export function buildPublicFreeAccessStatus(
  state: FreeAccessState | null | undefined,
  nowMs = Date.now()
): FreeAccessPublicStatus {
  const safe = state ?? EMPTY_FREE_ACCESS_STATE;
  const windows = Array.isArray(safe.windows) ? safe.windows : [];
  if (!safe.active || !safe.currentEvent) {
    return {
      active: false,
      eventId: null,
      title: null,
      message: null,
      dayLabel: null,
      dayOffset: null,
      plannedDurationLabel: null,
      startedAt: null,
      dailyMessages: [],
      windows,
      updatedAt: safe.updatedAt ?? null,
    };
  }

  const resolved = resolveActiveFreeAccessMessage(safe.currentEvent, nowMs);
  const nextOffIso =
    (safe.schedules || [])
      .filter((s) => Boolean(s.endAt) && !s.offFiredAt)
      .map((s) => s.endAt!)
      .sort((a, b) => Date.parse(a) - Date.parse(b))[0] ?? null;
  return {
    active: true,
    eventId: safe.currentEvent.id,
    title: safe.currentEvent.title,
    message: resolved?.message ?? safe.currentEvent.announcementMessage,
    dayLabel: resolved?.dayLabel ?? null,
    dayOffset: resolved?.dayOffset ?? 0,
    plannedDurationLabel: safe.currentEvent.plannedDurationLabel ?? null,
    startedAt: safe.currentEvent.startedAt,
    dailyMessages: safe.currentEvent.dailyMessages || [],
    windows,
    scheduledOffAt: nextOffIso,
    updatedAt: safe.updatedAt ?? null,
  };
}

/**
 * Returns chronological pause windows including the currently active window (ended at nowMs).
 */
export function collectEffectiveFreeWindows(
  freeState: Pick<FreeAccessState, 'active' | 'currentEvent' | 'windows'> | null | undefined,
  nowMs = Date.now()
): Array<{ id: string; startedAtMs: number; endedAtMs: number }> {
  if (!freeState) return [];
  const raw: Array<{ id: string; startedAtMs: number; endedAtMs: number }> = [];

  for (const w of freeState.windows || []) {
    const startMs = parseFiniteMs(w.startedAt);
    const endMs = parseFiniteMs(w.endedAt);
    if (startMs !== null && endMs !== null && endMs > startMs) {
      raw.push({ id: w.id, startedAtMs: startMs, endedAtMs: endMs });
    }
  }

  if (freeState.active && freeState.currentEvent) {
    const startMs = parseFiniteMs(freeState.currentEvent.startedAt);
    if (startMs !== null && nowMs > startMs) {
      raw.push({
        id: freeState.currentEvent.id,
        startedAtMs: startMs,
        endedAtMs: nowMs,
      });
    }
  }

  raw.sort((a, b) => a.startedAtMs - b.startedAtMs);

  // Merge any overlapping windows so overlap time is never double-counted
  const merged: Array<{ id: string; startedAtMs: number; endedAtMs: number }> = [];
  for (const item of raw) {
    const last = merged[merged.length - 1];
    if (last && item.startedAtMs <= last.endedAtMs) {
      last.endedAtMs = Math.max(last.endedAtMs, item.endedAtMs);
    } else {
      merged.push({ ...item });
    }
  }
  return merged;
}

/**
 * Computes the EXACT effective expiry timestamp (ms) after crediting back
 * every millisecond the subscription clock overlapped with Global Free Access windows.
 *
 * Guarantees:
 * - Active paid or trial users (even with 1-2 minutes left) freeze completely while Free Access is ON
 *   and resume from the exact millisecond it stopped when Free Access turns OFF.
 * - Brand-new users who sign up during an active window have their anchorStartMs set to signup time,
 *   so their trial clock stays paused at 100% until Free Access turns OFF.
 * - Users who renew/buy during an active window store their new raw expiry built on top of the frozen
 *   effective expiry and set anchorStartMs = purchase time, so both old and new time stay paused until OFF
 *   with zero double-counting.
 * - Expired users whose raw expiry was already <= window.startedAtMs receive 0 ms credit.
 */
export function computeEffectiveExpiryMs(params: {
  rawExpiresAtMs: number | null;
  anchorStartMs: number | null;
  freeState: Pick<FreeAccessState, 'active' | 'currentEvent' | 'windows'> | null | undefined;
  nowMs?: number;
}): {
  effectiveExpiresAtMs: number | null;
  creditedMs: number;
  isPausedNow: boolean;
} {
  const { rawExpiresAtMs, anchorStartMs, freeState } = params;
  const nowMs = params.nowMs ?? Date.now();
  if (rawExpiresAtMs === null || !Number.isFinite(rawExpiresAtMs)) {
    return { effectiveExpiresAtMs: null, creditedMs: 0, isPausedNow: false };
  }

  const windows = collectEffectiveFreeWindows(freeState, nowMs);
  if (windows.length === 0) {
    return { effectiveExpiresAtMs: rawExpiresAtMs, creditedMs: 0, isPausedNow: false };
  }

  const baseAnchor = anchorStartMs !== null && Number.isFinite(anchorStartMs) ? anchorStartMs : 0;
  let effective = rawExpiresAtMs;
  let creditedMs = 0;

  for (const w of windows) {
    // Only credit the portion of the window after the stored expiry was anchored
    const creditStart = Math.max(w.startedAtMs, baseAnchor);
    if (creditStart >= w.endedAtMs) continue;
    // Only credit if the subscription still had time left when this window started/resumed
    if (effective > creditStart) {
      const overlap = w.endedAtMs - creditStart;
      effective += overlap;
      creditedMs += overlap;
    }
  }

  const activeStartMs =
    freeState?.active && freeState.currentEvent
      ? parseFiniteMs(freeState.currentEvent.startedAt)
      : null;
  const isPausedNow = Boolean(
    activeStartMs !== null && effective > Math.max(activeStartMs, baseAnchor) && activeStartMs <= nowMs
  );

  return {
    effectiveExpiresAtMs: effective,
    creditedMs,
    isPausedNow,
  };
}

/**
 * Helper to compute effective expiry directly from a subscription-like object.
 */
export function resolveSubscriptionPauseInfo(params: {
  status: string;
  isLifetime?: boolean;
  expiresAt?: string | null;
  trialExpiresAt?: string | null;
  trialStartedAt?: string | null;
  activatedAt?: string | null;
  updatedAt?: string | null;
  freeAccessClockAnchorMs?: number | null;
  freeState: Pick<FreeAccessState, 'active' | 'currentEvent' | 'windows'> | null | undefined;
  nowMs?: number;
}): {
  rawExpiresAtMs: number | null;
  effectiveExpiresAtMs: number | null;
  effectiveExpiresAtIso: string | null;
  creditedMs: number;
  isPausedNow: boolean;
  remainingMs: number | null;
} {
  const nowMs = params.nowMs ?? Date.now();
  if (params.isLifetime && params.status === 'active') {
    return {
      rawExpiresAtMs: null,
      effectiveExpiresAtMs: null,
      effectiveExpiresAtIso: null,
      creditedMs: 0,
      isPausedNow: false,
      remainingMs: null,
    };
  }
  const isTrial = params.status === 'trial_active';
  const isPaid = params.status === 'active';
  if (!isTrial && !isPaid) {
    return {
      rawExpiresAtMs: null,
      effectiveExpiresAtMs: null,
      effectiveExpiresAtIso: null,
      creditedMs: 0,
      isPausedNow: false,
      remainingMs: null,
    };
  }

  const rawIso = isTrial ? params.trialExpiresAt || params.expiresAt : params.expiresAt;
  const rawExpiresAtMs = parseFiniteMs(rawIso);
  if (rawExpiresAtMs === null) {
    return {
      rawExpiresAtMs: null,
      effectiveExpiresAtMs: null,
      effectiveExpiresAtIso: null,
      creditedMs: 0,
      isPausedNow: false,
      remainingMs: null,
    };
  }

  // Prefer the explicit freeAccessClockAnchorMs written whenever raw expiry was computed;
  // fall back to legacy timestamps (activatedAt / trialStartedAt / updatedAt) for older records.
  const anchorStartMs =
    typeof params.freeAccessClockAnchorMs === 'number' &&
    Number.isFinite(params.freeAccessClockAnchorMs)
      ? params.freeAccessClockAnchorMs
      : parseFiniteMs(params.updatedAt) ??
        parseFiniteMs(isTrial ? params.trialStartedAt : params.activatedAt) ??
        0;

  const { effectiveExpiresAtMs, creditedMs, isPausedNow } = computeEffectiveExpiryMs({
    rawExpiresAtMs,
    anchorStartMs,
    freeState: params.freeState,
    nowMs,
  });

  const remainingMs =
    effectiveExpiresAtMs !== null ? Math.max(0, effectiveExpiresAtMs - nowMs) : null;

  return {
    rawExpiresAtMs,
    effectiveExpiresAtMs,
    effectiveExpiresAtIso:
      effectiveExpiresAtMs !== null ? new Date(effectiveExpiresAtMs).toISOString() : null,
    creditedMs,
    isPausedNow,
    remainingMs,
  };
}

/**
 * Ensures the WhatsApp broadcast message includes a clean full link for rich metadata preview.
 */
export function ensurePreviewUrlInMessage(message: string, siteUrl: string): string {
  const cleanMsg = message.trim();
  const cleanUrl = siteUrl.trim().replace(/\/+$/, '');
  if (!cleanUrl) return cleanMsg;
  if (cleanMsg.includes(cleanUrl)) return cleanMsg;
  if (/https?:\/\/\S+/i.test(cleanMsg)) return cleanMsg;
  return `${cleanMsg}\n\n${cleanUrl}`;
}
