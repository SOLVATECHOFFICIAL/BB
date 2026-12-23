/**
 * Zero-Firestore-read / zero-MongoDB-read in-memory version counters for Admin
 * and site-wide caches. Every cache stays warm indefinitely until an actual
 * change bumps the matching counter:
 * - adminVersion: any user registration, order/payment, license, plan/bank,
 *   broadcast, or season update change.
 * - configVersion: plans, pricing ruler, bank details, global broadcasts, or
 *   season theme changes (shared across all users).
 * - userVersions: per-UID subscription, order, suspension, license, or
 *   personal notification changes (bounded LRU-style map).
 */
const MAX_USER_VERSION_ENTRIES = 5000;

let adminSyncVersion = 1;
let configSyncVersion = 1;
let lastSyncAtMs = Date.now();
const userSyncVersions = new Map<string, number>();
const listeners = new Set<(version: number, updatedAt: string) => void>();

function notifyListeners(): void {
  lastSyncAtMs = Date.now();
  const updatedAt = new Date(lastSyncAtMs).toISOString();
  for (const listener of listeners) {
    try {
      listener(adminSyncVersion, updatedAt);
    } catch {
      // Non-fatal listener error
    }
  }
}

export function getAdminSyncVersion(): { version: number; updatedAt: string } {
  return {
    version: adminSyncVersion,
    updatedAt: new Date(lastSyncAtMs).toISOString(),
  };
}

export function getPublicConfigVersion(): { configVersion: number; updatedAt: string } {
  return {
    configVersion: configSyncVersion,
    updatedAt: new Date(lastSyncAtMs).toISOString(),
  };
}

export function getUserSyncVersion(uid: string): number {
  if (!uid) return 1;
  return userSyncVersions.get(uid) ?? 1;
}

export function getSyncVersionsForUser(uid: string): {
  configVersion: number;
  userVersion: number;
  adminVersion: number;
  updatedAt: string;
} {
  return {
    configVersion: configSyncVersion,
    userVersion: getUserSyncVersion(uid),
    adminVersion: adminSyncVersion,
    updatedAt: new Date(lastSyncAtMs).toISOString(),
  };
}

export function bumpAdminSyncVersion(): number {
  adminSyncVersion += 1;
  notifyListeners();
  return adminSyncVersion;
}

export function bumpConfigSyncVersion(): number {
  configSyncVersion += 1;
  adminSyncVersion += 1;
  notifyListeners();
  return configSyncVersion;
}

export function bumpUserSyncVersion(uid?: string): number {
  if (!uid) {
    // Global invalidation: bump configVersion so all connected clients re-sync once.
    return bumpConfigSyncVersion();
  }
  const cleanUid = uid.split(':')[0] || uid;
  const next = (userSyncVersions.get(cleanUid) ?? 1) + 1;
  if (userSyncVersions.has(cleanUid)) {
    userSyncVersions.delete(cleanUid);
  } else if (userSyncVersions.size >= MAX_USER_VERSION_ENTRIES) {
    const oldest = userSyncVersions.keys().next().value;
    if (oldest) userSyncVersions.delete(oldest);
  }
  userSyncVersions.set(cleanUid, next);
  lastSyncAtMs = Date.now();
  return next;
}

export function subscribeAdminSyncVersion(
  listener: (version: number, updatedAt: string) => void
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
