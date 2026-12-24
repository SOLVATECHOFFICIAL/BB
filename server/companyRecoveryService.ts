import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  RECOVERY_GROUPS,
  RECOVERY_GROUP_MAP,
  VALID_RECOVERY_GROUP_IDS,
  classifyRecoveryCandidate,
  formatRelativeDuration,
  renderRecoveryMessage,
  type CompanyGroupSummary,
  type CompanyHubSnapshot,
  type PendingQueueItem,
  type RecoveryGroupId,
  type RecoveryGroupRule,
  type RecoveryTrackingEntry,
  type RecoveryUserItem,
} from '../src/utils/companyRecovery.ts';
import { sanitizeTemplateLinkKey } from '../src/utils/adminMessageTemplates.ts';
import type { CompanyQueueContext } from '../src/utils/connectingQueue.ts';
import {
  isMongoAppStateConfigured,
  mongoGetBotConfigDocStrict,
  mongoUpsertBotConfigDoc,
} from './mongoAppStateStore.ts';
import { getFreeAccessStateSync } from './freeAccessService.ts';

/**
 * Company Recovery Hub persistent store.
 *
 * ZERO Firebase/Firestore usage by design:
 * - Saves everything as ONE compact document inside MongoDB `phantom_app_state`
 *   under `_id: 'bot_config:system:admin_recovery_hub'` (same pattern as saved
 *   admin message templates & access cache).
 * - Falls back to `data/admin-recovery-hub.json` when MongoDB is not configured.
 * - Auto-prunes resolved tracking records older than 30 days and caps queue size.
 */

const HUB_DOC_ID = 'system:admin_recovery_hub';
const HUB_FILE_PATH = path.resolve(process.cwd(), 'data', 'admin-recovery-hub.json');
const MAX_PENDING_QUEUE = 150;
const RESOLVED_RETENTION_MS = 14 * 24 * 60 * 60_000;
const LAST_SENT_GROUP_RETENTION_MS = 30 * 24 * 60 * 60_000;
const MAX_TRACKING_ENTRIES = 800;
const MAX_PHONE_LEDGER_ENTRIES = 1500;

interface StoredHubState {
  rules: Record<RecoveryGroupId, RecoveryGroupRule>;
  tracking: Record<string, RecoveryTrackingEntry>;
  sentByPhone: Record<string, string>;
  pendingQueue: PendingQueueItem[];
  recoveredTotal: number;
  updatedAt: string;
}

export interface CompanyCustomerRecord {
  uid: string;
  fullName: string;
  email: string;
  phoneNumberNormalized: string;
  role: string;
  accountStatus: string;
  subscriptionStatus: string;
  planName: string | null;
  isLifetime: boolean;
  expiresAt: string | null;
  trialExpiresAt: string | null;
  hasSavedSession: boolean;
  sessionRevoked: boolean;
  createdAt: string | null;
  emailVerified?: boolean;
}

export interface CompanyWorkerSummary {
  uid: string;
  status: string;
  socketLive: boolean;
  hasSavedSession: boolean;
  failureCategory?: string;
  disconnectReason?: string | null;
  retryAttempts?: number;
  lastMessageProcessedAt?: string | null;
  lastRecoveryAt?: string | null;
  lastConnectedAt?: string | null;
}

function defaultRules(): Record<RecoveryGroupId, RecoveryGroupRule> {
  const rules = {} as Record<RecoveryGroupId, RecoveryGroupRule>;
  for (const meta of RECOVERY_GROUPS) {
    rules[meta.id] = {
      groupId: meta.id,
      autoSend: false, // Safe default: admin enables auto-send explicitly per group
      cooldownHours: meta.defaultCooldownHours,
      maxReminders: meta.defaultMaxReminders,
      linkKey: meta.defaultLinkKey,
      message: meta.defaultMessage,
      followUpMessage: meta.defaultFollowUpMessage,
    };
  }
  return rules;
}

function normalizeRule(groupId: RecoveryGroupId, raw: unknown): RecoveryGroupRule {
  const meta = RECOVERY_GROUP_MAP[groupId];
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const cooldown = Number(r.cooldownHours);
  const maxRem = Number(r.maxReminders);
  return {
    groupId,
    autoSend: Boolean(r.autoSend),
    cooldownHours:
      Number.isFinite(cooldown) && cooldown >= 1 && cooldown <= 168
        ? Math.floor(cooldown)
        : meta.defaultCooldownHours,
    maxReminders:
      Number.isFinite(maxRem) && maxRem >= 1 && maxRem <= 10
        ? Math.floor(maxRem)
        : meta.defaultMaxReminders,
    linkKey: sanitizeTemplateLinkKey(r.linkKey ?? meta.defaultLinkKey),
    message:
      typeof r.message === 'string' && r.message.trim()
        ? r.message.trim().slice(0, 1500)
        : meta.defaultMessage,
    followUpMessage:
      typeof r.followUpMessage === 'string' && r.followUpMessage.trim()
        ? r.followUpMessage.trim().slice(0, 1500)
        : meta.defaultFollowUpMessage,
  };
}

function createInitialState(): StoredHubState {
  return {
    rules: defaultRules(),
    tracking: {},
    sentByPhone: {},
    pendingQueue: [],
    recoveredTotal: 0,
    updatedAt: new Date().toISOString(),
  };
}

