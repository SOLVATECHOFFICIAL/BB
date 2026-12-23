import crypto from 'node:crypto';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { getAdminFirestore } from './firebaseAdmin.ts';
import {
  DEFAULT_GROUP_SECURITY_SETTINGS,
  hasUnparsedWarningHistoryData,
  mergeWarningHistory,
  normalizeWarningHistory,
  sanitizeGroupSecuritySettings,
  type GroupSecuritySettings,
  type WarningHistoryEntry,
} from '../src/utils/groupSecurity.ts';
import {
  createDefaultGroupGreetingSettings,
  sanitizeGroupGreetingSettings,
  type GroupGreetingSettings,
} from '../src/utils/groupGreetings.ts';
import { type AutoReactMode } from '../src/utils/autoReact.ts';
import {
  sanitizeChannelAutoReactConfig,
  type ChannelAutoReactConfig,
} from '../src/utils/channelAutoReact.ts';
import {
  DEFAULT_STATUS_AUTOMATION_CONFIG,
  sanitizeExemptedHiddenJids,
  sanitizeStatusAutomationConfig,
  type StatusAutomationConfig,
} from '../src/utils/statusAutomation.ts';
import {
  DEFAULT_AUTO_REPLY_CONFIG,
  sanitizeAutoReplyConfig,
  type AutoReplyConfig,
} from '../src/utils/autoReply.ts';
import {
  DEFAULT_OFFLINE_BACKUP_CONFIG,
  sanitizeOfflineBackupConfig,
  type OfflineBackupConfig,
} from '../src/utils/offlineBackup.ts';
import type { ScheduledStatusItem } from '../src/utils/statusScheduler.ts';
import {
  capWarningHistoryForMongo,
  isFirestoreQuotaLikeError,
  isMongoAppStateConfigured,
  mongoGetBotConfigDoc,
  mongoGetGroupSharedDoc,
  mongoGetGroupSharedDocsBatch,
  mongoUpsertBotConfigDoc,
  mongoUpsertGroupSharedDoc,
  sanitizeScheduledStatusesForMongo,
} from './mongoAppStateStore.ts';

export interface SharedGroupState {
  groupJid: string;
  security: GroupSecuritySettings;
  greetings: GroupGreetingSettings;
  antiDeleteEnabled: boolean;
  antiEditEnabled: boolean;
  autoReact: {
    enabled: boolean;
    mode: AutoReactMode;
  };
  warnings: Record<string, number>;
  warningHistory: WarningHistoryEntry[];
  updatedAt: string;
}

export interface PersistedUserBotConfig {
  antiDeleteDirectEnabled?: boolean;
  antiEditDirectEnabled?: boolean;
  autoReactEnabled?: boolean;
  autoReactEmojis?: string[];
  channelAutoReactConfig?: ChannelAutoReactConfig;
  statusAutomationConfig?: StatusAutomationConfig;
  statusHiddenExemptions?: string[];
  autoReplyConfig?: AutoReplyConfig;
  greetingsMasterEnabled?: boolean;
  offlineBackupConfig?: OfflineBackupConfig;
  spamDelayMs?: number;
  scheduledStatuses?: ScheduledStatusItem[];
  notificationPreferences?: Record<string, unknown>;
  vivAutoSendToDm?: boolean;
  updatedAt?: string;
}

export type SharedEventKind =
  | 'welcome'
  | 'goodbye'
  | 'moderate'
  | 'autoreact'
  | 'antidelete'
  | 'antiedit'
  | 'autoreply';

function groupDocId(groupJid: string): string {
  const safe = groupJid.trim().toLowerCase().replace(/[^a-z0-9._@-]/g, '_');
  if (safe && safe.length <= 180) return safe;
  return `grp_${crypto.createHash('sha256').update(groupJid).digest('hex')}`;
}

function claimDocId(groupJid: string, kind: SharedEventKind, eventKey: string): string {
  const hash = crypto
    .createHash('sha256')
    .update(`${groupJid.toLowerCase()}::${kind}::${eventKey}`)
    .digest('hex');
  return `${kind}_${hash}`;
}

function createEmptySharedGroupState(groupJid: string): SharedGroupState {
  return {
    groupJid,
    security: { ...DEFAULT_GROUP_SECURITY_SETTINGS },
    greetings: createDefaultGroupGreetingSettings(),
    antiDeleteEnabled: false,
    antiEditEnabled: false,
    autoReact: { enabled: false, mode: 'all' },
    warnings: {},
    warningHistory: [],
    updatedAt: new Date().toISOString(),
  };
}

function sanitizeWarningsMap(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== 'object') return {};
  const clean: Record<string, number> = {};
  for (const [memberJid, count] of Object.entries(raw as Record<string, unknown>)) {
    const n = Math.floor(Number(count));
    if (memberJid && Number.isFinite(n) && n > 0) {
      clean[memberJid] = Math.min(n, 99);
    }
  }
  return clean;
}

function mapSharedGroupDoc(groupJid: string, data: Record<string, unknown>): SharedGroupState {
  const base = createEmptySharedGroupState(groupJid);
  const autoReactRaw =
    data.autoReact && typeof data.autoReact === 'object'
      ? (data.autoReact as { enabled?: unknown; mode?: unknown })
      : null;

  return {
    groupJid,
    security: sanitizeGroupSecuritySettings(
      data.security as Partial<GroupSecuritySettings> | undefined,
      DEFAULT_GROUP_SECURITY_SETTINGS.warnLimit
    ),
    greetings: sanitizeGroupGreetingSettings(
      data.greetings as Partial<GroupGreetingSettings> | undefined,
      base.greetings
    ),
    antiDeleteEnabled: Boolean(data.antiDeleteEnabled),
    antiEditEnabled: Boolean(data.antiEditEnabled),
    autoReact: {
      enabled: Boolean(autoReactRaw?.enabled),
      mode: autoReactRaw?.mode === 'reply_or_mention' ? 'reply_or_mention' : 'all',
    },
    warnings: sanitizeWarningsMap(data.warnings),
    warningHistory: normalizeWarningHistory(data.warningHistory, groupJid),
    updatedAt:
      typeof data.updatedAt === 'string'
        ? data.updatedAt
        : data.updatedAt instanceof Timestamp
        ? data.updatedAt.toDate().toISOString()
        : new Date().toISOString(),
  };
}

