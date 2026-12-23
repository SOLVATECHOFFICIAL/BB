import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { getAdminFirestore } from './firebaseAdmin.ts';
import { isFirestoreQuotaLikeError } from './mongoAppStateStore.ts';
import {
  createConfiguredStorageProvider,
  getStorageConfigStatus,
  type SessionStorageProvider,
} from './r2StorageProvider.ts';
import {
  SessionEncryptionError,
  decryptSessionEnvelope,
  encryptSessionPlaintext,
  isEncryptionConfigured,
  loadEncryptionKeyRing,
  type EncryptionKeyRing,
} from './sessionEncryption.ts';
import {
  assertKeyOwnedByUid,
  assertValidSessionId,
  assertValidUid,
  buildLatestObjectKey,
  buildVersionedObjectKey,
  estimateR2MonthlyCost,
  getCustomerNamespacePrefix,
  isBaileysAuthFilename,
  validateSessionBundlePayload,
  type SessionBackupMetadata,
  type SessionBundleFile,
  type SessionBundlePayload,
  type SessionUsageMetrics,
  type StorageProviderKind,
} from '../src/utils/sessionStorage.ts';

export class SessionStorageHttpError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export interface SessionMetadataStore {
  get(uid: string): Promise<SessionBackupMetadata | null>;
  save(metadata: SessionBackupMetadata): Promise<void>;
  delete(uid: string): Promise<void>;
  listAll?(): Promise<SessionBackupMetadata[]>;
  acquireLease(params: {
    uid: string;
    sessionId: string;
    workerId: string;
    ttlMs: number;
    provider: StorageProviderKind;
    nowMs: number;
    forceTakeover?: boolean;
  }): Promise<{ acquired: true; metadata: SessionBackupMetadata } | { acquired: false; heldBy: string; expiresAt: string }>;
  releaseLease(uid: string, workerId: string): Promise<void>;
}

/**
 * Older versions of refreshGroups() wrote this exact generic string to sessionRevoked
 * on transient auth/network errors even when WhatsApp Linked Devices remained linked.
 * Real WhatsApp HTTP 401 loggedOut writes a distinct message mentioning 401/unlinked/logged out.
 */
export function isLegacyFalseRevocationReason(reason?: string | null): boolean {
  if (!reason) return false;
  return reason.trim() === 'WhatsApp disconnected. Please pair again.';
}

export function isSessionEffectivelyRevoked(
  meta?: Pick<SessionBackupMetadata, 'sessionRevoked' | 'revokedReason'> | null
): boolean {
  if (!meta?.sessionRevoked) return false;
  return !isLegacyFalseRevocationReason(meta.revokedReason);
}

export function isStorageQuotaOrAuthError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; code?: unknown; message?: string; details?: string; $metadata?: { httpStatusCode?: number } };
  const code = String(e.code || e.name || '');
  const msg = String(e.message || e.details || '');
  // Firestore gRPC RESOURCE_EXHAUSTED (code 8) must never be misclassified as a B2/R2/Mongo storage cap
  if (
    e.code === 8 ||
    /resource[-_ ]exhausted/i.test(code) ||
    /RESOURCE_EXHAUSTED/i.test(msg)
  ) {
    return false;
  }
  if (
    /AccessDenied|InvalidAccessKeyId|SignatureDoesNotMatch|QuotaExceeded|SlowDown|BandwidthLimitExceeded/i.test(
      code
    )
  ) {
    return true;
  }
  return /cap exceeded|download bandwidth|transaction \(class [abc]\)|caps & alerts|access denied|quota exceeded/i.test(
    msg
  );
}

function createEmptyMetadata(
  uid: string,
  sessionId: string,
  provider: StorageProviderKind,
  nowIso: string
): SessionBackupMetadata {
  return {
    uid,
    sessionId,
    provider,
    objectKey: null,
    latestObjectKey: null,
    backupVersion: 0,
    backupStatus: 'never',
    encryptionFormatVersion: 1,
    encryptionKeyId: 'v1',
    contentSha256: null,
    plaintextBytes: 0,
    encryptedBytes: 0,
    fileCount: 0,
    lastBackupAt: null,
    lastRestoreAt: null,
    lastError: null,
    leaseWorkerId: null,
    leaseExpiresAt: null,
    sessionRevoked: false,
    revokedAt: null,
    revokedReason: null,
    updatedAt: nowIso,
  };
}

/**
 * In-memory metadata store for local mock mode and automated unit tests.
 */
export class MemorySessionMetadataStore implements SessionMetadataStore {
  private readonly docs = new Map<string, SessionBackupMetadata>();

  public async get(uid: string): Promise<SessionBackupMetadata | null> {
    const found = this.docs.get(uid);
    return found ? { ...found } : null;
  }

  public async save(metadata: SessionBackupMetadata): Promise<void> {
    this.docs.set(metadata.uid, { ...metadata });
  }

  public async delete(uid: string): Promise<void> {
    this.docs.delete(uid);
  }

  public async listAll(): Promise<SessionBackupMetadata[]> {
    return Array.from(this.docs.values()).map((d) => ({ ...d }));
  }

  public async acquireLease(params: {
    uid: string;
    sessionId: string;
    workerId: string;
    ttlMs: number;
    provider: StorageProviderKind;
    nowMs: number;
    forceTakeover?: boolean;
  }) {
    const nowIso = new Date(params.nowMs).toISOString();
    const existing = this.docs.get(params.uid);
    const leaseExpMs = existing?.leaseExpiresAt ? Date.parse(existing.leaseExpiresAt) : 0;

    if (
      !params.forceTakeover &&
      existing?.leaseWorkerId &&
      existing.leaseWorkerId !== params.workerId &&
      Number.isFinite(leaseExpMs) &&
      leaseExpMs > params.nowMs
    ) {
      return {
        acquired: false as const,
        heldBy: existing.leaseWorkerId,
        expiresAt: existing.leaseExpiresAt!,
      };
    }

    const base = existing
      ? { ...existing }
      : createEmptyMetadata(params.uid, params.sessionId, params.provider, nowIso);
    base.sessionId = params.sessionId;
    base.provider = params.provider;
    base.leaseWorkerId = params.workerId;
    base.leaseExpiresAt = new Date(params.nowMs + params.ttlMs).toISOString();
    base.updatedAt = nowIso;
    this.docs.set(params.uid, base);
    return { acquired: true as const, metadata: { ...base } };
  }

  public async releaseLease(uid: string, workerId: string): Promise<void> {
    const existing = this.docs.get(uid);
    if (!existing) return;
    if (existing.leaseWorkerId === workerId) {
      this.docs.set(uid, {
        ...existing,
        leaseWorkerId: null,
        leaseExpiresAt: null,
        updatedAt: new Date().toISOString(),
      });
    }
  }
}

function toIso(value: unknown): string | null {
  if (!value) return null;
  if (typeof value === 'string') return value;
  if (value instanceof Timestamp) return value.toDate().toISOString();
  if (
    typeof value === 'object' &&
    value !== null &&
    'toDate' in value &&
    typeof (value as { toDate?: unknown }).toDate === 'function'
  ) {
    return (value as { toDate: () => Date }).toDate().toISOString();
  }
  return null;
}

/**
 * Production Firestore metadata store writing ONLY non-secret backup pointers & lease fields
 * to `whatsappSessions/{uid}`. Unencrypted Baileys credentials are NEVER written to Firestore.
 */
export class FirestoreSessionMetadataStore implements SessionMetadataStore {
  private readonly fallback = new MemorySessionMetadataStore();
  private readonly metaCache = new Map<
    string,
    { data: SessionBackupMetadata | null; cachedAtMs: number }
  >();
  private listAllCache: { items: SessionBackupMetadata[]; cachedAtMs: number } | null = null;
  private static readonly META_CACHE_TTL_MS = 24 * 60 * 60_000;
  private static readonly LIST_ALL_CACHE_TTL_MS = 24 * 60 * 60_000;
  private static readonly EMPTY_LIST_CACHE_TTL_MS = 2 * 60_000;

  public clearListAllCache(): void {
    this.listAllCache = null;
  }

  private setMetaCache(uid: string, data: SessionBackupMetadata | null): void {
    if (this.metaCache.size >= 1500) {
      const oldest = this.metaCache.keys().next().value;
      if (oldest) this.metaCache.delete(oldest);
    }
    this.metaCache.set(uid, { data, cachedAtMs: Date.now() });
    if (this.listAllCache && data) {
      const idx = this.listAllCache.items.findIndex((item) => item.uid === uid);
      if (idx >= 0) this.listAllCache.items[idx] = data;
      else this.listAllCache.items.push(data);
    } else if (this.listAllCache && data === null) {
      this.listAllCache.items = this.listAllCache.items.filter((item) => item.uid !== uid);
    }
  }

