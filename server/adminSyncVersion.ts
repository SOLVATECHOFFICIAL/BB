/**
 * Zero-Firestore-read in-memory version counter for Admin & website caches.
 * Incremented immediately whenever any user registers, order/payment changes,
 * license is created/revoked, plan/bank details change, or broadcast is posted.
 */
let adminSyncVersion = 1;
let lastAdminSyncAtMs = Date.now();
const listeners = new Set<(version: number, updatedAt: string) => void>();

export function getAdminSyncVersion(): { version: number; updatedAt: string } {
  return {
    version: adminSyncVersion,
    updatedAt: new Date(lastAdminSyncAtMs).toISOString(),
  };
}

export function bumpAdminSyncVersion(): number {
  adminSyncVersion += 1;
  lastAdminSyncAtMs = Date.now();
  const updatedAt = new Date(lastAdminSyncAtMs).toISOString();
  for (const listener of listeners) {
    try {
      listener(adminSyncVersion, updatedAt);
    } catch {
      // Non-fatal listener error
    }
  }
  return adminSyncVersion;
}

export function subscribeAdminSyncVersion(
  listener: (version: number, updatedAt: string) => void
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