function sanitizeStoredState(raw: unknown): StoredHubState {
  const base = createInitialState();
  if (!raw || typeof raw !== 'object') return base;
  const obj = raw as Record<string, unknown>;
  const rawRules = obj.rules && typeof obj.rules === 'object' ? (obj.rules as Record<string, unknown>) : {};
  for (const meta of RECOVERY_GROUPS) {
    base.rules[meta.id] = normalizeRule(meta.id, rawRules[meta.id]);
  }

  if (obj.tracking && typeof obj.tracking === 'object') {
    for (const [uid, val] of Object.entries(obj.tracking as Record<string, unknown>)) {
      if (!uid || !val || typeof val !== 'object') continue;
      const t = val as Record<string, unknown>;
      const gId = t.groupId as RecoveryGroupId;
      if (!VALID_RECOVERY_GROUP_IDS.has(gId)) continue;
      const rawByGroup =
        t.lastSentByGroup && typeof t.lastSentByGroup === 'object'
          ? (t.lastSentByGroup as Record<string, unknown>)
          : {};
      const lastSentByGroup: Partial<Record<RecoveryGroupId, string>> = {};
      for (const [key, ts] of Object.entries(rawByGroup)) {
        if (VALID_RECOVERY_GROUP_IDS.has(key as RecoveryGroupId) && typeof ts === 'string' && ts) {
          lastSentByGroup[key as RecoveryGroupId] = ts;
        }
      }
      if (typeof t.lastSentAt === 'string' && t.lastSentAt && !lastSentByGroup[gId]) {
        lastSentByGroup[gId] = t.lastSentAt;
      }
      base.tracking[uid] = {
        uid,
        groupId: gId,
        incidentKey: typeof t.incidentKey === 'string' ? t.incidentKey : `${gId}:active`,
        incidentStartedAt:
          typeof t.incidentStartedAt === 'string' ? t.incidentStartedAt : new Date().toISOString(),
        lastSentAt: typeof t.lastSentAt === 'string' ? t.lastSentAt : null,
        lastAnySentAt: typeof t.lastAnySentAt === 'string' ? t.lastAnySentAt : (typeof t.lastSentAt === 'string' ? t.lastSentAt : null),
        lastSentByGroup,
        reminderCount: Number.isFinite(Number(t.reminderCount)) ? Math.max(0, Number(t.reminderCount)) : 0,
        snoozedUntil: typeof t.snoozedUntil === 'string' ? t.snoozedUntil : null,
        doNotRemind: Boolean(t.doNotRemind),
        resolvedAt: typeof t.resolvedAt === 'string' ? t.resolvedAt : null,
        updatedAt: typeof t.updatedAt === 'string' ? t.updatedAt : new Date().toISOString(),
      };
    }
  }

  if (obj.sentByPhone && typeof obj.sentByPhone === 'object') {
    for (const [phoneKey, ts] of Object.entries(obj.sentByPhone as Record<string, unknown>)) {
      const digits = cleanPhoneDigits(phoneKey);
      if (digits.length >= 7 && digits.length <= 16 && typeof ts === 'string' && Number.isFinite(Date.parse(ts))) {
        base.sentByPhone[digits] = ts;
      }
    }
  }

  if (Array.isArray(obj.pendingQueue)) {
    base.pendingQueue = obj.pendingQueue
      .filter((item): item is PendingQueueItem => {
        if (!item || typeof item !== 'object') return false;
        const p = item as Record<string, unknown>;
        return (
          typeof p.id === 'string' &&
          typeof p.uid === 'string' &&
          VALID_RECOVERY_GROUP_IDS.has(p.groupId as RecoveryGroupId)
        );
      })
      .slice(0, MAX_PENDING_QUEUE);
  }

  const recTotal = Number(obj.recoveredTotal);
  base.recoveredTotal = Number.isFinite(recTotal) && recTotal >= 0 ? Math.floor(recTotal) : 0;
  base.updatedAt = typeof obj.updatedAt === 'string' ? obj.updatedAt : new Date().toISOString();
  return base;
}

let cachedState: StoredHubState | null = null;
let loadedOnce = false;
let mongoSynced = false;
let storageMode: 'mongodb' | 'local' = 'local';
let persistTimer: ReturnType<typeof setTimeout> | null = null;

function latestIso(a?: string | null, b?: string | null): string | null {
  const aMs = a ? Date.parse(a) : NaN;
  const bMs = b ? Date.parse(b) : NaN;
  if (Number.isFinite(aMs) && Number.isFinite(bMs)) return aMs >= bMs ? a! : b!;
  if (Number.isFinite(aMs)) return a!;
  if (Number.isFinite(bMs)) return b!;
  return null;
}

/**
 * Safely merges durable MongoDB anti-spam history into an in-memory/local state
 * so a cold-start timeout or Railway switch NEVER wipes who was already messaged.
 */
function mergeHubStates(local: StoredHubState, remote: StoredHubState): StoredHubState {
  const merged = createInitialState();
  const localUpdatedMs = Date.parse(local.updatedAt || '');
  const remoteUpdatedMs = Date.parse(remote.updatedAt || '');
  const preferRemoteRules = !Number.isFinite(localUpdatedMs) || (Number.isFinite(remoteUpdatedMs) && remoteUpdatedMs >= localUpdatedMs);
  for (const meta of RECOVERY_GROUPS) {
    merged.rules[meta.id] = preferRemoteRules ? remote.rules[meta.id] : local.rules[meta.id];
  }

  const allUids = new Set([...Object.keys(remote.tracking), ...Object.keys(local.tracking)]);
  for (const uid of allUids) {
    const r = remote.tracking[uid];
    const l = local.tracking[uid];
    if (r && !l) {
      merged.tracking[uid] = { ...r, lastSentByGroup: { ...(r.lastSentByGroup ?? {}) } };
      continue;
    }
    if (l && !r) {
      merged.tracking[uid] = { ...l, lastSentByGroup: { ...(l.lastSentByGroup ?? {}) } };
      continue;
    }
    if (!r || !l) continue;
    const mergedByGroup: Partial<Record<RecoveryGroupId, string>> = {};
    const groupKeys = new Set([
      ...Object.keys(r.lastSentByGroup ?? {}),
      ...Object.keys(l.lastSentByGroup ?? {}),
    ]) as Set<RecoveryGroupId>;
    for (const gk of groupKeys) {
      const winner = latestIso(r.lastSentByGroup?.[gk], l.lastSentByGroup?.[gk]);
      if (winner) mergedByGroup[gk] = winner;
    }
    const rUp = Date.parse(r.updatedAt || '');
    const lUp = Date.parse(l.updatedAt || '');
    const base = Number.isFinite(rUp) && (!Number.isFinite(lUp) || rUp >= lUp) ? r : l;
    const other = base === r ? l : r;
    const sameGroup = base.groupId === other.groupId && !base.resolvedAt && !other.resolvedAt;
    merged.tracking[uid] = {
      ...base,
      lastSentAt: latestIso(base.lastSentAt, other.lastSentAt),
      lastAnySentAt: latestIso(base.lastAnySentAt ?? base.lastSentAt, other.lastAnySentAt ?? other.lastSentAt),
      lastSentByGroup: mergedByGroup,
      reminderCount: sameGroup ? Math.max(base.reminderCount, other.reminderCount) : Math.max(base.reminderCount, 0),
      snoozedUntil: latestIso(base.snoozedUntil, other.snoozedUntil),
      doNotRemind: Boolean(base.doNotRemind || other.doNotRemind),
      updatedAt: latestIso(base.updatedAt, other.updatedAt) ?? new Date().toISOString(),
    };
  }

  const allPhones = new Set([...Object.keys(remote.sentByPhone), ...Object.keys(local.sentByPhone)]);
  for (const p of allPhones) {
    const winner = latestIso(remote.sentByPhone[p], local.sentByPhone[p]);
    if (winner) merged.sentByPhone[p] = winner;
  }

  const queueMap = new Map<string, PendingQueueItem>();
  for (const item of [...remote.pendingQueue, ...local.pendingQueue]) {
    queueMap.set(`${item.uid}:${item.groupId}`, item);
  }
  merged.pendingQueue = Array.from(queueMap.values()).slice(-MAX_PENDING_QUEUE);
  merged.recoveredTotal = Math.max(local.recoveredTotal, remote.recoveredTotal);
  merged.updatedAt = latestIso(local.updatedAt, remote.updatedAt) ?? new Date().toISOString();
  return merged;
}