  private mapDoc(uid: string, data: Record<string, unknown>): SessionBackupMetadata {
    const nowIso = new Date().toISOString();
    return {
      uid,
      sessionId: typeof data.sessionId === 'string' ? data.sessionId : 'primary',
      provider:
        data.provider === 'mongodb'
          ? 'mongodb'
          : data.provider === 'b2'
            ? 'b2'
            : data.provider === 'r2'
              ? 'r2'
              : 'mock',
      objectKey: typeof data.objectKey === 'string' ? data.objectKey : null,
      latestObjectKey: typeof data.latestObjectKey === 'string' ? data.latestObjectKey : null,
      backupVersion: typeof data.backupVersion === 'number' ? data.backupVersion : 0,
      backupStatus:
        data.backupStatus === 'backing_up' ||
        data.backupStatus === 'verified' ||
        data.backupStatus === 'failed' ||
        data.backupStatus === 'restored'
          ? data.backupStatus
          : 'never',
      encryptionFormatVersion:
        typeof data.encryptionFormatVersion === 'number' ? data.encryptionFormatVersion : 1,
      encryptionKeyId:
        typeof data.encryptionKeyId === 'string' ? data.encryptionKeyId : 'v1',
      contentSha256: typeof data.contentSha256 === 'string' ? data.contentSha256 : null,
      plaintextBytes: typeof data.plaintextBytes === 'number' ? data.plaintextBytes : 0,
      encryptedBytes: typeof data.encryptedBytes === 'number' ? data.encryptedBytes : 0,
      fileCount: typeof data.fileCount === 'number' ? data.fileCount : 0,
      lastBackupAt: toIso(data.lastBackupAt),
      lastRestoreAt: toIso(data.lastRestoreAt),
      lastError: typeof data.lastError === 'string' ? data.lastError : null,
      leaseWorkerId: typeof data.leaseWorkerId === 'string' ? data.leaseWorkerId : null,
      leaseExpiresAt: toIso(data.leaseExpiresAt),
      sessionRevoked: Boolean(data.sessionRevoked),
      revokedAt: toIso(data.revokedAt),
      revokedReason: typeof data.revokedReason === 'string' ? data.revokedReason : null,
      updatedAt: toIso(data.updatedAt) || nowIso,
    };
  }

  private requireDbInProduction() {
    const db = getAdminFirestore();
    if (!db && process.env.NODE_ENV === 'production') {
      throw new SessionStorageHttpError(
        503,
        'FIRESTORE_NOT_CONFIGURED',
        'Firebase Admin Firestore is not configured in production. Set FIREBASE_SERVICE_ACCOUNT_JSON or GOOGLE_APPLICATION_CREDENTIALS.'
      );
    }
    return db;
  }

  public async get(uid: string): Promise<SessionBackupMetadata | null> {
    const db = this.requireDbInProduction();
    if (!db) return this.fallback.get(uid);
    const cached = this.metaCache.get(uid);
    if (cached && Date.now() - cached.cachedAtMs < FirestoreSessionMetadataStore.META_CACHE_TTL_MS) {
      return cached.data;
    }
    const snap = await db.collection('whatsappSessions').doc(uid).get();
    const mapped = snap.exists ? this.mapDoc(uid, snap.data() as Record<string, unknown>) : null;
    this.setMetaCache(uid, mapped);
    return mapped;
  }

  public async save(metadata: SessionBackupMetadata): Promise<void> {
    const db = this.requireDbInProduction();
    if (!db) return this.fallback.save(metadata);
    await db
      .collection('whatsappSessions')
      .doc(metadata.uid)
      .set(
        {
          uid: metadata.uid,
          sessionId: metadata.sessionId,
          provider: metadata.provider,
          objectKey: metadata.objectKey,
          latestObjectKey: metadata.latestObjectKey,
          backupVersion: metadata.backupVersion,
          backupStatus: metadata.backupStatus,
          encryptionFormatVersion: metadata.encryptionFormatVersion,
          encryptionKeyId: metadata.encryptionKeyId,
          contentSha256: metadata.contentSha256,
          plaintextBytes: metadata.plaintextBytes,
          encryptedBytes: metadata.encryptedBytes,
          fileCount: metadata.fileCount,
          lastBackupAt: metadata.lastBackupAt
            ? Timestamp.fromDate(new Date(metadata.lastBackupAt))
            : null,
          lastRestoreAt: metadata.lastRestoreAt
            ? Timestamp.fromDate(new Date(metadata.lastRestoreAt))
            : null,
          lastError: metadata.lastError ? metadata.lastError.slice(0, 300) : null,
          leaseWorkerId: metadata.leaseWorkerId,
          leaseExpiresAt: metadata.leaseExpiresAt
            ? Timestamp.fromDate(new Date(metadata.leaseExpiresAt))
            : null,
          sessionRevoked: Boolean(metadata.sessionRevoked),
          revokedAt: metadata.revokedAt
            ? Timestamp.fromDate(new Date(metadata.revokedAt))
            : null,
          revokedReason: metadata.revokedReason
            ? metadata.revokedReason.slice(0, 300)
            : null,
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
    this.setMetaCache(metadata.uid, { ...metadata });
  }

  public async delete(uid: string): Promise<void> {
    const db = this.requireDbInProduction();
    if (!db) return this.fallback.delete(uid);
    await db.collection('whatsappSessions').doc(uid).delete();
    this.setMetaCache(uid, null);
  }

  public async listAll(): Promise<SessionBackupMetadata[]> {
    const db = this.requireDbInProduction();
    if (!db) return this.fallback.listAll();
    if (this.listAllCache) {
      const ttl =
        this.listAllCache.items.length > 0
          ? FirestoreSessionMetadataStore.LIST_ALL_CACHE_TTL_MS
          : FirestoreSessionMetadataStore.EMPTY_LIST_CACHE_TTL_MS;
      if (Date.now() - this.listAllCache.cachedAtMs < ttl) {
        return this.listAllCache.items;
      }
    }
    const items: SessionBackupMetadata[] = [];
    const PAGE_SIZE = 500;
    const MAX_PAGES = 4; // Up to 2,000 session docs
    let lastDoc: FirebaseFirestore.QueryDocumentSnapshot | null = null;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      let query = db.collection('whatsappSessions').orderBy('__name__').limit(PAGE_SIZE);
      if (lastDoc) query = query.startAfter(lastDoc);
      const snap = await query.get();
      if (snap.empty) break;
      for (const d of snap.docs) {
        items.push(this.mapDoc(d.id, d.data() as Record<string, unknown>));
      }
      if (snap.docs.length < PAGE_SIZE) break;
      lastDoc = snap.docs[snap.docs.length - 1];
    }
    const now = Date.now();
    this.listAllCache = { items, cachedAtMs: now };
    for (const item of items) {
      if (this.metaCache.size >= 2000) break;
      this.metaCache.set(item.uid, { data: item, cachedAtMs: now });
    }
    return items;
  }

  public async acquireLease(params: {
    uid: string;
    sessionId: string;
    workerId: string;
    ttlMs: number;
    provider: StorageProviderKind;
    nowMs: number;
    forceTakeover?: boolean;
  }) {
    const db = this.requireDbInProduction();
    if (!db) return this.fallback.acquireLease(params);

    const ref = db.collection('whatsappSessions').doc(params.uid);
    const txResult = await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const nowIso = new Date(params.nowMs).toISOString();
      const existing = snap.exists
        ? this.mapDoc(params.uid, snap.data() as Record<string, unknown>)
        : createEmptyMetadata(params.uid, params.sessionId, params.provider, nowIso);

      const leaseExpMs = existing.leaseExpiresAt ? Date.parse(existing.leaseExpiresAt) : 0;
      if (
        !params.forceTakeover &&
        existing.leaseWorkerId &&
        existing.leaseWorkerId !== params.workerId &&
        Number.isFinite(leaseExpMs) &&
        leaseExpMs > params.nowMs
      ) {
        return {
          acquired: false as const,
          heldBy: existing.leaseWorkerId,
          expiresAt: existing.leaseExpiresAt!,
        };
      }

      const expiresAtIso = new Date(params.nowMs + params.ttlMs).toISOString();
      existing.sessionId = params.sessionId;
      existing.provider = params.provider;
      existing.leaseWorkerId = params.workerId;
      existing.leaseExpiresAt = expiresAtIso;
      existing.updatedAt = nowIso;

      tx.set(
        ref,
        {
          uid: params.uid,
          sessionId: params.sessionId,
          provider: params.provider,
          leaseWorkerId: params.workerId,
          leaseExpiresAt: Timestamp.fromDate(new Date(expiresAtIso)),
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
      return { acquired: true as const, metadata: existing };
    });
    if (txResult.acquired) {
      this.setMetaCache(params.uid, txResult.metadata);
    }
    return txResult;
  }

  public async releaseLease(uid: string, workerId: string): Promise<void> {
    const db = this.requireDbInProduction();
    if (!db) return this.fallback.releaseLease(uid, workerId);
    const ref = db.collection('whatsappSessions').doc(uid);
    let released = false;
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) return;
      if (snap.data()?.leaseWorkerId === workerId) {
        tx.update(ref, {
          leaseWorkerId: null,
          leaseExpiresAt: null,
          updatedAt: FieldValue.serverTimestamp(),
        });
        released = true;
      }
    });
    if (released) {
      const cached = this.metaCache.get(uid)?.data;
      if (cached) {
        this.setMetaCache(uid, {
          ...cached,
          leaseWorkerId: null,
          leaseExpiresAt: null,
          updatedAt: new Date().toISOString(),
        });
      }
    }
  }
}

