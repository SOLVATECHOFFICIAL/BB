import crypto from 'node:crypto';
import { Binary, MongoClient, type Collection } from 'mongodb';
import type { StorageProviderKind } from '../src/utils/sessionStorage.ts';
import type {
  SessionStorageProvider,
  StoredObjectData,
  StoredObjectInfo,
} from './r2StorageProvider.ts';

export interface MongoSessionObjectDoc {
  _id: string;
  body: Binary | Buffer | Uint8Array;
  size: number;
  etag: string;
  contentType: string;
  sha256: string;
  lastModified: string;
  metadata?: Record<string, string>;
}

export interface MongoStorageMetricsSink {
  recordUpload(): void;
  recordDownload(): void;
  recordFailure(): void;
}

export interface MongoSessionCollectionAdapter {
  replaceOne(
    filter: { _id: string },
    replacement: MongoSessionObjectDoc,
    options: { upsert: boolean }
  ): Promise<unknown>;
  findOne(
    filter: { _id: string },
    options?: { projection?: Record<string, 0 | 1> }
  ): Promise<MongoSessionObjectDoc | null>;
  findByPrefix(prefix: string): Promise<Array<Omit<MongoSessionObjectDoc, 'body'>>>;
  deleteOne(filter: { _id: string }): Promise<{ deletedCount?: number }>;
  deleteByPrefix(prefix: string): Promise<{ deletedCount?: number }>;
  listDatabases?(): Promise<Array<{ name: string; sizeOnDisk?: number }>>;
  dropDatabase?(dbName: string): Promise<boolean>;
}

const SAMPLE_DB_PATTERN = /^sample_[a-z0-9_]+$/i;
const PROTECTED_SYSTEM_DBS = new Set(['admin', 'local', 'config']);

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function toBuffer(raw: Binary | Buffer | Uint8Array): Buffer {
  if (Buffer.isBuffer(raw)) return raw;
  if (raw instanceof Uint8Array) return Buffer.from(raw);
  return Buffer.from(raw.buffer);
}

/**
 * Single-collection MongoDB session storage provider (compatible with MongoDB Atlas M0 free tier).
 *
 * Design:
 * - Uses 1 portable env var (`MONGODB_URI`) — zero credit card required, 512 MB permanent free tier.
 * - Stores each AES-256-GCM encrypted session bundle as 1 document keyed by `_id = objectKey`.
 * - Stores payload bytes as compact BSON Binary (no base64 inflation, 16 MB max per document).
 * - `listObjects()` projects `{ body: 0 }` so discovery never downloads session payloads.
 * - Moving to a new Railway/VPS account only requires copying `MONGODB_URI` + `SESSION_ENCRYPTION_KEY`.
 */
export class MongoSessionStorageProvider implements SessionStorageProvider {
  public readonly kind: StorageProviderKind = 'mongodb';
  public readonly configured = true;
  public readonly bucketName: string;

  private readonly uri: string;
  private readonly dbName: string;
  private readonly collectionName: string;
  private readonly metrics?: MongoStorageMetricsSink;
  private readonly injectedAdapter?: MongoSessionCollectionAdapter;

  private clientPromise: Promise<MongoClient> | null = null;

  constructor(params: {
    uri: string;
    dbName?: string;
    collectionName?: string;
    metrics?: MongoStorageMetricsSink;
    collectionAdapter?: MongoSessionCollectionAdapter;
  }) {
    this.uri = params.uri.trim();
    this.dbName = (params.dbName || 'phantom_sessions').trim() || 'phantom_sessions';
    this.collectionName = (params.collectionName || 'session_objects').trim() || 'session_objects';
    this.bucketName = `${this.dbName}.${this.collectionName}`;
    this.metrics = params.metrics;
    this.injectedAdapter = params.collectionAdapter;
  }

  private async getCollection(): Promise<Collection<MongoSessionObjectDoc>> {
    if (!this.clientPromise) {
      const client = new MongoClient(this.uri, {
        maxPoolSize: 5,
        minPoolSize: 0,
        serverSelectionTimeoutMS: 10_000,
        socketTimeoutMS: 20_000,
        connectTimeoutMS: 10_000,
        retryWrites: true,
        retryReads: true,
      });
      this.clientPromise = client.connect().catch((err) => {
        this.clientPromise = null;
        throw err;
      });
    }
    const connected = await this.clientPromise;
    return connected.db(this.dbName).collection<MongoSessionObjectDoc>(this.collectionName);
  }