function pruneState(state: StoredHubState, nowMs = Date.now()): boolean {
  let pruned = false;
  const entries = Object.entries(state.tracking);
  for (const [uid, entry] of entries) {
    if (entry.lastSentByGroup) {
      for (const [gk, ts] of Object.entries(entry.lastSentByGroup)) {
        const ms = typeof ts === 'string' ? Date.parse(ts) : NaN;
        if (!Number.isFinite(ms) || nowMs - ms > LAST_SENT_GROUP_RETENTION_MS) {
          delete entry.lastSentByGroup[gk as RecoveryGroupId];
          pruned = true;
        }
      }
    }
    if (entry.resolvedAt) {
      const resolvedMs = Date.parse(entry.resolvedAt);
      if (Number.isFinite(resolvedMs) && nowMs - resolvedMs > RESOLVED_RETENTION_MS) {
        delete state.tracking[uid];
        pruned = true;
      }
    }
  }
  const remaining = Object.entries(state.tracking);
  if (remaining.length > MAX_TRACKING_ENTRIES) {
    remaining
      .sort((a, b) => Date.parse(a[1].updatedAt) - Date.parse(b[1].updatedAt))
      .slice(0, remaining.length - MAX_TRACKING_ENTRIES)
      .forEach(([uid]) => {
        delete state.tracking[uid];
        pruned = true;
      });
  }
  const phoneEntries = Object.entries(state.sentByPhone ?? {});
  for (const [phone, ts] of phoneEntries) {
    const ms = typeof ts === 'string' ? Date.parse(ts) : NaN;
    if (!Number.isFinite(ms) || nowMs - ms > LAST_SENT_GROUP_RETENTION_MS) {
      delete state.sentByPhone[phone];
      pruned = true;
    }
  }
  const remainingPhones = Object.entries(state.sentByPhone ?? {});
  if (remainingPhones.length > MAX_PHONE_LEDGER_ENTRIES) {
    remainingPhones
      .sort((a, b) => Date.parse(a[1]) - Date.parse(b[1]))
      .slice(0, remainingPhones.length - MAX_PHONE_LEDGER_ENTRIES)
      .forEach(([phone]) => {
        delete state.sentByPhone[phone];
        pruned = true;
      });
  }
  if (state.pendingQueue.length > MAX_PENDING_QUEUE) {
    state.pendingQueue = state.pendingQueue.slice(state.pendingQueue.length - MAX_PENDING_QUEUE);
    pruned = true;
  }
  return pruned;
}

export async function pruneCompanyHubMongoState(): Promise<boolean> {
  const state = await ensureLoaded();
  const pruned = pruneState(state);
  if (pruned) {
    await persistStateNow(state);
  }
  return pruned;
}

export async function hasAnyCompanyAutoSendEnabled(): Promise<boolean> {
  const state = await ensureLoaded();
  return RECOVERY_GROUPS.some((m) => Boolean(state.rules[m.id]?.autoSend));
}

async function readLocalHub(): Promise<StoredHubState | null> {
  try {
    const raw = await fs.readFile(HUB_FILE_PATH, 'utf8');
    return sanitizeStoredState(JSON.parse(raw));
  } catch {
    return null;
  }
}

async function writeLocalHub(state: StoredHubState): Promise<void> {
  try {
    await fs.mkdir(path.dirname(HUB_FILE_PATH), { recursive: true });
    await fs.writeFile(HUB_FILE_PATH, JSON.stringify(state), 'utf8');
  } catch {
    // Non-fatal in read-only sandboxes
  }
}

async function ensureLoaded(): Promise<StoredHubState> {
  if (loadedOnce && cachedState && (!isMongoAppStateConfigured() || mongoSynced)) {
    return cachedState;
  }
  const localLoaded = await readLocalHub();
  if (isMongoAppStateConfigured()) {
    const remoteResult = await mongoGetBotConfigDocStrict(HUB_DOC_ID);
    if (remoteResult.status === 'found') {
      const remoteState = sanitizeStoredState(remoteResult.data);
      const merged = cachedState
        ? mergeHubStates(cachedState, remoteState)
        : localLoaded
          ? mergeHubStates(localLoaded, remoteState)
          : remoteState;
      cachedState = merged;
      loadedOnce = true;
      mongoSynced = true;
      storageMode = 'mongodb';
      return cachedState;
    }
    if (remoteResult.status === 'missing') {
      cachedState = cachedState ?? localLoaded ?? createInitialState();
      loadedOnce = true;
      mongoSynced = true;
      storageMode = 'mongodb';
      return cachedState;
    }
    // MongoDB is temporarily unavailable (cold start / timeout): serve local/cached state
    // WITHOUT locking loadedOnce or setting mongoSynced so we NEVER overwrite MongoDB with empty data!
    cachedState = cachedState ?? localLoaded ?? createInitialState();
    mongoSynced = false;
    storageMode = 'local';
    return cachedState;
  }
  cachedState = cachedState ?? localLoaded ?? createInitialState();
  loadedOnce = true;
  mongoSynced = true;
  storageMode = 'local';
  return cachedState;
}

async function persistStateNow(state: StoredHubState): Promise<void> {
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  state.updatedAt = new Date().toISOString();
  pruneState(state);
  await writeLocalHub(state);
  if (isMongoAppStateConfigured()) {
    if (!mongoSynced) {
      const remoteResult = await mongoGetBotConfigDocStrict(HUB_DOC_ID);
      if (remoteResult.status === 'unavailable') {
        // Refuse to overwrite MongoDB when we have not confirmed existing history!
        return;
      }
      if (remoteResult.status === 'found') {
        const merged = mergeHubStates(state, sanitizeStoredState(remoteResult.data));
        state.rules = merged.rules;
        state.tracking = merged.tracking;
        state.sentByPhone = merged.sentByPhone;
        state.pendingQueue = merged.pendingQueue;
        state.recoveredTotal = merged.recoveredTotal;
        cachedState = state;
        pruneState(state);
        await writeLocalHub(state);
      }
      loadedOnce = true;
      mongoSynced = true;
    }
    const ok = await mongoUpsertBotConfigDoc(
      HUB_DOC_ID,
      state as unknown as Record<string, unknown>
    );
    if (ok) storageMode = 'mongodb';
  }
}

function schedulePersist(state: StoredHubState, immediate = false): void {
  state.updatedAt = new Date().toISOString();
  pruneState(state);
  if (immediate) {
    void persistStateNow(state);
    return;
  }
  if (persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    void persistStateNow(state);
  }, 1500);
  if (typeof persistTimer.unref === 'function') persistTimer.unref();
}

function cleanPhoneDigits(raw: string): string {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('0')) {
    return `234${digits.slice(1)}`;
  }
  return digits;
}

