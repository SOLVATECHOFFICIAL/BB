import type { FreeAccessDailyMessage } from './freeAccess.ts';

export const LAGOS_TIMEZONE = 'Africa/Lagos';
export const LAGOS_OFFSET_LABEL = 'WAT';
export const LAGOS_OFFSET_ISO = '+01:00';
/** Nigeria (Africa/Lagos) observes UTC+1 year-round with no DST. */
export const LAGOS_OFFSET_MS = 3_600_000;
export const MAX_SCHEDULED_ITEMS = 40;
/** Require at least 1 minute between consecutive windows so ON/OFF transitions stay distinct. */
export const SCHEDULE_MIN_GAP_MS = 60_000;

export type FreeAccessScheduleKind = 'window' | 'close_live';
export type FreeAccessScheduleSource = 'manual' | 'ai';

export interface FreeAccessScheduleItem {
  id: string;
  kind: FreeAccessScheduleKind;
  title: string;
  announcementMessage: string;
  dailyMessages: FreeAccessDailyMessage[];
  /** ISO timestamp when Global Free Access turns ON. Always null when kind === 'close_live'. */
  startAt: string | null;
  /** ISO timestamp when Global Free Access turns OFF. Null means "Until further notice" (last item only). */
  endAt: string | null;
  /** Scheduled auto-ON only sends in-app + web/device push notifications (never WhatsApp). */
  notifyInApp: boolean;
  source: FreeAccessScheduleSource;
  createdAt: string;
  createdBy: string | null;
  onFiredAt?: string | null;
  offFiredAt?: string | null;
  manuallyStoppedAt?: string | null;
}

export interface FreeAccessScheduleInput {
  id?: string;
  kind?: FreeAccessScheduleKind;
  title?: string;
  announcementMessage?: string;
  dailyMessages?: FreeAccessDailyMessage[];
  startAt?: string | null;
  endAt?: string | null;
  notifyInApp?: boolean;
  source?: FreeAccessScheduleSource;
}

export type FreeAccessScheduleStepStatus =
  | 'armed'
  | 'grey_already_on'
  | 'grey_already_off'
  | 'grey_waiting'
  | 'done';

export interface FreeAccessEvaluatedScheduleItem {
  item: FreeAccessScheduleItem;
  isOpenEnded: boolean;
  onStepStatus: FreeAccessScheduleStepStatus | null;
  onStepReason: string | null;
  offStepStatus: FreeAccessScheduleStepStatus | null;
  offStepReason: string | null;
  isArmed: boolean;
  isGreyed: boolean;
}

export interface FreeAccessNextScheduledAction {
  type: 'on' | 'off';
  scheduleId: string;
  title: string;
  atIso: string;
  atMs: number;
  label: string;
}

export interface FreeAccessScheduleEvaluation {
  items: FreeAccessEvaluatedScheduleItem[];
  nextAction: FreeAccessNextScheduledAction | null;
  lagosNowIso: string;
  lagosNowLabel: string;
  switchIsOn: boolean;
}

export interface FreeAccessScheduleValidationResult {
  ok: boolean;
  error: string | null;
  normalized?: {
    kind: FreeAccessScheduleKind;
    startAt: string | null;
    endAt: string | null;
    startMs: number | null;
    endMs: number | null;
  };
}

export type DueScheduleAction =
  | { type: 'retire_past'; retireIds: string[]; markOffFiredIds: string[] }
  | { type: 'activate'; schedule: FreeAccessScheduleItem }
  | { type: 'deactivate'; schedule: FreeAccessScheduleItem }
  | null;

export const MANUAL_OFF_GREY_MESSAGE =
  'The button is off now — only a scheduled ON will trigger it back on.';

const PAD2 = (n: number): string => String(Math.floor(Math.abs(n))).padStart(2, '0');

export interface LagosDateParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

/** Extracts calendar parts in Africa/Lagos (UTC+1, no DST). */
export function getLagosDateParts(input: number | string | Date = Date.now()): LagosDateParts {
  const ms =
    typeof input === 'number'
      ? input
      : input instanceof Date
      ? input.getTime()
      : Date.parse(input);
  const shifted = new Date(ms + LAGOS_OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
    second: shifted.getUTCSeconds(),
  };
}