// In-memory TTL caches & lightweight zero-write telemetry counters for 300+ user efficiency
const DEFAULT_CACHE_TTL_MS = 24 * 60 * 60_000;
const MISSING_FALLBACK_TTL_MS = 24 * 60 * 60_000;
const MAX_CACHE_ENTRIES = 1000;
const MAX_MISSING_GROUP_CACHE = 5000;
const MAX_MISSING_USER_CACHE = 1000;

const memoryGroupStates = new Map<string, SharedGroupState>();
const memoryGroupCacheMeta = new Map<string, number>();
const memoryEventClaims = new Map<string, { ownerUid: string; expiresAtMs: number }>();
const memoryUserConfigs = new Map<string, PersistedUserBotConfig>();
const memoryUserConfigMeta = new Map<string, number>();
const missingGroupFallbackCheckedAt = new Map<string, number>();
const missingUserFallbackCheckedAt = new Map<string, number>();

function isFirestoreAppStateFallbackDisabled(): boolean {
  // Strictly OFF by default in MongoDB mode so missing groups/configs use ZERO Firestore reads.
  // Set ENABLE_FIRESTORE_APP_STATE_FALLBACK=true only if doing a one-time migration from legacy Firestore docs.
  return (
    process.env.DISABLE_FIRESTORE_APP_STATE_FALLBACK === 'true' ||
    process.env.ENABLE_FIRESTORE_APP_STATE_FALLBACK !== 'true'
  );
}

function markMissingGroupFallback(docId: string, nowMs: number): void {
  if (missingGroupFallbackCheckedAt.size >= MAX_MISSING_GROUP_CACHE) {
    const oldest = missingGroupFallbackCheckedAt.keys().next().value;
    if (oldest) missingGroupFallbackCheckedAt.delete(oldest);
  }
  missingGroupFallbackCheckedAt.set(docId, nowMs);
}

function isMissingGroupFallbackRecent(docId: string, nowMs: number): boolean {
  const checkedAt = missingGroupFallbackCheckedAt.get(docId);
  if (checkedAt === undefined) return false;
  if (nowMs - checkedAt >= MISSING_FALLBACK_TTL_MS) {
    missingGroupFallbackCheckedAt.delete(docId);
    return false;
  }
  return true;
}

function markMissingUserFallback(uid: string, nowMs: number): void {
  if (missingUserFallbackCheckedAt.size >= MAX_MISSING_USER_CACHE) {
    const oldest = missingUserFallbackCheckedAt.keys().next().value;
    if (oldest) missingUserFallbackCheckedAt.delete(oldest);
  }
  missingUserFallbackCheckedAt.set(uid, nowMs);
}

function isMissingUserFallbackRecent(uid: string, nowMs: number): boolean {
  const checkedAt = missingUserFallbackCheckedAt.get(uid);
  if (checkedAt === undefined) return false;
  if (nowMs - checkedAt >= MISSING_FALLBACK_TTL_MS) {
    missingUserFallbackCheckedAt.delete(uid);
    return false;
  }
  return true;
}

type GroupPatchListener = (groupJid: string, state: SharedGroupState) => void;
const groupPatchListeners = new Set<GroupPatchListener>();

export function subscribeSharedGroupUpdates(listener: GroupPatchListener): () => void {
  groupPatchListeners.add(listener);
  return () => {
    groupPatchListeners.delete(listener);
  };
}

function notifyGroupPatchListeners(groupJid: string, state: SharedGroupState): void {
  for (const listener of groupPatchListeners) {
    try {
      listener(groupJid, structuredClone(state));
    } catch {
      // Never let a single listener break state propagation
    }
  }
}

const costMetrics = {
  firestoreReads: 0,
  firestoreWrites: 0,
  mongoReads: 0,
  mongoWrites: 0,
  cacheHits: 0,
  cacheMisses: 0,
  skippedNoOpWrites: 0,
};

let localQuotaCooldownUntilMs = 0;

function isLocalQuotaCooldownActive(): boolean {
  return Date.now() < localQuotaCooldownUntilMs;
}

function noteQuotaError(err: unknown): void {
  if (isFirestoreQuotaLikeError(err)) {
    localQuotaCooldownUntilMs = Date.now() + 10 * 60_000;
  }
}

export function getFirestoreCostMetrics() {
  let activeWarningsTotal = 0;
  for (const state of memoryGroupStates.values()) {
    for (const count of Object.values(state.warnings)) {
      activeWarningsTotal += count;
    }
  }
  return {
    ...costMetrics,
    cachedGroups: memoryGroupStates.size,
    cachedUserConfigs: memoryUserConfigs.size,
    activeEventClaims: memoryEventClaims.size,
    activeWarningsTotal,
    mongoPrimary: isMongoAppStateConfigured(),
    cacheHitRatePct:
      costMetrics.cacheHits + costMetrics.cacheMisses > 0
        ? Math.round(
            (costMetrics.cacheHits / (costMetrics.cacheHits + costMetrics.cacheMisses)) * 100
          )
        : 0,
  };
}

export function invalidateSharedGroupCache(groupJid?: string): void {
  if (groupJid) {
    memoryGroupCacheMeta.delete(groupJid);
    return;
  }
  memoryGroupCacheMeta.clear();
  memoryUserConfigMeta.clear();
}

