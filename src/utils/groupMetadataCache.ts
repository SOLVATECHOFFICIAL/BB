export interface GroupMetadataCacheEntry<T> {
  data: T;
  fetchedAtMs: number;
}

/**
 * Lightweight per-worker TTL cache with in-flight promise deduplication for
 * WhatsApp group metadata lookups so commands (.tagall, moderation, admin
 * checks, .groupinfo, .link, .admins) respond immediately instead of repeating
 * slow network round-trips.
 */
export class GroupMetadataCache<T> {
  private readonly entries = new Map<string, GroupMetadataCacheEntry<T>>();
  private readonly inFlight = new Map<string, Promise<T>>();
  private readonly maxEntries: number;
  private readonly defaultTtlMs: number;

  constructor(options: { defaultTtlMs?: number; maxEntries?: number } = {}) {
    this.defaultTtlMs = Math.max(1000, options.defaultTtlMs ?? 60_000);
    this.maxEntries = Math.max(10, options.maxEntries ?? 300);
  }

  public get(groupJid: string, ttlMs = this.defaultTtlMs, nowMs = Date.now()): T | null {
    const entry = this.entries.get(groupJid);
    if (!entry) return null;
    if (nowMs - entry.fetchedAtMs > ttlMs) {
      this.entries.delete(groupJid);
      return null;
    }
    return entry.data;
  }

  public getStale(groupJid: string): T | null {
    return this.entries.get(groupJid)?.data ?? null;
  }

  public set(groupJid: string, data: T, nowMs = Date.now()): void {
    if (this.entries.has(groupJid)) {
      this.entries.delete(groupJid);
    }
    this.entries.set(groupJid, { data, fetchedAtMs: nowMs });
    if (this.entries.size > this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey !== undefined) {
        this.entries.delete(oldestKey);
      }
    }
  }

  public invalidate(groupJid: string): void {
    this.entries.delete(groupJid);
  }

  public clear(): void {
    this.entries.clear();
    this.inFlight.clear();
  }

  public values(): T[] {
    return Array.from(this.entries.values(), (entry) => entry.data);
  }

  public async getOrFetch(
    groupJid: string,
    fetcher: () => Promise<T>,
    options?: { ttlMs?: number; forceRefresh?: boolean; nowMs?: number }
  ): Promise<T> {
    const ttlMs = options?.ttlMs ?? this.defaultTtlMs;
    const nowMs = options?.nowMs ?? Date.now();
    if (!options?.forceRefresh) {
      const cached = this.get(groupJid, ttlMs, nowMs);
      if (cached !== null) return cached;
    }
    const existing = this.inFlight.get(groupJid);
    if (existing) return existing;

    const promise = fetcher()
      .then((data) => {
        this.set(groupJid, data, Date.now());
        return data;
      })
      .finally(() => {
        if (this.inFlight.get(groupJid) === promise) {
          this.inFlight.delete(groupJid);
        }
      });

    this.inFlight.set(groupJid, promise);
    return promise;
  }
}
