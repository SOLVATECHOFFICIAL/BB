import { MongoClient, type Collection, type Db } from 'mongodb';
import type { ScheduledStatusItem } from '../src/utils/statusScheduler.ts';
import { isMongoCooldownError, isMongoNetworkError } from './mongoStorageProvider.ts';

export const MAX_MONGO_WARNING_HISTORY = 15;
export const MAX_MONGO_MUTE_HISTORY = 100;
export const MAX_MONGO_SCHEDULED_STATUSES = 40;
const MAX_CAPTION_PREVIEW_LEN = 300;
const MAX_ERROR_LEN = 240;

export interface MongoAppStateDoc {
  _id: string;
  kind:
    | 'group_shared'
    | 'bot_config'
    | 'access_cache'
    | 'autoreply_hud'
    | 'autoreply_hud_code'
    | 'offline_review'
    | 'offline_review_done'
    | 'connecting_queue'
    | 'swap_state'
    | 'user_mirror'
    | 'email_verified_cache'
    | 'greetings_state'
    | 'contacts_cache'
    | 'video_guides';
  data: Record<string, unknown>;
  updatedAt: string;
}

export interface MongoAppStateAdapter {
  findOne(filter: { _id: string }): Promise<MongoAppStateDoc | null>;
  findManyByIds(ids: string[]): Promise<MongoAppStateDoc[]>;
  upsert(doc: MongoAppStateDoc): Promise<void>;
  deleteOne(filter: { _id: string }): Promise<void>;
  unsetAccessCacheUid(uid: string): Promise<void>;
}

const ACCESS_CACHE_DOC_ID = 'system:paid_access_cache';
const MONGO_STATE_COOLDOWN_MS = 5_000;
const MONGO_STATE_FAILURES_BEFORE_COOLDOWN = 5;

let sharedClientPromise: Promise<MongoClient> | null = null;
let sharedClientUri = '';
let sharedClientGeneration = 0;
let injectedAdapter: MongoAppStateAdapter | null = null;
let consecutiveNetworkFailures = 0;
let networkCooldownUntilMs = 0;
let lastMongoStateErrorReason = '';

export function getLastMongoStateErrorReason(): string {
  if (!isMongoAppStateConfigured()) {
    return 'MONGODB_URI is not configured on the server.';
  }
  if (Date.now() < networkCooldownUntilMs) {
    const secsLeft = Math.max(1, Math.ceil((networkCooldownUntilMs - Date.now()) / 1000));
    return `MongoDB is briefly recovering after connection timeouts. Please retry in ${secsLeft}s.`;
  }
  return lastMongoStateErrorReason;
}

export function getSharedMongoClientGeneration(): number {
  return sharedClientGeneration;
}

export function isMongoAppStateConfigured(): boolean {
  if (injectedAdapter) return true;
  return Boolean(process.env.MONGODB_URI && process.env.MONGODB_URI.trim().length > 0);
}

export function setMongoAppStateAdapterForTests(adapter: MongoAppStateAdapter | null): void {
  injectedAdapter = adapter;
  consecutiveNetworkFailures = 0;
  networkCooldownUntilMs = 0;
}

export function isFirestoreQuotaLikeError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: unknown; message?: unknown; details?: unknown };
  const code = e.code;
  const msg = String(e.message || e.details || '');
  return (
    code === 8 ||
    code === 'resource-exhausted' ||
    code === 'RESOURCE_EXHAUSTED' ||
    /RESOURCE_EXHAUSTED|Quota exceeded/i.test(msg)
  );
}

function getMongoDbName(): string {
  return (process.env.MONGODB_DB_NAME || 'phantom_sessions').trim() || 'phantom_sessions';
}

function getMongoStateCollectionName(): string {
  return (process.env.MONGODB_APP_STATE_COLLECTION || 'phantom_app_state').trim() || 'phantom_app_state';
}

function resetSharedClient(stalePromise?: Promise<MongoClient> | null): void {
  const target = stalePromise ?? sharedClientPromise;
  if (!target) return;
  if (!stalePromise || sharedClientPromise === stalePromise) {
    sharedClientPromise = null;
    sharedClientGeneration += 1;
  }
  void target
    .then((client) => client.close(true).catch(() => undefined))
    .catch(() => undefined);
}

function handleMongoStateSuccess(): void {
  consecutiveNetworkFailures = 0;
  networkCooldownUntilMs = 0;
  lastMongoStateErrorReason = '';
}

