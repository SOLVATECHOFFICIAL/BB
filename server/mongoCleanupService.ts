import {
  isMongoAppStateConfigured,
  mongoDeleteAppStateDocsByIds,
  mongoEnsureAppStateIndexes,
  mongoFindAppStateDocsByKind,
  mongoLoadAccessCache,
  mongoSaveAccessCache,
  mongoUpsertBotConfigDoc,
  type MongoAppStateDoc,
} from './mongoAppStateStore.ts';
import { pruneLocalOrphanedHudCodes } from './autoReplyHudService.ts';
import { pruneCompanyHubMongoState } from './companyRecoveryService.ts';
import { normalizeHudCode } from '../src/utils/autoReplyHud.ts';

export interface MongoCleanupReport {
  ranAt: string;
  mongoConfigured: boolean;
  deletedOrphanHudCodes: number;
  deletedLocalOrphanHudCodes: number;
  prunedBotScheduledStatuses: number;
  deletedStaleEmptyGroups: number;
  prunedAccessCacheEntries: number;
  prunedCompanyHub: boolean;
}

const FINISHED_SCHEDULED_RETENTION_MS = 14 * 24 * 60 * 60_000;
const STALE_EMPTY_GROUP_RETENTION_MS = 90 * 24 * 60 * 60_000;
const ACCESS_CACHE_EXPIRED_RETENTION_MS = 30 * 24 * 60 * 60_000;
const MAX_ACCESS_CACHE_ENTRIES = 1500;
const CLEANUP_INTERVAL_MS = 6 * 60 * 60_000; // every 6 hours

let lastCleanupReport: MongoCleanupReport | null = null;
let cleanupInFlight = false;
let indexesEnsured = false;

export function getLastMongoCleanupReport(): MongoCleanupReport | null {
  return lastCleanupReport;
}

export function findOrphanedHudCodeDocIds(
  hudDocs: MongoAppStateDoc[],
  codeDocs: MongoAppStateDoc[]
): string[] {
  const activeCodes = new Set<string>();
  for (const doc of hudDocs) {
    const data = doc.data as {
      current?: { code?: unknown } | null;
      previous?: { code?: unknown } | null;
    };
    if (typeof data?.current?.code === 'string') {
      activeCodes.add(normalizeHudCode(data.current.code));
    }
    if (typeof data?.previous?.code === 'string') {
      activeCodes.add(normalizeHudCode(data.previous.code));
    }
  }

  const prefix = 'autoreply_hud_code:';
  const orphanedIds: string[] = [];
  for (const doc of codeDocs) {
    if (!doc._id.startsWith(prefix)) continue;
    const code = normalizeHudCode(doc._id.slice(prefix.length));
    if (!code || !activeCodes.has(code)) {
      orphanedIds.push(doc._id);
    }
  }
  return orphanedIds;
}

export function pruneStaleScheduledStatusesList(
  raw: unknown,
  nowMs = Date.now()
): { items: unknown[]; removedCount: number } {
  if (!Array.isArray(raw)) return { items: [], removedCount: 0 };
  const cutoffMs = nowMs - FINISHED_SCHEDULED_RETENTION_MS;
  const kept: unknown[] = [];
  let removedCount = 0;
  for (const item of raw) {
    if (!item || typeof item !== 'object') {
      removedCount += 1;
      continue;
    }
    const entry = item as { status?: unknown; postedAt?: unknown; createdAt?: unknown };
    const status = String(entry.status || '');
    const isFinished = status === 'posted' || status === 'cancelled' || status === 'failed';
    if (isFinished) {
      const refIso = typeof entry.postedAt === 'string' && entry.postedAt
        ? entry.postedAt
        : typeof entry.createdAt === 'string'
          ? entry.createdAt
          : '';
      const ts = refIso ? Date.parse(refIso) : NaN;
      if (Number.isFinite(ts) && ts < cutoffMs) {
        removedCount += 1;
        continue;
      }
    }
    kept.push(item);
  }
  if (kept.length > 40) {
    removedCount += kept.length - 40;
    return { items: kept.slice(0, 40), removedCount };
  }
  return { items: kept, removedCount };
}

