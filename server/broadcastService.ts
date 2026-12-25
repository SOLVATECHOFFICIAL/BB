import crypto from 'node:crypto';
import {
  BROADCAST_COOLDOWN_MS,
  BROADCAST_INTERVAL_MS,
  BROADCAST_LOCK_BEFORE_MS,
  BROADCAST_MAX_AHEAD_MS,
  BROADCAST_MAX_MESSAGE_LEN,
  BROADCAST_MAX_RECIPIENTS,
  BROADCAST_MAX_SCHEDULES_PER_USER,
  BROADCAST_MAX_SEND_MS,
  BROADCAST_MAX_TITLE_LEN,
  BROADCAST_OFFLINE_EXPIRE_MS,
  BROADCAST_REMINDER_MARKS_MS,
  BROADCAST_SLOT_GAP_MS,
  canResumeBroadcast,
  canSendBroadcastNow,
  estimateBroadcastDurationMs,
  getActiveRestBufferUntilMs,
  isBroadcastLockedForEdit,
  normalizeBroadcastKey,
  renderBroadcastMessage,
  validateBroadcastScheduleTime,
  type BroadcastListResponse,
  type BroadcastRecipientItem,
  type BroadcastRecord,
  type BroadcastSkippedItem,
} from '../src/utils/broadcast.ts';
import {
  buildFastGenerationConfig,
  FAST_CHAT_MODELS,
  getGeminiClient,
  isFallbackableModelError,
} from './geminiService.ts';
import {
  mongoGetCollectionDoc,
  mongoListCollectionDocs,
  mongoUpsertCollectionDoc,
} from './mongoAppStateStore.ts';
import { createNotification } from './notificationService.ts';

const BROADCAST_COLLECTION = 'phantom_broadcasts';
const SCHEDULER_TICK_MS = 2_000;

export interface BroadcastWorkerAdapter {
  isSocketLive(): boolean;
  prepareBroadcastRecipients(
    direct: BroadcastRecipientItem[],
    groups: BroadcastRecipientItem[]
  ): Promise<{
    valid: BroadcastRecipientItem[];
    skipped: BroadcastSkippedItem[];
  }>;
  sendBroadcastText(jid: string, text: string): Promise<void>;
}

export interface BroadcastSessionLookup {
  getWorkerIfLive(uid: string): BroadcastWorkerAdapter | null;
}

interface BroadcastError extends Error {
  statusCode?: number;
  code?: string;
}

function makeError(message: string, statusCode = 400, code?: string): BroadcastError {
  const err = new Error(message) as BroadcastError;
  err.statusCode = statusCode;
  if (code) err.code = code;
  return err;
}

function sanitizeRecipients(
  raw: unknown,
  kind: 'direct' | 'group'
): BroadcastRecipientItem[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: BroadcastRecipientItem[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as { jid?: unknown; name?: unknown; subtitle?: unknown };
    const rawJid = typeof obj.jid === 'string' ? obj.jid.trim() : '';
    const norm = normalizeBroadcastKey(rawJid);
    if (!norm) continue;
    if (kind === 'group' && !norm.endsWith('@g.us')) continue;
    if (kind === 'direct' && (norm.endsWith('@g.us') || norm.endsWith('@newsletter') || norm === 'status@broadcast')) {
      continue;
    }
    if (seen.has(norm)) continue;
    seen.add(norm);
    out.push({
      jid: rawJid,
      kind,
      name: typeof obj.name === 'string' ? obj.name.trim().slice(0, 100) : '',
      ...(typeof obj.subtitle === 'string' && obj.subtitle.trim()
        ? { subtitle: obj.subtitle.trim().slice(0, 80) }
        : {}),
    });
  }
  return out;
}

class BroadcastService {
  private readonly store = new Map<string, BroadcastRecord[]>();
  private readonly loadedUids = new Set<string>();
  private readonly loadInFlight = new Map<string, Promise<BroadcastRecord[]>>();
  private readonly activeLoops = new Map<string, { broadcastId: string; cancel: () => void }>();
  private readonly preparingIds = new Set<string>();
  private readonly persistTimers = new Map<string, NodeJS.Timeout>();
  private sessionLookup: BroadcastSessionLookup | null = null;
  private schedulerTimer: NodeJS.Timeout | null = null;
  private tickBusy = false;
  private hydratedAll = false;