function handleMongoStateError(err: unknown, activePromise?: Promise<MongoClient> | null): void {
  lastMongoStateErrorReason = err instanceof Error ? err.message : String(err);
  if (!isMongoNetworkError(err)) return;
  const errName = err instanceof Error ? err.name : '';
  // Wait-queue saturation means the pool is busy, NOT dead — tearing down the client makes outages worse.
  const isWaitQueueBusy = /MongoWaitQueueTimeoutError/i.test(errName);
  if (!isWaitQueueBusy) {
    resetSharedClient(activePromise);
  }
  consecutiveNetworkFailures += 1;
  if (consecutiveNetworkFailures >= MONGO_STATE_FAILURES_BEFORE_COOLDOWN) {
    networkCooldownUntilMs = Date.now() + MONGO_STATE_COOLDOWN_MS;
    console.warn('[mongo-state] repeated network timeouts — cooling down 5s:', {
      failures: consecutiveNetworkFailures,
      waitQueueBusy: isWaitQueueBusy,
      error: lastMongoStateErrorReason,
    });
  }
}

async function getMongoCollection(): Promise<{
  col: Collection<MongoAppStateDoc>;
  promise: Promise<MongoClient>;
}> {
  if (Date.now() < networkCooldownUntilMs) {
    throw new Error('MongoDB app state is cooling down after recent network timeouts.');
  }
  const uri = (process.env.MONGODB_URI || '').trim();
  if (!uri) {
    throw new Error('MONGODB_URI is not configured.');
  }
  if (!sharedClientPromise || sharedClientUri !== uri) {
    resetSharedClient();
    sharedClientUri = uri;
    const client = new MongoClient(uri, {
      maxPoolSize: 20,
      minPoolSize: 0,
      maxIdleTimeMS: 60_000,
      waitQueueTimeoutMS: 15_000,
      serverSelectionTimeoutMS: 15_000,
      socketTimeoutMS: 25_000,
      connectTimeoutMS: 15_000,
      heartbeatFrequencyMS: 10_000,
      retryWrites: true,
      retryReads: true,
    });
    const promise = client.connect().catch((err) => {
      if (sharedClientPromise === promise) {
        sharedClientPromise = null;
      }
      void client.close(true).catch(() => undefined);
      throw err;
    });
    sharedClientPromise = promise;
  }
  const activePromise = sharedClientPromise;
  try {
    const connected = await activePromise;
    return {
      col: connected.db(getMongoDbName()).collection<MongoAppStateDoc>(getMongoStateCollectionName()),
      promise: activePromise,
    };
  } catch (err) {
    handleMongoStateError(err, activePromise);
    throw err;
  }
}

async function getAdapter(): Promise<MongoAppStateAdapter | null> {
  if (injectedAdapter) return injectedAdapter;
  if (!isMongoAppStateConfigured()) return null;
  if (Date.now() < networkCooldownUntilMs) return null;
  try {
    const { col, promise } = await getMongoCollection();
    const wrap = async <T>(fn: () => Promise<T>): Promise<T> => {
      try {
        const result = await fn();
        handleMongoStateSuccess();
        return result;
      } catch (err) {
        handleMongoStateError(err, promise);
        throw err;
      }
    };
    return {
      findOne: (filter) => wrap(() => col.findOne(filter)),
      findManyByIds: (ids) =>
        ids.length === 0 ? Promise.resolve([]) : wrap(() => col.find({ _id: { $in: ids } }).toArray()),
      upsert: (doc) =>
        wrap(async () => {
          await col.replaceOne({ _id: doc._id }, doc, { upsert: true });
        }),
      deleteOne: (filter) =>
        wrap(async () => {
          await col.deleteOne(filter);
        }),
      unsetAccessCacheUid: (uid) =>
        wrap(async () => {
          await col.updateOne(
            { _id: ACCESS_CACHE_DOC_ID },
            {
              $unset: { [`data.${uid}`]: '' },
              $set: { updatedAt: new Date().toISOString() },
            }
          );
        }),
    };
  } catch (err) {
    console.warn('[mongo-state] connection unavailable:', err instanceof Error ? err.message : String(err));
    return null;
  }
}

export function groupStateDocId(groupDocIdValue: string): string {
  return `group_shared:${groupDocIdValue}`;
}