export function resetSharedStateForTests(): void {
  memoryGroupStates.clear();
  memoryGroupCacheMeta.clear();
  memoryEventClaims.clear();
  memoryUserConfigs.clear();
  memoryUserConfigMeta.clear();
  missingGroupFallbackCheckedAt.clear();
  missingUserFallbackCheckedAt.clear();
  localQuotaCooldownUntilMs = 0;
  costMetrics.firestoreReads = 0;
  costMetrics.firestoreWrites = 0;
  costMetrics.mongoReads = 0;
  costMetrics.mongoWrites = 0;
  costMetrics.cacheHits = 0;
  costMetrics.cacheMisses = 0;
  costMetrics.skippedNoOpWrites = 0;
}

function setBoundedGroupCache(groupJid: string, state: SharedGroupState, nowMs = Date.now()): void {
  if (memoryGroupStates.size >= MAX_CACHE_ENTRIES && !memoryGroupStates.has(groupJid)) {
    const oldestKey = memoryGroupStates.keys().next().value;
    if (oldestKey) {
      memoryGroupStates.delete(oldestKey);
      memoryGroupCacheMeta.delete(oldestKey);
    }
  }
  memoryGroupStates.set(groupJid, structuredClone(state));
  memoryGroupCacheMeta.set(groupJid, nowMs);
}

function setBoundedUserCache(uid: string, config: PersistedUserBotConfig, nowMs = Date.now()): void {
  if (memoryUserConfigs.size >= MAX_CACHE_ENTRIES && !memoryUserConfigs.has(uid)) {
    const oldestKey = memoryUserConfigs.keys().next().value;
    if (oldestKey) {
      memoryUserConfigs.delete(oldestKey);
      memoryUserConfigMeta.delete(oldestKey);
    }
  }
  memoryUserConfigs.set(uid, structuredClone(config));
  memoryUserConfigMeta.set(uid, nowMs);
}

function pruneMemoryClaims(nowMs: number): void {
  if (memoryEventClaims.size < 2000) return;
  for (const [k, v] of memoryEventClaims.entries()) {
    if (v.expiresAtMs <= nowMs) {
      memoryEventClaims.delete(k);
    }
  }
}

export function stableJsonEqual(a: unknown, b: unknown): boolean {
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return false;
  }
}

function sharedGroupStateToRecord(state: SharedGroupState): Record<string, unknown> {
  return {
    groupJid: state.groupJid,
    security: state.security,
    greetings: state.greetings,
    antiDeleteEnabled: state.antiDeleteEnabled,
    antiEditEnabled: state.antiEditEnabled,
    autoReact: state.autoReact,
    warnings: sanitizeWarningsMap(state.warnings),
    warningHistory: capWarningHistoryForMongo(state.warningHistory),
    updatedAt: state.updatedAt,
  };
}

export async function getSharedGroupState(
  groupJid: string,
  opts?: { forceRefresh?: boolean; cacheTtlMs?: number }
): Promise<SharedGroupState> {
  if (!groupJid || !groupJid.endsWith('@g.us')) {
    return createEmptySharedGroupState(groupJid);
  }
  const nowMs = Date.now();
  const ttlMs = opts?.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS;
  const cached = memoryGroupStates.get(groupJid);
  const fetchedAt = memoryGroupCacheMeta.get(groupJid) ?? 0;

  if (!opts?.forceRefresh && cached && nowMs - fetchedAt < ttlMs) {
    costMetrics.cacheHits += 1;
    return structuredClone(cached);
  }

  costMetrics.cacheMisses += 1;
  const docId = groupDocId(groupJid);

  // 1) MongoDB-first (zero Firebase quota)
  if (isMongoAppStateConfigured()) {
    costMetrics.mongoReads += 1;
    const mongoData = await mongoGetGroupSharedDoc(docId);
    if (mongoData) {
      const mapped = mapSharedGroupDoc(groupJid, mongoData);
      setBoundedGroupCache(groupJid, mapped, nowMs);
      return mapped;
    }

    // One-time lazy migration ONLY when explicitly enabled via ENABLE_FIRESTORE_APP_STATE_FALLBACK=true
    const skipFallback =
      isFirestoreAppStateFallbackDisabled() || isMissingGroupFallbackRecent(docId, nowMs);
    const db = skipFallback || isLocalQuotaCooldownActive() ? null : getAdminFirestore();
    if (db) {
      costMetrics.firestoreReads += 1;
      try {
        const snap = await db.collection('groupSharedConfigs').doc(docId).get();
        const mapped = snap.exists
          ? mapSharedGroupDoc(groupJid, snap.data() as Record<string, unknown>)
          : createEmptySharedGroupState(groupJid);
        setBoundedGroupCache(groupJid, mapped, nowMs);
        if (snap.exists) {
          missingGroupFallbackCheckedAt.delete(docId);
          costMetrics.mongoWrites += 1;
          void mongoUpsertGroupSharedDoc(docId, sharedGroupStateToRecord(mapped));
        } else {
          markMissingGroupFallback(docId, nowMs);
          costMetrics.mongoWrites += 1;
          void mongoUpsertGroupSharedDoc(docId, sharedGroupStateToRecord(mapped));
        }
        return mapped;
      } catch (err) {
        noteQuotaError(err);
      }
    }
    if (cached) return structuredClone(cached);
    const empty = createEmptySharedGroupState(groupJid);
    setBoundedGroupCache(groupJid, empty, nowMs);
    // Keep missing docs out of Firestore permanently by initializing default in MongoDB
    costMetrics.mongoWrites += 1;
    void mongoUpsertGroupSharedDoc(docId, sharedGroupStateToRecord(empty));
    return empty;
  }

  // 2) Legacy Firestore-only path (when MONGODB_URI is not configured)
  const db = isLocalQuotaCooldownActive() ? null : getAdminFirestore();
  if (!db) {
    if (cached) {
      costMetrics.cacheHits += 1;
      return structuredClone(cached);
    }
    return createEmptySharedGroupState(groupJid);
  }

  costMetrics.firestoreReads += 1;
  try {
    const snap = await db.collection('groupSharedConfigs').doc(docId).get();
    const mapped = snap.exists
      ? mapSharedGroupDoc(groupJid, snap.data() as Record<string, unknown>)
      : createEmptySharedGroupState(groupJid);
    setBoundedGroupCache(groupJid, mapped, nowMs);
    return mapped;
  } catch (err) {
    noteQuotaError(err);
    return cached ? structuredClone(cached) : createEmptySharedGroupState(groupJid);
  }
}

