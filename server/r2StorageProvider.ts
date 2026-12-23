import crypto from 'node:crypto';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import {
  buildB2Endpoint,
  buildR2Endpoint,
  extractB2Region,
  type StorageProviderKind,
} from '../src/utils/sessionStorage.ts';
import { MongoSessionStorageProvider } from './mongoStorageProvider.ts';

export interface StoredObjectInfo {
  key: string;
  size: number;
  etag: string;
  contentType: string;
  sha256: string;
  lastModified: string;
  metadata?: Record<string, string>;
}

export interface StoredObjectData {
  body: Buffer;
  info: StoredObjectInfo;
}

export interface SessionStorageProvider {
  readonly kind: StorageProviderKind;
  readonly configured: boolean;
  readonly bucketName: string;
  putObject(params: {
    key: string;
    body: Buffer;
    contentType?: string;
    metadata?: Record<string, string>;
  }): Promise<StoredObjectInfo>;
  getObject(key: string): Promise<StoredObjectData | null>;
  headObject(key: string): Promise<StoredObjectInfo | null>;
  listObjects(prefix: string): Promise<StoredObjectInfo[]>;
  deleteObject(key: string): Promise<boolean>;
  deletePrefix(prefix: string): Promise<number>;
  inspectSafeCleanup?(): Promise<{
    sampleDatabases: Array<{ name: string; sizeBytes: number }>;
    totalStorageBytes: number | null;
  }>;
  dropSampleDatabases?(): Promise<{
    droppedDatabases: string[];
    freedBytes: number;
    error: string | null;
  }>;
  checkHealth?(): Promise<StorageHealthReport>;
}

export interface StorageHealthReport {
  ok: boolean;
  provider: StorageProviderKind;
  configured: boolean;
  bucketName: string;
  latencyMs: number | null;
  canRead: boolean;
  canWrite: boolean;
  sessionDocsCount: number | null;
  errorCode: string | null;
  errorMessage: string | null;
  diagnosis: string;
  checkedAt: string;
}

export interface StorageConfigStatus {
  provider: StorageProviderKind;
  configured: boolean;
  mongoConfigured?: boolean;
  b2Configured: boolean;
  r2Configured: boolean;
  missingEnvVars: string[];
  bucketName: string | null;
  endpoint: string | null;
  region: string | null;
  isProduction: boolean;
  productionError: string | null;
}

export type R2ConfigStatus = StorageConfigStatus;

const storageMetrics = {
  uploads: 0,
  downloads: 0,
  failures: 0,
  lastSuccessAt: null as string | null,
  lastErrorAt: null as string | null,
};

export function getStorageMetrics() {
  return { ...storageMetrics };
}

function resolveB2Credentials(env: NodeJS.ProcessEnv) {
  const explicitEndpoint = env.B2_ENDPOINT?.trim() || '';
  const explicitRegion = env.B2_REGION?.trim() || '';
  const region = explicitRegion || extractB2Region(explicitEndpoint);
  const endpoint = buildB2Endpoint(region, explicitEndpoint);
  const accessKeyId = (env.B2_KEY_ID || env.B2_APPLICATION_KEY_ID || env.B2_ACCESS_KEY_ID || '').trim();
  const secretAccessKey = (env.B2_APPLICATION_KEY || env.B2_SECRET_ACCESS_KEY || '').trim();
  const bucketName = (env.B2_BUCKET_NAME || env.B2_BUCKET || '').trim();

  const missing: string[] = [];
  if (!endpoint) missing.push('B2_ENDPOINT (or B2_REGION)');
  if (!accessKeyId) missing.push('B2_KEY_ID');
  if (!secretAccessKey) missing.push('B2_APPLICATION_KEY');
  if (!bucketName) missing.push('B2_BUCKET_NAME');

  return {
    endpoint,
    region: region || 'us-west-004',
    accessKeyId,
    secretAccessKey,
    bucketName,
    hasAll: Boolean(endpoint && accessKeyId && secretAccessKey && bucketName),
    missing,
  };
}

