import crypto from 'node:crypto';
import { Binary, MongoClient, type Collection } from 'mongodb';
import type { StorageProviderKind } from '../src/utils/sessionStorage.ts';
import type {
  SessionStorageProvider,
  StorageHealthReport,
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
const MONGO_NETWORK_COOLDOWN_MS = 10_000;
const MONGO_FAILURES_BEFORE_COOLDOWN = 2;

export function isMongoCooldownError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { isCooldownError?: unknown; message?: unknown };
  if (e.isCooldownError === true) return true;
  const msg = String(e.message || '');
  return /^MongoDB connection recently timed out/i.test(msg);
}

export function isMongoNetworkError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: unknown; code?: unknown; message?: unknown };
  const name = String(e.name || '');
  const code = String(e.code || '');
  const msg = String(e.message || '');
  return (
    /MongoNetworkTimeoutError|MongoNetworkError|MongoServerSelectionError|MongoWaitQueueTimeoutError|MongoPoolClearedError|MongoNotConnectedError|MongoClientClosedError/i.test(
      name
    ) ||
    /^(ETIMEDOUT|ECONNRESET|ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|MONGODB_TIMEOUT)$/i.test(code) ||
    /MongoNetworkTimeoutError|MongoServerSelectionError|socket timed out|connection \d+ to .+ timed out|server selection timed out|client must be connected|topology is closed|pool is closed/i.test(
      msg
    )
  );
}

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
 * - Self-heals stale TCP socket pools on `MongoNetworkTimeoutError` and cools down briefly on repeated outages.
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
  private consecutiveNetworkFailures = 0;
  private networkCooldownUntilMs = 0;
  private lastNetworkErrorMessage = '';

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

  private assertNotCoolingDown(): void {
    const now = Date.now();
    if (now < this.networkCooldownUntilMs) {
      const retryMs = Math.max(500, this.networkCooldownUntilMs - now);
      const retrySeconds = Math.max(1, Math.ceil(retryMs / 1000));
      const rootCause = this.lastNetworkErrorMessage || 'network timeout';
      const err = new Error(
        `MongoDB connection recently timed out (${rootCause}). Cooling down for ${retrySeconds}s before retrying.`
      ) as Error & {
        code: string;
        statusCode: number;
        isCooldownError: boolean;
        retryAfterMs: number;
      };
      err.name = 'MongoNetworkTimeoutError';
      err.code = 'MONGODB_TIMEOUT';
      err.statusCode = 503;
      err.isCooldownError = true;
      err.retryAfterMs = retryMs;
      throw err;
    }
    // Cooldown elapsed: allow a fresh connection probe cleanly
    if (this.networkCooldownUntilMs > 0 && now >= this.networkCooldownUntilMs) {
      this.networkCooldownUntilMs = 0;
      this.consecutiveNetworkFailures = 0;
    }
  }

  private recordSuccess(): void {
    this.consecutiveNetworkFailures = 0;
    this.networkCooldownUntilMs = 0;
    this.lastNetworkErrorMessage = '';
  }

  private resetClient(stalePromise?: Promise<MongoClient> | null): void {
    const target = stalePromise ?? this.clientPromise;
    if (!target) return;
    if (!stalePromise || this.clientPromise === stalePromise) {
      this.clientPromise = null;
    }
    void target
      .then((client) => client.close(true).catch(() => undefined))
      .catch(() => undefined);
  }

  private handleOperationError(err: unknown, activePromise?: Promise<MongoClient> | null): void {
    // CRITICAL: Never let a synthetic cooldown rejection reset the cooldown timer or wrap itself recursively.
    if (isMongoCooldownError(err)) return;
    if (!isMongoNetworkError(err)) return;
    this.resetClient(activePromise);
    this.consecutiveNetworkFailures += 1;
    const rawMsg = err instanceof Error ? err.message : String(err);
    const cleanMsg = rawMsg
      .replace(/^MongoDB connection recently timed out\s*\(|\)\.\s*Cooling down.*$/gi, '')
      .trim()
      .slice(0, 220);
    if (cleanMsg) {
      this.lastNetworkErrorMessage = cleanMsg;
    }
    if (this.consecutiveNetworkFailures >= MONGO_FAILURES_BEFORE_COOLDOWN) {
      this.networkCooldownUntilMs = Date.now() + MONGO_NETWORK_COOLDOWN_MS;
      console.warn('[mongo-storage] repeated network timeouts — resetting pool and cooling down 10s:', {
        failures: this.consecutiveNetworkFailures,
        error: this.lastNetworkErrorMessage || rawMsg,
      });
    } else {
      console.warn('[mongo-storage] network timeout — reset stale MongoClient pool for clean reconnect:', {
        error: this.lastNetworkErrorMessage || rawMsg,
      });
    }
  }

  private async getCollection(): Promise<{
    col: Collection<MongoSessionObjectDoc>;
    promise: Promise<MongoClient>;
  }> {
    this.assertNotCoolingDown();
    if (!this.clientPromise) {
      const client = new MongoClient(this.uri, {
        maxPoolSize: 10,
        minPoolSize: 0,
        maxIdleTimeMS: 60_000,
        waitQueueTimeoutMS: 30_000,
        serverSelectionTimeoutMS: 25_000,
        socketTimeoutMS: 120_000,
        connectTimeoutMS: 20_000,
        heartbeatFrequencyMS: 10_000,
        retryWrites: true,
        retryReads: true,
      });
      const promise = client.connect().catch((err) => {
        if (this.clientPromise === promise) {
          this.clientPromise = null;
        }
        void client.close(true).catch(() => undefined);
        throw err;
      });
      this.clientPromise = promise;
    }
    const activePromise = this.clientPromise;
    try {
      const connected = await activePromise;
      return {
        col: connected.db(this.dbName).collection<MongoSessionObjectDoc>(this.collectionName),
        promise: activePromise,
      };
    } catch (err) {
      this.handleOperationError(err, activePromise);
      throw err;
    }
  }

  private async getAdapter(): Promise<{
    adapter: MongoSessionCollectionAdapter;
    activePromise: Promise<MongoClient> | null;
  }> {
    if (this.injectedAdapter) {
      this.assertNotCoolingDown();
      return { adapter: this.injectedAdapter, activePromise: null };
    }
    const { col, promise } = await this.getCollection();
    return {
      activePromise: promise,
      adapter: {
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
          const connected = await promise;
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
          const connected = await promise;
          const result = await connected.db(normalized).dropDatabase();
          return Boolean(result);
        },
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
    let activePromise: Promise<MongoClient> | null = null;

    try {
      const resolved = await this.getAdapter();
      activePromise = resolved.activePromise;
      await resolved.adapter.replaceOne(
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
      this.recordSuccess();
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
      this.handleOperationError(err, activePromise);
      this.metrics?.recordFailure();
      throw err;
    }
  }

  public async getObject(key: string): Promise<StoredObjectData | null> {
    let lastErr: unknown = null;
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      let activePromise: Promise<MongoClient> | null = null;
      try {
        const resolved = await this.getAdapter();
        activePromise = resolved.activePromise;
        const doc = await resolved.adapter.findOne({ _id: key });
        this.recordSuccess();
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
        lastErr = err;
        this.handleOperationError(err, activePromise);
        if (attempt === 1 && isMongoNetworkError(err) && !isMongoCooldownError(err)) {
          await new Promise((r) => setTimeout(r, 800));
          continue;
        }
        this.metrics?.recordFailure();
        throw err;
      }
    }
    throw lastErr;
  }

  public async headObject(key: string): Promise<StoredObjectInfo | null> {
    let activePromise: Promise<MongoClient> | null = null;
    try {
      const resolved = await this.getAdapter();
      activePromise = resolved.activePromise;
      const doc = await resolved.adapter.findOne({ _id: key }, { projection: { body: 0 } });
      this.recordSuccess();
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
    } catch (err) {
      this.handleOperationError(err, activePromise);
      this.metrics?.recordFailure();
      throw err;
    }
  }

  public async listObjects(prefix: string): Promise<StoredObjectInfo[]> {
    let activePromise: Promise<MongoClient> | null = null;
    try {
      const resolved = await this.getAdapter();
      activePromise = resolved.activePromise;
      const docs = await resolved.adapter.findByPrefix(prefix);
      this.recordSuccess();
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
    } catch (err) {
      this.handleOperationError(err, activePromise);
      this.metrics?.recordFailure();
      throw err;
    }
  }

  public async deleteObject(key: string): Promise<boolean> {
    let activePromise: Promise<MongoClient> | null = null;
    try {
      const resolved = await this.getAdapter();
      activePromise = resolved.activePromise;
      const res = await resolved.adapter.deleteOne({ _id: key });
      this.recordSuccess();
      return Boolean(res.deletedCount && res.deletedCount > 0);
    } catch (err) {
      this.handleOperationError(err, activePromise);
      this.metrics?.recordFailure();
      throw err;
    }
  }

  public async deletePrefix(prefix: string): Promise<number> {
    let activePromise: Promise<MongoClient> | null = null;
    try {
      const resolved = await this.getAdapter();
      activePromise = resolved.activePromise;
      const res = await resolved.adapter.deleteByPrefix(prefix);
      this.recordSuccess();
      return Number(res.deletedCount ?? 0);
    } catch (err) {
      this.handleOperationError(err, activePromise);
      this.metrics?.recordFailure();
      throw err;
    }
  }

  public async inspectSafeCleanup(): Promise<{
    sampleDatabases: Array<{ name: string; sizeBytes: number }>;
    totalStorageBytes: number | null;
  }> {
    try {
      const { adapter } = await this.getAdapter();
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
      const { adapter } = await this.getAdapter();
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

  public async checkHealth(): Promise<StorageHealthReport> {
    const startedAt = Date.now();
    const checkedAt = new Date().toISOString();
    const base: StorageHealthReport = {
      ok: false,
      provider: this.kind,
      configured: true,
      bucketName: this.bucketName,
      latencyMs: null,
      canRead: false,
      canWrite: false,
      sessionDocsCount: null,
      errorCode: null,
      errorMessage: null,
      diagnosis: '',
      checkedAt,
    };

    const probeKey = '_healthcheck/__phantom_ping__';
    let tempClient: MongoClient | null = null;
    try {
      if (this.injectedAdapter) {
        const docs = await this.injectedAdapter.findByPrefix('sessions/');
        await this.injectedAdapter.replaceOne(
          { _id: probeKey },
          {
            _id: probeKey,
            body: new Binary(Buffer.from('ok')),
            size: 2,
            etag: '"ok"',
            contentType: 'text/plain',
            sha256: 'ok',
            lastModified: checkedAt,
          },
          { upsert: true }
        );
        await this.injectedAdapter.deleteOne({ _id: probeKey });
        this.recordSuccess();
        return {
          ...base,
          ok: true,
          latencyMs: Date.now() - startedAt,
          canRead: true,
          canWrite: true,
          sessionDocsCount: docs.length,
          diagnosis: 'MongoDB is reachable for reading and saving sessions.',
        };
      }

      // Open a dedicated short-timeout diagnostic client so cooldown or stale pooled sockets never mask reality
      tempClient = new MongoClient(this.uri, {
        maxPoolSize: 2,
        minPoolSize: 0,
        serverSelectionTimeoutMS: 6_000,
        connectTimeoutMS: 6_000,
        socketTimeoutMS: 6_000,
        retryWrites: true,
        retryReads: true,
      });
      await tempClient.connect();
      const db = tempClient.db(this.dbName);
      await db.command({ ping: 1 });
      const col = db.collection<MongoSessionObjectDoc>(this.collectionName);
      const sessionDocsCount = await col.countDocuments({ _id: /^sessions\// }).catch(() => null);
      const canRead = sessionDocsCount !== null;

      let canWrite = false;
      try {
        await col.replaceOne(
          { _id: probeKey },
          {
            body: new Binary(Buffer.from('ok')),
            size: 2,
            etag: '"ok"',
            contentType: 'text/plain',
            sha256: 'ok',
            lastModified: checkedAt,
          },
          { upsert: true }
        );
        await col.deleteOne({ _id: probeKey });
        canWrite = true;
      } catch (writeErr) {
        this.recordSuccess();
        return {
          ...base,
          ok: false,
          latencyMs: Date.now() - startedAt,
          canRead,
          canWrite: false,
          sessionDocsCount,
          errorCode: 'WRITE_FAILED',
          errorMessage: writeErr instanceof Error ? writeErr.message : String(writeErr),
          diagnosis:
            'Connected to MongoDB and could read sessions, but writing failed. Check that your database user has Read/Write access and your Atlas cluster is not full (512 MB limit).',
        };
      }

      this.recordSuccess();
      this.resetClient();
      return {
        ...base,
        ok: true,
        latencyMs: Date.now() - startedAt,
        canRead,
        canWrite,
        sessionDocsCount,
        diagnosis:
          sessionDocsCount && sessionDocsCount > 0
            ? `MongoDB is healthy. Found ${sessionDocsCount} saved session file(s) and verified saving new sessions works.`
            : 'MongoDB is healthy and ready to save and auto-reconnect new WhatsApp sessions.',
      };
    } catch (err) {
      const e = err as { code?: unknown; name?: unknown; message?: unknown };
      const rawMsg = err instanceof Error ? err.message : String(err);
      const errorCode =
        typeof e?.code === 'string' && e.code.trim()
          ? e.code.trim()
          : typeof e?.name === 'string' && e.name.trim()
            ? e.name.trim()
            : 'CONNECTION_FAILED';

      let diagnosis = 'Could not reach MongoDB right now.';
      if (/authentication failed|bad auth|unauthorized/i.test(rawMsg)) {
        diagnosis =
          'MongoDB rejected the username or password. Check MONGODB_URI on your server matches your Atlas Database User password.';
      } else if (/ENOTFOUND|querySrv|EAI_AGAIN/i.test(rawMsg)) {
        diagnosis =
          'MongoDB cluster hostname could not be resolved. Check MONGODB_URI for typos or confirm your Atlas cluster is not deleted/paused.';
      } else if (/space|quota|disk full|storage/i.test(rawMsg)) {
        diagnosis =
          'MongoDB storage appears full. Delete sample_* databases in Atlas Data Explorer or run Safe Storage Cleanup.';
      } else if (/timed out|MongoServerSelectionError|MongoNetworkTimeoutError|ECONNREFUSED|ECONNRESET/i.test(rawMsg)) {
        diagnosis =
          'Server could not reach MongoDB (connection timed out). In MongoDB Atlas: 1) Check Network Access allows 0.0.0.0/0, 2) Check your cluster is not paused, 3) Check Metrics for M0 throttling/high load.';
      }

      return {
        ...base,
        ok: false,
        latencyMs: Date.now() - startedAt,
        errorCode,
        errorMessage: rawMsg.slice(0, 300),
        diagnosis,
      };
    } finally {
      if (tempClient) {
        await tempClient.close(true).catch(() => undefined);
      }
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
