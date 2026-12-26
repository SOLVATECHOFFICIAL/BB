import {
  extractDirectUserPhone,
  getDirectUserKey,
  mergePermanentDirectUser,
  normalizeBroadcastKey,
  resolveDirectUserDisplayName,
  type BroadcastAudienceDirect,
  type BroadcastDirectChatsPage,
  type StoredDirectUser,
} from '../src/utils/broadcast.ts';
import {
  getMongoAppDb,
  isMongoAppStateConfigured,
  mongoUpsertCollectionDoc,
  type MongoMirroredDoc,
} from './mongoAppStateStore.ts';

const USER_CONTACTS_COLLECTION = 'phantom_user_contacts';
const USERS_PER_CHUNK = 5_000;
const FLUSH_DEBOUNCE_MS = 8_000;

interface UserBucketState {
  hydrated: boolean;
  hydrating: Promise<boolean> | null;
  /** Permanent map of canonical key -> StoredDirectUser (NEVER deleted or evicted). */
  users: Map<string, StoredDirectUser>;
  /** Tracks which chunk index each key belongs to so updates stay in-place and never exceed 16 MB. */
  keyToChunk: Map<string, number>;
  /** Total chunks currently allocated for this owner. */
  chunkCount: number;
  dirtyChunks: Set<number>;
  /** Keys modified before hydration completed; merged and assigned real chunks after remote load. */
  dirtyBeforeHydrate: Set<string>;
  flushTimer: NodeJS.Timeout | null;
  flushing: boolean;
  flushAgain: boolean;
}

function chunkDocId(ownerUid: string, chunkIndex: number): string {
  return `${ownerUid}__c${chunkIndex}`;
}

function chunkIdPrefix(ownerUid: string): string {
  return `${ownerUid}__c`;
}

function parseChunkIndex(docId: string, prefix: string): number {
  const raw = docId.slice(prefix.length);
  const idx = Number.parseInt(raw, 10);
  return Number.isFinite(idx) && idx >= 0 ? idx : 0;
}

/**
 * Permanent, append/merge-only sharded MongoDB store for 1-on-1 WhatsApp chats.
 * - Never deletes or evicts any contact once recorded.
 * - Stores ONLY lightweight metadata ({ key, jid, name, username, phone, lastChatAt, firstSeenAt }).
 * - Automatically shards into chunk documents of 5,000 contacts (~600 KB/doc, safely under MongoDB's 16 MB limit).
 * - Always hydrates remote chunks before writing so a redeploy/restart can NEVER overwrite existing saved chats.
 */
class UserDirectoryStore {
  private buckets = new Map<string, UserBucketState>();

  private getOrCreateBucket(ownerUid: string): UserBucketState {
    let bucket = this.buckets.get(ownerUid);
    if (!bucket) {
      bucket = {
        hydrated: false,
        hydrating: null,
        users: new Map(),
        keyToChunk: new Map(),
        chunkCount: 0,
        dirtyChunks: new Set(),
        dirtyBeforeHydrate: new Set(),
        flushTimer: null,
        flushing: false,
        flushAgain: false,
      };
      this.buckets.set(ownerUid, bucket);
    }
    return bucket;
  }