export async function getSharedGroupStatesBatch(
  groupJids: string[],
  opts?: { forceRefresh?: boolean; cacheTtlMs?: number }
): Promise<Map<string, SharedGroupState>> {
  const unique = Array.from(new Set(groupJids.filter((j) => j && j.endsWith('@g.us'))));
  const out = new Map<string, SharedGroupState>();
  if (unique.length === 0) return out;

  const nowMs = Date.now();
  const ttlMs = opts?.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS;
  const toFetch: string[] = [];

  for (const jid of unique) {
    const cached = memoryGroupStates.get(jid);
    const fetchedAt = memoryGroupCacheMeta.get(jid) ?? 0;
    if (!opts?.forceRefresh && cached && nowMs - fetchedAt < ttlMs) {
      costMetrics.cacheHits += 1;
      out.set(jid, structuredClone(cached));
    } else {
      toFetch.push(jid);
    }
  }

  if (toFetch.length === 0) return out;

  let remainingForFirestore = toFetch;

  // 1) MongoDB-first batch lookup (zero Firebase quota)
  if (isMongoAppStateConfigured()) {
    const docIds = toFetch.map(groupDocId);
    costMetrics.mongoReads += toFetch.length;
    const mongoMap = await mongoGetGroupSharedDocsBatch(docIds);
    const skipAllFallback = isFirestoreAppStateFallbackDisabled();
    const missingFromMongo: string[] = [];
    for (const jid of toFetch) {
      const id = groupDocId(jid);
      const raw = mongoMap.get(id);
      if (raw) {
        missingGroupFallbackCheckedAt.delete(id);
        const mapped = mapSharedGroupDoc(jid, raw);
        setBoundedGroupCache(jid, mapped, nowMs);
        out.set(jid, mapped);
      } else if (skipAllFallback || isMissingGroupFallbackRecent(id, nowMs)) {
        const empty = createEmptySharedGroupState(jid);
        setBoundedGroupCache(jid, empty, nowMs);
      } else {
        missingFromMongo.push(jid);
      }
    }
    remainingForFirestore = missingFromMongo;
  }

  if (remainingForFirestore.length === 0) return out;

  const db = isLocalQuotaCooldownActive() ? null : getAdminFirestore();
  if (!db) {
    for (const jid of remainingForFirestore) {
      const existing = memoryGroupStates.get(jid);
      if (existing) out.set(jid, structuredClone(existing));
    }
    return out;
  }

  const migrateToMongo = isMongoAppStateConfigured();
  try {
    const chunkSize = 100;
    for (let i = 0; i < remainingForFirestore.length; i += chunkSize) {
      const chunk = remainingForFirestore.slice(i, i + chunkSize);
      const refs = chunk.map((jid) => db.collection('groupSharedConfigs').doc(groupDocId(jid)));
      costMetrics.cacheMisses += chunk.length;
      costMetrics.firestoreReads += chunk.length;
      const snaps = await db.getAll(...refs);
      snaps.forEach((snap, idx) => {
        const jid = chunk[idx];
        const id = groupDocId(jid);
        if (!snap.exists) {
          if (migrateToMongo) markMissingGroupFallback(id, nowMs);
          setBoundedGroupCache(jid, createEmptySharedGroupState(jid), nowMs);
          return;
        }
        const mapped = mapSharedGroupDoc(jid, snap.data() as Record<string, unknown>);
        setBoundedGroupCache(jid, mapped, nowMs);
        out.set(jid, mapped);
        if (migrateToMongo) {
          missingGroupFallbackCheckedAt.delete(id);
          costMetrics.mongoWrites += 1;
          void mongoUpsertGroupSharedDoc(id, sharedGroupStateToRecord(mapped));
        }
      });
    }
  } catch (err) {
    noteQuotaError(err);
    for (const jid of remainingForFirestore) {
      const existing = memoryGroupStates.get(jid);
      if (existing) out.set(jid, structuredClone(existing));
    }
  }
  return out;
}

export interface SharedGroupPatchResult {
  state: SharedGroupState;
  persisted: boolean;
  skipped?: boolean;
  error?: string;
}

