import crypto from 'node:crypto';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { getAdminFirestore } from './firebaseAdmin.ts';
import {
  DEFAULT_GROUP_SECURITY_SETTINGS,
  MAX_WARNING_HISTORY_ENTRIES,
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
  DEFAULT_STATUS_AUTOMATION_CONFIG,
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
  autoReactEmojis?: string[];
  statusAutomationConfig?: StatusAutomationConfig;
  autoReplyConfig?: AutoReplyConfig;
  greetingsMasterEnabled?: boolean;
  offlineBackupConfig?: OfflineBackupConfig;
  spamDelayMs?: number;
  updatedAt?: string;
}

export type SharedEventKind =
  | 'welcome'
  | 'goodbye'
  | 'moderate'
  | 'autoreact'
  | 'antidelete'
  | 'antiedit';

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
    warningHistory: Array.isArray(data.warningHistory)
      ? (data.warningHistory as WarningHistoryEntry[])
          .filter((e) => Boolean(e && typeof e === 'object' && e.id))
          .slice(0, MAX_WARNING_HISTORY_ENTRIES)
      : [],
    updatedAt:
      typeof data.updatedAt === 'string'
        ? data.updatedAt
        : data.updatedAt instanceof Timestamp
        ? data.updatedAt.toDate().toISOString()
        : new Date().toISOString(),
  };
}

// In-memory fallbacks so single-instance / unconfigured dev environments keep working identically
const memoryGroupStates = new Map<string, SharedGroupState>();
const memoryEventClaims = new Map<string, { ownerUid: string; expiresAtMs: number }>();
const memoryUserConfigs = new Map<string, PersistedUserBotConfig>();

function pruneMemoryClaims(nowMs: number): void {
  if (memoryEventClaims.size < 2000) return;
  for (const [k, v] of memoryEventClaims.entries()) {
    if (v.expiresAtMs <= nowMs) {
      memoryEventClaims.delete(k);
    }
  }
}

export async function getSharedGroupState(groupJid: string): Promise<SharedGroupState> {
  if (!groupJid || !groupJid.endsWith('@g.us')) {
    return createEmptySharedGroupState(groupJid);
  }
  const db = getAdminFirestore();
  if (!db) {
    const existing = memoryGroupStates.get(groupJid);
    return existing ? structuredClone(existing) : createEmptySharedGroupState(groupJid);
  }
  try {
    const snap = await db.collection('groupSharedConfigs').doc(groupDocId(groupJid)).get();
    if (!snap.exists) return createEmptySharedGroupState(groupJid);
    return mapSharedGroupDoc(groupJid, snap.data() as Record<string, unknown>);
  } catch {
    const existing = memoryGroupStates.get(groupJid);
    return existing ? structuredClone(existing) : createEmptySharedGroupState(groupJid);
  }
}