  private async getAdapter(): Promise<MongoSessionCollectionAdapter> {
    if (this.injectedAdapter) return this.injectedAdapter;
    const col = await this.getCollection();
    return {
      replaceOne: (filter, replacement, options) => col.replaceOne(filter, replacement, options),
      findOne: (filter, options) => col.findOne(filter, options),
      findByPrefix: async (prefix) => {
        const regex = new RegExp(`^${escapeRegex(prefix)}`);
        const cursor = col
          .find({ _id: { $regex: regex } }, { projection: { body: 0 } })
          .sort({ _id: 1 });
        return (await cursor.toArray()) as Array<Omit<MongoSessionObjectDoc, 'body'>>;
      },
      deleteOne: (filter) => col.deleteOne(filter),
      deleteByPrefix: (prefix) => {
        const regex = new RegExp(`^${escapeRegex(prefix)}`);
        return col.deleteMany({ _id: { $regex: regex } });
      },
      listDatabases: async () => {
        const connected = await this.clientPromise;
        if (!connected) return [];
        const res = await connected.db('admin').admin().listDatabases();
        return (res.databases || []).map((d) => ({
          name: String(d.name || ''),
          sizeOnDisk: typeof d.sizeOnDisk === 'number' ? d.sizeOnDisk : 0,
        }));
      },
      dropDatabase: async (targetDbName: string) => {
        const normalized = String(targetDbName || '').trim();
        if (
          !SAMPLE_DB_PATTERN.test(normalized) ||
          PROTECTED_SYSTEM_DBS.has(normalized.toLowerCase()) ||
          normalized.toLowerCase() === this.dbName.toLowerCase()
        ) {
          throw new Error('Refused to drop non-sample database.');
        }
        const connected = await this.clientPromise;
        if (!connected) return false;
        const result = await connected.db(normalized).dropDatabase();
        return Boolean(result);
      },
    };
  }

  public async putObject(params: {
    key: string;
    body: Buffer;
    contentType?: string;
    metadata?: Record<string, string>;
  }): Promise<StoredObjectInfo> {
    const sha256 = crypto.createHash('sha256').update(params.body).digest('hex');
    const etag = `"${sha256.slice(0, 32)}"`;
    const contentType = params.contentType || 'application/json';
    const lastModified = new Date().toISOString();
    const metadata = { ...(params.metadata ?? {}), 'x-phantom-sha256': sha256 };

    try {
      const adapter = await this.getAdapter();
      await adapter.replaceOne(
        { _id: params.key },
        {
          _id: params.key,
          body: new Binary(params.body),
          size: params.body.length,
          etag,
          contentType,
          sha256,
          lastModified,
          metadata,
        },
        { upsert: true }
      );
      this.metrics?.recordUpload();
      return {
        key: params.key,
        size: params.body.length,
        etag,
        contentType,
        sha256,
        lastModified,
        metadata,
      };
    } catch (err) {
      this.metrics?.recordFailure();
      throw err;
    }
  }

  public async getObject(key: string): Promise<StoredObjectData | null> {
    try {
      const adapter = await this.getAdapter();
      const doc = await adapter.findOne({ _id: key });
      if (!doc || !doc.body) return null;
      const body = toBuffer(doc.body);
      const sha256 = doc.sha256 || crypto.createHash('sha256').update(body).digest('hex');
      this.metrics?.recordDownload();
      return {
        body,
        info: {
          key: doc._id,
          size: body.length,
          etag: doc.etag || '',
          contentType: doc.contentType || 'application/json',
          sha256,
          lastModified: doc.lastModified || new Date().toISOString(),
          metadata: doc.metadata,
        },
      };
    } catch (err) {
      this.metrics?.recordFailure();
      throw err;
    }
  }

  public async headObject(key: string): Promise<StoredObjectInfo | null> {
    const adapter = await this.getAdapter();
    const doc = await adapter.findOne({ _id: key }, { projection: { body: 0 } });
    if (!doc) return null;
    return {
      key: doc._id,
      size: Number(doc.size ?? 0),
      etag: doc.etag || '',
      contentType: doc.contentType || 'application/json',
      sha256: doc.sha256 || '',
      lastModified: doc.lastModified || new Date().toISOString(),
      metadata: doc.metadata,
    };
  }