export async function saveSharedGroupPatchDetailed(
  groupJid: string,
  patch: Partial<{
    security: GroupSecuritySettings;
    greetings: GroupGreetingSettings;
    antiDeleteEnabled: boolean;
    antiEditEnabled: boolean;
    autoReact: { enabled: boolean; mode: AutoReactMode };
  }>
): Promise<SharedGroupPatchResult> {
  if (!groupJid || !groupJid.endsWith('@g.us')) {
    return {
      state: createEmptySharedGroupState(groupJid),
      persisted: false,
      error: 'Invalid group JID.',
    };
  }
  const current = await getSharedGroupState(groupJid);
  const nextSecurity =
    patch.security !== undefined
      ? sanitizeGroupSecuritySettings(patch.security, current.security.warnLimit)
      : current.security;
  const nextGreetings =
    patch.greetings !== undefined
      ? sanitizeGroupGreetingSettings(patch.greetings, current.greetings)
      : current.greetings;
  const nextAntiDelete =
    patch.antiDeleteEnabled !== undefined ? Boolean(patch.antiDeleteEnabled) : current.antiDeleteEnabled;
  const nextAntiEdit =
    patch.antiEditEnabled !== undefined ? Boolean(patch.antiEditEnabled) : current.antiEditEnabled;
  const nextAutoReact =
    patch.autoReact !== undefined
      ? {
          enabled: Boolean(patch.autoReact.enabled),
          mode: (patch.autoReact.mode === 'reply_or_mention' ? 'reply_or_mention' : 'all') as AutoReactMode,
        }
      : current.autoReact;

  // Skip no-op writes to minimize Firestore write costs and unnecessary cross-admin broadcasts
  const changed =
    (patch.security !== undefined && !stableJsonEqual(nextSecurity, current.security)) ||
    (patch.greetings !== undefined && !stableJsonEqual(nextGreetings, current.greetings)) ||
    (patch.antiDeleteEnabled !== undefined && nextAntiDelete !== current.antiDeleteEnabled) ||
    (patch.antiEditEnabled !== undefined && nextAntiEdit !== current.antiEditEnabled) ||
    (patch.autoReact !== undefined && !stableJsonEqual(nextAutoReact, current.autoReact));

  if (!changed) {
    costMetrics.skippedNoOpWrites += 1;
    return { state: current, persisted: true, skipped: true };
  }

  const next: SharedGroupState = {
    ...current,
    security: nextSecurity,
    greetings: nextGreetings,
    antiDeleteEnabled: nextAntiDelete,
    antiEditEnabled: nextAntiEdit,
    autoReact: nextAutoReact,
    updatedAt: new Date().toISOString(),
  };

  setBoundedGroupCache(groupJid, next);
  notifyGroupPatchListeners(groupJid, next);

  const docId = groupDocId(groupJid);

  // MongoDB-first persistence (zero Firebase writes)
  if (isMongoAppStateConfigured()) {
    costMetrics.mongoWrites += 1;
    const saved = await mongoUpsertGroupSharedDoc(docId, sharedGroupStateToRecord(next));
    return {
      state: next,
      persisted: saved,
      ...(saved ? {} : { error: 'MongoDB write failed; kept in memory.' }),
    };
  }

  const db = isLocalQuotaCooldownActive() ? null : getAdminFirestore();
  if (!db) {
    return {
      state: next,
      persisted: false,
      error: 'Shared database is not configured or temporarily paused.',
    };
  }

  try {
    const payload: Record<string, unknown> = {
      groupJid,
      updatedAt: FieldValue.serverTimestamp(),
    };
    if (patch.security !== undefined) payload.security = next.security;
    if (patch.greetings !== undefined) payload.greetings = next.greetings;
    if (patch.antiDeleteEnabled !== undefined) payload.antiDeleteEnabled = next.antiDeleteEnabled;
    if (patch.antiEditEnabled !== undefined) payload.antiEditEnabled = next.antiEditEnabled;
    if (patch.autoReact !== undefined) payload.autoReact = next.autoReact;

    await db.collection('groupSharedConfigs').doc(docId).set(payload, { merge: true });
    costMetrics.firestoreWrites += 1;
    return { state: next, persisted: true };
  } catch (err) {
    noteQuotaError(err);
    const message = err instanceof Error ? err.message : 'Unknown error';
    console.warn('[group-shared] failed to persist group patch to Firestore:', {
      groupJid,
      error: message,
    });
    return { state: next, persisted: false, error: message };
  }
}

export async function saveSharedGroupPatch(
  groupJid: string,
  patch: Partial<{
    security: GroupSecuritySettings;
    greetings: GroupGreetingSettings;
    antiDeleteEnabled: boolean;
    antiEditEnabled: boolean;
    autoReact: { enabled: boolean; mode: AutoReactMode };
  }>
): Promise<SharedGroupState> {
  const result = await saveSharedGroupPatchDetailed(groupJid, patch);
  return result.state;
}

/**
 * Atomically increments a member's shared warning count in Firestore so
 * warnings persist across disconnects, license expiry, re-pairs, and ALL group admins.
 */