function classifyCustomerWithWorker(
  customer: CompanyCustomerRecord,
  worker: CompanyWorkerSummary | undefined,
  nowMs: number,
  queueContext?: CompanyQueueContext
) {
  let queueState: 'active' | 'connected' | 'needs_attention' | 'logged_out' | null = null;
  let queueReason: string | null = null;
  if (queueContext) {
    const workerExplicitlyDown = Boolean(
      worker &&
        !worker.socketLive &&
        (worker.status === 'error' ||
          worker.status === 'disconnected' ||
          worker.failureCategory === 'auth_revoked')
    );
    if (
      worker?.socketLive ||
      worker?.status === 'connected' ||
      (!workerExplicitlyDown && queueContext.connectedUids.has(customer.uid))
    ) {
      queueState = 'connected';
    } else if (queueContext.loggedOutByUid.has(customer.uid)) {
      queueState = 'logged_out';
      queueReason = queueContext.loggedOutByUid.get(customer.uid) ?? null;
    } else if (queueContext.needsAttentionByUid.has(customer.uid)) {
      queueState = 'needs_attention';
      queueReason = queueContext.needsAttentionByUid.get(customer.uid) ?? null;
    } else if (queueContext.activeUids.has(customer.uid)) {
      queueState = 'active';
    }
  }
  const freeAccess = getFreeAccessStateSync();
  return classifyRecoveryCandidate({
    uid: customer.uid,
    role: customer.role,
    accountStatus: customer.accountStatus,
    emailVerified: customer.emailVerified,
    subscriptionStatus: customer.subscriptionStatus,
    isLifetime: customer.isLifetime,
    expiresAt: customer.expiresAt,
    trialExpiresAt: customer.trialExpiresAt,
    hasSavedSession: Boolean(worker?.hasSavedSession || customer.hasSavedSession),
    sessionRevoked: Boolean(customer.sessionRevoked),
    createdAt: customer.createdAt,
    socketLive: Boolean(worker?.socketLive),
    workerStatus: worker?.status ?? null,
    removedFromPhone: worker?.failureCategory === 'auth_revoked',
    failureCategory: worker?.failureCategory ?? null,
    retryAttempts: worker?.retryAttempts ?? 0,
    lastError: worker?.disconnectReason ?? null,
    lastConnectedAt: worker?.lastRecoveryAt ?? worker?.lastMessageProcessedAt ?? null,
    queueState,
    queueReason,
    freeAccessActive: freeAccess.active,
    freeAccessTitle: freeAccess.active ? freeAccess.currentEvent?.title ?? 'Free Access' : null,
    nowMs,
  });
}

/**
 * Reconciles live customer states against stored tracking & pendingQueue:
 * - Cancels lower-priority queued messages immediately if a disconnected user expires!
 * - Cancels queued messages & increments recoveredTotal if a user fixed their issue!
 * - Resets incident tracking cleanly when a brand-new incident starts later!
 */
function reconcileState(
  state: StoredHubState,
  customers: CompanyCustomerRecord[],
  workersByUid: Map<string, CompanyWorkerSummary>,
  nowMs: number,
  queueContext?: CompanyQueueContext
): {
  changed: boolean;
  classifiedByUid: Map<string, { customer: CompanyCustomerRecord; result: NonNullable<ReturnType<typeof classifyRecoveryCandidate>> }>;
} {
  let changed = false;
  const nowIso = new Date(nowMs).toISOString();
  const classifiedByUid = new Map<
    string,
    { customer: CompanyCustomerRecord; result: NonNullable<ReturnType<typeof classifyRecoveryCandidate>> }
  >();

  for (const customer of customers) {
    const worker = workersByUid.get(customer.uid);
    const result = classifyCustomerWithWorker(customer, worker, nowMs, queueContext);
    const existing = state.tracking[customer.uid];

    if (!result) {
      // User is solved/healthy/connected/renewed, actively connecting in queue, OR suspended/admin.
      if (existing && !existing.resolvedAt) {
        existing.resolvedAt = nowIso;
        existing.updatedAt = nowIso;
        if (existing.reminderCount > 0 && !queueContext?.activeUids.has(customer.uid)) {
          state.recoveredTotal += 1;
        }
        changed = true;
      }
      continue;
    }

    classifiedByUid.set(customer.uid, { customer, result });

    if (existing) {
      const groupChanged = existing.groupId !== result.groupId;
      const wasResolved = Boolean(existing.resolvedAt);
      const lastSentByGroup: Partial<Record<RecoveryGroupId, string>> = {
        ...(existing.lastSentByGroup ?? {}),
      };
      if (existing.lastSentAt && !lastSentByGroup[existing.groupId]) {
        lastSentByGroup[existing.groupId] = existing.lastSentAt;
      }

      if (groupChanged || wasResolved) {
        // Priority shift (e.g. license_expired <-> active_not_connected <-> phone_offline) OR returning after being resolved.
        // Preserve lastSentByGroup, lastAnySentAt, AND any still-future nextReminderAt/lockedCooldownHours
        // so flipping Free Access ON/OFF or reconnecting NEVER wipes out a user's cooldown timer or resets reminder bursts!
        const priorGroupLastSent = lastSentByGroup[result.groupId] ?? null;
        const priorAnySentAt = latestIso(existing.lastAnySentAt, existing.lastSentAt);
        const priorNextMs = existing.nextReminderAt ? Date.parse(existing.nextReminderAt) : NaN;
        const preserveNextTimer =
          !groupChanged && Number.isFinite(priorNextMs) && priorNextMs > nowMs
            ? existing.nextReminderAt
            : null;
        const preserveReminderCount =
          !groupChanged && existing.reminderCount > 0 ? existing.reminderCount : 0;
        const ruleForTarget = state.rules[result.groupId];
        const priorGroupMs = priorGroupLastSent ? Date.parse(priorGroupLastSent) : NaN;
        const targetCooldownMs = Math.max(1, ruleForTarget?.cooldownHours ?? 24) * 3_600_000;
        const targetNextReminderAt =
          preserveNextTimer ??
          (Number.isFinite(priorGroupMs) && priorGroupMs + targetCooldownMs > nowMs
            ? new Date(priorGroupMs + targetCooldownMs).toISOString()
            : null);

        state.tracking[customer.uid] = {
          uid: customer.uid,
          groupId: result.groupId,
          incidentKey: result.incidentKey,
          incidentStartedAt: result.incidentStartedAt,
          lastSentAt: groupChanged ? priorGroupLastSent : existing.lastSentAt ?? priorGroupLastSent,
          lastAnySentAt: priorAnySentAt,
          lastSentByGroup,
          reminderCount: preserveReminderCount,
          nextReminderAt: targetNextReminderAt,
          lockedCooldownHours: targetNextReminderAt
            ? existing.lockedCooldownHours ?? ruleForTarget?.cooldownHours ?? 24
            : ruleForTarget?.cooldownHours ?? 24,
          snoozedUntil: existing.doNotRemind ? existing.snoozedUntil : null,
          doNotRemind: existing.doNotRemind,
          resolvedAt: null,
          updatedAt: nowIso,
        };
        changed = true;
      } else if (existing.incidentKey !== result.incidentKey) {
        // STILL in the EXACT SAME unresolved group! Update key without EVER wiping lastSentAt or reminderCount!
        existing.incidentKey = result.incidentKey;
        existing.lastSentByGroup = lastSentByGroup;
        existing.updatedAt = nowIso;
        changed = true;
      }
    }
  }

  // Auto-prune pending queue items whose user is resolved, suspended, or shifted priority!
  const beforeLen = state.pendingQueue.length;
  state.pendingQueue = state.pendingQueue.filter((item) => {
    const live = classifiedByUid.get(item.uid);
    if (!live) return false;
    if (live.result.groupId !== item.groupId || live.result.incidentKey !== item.incidentKey) {
      return false;
    }
    const track = state.tracking[item.uid];
    if (track?.doNotRemind) return false;
    return true;
  });
  if (state.pendingQueue.length !== beforeLen) {
    changed = true;
  }

  return { changed, classifiedByUid };
}