function resolveR2Credentials(env: NodeJS.ProcessEnv) {
  const accountId = env.R2_ACCOUNT_ID?.trim() || '';
  const endpoint = buildR2Endpoint(accountId, env.R2_ENDPOINT);
  const accessKeyId = env.R2_ACCESS_KEY_ID?.trim() || '';
  const secretAccessKey = env.R2_SECRET_ACCESS_KEY?.trim() || '';
  const bucketName = env.R2_BUCKET_NAME?.trim() || '';

  const missing: string[] = [];
  if (!accountId && !env.R2_ENDPOINT?.trim()) missing.push('R2_ACCOUNT_ID');
  if (!accessKeyId) missing.push('R2_ACCESS_KEY_ID');
  if (!secretAccessKey) missing.push('R2_SECRET_ACCESS_KEY');
  if (!bucketName) missing.push('R2_BUCKET_NAME');

  return {
    endpoint,
    region: 'auto',
    accessKeyId,
    secretAccessKey,
    bucketName,
    hasAll: Boolean(endpoint && accessKeyId && secretAccessKey && bucketName),
    missing,
  };
}

function resolveMongoConfig(env: NodeJS.ProcessEnv) {
  const uri = (env.MONGODB_URI || '').trim();
  const dbName = (env.MONGODB_DB_NAME || 'phantom_sessions').trim() || 'phantom_sessions';
  const collectionName = (env.MONGODB_COLLECTION || 'session_objects').trim() || 'session_objects';
  const missing: string[] = [];
  if (!uri) missing.push('MONGODB_URI');
  return {
    uri,
    dbName,
    collectionName,
    bucketName: `${dbName}.${collectionName}`,
    hasAll: Boolean(uri && /^mongodb(\+srv)?:\/\//i.test(uri)),
    missing,
  };
}

/**
 * Resolves the active session backup storage configuration.
 * Priority: MongoDB (`MONGODB_URI`, always preferred once set so legacy B2/R2 vars are ignored)
 * -> Explicit `STORAGE_PROVIDER` -> Backblaze B2 (`B2_*`) -> Cloudflare R2 (`R2_*`) -> mock (non-production only).
 * In production (`NODE_ENV === 'production'`), mock storage is strictly disallowed and
 * missing/misconfigured permanent storage fails closed.
 */
export function getStorageConfigStatus(env: NodeJS.ProcessEnv = process.env): StorageConfigStatus {
  const isProduction = env.NODE_ENV === 'production';
  const forcedRaw = (env.STORAGE_PROVIDER || env.R2_STORAGE_PROVIDER || '').trim().toLowerCase();
  const forcedProvider: StorageProviderKind | null =
    forcedRaw === 'mongodb' || forcedRaw === 'b2' || forcedRaw === 'r2' || forcedRaw === 'mock'
      ? forcedRaw
      : null;

  const mongo = resolveMongoConfig(env);
  const b2 = resolveB2Credentials(env);
  const r2 = resolveR2Credentials(env);

  // Whenever MONGODB_URI is validly configured, always use MongoDB and ignore any leftover B2/R2 settings
  if (mongo.hasAll && (isProduction || forcedProvider !== 'mock')) {
    return {
      provider: 'mongodb',
      configured: true,
      mongoConfigured: true,
      b2Configured: b2.hasAll,
      r2Configured: r2.hasAll,
      missingEnvVars: [],
      bucketName: mongo.bucketName,
      endpoint: null,
      region: 'atlas',
      isProduction,
      productionError: null,
    };
  }

  if (forcedProvider === 'mongodb') {
    const productionError = !mongo.hasAll
      ? mongo.uri
        ? 'MONGODB_URI must start with mongodb:// or mongodb+srv://.'
        : 'MongoDB storage is required but missing environment variable: MONGODB_URI.'
      : null;
    return {
      provider: 'mongodb',
      configured: mongo.hasAll,
      mongoConfigured: mongo.hasAll,
      b2Configured: b2.hasAll,
      r2Configured: r2.hasAll,
      missingEnvVars: mongo.hasAll ? [] : mongo.missing.length ? mongo.missing : ['MONGODB_URI'],
      bucketName: mongo.bucketName,
      endpoint: null,
      region: 'atlas',
      isProduction,
      productionError,
    };
  }

  if (forcedProvider === 'b2') {
    const productionError = !b2.hasAll
      ? `Backblaze B2 storage is required but missing environment variables: ${b2.missing.join(', ')}.`
      : null;
    return {
      provider: 'b2',
      configured: b2.hasAll,
      mongoConfigured: mongo.hasAll,
      b2Configured: b2.hasAll,
      r2Configured: r2.hasAll,
      missingEnvVars: b2.missing,
      bucketName: b2.bucketName || null,
      endpoint: b2.endpoint || null,
      region: b2.endpoint ? b2.region : null,
      isProduction,
      productionError,
    };
  }

  if (forcedProvider === 'r2') {
    const productionError = !r2.hasAll
      ? `Cloudflare R2 storage is required but missing environment variables: ${r2.missing.join(', ')}.`
      : null;
    return {
      provider: 'r2',
      configured: r2.hasAll,
      mongoConfigured: mongo.hasAll,
      b2Configured: b2.hasAll,
      r2Configured: r2.hasAll,
      missingEnvVars: r2.missing,
      bucketName: r2.bucketName || null,
      endpoint: r2.endpoint || null,
      region: r2.endpoint ? 'auto' : null,
      isProduction,
      productionError,
    };
  }

  if (forcedProvider === 'mock') {
    if (isProduction) {
      return {
        provider: 'b2',
        configured: false,
        mongoConfigured: mongo.hasAll,
        b2Configured: b2.hasAll,
        r2Configured: r2.hasAll,
        missingEnvVars: b2.missing,
        bucketName: null,
        endpoint: null,
        region: null,
        isProduction,
        productionError:
          'Mock session storage is forbidden in production. Configure MONGODB_URI, Backblaze B2 (B2_*), or Cloudflare R2 (R2_*) credentials.',
      };
    }
    return {
      provider: 'mock',
      configured: true,
      mongoConfigured: mongo.hasAll,
      b2Configured: b2.hasAll,
      r2Configured: r2.hasAll,
      missingEnvVars: b2.missing,
      bucketName: 'phantom-sessions-mock',
      endpoint: null,
      region: null,
      isProduction,
      productionError: null,
    };
  }

  // Auto-detect: prefer MongoDB when MONGODB_URI is set (cardless, no B2 Class B cap)
  if (mongo.hasAll) {
    return {
      provider: 'mongodb',
      configured: true,
      mongoConfigured: true,
      b2Configured: b2.hasAll,
      r2Configured: r2.hasAll,
      missingEnvVars: [],
      bucketName: mongo.bucketName,
      endpoint: null,
      region: 'atlas',
      isProduction,
      productionError: null,
    };
  }

  // Fallback: prefer Backblaze B2, keep R2 for backward compatibility
  if (b2.hasAll) {
    return {
      provider: 'b2',
      configured: true,
      mongoConfigured: false,
      b2Configured: true,
      r2Configured: r2.hasAll,
      missingEnvVars: [],
      bucketName: b2.bucketName,
      endpoint: b2.endpoint,
      region: b2.region,
      isProduction,
      productionError: null,
    };
  }

  if (r2.hasAll) {
    return {
      provider: 'r2',
      configured: true,
      mongoConfigured: false,
      b2Configured: false,
      r2Configured: true,
      missingEnvVars: [],
      bucketName: r2.bucketName,
      endpoint: r2.endpoint,
      region: 'auto',
      isProduction,
      productionError: null,
    };
  }

  // No permanent storage provider configured
  const missingEnvVars = b2.missing;
  if (isProduction) {
    return {
      provider: 'b2',
      configured: false,
      mongoConfigured: false,
      b2Configured: false,
      r2Configured: false,
      missingEnvVars,
      bucketName: null,
      endpoint: null,
      region: null,
      isProduction,
      productionError: `Permanent session storage is not configured in production. Set MONGODB_URI (MongoDB Atlas free tier), Backblaze B2 variables (${missingEnvVars.join(', ')}), or R2 variables.`,
    };
  }

  return {
    provider: 'mock',
    configured: false,
    mongoConfigured: false,
    b2Configured: false,
    r2Configured: false,
    missingEnvVars,
    bucketName: null,
    endpoint: null,
    region: null,
    isProduction,
    productionError: null,
  };
}

/** Backward-compatible alias for existing callers and tests. */
export function getR2ConfigStatus(env: NodeJS.ProcessEnv = process.env): R2ConfigStatus {
  return getStorageConfigStatus(env);
}

/**
 * In-memory S3-compatible mock storage provider for safe local development & automated testing.
 * Never used in production and never makes network calls.
 */
export class MockR2StorageProvider implements SessionStorageProvider {
  public readonly kind: StorageProviderKind = 'mock';
  public readonly configured = true;
  public readonly bucketName: string;
  private readonly store = new Map<string, { body: Buffer; info: StoredObjectInfo }>();
  private injectedFailures = new Map<string, number>();

  constructor(bucketName = 'phantom-sessions-mock') {
    this.bucketName = bucketName;
  }

  /** Test helper to simulate storage outages or interrupted uploads without touching real buckets. */
  public injectFailure(operation: 'put' | 'get' | 'head' | 'list' | 'delete', times = 1): void {
    this.injectedFailures.set(operation, Math.max(0, times));
  }

  private maybeThrow(operation: 'put' | 'get' | 'head' | 'list' | 'delete'): void {
    const remaining = this.injectedFailures.get(operation) ?? 0;
    if (remaining > 0) {
      this.injectedFailures.set(operation, remaining - 1);
      throw new Error(`Simulated storage ${operation} outage`);
    }
  }

  public async putObject(params: {
    key: string;
    body: Buffer;
    contentType?: string;
    metadata?: Record<string, string>;
  }): Promise<StoredObjectInfo> {
    this.maybeThrow('put');
    const copy = Buffer.from(params.body);
    const sha256 = crypto.createHash('sha256').update(copy).digest('hex');
    const info: StoredObjectInfo = {
      key: params.key,
      size: copy.length,
      etag: `"${crypto.createHash('md5').update(copy).digest('hex')}"`,
      contentType: params.contentType || 'application/json',
      sha256,
      lastModified: new Date().toISOString(),
      metadata: params.metadata ? { ...params.metadata } : undefined,
    };
    this.store.set(params.key, { body: copy, info });
    return { ...info };
  }

  public async getObject(key: string): Promise<StoredObjectData | null> {
    this.maybeThrow('get');
    const entry = this.store.get(key);
    if (!entry) return null;
    return { body: Buffer.from(entry.body), info: { ...entry.info } };
  }

  public async headObject(key: string): Promise<StoredObjectInfo | null> {
    this.maybeThrow('head');
    const entry = this.store.get(key);
    return entry ? { ...entry.info } : null;
  }

  public async listObjects(prefix: string): Promise<StoredObjectInfo[]> {
    this.maybeThrow('list');
    const results: StoredObjectInfo[] = [];
    for (const [k, entry] of this.store.entries()) {
      if (k.startsWith(prefix)) {
        results.push({ ...entry.info });
      }
    }
    return results.sort((a, b) => a.key.localeCompare(b.key));
  }

  public async deleteObject(key: string): Promise<boolean> {
    this.maybeThrow('delete');
    return this.store.delete(key);
  }

  public async deletePrefix(prefix: string): Promise<number> {
    this.maybeThrow('delete');
    let removed = 0;
    for (const k of Array.from(this.store.keys())) {
      if (k.startsWith(prefix)) {
        this.store.delete(k);
        removed += 1;
      }
    }
    return removed;
  }
}

/**
 * Fail-closed provider returned in production when neither Backblaze B2 nor R2
 * is properly configured. Prevents silent fallback to ephemeral disk or mock memory.
 */
export class UnconfiguredProductionStorageProvider implements SessionStorageProvider {
  public readonly kind: StorageProviderKind;
  public readonly configured = false;
  public readonly bucketName = '';
  public readonly reason: string;

  constructor(kind: StorageProviderKind, reason: string) {
    this.kind = kind;
    this.reason = reason;
  }

  private fail(): never {
    throw new Error(this.reason);
  }

  public async putObject(_params: {
    key: string;
    body: Buffer;
    contentType?: string;
    metadata?: Record<string, string>;
  }): Promise<StoredObjectInfo> {
    return this.fail();
  }

  public async getObject(_key: string): Promise<StoredObjectData | null> {
    return this.fail();
  }

  public async headObject(_key: string): Promise<StoredObjectInfo | null> {
    return this.fail();
  }

  public async listObjects(_prefix: string): Promise<StoredObjectInfo[]> {
    return this.fail();
  }

  public async deleteObject(_key: string): Promise<boolean> {
    return this.fail();
  }

  public async deletePrefix(_prefix: string): Promise<number> {
    return this.fail();
  }
}

/**
 * Production S3-compatible object storage provider supporting both Backblaze B2
 * and Cloudflare R2. Disables AWS SDK v3 optional CRC32 checksum headers by default
 * for maximum compatibility with Backblaze B2 S3-compatible endpoints.
 */
export class S3SessionStorageProvider implements SessionStorageProvider {
  public readonly kind: StorageProviderKind;
  public readonly configured = true;
  public readonly bucketName: string;
  public readonly region: string;
  private readonly client: S3Client;

  constructor(params: {
    kind?: 'b2' | 'r2';
    region?: string;
    endpoint: string;
    accessKeyId: string;
    secretAccessKey: string;
    bucketName: string;
  }) {
    this.kind = params.kind ?? 'r2';
    this.region = params.region || (this.kind === 'b2' ? extractB2Region(params.endpoint) || 'us-west-004' : 'auto');
    this.bucketName = params.bucketName;
    this.client = new S3Client({
      region: this.region,
      endpoint: params.endpoint,
      forcePathStyle: true,
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
      credentials: {
        accessKeyId: params.accessKeyId,
        secretAccessKey: params.secretAccessKey,
      },
    });
  }

  public async putObject(params: {
    key: string;
    body: Buffer;
    contentType?: string;
    metadata?: Record<string, string>;
  }): Promise<StoredObjectInfo> {
    const sha256 = crypto.createHash('sha256').update(params.body).digest('hex');
    const metadata = { ...(params.metadata ?? {}), 'x-phantom-sha256': sha256 };
    try {
      const result = await this.client.send(
        new PutObjectCommand({
          Bucket: this.bucketName,
          Key: params.key,
          Body: params.body,
          ContentType: params.contentType || 'application/json',
          Metadata: metadata,
        })
      );
      storageMetrics.uploads += 1;
      storageMetrics.lastSuccessAt = new Date().toISOString();
      return {
        key: params.key,
        size: params.body.length,
        etag: result.ETag || '',
        contentType: params.contentType || 'application/json',
        sha256,
        lastModified: new Date().toISOString(),
        metadata,
      };
    } catch (err) {
      storageMetrics.failures += 1;
      storageMetrics.lastErrorAt = new Date().toISOString();
      throw err;
    }
  }

  public async getObject(key: string): Promise<StoredObjectData | null> {
    try {
      const result = await this.client.send(
        new GetObjectCommand({ Bucket: this.bucketName, Key: key })
      );
      if (!result.Body) return null;
      const bytes = await result.Body.transformToByteArray();
      const body = Buffer.from(bytes);
      const sha256 = crypto.createHash('sha256').update(body).digest('hex');
      storageMetrics.downloads += 1;
      storageMetrics.lastSuccessAt = new Date().toISOString();
      return {
        body,
        info: {
          key,
          size: body.length,
          etag: result.ETag || '',
          contentType: result.ContentType || 'application/json',
          sha256,
          lastModified: result.LastModified?.toISOString() || new Date().toISOString(),
          metadata: result.Metadata,
        },
      };
    } catch (err) {
      const s3Err = err as { name?: string; $metadata?: { httpStatusCode?: number } };
      if (
        s3Err?.name === 'NoSuchKey' ||
        s3Err?.name === 'NotFound' ||
        s3Err?.$metadata?.httpStatusCode === 404
      ) {
        return null;
      }
      storageMetrics.failures += 1;
      storageMetrics.lastErrorAt = new Date().toISOString();
      throw err;
    }
  }

  public async headObject(key: string): Promise<StoredObjectInfo | null> {
    try {
      const result = await this.client.send(
        new HeadObjectCommand({ Bucket: this.bucketName, Key: key })
      );
      return {
        key,
        size: Number(result.ContentLength ?? 0),
        etag: result.ETag || '',
        contentType: result.ContentType || 'application/json',
        sha256: result.Metadata?.['x-phantom-sha256'] || '',
        lastModified: result.LastModified?.toISOString() || new Date().toISOString(),
        metadata: result.Metadata,
      };
    } catch (err) {
      const s3Err = err as { name?: string; $metadata?: { httpStatusCode?: number } };
      if (
        s3Err?.name === 'NoSuchKey' ||
        s3Err?.name === 'NotFound' ||
        s3Err?.$metadata?.httpStatusCode === 404
      ) {
        return null;
      }
      throw err;
    }
  }

  public async listObjects(prefix: string): Promise<StoredObjectInfo[]> {
    const out: StoredObjectInfo[] = [];
    let continuationToken: string | undefined;
    do {
      const result = await this.client.send(
        new ListObjectsV2Command({
          Bucket: this.bucketName,
          Prefix: prefix,
          ContinuationToken: continuationToken,
        })
      );
      for (const obj of result.Contents ?? []) {
        if (!obj.Key) continue;
        out.push({
          key: obj.Key,
          size: Number(obj.Size ?? 0),
          etag: obj.ETag || '',
          contentType: 'application/json',
          sha256: '',
          lastModified: obj.LastModified?.toISOString() || new Date().toISOString(),
        });
      }
      continuationToken = result.IsTruncated ? result.NextContinuationToken : undefined;
    } while (continuationToken);
    return out.sort((a, b) => a.key.localeCompare(b.key));
  }

  public async deleteObject(key: string): Promise<boolean> {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucketName, Key: key }));
    return true;
  }

  public async deletePrefix(prefix: string): Promise<number> {
    const items = await this.listObjects(prefix);
    for (const item of items) {
      await this.deleteObject(item.key);
    }
    return items.length;
  }
}