  public async ensureHydrated(ownerUid: string): Promise<boolean> {
    if (!ownerUid) return false;
    const bucket = this.getOrCreateBucket(ownerUid);
    if (bucket.hydrated) return true;
    if (bucket.hydrating) return bucket.hydrating;

    const run = async (): Promise<boolean> => {
      if (!isMongoAppStateConfigured()) {
        return false;
      }
      try {
        const db = await getMongoAppDb();
        if (!db) {
          return false;
        }
        const prefix = chunkIdPrefix(ownerUid);
        const escaped = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const docs = await db
          .collection<MongoMirroredDoc>(USER_CONTACTS_COLLECTION)
          .find({ _id: { $regex: `^${escaped}` } })
          .limit(2000)
          .toArray();

        let maxChunk = -1;
        // Snapshot any contacts captured in memory before hydration finished so we merge, never lose them.
        const preHydrateUsers = new Map(bucket.users);
        const preHydrateDirty = new Set(bucket.dirtyBeforeHydrate);
        const remoteKeyToChunk = new Map<string, number>();

        for (const doc of docs) {
          const cIdx = parseChunkIndex(doc._id, prefix);
          if (cIdx > maxChunk) maxChunk = cIdx;
          const entries = Array.isArray(doc.data?.users)
            ? (doc.data.users as StoredDirectUser[])
            : [];
          for (const raw of entries) {
            if (!raw || typeof raw !== 'object' || typeof raw.jid !== 'string') continue;
            const normJid = normalizeBroadcastKey(raw.jid);
            if (!normJid) continue;
            const phone = raw.phone || extractDirectUserPhone(normJid);
            const key = raw.key || getDirectUserKey(normJid, phone);
            if (!key) continue;
            const existing = bucket.users.get(key);
            const merged = mergePermanentDirectUser(existing, {
              jid: normJid,
              name: raw.name,
              username: raw.username,
              phone,
              lastChatAt: raw.lastChatAt,
              seenAt: raw.firstSeenAt,
            });
            if (!merged) continue;
            bucket.users.set(merged.key, merged);
            if (!remoteKeyToChunk.has(merged.key)) {
              remoteKeyToChunk.set(merged.key, cIdx);
            }
          }
        }

        // Apply remote chunk mapping as the authoritative baseline
        bucket.keyToChunk.clear();
        for (const [k, cIdx] of remoteKeyToChunk.entries()) {
          bucket.keyToChunk.set(k, cIdx);
        }
        bucket.chunkCount = Math.max(maxChunk + 1, 0);
        bucket.dirtyChunks.clear();
        bucket.dirtyBeforeHydrate.clear();

        // Re-merge any pre-hydration contacts into real chunks and mark ONLY those chunks dirty
        for (const [key, localUser] of preHydrateUsers.entries()) {
          const remoteUser = bucket.users.get(key);
          const merged = mergePermanentDirectUser(remoteUser, {
            jid: localUser.jid,
            name: localUser.name,
            username: localUser.username,
            phone: localUser.phone,
            lastChatAt: localUser.lastChatAt,
            seenAt: localUser.firstSeenAt,
          });
          if (!merged) continue;
          const chunkIdx = this.assignChunkForKey(bucket, merged.key);
          if (preHydrateDirty.has(key) || !remoteUser || this.didUserChange(remoteUser, merged)) {
            bucket.users.set(merged.key, merged);
            bucket.dirtyChunks.add(chunkIdx);
          }
        }

        bucket.hydrated = true;
        return true;
      } catch {
        // Keep hydrated = false so we never overwrite remote chunks on transient failures.
        return false;
      } finally {
        bucket.hydrating = null;
      }
    };

    bucket.hydrating = run();
    return bucket.hydrating;
  }

  private assignChunkForKey(bucket: UserBucketState, key: string): number {
    const existingChunk = bucket.keyToChunk.get(key);
    if (existingChunk !== undefined) return existingChunk;

    if (bucket.chunkCount === 0) {
      bucket.chunkCount = 1;
      bucket.keyToChunk.set(key, 0);
      return 0;
    }

    // Count items in the latest chunk; allocate a new chunk once full (never evicts old ones)
    const lastIdx = bucket.chunkCount - 1;
    let lastChunkSize = 0;
    for (const cIdx of bucket.keyToChunk.values()) {
      if (cIdx === lastIdx) lastChunkSize += 1;
    }
    const targetIdx = lastChunkSize >= USERS_PER_CHUNK ? bucket.chunkCount : lastIdx;
    if (targetIdx === bucket.chunkCount) {
      bucket.chunkCount += 1;
    }
    bucket.keyToChunk.set(key, targetIdx);
    return targetIdx;
  }

  private didUserChange(prev: StoredDirectUser | undefined, next: StoredDirectUser): boolean {
    if (!prev) return true;
    return (
      prev.jid !== next.jid ||
      (prev.name || '') !== (next.name || '') ||
      (prev.username || '') !== (next.username || '') ||
      (prev.phone || '') !== (next.phone || '') ||
      prev.lastChatAt !== next.lastChatAt
    );
  }

  /**
   * Merges one or more 1-on-1 chats permanently into memory + schedules a batched MongoDB flush.
   * Never deletes any existing record or wipes an existing saved name with an empty string.
   */
  public upsertBatch(
    ownerUid: string,
    items: Array<{
      jid: string;
      name?: string | null;
      username?: string | null;
      phone?: string | null;
      lastChatAt?: number;
      seenAt?: number;
    }>,
    options?: { excludeKeys?: ReadonlySet<string>; flushSoon?: boolean }
  ): number {
    if (!ownerUid || items.length === 0) return 0;
    const bucket = this.getOrCreateBucket(ownerUid);
    let changed = 0;

    for (const incoming of items) {
      const normJid = normalizeBroadcastKey(incoming.jid);
      if (!normJid) continue;
      if (
        normJid.endsWith('@g.us') ||
        normJid.endsWith('@newsletter') ||
        normJid.endsWith('@broadcast') ||
        normJid === 'status@broadcast'
      ) {
        continue;
      }
      const phone = incoming.phone || extractDirectUserPhone(normJid);
      const key = getDirectUserKey(normJid, phone);
      if (!key) continue;
      if (options?.excludeKeys?.has(key) || options?.excludeKeys?.has(normJid)) continue;

      const prev = bucket.users.get(key);
      // If a duplicate existed under the @lid key before PN mapping was known, merge it cleanly
      const jidKey = normalizeBroadcastKey(normJid);
      const prevByJid = !prev && jidKey && jidKey !== key ? bucket.users.get(jidKey) : undefined;
      const base = prev ?? prevByJid;

      const merged = mergePermanentDirectUser(base, {
        jid: normJid,
        name: incoming.name,
        username: incoming.username,
        phone,
        lastChatAt: incoming.lastChatAt,
        seenAt: incoming.seenAt,
      });
      if (!merged) continue;

      if (!this.didUserChange(base, merged)) continue;

      bucket.users.set(merged.key, merged);
      if (bucket.hydrated) {
        const chunkIdx = this.assignChunkForKey(bucket, merged.key);
        bucket.dirtyChunks.add(chunkIdx);
      } else {
        bucket.dirtyBeforeHydrate.add(merged.key);
      }
      changed += 1;
    }

    if (changed > 0) {
      if (options?.flushSoon) {
        void this.flushUser(ownerUid);
      } else {
        this.scheduleFlush(ownerUid);
      }
    }
    return changed;
  }