export async function getCompanyHubSnapshot(params: {
  customers: CompanyCustomerRecord[];
  workers: CompanyWorkerSummary[];
  adminBotConnected: boolean;
  siteUrl?: string | null;
  queueContext?: CompanyQueueContext;
  nowMs?: number;
}): Promise<CompanyHubSnapshot> {
  const nowMs = params.nowMs ?? Date.now();
  const state = await ensureLoaded();
  const workersByUid = new Map(params.workers.map((w) => [w.uid, w]));
  const { changed, classifiedByUid } = reconcileState(
    state,
    params.customers,
    workersByUid,
    nowMs,
    params.queueContext
  );
  if (changed) {
    schedulePersist(state);
  }

  const queuedUidSet = new Set(state.pendingQueue.map((p) => p.uid));
  const groupsMap = new Map<RecoveryGroupId, { newItems: RecoveryUserItem[]; pastItems: RecoveryUserItem[]; dueCount: number }>();
  for (const meta of RECOVERY_GROUPS) {
    groupsMap.set(meta.id, { newItems: [], pastItems: [], dueCount: 0 });
  }

  let totalAttention = 0;
  let totalNew = 0;
  let totalPast = 0;
  let totalDue = 0;

  for (const { customer, result } of classifiedByUid.values()) {
    const rule = state.rules[result.groupId];
    const track = state.tracking[customer.uid];
    const phoneDigits = cleanPhoneDigits(customer.phoneNumberNormalized || '');
    const sameGroupActive =
      track && track.groupId === result.groupId && !track.resolvedAt;
    const rawReminderCount = sameGroupActive ? track.reminderCount : 0;
    const effectiveLastSentMs = getEffectiveLastSentMs(
      track,
      result.groupId,
      phoneDigits,
      state.sentByPhone
    );
    const durableAnyLastSent = Number.isFinite(effectiveLastSentMs)
      ? new Date(effectiveLastSentMs).toISOString()
      : null;
    const lastSentAt =
      (sameGroupActive ? track.lastSentAt : null) ??
      track?.lastSentByGroup?.[result.groupId] ??
      durableAnyLastSent;
    const snoozedUntil = track?.snoozedUntil ?? null;
    const snoozedActive = Boolean(snoozedUntil && Date.parse(snoozedUntil) > nowMs);
    const doNotRemind = Boolean(track?.doNotRemind);

    const cooldownMs = Math.max(1, rule.cooldownHours) * 60 * 60_000;
    const lockedNextMs =
      sameGroupActive && track?.nextReminderAt ? Date.parse(track.nextReminderAt) : NaN;
    const hasLockedTimer = Number.isFinite(lockedNextMs);
    const elapsedSinceLast = Number.isFinite(effectiveLastSentMs) ? nowMs - effectiveLastSentMs : Infinity;
    const targetNextMs = hasLockedTimer
      ? lockedNextMs
      : Number.isFinite(effectiveLastSentMs)
      ? effectiveLastSentMs + cooldownMs
      : NaN;
    const waitingOnTimer = Number.isFinite(targetNextMs) && nowMs < targetNextMs;
    const recentlyMessaged = waitingOnTimer && Number.isFinite(effectiveLastSentMs);
    const reminderCount = rawReminderCount > 0 ? rawReminderCount : recentlyMessaged ? 1 : 0;
    const dueForReminder =
      reminderCount > 0 &&
      reminderCount < rule.maxReminders &&
      !doNotRemind &&
      !snoozedActive &&
      (!Number.isFinite(targetNextMs) || nowMs >= targetNextMs);
    const nextReminderInHours =
      reminderCount > 0 && waitingOnTimer
        ? Math.max(1, Math.ceil((targetNextMs - nowMs) / 3_600_000))
        : null;

    const item: RecoveryUserItem = {
      uid: customer.uid,
      name: customer.fullName || customer.email || customer.phoneNumberNormalized || 'Customer',
      email: customer.email || '',
      phone: customer.phoneNumberNormalized || '',
      planName: customer.planName,
      groupId: result.groupId,
      incidentKey: result.incidentKey,
      incidentStartedAt: result.incidentStartedAt,
      timeAgoLabel: formatRelativeDuration(result.incidentStartedAt, nowMs),
      reasonDetail: result.reasonDetail,
      bucket: reminderCount > 0 ? 'past' : 'new',
      reminderCount,
      lastSentAt,
      lastSentLabel: lastSentAt ? formatRelativeDuration(lastSentAt, nowMs) : null,
      dueForReminder,
      nextReminderInHours,
      nextReminderAt: Number.isFinite(targetNextMs) ? new Date(targetNextMs).toISOString() : null,
      lockedCooldownHours: sameGroupActive ? track?.lockedCooldownHours ?? rule.cooldownHours : rule.cooldownHours,
      snoozedUntil: snoozedActive ? snoozedUntil : null,
      doNotRemind,
      inPendingQueue: queuedUidSet.has(customer.uid),
    };

    const bucket = groupsMap.get(result.groupId)!;
    totalAttention += 1;
    if (item.bucket === 'new') {
      bucket.newItems.push(item);
      totalNew += 1;
    } else {
      bucket.pastItems.push(item);
      totalPast += 1;
      if (dueForReminder) {
        bucket.dueCount += 1;
        totalDue += 1;
      }
    }
  }

  const groups: CompanyGroupSummary[] = RECOVERY_GROUPS.map((meta) => {
    const b = groupsMap.get(meta.id)!;
    // Newest incidents first so fresh disconnects show right at the top
    b.newItems.sort((a, bItem) => Date.parse(bItem.incidentStartedAt) - Date.parse(a.incidentStartedAt));
    b.pastItems.sort((a, bItem) => Date.parse(bItem.lastSentAt || '0') - Date.parse(a.lastSentAt || '0'));
    return {
      meta,
      rule: state.rules[meta.id],
      newCount: b.newItems.length,
      pastCount: b.pastItems.length,
      dueRemindersCount: b.dueCount,
      newItems: b.newItems,
      pastItems: b.pastItems,
    };
  });

  const freeAccess = getFreeAccessStateSync();
  return {
    serverTime: new Date(nowMs).toISOString(),
    adminBotConnected: params.adminBotConnected,
    storageMode,
    stats: {
      totalAttention,
      newCount: totalNew,
      pastCount: totalPast,
      dueRemindersCount: totalDue,
      pendingQueueCount: state.pendingQueue.length,
      recoveredCount: state.recoveredTotal,
    },
    groups,
    pendingQueue: [...state.pendingQueue].reverse(),
    freeAccessActive: freeAccess.active,
    freeAccessTitle: freeAccess.active ? freeAccess.currentEvent?.title ?? 'Free Access' : null,
  };
}

export async function updateCompanyGroupRule(
  groupId: RecoveryGroupId,
  patch: Partial<Omit<RecoveryGroupRule, 'groupId'>>
): Promise<RecoveryGroupRule> {
  if (!VALID_RECOVERY_GROUP_IDS.has(groupId)) {
    throw new Error('Invalid recovery group.');
  }
  const state = await ensureLoaded();
  const current = state.rules[groupId];
  const updated = normalizeRule(groupId, { ...current, ...patch });
  state.rules[groupId] = updated;
  schedulePersist(state, true);
  return updated;
}

