import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  EMPTY_FREE_ACCESS_STATE,
  MAX_STORED_WINDOWS,
  buildPublicFreeAccessStatus,
  ensurePreviewUrlInMessage,
  type FreeAccessActiveEvent,
  type FreeAccessChatMessage,
  type FreeAccessDailyMessage,
  type FreeAccessDraft,
  type FreeAccessPublicStatus,
  type FreeAccessState,
  type FreeAccessWindow,
} from '../src/utils/freeAccess.ts';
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

function normalizePersistedState(raw: unknown): FreeAccessState | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const active = Boolean(obj.active);
  const windows = sanitizeWindows(obj.windows);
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
      };
    }
  }

  return {
    active: Boolean(active && currentEvent),
    currentEvent,
    windows,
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
    resolved = { ...EMPTY_FREE_ACCESS_STATE };
  }

  cachedState = resolved;
  loadedOnce = true;
  return resolved;
}

async function persistState(next: FreeAccessState): Promise<FreeAccessPublicStatus> {
  cachedState = next;
  loadedOnce = true;

  await writeLocalFile(next);

  if (isMongoAppStateConfigured()) {
    try {
      await mongoUpsertBotConfigDoc(FREE_ACCESS_DOC_ID, {
        active: next.active,
        currentEvent: next.currentEvent,
        windows: next.windows,
        updatedAt: next.updatedAt,
      });
    } catch {
      // Local file already persisted
    }
  }

  bumpConfigSyncVersion();

  const status = buildPublicFreeAccessStatus(next, Date.now());
  for (const listener of listeners) {
    try {
      listener(status);
    } catch {
      // Non-fatal listener error
    }
  }
  return status;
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

export async function activateFreeAccess(params: {
  title: string;
  announcementMessage: string;
  whatsappMessage?: string;
  dailyMessages?: FreeAccessDailyMessage[];
  plannedDurationLabel?: string | null;
  notifyInApp?: boolean;
  notifyWhatsapp?: boolean;
  startedBy?: string | null;
}): Promise<{ state: FreeAccessState; status: FreeAccessPublicStatus }> {
  const current = await ensureLoaded();
  const nowIso = new Date().toISOString();
  const title = params.title.trim().slice(0, 120);
  const announcementMessage = params.announcementMessage.trim().slice(0, 500);
  if (title.length < 2) {
    throw new Error('Event title must be at least 2 characters.');
  }
  if (announcementMessage.length < 5) {
    throw new Error('Announcement message must be at least 5 characters.');
  }

  const siteUrl = resolvePublicSiteUrl();
  const whatsappMessage = ensurePreviewUrlInMessage(
    (params.whatsappMessage || announcementMessage).trim().slice(0, 1200),
    siteUrl
  );

  // If already active, close out the previous window cleanly first so pause math stays exact
  const nextWindows = [...current.windows];
  if (current.active && current.currentEvent) {
    const prevStart = Date.parse(current.currentEvent.startedAt);
    const nowMs = Date.parse(nowIso);
    if (Number.isFinite(prevStart) && nowMs > prevStart) {
      nextWindows.push({
        id: current.currentEvent.id,
        title: current.currentEvent.title,
        startedAt: current.currentEvent.startedAt,
        endedAt: nowIso,
      });
    }
  }

  const event: FreeAccessActiveEvent = {
    id: `fa_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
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
    notifyWhatsapp: Boolean(params.notifyWhatsapp),
  };

  const nextState: FreeAccessState = {
    active: true,
    currentEvent: event,
    windows: nextWindows.slice(-MAX_STORED_WINDOWS),
    updatedAt: nowIso,
  };

  const status = await persistState(nextState);
  return { state: nextState, status };
}

export async function deactivateFreeAccess(
  endedAtMs = Date.now()
): Promise<{
  state: FreeAccessState;
  status: FreeAccessPublicStatus;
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

  const nextState: FreeAccessState = {
    active: false,
    currentEvent: null,
    windows: nextWindows.slice(-MAX_STORED_WINDOWS),
    updatedAt: endedAtIso,
  };

  const status = await persistState(nextState);
  return { state: nextState, status, closedWindow };
}

const FREE_ACCESS_ASSISTANT_SCHEMA = {
  type: 'object',
  properties: {
    reply: {
      type: 'string',
      description:
        'Friendly, concise conversational reply to the admin. Acknowledge their event/plan, ask a brief follow-up if details are still unclear (like duration or day-by-day messages), and confirm when the draft is ready.',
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
          description: 'Human-readable planned duration like "3 days", "3 hours", or "Until turned off".',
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
      },
      required: ['title', 'announcementMessage', 'whatsappMessage', 'dailyMessages'],
    },
  },
  required: ['reply', 'draft'],
} as const;

/**
 * Stateless multi-turn Gemini helper for the Admin Global Free Access wizard.
 * The client sends the conversation messages for the current activation session only,
 * so turning Free Access OFF wipes the context completely for the next event.
 */
export async function runFreeAccessWizardChat(params: {
  messages: FreeAccessChatMessage[];
  currentDateIso?: string;
}): Promise<{ reply: string; draft: FreeAccessDraft }> {
  const ai = getGeminiClient();
  const siteUrl = resolvePublicSiteUrl();
  const todayLabel = new Date(params.currentDateIso || Date.now()).toLocaleDateString('en-US', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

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

  const systemInstruction = `You are helping the administrator of ${PHANTOM_BRAND.productName} launch a temporary "Global Free Access" event.
Today is ${todayLabel}. The website URL is ${siteUrl}.

How Global Free Access works:
- While the admin leaves it ON, EVERY user (even expired or no-license users) gets full free access.
- Every existing active paid or trial user's licence clock is PAUSED to the exact second and resumes from the exact spot it stopped once the admin turns Global Free Access OFF.
- Brand-new signups during the event also have their free trial paused until Global Free Access turns OFF.
- Anyone who buys or renews during the event stacks the time safely and stays paused until Global Free Access turns OFF.
- Suspended accounts stay suspended.
- The admin can keep it ON for any duration (minutes, hours, days) and turn it OFF manually anytime.
- If the admin asks for different messages across multiple days (e.g., today = Christmas Eve, tomorrow = Christmas Day), populate draft.dailyMessages with dayOffset 0 = today, 1 = tomorrow, 2 = day after tomorrow, etc.

Always return valid JSON matching the schema with:
- reply: warm, crisp, helpful reply to the admin (2-4 short sentences max).
- draft.title: crisp event headline.
- draft.announcementMessage: polished website notification & banner message (max 360 chars) clearly stating WHY access is free AND reassuring existing users their plan is safely paused and resumes right where it stopped.
- draft.whatsappMessage: clean WhatsApp-ready version that includes ${siteUrl} for link preview.
- draft.plannedDurationLabel: e.g. "3 days", "2 hours", or "Until turned off".
- draft.dailyMessages: day-by-day entries when multi-day copy is requested (otherwise include at least Day 0 or empty array).`;

  const promptText = cleanHistory
    ? `Here is the conversation so far:\n\n${cleanHistory}\n\nRespond to the admin's latest message and update the announcement draft accordingly.`
    : 'Start by warmly asking the admin what they are celebrating or doing for this Global Free Access event.';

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

      const reply = typeof parsed.reply === 'string' && parsed.reply.trim()
        ? parsed.reply.trim()
        : 'I drafted your announcement below. Tap Continue when you are ready to pick notification channels.';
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

      return {
        reply,
        draft: {
          title,
          announcementMessage,
          whatsappMessage,
          plannedDurationLabel,
          dailyMessages: sanitizeDailyMessages(d.dailyMessages),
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