export async function getSharedGroupStatesBatch(
  groupJids: string[]
): Promise<Map<string, SharedGroupState>> {
  const unique = Array.from(new Set(groupJids.filter((j) => j && j.endsWith('@g.us'))));
  const out = new Map<string, SharedGroupState>();
  if (unique.length === 0) return out;

  const db = getAdminFirestore();
  if (!db) {
    for (const jid of unique) {
      const existing = memoryGroupStates.get(jid);
      if (existing) out.set(jid, structuredClone(existing));
    }
    return out;
  }

  try {
    const chunkSize = 100;
    for (let i = 0; i < unique.length; i += chunkSize) {
      const chunk = unique.slice(i, i + chunkSize);
      const refs = chunk.map((jid) => db.collection('groupSharedConfigs').doc(groupDocId(jid)));
      const snaps = await db.getAll(...refs);
      snaps.forEach((snap, idx) => {
        if (!snap.exists) return;
        const jid = chunk[idx];
        const mapped = mapSharedGroupDoc(jid, snap.data() as Record<string, unknown>);
        memoryGroupStates.set(jid, structuredClone(mapped));
        out.set(jid, mapped);
      });
    }
  } catch {
    for (const jid of unique) {
      const existing = memoryGroupStates.get(jid);
      if (existing) out.set(jid, structuredClone(existing));
    }
  }
  return out;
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
  if (!groupJid || !groupJid.endsWith('@g.us')) {
    return createEmptySharedGroupState(groupJid);
  }
  const current = await getSharedGroupState(groupJid);
  const next: SharedGroupState = {
    ...current,
    ...(patch.security !== undefined
      ? { security: sanitizeGroupSecuritySettings(patch.security, current.security.warnLimit) }
      : {}),
    ...(patch.greetings !== undefined
      ? { greetings: sanitizeGroupGreetingSettings(patch.greetings, current.greetings) }
      : {}),
    ...(patch.antiDeleteEnabled !== undefined
      ? { antiDeleteEnabled: Boolean(patch.antiDeleteEnabled) }
      : {}),
    ...(patch.antiEditEnabled !== undefined
      ? { antiEditEnabled: Boolean(patch.antiEditEnabled) }
      : {}),
    ...(patch.autoReact !== undefined
      ? {
          autoReact: {
            enabled: Boolean(patch.autoReact.enabled),
            mode: patch.autoReact.mode === 'reply_or_mention' ? 'reply_or_mention' : 'all',
          },
        }
      : {}),
    updatedAt: new Date().toISOString(),
  };

  memoryGroupStates.set(groupJid, structuredClone(next));

  const db = getAdminFirestore();
  if (!db) return next;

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

    await db.collection('groupSharedConfigs').doc(groupDocId(groupJid)).set(payload, { merge: true });
  } catch (err) {
    console.warn('[group-shared] failed to persist group patch to Firestore:', {
      groupJid,
      error: err instanceof Error ? err.message : 'Unknown error',
    });
  }
  return next;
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
  const db = getAdminFirestore();

  if (!db) {
    const current = memoryGroupStates.get(groupJid) ?? createEmptySharedGroupState(groupJid);
    const limit = current.security.warnLimit || defaultLimit;
    const count = (current.warnings[memberJid] || 0) + 1;
    const warnings = { ...current.warnings, [memberJid]: count };
    const warningHistory = [
      { ...historyEntry, totalWarnings: count, maxWarnings: limit },
      ...current.warningHistory,
    ].slice(0, MAX_WARNING_HISTORY_ENTRIES);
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
      const current = snap.exists
        ? mapSharedGroupDoc(groupJid, snap.data() as Record<string, unknown>)
        : createEmptySharedGroupState(groupJid);
      const limit = current.security.warnLimit || defaultLimit;
      const count = (current.warnings[memberJid] || 0) + 1;
      const warnings = { ...current.warnings, [memberJid]: count };
      const warningHistory = [
        { ...historyEntry, totalWarnings: count, maxWarnings: limit },
        ...current.warningHistory,
      ].slice(0, MAX_WARNING_HISTORY_ENTRIES);

      tx.set(
        ref,
        {
          groupJid,
          warnings,
          warningHistory,
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );

      memoryGroupStates.set(groupJid, {
        ...current,
        warnings,
        warningHistory,
        updatedAt: new Date().toISOString(),
      });
      return { count, limit, warnings, warningHistory };
    });
  } catch {
    const current = memoryGroupStates.get(groupJid) ?? createEmptySharedGroupState(groupJid);
    const limit = current.security.warnLimit || defaultLimit;
    const count = (current.warnings[memberJid] || 0) + 1;
    const warnings = { ...current.warnings, [memberJid]: count };
    const warningHistory = [
      { ...historyEntry, totalWarnings: count, maxWarnings: limit },
      ...current.warningHistory,
    ].slice(0, MAX_WARNING_HISTORY_ENTRIES);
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
  memoryGroupStates.set(groupJid, {
    ...current,
    warnings: nextWarnings,
    updatedAt: new Date().toISOString(),
  });

  const db = getAdminFirestore();
  if (!db) return nextWarnings;

  try {
    await db
      .collection('groupSharedConfigs')
      .doc(groupDocId(groupJid))
      .set(
        {
          groupJid,
          warnings: nextWarnings,
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
  } catch {
    // Non-fatal fallback retained in memory
  }
  return nextWarnings;
}

export async function appendSharedWarningHistory(
  groupJid: string,
  entry: WarningHistoryEntry
): Promise<WarningHistoryEntry[]> {
  const current = await getSharedGroupState(groupJid);
  const warningHistory = [entry, ...current.warningHistory].slice(0, MAX_WARNING_HISTORY_ENTRIES);
  memoryGroupStates.set(groupJid, {
    ...current,
    warningHistory,
    updatedAt: new Date().toISOString(),
  });

  const db = getAdminFirestore();
  if (!db) return warningHistory;

  try {
    await db
      .collection('groupSharedConfigs')
      .doc(groupDocId(groupJid))
      .set(
        {
          groupJid,
          warningHistory,
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
  } catch {
    // Non-fatal
  }
  return warningHistory;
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

  // Randomized jitter so multiple admins in the same group compete randomly
  const jitter = Math.floor(Math.random() * Math.max(0, maxJitterMs));
  if (jitter > 0) {
    await new Promise((resolve) => setTimeout(resolve, jitter));
  }

  const nowMs = Date.now();
  const id = claimDocId(groupJid, kind, eventKey);
  pruneMemoryClaims(nowMs);

  const memExisting = memoryEventClaims.get(id);
  if (memExisting && memExisting.expiresAtMs > nowMs) {
    return memExisting.ownerUid === ownerUid;
  }

  const db = getAdminFirestore();
  if (!db) {
    memoryEventClaims.set(id, { ownerUid, expiresAtMs: nowMs + ttlMs });
    return true;
  }

  const ref = db.collection('groupEventClaims').doc(id);
  try {
    const won = await db.runTransaction(async (tx) => {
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
    });
    if (won) {
      memoryEventClaims.set(id, { ownerUid, expiresAtMs: nowMs + ttlMs });
    } else {
      memoryEventClaims.set(id, { ownerUid: '__other__', expiresAtMs: nowMs + ttlMs });
    }
    return won;
  } catch {
    // If Firestore is temporarily unreachable, allow local memory claim to avoid dropping moderation
    memoryEventClaims.set(id, { ownerUid, expiresAtMs: nowMs + ttlMs });
    return true;
  }
}

export async function loadUserBotConfig(uid: string): Promise<PersistedUserBotConfig | null> {
  if (!uid) return null;
  const db = getAdminFirestore();
  if (!db) {
    const cached = memoryUserConfigs.get(uid);
    return cached ? structuredClone(cached) : null;
  }
  try {
    const snap = await db.collection('userBotConfigs').doc(uid).get();
    if (!snap.exists) return null;
    const data = snap.data() as Record<string, unknown>;
    const config: PersistedUserBotConfig = {
      ...(typeof data.antiDeleteDirectEnabled === 'boolean'
        ? { antiDeleteDirectEnabled: data.antiDeleteDirectEnabled }
        : {}),
      ...(typeof data.antiEditDirectEnabled === 'boolean'
        ? { antiEditDirectEnabled: data.antiEditDirectEnabled }
        : {}),
      ...(Array.isArray(data.autoReactEmojis)
        ? {
            autoReactEmojis: data.autoReactEmojis.filter(
              (v): v is string => typeof v === 'string'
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
    };
    memoryUserConfigs.set(uid, structuredClone(config));
    return config;
  } catch {
    const cached = memoryUserConfigs.get(uid);
    return cached ? structuredClone(cached) : null;
  }
}

export async function saveUserBotConfigPatch(
  uid: string,
  patch: Partial<PersistedUserBotConfig>
): Promise<void> {
  if (!uid) return;
  const prev = memoryUserConfigs.get(uid) ?? {};
  memoryUserConfigs.set(uid, { ...prev, ...patch, updatedAt: new Date().toISOString() });

  const db = getAdminFirestore();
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
  } catch {
    // Non-fatal: local disk copy remains intact
  }
}