export async function applyCompanyUserAction(params: {
  uid: string;
  action: 'snooze' | 'unsnooze' | 'mute' | 'unmute' | 'resolve';
  snoozeDays?: number;
}): Promise<RecoveryTrackingEntry | null> {
  const state = await ensureLoaded();
  const nowIso = new Date().toISOString();
  const existing = state.tracking[params.uid] ?? {
    uid: params.uid,
    groupId: 'active_not_connected' as RecoveryGroupId,
    incidentKey: 'manual',
    incidentStartedAt: nowIso,
    lastSentAt: null,
    lastAnySentAt: null,
    reminderCount: 0,
    snoozedUntil: null,
    doNotRemind: false,
    resolvedAt: null,
    updatedAt: nowIso,
  };

  if (params.action === 'snooze') {
    const days = Math.max(1, Math.min(30, Number(params.snoozeDays) || 3));
    existing.snoozedUntil = new Date(Date.now() + days * 24 * 3_600_000).toISOString();
    state.pendingQueue = state.pendingQueue.filter((q) => q.uid !== params.uid);
  } else if (params.action === 'unsnooze') {
    existing.snoozedUntil = null;
  } else if (params.action === 'mute') {
    existing.doNotRemind = true;
    state.pendingQueue = state.pendingQueue.filter((q) => q.uid !== params.uid);
  } else if (params.action === 'unmute') {
    existing.doNotRemind = false;
  } else if (params.action === 'resolve') {
    existing.resolvedAt = nowIso;
    state.pendingQueue = state.pendingQueue.filter((q) => q.uid !== params.uid);
  }

  existing.updatedAt = nowIso;
  state.tracking[params.uid] = existing;
  schedulePersist(state, true);
  return existing;
}

export async function clearCompanyPendingQueue(itemId?: string): Promise<number> {
  const state = await ensureLoaded();
  const before = state.pendingQueue.length;
  state.pendingQueue = itemId ? state.pendingQueue.filter((q) => q.id !== itemId) : [];
  schedulePersist(state, true);
  return before - state.pendingQueue.length;
}

function enqueuePendingItem(state: StoredHubState, item: Omit<PendingQueueItem, 'id' | 'queuedAt'>): boolean {
  const exists = state.pendingQueue.some(
    (p) => p.uid === item.uid && p.groupId === item.groupId
  );
  if (exists) return false;
  state.pendingQueue.push({
    ...item,
    id: `pq_${crypto.randomBytes(6).toString('hex')}`,
    queuedAt: new Date().toISOString(),
  });
  if (state.pendingQueue.length > MAX_PENDING_QUEUE) {
    state.pendingQueue = state.pendingQueue.slice(state.pendingQueue.length - MAX_PENDING_QUEUE);
  }
  return true;
}

function recordMessageSent(
  state: StoredHubState,
  uid: string,
  groupId: RecoveryGroupId,
  incidentKey: string,
  incidentStartedAt: string,
  phoneDigits?: string,
  cooldownHoursOverride?: number,
  nowMsOverride?: number
): void {
  const nowMs = nowMsOverride ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const prev = state.tracking[uid];
  const sameGroup = prev && prev.groupId === groupId && !prev.resolvedAt;
  const effectiveHours = Math.max(
    1,
    Math.min(720, Math.round(cooldownHoursOverride ?? state.rules[groupId]?.cooldownHours ?? 24))
  );
  const nextReminderAt = new Date(nowMs + effectiveHours * 3_600_000).toISOString();
  const lastSentByGroup: Partial<Record<RecoveryGroupId, string>> = {
    ...(prev?.lastSentByGroup ?? {}),
    [groupId]: nowIso,
  };
  state.tracking[uid] = {
    uid,
    groupId,
    incidentKey,
    incidentStartedAt,
    lastSentAt: nowIso,
    lastAnySentAt: nowIso,
    lastSentByGroup,
    reminderCount: sameGroup ? prev.reminderCount + 1 : 1,
    nextReminderAt,
    lockedCooldownHours: effectiveHours,
    snoozedUntil: null,
    doNotRemind: Boolean(prev?.doNotRemind),
    resolvedAt: null,
    updatedAt: nowIso,
  };
  const cleanDigits = cleanPhoneDigits(phoneDigits || '');
  if (cleanDigits.length >= 7 && cleanDigits.length <= 16) {
    state.sentByPhone[cleanDigits] = nowIso;
  }
  state.pendingQueue = state.pendingQueue.filter((q) => q.uid !== uid);
}

function getGroupLastSentMs(
  track: RecoveryTrackingEntry | undefined,
  groupId: RecoveryGroupId
): number {
  if (!track) return NaN;
  const groupTs = track.lastSentByGroup?.[groupId];
  if (groupTs) {
    const ms = Date.parse(groupTs);
    if (Number.isFinite(ms)) return ms;
  }
  if (track.groupId === groupId && track.lastSentAt) {
    const ms = Date.parse(track.lastSentAt);
    if (Number.isFinite(ms)) return ms;
  }
  return NaN;
}

function getEffectiveLastSentMs(
  track: RecoveryTrackingEntry | undefined,
  groupId: RecoveryGroupId,
  phoneDigits: string,
  sentByPhone: Record<string, string>
): number {
  const candidates: number[] = [];
  if (track) {
    const groupTs = track.lastSentByGroup?.[groupId];
    if (groupTs) {
      const ms = Date.parse(groupTs);
      if (Number.isFinite(ms)) candidates.push(ms);
    }
    if (track.lastSentAt) {
      const ms = Date.parse(track.lastSentAt);
      if (Number.isFinite(ms)) candidates.push(ms);
    }
    if (track.lastAnySentAt) {
      const ms = Date.parse(track.lastAnySentAt);
      if (Number.isFinite(ms)) candidates.push(ms);
    }
  }
  const cleanDigits = cleanPhoneDigits(phoneDigits || '');
  if (cleanDigits && sentByPhone[cleanDigits]) {
    const ms = Date.parse(sentByPhone[cleanDigits]);
    if (Number.isFinite(ms)) candidates.push(ms);
  }
  return candidates.length > 0 ? Math.max(...candidates) : NaN;
}

/**
 * Dispatches recovery messages for specific UIDs (or pending queue), performing a
 * STRICT LIVE RE-CHECK right before every single message fires so an expired or
 * already-reconnected user NEVER receives the wrong message.
 */