  public attachSessionLookup(lookup: BroadcastSessionLookup): void {
    this.sessionLookup = lookup;
    this.ensureSchedulerRunning();
    if (!this.hydratedAll) {
      this.hydratedAll = true;
      void this.hydrateAllPendingFromStore();
    }
  }

  private async hydrateAllPendingFromStore(): Promise<void> {
    try {
      const docs = await mongoListCollectionDocs(BROADCAST_COLLECTION, 'broadcasts:');
      const nowIso = new Date().toISOString();
      for (const doc of docs) {
        const uid = doc.id.slice('broadcasts:'.length).trim();
        if (!uid || this.loadedUids.has(uid)) continue;
        const rawItems = Array.isArray(doc.data.items)
          ? (doc.data.items as BroadcastRecord[])
          : [];
        if (rawItems.length === 0) {
          this.loadedUids.add(uid);
          continue;
        }
        let changed = false;
        for (const b of rawItems) {
          if (b.status === 'sending' || b.status === 'preparing') {
            b.status = 'paused';
            b.pauseReason = 'server_restart';
            b.pausedAt = nowIso;
            b.offlineSinceAt = b.offlineSinceAt || nowIso;
            b.updatedAt = nowIso;
            changed = true;
          }
        }
        this.store.set(uid, rawItems);
        this.loadedUids.add(uid);
        if (changed) this.schedulePersist(uid);
      }
    } catch (err) {
      console.warn('[broadcast] startup hydration skipped:', {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  private ensureSchedulerRunning(): void {
    if (this.schedulerTimer) return;
    this.schedulerTimer = setInterval(() => {
      void this.tick();
    }, SCHEDULER_TICK_MS);
    if (typeof this.schedulerTimer.unref === 'function') {
      this.schedulerTimer.unref();
    }
  }

  private async loadUserBroadcasts(uid: string): Promise<BroadcastRecord[]> {
    if (this.loadedUids.has(uid)) {
      return this.store.get(uid) ?? [];
    }
    const existing = this.loadInFlight.get(uid);
    if (existing) return existing;

    const promise = (async () => {
      let list: BroadcastRecord[] = [];
      try {
        const doc = await mongoGetCollectionDoc(BROADCAST_COLLECTION, `broadcasts:${uid}`);
        if (doc && Array.isArray(doc.items)) {
          list = doc.items as BroadcastRecord[];
        }
      } catch (err) {
        console.warn('[broadcast] load failed, using memory:', {
          uid,
          error: err instanceof Error ? err.message : String(err),
        });
      }

      // On server restart, never leave a ghost 'sending' or 'preparing' broadcast stuck — recover as paused
      let changed = false;
      const nowIso = new Date().toISOString();
      for (const b of list) {
        if (b.status === 'sending' || b.status === 'preparing') {
          b.status = 'paused';
          b.pauseReason = 'server_restart';
          b.pausedAt = nowIso;
          b.offlineSinceAt = b.offlineSinceAt || nowIso;
          b.updatedAt = nowIso;
          changed = true;
        }
      }

      this.store.set(uid, list);
      this.loadedUids.add(uid);
      this.loadInFlight.delete(uid);
      if (changed) this.schedulePersist(uid);
      return list;
    })();

    this.loadInFlight.set(uid, promise);
    return promise;
  }

  private schedulePersist(uid: string, immediate = false): void {
    const existing = this.persistTimers.get(uid);
    if (existing) clearTimeout(existing);
    if (immediate) {
      this.persistTimers.delete(uid);
      void this.persistNow(uid);
      return;
    }
    const timer = setTimeout(() => {
      this.persistTimers.delete(uid);
      void this.persistNow(uid);
    }, 600);
    if (typeof timer.unref === 'function') timer.unref();
    this.persistTimers.set(uid, timer);
  }

  private async persistNow(uid: string): Promise<void> {
    const items = this.store.get(uid) ?? [];
    try {
      await mongoUpsertCollectionDoc(BROADCAST_COLLECTION, `broadcasts:${uid}`, {
        items,
        updatedAt: new Date().toISOString(),
      });
    } catch (err) {
      console.warn('[broadcast] persist failed:', {
        uid,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  public async listBroadcasts(uid: string): Promise<BroadcastListResponse> {
    const list = await this.loadUserBroadcasts(uid);
    const active = list.find((b) => b.status === 'preparing' || b.status === 'sending');
    const sorted = [...list].sort((a, b) => {
      const rank = (s: BroadcastRecord['status']) => {
        if (s === 'sending' || s === 'preparing') return 0;
        if (s === 'paused') return 1;
        if (s === 'scheduled') return 2;
        if (s === 'completed') return 3;
        return 4;
      };
      const diff = rank(a.status) - rank(b.status);
      if (diff !== 0) return diff;
      const aTime = Date.parse(a.scheduledAt || a.createdAt);
      const bTime = Date.parse(b.scheduledAt || b.createdAt);
      return a.status === 'scheduled' ? aTime - bTime : bTime - aTime;
    });
    return {
      broadcasts: sorted,
      activeBroadcastId: active?.id ?? null,
      serverNowMs: Date.now(),
      limits: {
        maxRecipients: BROADCAST_MAX_RECIPIENTS,
        slotGapMinutes: Math.round(BROADCAST_SLOT_GAP_MS / 60_000),
        maxSendMinutes: Math.round(BROADCAST_MAX_SEND_MS / 60_000),
        cooldownMinutes: Math.floor(BROADCAST_COOLDOWN_MS / 60_000),
        maxAheadDays: Math.round(BROADCAST_MAX_AHEAD_MS / (24 * 60 * 60_000)),
        lockBeforeSeconds: Math.round(BROADCAST_LOCK_BEFORE_MS / 1000),
      },
    };
  }

  public async createBroadcast(
    uid: string,
    payload: {
      title?: unknown;
      message?: unknown;
      directRecipients?: unknown;
      groupRecipients?: unknown;
      scheduledAt?: unknown;
      sendNow?: unknown;
    }
  ): Promise<BroadcastListResponse> {
    const list = await this.loadUserBroadcasts(uid);
    const title = typeof payload.title === 'string' ? payload.title.trim().slice(0, BROADCAST_MAX_TITLE_LEN) : '';
    const message =
      typeof payload.message === 'string'
        ? payload.message.trim().slice(0, BROADCAST_MAX_MESSAGE_LEN)
        : '';
    const directRecipients = sanitizeRecipients(payload.directRecipients, 'direct');
    const groupRecipients = sanitizeRecipients(payload.groupRecipients, 'group');
    const totalSelected = directRecipients.length + groupRecipients.length;
    const sendNow = Boolean(payload.sendNow);

    if (!title) throw makeError('Enter a title for this broadcast.');
    if (!message) throw makeError('Write or generate a message template.');
    if (totalSelected === 0) throw makeError('Select at least 1 chat or group.');
    if (totalSelected > BROADCAST_MAX_RECIPIENTS) {
      throw makeError(
        `Maximum ${BROADCAST_MAX_RECIPIENTS} total recipients per batch (${totalSelected} selected). Split the rest into another batch.`
      );
    }

    const activeCount = list.filter((b) => b.status === 'scheduled' || b.status === 'paused').length;
    if (activeCount >= BROADCAST_MAX_SCHEDULES_PER_USER) {
      throw makeError(`You have reached the maximum of ${BROADCAST_MAX_SCHEDULES_PER_USER} saved broadcasts. Delete old ones first.`);
    }

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    let scheduledAt: string | null = null;

    if (sendNow) {
      const check = canSendBroadcastNow({
        existing: list,
        estimatedDurationMs: estimateBroadcastDurationMs(totalSelected),
        nowMs,
      });
      if (!check.ok) throw makeError(check.error, 409, 'SEND_NOW_BLOCKED');
      const worker = this.sessionLookup?.getWorkerIfLive(uid) ?? null;
      if (!worker || !worker.isSocketLive()) {
        throw makeError('Connect your WhatsApp bot first before sending now.', 400, 'BOT_OFFLINE');
      }
      scheduledAt = nowIso;
    } else {
      const check = validateBroadcastScheduleTime({
        scheduledAtIso: typeof payload.scheduledAt === 'string' ? payload.scheduledAt : null,
        existing: list,
        nowMs,
      });
      if (!check.ok) throw makeError(check.error, 409, 'SLOT_CONFLICT');
      scheduledAt = check.scheduledIso;
    }

    const record: BroadcastRecord = {
      id: `bc_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
      ownerUid: uid,
      title,
      message,
      directRecipients,
      groupRecipients,
      totalSelected,
      status: 'scheduled',
      pauseReason: null,
      scheduledAt,
      startedAt: null,
      activeSendStartedAt: null,
      pausedAt: null,
      completedAt: null,
      cooldownUntil: null,
      offlineSinceAt: null,
      remindersSentCount: 0,
      preparedQueue: [],
      sentKeys: [],
      failedItems: [],
      skippedItems: [],
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    list.unshift(record);
    this.store.set(uid, list);
    this.schedulePersist(uid, true);

    if (sendNow) {
      void this.beginPrepareAndSend(uid, record.id);
    }
    return this.listBroadcasts(uid);
  }

  public async updateBroadcast(
    uid: string,
    id: string,
    payload: {
      title?: unknown;
      message?: unknown;
      directRecipients?: unknown;
      groupRecipients?: unknown;
      scheduledAt?: unknown;
    }
  ): Promise<BroadcastListResponse> {
    const list = await this.loadUserBroadcasts(uid);
    const target = list.find((b) => b.id === id);
    if (!target) throw makeError('Broadcast not found.', 404);

    const nowMs = Date.now();
    if (isBroadcastLockedForEdit(target, nowMs)) {
      throw makeError(
        'This broadcast is locked and preparing to send. The last saved version has been kept.',
        409,
        'LOCKED_FOR_SEND'
      );
    }

    const title =
      typeof payload.title === 'string'
        ? payload.title.trim().slice(0, BROADCAST_MAX_TITLE_LEN)
        : target.title;
    const message =
      typeof payload.message === 'string'
        ? payload.message.trim().slice(0, BROADCAST_MAX_MESSAGE_LEN)
        : target.message;
    const directRecipients =
      payload.directRecipients !== undefined
        ? sanitizeRecipients(payload.directRecipients, 'direct')
        : target.directRecipients;
    const groupRecipients =
      payload.groupRecipients !== undefined
        ? sanitizeRecipients(payload.groupRecipients, 'group')
        : target.groupRecipients;
    const totalSelected = directRecipients.length + groupRecipients.length;

    if (!title) throw makeError('Enter a title for this broadcast.');
    if (!message) throw makeError('Write or generate a message template.');
    if (totalSelected === 0) throw makeError('Select at least 1 chat or group.');
    if (totalSelected > BROADCAST_MAX_RECIPIENTS) {
      throw makeError(
        `Maximum ${BROADCAST_MAX_RECIPIENTS} total recipients per batch (${totalSelected} selected).`
      );
    }

    let nextScheduledAt = target.scheduledAt;
    if (payload.scheduledAt !== undefined) {
      const check = validateBroadcastScheduleTime({
        scheduledAtIso: typeof payload.scheduledAt === 'string' ? payload.scheduledAt : null,
        existing: list,
        excludeId: target.id,
        nowMs,
      });
      if (!check.ok) throw makeError(check.error, 409, 'SLOT_CONFLICT');
      nextScheduledAt = check.scheduledIso;
    }

    const recipientsChanged =
      payload.directRecipients !== undefined || payload.groupRecipients !== undefined;
    target.title = title;
    target.message = message;
    target.directRecipients = directRecipients;
    target.groupRecipients = groupRecipients;
    target.totalSelected = totalSelected;
    target.scheduledAt = nextScheduledAt;
    if (recipientsChanged && target.status === 'paused') {
      // Rebuild prepared queue on next send/resume while keeping sentKeys so nobody gets duplicates
      target.preparedQueue = [];
      target.skippedItems = [];
    }
    if (target.status === 'paused' && payload.scheduledAt !== undefined) {
      target.status = 'scheduled';
      target.pauseReason = null;
      target.pausedAt = null;
      target.offlineSinceAt = null;
      target.remindersSentCount = 0;
    }
    target.updatedAt = new Date().toISOString();

    this.schedulePersist(uid, true);
    return this.listBroadcasts(uid);
  }

  public async deleteBroadcast(uid: string, id: string): Promise<BroadcastListResponse> {
    const list = await this.loadUserBroadcasts(uid);
    const idx = list.findIndex((b) => b.id === id);
    if (idx === -1) throw makeError('Broadcast not found.', 404);
    const target = list[idx];
    if (target.status === 'preparing' || target.status === 'sending') {
      throw makeError(
        'Pause this broadcast first before deleting it.',
        409,
        'ACTIVE_BROADCAST'
      );
    }
    list.splice(idx, 1);
    this.store.set(uid, list);
    this.schedulePersist(uid, true);
    return this.listBroadcasts(uid);
  }

  public async triggerSendNow(uid: string, id: string): Promise<BroadcastListResponse> {
    const list = await this.loadUserBroadcasts(uid);
    const target = list.find((b) => b.id === id);
    if (!target) throw makeError('Broadcast not found.', 404);
    if (target.status !== 'scheduled') {
      throw makeError('Only scheduled broadcasts can be started with Send Now.', 409);
    }
    const nowMs = Date.now();
    const check = canSendBroadcastNow({
      existing: list,
      excludeId: target.id,
      estimatedDurationMs: estimateBroadcastDurationMs(target.totalSelected),
      nowMs,
    });
    if (!check.ok) throw makeError(check.error, 409, 'SEND_NOW_BLOCKED');

    const worker = this.sessionLookup?.getWorkerIfLive(uid) ?? null;
    if (!worker || !worker.isSocketLive()) {
      throw makeError('Connect your WhatsApp bot first before sending now.', 400, 'BOT_OFFLINE');
    }

    target.scheduledAt = new Date(nowMs).toISOString();
    target.updatedAt = new Date(nowMs).toISOString();
    this.schedulePersist(uid, true);
    void this.beginPrepareAndSend(uid, target.id);
    return this.listBroadcasts(uid);
  }

  public async pauseBroadcast(uid: string, id: string): Promise<BroadcastListResponse> {
    const list = await this.loadUserBroadcasts(uid);
    const target = list.find((b) => b.id === id);
    if (!target) throw makeError('Broadcast not found.', 404);
    if (target.status !== 'sending' && target.status !== 'preparing') {
      throw makeError('Broadcast is not currently sending.', 409);
    }

    const active = this.activeLoops.get(uid);
    if (active && active.broadcastId === id) {
      active.cancel();
      this.activeLoops.delete(uid);
    }
    const wasSending = target.status === 'sending';
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    target.status = 'paused';
    target.pauseReason = 'manual';
    target.pausedAt = nowIso;
    if (wasSending) {
      // Enforce full 5 min 1 sec rest buffer before any other broadcast starts or resumes
      target.cooldownUntil = new Date(nowMs + BROADCAST_COOLDOWN_MS).toISOString();
    }
    target.updatedAt = nowIso;
    this.schedulePersist(uid, true);
    return this.listBroadcasts(uid);
  }

  public async resumeBroadcast(uid: string, id: string): Promise<BroadcastListResponse> {
    const list = await this.loadUserBroadcasts(uid);
    const target = list.find((b) => b.id === id);
    if (!target) throw makeError('Broadcast not found.', 404);

    const check = canResumeBroadcast({ target, existing: list, nowMs: Date.now() });
    if (!check.ok) throw makeError(check.error, 409, 'RESUME_BLOCKED');

    const worker = this.sessionLookup?.getWorkerIfLive(uid) ?? null;
    if (!worker || !worker.isSocketLive()) {
      throw makeError('Reconnect your WhatsApp bot before resuming.', 400, 'BOT_OFFLINE');
    }

    target.offlineSinceAt = null;
    target.remindersSentCount = 0;
    target.pauseReason = null;
    target.pausedAt = null;
    target.cooldownUntil = null;
    target.updatedAt = new Date().toISOString();

    if (target.preparedQueue.length > 0) {
      this.schedulePersist(uid, true);
      this.startSendingLoop(uid, target.id);
    } else {
      // Transition to scheduled so beginPrepareAndSend builds the queue cleanly for missed/edited broadcasts
      target.status = 'scheduled';
      this.schedulePersist(uid, true);
      void this.beginPrepareAndSend(uid, target.id);
    }
    return this.listBroadcasts(uid);
  }

  public async generateTemplateWithAi(params: {
    prompt: string;
    tone?: string;
    directCount?: number;
    groupCount?: number;
  }): Promise<string> {
    const promptText = params.prompt.trim().slice(0, 600);
    if (!promptText) {
      throw makeError('Describe the message you want AI to write.');
    }
    const ai = getGeminiClient();
    const audienceHint =
      (params.directCount ?? 0) > 0 && (params.groupCount ?? 0) > 0
        ? 'It will be sent to both individual contacts and WhatsApp groups.'
        : (params.groupCount ?? 0) > 0
        ? 'It will be sent to WhatsApp groups.'
        : 'It will be sent to individual WhatsApp contacts.';
    const toneHint = params.tone?.trim() ? `Preferred tone: ${params.tone.trim()}.` : '';
    const systemInstruction = [
      'You write clean, warm, natural WhatsApp broadcast messages.',
      'Return ONLY the message text ready to send — no intro, no quotes, no markdown fences, no commentary.',
      'Keep it concise and readable on a phone.',
      'You may use {name} for individual greetings or {group} for groups when natural.',
      audienceHint,
      toneHint,
    ]
      .filter(Boolean)
      .join(' ');

    let lastErr: unknown;
    for (let i = 0; i < FAST_CHAT_MODELS.length; i += 1) {
      const candidate = FAST_CHAT_MODELS[i];
      const genConfig = buildFastGenerationConfig(candidate);
      try {
        const res = await ai.interactions.create({
          model: candidate.model,
          input: promptText,
          system_instruction: systemInstruction,
          ...(genConfig ? { generation_config: genConfig } : {}),
          store: false,
        });
        const text = res.output_text?.trim();
        if (text) return text.slice(0, BROADCAST_MAX_MESSAGE_LEN);
        lastErr = new Error('AI returned an empty template.');
      } catch (err) {
        lastErr = err;
        if (i < FAST_CHAT_MODELS.length - 1 && isFallbackableModelError(err)) {
          continue;
        }
        throw err;
      }
    }
    throw lastErr instanceof Error ? lastErr : new Error('Unable to generate template right now.');
  }

  private async tick(): Promise<void> {
    if (this.tickBusy || this.store.size === 0) return;
    this.tickBusy = true;
    try {
      const nowMs = Date.now();
      for (const [uid, list] of this.store.entries()) {
        // 1) Process 10-second pre-send prep & due starts (respecting active 5 min 1 sec rest buffer)
        const active = list.find((b) => b.status === 'preparing' || b.status === 'sending');
        if (!active) {
          const restUntilMs = getActiveRestBufferUntilMs(list, nowMs);
          if (restUntilMs === null) {
            const due = list
              .filter((b) => b.status === 'scheduled' && b.scheduledAt)
              .sort((a, b) => Date.parse(a.scheduledAt || '') - Date.parse(b.scheduledAt || ''))[0];
            if (due && due.scheduledAt) {
              const schedMs = Date.parse(due.scheduledAt);
              if (Number.isFinite(schedMs) && schedMs - nowMs <= BROADCAST_LOCK_BEFORE_MS) {
                void this.beginPrepareAndSend(uid, due.id);
              }
            }
          }
        }

        // 2) Manage 6-hour offline / missed / restart reminders for paused broadcasts
        for (const b of list) {
          if (
            b.status === 'paused' &&
            (b.pauseReason === 'disconnected' ||
              b.pauseReason === 'missed_window' ||
              b.pauseReason === 'server_restart') &&
            b.offlineSinceAt
          ) {
            const elapsedMs = nowMs - Date.parse(b.offlineSinceAt);
            if (elapsedMs >= BROADCAST_OFFLINE_EXPIRE_MS) {
              b.status = 'expired';
              b.updatedAt = new Date(nowMs).toISOString();
              this.schedulePersist(uid);
              void createNotification({
                recipientUid: uid,
                recipientRole: 'customer',
                type: 'broadcast_expired',
                title: 'Broadcast expired',
                message: `"${b.title}" stayed paused past 6 hours and has stopped. You can reschedule or delete it.`,
                severity: 'important',
                linkTab: 'broadcast',
              }).catch(() => undefined);
              continue;
            }
            const nextMark = BROADCAST_REMINDER_MARKS_MS[b.remindersSentCount];
            if (nextMark !== undefined && elapsedMs >= nextMark) {
              const liveWorker = this.sessionLookup?.getWorkerIfLive(uid) ?? null;
              const isBackOnline = Boolean(liveWorker && liveWorker.isSocketLive());
              b.remindersSentCount += 1;
              b.updatedAt = new Date(nowMs).toISOString();
              this.schedulePersist(uid);
              const hoursLeft = Math.max(
                1,
                Math.ceil((BROADCAST_OFFLINE_EXPIRE_MS - elapsedMs) / (60 * 60_000))
              );
              const isRestartPause = b.pauseReason === 'server_restart';
              void createNotification({
                recipientUid: uid,
                recipientRole: 'customer',
                type: 'broadcast_paused_reminder',
                title: isBackOnline
                  ? isRestartPause
                    ? 'Broadcast paused after restart — tap Resume'
                    : 'Broadcast paused — tap Resume'
                  : 'Broadcast paused — reconnect to resume',
                message: isBackOnline
                  ? `"${b.title}" is still paused. Tap Resume within ${hoursLeft}h to continue sending.`
                  : `"${b.title}" is paused because WhatsApp is offline. Reconnect and tap Resume within ${hoursLeft}h.`,
                severity: 'important',
                linkTab: 'broadcast',
              }).catch(() => undefined);
            }
          }
        }
      }
    } finally {
      this.tickBusy = false;
    }
  }

  private async beginPrepareAndSend(uid: string, broadcastId: string): Promise<void> {
    if (this.preparingIds.has(broadcastId)) return;
    const list = await this.loadUserBroadcasts(uid);
    const target = list.find((b) => b.id === broadcastId);
    if (!target || target.status !== 'scheduled') return;
    if (this.activeLoops.has(uid)) return;

    this.preparingIds.add(broadcastId);
    try {
      const nowIso = new Date().toISOString();
      target.status = 'preparing';
      target.updatedAt = nowIso;
      this.schedulePersist(uid, true);

      const worker = this.sessionLookup?.getWorkerIfLive(uid) ?? null;
      if (!worker || !worker.isSocketLive()) {
        target.status = 'paused';
        target.pauseReason = 'missed_window';
        target.pausedAt = nowIso;
        target.offlineSinceAt = nowIso;
        target.remindersSentCount = 0;
        target.updatedAt = nowIso;
        this.schedulePersist(uid, true);
        return;
      }

      // Strictly REDUCE saved recipients (never add new contacts or groups after saving!)
      const prepared = await worker.prepareBroadcastRecipients(
        target.directRecipients,
        target.groupRecipients
      );

      // Guard against mid-preparation disconnect so groups aren't falsely skipped
      if (!worker.isSocketLive()) {
        const dropIso = new Date().toISOString();
        target.status = 'paused';
        target.pauseReason = 'disconnected';
        target.pausedAt = dropIso;
        target.offlineSinceAt = target.offlineSinceAt || dropIso;
        target.remindersSentCount = 0;
        target.updatedAt = dropIso;
        this.schedulePersist(uid, true);
        return;
      }

      target.preparedQueue = prepared.valid;
      target.skippedItems = prepared.skipped;
      target.updatedAt = new Date().toISOString();

      // Wait the remainder of the 10-second pre-send window if scheduled in the near future
      const schedMs = target.scheduledAt ? Date.parse(target.scheduledAt) : Date.now();
      const waitMs = Math.max(0, Math.min(BROADCAST_LOCK_BEFORE_MS, schedMs - Date.now()));
      if (waitMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, waitMs));
      }

      // Re-check status in case something paused it during wait
      if (target.status !== 'preparing') return;

      if (target.preparedQueue.length === 0) {
        const doneIso = new Date().toISOString();
        target.status = 'completed';
        target.completedAt = doneIso;
        target.cooldownUntil = new Date(Date.now() + BROADCAST_COOLDOWN_MS).toISOString();
        target.updatedAt = doneIso;
        this.schedulePersist(uid, true);
        return;
      }

      this.startSendingLoop(uid, target.id);
    } finally {
      this.preparingIds.delete(broadcastId);
    }
  }

  private startSendingLoop(uid: string, broadcastId: string): void {
    const list = this.store.get(uid);
    const target = list?.find((b) => b.id === broadcastId);
    if (!target) return;
    if (this.activeLoops.has(uid)) return;

    let cancelled = false;
    let timer: NodeJS.Timeout | null = null;
    const cancel = () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
    this.activeLoops.set(uid, { broadcastId, cancel });

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    target.status = 'sending';
    target.startedAt = target.startedAt || nowIso;
    target.activeSendStartedAt = nowIso;
    target.pauseReason = null;
    target.pausedAt = null;
    target.updatedAt = nowIso;
    this.schedulePersist(uid, true);

    const sentSet = new Set(target.sentKeys);
    const failedKeys = new Set(target.failedItems.map((f) => normalizeBroadcastKey(f.jid)));

    const step = async () => {
      if (cancelled) return;
      const worker = this.sessionLookup?.getWorkerIfLive(uid) ?? null;
      if (!worker || !worker.isSocketLive()) {
        const iso = new Date().toISOString();
        target.status = 'paused';
        target.pauseReason = 'disconnected';
        target.pausedAt = iso;
        target.offlineSinceAt = iso;
        target.remindersSentCount = 0;
        target.updatedAt = iso;
        this.activeLoops.delete(uid);
        this.schedulePersist(uid, true);
        return;
      }

      // Yield automatically if:
      //  (a) slow network pushed this run into the next schedule's 5 min 1 sec rest buffer, OR
      //  (b) active run reached 25 minutes and another schedule is waiting behind it.
      const stepNowMs = Date.now();
      const currentList = this.store.get(uid) ?? [];
      const encroachingSchedule = currentList.find((other) => {
        if (other.id === target.id || other.status !== 'scheduled' || !other.scheduledAt) return false;
        const ms = Date.parse(other.scheduledAt);
        return (
          Number.isFinite(ms) &&
          ms >= stepNowMs - 60_000 &&
          ms - stepNowMs <= BROADCAST_COOLDOWN_MS + BROADCAST_LOCK_BEFORE_MS
        );
      });
      const runElapsedMs = target.activeSendStartedAt
        ? stepNowMs - Date.parse(target.activeSendStartedAt)
        : 0;
      const hit25mWithWaiting =
        runElapsedMs >= BROADCAST_MAX_SEND_MS &&
        currentList.some((other) => {
          if (other.id === target.id || other.status !== 'scheduled' || !other.scheduledAt) return false;
          const ms = Date.parse(other.scheduledAt);
          return Number.isFinite(ms) && ms <= stepNowMs + BROADCAST_COOLDOWN_MS + 60_000;
        });

      if (encroachingSchedule || hit25mWithWaiting) {
        const iso = new Date(stepNowMs).toISOString();
        target.status = 'paused';
        target.pauseReason = 'yielded';
        target.pausedAt = iso;
        // Enforce full 5 min 1 sec rest buffer before anything resumes or starts
        target.cooldownUntil = new Date(stepNowMs + BROADCAST_COOLDOWN_MS).toISOString();
        target.updatedAt = iso;
        this.activeLoops.delete(uid);
        this.schedulePersist(uid, true);
        void createNotification({
          recipientUid: uid,
          recipientRole: 'customer',
          type: 'broadcast_yielded',
          title: 'Broadcast paused for next schedule',
          message: encroachingSchedule
            ? `"${target.title}" paused so "${encroachingSchedule.title}" gets a clean 5-minute rest before starting.`
            : `"${target.title}" paused at 25 min so your next scheduled broadcast can start cleanly.`,
          severity: 'info',
          linkTab: 'broadcast',
        }).catch(() => undefined);
        return;
      }

      const nextRecipient = target.preparedQueue.find((r) => {
        const key = normalizeBroadcastKey(r.jid);
        return key && !sentSet.has(key) && !failedKeys.has(key);
      });

      if (!nextRecipient) {
        const doneIso = new Date().toISOString();
        target.status = 'completed';
        target.completedAt = doneIso;
        target.cooldownUntil = new Date(Date.now() + BROADCAST_COOLDOWN_MS).toISOString();
        target.updatedAt = doneIso;
        this.activeLoops.delete(uid);
        this.schedulePersist(uid, true);
        void createNotification({
          recipientUid: uid,
          recipientRole: 'customer',
          type: 'broadcast_completed',
          title: 'Broadcast finished',
          message: `"${target.title}" sent ${target.sentKeys.length}, skipped ${target.skippedItems.length}, failed ${target.failedItems.length}.`,
          severity: 'info',
          linkTab: 'broadcast',
        }).catch(() => undefined);
        return;
      }

      const key = normalizeBroadcastKey(nextRecipient.jid);
      try {
        const personalized = renderBroadcastMessage(target.message, {
          kind: nextRecipient.kind,
          name: nextRecipient.name,
        });
        await worker.sendBroadcastText(nextRecipient.jid, personalized);
        sentSet.add(key);
        target.sentKeys.push(key);
      } catch (err) {
        failedKeys.add(key);
        target.failedItems.push({
          jid: nextRecipient.jid,
          name: nextRecipient.name || nextRecipient.jid,
          kind: nextRecipient.kind,
          reason: err instanceof Error ? err.message.slice(0, 120) : 'Send failed',
        });
      }
      target.updatedAt = new Date().toISOString();
      this.schedulePersist(uid);

      if (cancelled) return;
      // Hardcoded 2-second interval between sends
      timer = setTimeout(() => {
        void step();
      }, BROADCAST_INTERVAL_MS);
      if (typeof timer.unref === 'function') timer.unref();
    };

    void step();
  }
}

export const broadcastService = new BroadcastService();