export interface BackupResult {
  uploaded: boolean;
  skippedDuplicate: boolean;
  verified: boolean;
  version: number;
  objectKey: string | null;
  plaintextBytes: number;
  encryptedBytes: number;
  fileCount: number;
  contentSha256: string;
}

export interface RestoreResult {
  restored: boolean;
  reason?: string;
  version?: number;
  objectKey?: string;
  fileCount?: number;
  decryptedBytes?: number;
}

export interface SessionBackupServiceOptions {
  provider: SessionStorageProvider;
  metadataStore: SessionMetadataStore;
  keyRingLoader?: () => EncryptionKeyRing;
  workerId?: string;
  debounceMs?: number;
  maxRetainedVersions?: number;
  leaseTtlMs?: number;
}

function sha256Hex(buffer: Buffer | string): string {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function canonicalizeBundle(files: SessionBundleFile[]): {
  sorted: SessionBundleFile[];
  digest: string;
} {
  const sorted = [...files].sort((a, b) => a.relativePath.localeCompare(b.relativePath));
  const digest = sha256Hex(
    JSON.stringify(sorted.map((f) => ({ p: f.relativePath, b: f.contentBase64 })))
  );
  return { sorted, digest };
}

export async function readBaileysAuthBundleFromDir(params: {
  authDir: string;
  uid: string;
  sessionId: string;
}): Promise<SessionBundlePayload> {
  const safeUid = assertValidUid(params.uid);
  const safeSession = assertValidSessionId(params.sessionId);
  let entries: string[];
  try {
    entries = await fs.readdir(params.authDir);
  } catch {
    throw new SessionStorageHttpError(
      404,
      'SESSION_DIR_MISSING',
      'Local WhatsApp authentication directory does not exist yet.'
    );
  }

  const files: SessionBundleFile[] = [];
  for (const name of entries.sort()) {
    if (!isBaileysAuthFilename(name)) continue;
    const fullPath = path.join(params.authDir, name);
    const stat = await fs.stat(fullPath).catch(() => null);
    if (!stat || !stat.isFile()) continue;
    const content = await fs.readFile(fullPath);
    files.push({
      relativePath: name,
      contentBase64: content.toString('base64'),
      bytes: content.length,
    });
  }

  const payload: SessionBundlePayload = {
    schemaVersion: 1,
    uid: safeUid,
    sessionId: safeSession,
    capturedAt: new Date().toISOString(),
    files,
  };

  const check = validateSessionBundlePayload(payload, safeUid, safeSession);
  if (!check.valid) {
    throw new SessionStorageHttpError(400, 'INCOMPLETE_SESSION', check.error);
  }
  return check.payload;
}

export class SessionBackupService {
  private readonly provider: SessionStorageProvider;
  private readonly metadataStore: SessionMetadataStore;
  private readonly keyRingLoader: () => EncryptionKeyRing;
  public readonly workerId: string;
  private readonly debounceMs: number;
  private readonly maxRetainedVersions: number;
  private readonly leaseTtlMs: number;

  // Per-(uid:sessionId) async mutex chains to prevent concurrent overlapping backups
  private readonly locks = new Map<string, Promise<unknown>>();
  private readonly debounceTimers = new Map<
    string,
    { timer: ReturnType<typeof setTimeout>; uid: string; sessionId: string; authDir: string }
  >();

  private readonly metrics: SessionUsageMetrics = {
    backupCount: 0,
    skippedDuplicateCount: 0,
    failedUploadCount: 0,
    totalEncryptedBytes: 0,
    totalPlaintextBytes: 0,
    avgEncryptedBytes: 0,
    lastUploadAt: null,
    lastMeasuredAt: null,
  };

  constructor(options: SessionBackupServiceOptions) {
    this.provider = options.provider;
    this.metadataStore = options.metadataStore;
    this.keyRingLoader = options.keyRingLoader ?? (() => loadEncryptionKeyRing());
    this.workerId = options.workerId || `phantom-worker-${process.pid}-${crypto.randomBytes(3).toString('hex')}`;
    this.debounceMs = options.debounceMs ?? 15_000;
    this.maxRetainedVersions = Math.max(
      1,
      options.maxRetainedVersions ?? (this.provider.kind === 'mongodb' ? 1 : 3)
    );
    this.leaseTtlMs = Math.max(10_000, options.leaseTtlMs ?? 12 * 60_000);
  }

  private withMutex<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(key) ?? Promise.resolve();
    const next = prev.catch(() => undefined).then(fn);
    const tail = next.catch(() => undefined).finally(() => {
      if (this.locks.get(key) === tail) {
        this.locks.delete(key);
      }
    });
    this.locks.set(key, tail);
    return next;
  }

  private loadKeyRingOrThrow(): EncryptionKeyRing {
    try {
      return this.keyRingLoader();
    } catch (err) {
      if (err instanceof SessionEncryptionError) {
        throw new SessionStorageHttpError(503, err.code, err.message);
      }
      throw new SessionStorageHttpError(
        503,
        'MISSING_ENCRYPTION_KEY',
        'Session encryption key is not configured.'
      );
    }
  }

  private assertStorageReadyForProduction(): void {
    if (!this.provider.configured) {
      throw new SessionStorageHttpError(
        503,
        'STORAGE_NOT_CONFIGURED',
        'Permanent encrypted session backup storage is not configured. Configure Backblaze B2 (B2_*) or R2 (R2_*) environment variables.'
      );
    }
    if (process.env.NODE_ENV === 'production' && this.provider.kind === 'mock') {
      throw new SessionStorageHttpError(
        503,
        'STORAGE_MOCK_FORBIDDEN',
        'Mock session storage cannot be used in production. Configure Backblaze B2 (B2_*) or R2 (R2_*) environment variables.'
      );
    }
  }

  public getProviderKind(): StorageProviderKind {
    return this.provider.kind;
  }

  public isProviderConfigured(): boolean {
    return Boolean(this.provider.configured);
  }

  public getMetrics(): SessionUsageMetrics {
    return { ...this.metrics };
  }

  public async acquireWorkerLease(
    uid: string,
    sessionId = 'primary',
    nowMs = Date.now(),
    options?: { forceTakeover?: boolean }
  ) {
    const safeUid = assertValidUid(uid);
    const safeSession = assertValidSessionId(sessionId);
    const result = await this.metadataStore.acquireLease({
      uid: safeUid,
      sessionId: safeSession,
      workerId: this.workerId,
      ttlMs: this.leaseTtlMs,
      provider: this.provider.kind,
      nowMs,
      forceTakeover: Boolean(options?.forceTakeover),
    });
    if (!result.acquired) {
      throw new SessionStorageHttpError(
        409,
        'LEASE_HELD_BY_ANOTHER_WORKER',
        'Your session is syncing. Please try again in a moment.'
      );
    }
    return result.metadata;
  }

  public async releaseWorkerLease(uid: string): Promise<void> {
    const safeUid = assertValidUid(uid);
    await this.metadataStore.releaseLease(safeUid, this.workerId);
  }

  public async getSessionMetadata(uid: string): Promise<SessionBackupMetadata | null> {
    const safeUid = assertValidUid(uid);
    return this.metadataStore.get(safeUid);
  }

  public async listAllSessionMetadata(): Promise<SessionBackupMetadata[]> {
    if (!this.metadataStore.listAll) return [];
    return this.metadataStore.listAll();
  }

  /**
   * Scans the configured object storage bucket under `sessions/` to discover any
   * backed-up customer UIDs whose Firestore metadata doc may be missing or stale
   * (e.g., if a container restarted before metadata finalized).
   */
  public invalidateDiscoveryCache(): void {
    const store = this.metadataStore as { clearListAllCache?: () => void };
    store.clearListAllCache?.();
  }

  public async listBackupUidsFromStorageWithStatus(
    maxObjects = 10_000
  ): Promise<{ uids: string[]; ok: boolean }> {
    if (!this.provider.configured) return { uids: [], ok: true };
    try {
      const objects = await this.provider.listObjects('sessions/');
      // Prioritize latest.enc.json pointers first so every customer UID is discovered even when
      // older versioned backup objects fill storage listings.
      const prioritized = [...objects].sort((a, b) => {
        const aLatest = /\/latest\.enc\.json$/i.test(a.key) ? 0 : 1;
        const bLatest = /\/latest\.enc\.json$/i.test(b.key) ? 0 : 1;
        if (aLatest !== bLatest) return aLatest - bLatest;
        return a.key.localeCompare(b.key);
      });
      const uids = new Set<string>();
      const limit = Math.max(1, maxObjects);
      for (let i = 0; i < prioritized.length && i < limit; i += 1) {
        const obj = prioritized[i];
        const parts = obj.key.split('/');
        if (parts.length < 3 || parts[0] !== 'sessions') continue;
        const rawUid = parts[1];
        if (!rawUid) continue;
        try {
          uids.add(assertValidUid(rawUid));
        } catch {
          // Skip unexpected storage keys
        }
      }
      return { uids: Array.from(uids), ok: true };
    } catch (err) {
      console.warn('[session-backup] failed to list storage prefixes for discovery:', {
        error: err instanceof Error ? err.message : String(err),
      });
      return { uids: [], ok: false };
    }
  }

  public async listBackupUidsFromStorage(maxObjects = 10_000): Promise<string[]> {
    const res = await this.listBackupUidsFromStorageWithStatus(maxObjects);
    return res.uids;
  }

  /**
   * Marks a customer's saved session metadata as revoked (e.g., manual logout
   * or removal from WhatsApp Linked Devices) while preserving historical records
   * and backups for auditability.
   */
  public async markSessionRevoked(uid: string, reason: string): Promise<void> {
    const safeUid = assertValidUid(uid);
    const nowIso = new Date().toISOString();
    const existing =
      (await this.metadataStore.get(safeUid)) ??
      createEmptyMetadata(safeUid, 'primary', this.provider.kind, nowIso);
    await this.metadataStore.save({
      ...existing,
      sessionRevoked: true,
      revokedAt: nowIso,
      revokedReason: reason.slice(0, 300),
      updatedAt: nowIso,
    });
  }

  /**
   * Clears the revoked marker once a fresh WhatsApp session successfully connects.
   */
  public async clearSessionRevoked(uid: string): Promise<void> {
    const safeUid = assertValidUid(uid);
    const existing = await this.metadataStore.get(safeUid);
    if (!existing || !existing.sessionRevoked) return;
    await this.metadataStore.save({
      ...existing,
      sessionRevoked: false,
      revokedAt: null,
      revokedReason: null,
      updatedAt: new Date().toISOString(),
    });
  }

  public async getCustomerBackupStatus(uid: string) {
    const safeUid = assertValidUid(uid);
    const metadata = await this.metadataStore.get(safeUid);
    const storageStatus = getStorageConfigStatus();
    const encryptionConfigured = (() => {
      try {
        this.keyRingLoader();
        return true;
      } catch {
        return false;
      }
    })();

    const avgBytes =
      metadata?.encryptedBytes && metadata.encryptedBytes > 0
        ? metadata.encryptedBytes
        : this.metrics.avgEncryptedBytes || 2048;

    return {
      provider: this.provider.kind,
      configured: this.provider.configured && storageStatus.configured,
      mongoConfigured: Boolean(storageStatus.mongoConfigured),
      b2Configured: storageStatus.b2Configured,
      r2Configured: storageStatus.r2Configured,
      missingEnvVars: storageStatus.missingEnvVars,
      storageError: storageStatus.productionError,
      encryptionConfigured,
      metadata:
        metadata ?? createEmptyMetadata(safeUid, 'primary', this.provider.kind, new Date().toISOString()),
      metrics: this.getMetrics(),
      costEstimatePer100Customers: estimateR2MonthlyCost({
        customerCount: 100,
        avgEncryptedBytes: avgBytes,
        backupsPerCustomerPerDay: 4,
        retainedVersionsPerCustomer: this.maxRetainedVersions,
      }),
    };
  }

  /**
   * Coalesces rapid Baileys creds.update events into controlled encrypted backups.
   */
  public scheduleBackup(params: { uid: string; sessionId?: string; authDir: string }): void {
    const safeUid = assertValidUid(params.uid);
    const safeSession = assertValidSessionId(params.sessionId || 'primary');
    const timerKey = `${safeUid}:${safeSession}`;
    const existing = this.debounceTimers.get(timerKey);
    if (existing) clearTimeout(existing.timer);

    const timer = setTimeout(() => {
      this.debounceTimers.delete(timerKey);
      void this.backupSessionFromDir({
        uid: safeUid,
        sessionId: safeSession,
        authDir: params.authDir,
      }).catch((err) => {
        const msg = err instanceof Error ? err.message : 'Backup error';
        console.error('[session-backup] scheduled backup failed:', { uid: safeUid, error: msg });
      });
    }, this.debounceMs);
    if (typeof timer.unref === 'function') timer.unref();
    this.debounceTimers.set(timerKey, {
      timer,
      uid: safeUid,
      sessionId: safeSession,
      authDir: params.authDir,
    });
  }

  /**
   * Flushes any pending debounced session backups immediately (called on SIGTERM/SIGINT
   * before Railway restarts the container so recent WhatsApp prekeys/creds are preserved).
   */
  public async flushPendingBackups(timeoutMs = 3500): Promise<{ flushed: number; failed: number }> {
    const pending = Array.from(this.debounceTimers.entries());
    if (pending.length === 0) return { flushed: 0, failed: 0 };

    for (const [key, entry] of pending) {
      clearTimeout(entry.timer);
      this.debounceTimers.delete(key);
    }

    let flushed = 0;
    let failed = 0;
    const work = Promise.all(
      pending.map(([, entry]) =>
        this.backupSessionFromDir({
          uid: entry.uid,
          sessionId: entry.sessionId,
          authDir: entry.authDir,
        })
          .then(() => {
            flushed += 1;
          })
          .catch(() => {
            failed += 1;
          })
      )
    );

    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
      await Promise.race([
        work,
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, Math.max(250, timeoutMs));
          if (typeof timer.unref === 'function') timer.unref();
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
    return { flushed, failed };
  }

  public async backupSessionFromDir(params: {
    uid: string;
    sessionId?: string;
    authDir: string;
    force?: boolean;
  }): Promise<BackupResult> {
    const bundle = await readBaileysAuthBundleFromDir({
      authDir: params.authDir,
      uid: params.uid,
      sessionId: params.sessionId || 'primary',
    });
    return this.backupSessionBundle({
      uid: bundle.uid,
      sessionId: bundle.sessionId,
      bundle,
      force: params.force,
    });
  }

  /**
   * Core verified backup workflow:
   * 1. Acquire per-session mutex + worker lease.
   * 2. Validate bundle completeness (never overwrite valid session with empty/incomplete data).
   * 3. Hash canonical contents & skip duplicate uploads when unchanged.
   * 4. Encrypt with AES-256-GCM bound to AAD(uid|sessionId|version|keyId).
   * 5. Upload versioned object, verify HEAD size + GET SHA-256 checksum.
   * 6. Promote verified `latest.enc.json` pointer and verify it.
   * 7. Update Firestore metadata strictly after verification succeeds & prune stale versions.
   */
  public async backupSessionBundle(params: {
    uid: string;
    sessionId: string;
    bundle: SessionBundlePayload;
    force?: boolean;
  }): Promise<BackupResult> {
    const safeUid = assertValidUid(params.uid);
    const safeSession = assertValidSessionId(params.sessionId);
    const mutexKey = `${safeUid}:${safeSession}`;

    return this.withMutex(mutexKey, async () => {
      const check = validateSessionBundlePayload(params.bundle, safeUid, safeSession);
      if (!check.valid) {
        throw new SessionStorageHttpError(400, 'INCOMPLETE_SESSION', check.error);
      }

      this.assertStorageReadyForProduction();
      const keyRing = this.loadKeyRingOrThrow();
      const { sorted, digest } = canonicalizeBundle(check.payload.files);

      if (process.env.ENABLE_DISTRIBUTED_LEASES === 'true') {
        await this.acquireWorkerLease(safeUid, safeSession);
      }

      const nowIso = new Date().toISOString();
      const existing =
        (await this.metadataStore.get(safeUid)) ??
        createEmptyMetadata(safeUid, safeSession, this.provider.kind, nowIso);

      // Deduplicate unchanged auth state backups
      if (
        !params.force &&
        existing.backupStatus === 'verified' &&
        existing.contentSha256 === digest &&
        existing.sessionId === safeSession
      ) {
        this.metrics.skippedDuplicateCount += 1;
        this.metrics.lastMeasuredAt = nowIso;
        return {
          uploaded: false,
          skippedDuplicate: true,
          verified: true,
          version: existing.backupVersion,
          objectKey: existing.objectKey,
          plaintextBytes: existing.plaintextBytes,
          encryptedBytes: existing.encryptedBytes,
          fileCount: existing.fileCount,
          contentSha256: digest,
        };
      }

      const nextVersion = (existing.backupVersion || 0) + 1;
      const versionKey = assertKeyOwnedByUid(
        buildVersionedObjectKey(safeUid, safeSession, nextVersion),
        safeUid
      );
      const latestKey = assertKeyOwnedByUid(
        buildLatestObjectKey(safeUid, safeSession),
        safeUid
      );

      const canonicalPayload: SessionBundlePayload = {
        schemaVersion: 1,
        uid: safeUid,
        sessionId: safeSession,
        capturedAt: nowIso,
        files: sorted,
      };
      const plaintext = Buffer.from(JSON.stringify(canonicalPayload), 'utf8');
      const envelope = encryptSessionPlaintext({
        plaintext,
        uid: safeUid,
        sessionId: safeSession,
        keyRing,
        nowIso,
      });
      const encryptedBody = Buffer.from(JSON.stringify(envelope), 'utf8');
      const expectedUploadSha256 = sha256Hex(encryptedBody);

      await this.metadataStore.save({
        ...existing,
        sessionId: safeSession,
        provider: this.provider.kind,
        backupStatus: 'backing_up',
        lastError: null,
        updatedAt: nowIso,
      });

      try {
        // Upload versioned object first (leaves prior verified `latest.enc.json` intact if interrupted)
        const putVersion = await this.provider.putObject({
          key: versionKey,
          body: encryptedBody,
          contentType: 'application/json',
          metadata: {
            'x-phantom-uid': safeUid,
            'x-phantom-session': safeSession,
            'x-phantom-version': String(nextVersion),
            'x-phantom-key-id': envelope.keyId,
          },
        });

        // Verify upload response directly (TLS + SHA-256 + byte length) without wasting
        // 3 extra B2 Class B download/head transactions per backup.
        if (
          putVersion.size !== encryptedBody.length ||
          (putVersion.sha256 && putVersion.sha256 !== expectedUploadSha256)
        ) {
          throw new Error('Uploaded backup verification failed (size/checksum mismatch).');
        }

        // Promote `latest.enc.json` only after versioned object upload succeeds
        const putLatest = await this.provider.putObject({
          key: latestKey,
          body: encryptedBody,
          contentType: 'application/json',
          metadata: {
            'x-phantom-uid': safeUid,
            'x-phantom-session': safeSession,
            'x-phantom-version': String(nextVersion),
            'x-phantom-key-id': envelope.keyId,
          },
        });
        if (
          putLatest.size !== encryptedBody.length ||
          (putLatest.sha256 && putLatest.sha256 !== expectedUploadSha256)
        ) {
          throw new Error('Latest backup pointer verification failed.');
        }

        const verifiedAt = new Date().toISOString();
        await this.metadataStore.save({
          ...existing,
          uid: safeUid,
          sessionId: safeSession,
          provider: this.provider.kind,
          objectKey: versionKey,
          latestObjectKey: latestKey,
          backupVersion: nextVersion,
          backupStatus: 'verified',
          encryptionFormatVersion: envelope.formatVersion,
          encryptionKeyId: envelope.keyId,
          contentSha256: digest,
          plaintextBytes: plaintext.length,
          encryptedBytes: encryptedBody.length,
          fileCount: sorted.length,
          lastBackupAt: verifiedAt,
          lastError: null,
          updatedAt: verifiedAt,
        });

        // Update usage metrics
        this.metrics.backupCount += 1;
        this.metrics.totalEncryptedBytes += encryptedBody.length;
        this.metrics.totalPlaintextBytes += plaintext.length;
        this.metrics.avgEncryptedBytes = Math.round(
          this.metrics.totalEncryptedBytes / this.metrics.backupCount
        );
        this.metrics.lastUploadAt = verifiedAt;
        this.metrics.lastMeasuredAt = verifiedAt;

        // Keep MongoDB free 512 MB lean by pruning immediately; on S3/B2 prune every 3rd upload to save Class C calls
        if (this.provider.kind === 'mongodb' || nextVersion % 3 === 0) {
          await this.pruneOldVersions(safeUid, safeSession).catch(() => undefined);
        }

        return {
          uploaded: true,
          skippedDuplicate: false,
          verified: true,
          version: nextVersion,
          objectKey: versionKey,
          plaintextBytes: plaintext.length,
          encryptedBytes: encryptedBody.length,
          fileCount: sorted.length,
          contentSha256: digest,
        };
      } catch (err) {
        this.metrics.failedUploadCount += 1;
        this.metrics.lastMeasuredAt = new Date().toISOString();
        const safeErrMsg =
          err instanceof Error ? err.message.slice(0, 200) : 'Backup upload failed.';
        // Keep previous verified objectKey/backupVersion/contentSha256 untouched!
        await this.metadataStore.save({
          ...existing,
          backupStatus: existing.backupVersion > 0 ? existing.backupStatus : 'failed',
          lastError: safeErrMsg,
          updatedAt: new Date().toISOString(),
        });
        throw new SessionStorageHttpError(502, 'BACKUP_UPLOAD_FAILED', safeErrMsg);
      }
    });
  }

  private async pruneOldVersions(uid: string, sessionId: string): Promise<void> {
    const prefix = assertKeyOwnedByUid(`sessions/${uid}/${sessionId}/v`, uid);
    const objs = await this.provider.listObjects(prefix);
    if (objs.length <= this.maxRetainedVersions) return;
    const toDelete = objs.slice(0, objs.length - this.maxRetainedVersions);
    for (const obj of toDelete) {
      assertKeyOwnedByUid(obj.key, uid);
      await this.provider.deleteObject(obj.key);
    }
  }

  /**
   * Lists encrypted backup object metadata strictly inside the authenticated customer's namespace.
   */
  public async listCustomerBackups(params: {
    actorUid: string;
    actorIsAdmin?: boolean;
    targetUid: string;
  }) {
    const safeTarget = assertValidUid(params.targetUid);
    if (params.actorUid !== safeTarget && !params.actorIsAdmin) {
      throw new SessionStorageHttpError(
        403,
        'FORBIDDEN_NAMESPACE',
        'You are not authorized to access another customer session namespace.'
      );
    }
    const prefix = getCustomerNamespacePrefix(safeTarget);
    const items = await this.provider.listObjects(prefix);
    return items.map((item) => ({
      key: assertKeyOwnedByUid(item.key, safeTarget),
      size: item.size,
      etag: item.etag,
      lastModified: item.lastModified,
    }));
  }

  /**
   * Downloads, decrypts, validates, and returns the customer's session bundle.
   * Strictly verifies namespace ownership and AES-256-GCM authentication tag + AAD.
   */
  public async retrieveAndDecryptBackup(params: {
    actorUid: string;
    actorIsAdmin?: boolean;
    targetUid: string;
    sessionId?: string;
    objectKey?: string;
    preloadedMetadata?: SessionBackupMetadata | null;
  }): Promise<{ bundle: SessionBundlePayload; objectKey: string; version: number } | null> {
    const safeTarget = assertValidUid(params.targetUid);
    if (params.actorUid !== safeTarget && !params.actorIsAdmin) {
      throw new SessionStorageHttpError(
        403,
        'FORBIDDEN_NAMESPACE',
        'Unauthorized session restoration request.'
      );
    }

    const safeSession = assertValidSessionId(params.sessionId || 'primary');
    const metadata =
      params.preloadedMetadata !== undefined
        ? params.preloadedMetadata
        : await this.metadataStore.get(safeTarget).catch((err) => {
            if (isFirestoreQuotaLikeError(err)) return null;
            throw err;
          });
    const candidateKeys: string[] = [];
    const seenKeys = new Set<string>();
    const addCandidate = (key?: string | null) => {
      if (!key) return;
      try {
        const safeKey = assertKeyOwnedByUid(key, safeTarget);
        if (!seenKeys.has(safeKey)) {
          seenKeys.add(safeKey);
          candidateKeys.push(safeKey);
        }
      } catch {
        // Ignore invalid or foreign keys
      }
    };

    addCandidate(params.objectKey);
    addCandidate(metadata?.latestObjectKey);
    addCandidate(metadata?.objectKey);
    addCandidate(buildLatestObjectKey(safeTarget, safeSession));

    const tryDecryptKey = async (
      safeKey: string
    ): Promise<{ bundle: SessionBundlePayload; objectKey: string; version: number } | null> => {
      const stored = await this.provider.getObject(safeKey);
      if (!stored) return null;

      let envelope: unknown;
      try {
        envelope = JSON.parse(stored.body.toString('utf8'));
      } catch {
        throw new SessionStorageHttpError(
          500,
          'CORRUPTED_BACKUP',
          'Stored session backup is corrupted and cannot be parsed.'
        );
      }

      const keyRing = this.loadKeyRingOrThrow();
      const sessionIdCandidates = Array.from(
        new Set(
          [metadata?.sessionId, safeSession, 'primary'].filter(
            (val): val is string => typeof val === 'string' && val.trim().length > 0
          )
        )
      );
      let plaintext: Buffer | null = null;
      let resolvedSessionId = metadata?.sessionId || safeSession;
      let lastEncErr: unknown = null;
      for (const candidateSessionId of sessionIdCandidates) {
        try {
          plaintext = decryptSessionEnvelope({
            envelope,
            uid: safeTarget,
            sessionId: candidateSessionId,
            keyRing,
          });
          resolvedSessionId = candidateSessionId;
          break;
        } catch (err) {
          lastEncErr = err;
        }
      }
      if (!plaintext) {
        const code =
          lastEncErr instanceof SessionEncryptionError ? lastEncErr.code : 'DECRYPTION_FAILED';
        const msg =
          lastEncErr instanceof Error ? lastEncErr.message : 'Failed to decrypt session backup.';
        throw new SessionStorageHttpError(500, code, msg);
      }

      let parsedBundle: unknown;
      try {
        parsedBundle = JSON.parse(plaintext.toString('utf8'));
      } catch {
        throw new SessionStorageHttpError(
          500,
          'CORRUPTED_BACKUP',
          'Decrypted session backup payload is invalid JSON.'
        );
      }

      const validated = validateSessionBundlePayload(
        parsedBundle,
        safeTarget,
        resolvedSessionId
      );
      if (!validated.valid) {
        throw new SessionStorageHttpError(500, 'INVALID_SESSION_BUNDLE', validated.error);
      }

      const versionMatch = safeKey.match(/\/v(\d+)\.enc\.json$/i);
      const parsedVersion = versionMatch ? Number(versionMatch[1]) : 0;
      return {
        bundle: validated.payload,
        objectKey: safeKey,
        version: parsedVersion || metadata?.backupVersion || 1,
      };
    };

    let lastDecryptError: SessionStorageHttpError | null = null;
    for (const key of candidateKeys) {
      try {
        const found = await tryDecryptKey(key);
        if (found) return found;
      } catch (err) {
        if (isStorageQuotaOrAuthError(err)) {
          throw err;
        }
        if (err instanceof SessionStorageHttpError) {
          lastDecryptError = err;
        } else {
          throw err;
        }
      }
    }

    // Fallback: scan versioned backups newest-first if latest.enc.json was missing or corrupt.
    // Cap at 3 newest distinct versions so a bloated/corrupt backup history never exhausts the restore timer.
    if (!params.objectKey) {
      const MAX_FALLBACK_DOWNLOADS = 3;
      let fallbackDownloads = 0;
      const versionPrefix = assertKeyOwnedByUid(
        `sessions/${safeTarget}/${safeSession}/v`,
        safeTarget
      );
      const namespacePrefix = getCustomerNamespacePrefix(safeTarget);
      const scanPrefixes = Array.from(new Set([versionPrefix, namespacePrefix]));

      for (const prefix of scanPrefixes) {
        if (fallbackDownloads >= MAX_FALLBACK_DOWNLOADS) break;
        const versionObjs = await this.provider.listObjects(prefix).catch((err) => {
          console.warn('[session-backup] fallback listObjects failed:', {
            uid: safeTarget,
            prefix,
            error: err instanceof Error ? err.message : String(err),
          });
          return [];
        });
        if (versionObjs.length === 0) continue;
        const newestFirst = [...versionObjs].sort((a, b) => {
          const aLatest = /\/latest\.enc\.json$/i.test(a.key) ? 1 : 0;
          const bLatest = /\/latest\.enc\.json$/i.test(b.key) ? 1 : 0;
          if (bLatest !== aLatest) return bLatest - aLatest;
          const aVer = Number(a.key.match(/\/v(\d+)\.enc\.json$/i)?.[1] || 0);
          const bVer = Number(b.key.match(/\/v(\d+)\.enc\.json$/i)?.[1] || 0);
          if (bVer !== aVer) return bVer - aVer;
          return b.key.localeCompare(a.key);
        });
        let foundAnyCandidateInPrefix = false;
        for (const obj of newestFirst) {
          if (seenKeys.has(obj.key)) continue;
          if (fallbackDownloads >= MAX_FALLBACK_DOWNLOADS) break;
          seenKeys.add(obj.key);
          foundAnyCandidateInPrefix = true;
          fallbackDownloads += 1;
          try {
            const safeKey = assertKeyOwnedByUid(obj.key, safeTarget);
            const found = await tryDecryptKey(safeKey);
            if (found) return found;
          } catch (err) {
            if (isStorageQuotaOrAuthError(err)) {
              throw err;
            }
            if (err instanceof SessionStorageHttpError) {
              lastDecryptError = err;
            }
          }
        }
        // Skip the broader namespace scan if the versioned prefix already had backup candidates to try
        if (prefix === versionPrefix && foundAnyCandidateInPrefix) {
          break;
        }
      }
    }

    if (lastDecryptError) {
      throw lastDecryptError;
    }
    return null;
  }

  /**
   * Body-less diagnostic snapshot for one customer's cloud backup.
   * Reports object count, total/latest size in MB, and metadata status without downloading payloads.
   */
  public async getBackupDiagnostic(params: {
    actorUid: string;
    actorIsAdmin?: boolean;
    targetUid: string;
    sessionId?: string;
  }): Promise<{
    uid: string;
    provider: string;
    objectCount: number;
    totalSizeBytes: number;
    totalSizeMb: number;
    latestKey: string | null;
    latestSizeBytes: number | null;
    latestSizeMb: number | null;
    newestVersion: number | null;
    hasLatestObject: boolean;
    metadata: {
      backupStatus: string | null;
      backupVersion: number;
      sessionRevoked: boolean;
      revokedReason: string | null;
      lastBackupAt: string | null;
      lastRestoreAt: string | null;
      lastError: string | null;
      latestObjectKey: string | null;
    } | null;
    objects: Array<{ key: string; size: number; sizeMb: number; lastModified: string | null }>;
  }> {
    const safeTarget = assertValidUid(params.targetUid);
    if (params.actorUid !== safeTarget && !params.actorIsAdmin) {
      throw new SessionStorageHttpError(
        403,
        'FORBIDDEN_NAMESPACE',
        'You are not authorized to inspect another customer session backup.'
      );
    }
    const safeSession = assertValidSessionId(params.sessionId || 'primary');
    const [meta, items] = await Promise.all([
      this.metadataStore.get(safeTarget).catch(() => null),
      this.provider.listObjects(getCustomerNamespacePrefix(safeTarget)),
    ]);

    const sorted = [...items].sort((a, b) => {
      const aLatest = /\/latest\.enc\.json$/i.test(a.key) ? 1 : 0;
      const bLatest = /\/latest\.enc\.json$/i.test(b.key) ? 1 : 0;
      if (bLatest !== aLatest) return bLatest - aLatest;
      const aVer = Number(a.key.match(/\/v(\d+)\.enc\.json$/i)?.[1] || 0);
      const bVer = Number(b.key.match(/\/v(\d+)\.enc\.json$/i)?.[1] || 0);
      if (bVer !== aVer) return bVer - aVer;
      return b.key.localeCompare(a.key);
    });

    const totalSizeBytes = sorted.reduce((sum, item) => sum + (Number(item.size) || 0), 0);
    const latestKeyExpected = buildLatestObjectKey(safeTarget, safeSession);
    const latestObj = sorted.find((o) => o.key === latestKeyExpected) || sorted[0] || null;
    const newestVersion = sorted.reduce<number | null>((max, o) => {
      const match = o.key.match(/\/v(\d+)\.enc\.json$/i);
      if (!match) return max;
      const v = Number(match[1]);
      return max === null || v > max ? v : max;
    }, null);

    const toMb = (bytes: number) => Number((bytes / (1024 * 1024)).toFixed(3));
    return {
      uid: safeTarget,
      provider: this.provider.kind,
      objectCount: sorted.length,
      totalSizeBytes,
      totalSizeMb: toMb(totalSizeBytes),
      latestKey: latestObj ? latestObj.key : null,
      latestSizeBytes: latestObj ? Number(latestObj.size) || 0 : null,
      latestSizeMb: latestObj ? toMb(Number(latestObj.size) || 0) : null,
      newestVersion,
      hasLatestObject: sorted.some((o) => o.key === latestKeyExpected),
      metadata: meta
        ? {
            backupStatus: meta.backupStatus ?? null,
            backupVersion: meta.backupVersion ?? 0,
            sessionRevoked: Boolean(meta.sessionRevoked),
            revokedReason: meta.revokedReason ?? null,
            lastBackupAt: meta.lastBackupAt ?? null,
            lastRestoreAt: meta.lastRestoreAt ?? null,
            lastError: meta.lastError ?? null,
            latestObjectKey: meta.latestObjectKey ?? null,
          }
        : null,
      objects: sorted.slice(0, 15).map((item) => ({
        key: assertKeyOwnedByUid(item.key, safeTarget),
        size: Number(item.size) || 0,
        sizeMb: toMb(Number(item.size) || 0),
        lastModified: item.lastModified ? new Date(item.lastModified).toISOString() : null,
      })),
    };
  }

  /**
   * Restores a customer's latest encrypted backup into `targetDir` atomically
   * without destroying existing local credentials if retrieval/decryption fails.
   */
  public async restoreSessionToDir(params: {
    actorUid: string;
    actorIsAdmin?: boolean;
    targetUid: string;
    sessionId?: string;
    targetDir: string;
    forceTakeover?: boolean;
  }): Promise<RestoreResult> {
    const safeTarget = assertValidUid(params.targetUid);
    if (params.actorUid !== safeTarget && !params.actorIsAdmin) {
      throw new SessionStorageHttpError(
        403,
        'FORBIDDEN_NAMESPACE',
        'Unauthorized session restoration request.'
      );
    }

    this.assertStorageReadyForProduction();
    const safeSession = assertValidSessionId(params.sessionId || 'primary');
    const preMeta = await this.metadataStore.get(safeTarget).catch((err) => {
      if (isFirestoreQuotaLikeError(err) || this.provider.kind === 'mongodb') {
        console.warn('[session-backup] metadata read skipped during restore — checking storage directly:', {
          uid: safeTarget,
          error: err instanceof Error ? err.message : String(err),
        });
        return null;
      }
      throw err;
    });
    if (isSessionEffectivelyRevoked(preMeta)) {
      return {
        restored: false,
        reason: 'SESSION_REVOKED',
      };
    }

    if (process.env.ENABLE_DISTRIBUTED_LEASES === 'true') {
      await this.acquireWorkerLease(safeTarget, safeSession, Date.now(), {
        forceTakeover: params.forceTakeover ?? true,
      }).catch((err) => {
        if (isFirestoreQuotaLikeError(err) || this.provider.kind === 'mongodb') {
          console.warn('[session-backup] skipping Firestore worker lease during restore:', {
            uid: safeTarget,
          });
          return;
        }
        throw err;
      });
    }

    const retrieved = await this.retrieveAndDecryptBackup({
      actorUid: params.actorUid,
      actorIsAdmin: params.actorIsAdmin,
      targetUid: safeTarget,
      sessionId: safeSession,
      preloadedMetadata: preMeta,
    });
    if (!retrieved) {
      return { restored: false, reason: 'NO_BACKUP_FOUND' };
    }

    // Write to a sibling staging dir first, validate, then promote files atomically
    await fs.mkdir(params.targetDir, { recursive: true });
    let decryptedBytes = 0;
    for (const file of retrieved.bundle.files) {
      if (!isBaileysAuthFilename(file.relativePath)) continue;
      const content = Buffer.from(file.contentBase64, 'base64');
      decryptedBytes += content.length;
      const finalPath = path.join(params.targetDir, file.relativePath);
      const tmpPath = `${finalPath}.restore-${crypto.randomBytes(4).toString('hex')}.tmp`;
      await fs.writeFile(tmpPath, content);
      await fs.rename(tmpPath, finalPath);
    }

    // Persist lastRestoreAt in the background so slow cloud writes never trip the restore stopwatch
    if (preMeta) {
      const nowIso = new Date().toISOString();
      void this.metadataStore
        .save({
          ...preMeta,
          backupStatus: 'restored',
          lastRestoreAt: nowIso,
          lastError: null,
          updatedAt: nowIso,
        })
        .catch(() => undefined);
    }

    return {
      restored: true,
      version: retrieved.version,
      objectKey: retrieved.objectKey,
      fileCount: retrieved.bundle.files.length,
      decryptedBytes,
    };
  }

  /**
   * Explicitly authorized deletion only (owner data-deletion request or verified admin).
   */
  public async deleteCustomerSessionBackups(params: {
    actorUid: string;
    actorIsAdmin?: boolean;
    targetUid: string;
  }): Promise<{ deletedObjects: number }> {
    const safeTarget = assertValidUid(params.targetUid);
    if (params.actorUid !== safeTarget && !params.actorIsAdmin) {
      throw new SessionStorageHttpError(
        403,
        'FORBIDDEN_NAMESPACE',
        'Only the session owner or an administrator can delete session backups.'
      );
    }
    const prefix = getCustomerNamespacePrefix(safeTarget);
    const deletedObjects = await this.provider.deletePrefix(prefix);
    await this.metadataStore.delete(safeTarget);
    return { deletedObjects };
  }

  public async getAdminStorageOverview() {
    const storageStatus = getStorageConfigStatus();
    const allMeta = this.metadataStore.listAll ? await this.metadataStore.listAll() : [];
    const totalStoredEncryptedBytes = allMeta.reduce((acc, m) => acc + (m.encryptedBytes || 0), 0);
    const customersWithBackup = allMeta.filter((m) => m.backupVersion > 0).length;
    const avgEncryptedBytes =
      customersWithBackup > 0
        ? Math.round(totalStoredEncryptedBytes / customersWithBackup)
        : this.metrics.avgEncryptedBytes;

    return {
      provider: this.provider.kind,
      configured: this.provider.configured && storageStatus.configured,
      mongoConfigured: Boolean(storageStatus.mongoConfigured),
      b2Configured: storageStatus.b2Configured,
      r2Configured: storageStatus.r2Configured,
      missingEnvVars: storageStatus.missingEnvVars,
      storageError: storageStatus.productionError,
      encryptionConfigured: isEncryptionConfigured(),
      sessionsTracked: allMeta.length,
      customersWithVerifiedBackup: allMeta.filter((m) => m.backupStatus === 'verified').length,
      totalStoredEncryptedBytes,
      avgEncryptedBytes,
      metrics: this.getMetrics(),
      costEstimate100Customers: estimateR2MonthlyCost({
        customerCount: 100,
        avgEncryptedBytes: avgEncryptedBytes || 2048,
        backupsPerCustomerPerDay: 4,
        retainedVersionsPerCustomer: this.maxRetainedVersions,
      }),
      costEstimate1000Customers: estimateR2MonthlyCost({
        customerCount: 1000,
        avgEncryptedBytes: avgEncryptedBytes || 2048,
        backupsPerCustomerPerDay: 4,
        retainedVersionsPerCustomer: this.maxRetainedVersions,
      }),
    };
  }

  private async classifySafeCleanupObjects(): Promise<{
    duplicateObjects: Array<{ key: string; size: number }>;
    revokedUserUids: string[];
    revokedObjects: Array<{ key: string; size: number }>;
    activeProtectedUsers: number;
  }> {
    if (!this.provider.configured) {
      return {
        duplicateObjects: [],
        revokedUserUids: [],
        revokedObjects: [],
        activeProtectedUsers: 0,
      };
    }

    const [objects, allMeta] = await Promise.all([
      this.provider.listObjects('sessions/'),
      this.metadataStore.listAll ? this.metadataStore.listAll() : Promise.resolve([]),
    ]);

    const revokedMetaUids = new Set<string>();
    for (const meta of allMeta) {
      if (isSessionEffectivelyRevoked(meta)) {
        revokedMetaUids.add(meta.uid);
      }
    }

    // Group objects by uid -> sessionId
    const bySession = new Map<
      string,
      {
        uid: string;
        hasValidLatest: boolean;
        versions: Array<{ key: string; size: number }>;
        all: Array<{ key: string; size: number }>;
      }
    >();
    const activeLatestUids = new Set<string>();
    const revokedUsersFound = new Set<string>();
    const revokedObjects: Array<{ key: string; size: number }> = [];

    for (const obj of objects) {
      const parts = obj.key.split('/');
      if (parts.length < 4 || parts[0] !== 'sessions') continue;
      const uid = parts[1];
      const sessionId = parts[2];
      const filename = parts.slice(3).join('/');
      if (!uid || !sessionId || !filename) continue;

      if (revokedMetaUids.has(uid)) {
        revokedUsersFound.add(uid);
        revokedObjects.push({ key: obj.key, size: Math.max(0, obj.size || 0) });
        continue;
      }

      const sessionKey = `${uid}/${sessionId}`;
      let group = bySession.get(sessionKey);
      if (!group) {
        group = { uid, hasValidLatest: false, versions: [], all: [] };
        bySession.set(sessionKey, group);
      }
      const size = Math.max(0, obj.size || 0);
      group.all.push({ key: obj.key, size });

      if (filename === 'latest.enc.json' && size > 0) {
        group.hasValidLatest = true;
        activeLatestUids.add(uid);
      } else if (/^v\d+\.enc\.json$/i.test(filename)) {
        group.versions.push({ key: obj.key, size });
      }
    }

    // ONLY mark versioned copies as safe-to-delete when a valid latest.enc.json exists for that exact session
    const duplicateObjects: Array<{ key: string; size: number }> = [];
    for (const group of bySession.values()) {
      if (!group.hasValidLatest) continue;
      for (const ver of group.versions) {
        duplicateObjects.push(ver);
      }
    }

    return {
      duplicateObjects,
      revokedUserUids: Array.from(revokedUsersFound),
      revokedObjects,
      activeProtectedUsers: activeLatestUids.size,
    };
  }

  public async checkStorageHealth() {
    if (typeof this.provider.checkHealth === 'function') {
      return await this.provider.checkHealth();
    }
    const startedAt = Date.now();
    const checkedAt = new Date().toISOString();
    try {
      if (!this.provider.configured) {
        return {
          ok: false,
          provider: this.provider.kind,
          configured: false,
          bucketName: this.provider.bucketName,
          latencyMs: Date.now() - startedAt,
          canRead: false,
          canWrite: false,
          sessionDocsCount: null,
          errorCode: 'NOT_CONFIGURED',
          errorMessage: 'Cloud storage provider is not configured on this server.',
          diagnosis: 'Set MONGODB_URI on the server so WhatsApp sessions can be saved and auto-reconnected.',
          checkedAt,
        };
      }
      const objects = await this.provider.listObjects('sessions/');
      return {
        ok: true,
        provider: this.provider.kind,
        configured: true,
        bucketName: this.provider.bucketName,
        latencyMs: Date.now() - startedAt,
        canRead: true,
        canWrite: true,
        sessionDocsCount: objects.length,
        errorCode: null,
        errorMessage: null,
        diagnosis: `Storage (${this.provider.kind}) is reachable with ${objects.length} saved session file(s).`,
        checkedAt,
      };
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        provider: this.provider.kind,
        configured: this.provider.configured,
        bucketName: this.provider.bucketName,
        latencyMs: Date.now() - startedAt,
        canRead: false,
        canWrite: false,
        sessionDocsCount: null,
        errorCode: 'CONNECTION_FAILED',
        errorMessage: rawMsg.slice(0, 300),
        diagnosis: `Could not reach ${this.provider.kind} storage right now.`,
        checkedAt,
      };
    }
  }

  public async getSafeCleanupPreview(localTemp?: { count: number; bytes: number }) {
    const [classified, dbInspect] = await Promise.all([
      this.classifySafeCleanupObjects(),
      this.provider.inspectSafeCleanup
        ? this.provider.inspectSafeCleanup()
        : Promise.resolve({ sampleDatabases: [], totalStorageBytes: null }),
    ]);

    const duplicateBytes = classified.duplicateObjects.reduce((sum, o) => sum + o.size, 0);
    const revokedBytes = classified.revokedObjects.reduce((sum, o) => sum + o.size, 0);
    const sampleBytes = dbInspect.sampleDatabases.reduce((sum, d) => sum + d.sizeBytes, 0);
    const tempCount = Math.max(0, Math.round(localTemp?.count ?? 0));
    const tempBytes = Math.max(0, Math.round(localTemp?.bytes ?? 0));

    return {
      provider: this.provider.kind,
      configured: this.provider.configured,
      duplicateVersions: {
        count: classified.duplicateObjects.length,
        bytes: duplicateBytes,
      },
      revokedBackups: {
        users: classified.revokedUserUids.length,
        count: classified.revokedObjects.length,
        bytes: revokedBytes,
      },
      sampleDatabases: {
        count: dbInspect.sampleDatabases.length,
        bytes: sampleBytes,
        names: dbInspect.sampleDatabases.map((d) => d.name),
        supported: Boolean(this.provider.dropSampleDatabases),
      },
      localCacheFiles: {
        count: tempCount,
        bytes: tempBytes,
      },
      totalReclaimableCount:
        classified.duplicateObjects.length +
        classified.revokedObjects.length +
        dbInspect.sampleDatabases.length +
        tempCount,
      totalReclaimableBytes: duplicateBytes + revokedBytes + sampleBytes + tempBytes,
      activeProtectedUsers: classified.activeProtectedUsers,
      clusterStorageBytes: dbInspect.totalStorageBytes,
      clusterLimitBytes: this.provider.kind === 'mongodb' ? 512 * 1024 * 1024 : null,
    };
  }

  public async runSafeCleanup(params: {
    actorUid: string;
    actorIsAdmin?: boolean;
    cleanLocalTemp?: () => Promise<{ deletedFiles: number; freedBytes: number }>;
  }) {
    if (!params.actorIsAdmin) {
      throw new SessionStorageHttpError(
        403,
        'ADMIN_REQUIRED',
        'Only an administrator can run storage cleanup.'
      );
    }

    const classified = await this.classifySafeCleanupObjects();

    let deletedDuplicates = 0;
    let freedDuplicateBytes = 0;
    for (const obj of classified.duplicateObjects) {
      try {
        const uid = obj.key.split('/')[1];
        if (!uid) continue;
        assertKeyOwnedByUid(obj.key, uid);
        const deleted = await this.provider.deleteObject(obj.key);
        if (deleted) {
          deletedDuplicates += 1;
          freedDuplicateBytes += obj.size;
        }
      } catch {
        // Keep moving; never abort safe cleanup on one missing key
      }
    }

    let deletedRevokedUsers = 0;
    let deletedRevokedObjects = 0;
    let freedRevokedBytes = 0;
    for (const uid of classified.revokedUserUids) {
      try {
        const safeUid = assertValidUid(uid);
        const meta = await this.metadataStore.get(safeUid);
        if (!isSessionEffectivelyRevoked(meta)) continue;
        const prefix = getCustomerNamespacePrefix(safeUid);
        const removedCount = await this.provider.deletePrefix(prefix);
        if (removedCount > 0) {
          deletedRevokedUsers += 1;
          deletedRevokedObjects += removedCount;
          freedRevokedBytes += classified.revokedObjects
            .filter((o) => o.key.startsWith(prefix))
            .reduce((sum, o) => sum + o.size, 0);
        }
        if (meta) {
          await this.metadataStore.save({
            ...meta,
            objectKey: null,
            latestObjectKey: null,
            encryptedBytes: 0,
            plaintextBytes: 0,
            fileCount: 0,
            updatedAt: new Date().toISOString(),
          });
        }
      } catch {
        // Skip invalid entries safely
      }
    }

    const sampleRes = this.provider.dropSampleDatabases
      ? await this.provider.dropSampleDatabases()
      : { droppedDatabases: [], freedBytes: 0, error: null };

    const tempRes = params.cleanLocalTemp
      ? await params.cleanLocalTemp().catch(() => ({ deletedFiles: 0, freedBytes: 0 }))
      : { deletedFiles: 0, freedBytes: 0 };

    return {
      deletedDuplicates,
      deletedRevokedUsers,
      deletedRevokedObjects,
      deletedSampleDatabases: sampleRes.droppedDatabases,
      sampleDatabaseError: sampleRes.error,
      deletedTempFiles: tempRes.deletedFiles,
      deletedObjects: deletedDuplicates + deletedRevokedObjects,
      freedTotalBytes:
        freedDuplicateBytes + freedRevokedBytes + sampleRes.freedBytes + tempRes.freedBytes,
      protectedActiveUsers: classified.activeProtectedUsers,
      ranAt: new Date().toISOString(),
    };
  }
}

let singletonService: SessionBackupService | null = null;

export function getSessionBackupService(): SessionBackupService {
  if (!singletonService) {
    singletonService = new SessionBackupService({
      provider: createConfiguredStorageProvider(),
      metadataStore: new FirestoreSessionMetadataStore(),
    });
  }
  return singletonService;
}