/** Converts Africa/Lagos local wall time parts to a UTC epoch timestamp (ms). */
export function lagosPartsToMs(parts: {
  year: number;
  month: number;
  day: number;
  hour?: number;
  minute?: number;
  second?: number;
}): number {
  return (
    Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour ?? 0,
      parts.minute ?? 0,
      parts.second ?? 0
    ) - LAGOS_OFFSET_MS
  );
}

/** Formats a UTC timestamp or ISO string into a YYYY-MM-DDTHH:mm string in Lagos time. */
export function formatLagosInputValue(input: number | string | Date): string {
  const p = getLagosDateParts(input);
  return `${p.year}-${PAD2(p.month)}-${PAD2(p.day)}T${PAD2(p.hour)}:${PAD2(p.minute)}`;
}

/**
 * Parses an ISO string with timezone offset or a naive "YYYY-MM-DDTHH:mm(:ss)"
 * interpreted strictly in Africa/Lagos (UTC+1). Returns canonical UTC ISO string or null.
 */
export function parseLagosDateTimeToIso(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Explicit timezone (Z or ±HH:mm / ±HHmm)
  if (/(Z|[+-]\d{2}:?\d{2})$/i.test(trimmed)) {
    const ms = Date.parse(trimmed);
    return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
  }

  // Naive local datetime: YYYY-MM-DDTHH:mm(:ss) or YYYY-MM-DD HH:mm(:ss)
  const match = trimmed.match(
    /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?$/
  );
  if (match) {
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const hour = Number(match[4]);
    const minute = Number(match[5]);
    const second = Number(match[6] || 0);
    if (
      month < 1 ||
      month > 12 ||
      day < 1 ||
      day > 31 ||
      hour < 0 ||
      hour > 23 ||
      minute < 0 ||
      minute > 59 ||
      second < 0 ||
      second > 59
    ) {
      return null;
    }
    const ms = lagosPartsToMs({ year, month, day, hour, minute, second });
    // Guard against invalid calendar rollover (e.g., Feb 30)
    const check = getLagosDateParts(ms);
    if (check.year !== year || check.month !== month || check.day !== day) {
      return null;
    }
    return new Date(ms).toISOString();
  }

  return null;
}

/** Formats a UTC timestamp or ISO string into a readable Africa/Lagos label. */
export function formatLagosDateTime(input: number | string | null | undefined): string {
  if (input === null || input === undefined || input === '') return 'Until further notice';
  const ms = typeof input === 'number' ? input : Date.parse(input);
  if (!Number.isFinite(ms)) return 'Invalid time';
  try {
    const formatted = new Intl.DateTimeFormat('en-NG', {
      timeZone: LAGOS_TIMEZONE,
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    }).format(new Date(ms));
    return `${formatted} ${LAGOS_OFFSET_LABEL}`;
  } catch {
    const p = getLagosDateParts(ms);
    const h12 = p.hour % 12 || 12;
    const ampm = p.hour >= 12 ? 'PM' : 'AM';
    return `${p.year}-${PAD2(p.month)}-${PAD2(p.day)} ${h12}:${PAD2(p.minute)} ${ampm} ${LAGOS_OFFSET_LABEL}`;
  }
}

export function formatLagosTimeOnly(input: number | string | null | undefined): string {
  if (input === null || input === undefined || input === '') return 'Until further notice';
  const ms = typeof input === 'number' ? input : Date.parse(input);
  if (!Number.isFinite(ms)) return 'Invalid time';
  try {
    return `${new Intl.DateTimeFormat('en-NG', {
      timeZone: LAGOS_TIMEZONE,
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    }).format(new Date(ms))} ${LAGOS_OFFSET_LABEL}`;
  } catch {
    const p = getLagosDateParts(ms);
    const h12 = p.hour % 12 || 12;
    const ampm = p.hour >= 12 ? 'PM' : 'AM';
    return `${h12}:${PAD2(p.minute)} ${ampm} ${LAGOS_OFFSET_LABEL}`;
  }
}

export function formatLagosNowIso(nowMs = Date.now()): string {
  const p = getLagosDateParts(nowMs);
  return `${p.year}-${PAD2(p.month)}-${PAD2(p.day)}T${PAD2(p.hour)}:${PAD2(p.minute)}:${PAD2(p.second)}${LAGOS_OFFSET_ISO}`;
}