export async function dispatchCompanyRecoveryMessages(params: {
  uids?: string[];
  expectedGroupId?: RecoveryGroupId;
  fromPendingQueue?: boolean;
  customMessage?: string;
  linkKeyOverride?: string;
  customers: CompanyCustomerRecord[];
  workers: CompanyWorkerSummary[];
  siteUrl?: string | null;
  sendTextMessage: ((phoneDigits: string, text: string) => Promise<void>) | null;
  queueIfOffline?: boolean;
  forceResend?: boolean;
  queueContext?: CompanyQueueContext;
}): Promise<{
  sent: number;
  queued: number;
  skipped: number;
  skippedCooldown: number;
  failed: number;
  errors: string[];
}> {
  const nowMs = Date.now();
  const state = await ensureLoaded();
  const workersByUid = new Map(params.workers.map((w) => [w.uid, w]));
  const { classifiedByUid } = reconcileState(
    state,
    params.customers,
    workersByUid,
    nowMs,
    params.queueContext
  );

  const targetUids = params.fromPendingQueue
    ? Array.from(new Set(state.pendingQueue.map((q) => q.uid)))
    : Array.from(new Set(params.uids ?? []));

  let sent = 0;
  let queued = 0;
  let skipped = 0;
  let skippedCooldown = 0;
  let failed = 0;
  const errors: string[] = [];

  for (let i = 0; i < targetUids.length; i += 1) {
    const uid = targetUids[i];
    const live = classifiedByUid.get(uid);
    if (!live) {
      // User already reconnected, renewed, verified, or is suspended -> NEVER send stale reminder!
      state.pendingQueue = state.pendingQueue.filter((q) => q.uid !== uid);
      skipped += 1;
      continue;
    }

    const track = state.tracking[uid];
    if (track?.doNotRemind) {
      skipped += 1;
      continue;
    }

    const { customer, result } = live;
    if (params.expectedGroupId && result.groupId !== params.expectedGroupId) {
      // Strict category isolation: never send a message or record tracking under a different group!
      skipped += 1;
      continue;
    }
    const phoneDigits = cleanPhoneDigits(customer.phoneNumberNormalized || '');
    if (phoneDigits.length < 7 || phoneDigits.length > 16) {
      skipped += 1;
      continue;
    }

    const rule = state.rules[result.groupId];
    const effectiveLastSentMs = getEffectiveLastSentMs(
      track,
      result.groupId,
      phoneDigits,
      state.sentByPhone
    );
    const lockedNextMs =
      track && track.groupId === result.groupId && !track.resolvedAt && track.nextReminderAt
        ? Date.parse(track.nextReminderAt)
        : NaN;
    const cooldownMs = Math.max(1, rule.cooldownHours) * 60 * 60_000;
    const blockedByTimer = Number.isFinite(lockedNextMs)
      ? nowMs < lockedNextMs
      : Number.isFinite(effectiveLastSentMs) && nowMs - effectiveLastSentMs < cooldownMs;
    // Manual Remind / Send ALWAYS bypasses the timer and resets only THAT person to rule.cooldownHours.
    // Pending queue auto-flushes still respect the locked timer unless forceResend is explicitly true.
    if (params.fromPendingQueue && !params.forceResend && blockedByTimer) {
      state.pendingQueue = state.pendingQueue.filter((q) => q.uid !== uid);
      skipped += 1;
      skippedCooldown += 1;
      continue;
    }

    const freeAccessNow = getFreeAccessStateSync();
    const isFollowUp =
      track && track.incidentKey === result.incidentKey && !track.resolvedAt && track.reminderCount > 0;
    const freeAccessDefault =
      freeAccessNow.active && result.groupId === 'active_not_connected'
        ? `Hi {name}, you currently have an active free license (${freeAccessNow.currentEvent?.title || 'Free Access'}), but your WhatsApp bot is not paired yet. Link your number below so your bot starts working for you right away!`
        : null;
    const groupMeta = RECOVERY_GROUPS.find((m) => m.id === result.groupId);
    const usingStockDefault =
      !isFollowUp && groupMeta && rule.message.trim() === groupMeta.defaultMessage.trim();
    const chosenTemplate =
      params.customMessage?.trim() ||
      (freeAccessDefault && usingStockDefault
        ? freeAccessDefault
        : isFollowUp
          ? rule.followUpMessage
          : rule.message);
    const chosenLinkKey = sanitizeTemplateLinkKey(params.linkKeyOverride ?? rule.linkKey);
    const finalText = renderRecoveryMessage({
      template: chosenTemplate,
      linkKey: chosenLinkKey,
      siteUrl: params.siteUrl,
      name: customer.fullName,
      email: customer.email,
      phone: phoneDigits,
      planName: freeAccessNow.active
        ? `${freeAccessNow.currentEvent?.title || 'Free Access'} (Free)`
        : customer.planName,
      incidentStartedAt: result.incidentStartedAt,
      nowMs,
    });

    if (!params.sendTextMessage) {
      if (params.queueIfOffline !== false) {
        const added = enqueuePendingItem(state, {
          uid,
          name: customer.fullName || customer.email || phoneDigits,
          email: customer.email || '',
          phone: phoneDigits,
          groupId: result.groupId,
          incidentKey: result.incidentKey,
          incidentStartedAt: result.incidentStartedAt,
          reasonDetail: result.reasonDetail,
          messagePreview: finalText.slice(0, 120),
          customMessage: params.customMessage?.trim() || undefined,
          linkKey: chosenLinkKey,
          source: 'manual',
        });
        if (added) queued += 1;
        else skipped += 1;
      } else {
        skipped += 1;
      }
      continue;
    }

    try {
      await params.sendTextMessage(phoneDigits, finalText);
      recordMessageSent(
        state,
        uid,
        result.groupId,
        result.incidentKey,
        result.incidentStartedAt,
        phoneDigits,
        rule.cooldownHours
      );
      await persistStateNow(state);
      sent += 1;
      if (i < targetUids.length - 1) {
        await new Promise<void>((resolve) => {
          const t = setTimeout(resolve, 1800 + Math.floor(Math.random() * 1200));
          if (typeof t.unref === 'function') t.unref();
        });
      }
    } catch (err) {
      failed += 1;
      const msg = err instanceof Error ? err.message : 'Send failed';
      if (errors.length < 8) {
        errors.push(`${customer.fullName || phoneDigits}: ${msg.slice(0, 80)}`);
      }
      if (/not connected|disconnected|socket closed/i.test(msg)) {
        // Queue remaining items automatically if admin bot dropped mid-run
        enqueuePendingItem(state, {
          uid,
          name: customer.fullName || customer.email || phoneDigits,
          email: customer.email || '',
          phone: phoneDigits,
          groupId: result.groupId,
          incidentKey: result.incidentKey,
          incidentStartedAt: result.incidentStartedAt,
          reasonDetail: result.reasonDetail,
          messagePreview: finalText.slice(0, 120),
          customMessage: params.customMessage?.trim() || undefined,
          linkKey: chosenLinkKey,
          source: 'manual',
        });
        queued += 1;
        break;
      }
    }
  }

  await persistStateNow(state);
  return { sent, queued, skipped, skippedCooldown, failed, errors };
}

let autoTickInFlight = false;
const FREE_ACCESS_SETTLE_MS = 10 * 60_000;
const CROSS_GROUP_FLAP_GUARD_MS = 30 * 60_000;
const DEFAULT_MAX_PER_TICK = 5;

function isCompanyAutoSendPausedByFreeAccess(nowMs: number): boolean {
  const freeAccess = getFreeAccessStateSync();
  if (freeAccess.active) return true;
  const lastWindow = (freeAccess.windows || [])[freeAccess.windows.length - 1];
  const lastEndedMs = lastWindow?.endedAt ? Date.parse(lastWindow.endedAt) : NaN;
  if (Number.isFinite(lastEndedMs) && nowMs >= lastEndedMs && nowMs - lastEndedMs < FREE_ACCESS_SETTLE_MS) {
    return true;
  }
  return false;
}

/**
 * Background server tick (runs every 60s, ZERO Firestore reads).
 * - Pauses automatically during Global Free Access and for 10 minutes right after it ends,
 *   so toggling Free Access or reconnecting users NEVER blasts Company recovery WhatsApp messages.
 * - Only acts on groups where admin explicitly turned `autoSend: true`.
 * - Respects each group's configured `cooldownHours` (e.g. 6h, 12h, 24h) even after group shifts,
 *   plus a 30-minute cross-group anti-flap guard (no rigid 24h global lock).
 * - Never exceeds 5 messages per tick by default to keep Admin WhatsApp healthy.
 */
