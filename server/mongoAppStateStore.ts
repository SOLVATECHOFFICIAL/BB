import { MongoClient, type Collection } from 'mongodb';
import type { ScheduledStatusItem } from '../src/utils/statusScheduler.ts';

export const MAX_MONGO_WARNING_HISTORY = 15;
export const MAX_MONGO_SCHEDULED_STATUSES = 40;
const MAX_CAPTION_PREVIEW_LEN = 300;
const MAX_ERROR_LEN = 240;

export interface MongoAppStateDoc {
  _id: string;
  kind: 'group_shared' | 'bot_config' | 'access_cache';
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

let sharedClientPromise: Promise<MongoClient> | null = null;
let sharedClientUri = '';
let injectedAdapter: MongoAppStateAdapter | null = null;

export function isMongoAppStateConfigured(): boolean {
  if (injectedAdapter) return true;
  return Boolean(process.env.MONGODB_URI && process.env.MONGODB_URI.trim().length > 0);
}

export function setMongoAppStateAdapterForTests(adapter: MongoAppStateAdapter | null): void {
  injectedAdapter = adapter;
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

async function getMongoCollection(): Promise<Collection<MongoAppStateDoc>> {
  const uri = (process.env.MONGODB_URI || '').trim();
  if (!uri) {
    throw new Error('MONGODB_URI is not configured.');
  }
  if (!sharedClientPromise || sharedClientUri !== uri) {
    sharedClientUri = uri;
    const client = new MongoClient(uri, {
      maxPoolSize: 5,
      minPoolSize: 0,
      serverSelectionTimeoutMS: 8_000,
      socketTimeoutMS: 15_000,
      connectTimeoutMS: 8_000,
      retryWrites: true,
      retryReads: true,
    });
    sharedClientPromise = client.connect().catch((err) => {
      sharedClientPromise = null;
      throw err;
    });
  }
  const connected = await sharedClientPromise;
  return connected.db(getMongoDbName()).collection<MongoAppStateDoc>(getMongoStateCollectionName());
}

async function getAdapter(): Promise<MongoAppStateAdapter | null> {
  if (injectedAdapter) return injectedAdapter;
  if (!isMongoAppStateConfigured()) return null;
  try {
    const col = await getMongoCollection();
    return {
      findOne: (filter) => col.findOne(filter),
      findManyByIds: (ids) =>
        ids.length === 0 ? Promise.resolve([]) : col.find({ _id: { $in: ids } }).toArray(),
      upsert: async (doc) => {
        await col.replaceOne({ _id: doc._id }, doc, { upsert: true });
      },
      deleteOne: async (filter) => {
        await col.deleteOne(filter);
      },
      unsetAccessCacheUid: async (uid) => {
        await col.updateOne(
          { _id: ACCESS_CACHE_DOC_ID },
          {
            $unset: { [`data.${uid}`]: '' },
            $set: { updatedAt: new Date().toISOString() },
          }
        );
      },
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
      adapter.unsetAccessCacheUid(uid).catch(() => undefined),
    ]);
  } catch {
    // Non-fatal during account deletion
  }
}
