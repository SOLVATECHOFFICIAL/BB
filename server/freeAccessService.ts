import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  EMPTY_FREE_ACCESS_STATE,
  MAX_STORED_WINDOWS,
  buildPublicFreeAccessStatus,
  ensurePreviewUrlInMessage,
  type FreeAccessActiveEvent,
  type FreeAccessAdminStatus,
  type FreeAccessChatMessage,
  type FreeAccessDailyMessage,
  type FreeAccessDraft,
  type FreeAccessPublicStatus,
  type FreeAccessRejectedScheduleDraft,
  type FreeAccessState,
  type FreeAccessWindow,
} from '../src/utils/freeAccess.ts';
import {
  MAX_SCHEDULED_ITEMS,
  computeDueFreeAccessScheduleAction,
  evaluateFreeAccessSchedules,
  formatLagosDateTime,
  formatLagosNowIso,
  parseLagosDateTimeToIso,
  sortSchedules,
  validateFreeAccessScheduleCandidate,
  validateScheduleBatch,
  type DueScheduleAction,
  type FreeAccessScheduleInput,
  type FreeAccessScheduleItem,
} from '../src/utils/freeAccessSchedule.ts';
import { DEFAULT_PUBLIC_SITE_URL, PHANTOM_BRAND } from '../src/utils/branding.ts';
import {
  FAST_CHAT_MODELS,
  buildFastGenerationConfig,
  getGeminiClient,
  isFallbackableModelError,
} from './geminiService.ts';
import {
  isMongoAppStateConfigured,
  mongoGetBotConfigDoc,
  mongoUpsertBotConfigDoc,
} from './mongoAppStateStore.ts';
import { bumpConfigSyncVersion } from './adminSyncVersion.ts';

const FREE_ACCESS_DOC_ID = 'system:free_access';
const FREE_ACCESS_FILE_PATH = path.resolve(process.cwd(), 'data', 'free-access.json');

let cachedState: FreeAccessState | null = null;
let loadedOnce = false;
const listeners = new Set<(status: FreeAccessPublicStatus) => void>();

export class FreeAccessScheduleError extends Error {
  public readonly statusCode: number;
  public readonly code: string;

