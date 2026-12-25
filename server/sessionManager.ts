import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { BaileysManager } from './baileysManager.ts';
import {
  isSessionEffectivelyRevoked,
  isStorageQuotaOrAuthError,
  type SessionBackupService,
} from './sessionBackupService.ts';
import { isEncryptionConfigured } from './sessionEncryption.ts';
import { isMongoNetworkError } from './mongoStorageProvider.ts';
import { createNotification, sendPushOnlyToUser } from './notificationService.ts';
import {
  assertValidUid,
  isBaileysAuthFilename,
  validateSessionBundlePayload,
} from '../src/utils/sessionStorage.ts';
import {
  ReconnectionQueue,
  type ConnectionFailureCategory,
} from '../src/utils/connectionRecovery.ts';
import type { WhatsAppStateSnapshot } from '../src/types/whatsapp.ts';

export interface WorkerFactoryParams {
  uid: string;
  baseDir: string;
  authDir: string;
  /** When true, worker loads saved state without immediately opening a socket. */
  skipAutoStartSocket?: boolean;
}

export interface ManagedWorkerHandle {
  readonly ownerUid: string;
  getAuthDir(): string;
  getSnapshot(): WhatsAppStateSnapshot;
  subscribe(listener: (snapshot: WhatsAppStateSnapshot) => void): () => void;
  setAuthStateUpdateListener(listener: (() => void) | null): void;
  setSessionLifecycleListener?(
    listener: {
      onRevoked?: (reason: string) => void;
      onConnected?: () => void;
      onExpiredPause?: (reason: string) => void;
    } | null
  ): void;
  hasLocalRegisteredCreds?(): Promise<boolean>;
  markRevokedFromMetadata?(reason?: string | null): void;
  isLicenseExpiredNow?(): boolean;
  pauseForExpiredLicense?(reason?: string): Promise<WhatsAppStateSnapshot>;
  disconnect(resetAuth?: boolean): Promise<WhatsAppStateSnapshot>;
  reconnect(): Promise<WhatsAppStateSnapshot>;
  forceReconnectWithAuthOnDisk?(): Promise<WhatsAppStateSnapshot>;
  updateLicenseConfig(config: Record<string, unknown>): Promise<unknown>;
  sendDirectTextMessage?(phoneOrJid: string, text: string): Promise<void>;
  isBroadcastSocketLive?(): boolean;
  prepareBroadcastRecipients?(
    direct: Array<{ jid: string; kind: 'direct' | 'group'; name: string; subtitle?: string }>,
    groups: Array<{ jid: string; kind: 'direct' | 'group'; name: string; subtitle?: string }>
  ): Promise<{
    valid: Array<{ jid: string; kind: 'direct' | 'group'; name: string; subtitle?: string }>;
    skipped: Array<{ jid: string; name: string; kind: 'direct' | 'group'; reason: string }>;
  }>;
  sendBroadcastText?(jid: string, text: string): Promise<void>;
  shutdown(): Promise<void>;
}

export interface CustomerWorkerSummary {
  uid: string;
  status: string;
  socketLive: boolean;
  hasSavedSession: boolean;
  lastActiveAt: string;
  createdAt: string;
  leaseHeld: boolean;
  failureCategory?: ConnectionFailureCategory;
  disconnectReason?: string | null;
  retryAttempts?: number;
  lastMessageProcessedAt?: string | null;
  lastRecoveryAt?: string | null;
}

export interface MultiCustomerSessionManagerOptions {
  baseRootDir?: string;
  maxConcurrentWorkers?: number;
  idleTimeoutMs?: number;
  leaseRenewIntervalMs?: number;
  sessionBackups?: SessionBackupService;
  workerFactory?: (params: WorkerFactoryParams) => ManagedWorkerHandle;
  onWorkerConnected?: (uid: string) => void;
  onWorkerRevoked?: (uid: string, reason: string) => void;
  onWorkerExpiredPause?: (uid: string, reason: string) => void;
}

export class WorkerManagerError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export interface LiveConnectedSummary {
  connected: number;
  activeWorkers: number;
  reconnecting: number;
  maxConcurrentWorkers: number;
  updatedAt: string;
}

interface WorkerEntry {
  uid: string;
  worker: ManagedWorkerHandle;
  baseDir: string;
  createdAtMs: number;
  lastActiveAtMs: number;
  leaseHeld: boolean;
  unsubscribeLive?: () => void;
}

/**
 * Multi-customer WhatsApp session worker manager.
 * Guarantees:
 * - Strictly 1 isolated Baileys worker & filesystem namespace per Firebase UID.
 * - Per-UID mutex + distributed Firestore lease lock to prevent duplicate workers.
 * - Automatic encrypted R2 session restore on ephemeral disk startup.
 * - Concurrency limits & idle eviction without disrupting active connected customers.
 * - Zero cross-customer event, storage, or credential leakage.
 */
export class MultiCustomerSessionManager {
  private readonly baseRootDir: string;
  private readonly maxConcurrentWorkers: number;
  private readonly idleTimeoutMs: number;
  private readonly leaseRenewIntervalMs: number;
  private readonly sessionBackups: SessionBackupService | null;
  private readonly workerFactory: (params: WorkerFactoryParams) => ManagedWorkerHandle;
  private readonly onWorkerConnectedCb?: (uid: string) => void;
  private readonly onWorkerRevokedCb?: (uid: string, reason: string) => void;
  private readonly onWorkerExpiredPauseCb?: (uid: string, reason: string) => void;

  private readonly workers = new Map<string, WorkerEntry>();
  private readonly spawnMutexes = new Map<string, Promise<unknown>>();
  private readonly reconnectionQueue = new ReconnectionQueue();
  private readonly distributedLeasesEnabled: boolean;
  private readonly lastSpawnRestoreByUid = new Map<
    string,
    {
      outcome: 'restored' | 'revoked' | 'skipped' | 'none';
      reason?: string | null;
      error?: { status: number; code: string; message: string } | null;
    }
  >();
  private leaseRenewTimer: ReturnType<typeof setInterval> | null = null;
  private idleSweepTimer: ReturnType<typeof setInterval> | null = null;
  private liveCountTimer: ReturnType<typeof setInterval> | null = null;
  private readonly liveCountListeners = new Set<(summary: LiveConnectedSummary) => void>();
  private lastEmittedLiveCountKey = '';
  private shuttingDown = false;
  private storageCapCooldownUntilMs = 0;
  private lastStorageCapAtMs = 0;
  private lastStorageCapMessage = '';
  private static readonly STORAGE_CAP_COOLDOWN_MS = 5 * 60_000;
  private static readonly METADATA_TIMEOUT_MS = 12_000;
  private static readonly RESTORE_TIMEOUT_MS = 75_000;
  private static readonly SLOW_RESTORE_TIMEOUT_MS = 180_000;
  private static readonly DISCOVERY_RETRY_COOLDOWN_MS = 60_000;
  private static readonly REVOKED_NOTIFY_COOLDOWN_MS = 30 * 60_000;
  // Never permanently drop an active-license, non-revoked customer after 2 transient failures.
  private static readonly MISSING_BACKUP_DROP_AFTER_ATTEMPTS = Number.POSITIVE_INFINITY;
  private readonly missingBackupAttemptsByUid = new Map<string, number>();
  // Users whose restore timed out get single-file serialized retries with extra headroom so big bundles finish cleanly
  private readonly slowRestoreUids = new Set<string>();
  private slowRestoreChain: Promise<void> = Promise.resolve();
  // Notify at most once per server boot/update per user (or when user explicitly taps Reconnect)
  private readonly announcedConnectUids = new Set<string>();
  private readonly pendingManualConnectNotify = new Set<string>();
  private readonly lastRevokedNotifyAtMs = new Map<string, number>();

  private getRestoreTimeoutMs(uid: string): number {
    return this.slowRestoreUids.has(uid)
      ? MultiCustomerSessionManager.SLOW_RESTORE_TIMEOUT_MS
      : MultiCustomerSessionManager.RESTORE_TIMEOUT_MS;
  }

  private async runWithRestoreSlot<T>(uid: string, task: () => Promise<T>): Promise<T> {
    if (!this.slowRestoreUids.has(uid)) {
      return task();
    }
    const prev = this.slowRestoreChain;
    let release!: () => void;
    this.slowRestoreChain = new Promise<void>((resolve) => {
      release = resolve;
    });
    await prev;
    try {
      return await task();
    } finally {
      release();
    }
  }

  private async withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
      return await Promise.race([
        promise,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            reject(new WorkerManagerError(504, 'TIMEOUT', `${label} timed out after ${Math.round(ms / 1000)}s.`));
          }, ms);
          if (typeof timer.unref === 'function') timer.unref();
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private isStorageCapCoolingDown(): boolean {
    return Date.now() < this.storageCapCooldownUntilMs;
  }