export async function runCompanyAutoSendTick(params: {
  customers: CompanyCustomerRecord[];
  workers: CompanyWorkerSummary[];
  siteUrl?: string | null;
  sendTextMessage: ((phoneDigits: string, text: string) => Promise<void>) | null;
  delayMs?: number;
  maxPerTick?: number;
  nowMs?: number;
  ignoreFreeAccessPause?: boolean;
  queueContext?: CompanyQueueContext;
}): Promise<{ sent: number; queued: number; pausedByFreeAccess?: boolean }> {
  if (autoTickInFlight || params.customers.length === 0) {
    return { sent: 0, queued: 0 };
  }
  autoTickInFlight = true;
  let sent = 0;
  let queued = 0;

  try {
    const nowMs = params.nowMs ?? Date.now();
    const state = await ensureLoaded();
    const hasAnyAuto = RECOVERY_GROUPS.some((m) => state.rules[m.id]?.autoSend);
    const workersByUid = new Map(params.workers.map((w) => [w.uid, w]));
    const { changed, classifiedByUid } = reconcileState(
      state,
      params.customers,
      workersByUid,
      nowMs,
      params.queueContext
    );

    if (!hasAnyAuto) {
      if (changed) schedulePersist(state);
      return { sent: 0, queued: 0 };
    }

    // Pause background Company auto-send during Global Free Access and the 10-minute settle window after OFF.
    // Manual Send / Remind buttons in Company Hub remain available whenever admin taps them directly.
    if (!params.ignoreFreeAccessPause && isCompanyAutoSendPausedByFreeAccess(nowMs)) {
      if (changed) schedulePersist(state);
      return { sent: 0, queued: 0, pausedByFreeAccess: true };
    }

    const MAX_PER_TICK = Math.max(1, Math.min(8, Math.floor(params.maxPerTick ?? DEFAULT_MAX_PER_TICK)));
    let processed = 0;

    // Sort fairly: never-reminded customers FIRST, then oldest last-sent timestamp!
    const candidates = Array.from(classifiedByUid.values()).sort((a, b) => {
      const aPhone = cleanPhoneDigits(a.customer.phoneNumberNormalized || '');
      const bPhone = cleanPhoneDigits(b.customer.phoneNumberNormalized || '');
      const aLast = getEffectiveLastSentMs(state.tracking[a.customer.uid], a.result.groupId, aPhone, state.sentByPhone);
      const bLast = getEffectiveLastSentMs(state.tracking[b.customer.uid], b.result.groupId, bPhone, state.sentByPhone);
      const aVal = Number.isFinite(aLast) ? aLast : 0;
      const bVal = Number.isFinite(bLast) ? bLast : 0;
      return aVal - bVal;
    });

    for (const { customer, result } of candidates) {
      if (processed >= MAX_PER_TICK) break;
      const rule = state.rules[result.groupId];
      if (!rule.autoSend) continue;

      const track = state.tracking[customer.uid];
      if (track?.doNotRemind) continue;
      if (track?.snoozedUntil && Date.parse(track.snoozedUntil) > nowMs) continue;

      const sameGroupActive = track && track.groupId === result.groupId && !track.resolvedAt;
      const reminderCount = sameGroupActive ? track.reminderCount : 0;
      if (reminderCount >= rule.maxReminders) continue;

      const phoneDigits = cleanPhoneDigits(customer.phoneNumberNormalized || '');
      if (phoneDigits.length < 7 || phoneDigits.length > 16) continue;

      // Respect THIS group's exact configured cooldownHours (e.g. 6h, 12h, 24h) even if the user
      // bounced out and back into this group during a Free Access toggle or reconnect flap.
      const lockedNextMs =
        sameGroupActive && track?.nextReminderAt ? Date.parse(track.nextReminderAt) : NaN;
      const groupLastSentMs = getGroupLastSentMs(track, result.groupId);
      const anyLastSentMs = getEffectiveLastSentMs(track, result.groupId, phoneDigits, state.sentByPhone);
      const cooldownMs = Math.max(1, rule.cooldownHours) * 60 * 60_000;
      if (Number.isFinite(lockedNextMs) && nowMs < lockedNextMs) {
        continue;
      }
      if (Number.isFinite(groupLastSentMs) && nowMs - groupLastSentMs < cooldownMs) {
        continue;
      }
      // Cross-group anti-flap guard (30 minutes, NOT a rigid 24h lock) so custom 6h per-group reminders still work
      // while preventing instant back-to-back different messages when a user changes groups.
      if (Number.isFinite(anyLastSentMs) && nowMs - anyLastSentMs < CROSS_GROUP_FLAP_GUARD_MS) {
        continue;
      }

      const template = reminderCount > 0 ? rule.followUpMessage : rule.message;
      const finalText = renderRecoveryMessage({
        template,
        linkKey: rule.linkKey,
        siteUrl: params.siteUrl,
        name: customer.fullName,
        email: customer.email,
        phone: phoneDigits,
        planName: customer.planName,
        incidentStartedAt: result.incidentStartedAt,
        nowMs,
      });

      if (!params.sendTextMessage) {
        const added = enqueuePendingItem(state, {
          uid: customer.uid,
          name: customer.fullName || customer.email || phoneDigits,
          email: customer.email || '',
          phone: phoneDigits,
          groupId: result.groupId,
          incidentKey: result.incidentKey,
          incidentStartedAt: result.incidentStartedAt,
          reasonDetail: result.reasonDetail,
          messagePreview: finalText.slice(0, 120),
          linkKey: rule.linkKey,
          source: 'auto',
        });
        if (added) {
          queued += 1;
          processed += 1;
        }
        continue;
      }

      try {
        await params.sendTextMessage(phoneDigits, finalText);
        recordMessageSent(
          state,
          customer.uid,
          result.groupId,
          result.incidentKey,
          result.incidentStartedAt,
          phoneDigits,
          rule.cooldownHours,
          nowMs
        );
        // Persist immediately after EVERY sent message so restarts can NEVER re-spam!
        await persistStateNow(state);
        sent += 1;
        processed += 1;
        const paceMs = typeof params.delayMs === 'number' ? Math.max(0, params.delayMs) : 2000;
        if (processed < MAX_PER_TICK && paceMs > 0) {
          await new Promise<void>((resolve) => {
            const t = setTimeout(resolve, paceMs);
            if (typeof t.unref === 'function') t.unref();
          });
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        if (/not connected|disconnected|socket closed/i.test(msg)) {
          enqueuePendingItem(state, {
            uid: customer.uid,
            name: customer.fullName || customer.email || phoneDigits,
            email: customer.email || '',
            phone: phoneDigits,
            groupId: result.groupId,
            incidentKey: result.incidentKey,
            incidentStartedAt: result.incidentStartedAt,
            reasonDetail: result.reasonDetail,
            messagePreview: finalText.slice(0, 120),
            linkKey: rule.linkKey,
            source: 'auto',
          });
          queued += 1;
          break;
        }
      }
    }

    if (changed || sent > 0 || queued > 0) {
      await persistStateNow(state);
    }
  } finally {
    autoTickInFlight = false;
  }

  return { sent, queued };
}