  constructor(message: string, statusCode = 400, code = 'SCHEDULE_INVALID') {
    super(message);
    this.name = 'FreeAccessScheduleError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export function subscribeFreeAccessUpdates(
  listener: (status: FreeAccessPublicStatus) => void
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function resolvePublicSiteUrl(): string {
  const configured = (process.env.APP_URL || process.env.PUBLIC_SITE_URL || '')
    .trim()
    .replace(/\/+$/, '');
  if (configured && /^https?:\/\//i.test(configured)) return configured;
  return DEFAULT_PUBLIC_SITE_URL;
}

function sanitizeDailyMessages(raw: unknown): FreeAccessDailyMessage[] {
  if (!Array.isArray(raw)) return [];
  const out: FreeAccessDailyMessage[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const dayOffset = Math.floor(Number(obj.dayOffset));
    const label = typeof obj.label === 'string' ? obj.label.trim().slice(0, 80) : '';
    const message = typeof obj.message === 'string' ? obj.message.trim().slice(0, 500) : '';
    if (!Number.isFinite(dayOffset) || dayOffset < 0 || dayOffset > 60 || !message) continue;
    if (!out.some((x) => x.dayOffset === dayOffset)) {
      out.push({ dayOffset, label: label || `Day ${dayOffset + 1}`, message });
    }
  }
  out.sort((a, b) => a.dayOffset - b.dayOffset);
  return out;
}

function sanitizeWindows(raw: unknown): FreeAccessWindow[] {
  if (!Array.isArray(raw)) return [];
  const out: FreeAccessWindow[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const id = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : '';
    const title = typeof obj.title === 'string' ? obj.title.trim().slice(0, 120) : 'Free Access';
    const startedAt = typeof obj.startedAt === 'string' ? obj.startedAt : '';
    const endedAt = typeof obj.endedAt === 'string' ? obj.endedAt : '';
    if (!id || !startedAt || !endedAt) continue;
    const s = Date.parse(startedAt);
    const e = Date.parse(endedAt);
    if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s) continue;
    out.push({ id, title, startedAt, endedAt });
  }
  return out.slice(-MAX_STORED_WINDOWS);
}

function sanitizeSchedules(raw: unknown): FreeAccessScheduleItem[] {
  if (!Array.isArray(raw)) return [];
  const out: FreeAccessScheduleItem[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const id = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : '';
    if (!id) continue;
    const kind = obj.kind === 'close_live' ? 'close_live' : 'window';
    const title =
      typeof obj.title === 'string' && obj.title.trim()
        ? obj.title.trim().slice(0, 120)
        : kind === 'close_live'
        ? 'Scheduled Auto-OFF'
        : 'Global Free Access';
    const announcementMessage =
      typeof obj.announcementMessage === 'string' && obj.announcementMessage.trim()
        ? obj.announcementMessage.trim().slice(0, 500)
        : 'Everyone gets free access right now! If you already have a plan, your licence time is safely paused and resumes from the exact second it stopped when this event ends.';
    const startAt = kind === 'close_live' ? null : parseLagosDateTimeToIso(obj.startAt as string);
    const endAt =
      obj.endAt === null || obj.endAt === undefined || obj.endAt === ''
        ? null
        : parseLagosDateTimeToIso(obj.endAt as string);

    if (kind === 'close_live' && !endAt) continue;
    if (kind === 'window' && !startAt) continue;
    if (kind === 'window' && startAt && endAt && Date.parse(endAt) <= Date.parse(startAt)) continue;

    out.push({
      id,
      kind,
      title,
      announcementMessage,
      dailyMessages: sanitizeDailyMessages(obj.dailyMessages),
      startAt,
      endAt,
      notifyInApp: obj.notifyInApp !== false,
      source: obj.source === 'ai' ? 'ai' : 'manual',
      createdAt:
        typeof obj.createdAt === 'string' && Number.isFinite(Date.parse(obj.createdAt))
          ? obj.createdAt
          : new Date().toISOString(),
      createdBy: typeof obj.createdBy === 'string' ? obj.createdBy : null,
      onFiredAt:
        typeof obj.onFiredAt === 'string' && Number.isFinite(Date.parse(obj.onFiredAt))
          ? obj.onFiredAt
          : null,
      offFiredAt:
        typeof obj.offFiredAt === 'string' && Number.isFinite(Date.parse(obj.offFiredAt))
          ? obj.offFiredAt
          : null,
      manuallyStoppedAt:
        typeof obj.manuallyStoppedAt === 'string' &&
        Number.isFinite(Date.parse(obj.manuallyStoppedAt))
          ? obj.manuallyStoppedAt
          : null,
    });
  }
  return sortSchedules(out).slice(0, MAX_SCHEDULED_ITEMS);
}

function normalizePersistedState(raw: unknown): FreeAccessState | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const active = Boolean(obj.active);
  const windows = sanitizeWindows(obj.windows);
  const schedules = sanitizeSchedules(obj.schedules);
  const updatedAt = typeof obj.updatedAt === 'string' ? obj.updatedAt : null;

  let currentEvent: FreeAccessActiveEvent | null = null;
  if (active && obj.currentEvent && typeof obj.currentEvent === 'object') {
    const ev = obj.currentEvent as Record<string, unknown>;
    const id = typeof ev.id === 'string' && ev.id.trim() ? ev.id.trim() : '';
    const title = typeof ev.title === 'string' ? ev.title.trim().slice(0, 120) : '';
    const announcementMessage =
      typeof ev.announcementMessage === 'string' ? ev.announcementMessage.trim().slice(0, 500) : '';
    const whatsappMessage =
      typeof ev.whatsappMessage === 'string' ? ev.whatsappMessage.trim().slice(0, 1200) : '';
    const startedAt = typeof ev.startedAt === 'string' ? ev.startedAt : '';
    if (id && title && announcementMessage && startedAt && Number.isFinite(Date.parse(startedAt))) {
      currentEvent = {
        id,
        title,
        announcementMessage,
        whatsappMessage:
          whatsappMessage || ensurePreviewUrlInMessage(announcementMessage, resolvePublicSiteUrl()),
        dailyMessages: sanitizeDailyMessages(ev.dailyMessages),
        plannedDurationLabel:
          typeof ev.plannedDurationLabel === 'string' && ev.plannedDurationLabel.trim()
            ? ev.plannedDurationLabel.trim().slice(0, 80)
            : null,
        startedAt,
        startedBy: typeof ev.startedBy === 'string' ? ev.startedBy : null,
        notifyInApp: ev.notifyInApp !== false,
        notifyWhatsapp: Boolean(ev.notifyWhatsapp),
        scheduleId: typeof ev.scheduleId === 'string' ? ev.scheduleId : null,
      };
    }
  }

  return {
    active: Boolean(active && currentEvent),
    currentEvent,
    windows,
    schedules,
    updatedAt,
  };
}

async function readLocalFile(): Promise<FreeAccessState | null> {
  try {
    const raw = await fs.readFile(FREE_ACCESS_FILE_PATH, 'utf8');
    return normalizePersistedState(JSON.parse(raw));
  } catch {
    return null;
  }
}

async function writeLocalFile(state: FreeAccessState): Promise<void> {
  try {
    await fs.mkdir(path.dirname(FREE_ACCESS_FILE_PATH), { recursive: true });
    await fs.writeFile(FREE_ACCESS_FILE_PATH, JSON.stringify(state, null, 2), 'utf8');
  } catch {
    // Non-fatal in read-only runtimes
  }
}

async function ensureLoaded(): Promise<FreeAccessState> {
  if (loadedOnce && cachedState) return cachedState;

  let resolved: FreeAccessState | null = null;

  if (isMongoAppStateConfigured()) {
    try {
      const doc = await mongoGetBotConfigDoc(FREE_ACCESS_DOC_ID);
      resolved = normalizePersistedState(doc);
    } catch {
      // Fallback to local file
    }
  }

  if (!resolved) {
    resolved = await readLocalFile();
  }

  if (!resolved) {
    resolved = { ...EMPTY_FREE_ACCESS_STATE, schedules: [] };
  }

  cachedState = {
    ...resolved,
    schedules: sortSchedules(resolved.schedules || []),
  };
  loadedOnce = true;
  return cachedState;
}

async function persistState(next: FreeAccessState): Promise<FreeAccessPublicStatus> {
  const normalized: FreeAccessState = {
    ...next,
    schedules: sortSchedules(next.schedules || []).slice(0, MAX_SCHEDULED_ITEMS),
  };
  cachedState = normalized;
  loadedOnce = true;

  await writeLocalFile(normalized);

  if (isMongoAppStateConfigured()) {
    try {
      await mongoUpsertBotConfigDoc(FREE_ACCESS_DOC_ID, {
        active: normalized.active,
        currentEvent: normalized.currentEvent,
        windows: normalized.windows,
        schedules: normalized.schedules,
        updatedAt: normalized.updatedAt,
      });
    } catch {
      // Local file already persisted
    }
  }

  bumpConfigSyncVersion();

  const status = buildPublicFreeAccessStatus(normalized, Date.now());
  for (const listener of listeners) {
    try {
      listener(status);
    } catch {
      // Non-fatal listener error
    }
  }
  return status;
}

export function buildAdminFreeAccessStatus(
  state: FreeAccessState,
  nowMs = Date.now()
): FreeAccessAdminStatus {
  const schedules = sortSchedules(state.schedules || []);
  return {
    ...buildPublicFreeAccessStatus(state, nowMs),
    schedules,
    scheduleEvaluation: evaluateFreeAccessSchedules({
      schedules,
      isSwitchCurrentlyOn: Boolean(state.active),
      nowMs,
    }),
  };
}

/**
 * Synchronous read for hot-path access checks (returns last loaded state or EMPTY_FREE_ACCESS_STATE).
 */
export function getFreeAccessStateSync(): FreeAccessState {
  return cachedState ?? EMPTY_FREE_ACCESS_STATE;
}

export async function getFreeAccessState(): Promise<FreeAccessState> {
  return ensureLoaded();
}

export async function getFreeAccessPublicStatus(nowMs = Date.now()): Promise<FreeAccessPublicStatus> {
  const state = await ensureLoaded();
  return buildPublicFreeAccessStatus(state, nowMs);
}

export async function getFreeAccessAdminStatus(nowMs = Date.now()): Promise<FreeAccessAdminStatus> {
  const state = await ensureLoaded();
  return buildAdminFreeAccessStatus(state, nowMs);
}

export async function activateFreeAccess(params: {
  title: string;
  announcementMessage: string;
  whatsappMessage?: string;
  dailyMessages?: FreeAccessDailyMessage[];
  plannedDurationLabel?: string | null;
  notifyInApp?: boolean;
  notifyWhatsapp?: boolean;
  startedBy?: string | null;
  scheduleId?: string | null;
  nowMs?: number;
}): Promise<{ state: FreeAccessState; status: FreeAccessPublicStatus; adminStatus: FreeAccessAdminStatus }> {
  const current = await ensureLoaded();
  const nowMs = params.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const title = params.title.trim().slice(0, 120);
  const announcementMessage = params.announcementMessage.trim().slice(0, 500);
  if (title.length < 2) {
    throw new Error('Event title must be at least 2 characters.');
  }
  if (announcementMessage.length < 5) {
    throw new Error('Announcement message must be at least 5 characters.');
  }

  const siteUrl = resolvePublicSiteUrl();
  const isScheduled = Boolean(params.scheduleId);
  const whatsappMessage = ensurePreviewUrlInMessage(
    (params.whatsappMessage || announcementMessage).trim().slice(0, 1200),
    siteUrl
  );

  // If already active, close out the previous window cleanly first so pause math stays exact
  const nextWindows = [...current.windows];
  if (current.active && current.currentEvent) {
    const prevStart = Date.parse(current.currentEvent.startedAt);
    if (Number.isFinite(prevStart) && nowMs > prevStart) {
      nextWindows.push({
        id: current.currentEvent.id,
        title: current.currentEvent.title,
        startedAt: current.currentEvent.startedAt,
        endedAt: nowIso,
      });
    }
  }

  // Update schedule markers:
  // - If activated by a schedule, stamp onFiredAt on that item.
  // - If activated manually before a greyed-out future OFF time, clear manuallyStoppedAt so that OFF re-arms.
  const nextSchedules = (current.schedules || []).map((s) => {
    if (params.scheduleId && s.id === params.scheduleId) {
      return { ...s, onFiredAt: nowIso, manuallyStoppedAt: null };
    }
    if (!params.scheduleId && s.manuallyStoppedAt && s.endAt && Date.parse(s.endAt) > nowMs) {
      return { ...s, manuallyStoppedAt: null };
    }
    return s;
  });

  const event: FreeAccessActiveEvent = {
    id: `fa_${nowMs}_${crypto.randomBytes(3).toString('hex')}`,
    title,
    announcementMessage,
    whatsappMessage,
    dailyMessages: sanitizeDailyMessages(params.dailyMessages),
    plannedDurationLabel:
      typeof params.plannedDurationLabel === 'string' && params.plannedDurationLabel.trim()
        ? params.plannedDurationLabel.trim().slice(0, 80)
        : null,
    startedAt: nowIso,
    startedBy: params.startedBy ?? null,
    notifyInApp: params.notifyInApp !== false,
    // Scheduled auto-ON MUST NEVER send WhatsApp broadcasts.
    notifyWhatsapp: isScheduled ? false : Boolean(params.notifyWhatsapp),
    scheduleId: params.scheduleId ?? null,
  };

  const nextState: FreeAccessState = {
    active: true,
    currentEvent: event,
    windows: nextWindows.slice(-MAX_STORED_WINDOWS),
    schedules: nextSchedules,
    updatedAt: nowIso,
  };

  const status = await persistState(nextState);
  return { state: nextState, status, adminStatus: buildAdminFreeAccessStatus(nextState, nowMs) };
}

export async function deactivateFreeAccess(
  endedAtMs = Date.now(),
  options?: { completedScheduleId?: string | null }
): Promise<{
  state: FreeAccessState;
  status: FreeAccessPublicStatus;
  adminStatus: FreeAccessAdminStatus;
  closedWindow: FreeAccessWindow | null;
}> {
  const current = await ensureLoaded();
  const endedAtIso = new Date(endedAtMs).toISOString();
  const nextWindows = [...current.windows];
  let closedWindow: FreeAccessWindow | null = null;

  if (current.active && current.currentEvent) {
    const startMs = Date.parse(current.currentEvent.startedAt);
    if (Number.isFinite(startMs) && endedAtMs > startMs) {
      closedWindow = {
        id: current.currentEvent.id,
        title: current.currentEvent.title,
        startedAt: current.currentEvent.startedAt,
        endedAt: endedAtIso,
      };
      nextWindows.push(closedWindow);
    }
  }

  let nextSchedules = [...(current.schedules || [])];
  if (options?.completedScheduleId) {
    // Scheduled OFF completed: retire the finished item cleanly so the next ON becomes armed.
    nextSchedules = nextSchedules.filter((s) => s.id !== options.completedScheduleId);
  } else {
    // Manual OFF: keep any future-ending OFF item visible so it turns GREY with the
    // "button is off now — only a scheduled ON will trigger it back on" notice.
    nextSchedules = nextSchedules.map((s) => {
      if (s.endAt && Date.parse(s.endAt) > endedAtMs) {
        return {
          ...s,
          manuallyStoppedAt: endedAtIso,
        };
      }
      return s;
    });
    // Drop any close_live item whose end already passed
    nextSchedules = nextSchedules.filter((s) => {
      if (s.kind === 'close_live' && s.endAt && Date.parse(s.endAt) <= endedAtMs) return false;
      return true;
    });
  }

  const nextState: FreeAccessState = {
    active: false,
    currentEvent: null,
    windows: nextWindows.slice(-MAX_STORED_WINDOWS),
    schedules: nextSchedules,
    updatedAt: endedAtIso,
  };

  const status = await persistState(nextState);
  return {
    state: nextState,
    status,
    adminStatus: buildAdminFreeAccessStatus(nextState, endedAtMs),
    closedWindow,
  };
}

export async function addFreeAccessSchedule(params: {
  input: FreeAccessScheduleInput;
  createdBy?: string | null;
  nowMs?: number;
}): Promise<{ item: FreeAccessScheduleItem; adminStatus: FreeAccessAdminStatus }> {
  const current = await ensureLoaded();
  const nowMs = params.nowMs ?? Date.now();
  const existing = current.schedules || [];

  const check = validateFreeAccessScheduleCandidate({
    candidate: params.input,
    existingSchedules: existing,
    isSwitchCurrentlyOn: Boolean(current.active),
    nowMs,
  });
  if (!check.ok || !check.normalized) {
    throw new FreeAccessScheduleError(check.error || 'Invalid schedule.', 400, 'SCHEDULE_INVALID');
  }

  const defaultTitle =
    check.normalized.kind === 'close_live' ? 'Scheduled Auto-OFF' : 'Global Free Access';
  const defaultMsg =
    'Everyone gets free access right now! If you already have a plan, your licence time is safely paused and resumes from the exact second it stopped when this event ends.';

  const item: FreeAccessScheduleItem = {
    id: `fas_${nowMs}_${crypto.randomBytes(3).toString('hex')}`,
    kind: check.normalized.kind,
    title: (params.input.title || defaultTitle).trim().slice(0, 120) || defaultTitle,
    announcementMessage:
      (params.input.announcementMessage || defaultMsg).trim().slice(0, 500) || defaultMsg,
    dailyMessages: sanitizeDailyMessages(params.input.dailyMessages),
    startAt: check.normalized.startAt,
    endAt: check.normalized.endAt,
    // Always allow in-app + push on auto-ON unless explicitly disabled; NEVER WhatsApp.
    notifyInApp: params.input.notifyInApp !== false,
    source: params.input.source === 'ai' ? 'ai' : 'manual',
    createdAt: new Date(nowMs).toISOString(),
    createdBy: params.createdBy ?? null,
    onFiredAt: null,
    offFiredAt: null,
    manuallyStoppedAt: null,
  };

  const nextState: FreeAccessState = {
    ...current,
    schedules: sortSchedules([...existing, item]),
    updatedAt: new Date(nowMs).toISOString(),
  };
  await persistState(nextState);
  return { item, adminStatus: buildAdminFreeAccessStatus(nextState, nowMs) };
}

export async function addFreeAccessSchedulesBatch(params: {
  inputs: FreeAccessScheduleInput[];
  createdBy?: string | null;
  nowMs?: number;
}): Promise<{
  added: FreeAccessScheduleItem[];
  rejected: FreeAccessRejectedScheduleDraft[];
  adminStatus: FreeAccessAdminStatus;
}> {
  const current = await ensureLoaded();
  const nowMs = params.nowMs ?? Date.now();
  const existing = [...(current.schedules || [])];

  const batch = validateScheduleBatch({
    candidates: params.inputs,
    existingSchedules: existing,
    isSwitchCurrentlyOn: Boolean(current.active),
    nowMs,
  });

  if (batch.accepted.length === 0) {
    return {
      added: [],
      rejected: batch.rejected.map((r) => ({
        title: (r.input.title || 'Schedule').trim(),
        error: r.error,
      })),
      adminStatus: buildAdminFreeAccessStatus(current, nowMs),
    };
  }

  const defaultMsg =
    'Everyone gets free access right now! If you already have a plan, your licence time is safely paused and resumes from the exact second it stopped when this event ends.';

  const added: FreeAccessScheduleItem[] = batch.accepted.map((a, idx) => ({
    id: `fas_${nowMs}_${idx}_${crypto.randomBytes(2).toString('hex')}`,
    kind: a.normalized.kind,
    title:
      (a.input.title || (a.normalized.kind === 'close_live' ? 'Scheduled Auto-OFF' : 'Global Free Access'))
        .trim()
        .slice(0, 120) || 'Global Free Access',
    announcementMessage: (a.input.announcementMessage || defaultMsg).trim().slice(0, 500) || defaultMsg,
    dailyMessages: sanitizeDailyMessages(a.input.dailyMessages),
    startAt: a.normalized.startAt,
    endAt: a.normalized.endAt,
    notifyInApp: a.input.notifyInApp !== false,
    source: a.input.source === 'ai' ? 'ai' : 'manual',
    createdAt: new Date(nowMs).toISOString(),
    createdBy: params.createdBy ?? null,
    onFiredAt: null,
    offFiredAt: null,
    manuallyStoppedAt: null,
  }));

  const nextState: FreeAccessState = {
    ...current,
    schedules: sortSchedules([...existing, ...added]),
    updatedAt: new Date(nowMs).toISOString(),
  };
  await persistState(nextState);

  return {
    added,
    rejected: batch.rejected.map((r) => ({
      title: (r.input.title || 'Schedule').trim(),
      error: r.error,
    })),
    adminStatus: buildAdminFreeAccessStatus(nextState, nowMs),
  };
}

export async function updateFreeAccessSchedule(params: {
  id: string;
  input: FreeAccessScheduleInput;
  nowMs?: number;
}): Promise<{ item: FreeAccessScheduleItem; adminStatus: FreeAccessAdminStatus }> {
  const current = await ensureLoaded();
  const nowMs = params.nowMs ?? Date.now();
  const existing = current.schedules || [];
  const target = existing.find((s) => s.id === params.id);
  if (!target) {
    throw new FreeAccessScheduleError('Schedule item not found.', 404, 'SCHEDULE_NOT_FOUND');
  }

  const mergedCandidate: FreeAccessScheduleInput = {
    kind: params.input.kind ?? target.kind,
    title: params.input.title ?? target.title,
    announcementMessage: params.input.announcementMessage ?? target.announcementMessage,
    dailyMessages: params.input.dailyMessages ?? target.dailyMessages,
    startAt: params.input.startAt !== undefined ? params.input.startAt : target.startAt,
    endAt: params.input.endAt !== undefined ? params.input.endAt : target.endAt,
    notifyInApp: params.input.notifyInApp ?? target.notifyInApp,
    source: target.source,
  };

  const allowExistingStartInPast = Boolean(target.onFiredAt);
  const check = validateFreeAccessScheduleCandidate({
    candidate: mergedCandidate,
    existingSchedules: existing,
    isSwitchCurrentlyOn: Boolean(current.active),
    nowMs,
    ignoreId: target.id,
    allowExistingStartInPast,
  });
  if (!check.ok || !check.normalized) {
    throw new FreeAccessScheduleError(check.error || 'Invalid schedule update.', 400, 'SCHEDULE_INVALID');
  }

  const updated: FreeAccessScheduleItem = {
    ...target,
    kind: check.normalized.kind,
    title: (mergedCandidate.title || target.title).trim().slice(0, 120) || target.title,
    announcementMessage:
      (mergedCandidate.announcementMessage || target.announcementMessage).trim().slice(0, 500) ||
      target.announcementMessage,
    dailyMessages: sanitizeDailyMessages(mergedCandidate.dailyMessages),
    startAt: check.normalized.startAt,
    endAt: check.normalized.endAt,
    notifyInApp: mergedCandidate.notifyInApp !== false,
  };

  const nextState: FreeAccessState = {
    ...current,
    schedules: sortSchedules(existing.map((s) => (s.id === target.id ? updated : s))),
    updatedAt: new Date(nowMs).toISOString(),
  };
  await persistState(nextState);
  return { item: updated, adminStatus: buildAdminFreeAccessStatus(nextState, nowMs) };
}

export async function removeFreeAccessSchedule(
  id: string,
  nowMs = Date.now()
): Promise<{ removed: boolean; adminStatus: FreeAccessAdminStatus }> {
  const current = await ensureLoaded();
  const existing = current.schedules || [];
  const nextSchedules = existing.filter((s) => s.id !== id);
  if (nextSchedules.length === existing.length) {
    throw new FreeAccessScheduleError('Schedule item not found.', 404, 'SCHEDULE_NOT_FOUND');
  }
  const nextState: FreeAccessState = {
    ...current,
    schedules: sortSchedules(nextSchedules),
    updatedAt: new Date(nowMs).toISOString(),
  };
  await persistState(nextState);
  return { removed: true, adminStatus: buildAdminFreeAccessStatus(nextState, nowMs) };
}

export async function checkDueFreeAccessScheduleAction(
  nowMs = Date.now()
): Promise<DueScheduleAction> {
  const current = await ensureLoaded();
  return computeDueFreeAccessScheduleAction({
    schedules: current.schedules || [],
    isSwitchCurrentlyOn: Boolean(current.active),
    nowMs,
  });
}

export async function retireFreeAccessSchedules(
  retireIds: string[],
  nowMs = Date.now()
): Promise<FreeAccessAdminStatus> {
  const current = await ensureLoaded();
  const dropSet = new Set(retireIds);
  const nextSchedules = (current.schedules || []).filter((s) => !dropSet.has(s.id));
  const nextState: FreeAccessState = {
    ...current,
    schedules: sortSchedules(nextSchedules),
    updatedAt: new Date(nowMs).toISOString(),
  };
  await persistState(nextState);
  return buildAdminFreeAccessStatus(nextState, nowMs);
}

const FREE_ACCESS_ASSISTANT_SCHEMA = {
  type: 'object',
  properties: {
    reply: {
      type: 'string',
      description:
        'Friendly, concise conversational reply to the admin. Acknowledge their event/plan and any schedules drafted (mentioning Lagos/WAT times). Flag if a requested time is in the past or conflicts with an existing schedule.',
    },
    draft: {
      type: 'object',
      properties: {
        title: {
          type: 'string',
          description: 'Short catchy title (e.g. Christmas Eve Free Access)',
        },
        announcementMessage: {
          type: 'string',
          description:
            'Clear website notification message (under 360 chars) explaining what we are celebrating, that everyone gets free access right now, and reassuring paid/trial users that their existing plan is safely paused and resumes from the exact second it stopped once Free Access ends.',
        },
        whatsappMessage: {
          type: 'string',
          description:
            'Clean formatted WhatsApp message including the website URL so WhatsApp renders a link preview, explaining the free celebration and exact licence pause guarantee.',
        },
        plannedDurationLabel: {
          type: 'string',
          description: 'Human-readable planned duration like "6 hours", "Until further notice", etc.',
        },
        dailyMessages: {
          type: 'array',
          description:
            'Optional day-by-day message schedule starting at dayOffset 0 (today), 1 (tomorrow), 2 (day after tomorrow), etc., whenever the admin wants different text on each day.',
          items: {
            type: 'object',
            properties: {
              dayOffset: { type: 'number' },
              label: { type: 'string' },
              message: { type: 'string' },
            },
            required: ['dayOffset', 'label', 'message'],
          },
        },
        schedules: {
          type: 'array',
          description:
            'Optional automatic ON/OFF schedule items requested by the admin, strictly in Africa/Lagos (+01:00) ISO format. Each item is either a matched ON->OFF window (kind="window") or a closing OFF for an already-ON live switch (kind="close_live", only first item when switch is ON). endAt="" means "Until further notice" (ONLY allowed on the very last item). Never overlap, leave at least 1 minute between windows, and never schedule times in the past.',
          items: {
            type: 'object',
            properties: {
              kind: { type: 'string', enum: ['window', 'close_live'] },
              title: { type: 'string' },
              announcementMessage: { type: 'string' },
              startAt: {
                type: 'string',
                description:
                  'Lagos ISO timestamp with +01:00 offset (e.g. "2026-12-24T16:00:00+01:00"). Use empty string "" only if kind="close_live".',
              },
              endAt: {
                type: 'string',
                description:
                  'Lagos ISO timestamp with +01:00 offset (e.g. "2026-12-24T18:00:00+01:00"). Use empty string "" ONLY on the final item to mean "Until further notice".',
              },
            },
            required: ['kind', 'title', 'announcementMessage', 'startAt', 'endAt'],
          },
        },
      },
      required: ['title', 'announcementMessage', 'whatsappMessage', 'dailyMessages', 'schedules'],
    },
  },
  required: ['reply', 'draft'],
} as const;

/**
 * Multi-turn Gemini helper for the Admin Global Free Access wizard.
 * Now Lagos-timezone aware and capable of drafting validated auto-ON/OFF schedules
 * (which only send in-app + push notifications — never WhatsApp).
 */
export async function runFreeAccessWizardChat(params: {
  messages: FreeAccessChatMessage[];
  currentDateIso?: string;
}): Promise<{ reply: string; draft: FreeAccessDraft }> {
  const ai = getGeminiClient();
  const siteUrl = resolvePublicSiteUrl();
  const current = await ensureLoaded();
  const nowMs = params.currentDateIso ? Date.parse(params.currentDateIso) : Date.now();
  const safeNowMs = Number.isFinite(nowMs) ? nowMs : Date.now();
  const lagosNowIso = formatLagosNowIso(safeNowMs);
  const lagosNowLabel = formatLagosDateTime(safeNowMs);

  const existingSummary =
    (current.schedules || []).length === 0
      ? 'None yet.'
      : (current.schedules || [])
          .map((s) =>
            s.kind === 'close_live'
              ? `- [close_live] "${s.title}": Live switch OFF at ${formatLagosDateTime(s.endAt)}`
              : `- [window] "${s.title}": ON ${formatLagosDateTime(s.startAt)} → ${
                  s.endAt ? `OFF ${formatLagosDateTime(s.endAt)}` : 'Until further notice'
                }`
          )
          .join('\n');

  const cleanHistory = (params.messages || [])
    .filter(
      (m): m is FreeAccessChatMessage =>
        Boolean(m) &&
        (m.role === 'user' || m.role === 'assistant') &&
        typeof m.content === 'string' &&
        m.content.trim().length > 0
    )
    .slice(-24)
    .map((m) => `${m.role === 'user' ? 'Admin' : 'Assistant'}: ${m.content.trim()}`)
    .join('\n\n');

  const systemInstruction = `You are helping the administrator of ${PHANTOM_BRAND.productName} manage "Global Free Access" and its automatic ON/OFF schedule.
Current Nigeria / Lagos time (Africa/Lagos, UTC+1, NO DST): ${lagosNowLabel} (${lagosNowIso}).
Current live switch status: ${current.active ? 'ON (LIVE RIGHT NOW)' : 'OFF'}.
Website URL: ${siteUrl}.

Existing scheduled items:
${existingSummary}

How Global Free Access & scheduling work:
- While ON, EVERY non-suspended user gets full free access, and every active paid/trial user's licence clock is PAUSED to the exact second and resumes cleanly when turned OFF.
- Suspended accounts stay suspended.
- Automatic scheduled ON events send ONLY in-app notifications + push notifications (NEVER WhatsApp).
- ALL schedule dates & times MUST use Nigeria / Lagos time (+01:00 offset, e.g. "2026-12-24T18:00:00+01:00").
- STRICT rules (never violate these):
  1. NO past dates or times — every startAt and endAt must be strictly AFTER ${lagosNowIso}.
  2. Strict alternating windows: every item is either kind="window" (ON startAt -> OFF endAt or "" for Until further notice) or kind="close_live" (ONLY allowed when the switch is currently ON and ONLY as the very first item to close the live switch).
  3. ZERO overlaps — never put one schedule inside another or inside the live active window. Leave at least 1 minute between the end of one window and the start of the next.
  4. "Until further notice" (endAt: "") is ONLY allowed on the VERY LAST schedule item.
  5. If the admin asks for times without mentioning a schedule, return schedules: [].
  6. If the admin asks for a time that has already passed in Lagos time or conflicts with an existing schedule, explain clearly in your reply why it can't be scheduled and suggest a valid future Lagos time instead.

Always return valid JSON matching the schema.`;

  const promptText = cleanHistory
    ? `Here is the conversation so far:\n\n${cleanHistory}\n\nRespond to the admin's latest message and update the draft (including draft.schedules if they asked to schedule automatic ON/OFF times).`
    : 'Start by warmly asking the admin what they are celebrating and whether they want to turn Free Access ON right now or schedule automatic Lagos-time ON/OFF windows.';

  let lastErr: unknown;
  for (let i = 0; i < FAST_CHAT_MODELS.length; i += 1) {
    const candidate = FAST_CHAT_MODELS[i];
    const generationConfig = buildFastGenerationConfig(candidate);
    try {
      const interaction = await ai.interactions.create({
        model: candidate.model,
        input: promptText,
        system_instruction: systemInstruction,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: FREE_ACCESS_ASSISTANT_SCHEMA,
        },
        ...(generationConfig ? { generation_config: generationConfig } : {}),
        store: false,
      });

      const raw = interaction.output_text?.trim();
      if (!raw) {
        lastErr = new Error('AI returned an empty response. Please try again.');
        continue;
      }

      const parsed = JSON.parse(raw) as {
        reply?: unknown;
        draft?: Record<string, unknown>;
      };

      const reply =
        typeof parsed.reply === 'string' && parsed.reply.trim()
          ? parsed.reply.trim()
          : 'I drafted your announcement below. Tap Continue when you are ready.';
      const d = parsed.draft ?? {};
      const title =
        typeof d.title === 'string' && d.title.trim()
          ? d.title.trim().slice(0, 120)
          : 'Global Free Access';
      const announcementMessage =
        typeof d.announcementMessage === 'string' && d.announcementMessage.trim()
          ? d.announcementMessage.trim().slice(0, 500)
          : 'Everyone gets free access right now! If you already have a plan, your licence time is safely paused and resumes from the exact second it stopped when this event ends.';
      const whatsappMessage = ensurePreviewUrlInMessage(
        typeof d.whatsappMessage === 'string' && d.whatsappMessage.trim()
          ? d.whatsappMessage.trim().slice(0, 1200)
          : announcementMessage,
        siteUrl
      );
      const plannedDurationLabel =
        typeof d.plannedDurationLabel === 'string' && d.plannedDurationLabel.trim()
          ? d.plannedDurationLabel.trim().slice(0, 80)
          : 'Until turned off';

      // Validate AI-proposed schedules against strict server rules right away
      const rawSchedules = Array.isArray(d.schedules) ? d.schedules : [];
      const candidateInputs: FreeAccessScheduleInput[] = rawSchedules
        .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object'))
        .map((s) => ({
          kind: s.kind === 'close_live' ? 'close_live' : 'window',
          title: typeof s.title === 'string' && s.title.trim() ? s.title.trim() : title,
          announcementMessage:
            typeof s.announcementMessage === 'string' && s.announcementMessage.trim()
              ? s.announcementMessage.trim()
              : announcementMessage,
          startAt:
            s.kind === 'close_live'
              ? null
              : typeof s.startAt === 'string' && s.startAt.trim()
              ? s.startAt.trim()
              : null,
          endAt: typeof s.endAt === 'string' && s.endAt.trim() ? s.endAt.trim() : null,
          notifyInApp: true,
          source: 'ai' as const,
        }));

      const validatedBatch = validateScheduleBatch({
        candidates: candidateInputs,
        existingSchedules: current.schedules || [],
        isSwitchCurrentlyOn: Boolean(current.active),
        nowMs: safeNowMs,
      });

      const validSchedules: FreeAccessScheduleInput[] = validatedBatch.accepted.map((a) => ({
        kind: a.normalized.kind,
        title: a.input.title,
        announcementMessage: a.input.announcementMessage,
        startAt: a.normalized.startAt,
        endAt: a.normalized.endAt,
        notifyInApp: true,
        source: 'ai',
      }));

      const rejectedSchedules: FreeAccessRejectedScheduleDraft[] = validatedBatch.rejected.map(
        (r) => ({
          title: r.input.title || 'Schedule',
          error: r.error,
        })
      );

      return {
        reply,
        draft: {
          title,
          announcementMessage,
          whatsappMessage,
          plannedDurationLabel,
          dailyMessages: sanitizeDailyMessages(d.dailyMessages),
          schedules: validSchedules,
          rejectedSchedules,
        },
      };
    } catch (err) {
      lastErr = err;
      if (i < FAST_CHAT_MODELS.length - 1 && isFallbackableModelError(err)) {
        continue;
      }
      throw err;
    }
  }

  throw lastErr instanceof Error
    ? lastErr
    : new Error('AI could not generate a draft right now. Please try again.');
}