/** Backward-compatible export alias for Cloudflare R2 callers. */
export { S3SessionStorageProvider as CloudflareR2StorageProvider };

export function createConfiguredStorageProvider(
  env: NodeJS.ProcessEnv = process.env
): SessionStorageProvider {
  const status = getStorageConfigStatus(env);

  if (status.provider === 'mongodb' && status.mongoConfigured) {
    const mongo = resolveMongoConfig(env);
    return new MongoSessionStorageProvider({
      uri: mongo.uri,
      dbName: mongo.dbName,
      collectionName: mongo.collectionName,
      metrics: {
        recordUpload: () => {
          storageMetrics.uploads += 1;
          storageMetrics.lastSuccessAt = new Date().toISOString();
        },
        recordDownload: () => {
          storageMetrics.downloads += 1;
          storageMetrics.lastSuccessAt = new Date().toISOString();
        },
        recordFailure: () => {
          storageMetrics.failures += 1;
          storageMetrics.lastErrorAt = new Date().toISOString();
        },
      },
    });
  }

  if (status.provider === 'b2' && status.b2Configured && status.endpoint && status.bucketName) {
    const b2 = resolveB2Credentials(env);
    return new S3SessionStorageProvider({
      kind: 'b2',
      region: b2.region,
      endpoint: b2.endpoint,
      accessKeyId: b2.accessKeyId,
      secretAccessKey: b2.secretAccessKey,
      bucketName: b2.bucketName,
    });
  }

  if (status.provider === 'r2' && status.r2Configured && status.endpoint && status.bucketName) {
    const r2 = resolveR2Credentials(env);
    return new S3SessionStorageProvider({
      kind: 'r2',
      region: 'auto',
      endpoint: r2.endpoint,
      accessKeyId: r2.accessKeyId,
      secretAccessKey: r2.secretAccessKey,
      bucketName: r2.bucketName,
    });
  }

  if (status.isProduction) {
    return new UnconfiguredProductionStorageProvider(
      status.provider,
      status.productionError ||
        'Permanent session storage is not configured in production. Set MONGODB_URI, Backblaze B2 (B2_*), or R2 (R2_*) environment variables.'
    );
  }

  return new MockR2StorageProvider();
}