export async function incrementSharedGroupWarning(params: {
  groupJid: string;
  memberJid: string;
  historyEntry: WarningHistoryEntry;
  defaultLimit: number;
}): Promise<{ count: number; limit: number; warnings: Record<string, number>; warningHistory: WarningHistoryEntry[] }> {
  const { groupJid, memberJid, historyEntry, defaultLimit } = params;

  // MongoDB-first warning increment (zero Firebase reads/writes, capped history)
  if (isMongoAppStateConfigured()) {
    const current = await getSharedGroupState(groupJid);
    const limit = current.security.warnLimit || defaultLimit;
    const count = (current.warnings[memberJid] || 0) + 1;
    const warnings = sanitizeWarningsMap({ ...current.warnings, [memberJid]: count });
    const warningHistory = capWarningHistoryForMongo(
      mergeWarningHistory([{ ...historyEntry, totalWarnings: count, maxWarnings: limit }], {
        raw: current.warningHistory,
        fallbackGroupJid: groupJid,
      })
    );
    const updated: SharedGroupState = {
      ...current,
      warnings,
      warningHistory,
      updatedAt: new Date().toISOString(),
    };
    setBoundedGroupCache(groupJid, updated);
    costMetrics.mongoWrites += 1;
    void mongoUpsertGroupSharedDoc(groupDocId(groupJid), sharedGroupStateToRecord(updated));
    return { count, limit, warnings, warningHistory };
  }

  const db = isLocalQuotaCooldownActive() ? null : getAdminFirestore();

  if (!db) {
    const current = memoryGroupStates.get(groupJid) ?? createEmptySharedGroupState(groupJid);
    const limit = current.security.warnLimit || defaultLimit;
    const count = (current.warnings[memberJid] || 0) + 1;
    const warnings = { ...current.warnings, [memberJid]: count };
    const warningHistory = capWarningHistoryForMongo(
      mergeWarningHistory([{ ...historyEntry, totalWarnings: count, maxWarnings: limit }], {
        raw: current.warningHistory,
        fallbackGroupJid: groupJid,
      })
    );
    memoryGroupStates.set(groupJid, {
      ...current,
      warnings,
      warningHistory,
      updatedAt: new Date().toISOString(),
    });
    return { count, limit, warnings, warningHistory };
  }

  const ref = db.collection('groupSharedConfigs').doc(groupDocId(groupJid));
  try {
    return await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const rawData = snap.exists ? (snap.data() as Record<string, unknown>) : null;
      const current = rawData
        ? mapSharedGroupDoc(groupJid, rawData)
        : createEmptySharedGroupState(groupJid);
      const limit = current.security.warnLimit || defaultLimit;
      const count = (current.warnings[memberJid] || 0) + 1;
      const warnings = sanitizeWarningsMap({ ...current.warnings, [memberJid]: count });
      const warningHistory = capWarningHistoryForMongo(
        mergeWarningHistory([{ ...historyEntry, totalWarnings: count, maxWarnings: limit }], {
          raw: current.warningHistory,
          fallbackGroupJid: groupJid,
        })
      );
      const skipHistoryOverwrite =
        rawData !== null &&
        hasUnparsedWarningHistoryData(rawData.warningHistory, current.warningHistory);

      const writePayload: Record<string, unknown> = {
        groupJid,
        warnings,
        updatedAt: FieldValue.serverTimestamp(),
      };
      if (!skipHistoryOverwrite && Array.isArray(warningHistory)) {
        writePayload.warningHistory = warningHistory;
      }

      tx.set(ref, writePayload, { merge: true });

      memoryGroupStates.set(groupJid, {
        ...current,
        warnings,
        warningHistory,
        updatedAt: new Date().toISOString(),
      });
      return { count, limit, warnings, warningHistory };
    });
  } catch (err) {
    noteQuotaError(err);
    const current = memoryGroupStates.get(groupJid) ?? createEmptySharedGroupState(groupJid);
    const limit = current.security.warnLimit || defaultLimit;
    const count = (current.warnings[memberJid] || 0) + 1;
    const warnings = { ...current.warnings, [memberJid]: count };
    const warningHistory = capWarningHistoryForMongo(
      mergeWarningHistory([{ ...historyEntry, totalWarnings: count, maxWarnings: limit }], {
        raw: current.warningHistory,
        fallbackGroupJid: groupJid,
      })
    );
    memoryGroupStates.set(groupJid, {
      ...current,
      warnings,
      warningHistory,
      updatedAt: new Date().toISOString(),
    });
    return { count, limit, warnings, warningHistory };
  }
}