export function botConfigDocId(uid: string): string {
  return `bot_config:${uid}`;
}

/**
 * Strips any zero or invalid counts so MongoDB only stores active warnings.
 */
export function pruneZeroWarnings(raw: unknown): Record<string, number> {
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

/**
 * Keeps warning history strictly capped per group to protect MongoDB M0 512 MB.
 */
export function capWarningHistoryForMongo<T>(entries: T[]): T[] {
  if (!Array.isArray(entries)) return [];
  return entries.slice(0, MAX_MONGO_WARNING_HISTORY);
}

/**
 * Keeps mute/removal/re-add audit history capped per group to protect MongoDB M0 512 MB.
 */
export function capMuteAuditHistoryForMongo<T>(entries: T[]): T[] {
  if (!Array.isArray(entries)) return [];
  return entries.slice(0, MAX_MONGO_MUTE_HISTORY);
}

/**
 * Keeps only lean text metadata for scheduled statuses (no media blobs or base64).
 */
export function sanitizeScheduledStatusesForMongo(raw: unknown): ScheduledStatusItem[] {
  if (!Array.isArray(raw)) return [];
  const out: ScheduledStatusItem[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const e = item as Record<string, unknown>;
    const id = typeof e.id === 'string' ? e.id.trim().slice(0, 80) : '';
    const chatJid = typeof e.chatJid === 'string' ? e.chatJid.trim().slice(0, 120) : '';
    const quotedMsgId = typeof e.quotedMsgId === 'string' ? e.quotedMsgId.trim().slice(0, 120) : '';
    if (!id || !chatJid || !quotedMsgId) continue;

    const mediaTypeRaw = String(e.mediaType || 'text');
    const mediaType: ScheduledStatusItem['mediaType'] =
      mediaTypeRaw === 'image' ||
      mediaTypeRaw === 'video' ||
      mediaTypeRaw === 'audio' ||
      mediaTypeRaw === 'text'
        ? mediaTypeRaw
        : 'text';

    const statusRaw = String(e.status || 'awaiting_time');
    const status: ScheduledStatusItem['status'] =
      statusRaw === 'awaiting_time' ||
      statusRaw === 'pending' ||
      statusRaw === 'posting' ||
      statusRaw === 'posted' ||
      statusRaw === 'failed' ||
      statusRaw === 'cancelled'
        ? statusRaw
        : 'awaiting_time';

    out.push({
      id,
      createdAt:
        typeof e.createdAt === 'string' && e.createdAt ? e.createdAt : new Date().toISOString(),
      scheduledFor: typeof e.scheduledFor === 'string' && e.scheduledFor ? e.scheduledFor : null,
      chatJid,
      quotedMsgId,
      mediaType,
      captionPreview:
        typeof e.captionPreview === 'string'
          ? e.captionPreview.slice(0, MAX_CAPTION_PREVIEW_LEN)
          : '',
      ...(typeof e.fullText === 'string' && e.fullText
        ? { fullText: e.fullText.slice(0, 4000) }
        : {}),
      ...(typeof e.captionText === 'string' && e.captionText
        ? { captionText: e.captionText.slice(0, 2000) }
        : {}),
      ...(typeof e.backgroundArgb === 'number' && Number.isFinite(e.backgroundArgb)
        ? { backgroundArgb: e.backgroundArgb }
        : {}),
      ...(typeof e.font === 'number' && Number.isFinite(e.font) ? { font: e.font } : {}),
      status,
      postedAt: typeof e.postedAt === 'string' && e.postedAt ? e.postedAt : null,
      error: typeof e.error === 'string' && e.error ? e.error.slice(0, MAX_ERROR_LEN) : null,
    });
    if (out.length >= MAX_MONGO_SCHEDULED_STATUSES) break;
  }
  return out;
}

export async function mongoGetGroupSharedDoc(
  groupDocIdValue: string
): Promise<Record<string, unknown> | null> {
  const adapter = await getAdapter();
  if (!adapter) return null;
  try {
    const doc = await adapter.findOne({ _id: groupStateDocId(groupDocIdValue) });
    return doc?.data ?? null;
  } catch {
    return null;
  }
}

export async function mongoGetGroupSharedDocsBatch(
  groupDocIds: string[]
): Promise<Map<string, Record<string, unknown>>> {
  const out = new Map<string, Record<string, unknown>>();
  if (groupDocIds.length === 0) return out;
  const adapter = await getAdapter();
  if (!adapter) return out;
  try {
    const ids = groupDocIds.map(groupStateDocId);
    const docs = await adapter.findManyByIds(ids);
    const prefix = 'group_shared:';
    for (const doc of docs) {
      if (doc._id.startsWith(prefix) && doc.data) {
        out.set(doc._id.slice(prefix.length), doc.data);
      }
    }
  } catch {
    // Non-fatal
  }
  return out;
}

export async function mongoUpsertGroupSharedDoc(
  groupDocIdValue: string,
  data: Record<string, unknown>
): Promise<boolean> {
  const adapter = await getAdapter();
  if (!adapter) return false;
  try {
    const leanData: Record<string, unknown> = {
      ...data,
      warnings: pruneZeroWarnings(data.warnings),
      warningHistory: capWarningHistoryForMongo(
        Array.isArray(data.warningHistory) ? data.warningHistory : []
      ),
    };
    const nowIso = new Date().toISOString();
    await adapter.upsert({
      _id: groupStateDocId(groupDocIdValue),
      kind: 'group_shared',
      data: leanData,
      updatedAt: nowIso,
    });
    return true;
  } catch (err) {
    console.warn('[mongo-state] failed to save group state:', {
      groupDocIdValue,
      error: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
}

export async function mongoGetBotConfigDoc(uid: string): Promise<Record<string, unknown> | null> {
  if (!uid) return null;
  const adapter = await getAdapter();
  if (!adapter) return null;
  try {
    const doc = await adapter.findOne({ _id: botConfigDocId(uid) });
    return doc?.data ?? null;
  } catch {
    return null;
  }
}

export type MongoStrictReadResult =
  | { status: 'found'; data: Record<string, unknown> }
  | { status: 'missing' }
  | { status: 'unavailable' };

/**
 * Distinguishes a genuinely absent document from a MongoDB cold-start/timeout error.
 * Critical for anti-spam ledgers and persistent caches so restarts NEVER overwrite
 * real MongoDB state with an empty default object.
 */
export async function mongoGetBotConfigDocStrict(uid: string): Promise<MongoStrictReadResult> {
  if (!uid || !isMongoAppStateConfigured()) return { status: 'unavailable' };
  const adapter = await getAdapter();
  if (!adapter) return { status: 'unavailable' };
  try {
    const doc = await adapter.findOne({ _id: botConfigDocId(uid) });
    if (!doc || !doc.data) return { status: 'missing' };
    return { status: 'found', data: doc.data };
  } catch {
    return { status: 'unavailable' };
  }
}

export async function mongoUpsertBotConfigDoc(
  uid: string,
  data: Record<string, unknown>
): Promise<boolean> {
  if (!uid) return false;
  const adapter = await getAdapter();
  if (!adapter) return false;
  try {
    const leanData: Record<string, unknown> = { ...data };
    if ('scheduledStatuses' in leanData) {
      leanData.scheduledStatuses = sanitizeScheduledStatusesForMongo(leanData.scheduledStatuses);
    }
    const nowIso = new Date().toISOString();
    await adapter.upsert({
      _id: botConfigDocId(uid),
      kind: 'bot_config',
      data: { ...leanData, updatedAt: nowIso },
      updatedAt: nowIso,
    });
    return true;
  } catch (err) {
    console.warn('[mongo-state] failed to save bot config:', {
      uid,
      error: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
}

export async function mongoLoadAccessCache(): Promise<Record<string, unknown> | null> {
  const adapter = await getAdapter();
  if (!adapter) return null;
  try {
    const doc = await adapter.findOne({ _id: ACCESS_CACHE_DOC_ID });
    return doc?.data ?? null;
  } catch {
    return null;
  }
}

export async function mongoSaveAccessCache(entries: Record<string, unknown>): Promise<boolean> {
  const adapter = await getAdapter();
  if (!adapter) return false;
  try {
    const nowIso = new Date().toISOString();
    await adapter.upsert({
      _id: ACCESS_CACHE_DOC_ID,
      kind: 'access_cache',
      data: entries,
      updatedAt: nowIso,
    });
    return true;
  } catch (err) {
    console.warn('[mongo-state] failed to save access cache mirror:', {
      error: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
}

export async function deleteUserMongoState(uid: string): Promise<void> {
  if (!uid) return;
  const adapter = await getAdapter();
  if (!adapter) return;
  try {
    await Promise.all([
      adapter.deleteOne({ _id: botConfigDocId(uid) }).catch(() => undefined),
      adapter.deleteOne({ _id: `contacts_cache:${uid}` }).catch(() => undefined),
      adapter.unsetAccessCacheUid(uid).catch(() => undefined),
    ]);
  } catch {
    // Non-fatal during account deletion
  }
}

export async function mongoGetAppStateDoc(id: string): Promise<Record<string, unknown> | null> {
  if (!id) return null;
  const adapter = await getAdapter();
  if (!adapter) return null;
  try {
    const doc = await adapter.findOne({ _id: id });
    return doc?.data ?? null;
  } catch {
    return null;
  }
}

export async function mongoUpsertAppStateDoc(
  id: string,
  kind: MongoAppStateDoc['kind'],
  data: Record<string, unknown>
): Promise<boolean> {
  if (!id) return false;
  const adapter = await getAdapter();
  if (!adapter) return false;
  try {
    const nowIso = new Date().toISOString();
    await adapter.upsert({
      _id: id,
      kind,
      data,
      updatedAt: nowIso,
    });
    return true;
  } catch (err) {
    console.warn('[mongo-state] failed to upsert doc:', {
      id,
      kind,
      error: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
}

export async function mongoDeleteAppStateDoc(id: string): Promise<boolean> {
  if (!id) return false;
  const adapter = await getAdapter();
  if (!adapter) return false;
  try {
    await adapter.deleteOne({ _id: id });
    return true;
  } catch {
    return false;
  }
}

export async function mongoEnsureAppStateIndexes(): Promise<void> {
  if (injectedAdapter || !isMongoAppStateConfigured()) return;
  if (Date.now() < networkCooldownUntilMs) return;
  try {
    const { col } = await getMongoCollection();
    await col.createIndex({ kind: 1, updatedAt: 1 }, { background: true, name: 'kind_updatedAt_idx' });
    handleMongoStateSuccess();
  } catch (err) {
    handleMongoStateError(err);
  }
}

export async function mongoFindAppStateDocsByKind(
  kind: MongoAppStateDoc['kind'],
  limit = 2000
): Promise<MongoAppStateDoc[]> {
  if (injectedAdapter || !isMongoAppStateConfigured()) return [];
  if (Date.now() < networkCooldownUntilMs) return [];
  try {
    const { col } = await getMongoCollection();
    const docs = await col.find({ kind }).limit(limit).toArray();
    handleMongoStateSuccess();
    return docs;
  } catch (err) {
    handleMongoStateError(err);
    return [];
  }
}

export async function mongoDeleteAppStateDocsByIds(ids: string[]): Promise<number> {
  if (ids.length === 0) return 0;
  if (injectedAdapter) {
    let deleted = 0;
    for (const id of ids) {
      await injectedAdapter.deleteOne({ _id: id });
      deleted += 1;
    }
    return deleted;
  }
  if (!isMongoAppStateConfigured() || Date.now() < networkCooldownUntilMs) return 0;
  try {
    const { col } = await getMongoCollection();
    const res = await col.deleteMany({ _id: { $in: ids } });
    handleMongoStateSuccess();
    return Number(res.deletedCount ?? 0);
  } catch (err) {
    handleMongoStateError(err);
    return 0;
  }
}

export function getMongoAppDbName(): string {
  return getMongoDbName();
}

/**
 * Exposes the shared MongoClient pool (same pool as `getMongoAppDb()`, never creates
 * a second client) so in-process modules can run native multi-document ACID transactions.
 * Callers must NEVER invoke `client.close()` on this shared instance.
 */
export async function getSharedMongoClient(): Promise<MongoClient | null> {
  if (injectedAdapter || !isMongoAppStateConfigured()) return null;
  if (Date.now() < networkCooldownUntilMs) return null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const { promise } = await getMongoCollection();
      const connected = await promise;
      handleMongoStateSuccess();
      return connected;
    } catch (err) {
      handleMongoStateError(err);
      // One fast retry if the pool rotated mid-request and we aren't cooling down yet.
      if (attempt === 0 && Date.now() >= networkCooldownUntilMs && isMongoNetworkError(err)) {
        await new Promise((resolve) => setTimeout(resolve, 200));
        continue;
      }
      return null;
    }
  }
  return null;
}

/**
 * Exposes the shared MongoDB database handle for dedicated mirrored collections
 * (e.g. one-time Firebase → Mongo swap and manual Recycle Bin cleaner).
 */
export async function getMongoAppDb(): Promise<Db | null> {
  const connected = await getSharedMongoClient();
  if (!connected) return null;
  return connected.db(getMongoDbName());
}

export async function mongoGetDbStorageStats(): Promise<{
  dbName: string;
  dataSizeBytes: number;
  storageSizeBytes: number;
  indexSizeBytes: number;
  totalUsedBytes: number;
  limitBytes: number;
  collections: Array<{ name: string; count: number; storageBytes: number }>;
} | null> {
  const db = await getMongoAppDb();
  if (!db) return null;
  try {
    const stats = await db.stats();
    const listed = await db.listCollections().toArray();
    const collections: Array<{ name: string; count: number; storageBytes: number }> = [];
    for (const info of listed) {
      const name = String(info.name || '');
      if (!name || name.startsWith('system.')) continue;
      try {
        const col = db.collection(name);
        const count = await col.estimatedDocumentCount();
        let storageBytes = 0;
        try {
          const cStats = await db.command({ collStats: name });
          storageBytes = Math.max(0, Number(cStats.storageSize ?? cStats.size ?? 0));
        } catch {
          storageBytes = 0;
        }
        collections.push({ name, count, storageBytes });
      } catch {
        // Ignore single-collection stat failures
      }
    }
    collections.sort((a, b) => b.storageBytes - a.storageBytes || b.count - a.count);
    const dataSizeBytes = Math.max(0, Number(stats.dataSize ?? 0));
    const storageSizeBytes = Math.max(0, Number(stats.storageSize ?? 0));
    const indexSizeBytes = Math.max(0, Number(stats.indexSize ?? 0));
    return {
      dbName: getMongoDbName(),
      dataSizeBytes,
      storageSizeBytes,
      indexSizeBytes,
      totalUsedBytes: Math.max(storageSizeBytes + indexSizeBytes, dataSizeBytes),
      limitBytes: 512 * 1024 * 1024,
      collections,
    };
  } catch (err) {
    handleMongoStateError(err);
    return null;
  }
}

export interface MongoMirroredDoc {
  _id: string;
  data: Record<string, unknown>;
  syncedAt: string;
}

export async function mongoUpsertCollectionDoc(
  collectionName: string,
  docId: string,
  data: Record<string, unknown>
): Promise<boolean> {
  const db = await getMongoAppDb();
  if (!db || !docId) return false;
  try {
    await db.collection<MongoMirroredDoc>(collectionName).replaceOne(
      { _id: docId },
      { data, syncedAt: new Date().toISOString() },
      { upsert: true }
    );
    return true;
  } catch (err) {
    handleMongoStateError(err);
    return false;
  }
}

export async function mongoGetCollectionDoc(
  collectionName: string,
  docId: string
): Promise<Record<string, unknown> | null> {
  const db = await getMongoAppDb();
  if (!db || !docId) return null;
  try {
    const doc = await db.collection<MongoMirroredDoc>(collectionName).findOne({ _id: docId });
    return doc?.data ?? null;
  } catch (err) {
    handleMongoStateError(err);
    return null;
  }
}

export async function mongoDeleteCollectionDoc(
  collectionName: string,
  docId: string
): Promise<boolean> {
  const db = await getMongoAppDb();
  if (!db || !docId) return false;
  try {
    const res = await db.collection<MongoMirroredDoc>(collectionName).deleteOne({ _id: docId });
    return Boolean(res.deletedCount && res.deletedCount > 0);
  } catch (err) {
    handleMongoStateError(err);
    return false;
  }
}

export async function mongoListCollectionDocs(
  collectionName: string,
  idPrefix = ''
): Promise<Array<{ id: string; data: Record<string, unknown> }>> {
  const db = await getMongoAppDb();
  if (!db) return [];
  try {
    const filter = idPrefix
      ? { _id: { $regex: `^${idPrefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}` } }
      : {};
    const docs = await db
      .collection<MongoMirroredDoc>(collectionName)
      .find(filter)
      .limit(2000)
      .toArray();
    return docs.map((d) => ({ id: d._id, data: d.data ?? {} }));
  } catch (err) {
    handleMongoStateError(err);
    return [];
  }
}



