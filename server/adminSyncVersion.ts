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
let affiliateSyncVersion = 1;
let lastSyncAtMs = Date.now();
const userSyncVersions = new Map<string, number>();

const adminListeners = new Set<(version: number, updatedAt: string) => void>();
const configListeners = new Set<(version: number, updatedAt: string) => void>();
const userListeners = new Set<(uid: string, version: number, updatedAt: string) => void>();
const affiliateListeners = new Set<(uid: string | undefined, version: number, updatedAt: string) => void>();

function safeEmit(fn: () => void): void {
  try {
    fn();
  } catch {
    // Non-fatal listener error
  }
}

function notifyAdminListeners(): void {
  lastSyncAtMs = Date.now();
  const updatedAt = new Date(lastSyncAtMs).toISOString();
  for (const listener of adminListeners) {
    safeEmit(() => listener(adminSyncVersion, updatedAt));
  }
}

function notifyConfigListeners(): void {
  lastSyncAtMs = Date.now();
  const updatedAt = new Date(lastSyncAtMs).toISOString();
  for (const listener of configListeners) {
    safeEmit(() => listener(configSyncVersion, updatedAt));
  }
  for (const listener of adminListeners) {
    safeEmit(() => listener(adminSyncVersion, updatedAt));
  }
}

function notifyUserListeners(uid: string, version: number): void {
  lastSyncAtMs = Date.now();
  const updatedAt = new Date(lastSyncAtMs).toISOString();
  for (const listener of userListeners) {
    safeEmit(() => listener(uid, version, updatedAt));
  }
}

function notifyAffiliateListeners(uid?: string): void {
  lastSyncAtMs = Date.now();
  const updatedAt = new Date(lastSyncAtMs).toISOString();
  for (const listener of affiliateListeners) {
    safeEmit(() => listener(uid, affiliateSyncVersion, updatedAt));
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
  affiliateVersion: number;
  updatedAt: string;
} {
  return {
    configVersion: configSyncVersion,
    userVersion: getUserSyncVersion(uid),
    adminVersion: adminSyncVersion,
    affiliateVersion: affiliateSyncVersion,
    updatedAt: new Date(lastSyncAtMs).toISOString(),
  };
}

export function bumpAdminSyncVersion(): number {
  adminSyncVersion += 1;
  notifyAdminListeners();
  return adminSyncVersion;
}

export function bumpConfigSyncVersion(): number {
  configSyncVersion += 1;
  adminSyncVersion += 1;
  notifyConfigListeners();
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
  notifyUserListeners(cleanUid, next);
  return next;
}

export function bumpAffiliateSync(uid?: string): number {
  affiliateSyncVersion += 1;
  const cleanUid = uid ? uid.split(':')[0] || uid : undefined;
  notifyAffiliateListeners(cleanUid);
  return affiliateSyncVersion;
}

export function subscribeAdminSyncVersion(
  listener: (version: number, updatedAt: string) => void
): () => void {
  adminListeners.add(listener);
  return () => {
    adminListeners.delete(listener);
  };
}

export function subscribeConfigSyncVersion(
  listener: (version: number, updatedAt: string) => void
): () => void {
  configListeners.add(listener);
  return () => {
    configListeners.delete(listener);
  };
}

export function subscribeUserSyncVersion(
  listener: (uid: string, version: number, updatedAt: string) => void
): () => void {
  userListeners.add(listener);
  return () => {
    userListeners.delete(listener);
  };
}

export function subscribeAffiliateSync(
  listener: (uid: string | undefined, version: number, updatedAt: string) => void
): () => void {
  affiliateListeners.add(listener);
  return () => {
    affiliateListeners.delete(listener);
  };
}