export function isStaleEmptyGroupDoc(doc: MongoAppStateDoc, nowMs = Date.now()): boolean {
  const updatedMs = Date.parse(doc.updatedAt || '');
  if (!Number.isFinite(updatedMs) || nowMs - updatedMs < STALE_EMPTY_GROUP_RETENTION_MS) {
    return false;
  }
  const d = (doc.data || {}) as Record<string, unknown>;
  const warnings = d.warnings && typeof d.warnings === 'object' ? Object.keys(d.warnings) : [];
  if (warnings.length > 0) return false;
  const history = Array.isArray(d.warningHistory) ? d.warningHistory : [];
  if (history.length > 0) return false;
  if (d.antiDeleteEnabled === true || d.antiEditEnabled === true) return false;

  const autoReact = d.autoReact as { enabled?: unknown } | undefined;
  if (autoReact?.enabled === true) return false;

  const greetings = d.greetings as { welcomeEnabled?: unknown; goodbyeEnabled?: unknown } | undefined;
  if (greetings?.welcomeEnabled === true || greetings?.goodbyeEnabled === true) return false;

  const security = d.security as Record<string, unknown> | undefined;
  if (security && typeof security === 'object') {
    const anyActiveRule = Object.entries(security).some(([key, val]) => {
      if (key === 'warnLimit' || key === 'action' || key === 'allowedLinks') return false;
      return val === true;
    });
    if (anyActiveRule) return false;
  }

  return true;
}

export function pruneAccessCacheMap(
  raw: Record<string, unknown>,
  nowMs = Date.now()
): { cleaned: Record<string, unknown>; removedCount: number } {
  const entries = Object.entries(raw || {});
  const cutoffMs = nowMs - ACCESS_CACHE_EXPIRED_RETENTION_MS;
  const kept: Array<[string, unknown, number]> = [];
  let removedCount = 0;

  for (const [uid, value] of entries) {
    if (!value || typeof value !== 'object') {
      removedCount += 1;
      continue;
    }
    const v = value as {
      plan?: unknown;
      expiresAtMs?: unknown;
      expiresAt?: unknown;
      checkedAtMs?: unknown;
      updatedAt?: unknown;
    };
    const isLifetime = String(v.plan || '').toLowerCase() === 'lifetime';
    const expMs =
      typeof v.expiresAtMs === 'number' && Number.isFinite(v.expiresAtMs)
        ? v.expiresAtMs
        : typeof v.expiresAt === 'string'
          ? Date.parse(v.expiresAt)
          : NaN;
    const touchedMs =
      typeof v.checkedAtMs === 'number' && Number.isFinite(v.checkedAtMs)
        ? v.checkedAtMs
        : typeof v.updatedAt === 'string'
          ? Date.parse(v.updatedAt)
          : nowMs;

    if (!isLifetime && Number.isFinite(expMs) && expMs > 0 && expMs < cutoffMs) {
      removedCount += 1;
      continue;
    }
    kept.push([uid, value, Number.isFinite(touchedMs) ? touchedMs : nowMs]);
  }

  // Cap total cached entries safely while keeping newest records
  if (kept.length > MAX_ACCESS_CACHE_ENTRIES) {
    kept.sort((a, b) => b[2] - a[2]);
    removedCount += kept.length - MAX_ACCESS_CACHE_ENTRIES;
    kept.length = MAX_ACCESS_CACHE_ENTRIES;
  }

  const cleaned: Record<string, unknown> = {};
  for (const [uid, value] of kept) {
    cleaned[uid] = value;
  }
  return { cleaned, removedCount };
}

/**
 * Automatic, zero-Firestore MongoDB & local-store cleaner to keep storage tiny
 * well under MongoDB Atlas M0 (512 MB) even with 200–1,000+ active users.
 * NEVER deletes active user Auto-Reply rules or active 2-key HUD history codes.
 */