export async function clearSharedGroupWarnings(
  groupJid: string,
  memberKeys?: string[]
): Promise<Record<string, number>> {
  const current = await getSharedGroupState(groupJid);
  const nextWarnings = { ...current.warnings };
  if (memberKeys && memberKeys.length > 0) {
    for (const k of memberKeys) {
      if (k) delete nextWarnings[k];
    }
  } else {
    for (const k of Object.keys(nextWarnings)) delete nextWarnings[k];
  }
  const updated: SharedGroupState = {
    ...current,
    warnings: sanitizeWarningsMap(nextWarnings),
    updatedAt: new Date().toISOString(),
  };
  setBoundedGroupCache(groupJid, updated);

  if (isMongoAppStateConfigured()) {
    costMetrics.mongoWrites += 1;
    void mongoUpsertGroupSharedDoc(groupDocId(groupJid), sharedGroupStateToRecord(updated));
    return updated.warnings;
  }

  const db = isLocalQuotaCooldownActive() ? null : getAdminFirestore();
  if (!db) return updated.warnings;

  try {
    await db
      .collection('groupSharedConfigs')
      .doc(groupDocId(groupJid))
      .set(
        {
          groupJid,
          warnings: updated.warnings,
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
  } catch (err) {
    noteQuotaError(err);
    // Non-fatal fallback retained in memory
  }
  return updated.warnings;
}

export async function appendSharedWarningHistory(
  groupJid: string,
  entry: WarningHistoryEntry
): Promise<WarningHistoryEntry[]> {
  const current = await getSharedGroupState(groupJid);
  const warningHistory = capWarningHistoryForMongo(
    mergeWarningHistory([entry], {
      raw: current.warningHistory,
      fallbackGroupJid: groupJid,
    })
  );
  const updated: SharedGroupState = {
    ...current,
    warningHistory,
    updatedAt: new Date().toISOString(),
  };
  setBoundedGroupCache(groupJid, updated);

  if (isMongoAppStateConfigured()) {
    costMetrics.mongoWrites += 1;
    void mongoUpsertGroupSharedDoc(groupDocId(groupJid), sharedGroupStateToRecord(updated));
    return warningHistory;
  }

  const db = isLocalQuotaCooldownActive() ? null : getAdminFirestore();
  if (!db) return warningHistory;

  try {
    const ref = db.collection('groupSharedConfigs').doc(groupDocId(groupJid));
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const rawData = snap.exists ? (snap.data() as Record<string, unknown>) : null;
      const existingNormalized = rawData
        ? normalizeWarningHistory(rawData.warningHistory, groupJid)
        : [];
      const merged = capWarningHistoryForMongo(
        mergeWarningHistory([entry], {
          raw: existingNormalized,
          fallbackGroupJid: groupJid,
        })
      );
      const skipOverwrite =
        rawData !== null &&
        hasUnparsedWarningHistoryData(rawData.warningHistory, existingNormalized);
      if (skipOverwrite) {
        return;
      }
      tx.set(
        ref,
        {
          groupJid,
          warningHistory: merged,
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
      memoryGroupStates.set(groupJid, {
        ...current,
        warningHistory: merged,
        updatedAt: new Date().toISOString(),
      });
    });
  } catch (err) {
    noteQuotaError(err);
    // Non-fatal
  }
  return memoryGroupStates.get(groupJid)?.warningHistory ?? warningHistory;
}

/**
 * Randomly elects EXACTLY ONE bot/admin across all connected PHANTOM instances
 * to execute a shared group action (welcome, goodbye, delete/warn/kick, auto-react,
 * anti-delete, anti-edit). Random jitter ensures fair load spreading so the same
 * admin isn't always picked.
 */
export async function claimRandomGroupAction(params: {
  groupJid: string;
  kind: SharedEventKind;
  eventKey: string;
  ownerUid: string;
  ttlMs?: number;
  maxJitterMs?: number;
}): Promise<boolean> {
  const {
    groupJid,
    kind,
    eventKey,
    ownerUid,
    ttlMs = 10 * 60 * 1000,
    maxJitterMs = 420,
  } = params;

  if (!groupJid || !eventKey || !ownerUid) return true;

  const useDistributedClaims = process.env.ENABLE_DISTRIBUTED_GROUP_CLAIMS === 'true';

  // Randomized jitter is only needed when multiple server replicas race on Firestore.
  // In single-server mode, process-local memoryEventClaims elects atomically at 0ms.
  if (useDistributedClaims) {
    const jitter = Math.floor(Math.random() * Math.max(0, maxJitterMs));
    if (jitter > 0) {
      await new Promise((resolve) => setTimeout(resolve, jitter));
    }
  }

  const nowMs = Date.now();
  const id = claimDocId(groupJid, kind, eventKey);
  pruneMemoryClaims(nowMs);

  const memExisting = memoryEventClaims.get(id);
  if (memExisting && memExisting.expiresAtMs > nowMs) {
    return memExisting.ownerUid === ownerUid;
  }

  const db = useDistributedClaims ? getAdminFirestore() : null;
  if (!db) {
    memoryEventClaims.set(id, { ownerUid, expiresAtMs: nowMs + ttlMs });
    return true;
  }

  const ref = db.collection('groupEventClaims').doc(id);
  try {
    let timeoutHandle: ReturnType<typeof setTimeout> | null = null;
    const won = await Promise.race([
      db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (snap.exists) {
          const data = snap.data() as { ownerUid?: string; expiresAt?: Timestamp };
          const expMs = data.expiresAt instanceof Timestamp ? data.expiresAt.toMillis() : 0;
          if (expMs > nowMs) {
            return data.ownerUid === ownerUid;
          }
        }
        tx.set(ref, {
          groupJid,
          kind,
          ownerUid,
          createdAt: FieldValue.serverTimestamp(),
          expiresAt: Timestamp.fromDate(new Date(nowMs + ttlMs)),
        });
        return true;
      }),
      new Promise<boolean>((_, reject) => {
        timeoutHandle = setTimeout(() => reject(new Error('claim_timeout')), 2500);
        if (typeof timeoutHandle.unref === 'function') timeoutHandle.unref();
      }),
    ]).finally(() => {
      if (timeoutHandle) clearTimeout(timeoutHandle);
    });
    if (won) {
      memoryEventClaims.set(id, { ownerUid, expiresAtMs: nowMs + ttlMs });
    } else {
      memoryEventClaims.set(id, { ownerUid: '__other__', expiresAtMs: nowMs + ttlMs });
    }
    return won;
  } catch {
    // If Firestore is temporarily unreachable or slow, allow local memory claim immediately
    memoryEventClaims.set(id, { ownerUid, expiresAtMs: nowMs + ttlMs });
    return true;
  }
}

function mapUserBotConfigData(data: Record<string, unknown>): PersistedUserBotConfig {
  return {
    ...(typeof data.antiDeleteDirectEnabled === 'boolean'
      ? { antiDeleteDirectEnabled: data.antiDeleteDirectEnabled }
      : {}),
    ...(typeof data.antiEditDirectEnabled === 'boolean'
      ? { antiEditDirectEnabled: data.antiEditDirectEnabled }
      : {}),
    ...(typeof data.autoReactEnabled === 'boolean'
      ? { autoReactEnabled: data.autoReactEnabled }
      : {}),
    ...(Array.isArray(data.autoReactEmojis)
      ? {
          autoReactEmojis: data.autoReactEmojis.filter(
            (v): v is string => typeof v === 'string'
          ),
        }
      : {}),
    ...(data.channelAutoReactConfig && typeof data.channelAutoReactConfig === 'object'
      ? {
          channelAutoReactConfig: sanitizeChannelAutoReactConfig(
            data.channelAutoReactConfig
          ),
        }
      : {}),
    ...(data.statusAutomationConfig && typeof data.statusAutomationConfig === 'object'
      ? {
          statusAutomationConfig: sanitizeStatusAutomationConfig(
            data.statusAutomationConfig as Partial<StatusAutomationConfig>,
            DEFAULT_STATUS_AUTOMATION_CONFIG
          ),
        }
      : {}),
    ...(Array.isArray(data.statusHiddenExemptions)
      ? {
          statusHiddenExemptions: sanitizeExemptedHiddenJids(data.statusHiddenExemptions),
        }
      : {}),
    ...(data.autoReplyConfig && typeof data.autoReplyConfig === 'object'
      ? {
          autoReplyConfig: sanitizeAutoReplyConfig(
            data.autoReplyConfig as Partial<AutoReplyConfig>
          ),
        }
      : {}),
    ...(typeof data.greetingsMasterEnabled === 'boolean'
      ? { greetingsMasterEnabled: data.greetingsMasterEnabled }
      : {}),
    ...(data.offlineBackupConfig && typeof data.offlineBackupConfig === 'object'
      ? {
          offlineBackupConfig: sanitizeOfflineBackupConfig(
            data.offlineBackupConfig as Partial<OfflineBackupConfig>
          ),
        }
      : {}),
    ...(typeof data.spamDelayMs === 'number' ? { spamDelayMs: data.spamDelayMs } : {}),
    ...(Array.isArray(data.scheduledStatuses)
      ? { scheduledStatuses: sanitizeScheduledStatusesForMongo(data.scheduledStatuses) }
      : {}),
    ...(data.notificationPreferences && typeof data.notificationPreferences === 'object'
      ? { notificationPreferences: data.notificationPreferences as Record<string, unknown> }
      : {}),
    ...(typeof data.vivAutoSendToDm === 'boolean'
      ? { vivAutoSendToDm: data.vivAutoSendToDm }
      : {}),
  };
}