  /**
   * Enriches name/username for users who are ALREADY in the permanent directory
   * without adding random non-chatted contacts (e.g. group members).
   */
  public enrichExisting(
    ownerUid: string,
    items: Array<{
      jid: string;
      name?: string | null;
      username?: string | null;
      phone?: string | null;
    }>
  ): number {
    if (!ownerUid || items.length === 0) return 0;
    const bucket = this.getOrCreateBucket(ownerUid);
    if (bucket.users.size === 0) return 0;
    let changed = 0;

    for (const incoming of items) {
      const normJid = normalizeBroadcastKey(incoming.jid);
      if (!normJid) continue;
      const phone = incoming.phone || extractDirectUserPhone(normJid);
      const key = getDirectUserKey(normJid, phone);
      const existing = bucket.users.get(key) ?? bucket.users.get(normJid);
      if (!existing) continue;

      const merged = mergePermanentDirectUser(existing, {
        jid: normJid,
        name: incoming.name,
        username: incoming.username,
        phone,
        lastChatAt: existing.lastChatAt,
        seenAt: existing.firstSeenAt,
      });
      if (!merged || !this.didUserChange(existing, merged)) continue;
      bucket.users.set(merged.key, merged);
      if (bucket.hydrated) {
        const chunkIdx = this.assignChunkForKey(bucket, merged.key);
        bucket.dirtyChunks.add(chunkIdx);
      } else {
        bucket.dirtyBeforeHydrate.add(merged.key);
      }
      changed += 1;
    }

    if (changed > 0) {
      this.scheduleFlush(ownerUid);
    }
    return changed;
  }

  private scheduleFlush(ownerUid: string): void {
    const bucket = this.getOrCreateBucket(ownerUid);
    if (bucket.flushTimer) return;
    bucket.flushTimer = setTimeout(() => {
      bucket.flushTimer = null;
      void this.flushUser(ownerUid);
    }, FLUSH_DEBOUNCE_MS);
    if (typeof bucket.flushTimer.unref === 'function') {
      bucket.flushTimer.unref();
    }
  }

  public async flushUser(ownerUid: string): Promise<void> {
    const bucket = this.buckets.get(ownerUid);
    if (!bucket) return;
    if (bucket.flushTimer) {
      clearTimeout(bucket.flushTimer);
      bucket.flushTimer = null;
    }
    if (bucket.flushing) {
      bucket.flushAgain = true;
      return;
    }
    if (bucket.dirtyChunks.size === 0 && bucket.dirtyBeforeHydrate.size === 0) return;

    bucket.flushing = true;
    try {
      // CRITICAL: Never overwrite MongoDB chunks until remote state has been loaded and merged.
      if (!bucket.hydrated) {
        const ok = await this.ensureHydrated(ownerUid);
        if (!ok) {
          this.scheduleFlush(ownerUid);
          return;
        }
      }
      if (bucket.dirtyChunks.size === 0) return;

      do {
        bucket.flushAgain = false;
        const chunksToWrite = Array.from(bucket.dirtyChunks);
        bucket.dirtyChunks.clear();

        for (const chunkIdx of chunksToWrite) {
          const slice: StoredDirectUser[] = [];
          for (const [key, user] of bucket.users.entries()) {
            if (bucket.keyToChunk.get(key) === chunkIdx) {
              slice.push(user);
            }
          }
          if (slice.length === 0) continue;
          const ok = await mongoUpsertCollectionDoc(
            USER_CONTACTS_COLLECTION,
            chunkDocId(ownerUid, chunkIdx),
            {
              ownerUid,
              chunkIndex: chunkIdx,
              count: slice.length,
              users: slice,
              updatedAt: new Date().toISOString(),
            }
          );
          if (!ok) {
            // Re-queue so we retry on next flush (never lose data!)
            bucket.dirtyChunks.add(chunkIdx);
          }
        }
      } while (bucket.flushAgain && bucket.dirtyChunks.size > 0);
    } finally {
      bucket.flushing = false;
    }
  }