export function formatCountdownDuration(remainingMs: number): string {
  if (!Number.isFinite(remainingMs) || remainingMs <= 0) return 'now';
  const totalSec = Math.ceil(remainingMs / 1000);
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;
  if (days > 0) return `${days}d ${hours}h ${minutes}m`;
  if (hours > 0) return `${hours}h ${minutes}m ${PAD2(seconds)}s`;
  if (minutes > 0) return `${minutes}m ${PAD2(seconds)}s`;
  return `${seconds}s`;
}

function parseMs(iso: string | null | undefined): number | null {
  if (!iso || typeof iso !== 'string') return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

/** Sorts schedules cleanly: close_live first, then window items chronologically by startAt. */
export function sortSchedules(items: FreeAccessScheduleItem[]): FreeAccessScheduleItem[] {
  return [...items].sort((a, b) => {
    if (a.kind === 'close_live' && b.kind !== 'close_live') return -1;
    if (b.kind === 'close_live' && a.kind !== 'close_live') return 1;
    const aKey = parseMs(a.kind === 'close_live' ? a.endAt : a.startAt) ?? Number.MAX_SAFE_INTEGER;
    const bKey = parseMs(b.kind === 'close_live' ? b.endAt : b.startAt) ?? Number.MAX_SAFE_INTEGER;
    return aKey - bKey;
  });
}

function getIntervalLabel(item: FreeAccessScheduleItem): string {
  if (item.kind === 'close_live') {
    return `Live now → ${formatLagosDateTime(item.endAt)}`;
  }
  const endLabel = item.endAt ? formatLagosDateTime(item.endAt) : 'Until further notice';
  return `${formatLagosDateTime(item.startAt)} → ${endLabel}`;
}

/**
 * Validates a single candidate schedule against:
 * 1) Africa/Lagos past-date / past-time rules
 * 2) Strict switch-start alternating rules (close_live only allowed first when switch is ON)
 * 3) "Until further notice" allowed ONLY as the final item
 * 4) Zero overlaps / no schedule inside a schedule (including the currently live ON span)
 */
export function validateFreeAccessScheduleCandidate(params: {
  candidate: FreeAccessScheduleInput;
  existingSchedules: FreeAccessScheduleItem[];
  isSwitchCurrentlyOn: boolean;
  nowMs?: number;
  ignoreId?: string | null;
  allowExistingStartInPast?: boolean;
}): FreeAccessScheduleValidationResult {
  const nowMs = params.nowMs ?? Date.now();
  const kind: FreeAccessScheduleKind =
    params.candidate.kind === 'close_live' ? 'close_live' : 'window';
  const others = sortSchedules(
    (params.existingSchedules || []).filter((s) => s.id !== params.ignoreId)
  );

  if (others.length >= MAX_SCHEDULED_ITEMS && !params.ignoreId) {
    return {
      ok: false,
      error: `Maximum of ${MAX_SCHEDULED_ITEMS} scheduled items reached. Remove an old schedule first.`,
    };
  }

  if (kind === 'close_live') {
    if (!params.isSwitchCurrentlyOn) {
      return {
        ok: false,
        error:
          'Global Free Access is OFF right now — the next schedule must start with ON (not OFF).',
      };
    }
    const existingCloseLive = others.find((s) => s.kind === 'close_live');
    if (existingCloseLive) {
      return {
        ok: false,
        error: `There is already an auto-OFF schedule for the live switch (${formatLagosDateTime(existingCloseLive.endAt)}). Edit or remove it first.`,
      };
    }
    const endIso = parseLagosDateTimeToIso(params.candidate.endAt);
    if (!endIso) {
      return {
        ok: false,
        error: 'Pick a valid Lagos date and time to turn OFF the live switch.',
      };
    }
    const endMs = Date.parse(endIso);
    if (endMs <= nowMs) {
      return {
        ok: false,
        error: `Auto-OFF time must be in the future (current Lagos time is ${formatLagosDateTime(nowMs)}).`,
      };
    }

    // Must end cleanly before any scheduled ON window starts (no putting a schedule inside a schedule)
    for (const ex of others) {
      if (ex.kind !== 'window') continue;
      const exStart = parseMs(ex.startAt);
      if (exStart === null) continue;
      if (endMs + SCHEDULE_MIN_GAP_MS > exStart) {
        return {
          ok: false,
          error: `Conflicts with "${ex.title}" (${getIntervalLabel(ex)}). The live auto-OFF must finish at least 1 minute before the next ON schedule starts.`,
        };
      }
    }

    return {
      ok: true,
      error: null,
      normalized: {
        kind: 'close_live',
        startAt: null,
        endAt: endIso,
        startMs: null,
        endMs,
      },
    };
  }

  // kind === 'window' (ON -> OFF or ON -> Until further notice)
  const startIso = parseLagosDateTimeToIso(params.candidate.startAt);
  if (!startIso) {
    return {
      ok: false,
      error: 'Pick a valid Lagos start date and time (ON).',
    };
  }
  const startMs = Date.parse(startIso);

  if (!params.allowExistingStartInPast && startMs <= nowMs) {
    return {
      ok: false,
      error: `You cannot schedule a past date or time. Pick a time after ${formatLagosDateTime(nowMs)}.`,
    };
  }

  const rawEnd =
    typeof params.candidate.endAt === 'string' ? params.candidate.endAt.trim() : params.candidate.endAt;
  let endIso: string | null = null;
  let endMs: number | null = null;
  if (rawEnd !== null && rawEnd !== undefined && rawEnd !== '') {
    endIso = parseLagosDateTimeToIso(rawEnd);
    if (!endIso) {
      return {
        ok: false,
        error: 'Pick a valid Lagos closing date and time (OFF), or choose "Until further notice".',
      };
    }
    endMs = Date.parse(endIso);
    if (endMs <= nowMs) {
      return {
        ok: false,
        error: `The OFF time cannot be in the past (current Lagos time is ${formatLagosDateTime(nowMs)}).`,
      };
    }
    if (endMs <= startMs) {
      return {
        ok: false,
        error: 'The OFF time must be after the ON start time.',
      };
    }
    if (endMs - startMs < SCHEDULE_MIN_GAP_MS) {
      return {
        ok: false,
        error: 'Each scheduled window must last at least 1 minute.',
      };
    }
  }

  const candidateEndEffective = endMs ?? Number.POSITIVE_INFINITY;

  for (const ex of others) {
    if (ex.kind === 'close_live') {
      const liveEndMs = parseMs(ex.endAt);
      if (liveEndMs === null) continue;
      // Live span [nowMs, liveEndMs] is locked — nothing can start before/inside it!
      if (startMs < liveEndMs + SCHEDULE_MIN_GAP_MS) {
        return {
          ok: false,
          error: `You cannot put a schedule inside the active live window ending ${formatLagosDateTime(liveEndMs)}. Start at least 1 minute after it turns OFF.`,
        };
      }
      continue;
    }

    const exStartMs = parseMs(ex.startAt);
    const exEndMs = parseMs(ex.endAt);
    if (exStartMs === null) continue;

    // Open-ended rule: "Until further notice" ONLY allowed as the very last schedule
    if (exEndMs === null && startMs >= exStartMs) {
      return {
        ok: false,
        error: `You already have an "Until further notice" schedule before this ("${ex.title}" starting ${formatLagosDateTime(exStartMs)}). Set an end time on it or remove it first.`,
      };
    }
    if (endMs === null && exStartMs >= startMs) {
      return {
        ok: false,
        error: `"Until further notice" can only be used on the very last schedule. "${ex.title}" (${formatLagosDateTime(exStartMs)}) comes after this — pick an OFF time or remove the later schedule first.`,
      };
    }

    const exEndEffective = exEndMs ?? Number.POSITIVE_INFINITY;

    // Strict non-overlapping + minimum 1-minute gap between consecutive windows
    const overlapsOrTooClose =
      startMs < exEndEffective + SCHEDULE_MIN_GAP_MS &&
      exStartMs < candidateEndEffective + SCHEDULE_MIN_GAP_MS;

    if (overlapsOrTooClose) {
      return {
        ok: false,
        error: `Conflicts with "${ex.title}" (${getIntervalLabel(ex)}). You cannot place a schedule inside or overlapping another schedule (leave at least 1 minute between windows).`,
      };
    }
  }

  return {
    ok: true,
    error: null,
    normalized: {
      kind: 'window',
      startAt: startIso,
      endAt: endIso,
      startMs,
      endMs,
    },
  };
}

/**
 * Validates a batch of candidate schedules sequentially (e.g., drafted by the AI wizard).
 * Returns accepted normalized items and descriptive errors for any rejected ones.
 */
export function validateScheduleBatch(params: {
  candidates: FreeAccessScheduleInput[];
  existingSchedules: FreeAccessScheduleItem[];
  isSwitchCurrentlyOn: boolean;
  nowMs?: number;
}): {
  accepted: Array<{
    input: FreeAccessScheduleInput;
    normalized: NonNullable<FreeAccessScheduleValidationResult['normalized']>;
  }>;
  rejected: Array<{ input: FreeAccessScheduleInput; error: string }>;
} {
  const nowMs = params.nowMs ?? Date.now();
  const working: FreeAccessScheduleItem[] = [...(params.existingSchedules || [])];
  const accepted: Array<{
    input: FreeAccessScheduleInput;
    normalized: NonNullable<FreeAccessScheduleValidationResult['normalized']>;
  }> = [];
  const rejected: Array<{ input: FreeAccessScheduleInput; error: string }> = [];

  for (const input of params.candidates || []) {
    const check = validateFreeAccessScheduleCandidate({
      candidate: input,
      existingSchedules: working,
      isSwitchCurrentlyOn: params.isSwitchCurrentlyOn,
      nowMs,
    });
    if (!check.ok || !check.normalized) {
      rejected.push({ input, error: check.error || 'Invalid schedule rule.' });
      continue;
    }
    accepted.push({ input, normalized: check.normalized });
    working.push({
      id: `tmp_${working.length}_${Math.random().toString(36).slice(2, 6)}`,
      kind: check.normalized.kind,
      title: (input.title || 'Free Access').trim().slice(0, 120) || 'Free Access',
      announcementMessage: (input.announcementMessage || 'Free access is live!').trim().slice(0, 500),
      dailyMessages: Array.isArray(input.dailyMessages) ? input.dailyMessages : [],
      startAt: check.normalized.startAt,
      endAt: check.normalized.endAt,
      notifyInApp: input.notifyInApp !== false,
      source: input.source === 'ai' ? 'ai' : 'manual',
      createdAt: new Date(nowMs).toISOString(),
      createdBy: null,
    });
  }

  return { accepted, rejected };
}

/**
 * Evaluates all scheduled items into strict vice-versa armed vs grey states:
 * - When the real switch is ON: only the NEXT OFF step is armed; all ON steps stay grey.
 * - When the real switch is OFF: only the NEXT ON step is armed; all OFF steps stay grey
 *   with the exact message explaining only a scheduled ON triggers it back on.
 */
export function evaluateFreeAccessSchedules(params: {
  schedules: FreeAccessScheduleItem[];
  isSwitchCurrentlyOn: boolean;
  nowMs?: number;
}): FreeAccessScheduleEvaluation {
  const nowMs = params.nowMs ?? Date.now();
  const sorted = sortSchedules(params.schedules || []);
  const switchIsOn = Boolean(params.isSwitchCurrentlyOn);

  let armedOnAssigned = false;
  let armedOffAssigned = false;
  let nextAction: FreeAccessNextScheduledAction | null = null;

  const items: FreeAccessEvaluatedScheduleItem[] = sorted.map((item) => {
    const isOpenEnded = item.kind === 'window' && item.endAt === null;
    const onDone = item.kind === 'window' && Boolean(item.onFiredAt);
    const offDone = Boolean(item.endAt) && Boolean(item.offFiredAt);

    let onStepStatus: FreeAccessScheduleStepStatus | null = null;
    let onStepReason: string | null = null;
    let offStepStatus: FreeAccessScheduleStepStatus | null = null;
    let offStepReason: string | null = null;

    if (item.kind === 'window') {
      if (onDone) {
        onStepStatus = 'done';
        onStepReason = `Turned ON at ${formatLagosDateTime(item.onFiredAt)}.`;
      } else if (switchIsOn) {
        onStepStatus = 'grey_already_on';
        onStepReason = 'Waiting in line — the button is ON right now. Only an OFF can happen next.';
      } else if (!armedOnAssigned) {
        armedOnAssigned = true;
        onStepStatus = 'armed';
        onStepReason = 'Next in line — turns Global Free Access ON automatically.';
        const atMs = parseMs(item.startAt);
        if (atMs !== null && (!nextAction || atMs < nextAction.atMs)) {
          nextAction = {
            type: 'on',
            scheduleId: item.id,
            title: item.title,
            atIso: item.startAt!,
            atMs,
            label: formatLagosDateTime(atMs),
          };
        }
      } else {
        onStepStatus = 'grey_waiting';
        onStepReason = 'Queued after an earlier schedule.';
      }
    }

    if (item.endAt) {
      if (offDone) {
        offStepStatus = 'done';
        offStepReason = `Turned OFF at ${formatLagosDateTime(item.offFiredAt)}.`;
      } else if (!switchIsOn) {
        offStepStatus = 'grey_already_off';
        offStepReason = MANUAL_OFF_GREY_MESSAGE;
      } else if (!armedOffAssigned) {
        armedOffAssigned = true;
        offStepStatus = 'armed';
        offStepReason = 'Next in line — turns Global Free Access OFF automatically.';
        const atMs = parseMs(item.endAt);
        if (atMs !== null && (!nextAction || atMs < nextAction.atMs)) {
          nextAction = {
            type: 'off',
            scheduleId: item.id,
            title: item.title,
            atIso: item.endAt,
            atMs,
            label: formatLagosDateTime(atMs),
          };
        }
      } else {
        offStepStatus = 'grey_waiting';
        offStepReason = 'Waiting for its turn to turn OFF.';
      }
    }

    const isArmed = onStepStatus === 'armed' || offStepStatus === 'armed';
    const isGreyed = !isArmed && onStepStatus !== 'done' && offStepStatus !== 'done';

    return {
      item,
      isOpenEnded,
      onStepStatus,
      onStepReason,
      offStepStatus,
      offStepReason,
      isArmed,
      isGreyed,
    };
  });

  return {
    items,
    nextAction,
    lagosNowIso: formatLagosNowIso(nowMs),
    lagosNowLabel: formatLagosDateTime(nowMs),
    switchIsOn,
  };
}

/**
 * Computes the single next automated transition the background scheduler should execute.
 * Enforces strict vice-versa safety:
 * - Never fires ON when the switch is already ON.
 * - Never fires OFF when the switch is already OFF.
 * - Retires expired/already-passed items safely without firing stale switches.
 */
export function computeDueFreeAccessScheduleAction(params: {
  schedules: FreeAccessScheduleItem[];
  isSwitchCurrentlyOn: boolean;
  nowMs?: number;
}): DueScheduleAction {
  const nowMs = params.nowMs ?? Date.now();
  const sorted = sortSchedules(params.schedules || []);
  const retireIds: string[] = [];
  const markOffFiredIds: string[] = [];

  // Clean up any items whose end time already passed while the switch is OFF
  if (!params.isSwitchCurrentlyOn) {
    for (const s of sorted) {
      const endMs = parseMs(s.endAt);
      if (endMs !== null && endMs <= nowMs) {
        retireIds.push(s.id);
      }
    }
    if (retireIds.length > 0) {
      return { type: 'retire_past', retireIds, markOffFiredIds };
    }

    // Only the FIRST due window whose ON hasn't fired yet and whose end hasn't passed may fire ON
    for (const s of sorted) {
      if (s.kind !== 'window' || s.onFiredAt) continue;
      const startMs = parseMs(s.startAt);
      const endMs = parseMs(s.endAt);
      if (startMs === null) continue;
      if (startMs <= nowMs && (endMs === null || nowMs < endMs)) {
        return { type: 'activate', schedule: s };
      }
    }
    return null;
  }

  // Switch is currently ON: never fire ON; only fire the earliest due OFF!
  for (const s of sorted) {
    if (!s.endAt || s.offFiredAt) continue;
    const endMs = parseMs(s.endAt);
    if (endMs !== null && endMs <= nowMs) {
      return { type: 'deactivate', schedule: s };
    }
  }

  return null;
}
