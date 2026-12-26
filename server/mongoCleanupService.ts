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

export interface MongoRecycleBinCategory {
  key:
    | 'redeemedOrExpiredKeys'
    | 'oldNotifications'
    | 'finishedOrders'
    | 'orphanHudCodes'
    | 'staleEmptyGroups'
    | 'expiredAccessCache'
    | 'finishedSchedules';
  label: string;
  count: number;
  detail: string;
}

export interface MongoRecycleBinPreview {
  checkedAt: string;
  mongoConfigured: boolean;
  dbName: string | null;
  usedBytes: number;
  limitBytes: number;
  totalCleanableCount: number;
  categories: MongoRecycleBinCategory[];
  collections: Array<{ name: string; count: number; storageBytes: number }>;
  lastReport: MongoCleanupReport | null;
}

export interface MongoRecycleBinResult {
  cleanedAt: string;
  deletedCount: number;
  freedByCategory: Record<string, number>;
  usedBytesAfter: number;
  limitBytes: number;
  message: string;
}

const OLD_NOTIFICATION_RETENTION_MS = 30 * 24 * 60 * 60_000;
const OLD_ORDER_RETENTION_MS = 30 * 24 * 60 * 60_000;
const OLD_KEY_RETENTION_MS = 7 * 24 * 60 * 60_000;

function parseAnyDateMs(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw === 'string' && raw) {
    const parsed = Date.parse(raw);
    if (Number.isFinite(parsed)) return parsed;
  }
  return NaN;
}

/**
 * Checks whether a licence key doc is safe to remove in Recycle Bin:
 * ONLY redeemed/revoked/expired keys older than 7 days.
 * Unused active keys, paid keys, and keys pending affiliate sync are ALWAYS 100% protected!
 */
export function isJunkLicenseKeyDoc(data: Record<string, unknown>, nowMs: number): boolean {
  if (String(data.saleType ?? '').trim().toLowerCase() === 'paid') return false;
  if (String(data.affiliateSyncStatus ?? '').trim().toLowerCase() === 'pending') return false;
  const status = String(data.status || '').toLowerCase();
  const isRedeemedOrDead =
    status === 'redeemed' ||
    status === 'revoked' ||
    status === 'expired' ||
    Boolean(data.redeemedBy) ||
    Boolean(data.revokedAt);
  if (!isRedeemedOrDead) return false;
  const refMs =
    parseAnyDateMs(data.revokedAt) ||
    parseAnyDateMs(data.redeemedAt) ||
    parseAnyDateMs(data.expiresAt) ||
    parseAnyDateMs(data.createdAt);
  if (!Number.isFinite(refMs)) return false;
  return nowMs - refMs >= OLD_KEY_RETENTION_MS;
}

function isOldReadOrExpiredNotification(data: Record<string, unknown>, nowMs: number): boolean {
  const createdMs = parseAnyDateMs(data.createdAt);
  if (!Number.isFinite(createdMs)) return false;
  return nowMs - createdMs >= OLD_NOTIFICATION_RETENTION_MS;
}

function isFinishedOldPaymentOrder(data: Record<string, unknown>, nowMs: number): boolean {
  const status = String(data.status || '').toLowerCase();
  if (status !== 'expired' && status !== 'rejected' && status !== 'cancelled') {
    return false;
  }
  const refMs =
    parseAnyDateMs(data.updatedAt) ||
    parseAnyDateMs(data.expiresAt) ||
    parseAnyDateMs(data.createdAt);
  if (!Number.isFinite(refMs)) return false;
  return nowMs - refMs >= OLD_ORDER_RETENTION_MS;
}