  public async listObjects(prefix: string): Promise<StoredObjectInfo[]> {
    const adapter = await this.getAdapter();
    const docs = await adapter.findByPrefix(prefix);
    return docs
      .map((doc) => ({
        key: doc._id,
        size: Number(doc.size ?? 0),
        etag: doc.etag || '',
        contentType: doc.contentType || 'application/json',
        sha256: doc.sha256 || '',
        lastModified: doc.lastModified || new Date().toISOString(),
        metadata: doc.metadata,
      }))
      .sort((a, b) => a.key.localeCompare(b.key));
  }

  public async deleteObject(key: string): Promise<boolean> {
    const adapter = await this.getAdapter();
    const res = await adapter.deleteOne({ _id: key });
    return Boolean(res.deletedCount && res.deletedCount > 0);
  }

  public async deletePrefix(prefix: string): Promise<number> {
    const adapter = await this.getAdapter();
    const res = await adapter.deleteByPrefix(prefix);
    return Number(res.deletedCount ?? 0);
  }

  public async inspectSafeCleanup(): Promise<{
    sampleDatabases: Array<{ name: string; sizeBytes: number }>;
    totalStorageBytes: number | null;
  }> {
    try {
      const adapter = await this.getAdapter();
      if (!adapter.listDatabases) {
        return { sampleDatabases: [], totalStorageBytes: null };
      }
      const dbs = await adapter.listDatabases();
      const protectedLower = this.dbName.toLowerCase();
      const sampleDatabases: Array<{ name: string; sizeBytes: number }> = [];
      let totalStorageBytes = 0;

      for (const db of dbs) {
        const name = String(db.name || '').trim();
        const sizeBytes = Math.max(0, Math.round(Number(db.sizeOnDisk ?? 0)));
        if (!PROTECTED_SYSTEM_DBS.has(name.toLowerCase())) {
          totalStorageBytes += sizeBytes;
        }
        if (
          SAMPLE_DB_PATTERN.test(name) &&
          !PROTECTED_SYSTEM_DBS.has(name.toLowerCase()) &&
          name.toLowerCase() !== protectedLower
        ) {
          sampleDatabases.push({ name, sizeBytes });
        }
      }
      return { sampleDatabases, totalStorageBytes };
    } catch {
      return { sampleDatabases: [], totalStorageBytes: null };
    }
  }

  public async dropSampleDatabases(): Promise<{
    droppedDatabases: string[];
    freedBytes: number;
    error: string | null;
  }> {
    try {
      const adapter = await this.getAdapter();
      if (!adapter.listDatabases || !adapter.dropDatabase) {
        return { droppedDatabases: [], freedBytes: 0, error: null };
      }
      const protectedLower = this.dbName.toLowerCase();
      const dbs = await adapter.listDatabases();
      const targets = dbs.filter((db) => {
        const name = String(db.name || '').trim();
        return (
          SAMPLE_DB_PATTERN.test(name) &&
          !PROTECTED_SYSTEM_DBS.has(name.toLowerCase()) &&
          name.toLowerCase() !== protectedLower
        );
      });

      const droppedDatabases: string[] = [];
      let freedBytes = 0;
      const errors: string[] = [];

      for (const target of targets) {
        const name = String(target.name).trim();
        const sizeBytes = Math.max(0, Math.round(Number(target.sizeOnDisk ?? 0)));
        try {
          const ok = await adapter.dropDatabase(name);
          if (ok) {
            droppedDatabases.push(name);
            freedBytes += sizeBytes;
          }
        } catch (err) {
          errors.push(err instanceof Error ? err.message : String(err));
        }
      }

      return {
        droppedDatabases,
        freedBytes,
        error:
          errors.length > 0
            ? 'Your MongoDB database user does not have permission to drop Atlas sample_* databases automatically. Remove them once from Atlas Data Explorer.'
            : null,
      };
    } catch {
      return {
        droppedDatabases: [],
        freedBytes: 0,
        error:
          'Unable to check Atlas sample_* databases automatically with this MongoDB user.',
      };
    }
  }

  public async close(): Promise<void> {
    if (!this.clientPromise) return;
    const promise = this.clientPromise;
    this.clientPromise = null;
    const client = await promise.catch(() => null);
    if (client) {
      await client.close().catch(() => undefined);
    }
  }
}