export async function loadUserBotConfig(
  uid: string,
  opts?: { forceRefresh?: boolean; cacheTtlMs?: number }
): Promise<PersistedUserBotConfig | null> {
  if (!uid) return null;
  const nowMs = Date.now();
  const ttlMs = opts?.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS;
  const cached = memoryUserConfigs.get(uid);
  const fetchedAt = memoryUserConfigMeta.get(uid) ?? 0;

  if (!opts?.forceRefresh && cached && nowMs - fetchedAt < ttlMs) {
    costMetrics.cacheHits += 1;
    return structuredClone(cached);
  }

  costMetrics.cacheMisses += 1;

  // 1) MongoDB-first (zero Firebase quota)
  if (isMongoAppStateConfigured()) {
    costMetrics.mongoReads += 1;
    const mongoData = await mongoGetBotConfigDoc(uid);
    if (mongoData) {
      const config = mapUserBotConfigData(mongoData);
      setBoundedUserCache(uid, config, nowMs);
      return config;
    }

    // One-time lazy migration ONLY when explicitly enabled via ENABLE_FIRESTORE_APP_STATE_FALLBACK=true
    const skipFallback =
      isFirestoreAppStateFallbackDisabled() || isMissingUserFallbackRecent(uid, nowMs);
    const db = skipFallback || isLocalQuotaCooldownActive() ? null : getAdminFirestore();
    if (db) {
      costMetrics.firestoreReads += 1;
      try {
        const snap = await db.collection('userBotConfigs').doc(uid).get();
        if (!snap.exists) {
          markMissingUserFallback(uid, nowMs);
          const defaultCfg: PersistedUserBotConfig = { updatedAt: new Date(nowMs).toISOString() };
          setBoundedUserCache(uid, defaultCfg, nowMs);
          costMetrics.mongoWrites += 1;
          void mongoUpsertBotConfigDoc(uid, defaultCfg as Record<string, unknown>);
          return defaultCfg;
        }
        missingUserFallbackCheckedAt.delete(uid);
        const config = mapUserBotConfigData(snap.data() as Record<string, unknown>);
        setBoundedUserCache(uid, config, nowMs);
        costMetrics.mongoWrites += 1;
        void mongoUpsertBotConfigDoc(uid, config as Record<string, unknown>);
        return config;
      } catch (err) {
        noteQuotaError(err);
      }
    }
    if (cached) return structuredClone(cached);
    const defaultCfg: PersistedUserBotConfig = { updatedAt: new Date(nowMs).toISOString() };
    setBoundedUserCache(uid, defaultCfg, nowMs);
    costMetrics.mongoWrites += 1;
    void mongoUpsertBotConfigDoc(uid, defaultCfg as Record<string, unknown>);
    return defaultCfg;
  }

  // 2) Legacy Firestore-only path (when MONGODB_URI is not configured)
  const db = isLocalQuotaCooldownActive() ? null : getAdminFirestore();
  if (!db) {
    return cached ? structuredClone(cached) : null;
  }

  costMetrics.firestoreReads += 1;
  try {
    const snap = await db.collection('userBotConfigs').doc(uid).get();
    if (!snap.exists) return null;
    const config = mapUserBotConfigData(snap.data() as Record<string, unknown>);
    setBoundedUserCache(uid, config, nowMs);
    return config;
  } catch (err) {
    noteQuotaError(err);
    return cached ? structuredClone(cached) : null;
  }
}

export async function saveUserBotConfigPatch(
  uid: string,
  patch: Partial<PersistedUserBotConfig>
): Promise<void> {
  if (!uid) return;
  const prev = memoryUserConfigs.get(uid) ?? {};
  let hasChange = false;
  for (const [k, v] of Object.entries(patch)) {
    if (v !== undefined && !stableJsonEqual((prev as Record<string, unknown>)[k], v)) {
      hasChange = true;
      break;
    }
  }
  if (!hasChange) {
    costMetrics.skippedNoOpWrites += 1;
    return;
  }

  const nextConfig: PersistedUserBotConfig = {
    ...prev,
    ...patch,
    ...(patch.scheduledStatuses !== undefined
      ? { scheduledStatuses: sanitizeScheduledStatusesForMongo(patch.scheduledStatuses) }
      : {}),
    updatedAt: new Date().toISOString(),
  };
  setBoundedUserCache(uid, nextConfig);

  // MongoDB-first persistence (zero Firebase writes)
  if (isMongoAppStateConfigured()) {
    costMetrics.mongoWrites += 1;
    await mongoUpsertBotConfigDoc(uid, nextConfig as Record<string, unknown>);
    return;
  }

  const db = isLocalQuotaCooldownActive() ? null : getAdminFirestore();
  if (!db) return;

  try {
    await db
      .collection('userBotConfigs')
      .doc(uid)
      .set(
        {
          ...patch,
          uid,
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
    costMetrics.firestoreWrites += 1;
  } catch (err) {
    noteQuotaError(err);
    // Non-fatal: local disk copy remains intact
  }
}