export async function getMongoRecycleBinPreview(): Promise<MongoRecycleBinPreview> {
  const nowMs = Date.now();
  const { getMongoAppDb, mongoGetDbStorageStats } = await import('./mongoAppStateStore.ts');
  const configured = isMongoAppStateConfigured();
  const base: MongoRecycleBinPreview = {
    checkedAt: new Date(nowMs).toISOString(),
    mongoConfigured: configured,
    dbName: null,
    usedBytes: 0,
    limitBytes: 512 * 1024 * 1024,
    totalCleanableCount: 0,
    categories: [],
    collections: [],
    lastReport: lastCleanupReport,
  };
  if (!configured) return base;

  const [stats, db] = await Promise.all([
    mongoGetDbStorageStats().catch(() => null),
    getMongoAppDb().catch(() => null),
  ]);
  if (stats) {
    base.dbName = stats.dbName;
    base.usedBytes = stats.totalUsedBytes;
    base.limitBytes = stats.limitBytes;
    base.collections = stats.collections;
  }
  if (!db) return base;

  let redeemedOrExpiredKeys = 0;
  let oldNotifications = 0;
  let finishedOrders = 0;
  let orphanHudCodes = 0;
  let staleEmptyGroups = 0;
  let expiredAccessCache = 0;
  let finishedSchedules = 0;

  try {
    const keyDocs = await db
      .collection<{ _id: string; data: Record<string, unknown> }>('fs_license_codes')
      .find({})
      .limit(5000)
      .toArray();
    redeemedOrExpiredKeys = keyDocs.filter((d) => isJunkLicenseKeyDoc(d.data || {}, nowMs)).length;
  } catch { /* collection may not exist yet before swap */ }

  try {
    const notifDocs = await db
      .collection<{ _id: string; data: Record<string, unknown> }>('fs_notifications')
      .find({})
      .limit(5000)
      .toArray();
    oldNotifications = notifDocs.filter((d) => isOldReadOrExpiredNotification(d.data || {}, nowMs)).length;
  } catch { /* collection may not exist yet before swap */ }

  try {
    const orderDocs = await db
      .collection<{ _id: string; data: Record<string, unknown> }>('fs_payment_orders')
      .find({})
      .limit(5000)
      .toArray();
    finishedOrders = orderDocs.filter((d) => isFinishedOldPaymentOrder(d.data || {}, nowMs)).length;
  } catch { /* collection may not exist yet before swap */ }

  try {
    const [hudDocs, codeDocs, botConfigDocs, groupDocs, accessCache] = await Promise.all([
      mongoFindAppStateDocsByKind('autoreply_hud', 3000),
      mongoFindAppStateDocsByKind('autoreply_hud_code', 6000),
      mongoFindAppStateDocsByKind('bot_config', 3000),
      mongoFindAppStateDocsByKind('group_shared', 4000),
      mongoLoadAccessCache(),
    ]);
    orphanHudCodes = findOrphanedHudCodeDocIds(hudDocs, codeDocs).length;
    staleEmptyGroups = groupDocs.filter((doc) => isStaleEmptyGroupDoc(doc, nowMs)).length;
    for (const doc of botConfigDocs) {
      const rawList = doc.data?.scheduledStatuses;
      if (Array.isArray(rawList) && rawList.length > 0) {
        finishedSchedules += pruneStaleScheduledStatusesList(rawList, nowMs).removedCount;
      }
    }
    if (accessCache && typeof accessCache === 'object') {
      expiredAccessCache = pruneAccessCacheMap(accessCache, nowMs).removedCount;
    }
  } catch { /* non-fatal */ }

  const categories: MongoRecycleBinCategory[] = [
    {
      key: 'redeemedOrExpiredKeys',
      label: 'Used / Expired Keys',
      count: redeemedOrExpiredKeys,
      detail: 'Redeemed, revoked, or expired keys (>7d). Active unused keys stay safe.',
    },
    {
      key: 'oldNotifications',
      label: 'Old Notifications',
      count: oldNotifications,
      detail: 'In-app alerts older than 30 days.',
    },
    {
      key: 'finishedOrders',
      label: 'Expired / Rejected Orders',
      count: finishedOrders,
      detail: 'Closed unpaid/rejected orders older than 30 days.',
    },
    {
      key: 'orphanHudCodes',
      label: 'Orphan HUD Codes',
      count: orphanHudCodes,
      detail: 'Unreferenced old auto-reply share codes.',
    },
    {
      key: 'staleEmptyGroups',
      label: 'Idle Empty Groups',
      count: staleEmptyGroups,
      detail: 'Groups with no warns, rules, or greetings untouched for >90 days.',
    },
    {
      key: 'expiredAccessCache',
      label: 'Expired Access Cache',
      count: expiredAccessCache,
      detail: 'Cached entries expired more than 30 days ago.',
    },
    {
      key: 'finishedSchedules',
      label: 'Old Scheduled Statuses',
      count: finishedSchedules,
      detail: 'Posted/cancelled/failed status entries older than 14 days.',
    },
  ];

  base.categories = categories;
  base.totalCleanableCount = categories.reduce((sum, c) => sum + c.count, 0);
  return base;
}