  public async flushAll(): Promise<void> {
    const owners = Array.from(this.buckets.keys());
    await Promise.all(owners.map((uid) => this.flushUser(uid)));
  }

  public getAllUsers(ownerUid: string): StoredDirectUser[] {
    const bucket = this.buckets.get(ownerUid);
    if (!bucket) return [];
    return Array.from(bucket.users.values());
  }

  /**
   * Returns a clean paginated view of permanently stored 1-on-1 users (works even when disconnected).
   * Optional overlayItems (from live worker memory) ensures brand-new chats appear immediately.
   * Name priority strictly: saved contact name -> username / display name -> phone.
   */
  public async getPage(params: {
    ownerUid: string;
    offset?: number;
    limit?: number;
    search?: string;
    connected: boolean;
    overlayItems?: BroadcastAudienceDirect[];
    resolveAvatar?: (jid: string) => string | null | undefined;
    resolveName?: (jid: string) => { savedName?: string; username?: string; phone?: string } | null;
    excludeKeys?: ReadonlySet<string>;
  }): Promise<BroadcastDirectChatsPage> {
    await this.ensureHydrated(params.ownerUid);

    const mergedMap = new Map<string, BroadcastAudienceDirect>();

    const putItem = (item: BroadcastAudienceDirect) => {
      const key = getDirectUserKey(item.jid, item.phone);
      if (!key) return;
      if (params.excludeKeys?.has(key) || params.excludeKeys?.has(normalizeBroadcastKey(item.jid))) {
        return;
      }
      const existing = mergedMap.get(key);
      if (!existing) {
        mergedMap.set(key, item);
        return;
      }
      const preferNextJid =
        item.jid.endsWith('@s.whatsapp.net') && !existing.jid.endsWith('@s.whatsapp.net');
      const nextPhone = item.phone || existing.phone;
      const nextName =
        item.name && item.name !== item.phone
          ? item.name
          : existing.name && existing.name !== existing.phone
          ? existing.name
          : nextPhone || item.jid;
      mergedMap.set(key, {
        jid: preferNextJid ? item.jid : existing.jid,
        name: nextName,
        phone: nextPhone,
        hasChatted: true,
        lastChatAt: Math.max(existing.lastChatAt || 0, item.lastChatAt || 0) || undefined,
        avatarUrl:
          item.avatarUrl ||
          existing.avatarUrl ||
          (item.avatarUrl === null || existing.avatarUrl === null ? null : undefined),
      });
    };

    // 1) Permanent MongoDB-backed users
    for (const u of this.getAllUsers(params.ownerUid)) {
      const liveMeta = params.resolveName?.(u.jid) ?? null;
      const phone = liveMeta?.phone || u.phone || extractDirectUserPhone(u.jid);
      const displayName = resolveDirectUserDisplayName({
        savedName: liveMeta?.savedName || u.name,
        username: liveMeta?.username || u.username,
        phone,
        fallback: u.jid,
      });
      putItem({
        jid: u.jid,
        name: displayName,
        phone,
        hasChatted: true,
        ...(u.lastChatAt > 0 ? { lastChatAt: u.lastChatAt } : {}),
        avatarUrl: params.resolveAvatar?.(u.jid),
      });
    }

    // 2) Overlay any live chats from current worker session
    if (Array.isArray(params.overlayItems)) {
      for (const live of params.overlayItems) {
        putItem(live);
      }
    }

    const sorted = Array.from(mergedMap.values()).sort((a, b) => {
      const tsDiff = (b.lastChatAt ?? 0) - (a.lastChatAt ?? 0);
      if (tsDiff !== 0) return tsDiff;
      return (a.name || a.phone || a.jid).localeCompare(b.name || b.phone || b.jid);
    });

    const q = (params.search || '').trim().toLowerCase();
    const filtered = q
      ? sorted.filter(
          (c) =>
            c.name.toLowerCase().includes(q) ||
            c.phone.toLowerCase().includes(q) ||
            c.jid.toLowerCase().includes(q)
        )
      : sorted;

    const offset = Math.max(0, Math.floor(Number(params.offset || 0)));
    const rawLimit = Math.floor(Number(params.limit || 25));
    const limit = Math.max(1, Math.min(100, rawLimit || 25));
    const slice = filtered.slice(offset, offset + limit);

    return {
      directChats: slice,
      total: filtered.length,
      offset,
      limit,
      hasMore: offset + slice.length < filtered.length,
      fetchedAt: new Date().toISOString(),
      connected: params.connected,
    };
  }
}

export const userDirectoryStore = new UserDirectoryStore();