export async function runMongoAutoCleanup(): Promise<MongoCleanupReport> {
  if (cleanupInFlight && lastCleanupReport) return lastCleanupReport;
  cleanupInFlight = true;
  const nowMs = Date.now();
  const report: MongoCleanupReport = {
    ranAt: new Date(nowMs).toISOString(),
    mongoConfigured: isMongoAppStateConfigured(),
    deletedOrphanHudCodes: 0,
    deletedLocalOrphanHudCodes: 0,
    prunedBotScheduledStatuses: 0,
    deletedStaleEmptyGroups: 0,
    prunedAccessCacheEntries: 0,
    prunedCompanyHub: false,
  };

  try {
    report.deletedLocalOrphanHudCodes = await pruneLocalOrphanedHudCodes().catch(() => 0);
    report.prunedCompanyHub = await pruneCompanyHubMongoState().catch(() => false);

    if (report.mongoConfigured) {
      if (!indexesEnsured) {
        indexesEnsured = true;
        await mongoEnsureAppStateIndexes().catch(() => undefined);
      }

      // 1) Delete orphaned autoreply_hud_code docs no longer referenced in any user's current/previous slot
      const [hudDocs, codeDocs] = await Promise.all([
        mongoFindAppStateDocsByKind('autoreply_hud', 3000),
        mongoFindAppStateDocsByKind('autoreply_hud_code', 6000),
      ]);
      const orphanCodeIds = findOrphanedHudCodeDocIds(hudDocs, codeDocs);
      if (orphanCodeIds.length > 0) {
        report.deletedOrphanHudCodes = await mongoDeleteAppStateDocsByIds(orphanCodeIds);
      }

      // 2) Trim finished (posted/cancelled/failed) scheduledStatuses older than 14 days
      const botConfigDocs = await mongoFindAppStateDocsByKind('bot_config', 3000);
      for (const doc of botConfigDocs) {
        if (!doc._id.startsWith('bot_config:')) continue;
        const uid = doc._id.slice('bot_config:'.length);
        const rawList = doc.data?.scheduledStatuses;
        if (!Array.isArray(rawList) || rawList.length === 0) continue;
        const { items, removedCount } = pruneStaleScheduledStatusesList(rawList, nowMs);
        if (removedCount > 0) {
          await mongoUpsertBotConfigDoc(uid, { ...doc.data, scheduledStatuses: items });
          report.prunedBotScheduledStatuses += removedCount;
        }
      }

      // 3) Remove stale empty group_shared docs untouched for > 90 days
      const groupDocs = await mongoFindAppStateDocsByKind('group_shared', 4000);
      const staleGroupIds = groupDocs
        .filter((doc) => isStaleEmptyGroupDoc(doc, nowMs))
        .map((doc) => doc._id);
      if (staleGroupIds.length > 0) {
        report.deletedStaleEmptyGroups = await mongoDeleteAppStateDocsByIds(staleGroupIds);
      }

      // 4) Prune access cache entries expired > 30 days ago (preserves lifetime & active users)
      const accessCache = await mongoLoadAccessCache();
      if (accessCache && typeof accessCache === 'object') {
        const { cleaned, removedCount } = pruneAccessCacheMap(accessCache, nowMs);
        if (removedCount > 0) {
          await mongoSaveAccessCache(cleaned);
          report.prunedAccessCacheEntries = removedCount;
        }
      }
    }

    lastCleanupReport = report;
    const totalCleaned =
      report.deletedOrphanHudCodes +
      report.deletedLocalOrphanHudCodes +
      report.prunedBotScheduledStatuses +
      report.deletedStaleEmptyGroups +
      report.prunedAccessCacheEntries;
    if (totalCleaned > 0) {
      console.log('[mongo-cleanup] cleaned stale records:', report);
    }
    return report;
  } catch (err) {
    console.warn('[mongo-cleanup] skipped due to transient error:', err instanceof Error ? err.message : String(err));
    lastCleanupReport = report;
    return report;
  } finally {
    cleanupInFlight = false;
  }
}

export function startMongoCleanupScheduler(): () => void {
  const startupTimer = setTimeout(() => {
    void runMongoAutoCleanup();
  }, 45_000);
  if (typeof startupTimer.unref === 'function') startupTimer.unref();

  const periodicTimer = setInterval(() => {
    void runMongoAutoCleanup();
  }, CLEANUP_INTERVAL_MS);
  if (typeof periodicTimer.unref === 'function') periodicTimer.unref();

  return () => {
    clearTimeout(startupTimer);
    clearInterval(periodicTimer);
  };
}