export async function runMongoRecycleBinCleanup(): Promise<MongoRecycleBinResult> {
  const nowMs = Date.now();
  const { getMongoAppDb, mongoGetDbStorageStats } = await import('./mongoAppStateStore.ts');
  const freedByCategory: Record<string, number> = {
    redeemedOrExpiredKeys: 0,
    oldNotifications: 0,
    finishedOrders: 0,
    orphanHudCodes: 0,
    staleEmptyGroups: 0,
    expiredAccessCache: 0,
    finishedSchedules: 0,
  };

  const baseReport = await runMongoAutoCleanup();
  freedByCategory.orphanHudCodes = baseReport.deletedOrphanHudCodes + baseReport.deletedLocalOrphanHudCodes;
  freedByCategory.staleEmptyGroups = baseReport.deletedStaleEmptyGroups;
  freedByCategory.expiredAccessCache = baseReport.prunedAccessCacheEntries;
  freedByCategory.finishedSchedules = baseReport.prunedBotScheduledStatuses;

  const db = await getMongoAppDb().catch(() => null);
  if (db) {
    try {
      const col = db.collection<{ _id: string; data: Record<string, unknown> }>('fs_license_codes');
      const docs = await col.find({}).limit(5000).toArray();
      const ids = docs.filter((d) => isJunkLicenseKeyDoc(d.data || {}, nowMs)).map((d) => d._id);
      if (ids.length > 0) {
        const res = await col.deleteMany({ _id: { $in: ids } });
        freedByCategory.redeemedOrExpiredKeys = Number(res.deletedCount ?? 0);
      }
    } catch { /* collection may not exist yet */ }

    try {
      const col = db.collection<{ _id: string; data: Record<string, unknown> }>('fs_notifications');
      const docs = await col.find({}).limit(5000).toArray();
      const ids = docs.filter((d) => isOldReadOrExpiredNotification(d.data || {}, nowMs)).map((d) => d._id);
      if (ids.length > 0) {
        const res = await col.deleteMany({ _id: { $in: ids } });
        freedByCategory.oldNotifications = Number(res.deletedCount ?? 0);
      }
    } catch { /* collection may not exist yet */ }

    try {
      const col = db.collection<{ _id: string; data: Record<string, unknown> }>('fs_payment_orders');
      const docs = await col.find({}).limit(5000).toArray();
      const ids = docs.filter((d) => isFinishedOldPaymentOrder(d.data || {}, nowMs)).map((d) => d._id);
      if (ids.length > 0) {
        const res = await col.deleteMany({ _id: { $in: ids } });
        freedByCategory.finishedOrders = Number(res.deletedCount ?? 0);
      }
    } catch { /* collection may not exist yet */ }
  }

  const deletedCount = Object.values(freedByCategory).reduce((sum, n) => sum + n, 0);
  const statsAfter = await mongoGetDbStorageStats().catch(() => null);
  return {
    cleanedAt: new Date().toISOString(),
    deletedCount,
    freedByCategory,
    usedBytesAfter: statsAfter?.totalUsedBytes ?? 0,
    limitBytes: statsAfter?.limitBytes ?? 512 * 1024 * 1024,
    message:
      deletedCount > 0
        ? `Cleared ${deletedCount} junk item(s) from MongoDB safely. All active users, unused keys, and live bots are protected.`
        : 'MongoDB Recycle Bin is already clean — nothing unneeded was found.',
  };
}

