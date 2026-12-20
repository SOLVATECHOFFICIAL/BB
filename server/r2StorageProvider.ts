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
  buildR2Endpoint,
  type StorageProviderKind,
} from '../src/utils/sessionStorage.ts';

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
}

export interface R2ConfigStatus {
  provider: StorageProviderKind;
  r2Configured: boolean;
  missingEnvVars: string[];
  bucketName: string | null;
  endpoint: string | null;
}

export function getR2ConfigStatus(env: NodeJS.ProcessEnv = process.env): R2ConfigStatus {
  const accountId = env.R2_ACCOUNT_ID?.trim() || '';
  const accessKeyId = env.R2_ACCESS_KEY_ID?.trim() || '';
  const secretAccessKey = env.R2_SECRET_ACCESS_KEY?.trim() || '';
  const bucketName = env.R2_BUCKET_NAME?.trim() || '';
  const endpoint = buildR2Endpoint(accountId, env.R2_ENDPOINT);
  const forcedProvider = env.R2_STORAGE_PROVIDER?.trim().toLowerCase();

  const missingEnvVars: string[] = [];
  if (!accountId && !env.R2_ENDPOINT?.trim()) missingEnvVars.push('R2_ACCOUNT_ID');
  if (!accessKeyId) missingEnvVars.push('R2_ACCESS_KEY_ID');
  if (!secretAccessKey) missingEnvVars.push('R2_SECRET_ACCESS_KEY');
  if (!bucketName) missingEnvVars.push('R2_BUCKET_NAME');

  const hasAllR2 = Boolean(endpoint && accessKeyId && secretAccessKey && bucketName);
  const provider: StorageProviderKind =
    forcedProvider === 'mock' ? 'mock' : hasAllR2 ? 'r2' : 'mock';

  return {
    provider,
    r2Configured: hasAllR2,
    missingEnvVars,
    bucketName: bucketName || null,
    endpoint: endpoint || null,
  };
}

/**
 * In-memory S3-compatible mock storage provider for safe local development & automated testing
 * before a real Cloudflare R2 bucket is provisioned. Never makes network calls.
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

  /** Test helper to simulate R2 outages or interrupted uploads without touching real buckets. */
  public injectFailure(operation: 'put' | 'get' | 'head' | 'list' | 'delete', times = 1): void {
    this.injectedFailures.set(operation, Math.max(0, times));
  }

  private maybeThrow(operation: 'put' | 'get' | 'head' | 'list' | 'delete'): void {
    const remaining = this.injectedFailures.get(operation) ?? 0;
    if (remaining > 0) {
      this.injectedFailures.set(operation, remaining - 1);
      throw new Error(`Simulated R2 ${operation} outage`);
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
 * Production S3-compatible Cloudflare R2 provider.
 * Strictly requires real R2 credentials from backend environment variables; never invents keys.
 */
export class CloudflareR2StorageProvider implements SessionStorageProvider {
  public readonly kind: StorageProviderKind = 'r2';
  public readonly configured = true;
  public readonly bucketName: string;
  private readonly client: S3Client;

  constructor(params: {
    endpoint: string;
    accessKeyId: string;
    secretAccessKey: string;
    bucketName: string;
  }) {
    this.bucketName = params.bucketName;
    this.client = new S3Client({
      region: 'auto',
      endpoint: params.endpoint,
      forcePathStyle: true,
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
    const result = await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucketName,
        Key: params.key,
        Body: params.body,
        ContentType: params.contentType || 'application/json',
        Metadata: metadata,
      })
    );
    return {
      key: params.key,
      size: params.body.length,
      etag: result.ETag || '',
      contentType: params.contentType || 'application/json',
      sha256,
      lastModified: new Date().toISOString(),
      metadata,
    };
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
      const name = (err as { name?: string })?.name;
      if (name === 'NoSuchKey' || name === 'NotFound') return null;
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
      const name = (err as { name?: string })?.name;
      if (name === 'NoSuchKey' || name === 'NotFound') return null;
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

export function createConfiguredStorageProvider(
  env: NodeJS.ProcessEnv = process.env
): SessionStorageProvider {
  const status = getR2ConfigStatus(env);
  if (status.provider === 'r2' && status.r2Configured && status.endpoint && status.bucketName) {
    return new CloudflareR2StorageProvider({
      endpoint: status.endpoint,
      accessKeyId: env.R2_ACCESS_KEY_ID!.trim(),
      secretAccessKey: env.R2_SECRET_ACCESS_KEY!.trim(),
      bucketName: status.bucketName,
    });
  }
  return new MockR2StorageProvider();
}