  private tripStorageCapCooldown(err: unknown): void {
    if (!isStorageQuotaOrAuthError(err)) return;
    const msg = err instanceof Error ? err.message : String(err);
    if (/RESOURCE_EXHAUSTED/i.test(msg)) return;
    if (/cap exceeded|download bandwidth|transaction \(class|quota exceeded/i.test(msg)) {
      const now = Date.now();
      this.storageCapCooldownUntilMs = now + MultiCustomerSessionManager.STORAGE_CAP_COOLDOWN_MS;
      this.lastStorageCapAtMs = now;
      this.lastStorageCapMessage = msg;
      console.error(
        '[session-manager] cloud storage cap exceeded — pausing background cloud restores for 5m:',
        { until: new Date(this.storageCapCooldownUntilMs).toISOString(), error: msg }
      );
    }
  }

  constructor(options: MultiCustomerSessionManagerOptions = {}) {
    this.baseRootDir = path.resolve(
      options.baseRootDir ?? path.join(process.cwd(), '.baileys_customers')
    );
    const envLimit = Number(process.env.MAX_CONCURRENT_WORKERS);
    this.maxConcurrentWorkers = Math.max(
      1,
      options.maxConcurrentWorkers ?? (Number.isFinite(envLimit) && envLimit > 0 ? Math.floor(envLimit) : 200)
    );
    this.idleTimeoutMs = Math.max(60_000, options.idleTimeoutMs ?? 30 * 60 * 1000);
    this.leaseRenewIntervalMs = Math.max(10_000, options.leaseRenewIntervalMs ?? 5 * 60_000);
    this.sessionBackups = options.sessionBackups ?? null;
    this.onWorkerConnectedCb = options.onWorkerConnected;
    this.onWorkerRevokedCb = options.onWorkerRevoked;
    this.onWorkerExpiredPauseCb = options.onWorkerExpiredPause;
    this.workerFactory =
      options.workerFactory ??
      (({ uid, baseDir, skipAutoStartSocket }) =>
        new BaileysManager({
          ownerUid: uid,
          baseDir,
          autoInit: true,
          autoStartSocket: !skipAutoStartSocket,
        }) as unknown as ManagedWorkerHandle);

    const enableLeaseRenewal =
      Boolean(options.leaseRenewIntervalMs) || process.env.ENABLE_DISTRIBUTED_LEASES === 'true';
    this.distributedLeasesEnabled = enableLeaseRenewal;
    this.startBackgroundMaintenance(enableLeaseRenewal);
  }

  private startBackgroundMaintenance(enableLeaseRenewal: boolean): void {
    if (enableLeaseRenewal) {
      this.leaseRenewTimer = setInterval(() => {
        if (this.shuttingDown || !this.sessionBackups) return;
        for (const entry of this.workers.values()) {
          if (!entry.leaseHeld) continue;
          void this.sessionBackups
            .acquireWorkerLease(entry.uid, 'primary')
            .catch((err) => {
              entry.leaseHeld = false;
              console.warn('[session-manager] lease renewal lost for customer:', {
                uid: entry.uid,
                error: err instanceof Error ? err.message : 'Lease conflict',
              });
            });
        }
      }, this.leaseRenewIntervalMs);
      if (typeof this.leaseRenewTimer.unref === 'function') this.leaseRenewTimer.unref();
    }

    this.idleSweepTimer = setInterval(() => {
      if (this.shuttingDown) return;
      void this.evictIdleWorkers();
    }, 60_000);
    if (typeof this.idleSweepTimer.unref === 'function') this.idleSweepTimer.unref();

    // Lightweight 3s in-memory diff emitter (zero DB reads) so silent socket drops reflect immediately for admins
    this.liveCountTimer = setInterval(() => {
      if (this.shuttingDown || this.liveCountListeners.size === 0) return;
      this.emitLiveCountIfChanged();
    }, 3_000);
    if (typeof this.liveCountTimer.unref === 'function') this.liveCountTimer.unref();
  }

  public getLiveConnectedSummary(): LiveConnectedSummary {
    let connected = 0;
    let reconnecting = 0;
    for (const entry of this.workers.values()) {
      const snap = entry.worker.getSnapshot();
      if (snap.socketLive || snap.status === 'connected') {
        connected += 1;
      } else if (snap.status === 'connecting' || snap.recoveryInProgress) {
        reconnecting += 1;
      }
    }
    return {
      connected,
      activeWorkers: this.workers.size,
      reconnecting,
      maxConcurrentWorkers: this.maxConcurrentWorkers,
      updatedAt: new Date().toISOString(),
    };
  }

  public subscribeLiveCount(listener: (summary: LiveConnectedSummary) => void): () => void {
    this.liveCountListeners.add(listener);
    const current = this.getLiveConnectedSummary();
    this.lastEmittedLiveCountKey = `${current.connected}:${current.activeWorkers}:${current.reconnecting}:${current.maxConcurrentWorkers}`;
    return () => {
      this.liveCountListeners.delete(listener);
    };
  }

  private emitLiveCountIfChanged(): void {
    if (this.liveCountListeners.size === 0) return;
    const summary = this.getLiveConnectedSummary();
    const key = `${summary.connected}:${summary.activeWorkers}:${summary.reconnecting}:${summary.maxConcurrentWorkers}`;
    if (key === this.lastEmittedLiveCountKey) return;
    this.lastEmittedLiveCountKey = key;
    for (const listener of this.liveCountListeners) {
      try {
        listener(summary);
      } catch {
        // Never let a WS listener error disrupt worker lifecycle
      }
    }
  }

  public getCustomerBaseDir(uid: string): string {
    const safeUid = assertValidUid(uid);
    const resolved = path.resolve(this.baseRootDir, safeUid);
    if (!resolved.startsWith(this.baseRootDir + path.sep)) {
      throw new WorkerManagerError(400, 'INVALID_UID_PATH', 'Invalid customer session namespace.');
    }
    return resolved;
  }

  public getCustomerAuthDir(uid: string): string {
    return path.resolve(this.getCustomerBaseDir(uid), 'auth');
  }

  private withUidMutex<T>(uid: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.spawnMutexes.get(uid) ?? Promise.resolve();
    const next = prev.catch(() => undefined).then(fn);
    const tail = next.catch(() => undefined).finally(() => {
      if (this.spawnMutexes.get(uid) === tail) {
        this.spawnMutexes.delete(uid);
      }
    });
    this.spawnMutexes.set(uid, tail);
    return next;
  }

  private async hasLocalCreds(authDir: string): Promise<boolean> {
    try {
      await fs.access(path.join(authDir, 'creds.json'));
      return true;
    } catch {
      return false;
    }
  }

  private async hasLocalRegisteredCredsFile(authDir: string): Promise<boolean> {
    try {
      const raw = await fs.readFile(path.join(authDir, 'creds.json'), 'utf8');
      const parsed = JSON.parse(raw) as { registered?: boolean };
      return Boolean(parsed.registered);
    } catch {
      return false;
    }
  }

  private isCloudBackupReady(): boolean {
    if (!this.sessionBackups) return false;
    const providerConfigured =
      typeof this.sessionBackups.isProviderConfigured === 'function'
        ? this.sessionBackups.isProviderConfigured()
        : this.sessionBackups.getProviderKind() === 'mock';
    if (!providerConfigured) return false;
    return isEncryptionConfigured() || this.sessionBackups.getProviderKind() === 'mock';
  }

  private hasRecoverableMeta(
    meta:
      | {
          provider?: string | null;
          sessionRevoked?: boolean;
          revokedReason?: string | null;
          backupVersion?: number;
          latestObjectKey?: string | null;
          objectKey?: string | null;
        }
      | null
      | undefined
  ): boolean {
    if (!meta || isSessionEffectivelyRevoked(meta)) return false;
    const currentProvider = this.sessionBackups?.getProviderKind();
    if (meta.provider && currentProvider && meta.provider !== currentProvider) {
      return false;
    }
    return Boolean(
      (meta.backupVersion ?? 0) > 0 || meta.latestObjectKey || meta.objectKey
    );
  }

  private async tryRestoreFromR2(
    uid: string,
    authDir: string
  ): Promise<{
    outcome: 'restored' | 'revoked' | 'skipped' | 'none';
    reason?: string | null;
    error?: { status: number; code: string; message: string } | null;
  }> {
    if (!this.sessionBackups) return { outcome: 'skipped' };

    const meta = await this.withTimeout(
      this.sessionBackups.getSessionMetadata(uid),
      MultiCustomerSessionManager.METADATA_TIMEOUT_MS,
      'Reading session metadata'
    ).catch((err) => {
      console.warn('[session-manager] failed to read session metadata before restore:', {
        uid,
        error: err instanceof Error ? err.message : String(err),
      });
      return null;
    });
    if (isSessionEffectivelyRevoked(meta)) {
      return {
        outcome: 'revoked',
        reason:
          meta?.revokedReason ||
          'Your previous WhatsApp session was logged out or removed from Linked Devices and cannot be restored. Start a fresh pairing using your registered phone number or QR code.',
      };
    }

    if (await this.hasLocalCreds(authDir)) return { outcome: 'skipped' };
    const providerConfigured =
      typeof this.sessionBackups.isProviderConfigured === 'function'
        ? this.sessionBackups.isProviderConfigured()
        : this.sessionBackups.getProviderKind() === 'mock';
    if (!providerConfigured) {
      console.warn('[session-manager] skipping cloud session restore because R2/B2 storage is not configured.');
      return {
        outcome: 'skipped',
        reason: 'STORAGE_NOT_CONFIGURED',
        error: {
          status: 503,
          code: 'STORAGE_NOT_CONFIGURED',
          message: 'Cloud backup storage (B2/R2) is not configured on the server. Restore cannot run until storage credentials are set.',
        },
      };
    }
    if (!isEncryptionConfigured() && this.sessionBackups.getProviderKind() !== 'mock') {
      console.warn('[session-manager] skipping cloud session restore because SESSION_ENCRYPTION_KEY is not configured.');
      return {
        outcome: 'skipped',
        reason: 'MISSING_ENCRYPTION_KEY',
        error: {
          status: 503,
          code: 'MISSING_ENCRYPTION_KEY',
          message: 'SESSION_ENCRYPTION_KEY is missing on the server. Restore cannot decrypt your saved session until it is set.',
        },
      };
    }
    if (this.isStorageCapCoolingDown()) {
      return {
        outcome: 'skipped',
        reason: 'STORAGE_CAP_EXCEEDED',
        error: {
          status: 503,
          code: 'AccessDenied',
          message: this.lastStorageCapMessage || 'Cloud storage cap exceeded; restores are temporarily paused.',
        },
      };
    }

    for (let attempt = 1; attempt <= 2; attempt += 1) {
      try {
        const result = await this.runWithRestoreSlot(uid, () =>
          this.withTimeout(
            this.sessionBackups!.restoreSessionToDir({
              actorUid: uid,
              targetUid: uid,
              sessionId: 'primary',
              targetDir: authDir,
              forceTakeover: true,
            }),
              this.getRestoreTimeoutMs(uid),
              'Restoring saved session'
            )
          );
        this.slowRestoreUids.delete(uid);
        if (result.restored) {
          if (meta?.sessionRevoked) {
            void this.sessionBackups.clearSessionRevoked(uid).catch(() => undefined);
          }
          console.log('[session-manager] restored session from cloud storage:', {
            uid,
            version: result.version,
            files: result.fileCount,
            provider: this.sessionBackups.getProviderKind(),
          });
          return { outcome: 'restored' };
        }
        if (result.reason === 'SESSION_REVOKED') {
          return {
            outcome: 'revoked',
            reason:
              'Your previous WhatsApp session was logged out or removed from Linked Devices and cannot be restored. Start a fresh pairing using your registered phone number or QR code.',
          };
        }
        console.warn('[session-manager] cloud restore returned no backup:', {
          uid,
          reason: result.reason ?? 'NO_BACKUP_FOUND',
          provider: this.sessionBackups.getProviderKind(),
          backupVersion: meta?.backupVersion ?? 0,
          hasLatestKey: Boolean(meta?.latestObjectKey),
          hasObjectKey: Boolean(meta?.objectKey),
        });
        return { outcome: 'none', reason: result.reason ?? 'NO_BACKUP_FOUND' };
      } catch (err) {
        const errObj = err as { statusCode?: number; status?: number; code?: string; name?: string; message?: string };
        const status =
          typeof errObj?.statusCode === 'number'
            ? errObj.statusCode
            : typeof errObj?.status === 'number'
              ? errObj.status
              : 503;
        const msg = err instanceof Error ? err.message : String(err);
        const isQuota = isStorageQuotaOrAuthError(err);
        if (isQuota) {
          this.tripStorageCapCooldown(err);
        }
        const errCode =
          typeof errObj?.code === 'string' && errObj.code.trim()
            ? errObj.code.trim()
            : typeof errObj?.name === 'string' && errObj.name.trim()
              ? errObj.name.trim()
              : 'RESTORE_FAILED';
        const isTimeoutOrNetwork =
          isMongoNetworkError(err) || errCode === 'TIMEOUT' || errCode === 'MONGODB_TIMEOUT';
        if (isTimeoutOrNetwork) {
          // Put this user into single-file serialized retry mode on the next queue pass
          this.slowRestoreUids.add(uid);
        }
        // Do NOT stack overlapping retries on top of a timed-out MongoDB download; let the queue retry cleanly
        const isPermanent =
          isQuota ||
          isTimeoutOrNetwork ||
          errCode === 'DECRYPTION_FAILED' ||
          errCode === 'CORRUPTED_BACKUP' ||
          errCode === 'INVALID_SESSION_BUNDLE' ||
          errCode === 'MISSING_ENCRYPTION_KEY' ||
          errCode === 'STORAGE_NOT_CONFIGURED' ||
          errCode === 'FORBIDDEN_NAMESPACE';
        const friendlyMsg = isTimeoutOrNetwork
          ? `Cloud storage timed out (${msg}). Retrying automatically one at a time.`
          : msg;
        console.warn('[session-manager] cloud session restore attempt failed:', {
          uid,
          attempt,
          error: msg,
        });
        if (attempt < 2 && !isPermanent) {
          await new Promise((r) => setTimeout(r, 1200));
        } else {
          return {
            outcome: 'none',
            reason: friendlyMsg,
            error: {
              status: isTimeoutOrNetwork ? 503 : status,
              code: isTimeoutOrNetwork ? 'STORAGE_TIMEOUT' : errCode,
              message: friendlyMsg,
            },
          };
        }
      }
    }
    return { outcome: 'none' };
  }

  private async evictIdleWorkers(forceDisconnected = false): Promise<number> {
    const now = Date.now();
    let evicted = 0;
    for (const [uid, entry] of Array.from(this.workers.entries())) {
      const snap = entry.worker.getSnapshot();
      const idleFor = now - entry.lastActiveAtMs;
      const isBusy =
        snap.socketLive ||
        snap.status === 'connected' ||
        snap.status === 'connecting' ||
        snap.status === 'qr' ||
        snap.status === 'pairing' ||
        (snap.hasSavedSession && !snap.removedFromPhone);
      if (!isBusy && (forceDisconnected || idleFor >= this.idleTimeoutMs)) {
        await this.stopWorker(uid);
        evicted += 1;
      }
    }
    return evicted;
  }

  public getExistingWorker(uid: string): ManagedWorkerHandle | null {
    const safeUid = assertValidUid(uid);
    const entry = this.workers.get(safeUid);
    if (!entry) return null;
    entry.lastActiveAtMs = Date.now();
    return entry.worker;
  }

  public async getOrCreateWorker(
    uid: string,
    options?: { skipCloudRestore?: boolean; skipAutoStartSocket?: boolean }
  ): Promise<ManagedWorkerHandle> {
    if (this.shuttingDown) {
      throw new WorkerManagerError(503, 'SERVER_SHUTTING_DOWN', 'Server is shutting down. Try again shortly.');
    }
    const safeUid = assertValidUid(uid);

    const existingFast = this.workers.get(safeUid);
    if (existingFast) {
      existingFast.lastActiveAtMs = Date.now();
      return existingFast.worker;
    }

    return this.withUidMutex(safeUid, async () => {
      const existing = this.workers.get(safeUid);
      if (existing) {
        existing.lastActiveAtMs = Date.now();
        return existing.worker;
      }

      if (this.workers.size >= this.maxConcurrentWorkers) {
        await this.evictIdleWorkers(false);
        if (this.workers.size >= this.maxConcurrentWorkers) {
          await this.evictIdleWorkers(true);
        }
        if (this.workers.size >= this.maxConcurrentWorkers) {
          throw new WorkerManagerError(
            503,
            'WORKER_LIMIT_REACHED',
            'Active WhatsApp worker capacity is temporarily full. Please retry shortly.'
          );
        }
      }

      const baseDir = this.getCustomerBaseDir(safeUid);
      const authDir = path.resolve(baseDir, 'auth');
      let leaseHeld = false;

      if (this.sessionBackups && this.distributedLeasesEnabled) {
        try {
          await this.withTimeout(
            this.sessionBackups.acquireWorkerLease(safeUid, 'primary', Date.now(), {
              forceTakeover: true,
            }),
            MultiCustomerSessionManager.METADATA_TIMEOUT_MS,
            'Acquiring worker lease'
          );
          leaseHeld = true;
        } catch (err) {
          const msg =
            err instanceof Error ? err.message : 'Your session is syncing. Please try again shortly.';
          throw new WorkerManagerError(409, 'LEASE_HELD_BY_ANOTHER_WORKER', msg);
        }
      }

      try {
        await fs.mkdir(authDir, { recursive: true });
        const skipRestore = Boolean(options?.skipCloudRestore);
        if (skipRestore) {
          this.reconnectionQueue.remove(safeUid);
        }
        const restoreOutcome = skipRestore
          ? { outcome: 'skipped' as const }
          : await this.tryRestoreFromR2(safeUid, authDir);
        if (!skipRestore) {
          this.lastSpawnRestoreByUid.set(safeUid, restoreOutcome);
        }

        const worker = this.workerFactory({
          uid: safeUid,
          baseDir,
          authDir,
          ...(options?.skipAutoStartSocket ? { skipAutoStartSocket: true } : {}),
        });

        if (restoreOutcome.outcome === 'revoked') {
          worker.markRevokedFromMetadata?.(restoreOutcome.reason);
        }

        // Coalesce creds.update strictly under this customer's UID namespace
        worker.setAuthStateUpdateListener(() => {
          if (!this.sessionBackups) return;
          if (!isEncryptionConfigured() && this.sessionBackups.getProviderKind() !== 'mock') return;
          this.sessionBackups.scheduleBackup({
            uid: safeUid,
            sessionId: 'primary',
            authDir: worker.getAuthDir(),
          });
        });

        // Persist revocation / clear revocation strictly scoped to this customer UID
        worker.setSessionLifecycleListener?.({
          onRevoked: (reason) => {
            this.cachedRevokedUids.add(safeUid);
            this.cachedDiscoveredUids.delete(safeUid);
            if (this.sessionBackups) {
              void this.sessionBackups.markSessionRevoked(safeUid, reason).catch((err) => {
                console.warn('[session-manager] failed to persist session revocation:', {
                  uid: safeUid,
                  error: err instanceof Error ? err.message : 'Unknown error',
                });
              });
            }
            // Important disconnect event: persist in notification centre AND push to user devices (deduped 30m)
            const lastRevokedAt = this.lastRevokedNotifyAtMs.get(safeUid) ?? 0;
            const nowRevokeMs = Date.now();
            if (nowRevokeMs - lastRevokedAt >= MultiCustomerSessionManager.REVOKED_NOTIFY_COOLDOWN_MS) {
              this.lastRevokedNotifyAtMs.set(safeUid, nowRevokeMs);
              const detail =
                typeof reason === 'string' && reason.trim()
                  ? reason.trim().slice(0, 220)
                  : 'Your WhatsApp session was unlinked from Linked Devices. Open Pair to reconnect.';
              void createNotification({
                recipientUid: safeUid,
                recipientRole: 'customer',
                type: 'whatsapp_disconnected',
                title: 'WhatsApp Disconnected',
                message: detail,
                severity: 'important',
                linkTab: 'pair',
                persistInApp: true,
              }).catch(() => undefined);
            }
            this.onWorkerRevokedCb?.(safeUid, reason);
            this.emitLiveCountIfChanged();
          },
          onConnected: () => {
            this.reconnectionQueue.markSuccess(safeUid);
            this.cachedRevokedUids.delete(safeUid);
            this.cachedDiscoveredUids.add(safeUid);
            this.lastRevokedNotifyAtMs.delete(safeUid);
            this.onWorkerConnectedCb?.(safeUid);
            this.emitLiveCountIfChanged();
            if (this.sessionBackups) {
              void this.sessionBackups.clearSessionRevoked(safeUid).catch(() => undefined);
              if (
                this.isCloudBackupReady() &&
                typeof this.sessionBackups.backupSessionFromDir === 'function'
              ) {
                void this.sessionBackups
                  .backupSessionFromDir({
                    uid: safeUid,
                    sessionId: 'primary',
                    authDir: worker.getAuthDir(),
                  })
                  .catch((err) => {
                    console.warn('[session-manager] immediate post-connect cloud backup failed:', {
                      uid: safeUid,
                      error: err instanceof Error ? err.message : String(err),
                    });
                  });
              }
            }
            // Only send a push alert ONCE per server update/restart OR when user manually tapped Reconnect.
            // Routine background reconnects & socket blips stay completely silent (zero spam!).
            const isManual = this.pendingManualConnectNotify.delete(safeUid);
            const isFirstAfterBoot = !this.announcedConnectUids.has(safeUid);
            if (isManual || isFirstAfterBoot) {
              this.announcedConnectUids.add(safeUid);
              void sendPushOnlyToUser({
                uid: safeUid,
                type: 'whatsapp_connected',
                title: 'WhatsApp Connected',
                message: 'Your PHANTOM WhatsApp session is online.',
                severity: 'info',
                linkTab: 'pair',
              }).catch(() => undefined);
            }
          },
          onExpiredPause: (reason) => {
            this.reconnectionQueue.remove(safeUid);
            this.onWorkerExpiredPauseCb?.(safeUid, reason);
            this.emitLiveCountIfChanged();
            void this.backupSessionNow(safeUid);
          },
        });

        let unsubscribeLive: (() => void) | undefined;
        try {
          unsubscribeLive = worker.subscribe(() => {
            this.emitLiveCountIfChanged();
          });
        } catch {
          unsubscribeLive = undefined;
        }

        const nowMs = Date.now();
        this.workers.set(safeUid, {
          uid: safeUid,
          worker,
          baseDir,
          createdAtMs: nowMs,
          lastActiveAtMs: nowMs,
          leaseHeld,
          unsubscribeLive,
        });
        this.emitLiveCountIfChanged();
        return worker;
      } catch (err) {
        if (leaseHeld && this.sessionBackups) {
          await this.sessionBackups.releaseWorkerLease(safeUid).catch(() => undefined);
        }
        throw err;
      }
    });
  }

  public async getOrCreateBaileys(
    uid: string,
    options?: { skipCloudRestore?: boolean }
  ): Promise<BaileysManager> {
    const worker = await this.getOrCreateWorker(uid, options);
    return worker as unknown as BaileysManager;
  }

  public async subscribeCustomer(
    uid: string,
    listener: (snapshot: WhatsAppStateSnapshot) => void
  ): Promise<() => void> {
    const worker = await this.getOrCreateWorker(uid);
    return worker.subscribe(listener);
  }

  public async backupSessionNow(uid: string): Promise<void> {
    if (!this.sessionBackups || !this.isCloudBackupReady()) return;
    const safeUid = assertValidUid(uid);
    const entry = this.workers.get(safeUid);
    if (!entry) return;
    try {
      const hasLocal = await this.hasLocalRegisteredCredsFile(entry.worker.getAuthDir());
      if (!hasLocal) return;
      if (typeof this.sessionBackups.backupSessionFromDir === 'function') {
        await this.sessionBackups.backupSessionFromDir({
          uid: safeUid,
          sessionId: 'primary',
          authDir: entry.worker.getAuthDir(),
        });
      }
    } catch {
      // Non-fatal; local archive copy still exists
    }
  }

  public async disconnectCustomerNonDestructive(uid: string): Promise<void> {
    const safeUid = assertValidUid(uid);
    this.reconnectionQueue.remove(safeUid);
    const entry = this.workers.get(safeUid);
    if (!entry) return;
    await entry.worker
      .updateLicenseConfig({
        source: 'firebase',
        active: false,
        isLifetime: false,
        expiresAt: null,
      })
      .catch(() => undefined);
    await this.backupSessionNow(safeUid);
    if (typeof entry.worker.pauseForExpiredLicense === 'function') {
      await entry.worker
        .pauseForExpiredLicense(
          'Your licence has expired or been revoked. Your WhatsApp credentials are saved — renew to reconnect automatically.'
        )
        .catch(() => undefined);
      return;
    }
    await entry.worker.disconnect(false).catch(() => undefined);
  }

  /**
   * Zero-Firestore-cost sweep across all loaded workers: pauses any active or
   * connecting bot whose server-managed licence/trial timestamp has elapsed while
   * safely preserving local + cloud WhatsApp credentials for auto-reconnect.
   */
  public async enforceExpiredLicensesOnLoadedWorkers(): Promise<number> {
    const { getFreeAccessStateSync } = await import('./freeAccessService.ts');
    if (getFreeAccessStateSync().active) {
      return 0;
    }
    let paused = 0;
    for (const [uid, entry] of Array.from(this.workers.entries())) {
      const snap = entry.worker.getSnapshot();
      if (!snap.socketLive && snap.status !== 'connected' && snap.status !== 'connecting') {
        continue;
      }
      if (typeof entry.worker.isLicenseExpiredNow === 'function' && entry.worker.isLicenseExpiredNow()) {
        await this.disconnectCustomerNonDestructive(uid);
        paused += 1;
      }
    }
    return paused;
  }

  public async updateCustomerLicenseIfLoaded(
    uid: string,
    config: Record<string, unknown>
  ): Promise<void> {
    const safeUid = assertValidUid(uid);
    const entry = this.workers.get(safeUid);
    if (!entry) return;
    await entry.worker.updateLicenseConfig(config).catch(() => undefined);
  }

  /**
   * Immediately updates a customer's live licence config and restores/reconnects
   * their WhatsApp bot from local storage or encrypted cloud backup — even if
   * the worker is not currently loaded in memory (e.g., after a Railway restart,
   * expiry, or reinstatement). Resets any pending reconnect backoff so activation
   * takes effect instantaneously.
   */
  public async ensureCustomerReconnected(
    uid: string,
    licenseConfig?: Record<string, unknown>
  ): Promise<boolean> {
    if (this.shuttingDown) return false;
    const safeUid = assertValidUid(uid);
    this.reconnectionQueue.remove(safeUid);

    const existing = this.workers.get(safeUid);
    if (existing) {
      if (licenseConfig) {
        await existing.worker.updateLicenseConfig(licenseConfig).catch(() => undefined);
      }
      const snap = existing.worker.getSnapshot();
      if (snap.socketLive && snap.status === 'connected') {
        return true;
      }
      if (snap.removedFromPhone && snap.failureCategory === 'auth_revoked') {
        return false;
      }
      const hasLocalReg = existing.worker.hasLocalRegisteredCreds
        ? await existing.worker.hasLocalRegisteredCreds()
        : snap.hasSavedSession;
      if (!hasLocalReg && this.sessionBackups) {
        const meta = await this.sessionBackups.getSessionMetadata(safeUid).catch(() => null);
        if (isSessionEffectivelyRevoked(meta)) {
          return false;
        }
        if (!this.hasRecoverableMeta(meta)) {
          return false;
        }
      } else if (!hasLocalReg && !snap.hasSavedSession) {
        return false;
      }
      try {
        await this.reconnectWithR2Restore(safeUid);
        this.reconnectionQueue.markSuccess(safeUid);
        return true;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Reconnect failed';
        const isRevoked =
          err instanceof WorkerManagerError && err.code === 'SESSION_REVOKED';
        if (!isRevoked) {
          this.reconnectionQueue.markFailure(safeUid, msg, 'network_interruption');
        }
        return false;
      }
    }

    // Worker not in memory yet — check if a non-revoked saved session exists locally or in cloud backup
    const authDir = this.getCustomerAuthDir(safeUid);
    const hasLocal = await this.hasLocalRegisteredCredsFile(authDir);
    const meta = this.sessionBackups
      ? await this.sessionBackups.getSessionMetadata(safeUid).catch(() => null)
      : null;
    if (isSessionEffectivelyRevoked(meta)) return false;
    const hasCloudBackup = this.hasRecoverableMeta(meta);
    if (!hasLocal && !hasCloudBackup) {
      return false;
    }

    try {
      const worker = await this.getOrCreateWorker(safeUid);
      if (licenseConfig) {
        await worker.updateLicenseConfig(licenseConfig).catch(() => undefined);
      }
      await this.reconnectWithR2Restore(safeUid);
      this.reconnectionQueue.markSuccess(safeUid);
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Restore and reconnect failed';
      const isRevoked =
        err instanceof WorkerManagerError && err.code === 'SESSION_REVOKED';
      if (!isRevoked) {
        this.reconnectionQueue.markFailure(safeUid, msg, 'network_interruption');
      }
      return false;
    }
  }

  public async reconnectCustomerIfLoaded(uid: string): Promise<boolean> {
    return this.ensureCustomerReconnected(uid);
  }

  public async hasRecoverableCloudBackup(uid: string): Promise<boolean> {
    if (!this.sessionBackups) return false;
    const safeUid = assertValidUid(uid);
    const cached = this.cachedMetaByUid.get(safeUid);
    if (cached !== undefined) {
      return this.hasRecoverableMeta(cached);
    }
    const meta = await this.sessionBackups.getSessionMetadata(safeUid).catch(() => null);
    if (meta) {
      this.cachedMetaByUid.set(safeUid, meta);
      if (isSessionEffectivelyRevoked(meta)) {
        this.cachedRevokedUids.add(safeUid);
        this.cachedDiscoveredUids.delete(safeUid);
      } else if (this.hasRecoverableMeta(meta)) {
        this.cachedDiscoveredUids.add(safeUid);
        this.cachedRevokedUids.delete(safeUid);
      }
    }
    return this.hasRecoverableMeta(meta);
  }

  /**
   * Checks whether this customer is genuinely eligible for first-time pairing.
   * Only new customers without a valid non-revoked session (or customers whose
   * previous session was revoked/logged out on WhatsApp Linked Devices) may
   * start a fresh pairing.
   */
  public async canStartFreshPairing(
    uid: string,
    options?: { allowOverwriteUnreachableBackup?: boolean }
  ): Promise<
    | { allowed: true; reason: 'no_session' | 'session_revoked' }
    | { allowed: false; status: number; code: string; error: string }
  > {
    const safeUid = assertValidUid(uid);

    // When the user explicitly asks to generate a fresh pairing code after reconnect failed/paused,
    // only block if their socket is literally live and connected right now — skip slow MongoDB checks.
    if (options?.allowOverwriteUnreachableBackup) {
      const activeEntry = this.workers.get(safeUid);
      if (activeEntry) {
        const snap = activeEntry.worker.getSnapshot();
        if (snap.socketLive || snap.status === 'connected') {
          return {
            allowed: false,
            status: 409,
            code: 'SESSION_ALREADY_EXISTS',
            error:
              'Your WhatsApp session is already connected. Use Reconnect instead of starting a new pairing.',
          };
        }
      }
      this.reconnectionQueue.remove(safeUid);
      return { allowed: true, reason: 'no_session' };
    }

    const meta = this.sessionBackups
      ? await this.withTimeout(
          this.sessionBackups.getSessionMetadata(safeUid),
          MultiCustomerSessionManager.METADATA_TIMEOUT_MS,
          'Checking session metadata'
        ).catch(() => null)
      : null;

    if (isSessionEffectivelyRevoked(meta)) {
      return { allowed: true, reason: 'session_revoked' };
    }

    const existingEntry = this.workers.get(safeUid);
    if (existingEntry) {
      const snap = existingEntry.worker.getSnapshot();
      if (snap.removedFromPhone && snap.failureCategory === 'auth_revoked') {
        return { allowed: true, reason: 'session_revoked' };
      }
      if (snap.socketLive || snap.status === 'connected') {
        return {
          allowed: false,
          status: 409,
          code: 'SESSION_ALREADY_EXISTS',
          error:
            'Your WhatsApp session is already connected. Use Reconnect instead of starting a new pairing.',
        };
      }
      const hasLocalReg = existingEntry.worker.hasLocalRegisteredCreds
        ? await existingEntry.worker.hasLocalRegisteredCreds()
        : snap.hasSavedSession;
      if (hasLocalReg) {
        return {
          allowed: false,
          status: 409,
          code: 'SESSION_ALREADY_EXISTS',
          error:
            'An existing WhatsApp session is already saved for this account. Use Reconnect to restore it without pairing again.',
        };
      }
    } else {
      const authDir = this.getCustomerAuthDir(safeUid);
      if (await this.hasLocalRegisteredCredsFile(authDir)) {
        return {
          allowed: false,
          status: 409,
          code: 'SESSION_ALREADY_EXISTS',
          error:
            'An existing WhatsApp session is already saved for this account. Use Reconnect to restore it without pairing again.',
        };
      }
    }

    if (
      meta &&
      meta.backupVersion > 0 &&
      !meta.sessionRevoked &&
      (meta.backupStatus === 'verified' || meta.backupStatus === 'restored')
    ) {
      const currentProvider = this.sessionBackups?.getProviderKind();
      // If storage was migrated (e.g. old B2 metadata while server is now on MongoDB), don't deadlock pairing
      if (meta.provider && currentProvider && meta.provider !== currentProvider) {
        return { allowed: true, reason: 'no_session' };
      }
      // On MongoDB, verify with a fast body-less prefix check that a backup doc actually exists before blocking pairing
      if (
        currentProvider === 'mongodb' &&
        this.sessionBackups &&
        typeof this.sessionBackups.listCustomerBackups === 'function'
      ) {
        let storageCheckFailed = false;
        let storageCheckErr: unknown = null;
        const objects = await this.withTimeout(
          this.sessionBackups.listCustomerBackups({ actorUid: safeUid, targetUid: safeUid }),
          MultiCustomerSessionManager.METADATA_TIMEOUT_MS,
          'Checking MongoDB session backups'
        ).catch((err) => {
          storageCheckFailed = true;
          storageCheckErr = err;
          return null;
        });
        if (objects && objects.length === 0) {
          return { allowed: true, reason: 'no_session' };
        }
        if (storageCheckFailed) {
          if (options?.allowOverwriteUnreachableBackup) {
            return { allowed: true, reason: 'no_session' };
          }
          const detail =
            storageCheckErr instanceof Error && storageCheckErr.message
              ? storageCheckErr.message
              : 'MongoDB timed out';
          return {
            allowed: false,
            status: 503,
            code: 'STORAGE_TIMEOUT',
            error: `Cloud storage (MongoDB) timed out while checking your saved backup (${detail}). Retry reconnecting in a moment, or generate a new pairing code to link fresh immediately.`,
          };
        }
      }
      return {
        allowed: false,
        status: 409,
        code: 'SESSION_ALREADY_EXISTS',
        error:
          'A valid WhatsApp backup already exists in cloud storage for this account. Use Reconnect to restore it without pairing again.',
      };
    }

    return { allowed: true, reason: 'no_session' };
  }

  /**
   * Reconnects an existing customer using their saved session credentials,
   * automatically restoring from Cloudflare R2 if local storage is missing
   * (e.g., after a Railway redeploy or restart). Never restores revoked sessions
   * and never deletes valid R2 backups on temporary disconnect.
   */
  public markManualReconnectRequested(uid: string): void {
    try {
      this.pendingManualConnectNotify.add(assertValidUid(uid));
    } catch {
      // Ignore invalid uid
    }
  }

  public async reconnectWithR2Restore(uid: string): Promise<WhatsAppStateSnapshot> {
    const safeUid = assertValidUid(uid);

    const meta = this.sessionBackups
      ? await this.withTimeout(
          this.sessionBackups.getSessionMetadata(safeUid),
          MultiCustomerSessionManager.METADATA_TIMEOUT_MS,
          'Checking session metadata'
        ).catch(() => null)
      : null;

    if (isSessionEffectivelyRevoked(meta)) {
      const worker = await this.getOrCreateWorker(safeUid);
      const reason =
        meta?.revokedReason ||
        'WhatsApp unlinked this device from your phone. Pair again to reconnect.';
      worker.markRevokedFromMetadata?.(reason);
      throw new WorkerManagerError(409, 'SESSION_REVOKED', reason);
    }

    const wasWorkerAlreadyLoaded = this.workers.has(safeUid);
    if (wasWorkerAlreadyLoaded) {
      const existingEntry = this.workers.get(safeUid);
      const existingSnap = existingEntry?.worker.getSnapshot();
      if (existingSnap && (existingSnap.socketLive || existingSnap.status === 'connected')) {
        return existingSnap;
      }
      if (existingSnap && existingSnap.status === 'connecting' && existingSnap.hasSavedSession && !existingSnap.removedFromPhone) {
        return existingSnap;
      }
    }
    const worker = await this.getOrCreateWorker(safeUid, { skipAutoStartSocket: true });
    const spawnRestore = !wasWorkerAlreadyLoaded ? this.lastSpawnRestoreByUid.get(safeUid) : undefined;
    this.lastSpawnRestoreByUid.delete(safeUid);
    const authDir = worker.getAuthDir();
    let hasLocalReg = worker.hasLocalRegisteredCreds
      ? await worker.hasLocalRegisteredCreds()
      : await this.hasLocalRegisteredCredsFile(authDir);
    let restoredFromCloud = spawnRestore?.outcome === 'restored';
    if (restoredFromCloud) {
      hasLocalReg = true;
    }

    let restoreError: { status: number; code: string; message: string } | null =
      spawnRestore?.error ?? null;
    let restoreReason: string | null = spawnRestore?.reason ?? null;
    const isBackupExpected = this.hasRecoverableMeta(meta);

    // Always attempt R2/B2/MongoDB restore when local credentials are missing/unregistered.
    // Reuse the outcome when getOrCreateWorker() literally just ran tryRestoreFromR2() so we never double-hammer storage.
    if (!hasLocalReg && this.sessionBackups && wasWorkerAlreadyLoaded) {
      if (!this.isCloudBackupReady()) {
        const providerConfigured =
          typeof this.sessionBackups.isProviderConfigured === 'function'
            ? this.sessionBackups.isProviderConfigured()
            : this.sessionBackups.getProviderKind() === 'mock';
        const code = !providerConfigured ? 'STORAGE_NOT_CONFIGURED' : 'MISSING_ENCRYPTION_KEY';
        const message = !providerConfigured
          ? 'Cloud backup storage (B2/R2) is not configured on the server. Restore cannot run until storage credentials are set.'
          : 'SESSION_ENCRYPTION_KEY is missing on the server. Restore cannot decrypt your saved session until it is set.';
        console.error('[session-manager] cloud restore skipped — configuration missing:', {
          uid: safeUid,
          code,
          provider: this.sessionBackups.getProviderKind(),
          backupExpected: isBackupExpected,
        });
        restoreError = { status: 503, code, message };
      } else if (this.lastStorageCapAtMs > 0 && Date.now() - this.lastStorageCapAtMs < 3_000) {
        // tryRestoreFromR2 inside getOrCreateWorker just hit the storage cap milliseconds ago — don't double-hit B2
        restoreError = {
          status: 503,
          code: 'AccessDenied',
          message: this.lastStorageCapMessage,
        };
      } else {
        for (let attempt = 1; attempt <= 2; attempt += 1) {
          try {
            const restored = await this.runWithRestoreSlot(safeUid, () =>
              this.withTimeout(
                this.sessionBackups!.restoreSessionToDir({
                  actorUid: safeUid,
                  targetUid: safeUid,
                  sessionId: 'primary',
                  targetDir: authDir,
                  forceTakeover: true,
                }),
                this.getRestoreTimeoutMs(safeUid),
                'Restoring saved session'
              )
            );
            this.slowRestoreUids.delete(safeUid);
            if (restored.restored) {
              restoredFromCloud = true;
              hasLocalReg = true;
              restoreError = null;
              restoreReason = null;
              if (meta?.sessionRevoked) {
                void this.sessionBackups.clearSessionRevoked(safeUid).catch(() => undefined);
              }
              break;
            }
            if (restored.reason === 'SESSION_REVOKED') {
              const reason =
                'WhatsApp unlinked this device from your phone. Pair again to reconnect.';
              worker.markRevokedFromMetadata?.(reason);
              throw new WorkerManagerError(409, 'SESSION_REVOKED', reason);
            }
            restoreReason = restored.reason ?? 'NO_BACKUP_FOUND';
            console.warn('[session-manager] cloud restore returned no backup during reconnect:', {
              uid: safeUid,
              reason: restoreReason,
              provider: this.sessionBackups.getProviderKind(),
              backupVersion: meta?.backupVersion ?? 0,
              latestObjectKey: meta?.latestObjectKey ?? null,
              objectKey: meta?.objectKey ?? null,
            });
            break;
          } catch (err) {
            if (err instanceof WorkerManagerError) throw err;
            const errObj = err as { statusCode?: number; status?: number; code?: string; name?: string; message?: string };
            const status =
              typeof errObj?.statusCode === 'number'
                ? errObj.statusCode
                : typeof errObj?.status === 'number'
                  ? errObj.status
                  : 503;
            const code =
              typeof errObj?.code === 'string' && errObj.code.trim()
                ? errObj.code.trim()
                : typeof errObj?.name === 'string' && errObj.name.trim()
                  ? errObj.name.trim()
                  : 'RESTORE_FAILED';
            const message =
              err instanceof Error && err.message.trim()
                ? err.message.trim()
                : 'Failed to restore saved session from cloud storage.';
            const isTimeoutOrNetwork =
              isMongoNetworkError(err) || code === 'TIMEOUT' || code === 'MONGODB_TIMEOUT';
            if (isTimeoutOrNetwork) {
              this.slowRestoreUids.add(safeUid);
            }
            const friendlyMsg = isTimeoutOrNetwork
              ? `Cloud storage timed out (${message}). Retrying automatically one at a time.`
              : message;
            restoreError = {
              status: isTimeoutOrNetwork ? 503 : status,
              code: isTimeoutOrNetwork ? 'STORAGE_TIMEOUT' : code,
              message: friendlyMsg,
            };
            console.error('[session-manager] cloud session restore failed:', {
              uid: safeUid,
              attempt,
              status,
              code,
              message,
              provider: this.sessionBackups.getProviderKind(),
            });
            const isQuota = isStorageQuotaOrAuthError(err);
            if (isQuota) {
              this.tripStorageCapCooldown(err);
            }
            const isPermanent =
              isQuota ||
              isTimeoutOrNetwork ||
              code === 'DECRYPTION_FAILED' ||
              code === 'CORRUPTED_BACKUP' ||
              code === 'INVALID_SESSION_BUNDLE' ||
              code === 'MISSING_ENCRYPTION_KEY' ||
              code === 'STORAGE_NOT_CONFIGURED' ||
              code === 'FORBIDDEN_NAMESPACE';
            if (attempt === 1 && !isPermanent) {
              await new Promise((r) => setTimeout(r, 600));
            } else {
              break;
            }
          }
        }
      }
    }

    // If cloud just restored fresh registered keys, force-reconnect cleanly and clear any stale error flag
    if (restoredFromCloud && worker.forceReconnectWithAuthOnDisk) {
      return await worker.forceReconnectWithAuthOnDisk();
    }

    // If local disk has no registered creds and cloud didn't restore any, avoid marking removedFromPhone
    if (!hasLocalReg) {
      const snap = worker.getSnapshot();
      const hasArchive = snap.savedSessions.some((s) => s.hasValidCreds && s.status !== 'expired');
      if (!hasArchive) {
        if (restoreError) {
          throw new WorkerManagerError(
            restoreError.status >= 400 && restoreError.status < 600 ? restoreError.status : 503,
            restoreError.code,
            `Could not restore your saved session (${restoreError.code}): ${restoreError.message}`
          );
        }
        const currentProvider = this.sessionBackups?.getProviderKind() ?? 'unknown';
        if (
          meta &&
          meta.backupVersion > 0 &&
          meta.provider &&
          meta.provider !== currentProvider &&
          restoreReason === 'NO_BACKUP_FOUND'
        ) {
          throw new WorkerManagerError(
            503,
            'PROVIDER_MISMATCH',
            `Your old backup (v${meta.backupVersion}) is on ${meta.provider.toUpperCase()}, not ${currentProvider.toUpperCase()}. Pair once to save your session permanently in ${currentProvider.toUpperCase()}.`
          );
        }
        if (isBackupExpected && restoreReason === 'NO_BACKUP_FOUND') {
          throw new WorkerManagerError(
            503,
            'NO_BACKUP_FOUND',
            `Cloud metadata shows backup v${meta?.backupVersion ?? 0} (${currentProvider}), but no readable backup object was found in storage.`
          );
        }
        if (restoreReason && restoreReason !== 'NO_BACKUP_FOUND') {
          throw new WorkerManagerError(
            503,
            'BACKUP_UNAVAILABLE',
            `Could not restore your saved session: ${restoreReason}`
          );
        }
        throw new WorkerManagerError(
          503,
          'BACKUP_UNAVAILABLE',
          'Saved session keys are not on the server yet. Waiting for automatic restore.'
        );
      }
    }

    // Try reconnecting across active creds and all archived saved sessions inside the worker
    try {
      return await worker.reconnect();
    } catch (firstErr) {
      // If active creds failed and R2/B2 backup exists, force one restore attempt and retry
      if (this.sessionBackups && this.isCloudBackupReady()) {
        try {
          const restored = await this.runWithRestoreSlot(safeUid, () =>
            this.withTimeout(
              this.sessionBackups!.restoreSessionToDir({
                actorUid: safeUid,
                targetUid: safeUid,
                sessionId: 'primary',
                targetDir: authDir,
                forceTakeover: true,
              }),
              this.getRestoreTimeoutMs(safeUid),
              'Retrying session restore'
            )
          );
          this.slowRestoreUids.delete(safeUid);
          if (restored.restored) {
            if (meta?.sessionRevoked) {
              void this.sessionBackups.clearSessionRevoked(safeUid).catch(() => undefined);
            }
            if (worker.forceReconnectWithAuthOnDisk) {
              return await worker.forceReconnectWithAuthOnDisk();
            }
            return await worker.reconnect();
          }
          if (restored.reason === 'SESSION_REVOKED') {
            const reason =
              'WhatsApp unlinked this device from your phone. Pair again to reconnect.';
            worker.markRevokedFromMetadata?.(reason);
            throw new WorkerManagerError(409, 'SESSION_REVOKED', reason);
          }
        } catch (restoreErr) {
          if (restoreErr instanceof WorkerManagerError) throw restoreErr;
          const errObj = restoreErr as { statusCode?: number; code?: string; message?: string };
          if (
            isMongoNetworkError(restoreErr) ||
            errObj?.code === 'TIMEOUT' ||
            errObj?.code === 'MONGODB_TIMEOUT'
          ) {
            this.slowRestoreUids.add(safeUid);
          }
          console.error('[session-manager] retry cloud session restore failed:', {
            uid: safeUid,
            code: errObj?.code || 'RESTORE_FAILED',
            message: errObj?.message || String(restoreErr),
          });
          throw new WorkerManagerError(
            typeof errObj?.statusCode === 'number' ? errObj.statusCode : 503,
            typeof errObj?.code === 'string' && errObj.code ? errObj.code : 'RESTORE_FAILED',
            `Could not restore your saved session (${errObj?.code || 'RESTORE_FAILED'}): ${errObj?.message || String(restoreErr)}`
          );
        }
      }
      throw firstErr;
    }
  }

  /**
   * Restores a validated auth-key bundle handed back by the authenticated owner's
   * browser vault after a server/Railway restart with wiped local disk, then forces
   * an immediate WhatsApp reconnection without asking the user to pair again.
   */
  public async forceImportSessionAndReconnect(
    uid: string,
    rawBundle: unknown
  ): Promise<WhatsAppStateSnapshot> {
    const safeUid = assertValidUid(uid);
    const check = validateSessionBundlePayload(rawBundle, safeUid, 'primary');
    if (!check.valid) {
      throw new WorkerManagerError(400, 'INVALID_SESSION_BUNDLE', check.error);
    }

    const meta = this.sessionBackups
      ? await this.sessionBackups.getSessionMetadata(safeUid).catch(() => null)
      : null;
    if (isSessionEffectivelyRevoked(meta)) {
      throw new WorkerManagerError(
        409,
        'SESSION_REVOKED',
        meta?.revokedReason ||
          'WhatsApp unlinked this device from your phone. Pair again to reconnect.'
      );
    }

    // Refuse massive unexpected payloads to guard disk/memory
    const MAX_FILES = 2500;
    const MAX_TOTAL_BYTES = 12 * 1024 * 1024;
    if (check.payload.files.length > MAX_FILES) {
      throw new WorkerManagerError(
        400,
        'SESSION_BUNDLE_TOO_LARGE',
        'Session backup contains too many files.'
      );
    }

    const decodedFiles: Array<{ name: string; content: Buffer }> = [];
    let totalBytes = 0;
    let hasCreds = false;
    for (const file of check.payload.files) {
      if (!isBaileysAuthFilename(file.relativePath)) {
        throw new WorkerManagerError(
          400,
          'UNSAFE_SESSION_FILENAME',
          'Session bundle contains an invalid authentication filename.'
        );
      }
      const buf = Buffer.from(file.contentBase64, 'base64');
      totalBytes += buf.length;
      if (totalBytes > MAX_TOTAL_BYTES) {
        throw new WorkerManagerError(
          400,
          'SESSION_BUNDLE_TOO_LARGE',
          'Session backup exceeds the maximum allowed size.'
        );
      }
      if (file.relativePath === 'creds.json') {
        hasCreds = true;
      }
      decodedFiles.push({ name: file.relativePath, content: buf });
    }
    if (!hasCreds) {
      throw new WorkerManagerError(
        400,
        'INCOMPLETE_SESSION',
        'Session bundle is missing creds.json.'
      );
    }

    return this.withUidMutex(safeUid, async () => {
      const authDir = path.resolve(this.getCustomerAuthDir(safeUid));
      await fs.mkdir(authDir, { recursive: true });
      for (const item of decodedFiles) {
        const finalPath = path.resolve(authDir, item.name);
        if (!finalPath.startsWith(authDir + path.sep)) {
          throw new WorkerManagerError(
            400,
            'UNSAFE_SESSION_FILENAME',
            'Invalid file path inside session bundle.'
          );
        }
        const tmpPath = `${finalPath}.vault-${crypto.randomBytes(4).toString('hex')}.tmp`;
        await fs.writeFile(tmpPath, item.content);
        await fs.rename(tmpPath, finalPath);
      }

      if (
        this.isCloudBackupReady() &&
        this.sessionBackups &&
        typeof this.sessionBackups.backupSessionFromDir === 'function'
      ) {
        void this.sessionBackups
          .backupSessionFromDir({
            uid: safeUid,
            sessionId: 'primary',
            authDir,
          })
          .catch((err) => {
            console.warn('[session-manager] vault-import cloud backup failed:', {
              uid: safeUid,
              error: err instanceof Error ? err.message : String(err),
            });
          });
      }

      if (meta?.sessionRevoked && this.sessionBackups) {
        void this.sessionBackups.clearSessionRevoked(safeUid).catch(() => undefined);
      }

      const worker = await this.getOrCreateWorker(safeUid);
      this.reconnectionQueue.remove(safeUid);
      if (worker.forceReconnectWithAuthOnDisk) {
        return worker.forceReconnectWithAuthOnDisk();
      }
      return worker.reconnect();
    });
  }

  private autoReconnectInFlight = false;
  private lastDiscoveryAtMs = 0;
  private cachedDiscoveredUids = new Set<string>();
  private cachedRevokedUids = new Set<string>();
  private cachedMetaByUid = new Map<
    string,
    {
      uid: string;
      sessionRevoked?: boolean;
      revokedReason?: string | null;
      backupVersion?: number;
      latestObjectKey?: string | null;
      objectKey?: string | null;
    }
  >();
  private static readonly DISCOVERY_CACHE_TTL_MS = 6 * 60 * 60_000;

  /**
   * Discovers saved non-revoked customer sessions across both Firestore/R2 metadata
   * and local disk namespaces, then reconnects any disconnected bot in the background
   * as long as its license is active and account is not suspended.
   *
   * Quota-safe for 300+ users: metadata & storage prefix discovery run once on startup
   * and then at most every 30 minutes (instead of every 30s sweep), and reconnection
   * backoff is checked BEFORE calling canReconnectUid().
   */
  public async forceReconnectAllSavedSessions(
    canReconnectUid?: (uid: string) => Promise<boolean>,
    options?: { getExtraCandidateUids?: () => Promise<string[]> }
  ): Promise<{ checked: number; reconnected: number; skipped: number; dropped: number; discovered: number }> {
    this.storageCapCooldownUntilMs = 0;
    this.lastDiscoveryAtMs = 0;
    this.missingBackupAttemptsByUid.clear();
    if (this.sessionBackups) {
      const store = this.sessionBackups as { invalidateDiscoveryCache?: () => void };
      store.invalidateDiscoveryCache?.();
    }
    for (const uid of this.cachedDiscoveredUids) {
      this.reconnectionQueue.remove(uid);
    }
    for (const uid of this.workers.keys()) {
      this.reconnectionQueue.remove(uid);
    }
    const result = await this.autoReconnectSavedSessions(canReconnectUid, {
      forceDiscovery: true,
      getExtraCandidateUids: options?.getExtraCandidateUids,
    });
    return {
      ...result,
      discovered: this.cachedDiscoveredUids.size,
    };
  }

  public async autoReconnectSavedSessions(
    canReconnectUid?: (uid: string) => Promise<boolean>,
    options?: {
      forceDiscovery?: boolean;
      getExtraCandidateUids?: () => Promise<string[]>;
    }
  ): Promise<{ checked: number; reconnected: number; skipped: number; dropped: number }> {
    if (this.shuttingDown || this.autoReconnectInFlight) {
      return { checked: 0, reconnected: 0, skipped: 0, dropped: 0 };
    }
    this.autoReconnectInFlight = true;
    let checked = 0;
    let reconnected = 0;
    let skipped = 0;
    let dropped = 0;
    let retrying = 0;
    let discoveredCount = 0;

    try {
      const nowMs = Date.now();
      const shouldRefreshDiscovery =
        Boolean(options?.forceDiscovery) ||
        this.lastDiscoveryAtMs === 0 ||
        nowMs - this.lastDiscoveryAtMs >= MultiCustomerSessionManager.DISCOVERY_CACHE_TTL_MS;

      if (shouldRefreshDiscovery && this.sessionBackups) {
        if (options?.forceDiscovery) {
          const store = this.sessionBackups as { invalidateDiscoveryCache?: () => void };
          store.invalidateDiscoveryCache?.();
        }
        // Seed from previously discovered non-revoked UIDs so partial scans NEVER drop active customers!
        const nextDiscovered = new Set<string>(this.cachedDiscoveredUids);
        const nextRevoked = new Set<string>(this.cachedRevokedUids);
        const nextMetaByUid = new Map<
          string,
          {
            uid: string;
            sessionRevoked?: boolean;
            revokedReason?: string | null;
            backupVersion?: number;
            latestObjectKey?: string | null;
            objectKey?: string | null;
          }
        >(this.cachedMetaByUid);

        let firestoreMetaOk = true;
        const allMeta = await this.withTimeout(
          this.sessionBackups.listAllSessionMetadata(),
          12_000,
          'Listing session metadata'
        ).catch(() => {
          firestoreMetaOk = false;
          return null;
        });
        if (firestoreMetaOk && allMeta) {
          for (const meta of allMeta) {
            if (!meta?.uid) continue;
            nextMetaByUid.set(meta.uid, meta);
            if (isSessionEffectivelyRevoked(meta)) {
              nextRevoked.add(meta.uid);
              nextDiscovered.delete(meta.uid);
              continue;
            }
            if (this.hasRecoverableMeta(meta)) {
              nextRevoked.delete(meta.uid);
              nextDiscovered.add(meta.uid);
            }
          }
        }

        // Also scan storage prefixes for any orphaned backups (with explicit status flag!)
        let storageScanOk = true;
        if (
          this.isCloudBackupReady() &&
          !this.isStorageCapCoolingDown() &&
          (typeof (this.sessionBackups as { listBackupUidsFromStorageWithStatus?: unknown }).listBackupUidsFromStorageWithStatus === 'function' ||
            typeof this.sessionBackups.listBackupUidsFromStorage === 'function')
        ) {
          const withStatusFn = (
            this.sessionBackups as {
              listBackupUidsFromStorageWithStatus?: (maxObjects?: number) => Promise<{ uids: string[]; ok: boolean }>;
            }
          ).listBackupUidsFromStorageWithStatus;
          const scanResult = await this.withTimeout(
            typeof withStatusFn === 'function'
              ? withStatusFn.call(this.sessionBackups)
              : this.sessionBackups.listBackupUidsFromStorage().then((uids) => ({ uids, ok: true })),
            15_000,
            'Scanning backup storage'
          ).catch(() => ({ uids: [] as string[], ok: false }));
          storageScanOk = scanResult.ok;
          for (const uid of scanResult.uids) {
            if (!nextRevoked.has(uid)) {
              nextDiscovered.add(uid);
            }
          }
        }

        // Union with active subscribers & admins supplied by the server (MongoDB cache / Firestore)
        // so Railway switches with empty local disk find every active user immediately.
        let extraScanOk = true;
        if (options?.getExtraCandidateUids) {
          const extraUids = await this.withTimeout(
            options.getExtraCandidateUids(),
            12_000,
            'Listing active subscriber UIDs'
          ).catch(() => {
            extraScanOk = false;
            return [] as string[];
          });
          for (const rawUid of extraUids) {
            if (!rawUid || nextRevoked.has(rawUid)) continue;
            try {
              nextDiscovered.add(assertValidUid(rawUid));
            } catch {
              // Skip invalid UID
            }
          }
        }

        this.cachedDiscoveredUids = nextDiscovered;
        this.cachedRevokedUids = nextRevoked;
        this.cachedMetaByUid = nextMetaByUid;
        // Only lock the 6h discovery cache when EVERY source succeeded AND returned at least one user.
        // If any source timed out/failed (e.g. cold Atlas M0), retry discovery in 60s instead of losing users!
        const allSourcesHealthy = firestoreMetaOk && storageScanOk && extraScanOk;
        const hasAnyDiscovery = nextDiscovered.size > 0 || nextRevoked.size > 0;
        this.lastDiscoveryAtMs =
          allSourcesHealthy && hasAnyDiscovery
            ? nowMs
            : nowMs -
              (MultiCustomerSessionManager.DISCOVERY_CACHE_TTL_MS -
                MultiCustomerSessionManager.DISCOVERY_RETRY_COOLDOWN_MS);
      }

      const candidateUids = new Set<string>(this.cachedDiscoveredUids);
      const revokedUids = this.cachedRevokedUids;

      try {
        const entries = await fs.readdir(this.baseRootDir, { withFileTypes: true });
        for (const entry of entries) {
          if (!entry.isDirectory()) continue;
          const uid = entry.name;
          if (revokedUids.has(uid)) continue;
          try {
            assertValidUid(uid);
          } catch {
            continue;
          }
          candidateUids.add(uid);
        }
      } catch {
        // Local root dir may not exist yet
      }

      for (const uid of this.workers.keys()) {
        if (!revokedUids.has(uid)) candidateUids.add(uid);
      }

      discoveredCount = candidateUids.size;
      const queue = Array.from(candidateUids);
      const processCandidate = async (uid: string): Promise<void> => {
        if (this.shuttingDown) return;
        checked += 1;

        const existing = this.workers.get(uid);
        if (existing) {
          const snap = existing.worker.getSnapshot();
          const nextRetryMs = snap.nextRetryAt ? Date.parse(snap.nextRetryAt) : NaN;
          const isStaleConnecting =
            snap.status === 'connecting' &&
            !snap.socketLive &&
            snap.hasSavedSession &&
            !snap.removedFromPhone &&
            Number.isFinite(nextRetryMs) &&
            nowMs - nextRetryMs > 2 * 60_000;
          if (
            snap.socketLive ||
            snap.status === 'connected' ||
            (snap.status === 'connecting' && !isStaleConnecting)
          ) {
            if (canReconnectUid) {
              const stillEligible = await canReconnectUid(uid).catch(() => true);
              if (!stillEligible) {
                await this.disconnectCustomerNonDestructive(uid);
                dropped += 1;
                return;
              }
            }
            skipped += 1;
            return;
          }
          if (snap.removedFromPhone && snap.failureCategory === 'auth_revoked') {
            this.cachedRevokedUids.add(uid);
            this.reconnectionQueue.remove(uid);
            await this.stopWorker(uid);
            dropped += 1;
            return;
          }
          if (snap.status === 'qr' || snap.status === 'pairing') {
            skipped += 1;
            return;
          }
        }

        // Check backoff BEFORE hitting Firestore via canReconnectUid()
        if (!this.reconnectionQueue.isDue(uid)) {
          skipped += 1;
          return;
        }

        // Verify eligibility FIRST so inactive/expired users never waste worker capacity slots.
        if (canReconnectUid) {
          let eligible = false;
          try {
            eligible = await canReconnectUid(uid);
          } catch (err) {
            // Transient Firestore/network cold-start error: retry shortly instead of caching expiry
            const msg = err instanceof Error ? err.message : 'Eligibility check failed';
            this.reconnectionQueue.markFailure(uid, msg, 'network_interruption');
            retrying += 1;
            return;
          }
          if (!eligible) {
            if (existing) {
              await this.disconnectCustomerNonDestructive(uid);
            }
            this.reconnectionQueue.markFailure(uid, 'Not eligible for auto-reconnect', 'licence_expired');
            dropped += 1;
            return;
          }
        }

        if (!existing) {
          const authDir = this.getCustomerAuthDir(uid);
          const hasLocal = await this.hasLocalRegisteredCredsFile(authDir);
          const cachedMeta = this.cachedMetaByUid.get(uid);
          const meta =
            cachedMeta !== undefined
              ? cachedMeta
              : this.sessionBackups && !this.cachedDiscoveredUids.has(uid)
              ? await this.sessionBackups.getSessionMetadata(uid).catch(() => null)
              : null;
          if (isSessionEffectivelyRevoked(meta)) {
            this.cachedRevokedUids.add(uid);
            this.reconnectionQueue.remove(uid);
            dropped += 1;
            return;
          }
          const hasMeta = this.hasRecoverableMeta(meta);
          if (!hasLocal && this.isStorageCapCoolingDown()) {
            skipped += 1;
            return;
          }
          if (!hasLocal && !hasMeta && !this.isCloudBackupReady()) {
            skipped += 1;
            return;
          }
        }

        // Check worker capacity only for confirmed eligible, non-revoked active candidates.
        if (this.workers.size >= this.maxConcurrentWorkers && !this.workers.has(uid)) {
          await this.evictIdleWorkers(true);
          if (this.workers.size >= this.maxConcurrentWorkers && !this.workers.has(uid)) {
            console.warn('[session-manager] worker capacity reached; active bot deferred:', {
              uid,
              workers: this.workers.size,
              maxConcurrentWorkers: this.maxConcurrentWorkers,
            });
            skipped += 1;
            return;
          }
        }

        if (!this.reconnectionQueue.markInFlight(uid)) {
          skipped += 1;
          return;
        }

        try {
          await this.reconnectWithR2Restore(uid);
          this.missingBackupAttemptsByUid.delete(uid);
          this.reconnectionQueue.markSuccess(uid);
          reconnected += 1;
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Auto-reconnect failed';
          const errCode = err instanceof WorkerManagerError ? err.code : '';
          const isRevoked = errCode === 'SESSION_REVOKED';
          const isUnrecoverableKey =
            errCode === 'DECRYPTION_FAILED' ||
            errCode === 'CORRUPTED_BACKUP' ||
            errCode === 'INVALID_SESSION_BUNDLE';
          const isConfirmedNoBackup =
            errCode === 'NO_BACKUP_FOUND' || errCode === 'BACKUP_UNAVAILABLE';

          if (isRevoked) {
            this.cachedRevokedUids.add(uid);
            this.reconnectionQueue.remove(uid);
            this.missingBackupAttemptsByUid.delete(uid);
            await this.stopWorker(uid).catch(() => undefined);
            console.log('[session-manager] dropped revoked session during auto-reconnect:', { uid });
            dropped += 1;
          } else if (isUnrecoverableKey) {
            // Keep queued on capped backoff instead of permanently abandoning an active-license customer!
            this.reconnectionQueue.markFailure(uid, msg, 'backup_unavailable');
            console.warn('[session-manager] backup unreadable; keeping active user queued for retry:', {
              uid,
              code: errCode,
              error: msg,
            });
            retrying += 1;
          } else if (isConfirmedNoBackup && this.isCloudBackupReady() && !this.isStorageCapCoolingDown()) {
            const misses = (this.missingBackupAttemptsByUid.get(uid) ?? 0) + 1;
            this.missingBackupAttemptsByUid.set(uid, misses);
            this.reconnectionQueue.markFailure(uid, msg, 'backup_unavailable');
            if (misses >= MultiCustomerSessionManager.MISSING_BACKUP_DROP_AFTER_ATTEMPTS) {
              await this.stopWorker(uid).catch(() => undefined);
              console.warn('[session-manager] dropped unrecoverable session (no backup found):', {
                uid,
                attempts: misses,
                code: errCode,
              });
              dropped += 1;
            } else {
              retrying += 1;
            }
          } else {
            // Transient / phone-dead / network / WhatsApp timeout: keep retrying in background forever!
            this.reconnectionQueue.markFailure(uid, msg, 'network_interruption');
            retrying += 1;
          }
        }
      };

      const BATCH_SIZE = 3;
      for (let i = 0; i < queue.length; i += BATCH_SIZE) {
        if (this.shuttingDown) break;
        const batch = queue.slice(i, i + BATCH_SIZE);
        await Promise.allSettled(batch.map((uid) => processCandidate(uid)));
      }
    } finally {
      this.autoReconnectInFlight = false;
    }

    if (checked > 0 || reconnected > 0 || dropped > 0 || retrying > 0) {
      console.log('[session-manager] auto-reconnect sweep:', {
        discovered: discoveredCount,
        checked,
        reconnected,
        retrying,
        dropped,
        skipped,
        workers: this.workers.size,
        maxConcurrentWorkers: this.maxConcurrentWorkers,
      });
    }
    return { checked, reconnected, skipped, dropped };
  }

  public async stopWorker(uid: string): Promise<void> {
    const safeUid = assertValidUid(uid);
    const entry = this.workers.get(safeUid);
    if (!entry) return;
    this.workers.delete(safeUid);
    entry.unsubscribeLive?.();
    await entry.worker.shutdown().catch(() => undefined);
    this.emitLiveCountIfChanged();
    if (entry.leaseHeld && this.sessionBackups) {
      await this.sessionBackups.releaseWorkerLease(safeUid).catch(() => undefined);
    }
  }

  public async deleteCustomerData(uid: string, actorUid: string): Promise<void> {
    const safeUid = assertValidUid(uid);
    await this.stopWorker(safeUid);
    const resolved = this.getCustomerBaseDir(safeUid);
    await fs.rm(resolved, { recursive: true, force: true }).catch(() => undefined);
    if (this.sessionBackups) {
      await this.sessionBackups
        .deleteCustomerSessionBackups({
          actorUid,
          actorIsAdmin: true,
          targetUid: safeUid,
        })
        .catch(() => undefined);
    }
  }

  public getWorkerCount(): number {
    return this.workers.size;
  }

  public getDiscoveredCount(): number {
    return this.cachedDiscoveredUids.size;
  }

  public getAdminWorkersOverview(): {
    activeWorkers: number;
    connectedWorkers: number;
    reconnectingWorkers: number;
    maxConcurrentWorkers: number;
    reconnectionQueue: ReturnType<ReconnectionQueue['getStats']>;
    workers: CustomerWorkerSummary[];
  } {
    const workers: CustomerWorkerSummary[] = [];
    let connectedWorkers = 0;
    let reconnectingWorkers = 0;
    for (const entry of this.workers.values()) {
      const snap = entry.worker.getSnapshot();
      if (snap.socketLive || snap.status === 'connected') {
        connectedWorkers += 1;
      } else if (snap.status === 'connecting' || snap.recoveryInProgress) {
        reconnectingWorkers += 1;
      }
      workers.push({
        uid: entry.uid,
        status: snap.status,
        socketLive: Boolean(snap.socketLive),
        hasSavedSession: Boolean(snap.hasSavedSession),
        createdAt: new Date(entry.createdAtMs).toISOString(),
        lastActiveAt: new Date(entry.lastActiveAtMs).toISOString(),
        leaseHeld: entry.leaseHeld,
        failureCategory: snap.failureCategory,
        disconnectReason: snap.disconnectReason ?? snap.lastError,
        retryAttempts: snap.retryAttempts ?? 0,
        lastMessageProcessedAt: snap.lastMessageProcessedAt ?? null,
        lastRecoveryAt: snap.lastRecoveryAt ?? null,
      });
    }
    return {
      activeWorkers: workers.length,
      connectedWorkers,
      reconnectingWorkers,
      maxConcurrentWorkers: this.maxConcurrentWorkers,
      reconnectionQueue: this.reconnectionQueue.getStats(),
      workers,
    };
  }

  private async walkStaleRestoreTmpFiles(
    minAgeMs = 5 * 60_000
  ): Promise<Array<{ fullPath: string; size: number }>> {
    const found: Array<{ fullPath: string; size: number }> = [];
    const nowMs = Date.now();
    let userDirs;
    try {
      userDirs = await fs.readdir(this.baseRootDir, { withFileTypes: true });
    } catch {
      return found;
    }

    for (const dirEntry of userDirs) {
      if (!dirEntry.isDirectory()) continue;
      const userDir = path.resolve(this.baseRootDir, dirEntry.name);
      if (!userDir.startsWith(this.baseRootDir + path.sep)) continue;
      let files;
      try {
        files = await fs.readdir(userDir, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const file of files) {
        if (!file.isFile()) continue;
        // Strictly match abandoned restore temp files only — NEVER active creds.json or auth keys
        if (!/\.restore-[a-f0-9]+\.tmp$/i.test(file.name)) continue;
        const fullPath = path.resolve(userDir, file.name);
        if (!fullPath.startsWith(userDir + path.sep)) continue;
        const stat = await fs.stat(fullPath).catch(() => null);
        if (!stat) continue;
        if (nowMs - stat.mtimeMs >= minAgeMs) {
          found.push({ fullPath, size: stat.size });
        }
      }
    }
    return found;
  }

  public async inspectStaleTempFiles(minAgeMs = 5 * 60_000): Promise<{ count: number; bytes: number }> {
    const files = await this.walkStaleRestoreTmpFiles(minAgeMs);
    return {
      count: files.length,
      bytes: files.reduce((sum, f) => sum + f.size, 0),
    };
  }

  public async cleanStaleTempFiles(
    minAgeMs = 5 * 60_000
  ): Promise<{ deletedFiles: number; freedBytes: number }> {
    const files = await this.walkStaleRestoreTmpFiles(minAgeMs);
    let deletedFiles = 0;
    let freedBytes = 0;
    for (const file of files) {
      if (!file.fullPath.startsWith(this.baseRootDir + path.sep)) continue;
      const ok = await fs
        .unlink(file.fullPath)
        .then(() => true)
        .catch(() => false);
      if (ok) {
        deletedFiles += 1;
        freedBytes += file.size;
      }
    }
    return { deletedFiles, freedBytes };
  }

  public async shutdownAll(): Promise<void> {
    this.shuttingDown = true;
    if (this.leaseRenewTimer) {
      clearInterval(this.leaseRenewTimer);
      this.leaseRenewTimer = null;
    }
    if (this.idleSweepTimer) {
      clearInterval(this.idleSweepTimer);
      this.idleSweepTimer = null;
    }
    if (this.liveCountTimer) {
      clearInterval(this.liveCountTimer);
      this.liveCountTimer = null;
    }
    this.liveCountListeners.clear();
    if (this.sessionBackups) {
      await this.sessionBackups.flushPendingBackups(2500).catch(() => undefined);
      if (
        this.isCloudBackupReady() &&
        typeof this.sessionBackups.backupSessionFromDir === 'function'
      ) {
        const snapshotEntries = Array.from(this.workers.values());
        const backupAll = Promise.allSettled(
          snapshotEntries.map(async (entry) => {
            const hasLocal = await this.hasLocalRegisteredCredsFile(entry.worker.getAuthDir());
            if (!hasLocal) return;
            await this.sessionBackups!.backupSessionFromDir({
              uid: entry.uid,
              sessionId: 'primary',
              authDir: entry.worker.getAuthDir(),
            });
          })
        );
        let timer: ReturnType<typeof setTimeout> | null = null;
        try {
          await Promise.race([
            backupAll,
            new Promise<void>((resolve) => {
              timer = setTimeout(resolve, 4000);
              if (typeof timer.unref === 'function') timer.unref();
            }),
          ]);
        } finally {
          if (timer) clearTimeout(timer);
        }
      }
    }
    const uids = Array.from(this.workers.keys());
    await Promise.all(uids.map((uid) => this.stopWorker(uid)));
  }
}
