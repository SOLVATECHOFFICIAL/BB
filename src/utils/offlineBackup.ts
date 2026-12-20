export const BACKUP_WINDOW_SECONDS = 24 * 60 * 60;
export const BACKUP_WINDOW_MS = BACKUP_WINDOW_SECONDS * 1000;

export interface OfflineBackupSummary {
  enabled: boolean;
  windowHours: number;
  lastCatchUpAt: string | null;
  lastOfflineAt: string | null;
  recoveredDeletes: number;
  recoveredEdits: number;
  recoveredViewOnce: number;
  replayedCommands: number;
  missedGreetings: number;
  totalRecovered: number;
  inProgress: boolean;
  lastSummary: string | null;
}

export interface OfflineBackupConfig {
  enabled: boolean;
  windowHours: number;
  lastOfflineAt: string | null;
  lastCatchUpAt: string | null;
  lastSummary: string | null;
  /** Persistent IDs already delivered during live or catch-up runs (pruned to 24h+). */
  deliveredViewOnceIds: Array<{ id: string; ts: number }>;
  replayedCommandIds: Array<{ id: string; ts: number }>;
  stats: {
    recoveredDeletes: number;
    recoveredEdits: number;
    recoveredViewOnce: number;
    replayedCommands: number;
    missedGreetings: number;
  };
}

export const DEFAULT_OFFLINE_BACKUP_CONFIG: OfflineBackupConfig = {
  enabled: true,
  windowHours: 24,
  lastOfflineAt: null,
  lastCatchUpAt: null,
  lastSummary: null,
  deliveredViewOnceIds: [],
  replayedCommandIds: [],
  stats: {
    recoveredDeletes: 0,
    recoveredEdits: 0,
    recoveredViewOnce: 0,
    replayedCommands: 0,
    missedGreetings: 0,
  },
};

export function createDefaultOfflineBackupSummary(): OfflineBackupSummary {
  return {
    enabled: true,
    windowHours: 24,
    lastCatchUpAt: null,
    lastOfflineAt: null,
    recoveredDeletes: 0,
    recoveredEdits: 0,
    recoveredViewOnce: 0,
    replayedCommands: 0,
    missedGreetings: 0,
    totalRecovered: 0,
    inProgress: false,
    lastSummary: null,
  };
}

export function sanitizeOfflineBackupConfig(
  raw: Partial<OfflineBackupConfig> | null | undefined
): OfflineBackupConfig {
  const cleanIdList = (arr: unknown): Array<{ id: string; ts: number }> => {
    if (!Array.isArray(arr)) return [];
    const out: Array<{ id: string; ts: number }> = [];
    for (const item of arr) {
      if (item && typeof item === 'object') {
        const entry = item as { id?: unknown; ts?: unknown };
        if (typeof entry.id === 'string' && entry.id.trim() && Number.isFinite(Number(entry.ts))) {
          out.push({ id: entry.id.trim(), ts: Number(entry.ts) });
        }
      }
    }
    return out;
  };
  const s = raw?.stats;
  const num = (v: unknown) => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Math.floor(Number(v)) : 0);

  return {
    enabled: typeof raw?.enabled === 'boolean' ? raw.enabled : true,
    windowHours: 24,
    lastOfflineAt: typeof raw?.lastOfflineAt === 'string' ? raw.lastOfflineAt : null,
    lastCatchUpAt: typeof raw?.lastCatchUpAt === 'string' ? raw.lastCatchUpAt : null,
    lastSummary: typeof raw?.lastSummary === 'string' ? raw.lastSummary : null,
    deliveredViewOnceIds: cleanIdList(raw?.deliveredViewOnceIds),
    replayedCommandIds: cleanIdList(raw?.replayedCommandIds),
    stats: {
      recoveredDeletes: num(s?.recoveredDeletes),
      recoveredEdits: num(s?.recoveredEdits),
      recoveredViewOnce: num(s?.recoveredViewOnce),
      replayedCommands: num(s?.replayedCommands),
      missedGreetings: num(s?.missedGreetings),
    },
  };
}

export function isWithinBackupWindowSeconds(
  messageTimestampSeconds: number,
  nowSeconds: number = Math.floor(Date.now() / 1000),
  windowSeconds: number = BACKUP_WINDOW_SECONDS
): boolean {
  if (!Number.isFinite(messageTimestampSeconds) || messageTimestampSeconds <= 0) {
    return false;
  }
  const age = nowSeconds - messageTimestampSeconds;
  // Allow slight future clock skew (up to 5 minutes)
  return age >= -300 && age <= windowSeconds;
}

export function isWithinBackupWindowMs(
  timestampMs: number,
  nowMs: number = Date.now(),
  windowMs: number = BACKUP_WINDOW_MS
): boolean {
  if (!Number.isFinite(timestampMs) || timestampMs <= 0) {
    return false;
  }
  const age = nowMs - timestampMs;
  return age >= -5 * 60 * 1000 && age <= windowMs;
}

export function pruneTimestampedIds(
  entries: Array<{ id: string; ts: number }>,
  nowMs: number = Date.now(),
  maxAgeMs: number = BACKUP_WINDOW_MS * 2
): Array<{ id: string; ts: number }> {
  const cutoff = nowMs - maxAgeMs;
  const seen = new Set<string>();
  const kept: Array<{ id: string; ts: number }> = [];
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i];
    if (!entry || entry.ts < cutoff || seen.has(entry.id)) continue;
    seen.add(entry.id);
    kept.push(entry);
    if (kept.length >= 2500) break;
  }
  return kept.reverse();
}

export function hasTimestampedId(
  entries: Array<{ id: string; ts: number }>,
  id: string
): boolean {
  return entries.some((entry) => entry.id === id);
}

export function buildBackupSummaryText(stats: OfflineBackupConfig['stats']): string {
  const parts: string[] = [];
  if (stats.recoveredDeletes > 0) parts.push(`${stats.recoveredDeletes} deleted`);
  if (stats.recoveredEdits > 0) parts.push(`${stats.recoveredEdits} edited`);
  if (stats.recoveredViewOnce > 0) parts.push(`${stats.recoveredViewOnce} view-once`);
  if (stats.replayedCommands > 0) parts.push(`${stats.replayedCommands} command${stats.replayedCommands === 1 ? '' : 's'}`);
  if (stats.missedGreetings > 0) parts.push(`${stats.missedGreetings} greeting${stats.missedGreetings === 1 ? '' : 's'}`);
  return parts.length > 0 ? `24h catch-up: ${parts.join(' · ')}` : '24h backup ready · nothing missed';
}

export function toOfflineBackupSummary(
  config: OfflineBackupConfig,
  inProgress: boolean
): OfflineBackupSummary {
  const totalRecovered =
    config.stats.recoveredDeletes +
    config.stats.recoveredEdits +
    config.stats.recoveredViewOnce +
    config.stats.replayedCommands +
    config.stats.missedGreetings;
  return {
    enabled: config.enabled,
    windowHours: config.windowHours,
    lastCatchUpAt: config.lastCatchUpAt,
    lastOfflineAt: config.lastOfflineAt,
    recoveredDeletes: config.stats.recoveredDeletes,
    recoveredEdits: config.stats.recoveredEdits,
    recoveredViewOnce: config.stats.recoveredViewOnce,
    replayedCommands: config.stats.replayedCommands,
    missedGreetings: config.stats.missedGreetings,
    totalRecovered,
    inProgress,
    lastSummary: config.lastSummary,
  };
}
