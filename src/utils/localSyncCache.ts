/**
 * Persistent browser-local cache helper for "cache forever + real-time sync".
 * Reads/writes safely with JSON serialization and never throws if storage is
 * unavailable or full (e.g., private browsing or quota limits).
 */
export interface VersionedLocalEntry<T> {
  data: T;
  version: number;
  secondaryVersion?: number;
  cachedAt: string;
}

export function readLocalCache<T>(key: string): T | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export function writeLocalCache<T>(key: string, value: T): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

export function clearLocalCache(key: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Ignore
  }
}
