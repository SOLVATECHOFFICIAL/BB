import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  MultiCustomerSessionManager,
  type ManagedWorkerHandle,
} from '../../server/sessionManager.ts';
import type { SessionBackupService } from '../../server/sessionBackupService.ts';
import type { WhatsAppStateSnapshot } from '../types/whatsapp.ts';

function makeSnapshot(overrides: Partial<WhatsAppStateSnapshot> = {}): WhatsAppStateSnapshot {
  return {
    status: 'disconnected',
    socketLive: false,
    hasSavedSession: true,
    hasEverConnected: true,
    removedFromPhone: false,
    groups: [],
    pendingStatuses: [],
    decryptedMedia: [],
    savedSessions: [],
    lastError: null,
    pairingCode: null,
    ...overrides,
  } as WhatsAppStateSnapshot;
}

test('ensureCustomerReconnected restores and reconnects an unloaded customer immediately on licence grant', async () => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'phantom-reconnect-'));
  const uid = 'cust-unloaded-1';
  const updatedConfigs: Array<Record<string, unknown>> = [];
  let reconnectCalls = 0;

  const mockBackups = {
    getProviderKind: () => 'mock',
    acquireWorkerLease: async () => undefined,
    releaseWorkerLease: async () => undefined,
    scheduleBackup: () => undefined,
    markSessionRevoked: async () => undefined,
    clearSessionRevoked: async () => undefined,
    getSessionMetadata: async () => ({
      uid,
      backupVersion: 2,
      sessionRevoked: false,
      backupStatus: 'verified',
    }),
    listAllSessionMetadata: async () => [],
    restoreSessionToDir: async ({ targetDir }: { targetDir: string }) => {
      await fs.mkdir(targetDir, { recursive: true });
      await fs.writeFile(path.join(targetDir, 'creds.json'), JSON.stringify({ registered: true }));
      return { restored: true, reason: 'ok' };
    },
    flushPendingBackups: async () => undefined,
  } as unknown as SessionBackupService;

  const manager = new MultiCustomerSessionManager({
    baseRootDir: tempRoot,
    sessionBackups: mockBackups,
    workerFactory: ({ uid: wUid, authDir }) => {
      let connected = false;
      const handle: ManagedWorkerHandle = {
        ownerUid: wUid,
        getAuthDir: () => authDir,
        getSnapshot: () =>
          makeSnapshot({
            status: connected ? 'connected' : 'disconnected',
            socketLive: connected,
            hasSavedSession: true,
          }),
        subscribe: () => () => undefined,
        setAuthStateUpdateListener: () => undefined,
        hasLocalRegisteredCreds: async () => true,
        disconnect: async () => {
          connected = false;
          return handle.getSnapshot();
        },
        reconnect: async () => {
          reconnectCalls += 1;
          connected = true;
          return handle.getSnapshot();
        },
        updateLicenseConfig: async (cfg) => {
          updatedConfigs.push(cfg);
        },
        shutdown: async () => undefined,
      };
      return handle;
    },
  });

  try {
    assert.equal(manager.getWorkerCount(), 0);
    const ok = await manager.ensureCustomerReconnected(uid, {
      source: 'firebase',
      active: true,
      planName: '7 Days',
    });
    assert.equal(ok, true);
    assert.equal(reconnectCalls, 1);
    assert.equal(manager.getWorkerCount(), 1);
    assert.equal(updatedConfigs.length, 1);
    assert.equal(updatedConfigs[0]?.active, true);
  } finally {
    await manager.shutdownAll();
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});

test('autoReconnectSavedSessions runs eligible candidates in parallel instead of stalling sequentially', async () => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'phantom-parallel-'));
  const uids = ['user-a', 'user-b', 'user-c', 'user-d'];
  let active = 0;
  let peakActive = 0;

  const mockBackups = {
    getProviderKind: () => 'mock',
    acquireWorkerLease: async () => undefined,
    releaseWorkerLease: async () => undefined,
    scheduleBackup: () => undefined,
    markSessionRevoked: async () => undefined,
    clearSessionRevoked: async () => undefined,
    getSessionMetadata: async (uid: string) => ({
      uid,
      backupVersion: 1,
      sessionRevoked: false,
      backupStatus: 'verified',
    }),
    listAllSessionMetadata: async () =>
      uids.map((uid) => ({
        uid,
        backupVersion: 1,
        sessionRevoked: false,
        backupStatus: 'verified',
      })),
    restoreSessionToDir: async ({ targetDir }: { targetDir: string }) => {
      await fs.mkdir(targetDir, { recursive: true });
      await fs.writeFile(path.join(targetDir, 'creds.json'), JSON.stringify({ registered: true }));
      return { restored: true, reason: 'ok' };
    },
    flushPendingBackups: async () => undefined,
  } as unknown as SessionBackupService;

  const manager = new MultiCustomerSessionManager({
    baseRootDir: tempRoot,
    sessionBackups: mockBackups,
    workerFactory: ({ uid: wUid, authDir }) => {
      let connected = false;
      const handle: ManagedWorkerHandle = {
        ownerUid: wUid,
        getAuthDir: () => authDir,
        getSnapshot: () =>
          makeSnapshot({
            status: connected ? 'connected' : 'disconnected',
            socketLive: connected,
            hasSavedSession: true,
          }),
        subscribe: () => () => undefined,
        setAuthStateUpdateListener: () => undefined,
        hasLocalRegisteredCreds: async () => true,
        disconnect: async () => handle.getSnapshot(),
        reconnect: async () => {
          active += 1;
          peakActive = Math.max(peakActive, active);
          await new Promise((r) => setTimeout(r, 40));
          active -= 1;
          connected = true;
          return handle.getSnapshot();
        },
        updateLicenseConfig: async () => undefined,
        shutdown: async () => undefined,
      };
      return handle;
    },
  });

  try {
    const result = await manager.autoReconnectSavedSessions(async () => true);
    assert.equal(result.reconnected, 4);
    assert.ok(peakActive >= 2, `Expected parallel reconnects, peakActive was ${peakActive}`);
  } finally {
    await manager.shutdownAll();
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});

test('autoReconnectSavedSessions recovers legacy false revocation and orphaned storage backups', async () => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'phantom-legacy-recover-'));
  const legacyUid = 'user-legacy-false-revoke';
  const orphanUid = 'user-orphan-backup';
  let clearedLegacy = false;
  const reconnectedUids: string[] = [];

  const mockBackups = {
    getProviderKind: () => 'mock',
    isProviderConfigured: () => true,
    acquireWorkerLease: async () => undefined,
    releaseWorkerLease: async () => undefined,
    scheduleBackup: () => undefined,
    markSessionRevoked: async () => undefined,
    clearSessionRevoked: async (uid: string) => {
      if (uid === legacyUid) clearedLegacy = true;
    },
    getSessionMetadata: async (uid: string) => {
      if (uid === legacyUid) {
        return {
          uid,
          backupVersion: 2,
          sessionRevoked: true,
          revokedReason: 'WhatsApp disconnected. Please pair again.',
          backupStatus: 'verified',
        };
      }
      return null;
    },
    listAllSessionMetadata: async () => [
      {
        uid: legacyUid,
        backupVersion: 2,
        sessionRevoked: true,
        revokedReason: 'WhatsApp disconnected. Please pair again.',
        backupStatus: 'verified',
      },
    ],
    listBackupUidsFromStorage: async () => [orphanUid],
    restoreSessionToDir: async ({ targetDir }: { targetDir: string }) => {
      await fs.mkdir(targetDir, { recursive: true });
      await fs.writeFile(path.join(targetDir, 'creds.json'), JSON.stringify({ registered: true }));
      return { restored: true, version: 2, fileCount: 1 };
    },
    flushPendingBackups: async () => undefined,
  } as unknown as SessionBackupService;

  const manager = new MultiCustomerSessionManager({
    baseRootDir: tempRoot,
    sessionBackups: mockBackups,
    workerFactory: ({ uid: wUid, authDir }) => {
      let connected = false;
      const handle: ManagedWorkerHandle = {
        ownerUid: wUid,
        getAuthDir: () => authDir,
        getSnapshot: () =>
          makeSnapshot({
            status: connected ? 'connected' : 'disconnected',
            socketLive: connected,
            hasSavedSession: connected,
          }),
        subscribe: () => () => undefined,
        setAuthStateUpdateListener: () => undefined,
        hasLocalRegisteredCreds: async () => false,
        disconnect: async () => handle.getSnapshot(),
        reconnect: async () => {
          reconnectedUids.push(wUid);
          connected = true;
          return handle.getSnapshot();
        },
        forceReconnectWithAuthOnDisk: async () => {
          reconnectedUids.push(wUid);
          connected = true;
          return handle.getSnapshot();
        },
        updateLicenseConfig: async () => undefined,
        shutdown: async () => undefined,
      };
      return handle;
    },
  });

  try {
    const result = await manager.autoReconnectSavedSessions(async () => true);
    assert.equal(result.reconnected, 2);
    assert.ok(reconnectedUids.includes(legacyUid));
    assert.ok(reconnectedUids.includes(orphanUid));
    assert.equal(clearedLegacy, true);
  } finally {
    await manager.shutdownAll();
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});

test('reconnectWithR2Restore throws BACKUP_UNAVAILABLE instead of SESSION_REVOKED when disk is empty and no backup exists', async () => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'phantom-no-false-revoke-'));
  const uid = 'user-empty-disk';

  const mockBackups = {
    getProviderKind: () => 'mock',
    isProviderConfigured: () => true,
    acquireWorkerLease: async () => undefined,
    releaseWorkerLease: async () => undefined,
    scheduleBackup: () => undefined,
    markSessionRevoked: async () => undefined,
    clearSessionRevoked: async () => undefined,
    getSessionMetadata: async () => null,
    listAllSessionMetadata: async () => [],
    restoreSessionToDir: async () => ({ restored: false, reason: 'NO_BACKUP_FOUND' }),
    flushPendingBackups: async () => undefined,
  } as unknown as SessionBackupService;

  const manager = new MultiCustomerSessionManager({
    baseRootDir: tempRoot,
    sessionBackups: mockBackups,
    workerFactory: ({ uid: wUid, authDir }) => ({
      ownerUid: wUid,
      getAuthDir: () => authDir,
      getSnapshot: () => makeSnapshot({ hasSavedSession: false, removedFromPhone: false }),
      subscribe: () => () => undefined,
      setAuthStateUpdateListener: () => undefined,
      hasLocalRegisteredCreds: async () => false,
      disconnect: async () => makeSnapshot({ hasSavedSession: false }),
      reconnect: async () => {
        throw new Error('Should not be called when no local creds or backup exist');
      },
      updateLicenseConfig: async () => undefined,
      shutdown: async () => undefined,
    }),
  });

  try {
    await assert.rejects(
      () => manager.reconnectWithR2Restore(uid),
      (err: unknown) =>
        err instanceof Error &&
        'code' in err &&
        (err as { code?: string }).code === 'BACKUP_UNAVAILABLE'
    );
  } finally {
    await manager.shutdownAll();
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});

test('autoReconnectSavedSessions caches Firestore/storage discovery across repeated sweeps to protect quota', async () => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'phantom-quota-cache-'));
  let listMetaCalls = 0;
  let listStorageCalls = 0;

  const mockBackups = {
    getProviderKind: () => 'mock',
    isProviderConfigured: () => true,
    acquireWorkerLease: async () => undefined,
    releaseWorkerLease: async () => undefined,
    scheduleBackup: () => undefined,
    markSessionRevoked: async () => undefined,
    clearSessionRevoked: async () => undefined,
    getSessionMetadata: async () => null,
    listAllSessionMetadata: async () => {
      listMetaCalls += 1;
      return [
        {
          uid: 'user-q1',
          backupVersion: 1,
          sessionRevoked: false,
          backupStatus: 'verified',
        },
      ];
    },
    listBackupUidsFromStorage: async () => {
      listStorageCalls += 1;
      return ['user-q1'];
    },
    restoreSessionToDir: async ({ targetDir }: { targetDir: string }) => {
      await fs.mkdir(targetDir, { recursive: true });
      await fs.writeFile(path.join(targetDir, 'creds.json'), JSON.stringify({ registered: true }));
      return { restored: true, version: 1, fileCount: 1 };
    },
    flushPendingBackups: async () => undefined,
  } as unknown as SessionBackupService;

  const manager = new MultiCustomerSessionManager({
    baseRootDir: tempRoot,
    sessionBackups: mockBackups,
    workerFactory: ({ uid: wUid, authDir }) => {
      let connected = false;
      const handle: ManagedWorkerHandle = {
        ownerUid: wUid,
        getAuthDir: () => authDir,
        getSnapshot: () =>
          makeSnapshot({
            status: connected ? 'connected' : 'disconnected',
            socketLive: connected,
            hasSavedSession: true,
          }),
        subscribe: () => () => undefined,
        setAuthStateUpdateListener: () => undefined,
        hasLocalRegisteredCreds: async () => true,
        disconnect: async () => handle.getSnapshot(),
        reconnect: async () => {
          connected = true;
          return handle.getSnapshot();
        },
        forceReconnectWithAuthOnDisk: async () => {
          connected = true;
          return handle.getSnapshot();
        },
        updateLicenseConfig: async () => undefined,
        shutdown: async () => undefined,
      };
      return handle;
    },
  });

  try {
    await manager.autoReconnectSavedSessions(async () => true);
    await manager.autoReconnectSavedSessions(async () => true);
    await manager.autoReconnectSavedSessions(async () => true);
    assert.equal(listMetaCalls, 1);
    assert.equal(listStorageCalls, 1);
  } finally {
    await manager.shutdownAll();
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});

test('reconnectWithR2Restore surfaces real cloud restore error instead of swallowing it', async () => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'phantom-real-error-'));
  const uid = 'user-decrypt-fail';

  const mockBackups = {
    getProviderKind: () => 'mock',
    isProviderConfigured: () => true,
    acquireWorkerLease: async () => undefined,
    releaseWorkerLease: async () => undefined,
    scheduleBackup: () => undefined,
    markSessionRevoked: async () => undefined,
    clearSessionRevoked: async () => undefined,
    getSessionMetadata: async () => ({
      uid,
      backupVersion: 4,
      sessionRevoked: false,
      backupStatus: 'verified',
    }),
    listAllSessionMetadata: async () => [],
    restoreSessionToDir: async () => {
      const err = new Error('AES-GCM tag verification failed') as Error & {
        statusCode?: number;
        code?: string;
      };
      err.statusCode = 500;
      err.code = 'DECRYPTION_FAILED';
      throw err;
    },
    flushPendingBackups: async () => undefined,
  } as unknown as SessionBackupService;

  const manager = new MultiCustomerSessionManager({
    baseRootDir: tempRoot,
    sessionBackups: mockBackups,
    workerFactory: ({ uid: wUid, authDir }) => ({
      ownerUid: wUid,
      getAuthDir: () => authDir,
      getSnapshot: () => makeSnapshot({ hasSavedSession: false, removedFromPhone: false }),
      subscribe: () => () => undefined,
      setAuthStateUpdateListener: () => undefined,
      hasLocalRegisteredCreds: async () => false,
      disconnect: async () => makeSnapshot({ hasSavedSession: false }),
      reconnect: async () => makeSnapshot({ hasSavedSession: false }),
      updateLicenseConfig: async () => undefined,
      shutdown: async () => undefined,
    }),
  });

  try {
    await assert.rejects(
      () => manager.reconnectWithR2Restore(uid),
      (err: unknown) => {
        if (!(err instanceof Error)) return false;
        const code = (err as { code?: string }).code;
        return (
          code === 'DECRYPTION_FAILED' &&
          err.message.includes('DECRYPTION_FAILED') &&
          err.message.includes('AES-GCM tag verification failed')
        );
      }
    );
  } finally {
    await manager.shutdownAll();
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});

test('reconnectWithR2Restore retries transient restore failure once and surfaces NO_BACKUP_FOUND details', async () => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'phantom-retry-restore-'));
  const uidRetry = 'user-transient-retry';
  const uidMissing = 'user-meta-missing-obj';
  let retryAttempts = 0;

  const mockBackups = {
    getProviderKind: () => 'mock',
    isProviderConfigured: () => true,
    acquireWorkerLease: async () => undefined,
    releaseWorkerLease: async () => undefined,
    scheduleBackup: () => undefined,
    markSessionRevoked: async () => undefined,
    clearSessionRevoked: async () => undefined,
    getSessionMetadata: async (targetUid: string) => ({
      uid: targetUid,
      backupVersion: targetUid === uidMissing ? 7 : 2,
      sessionRevoked: false,
      backupStatus: 'verified',
    }),
    listAllSessionMetadata: async () => [],
    restoreSessionToDir: async ({
      targetUid,
      targetDir,
      forceTakeover,
    }: {
      targetUid: string;
      targetDir: string;
      forceTakeover?: boolean;
    }) => {
      assert.equal(forceTakeover, true);
      if (targetUid === uidMissing) {
        return { restored: false, reason: 'NO_BACKUP_FOUND' };
      }
      retryAttempts += 1;
      if (retryAttempts === 1) {
        throw new Error('Temporary network timeout');
      }
      await fs.mkdir(targetDir, { recursive: true });
      await fs.writeFile(path.join(targetDir, 'creds.json'), JSON.stringify({ registered: true }));
      return { restored: true, version: 2, fileCount: 1 };
    },
    flushPendingBackups: async () => undefined,
  } as unknown as SessionBackupService;

  const manager = new MultiCustomerSessionManager({
    baseRootDir: tempRoot,
    sessionBackups: mockBackups,
    workerFactory: ({ uid: wUid, authDir }) => {
      let connected = false;
      return {
        ownerUid: wUid,
        getAuthDir: () => authDir,
        getSnapshot: () =>
          makeSnapshot({
            status: connected ? 'connected' : 'disconnected',
            socketLive: connected,
            hasSavedSession: connected,
          }),
        subscribe: () => () => undefined,
        setAuthStateUpdateListener: () => undefined,
        hasLocalRegisteredCreds: async () => {
          try {
            const raw = await fs.readFile(path.join(authDir, 'creds.json'), 'utf8');
            return Boolean((JSON.parse(raw) as { registered?: boolean }).registered);
          } catch {
            return false;
          }
        },
        disconnect: async () => makeSnapshot({ hasSavedSession: false }),
        reconnect: async () => {
          connected = true;
          return makeSnapshot({ status: 'connected', socketLive: true, hasSavedSession: true });
        },
        forceReconnectWithAuthOnDisk: async () => {
          connected = true;
          return makeSnapshot({ status: 'connected', socketLive: true, hasSavedSession: true });
        },
        updateLicenseConfig: async () => undefined,
        shutdown: async () => undefined,
      };
    },
  });

  try {
    const snap = await manager.reconnectWithR2Restore(uidRetry);
    assert.equal(snap.status, 'connected');
    assert.equal(retryAttempts, 2);

    await assert.rejects(
      () => manager.reconnectWithR2Restore(uidMissing),
      (err: unknown) => {
        if (!(err instanceof Error)) return false;
        return (
          (err as { code?: string }).code === 'NO_BACKUP_FOUND' &&
          err.message.includes('v7')
        );
      }
    );
  } finally {
    await manager.shutdownAll();
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});

test('reconnectWithR2Restore reports STORAGE_NOT_CONFIGURED when backup exists but provider is unavailable', async () => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'phantom-storage-unconf-'));
  const uid = 'user-unconfigured';

  const mockBackups = {
    getProviderKind: () => 'unconfigured',
    isProviderConfigured: () => false,
    acquireWorkerLease: async () => undefined,
    releaseWorkerLease: async () => undefined,
    scheduleBackup: () => undefined,
    markSessionRevoked: async () => undefined,
    clearSessionRevoked: async () => undefined,
    getSessionMetadata: async () => ({
      uid,
      backupVersion: 3,
      sessionRevoked: false,
      backupStatus: 'verified',
    }),
    listAllSessionMetadata: async () => [],
    restoreSessionToDir: async () => {
      throw new Error('Should not be called when unconfigured');
    },
    flushPendingBackups: async () => undefined,
  } as unknown as SessionBackupService;

  const manager = new MultiCustomerSessionManager({
    baseRootDir: tempRoot,
    sessionBackups: mockBackups,
    workerFactory: ({ uid: wUid, authDir }) => ({
      ownerUid: wUid,
      getAuthDir: () => authDir,
      getSnapshot: () => makeSnapshot({ hasSavedSession: false, removedFromPhone: false }),
      subscribe: () => () => undefined,
      setAuthStateUpdateListener: () => undefined,
      hasLocalRegisteredCreds: async () => false,
      disconnect: async () => makeSnapshot({ hasSavedSession: false }),
      reconnect: async () => makeSnapshot({ hasSavedSession: false }),
      updateLicenseConfig: async () => undefined,
      shutdown: async () => undefined,
    }),
  });

  try {
    await assert.rejects(
      () => manager.reconnectWithR2Restore(uid),
      (err: unknown) =>
        err instanceof Error && (err as { code?: string }).code === 'STORAGE_NOT_CONFIGURED'
    );
  } finally {
    await manager.shutdownAll();
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});

test('SessionBackupService.restoreSessionToDir takes over stale lease from previous container', async () => {
  const { MemorySessionMetadataStore, SessionBackupService: RealService } = await import(
    '../../server/sessionBackupService.ts'
  );
  const { MockR2StorageProvider } = await import('../../server/r2StorageProvider.ts');
  const { loadEncryptionKeyRing } = await import('../../server/sessionEncryption.ts');
  const cryptoMod = await import('node:crypto');

  const provider = new MockR2StorageProvider();
  const metadataStore = new MemorySessionMetadataStore();
  const keyRing = loadEncryptionKeyRing({
    SESSION_ENCRYPTION_KEY: cryptoMod.randomBytes(32).toString('hex'),
    SESSION_ENCRYPTION_KEY_ID: 'v1',
  });

  const oldWorker = new RealService({
    provider,
    metadataStore,
    keyRingLoader: () => keyRing,
    workerId: 'railway-old-container',
    leaseTtlMs: 60_000,
  });
  const newWorker = new RealService({
    provider,
    metadataStore,
    keyRingLoader: () => keyRing,
    workerId: 'railway-new-container',
    leaseTtlMs: 60_000,
  });

  const credsBuf = Buffer.from(JSON.stringify({ registered: true, registrationId: 99 }), 'utf8');
  await oldWorker.backupSessionBundle({
    uid: 'cust_stale_lease',
    sessionId: 'primary',
    bundle: {
      schemaVersion: 1,
      uid: 'cust_stale_lease',
      sessionId: 'primary',
      capturedAt: new Date().toISOString(),
      files: [{ relativePath: 'creds.json', contentBase64: credsBuf.toString('base64'), bytes: credsBuf.length }],
    },
  });

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'phantom-stale-lease-'));
  try {
    const res = await newWorker.restoreSessionToDir({
      actorUid: 'cust_stale_lease',
      targetUid: 'cust_stale_lease',
      sessionId: 'primary',
      targetDir: tmpDir,
    });
    assert.equal(res.restored, true);
    const saved = JSON.parse(await fs.readFile(path.join(tmpDir, 'creds.json'), 'utf8'));
    assert.equal(saved.registrationId, 99);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('backupSessionBundle performs zero redundant Class B headObject/getObject calls', async () => {
  const { MemorySessionMetadataStore, SessionBackupService: RealService } = await import(
    '../../server/sessionBackupService.ts'
  );
  const { MockR2StorageProvider } = await import('../../server/r2StorageProvider.ts');
  const { loadEncryptionKeyRing } = await import('../../server/sessionEncryption.ts');
  const cryptoMod = await import('node:crypto');

  const provider = new MockR2StorageProvider();
  let headCalls = 0;
  let getCalls = 0;
  let listCalls = 0;
  const origHead = provider.headObject.bind(provider);
  const origGet = provider.getObject.bind(provider);
  const origList = provider.listObjects.bind(provider);
  provider.headObject = async (key) => {
    headCalls += 1;
    return origHead(key);
  };
  provider.getObject = async (key) => {
    getCalls += 1;
    return origGet(key);
  };
  provider.listObjects = async (prefix) => {
    listCalls += 1;
    return origList(prefix);
  };

  const service = new RealService({
    provider,
    metadataStore: new MemorySessionMetadataStore(),
    keyRingLoader: () =>
      loadEncryptionKeyRing({
        SESSION_ENCRYPTION_KEY: cryptoMod.randomBytes(32).toString('hex'),
        SESSION_ENCRYPTION_KEY_ID: 'v1',
      }),
    workerId: 'w-class-b',
  });

  const credsBuf = Buffer.from(JSON.stringify({ registered: true, registrationId: 7 }), 'utf8');
  const result = await service.backupSessionBundle({
    uid: 'cust_b2_save',
    sessionId: 'primary',
    bundle: {
      schemaVersion: 1,
      uid: 'cust_b2_save',
      sessionId: 'primary',
      capturedAt: new Date().toISOString(),
      files: [{ relativePath: 'creds.json', contentBase64: credsBuf.toString('base64'), bytes: credsBuf.length }],
    },
  });

  assert.equal(result.verified, true);
  assert.equal(headCalls, 0);
  assert.equal(getCalls, 0);
  assert.equal(listCalls, 0);
});

test('B2 Class B cap exceeded stops retries immediately and pauses background cloud restores', async () => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'phantom-b2-cap-'));
  let restoreCalls = 0;
  let listStorageCalls = 0;
  const uid = 'user-b2-capped';

  const mockBackups = {
    getProviderKind: () => 'b2',
    isProviderConfigured: () => true,
    acquireWorkerLease: async () => undefined,
    releaseWorkerLease: async () => undefined,
    scheduleBackup: () => undefined,
    markSessionRevoked: async () => undefined,
    clearSessionRevoked: async () => undefined,
    getSessionMetadata: async () => ({
      uid,
      backupVersion: 5,
      sessionRevoked: false,
      backupStatus: 'verified',
    }),
    listAllSessionMetadata: async () => [
      {
        uid,
        backupVersion: 5,
        sessionRevoked: false,
        backupStatus: 'verified',
      },
    ],
    listBackupUidsFromStorage: async () => {
      listStorageCalls += 1;
      return [uid];
    },
    restoreSessionToDir: async () => {
      restoreCalls += 1;
      const err = new Error(
        'Cannot download file, download bandwidth or transaction (Class B) cap exceeded. See the Caps & Alerts page to increase your cap.'
      ) as Error & { name: string; code?: string };
      err.name = 'AccessDenied';
      err.code = 'AccessDenied';
      throw err;
    },
    flushPendingBackups: async () => undefined,
  } as unknown as SessionBackupService;

  const manager = new MultiCustomerSessionManager({
    baseRootDir: tempRoot,
    sessionBackups: mockBackups,
    workerFactory: ({ uid: wUid, authDir }) => ({
      ownerUid: wUid,
      getAuthDir: () => authDir,
      getSnapshot: () => makeSnapshot({ hasSavedSession: false, removedFromPhone: false }),
      subscribe: () => () => undefined,
      setAuthStateUpdateListener: () => undefined,
      hasLocalRegisteredCreds: async () => false,
      disconnect: async () => makeSnapshot({ hasSavedSession: false }),
      reconnect: async () => makeSnapshot({ hasSavedSession: false }),
      updateLicenseConfig: async () => undefined,
      shutdown: async () => undefined,
    }),
  });

  const prevKey = process.env.SESSION_ENCRYPTION_KEY;
  process.env.SESSION_ENCRYPTION_KEY = '0'.repeat(64);
  try {
    await assert.rejects(
      () => manager.reconnectWithR2Restore(uid),
      (err: unknown) =>
        err instanceof Error &&
        (err as { code?: string }).code === 'AccessDenied' &&
        /cap exceeded/i.test(err.message)
    );
    // Only 1 call in tryRestoreFromR2 (which trips the cooldown), zero retry loops!
    assert.equal(restoreCalls, 1);

    await manager.autoReconnectSavedSessions(async () => true, { forceDiscovery: true });
    assert.equal(listStorageCalls, 0);
    assert.equal(restoreCalls, 1);
  } finally {
    if (prevKey === undefined) {
      delete process.env.SESSION_ENCRYPTION_KEY;
    } else {
      process.env.SESSION_ENCRYPTION_KEY = prevKey;
    }
    await manager.shutdownAll();
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});

test('autoReconnectSavedSessions discovers active subscribers from getExtraCandidateUids and retries empty discovery', async () => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'phantom-extra-discovery-'));
  let metaCalls = 0;
  let extraCalls = 0;
  const uid = 'active-user-from-mongo';
  const reconnectedUids: string[] = [];

  const mockBackups = {
    getProviderKind: () => 'mock',
    isProviderConfigured: () => true,
    acquireWorkerLease: async () => undefined,
    releaseWorkerLease: async () => undefined,
    scheduleBackup: () => undefined,
    markSessionRevoked: async () => undefined,
    clearSessionRevoked: async () => undefined,
    getSessionMetadata: async () => null,
    listAllSessionMetadata: async () => {
      metaCalls += 1;
      return [];
    },
    listBackupUidsFromStorage: async () => [],
    restoreSessionToDir: async ({ targetDir }: { targetDir: string }) => {
      await fs.mkdir(targetDir, { recursive: true });
      await fs.writeFile(path.join(targetDir, 'creds.json'), JSON.stringify({ registered: true }));
      return { restored: true, version: 1, fileCount: 1 };
    },
    flushPendingBackups: async () => undefined,
  } as unknown as SessionBackupService;

  const manager = new MultiCustomerSessionManager({
    baseRootDir: tempRoot,
    sessionBackups: mockBackups,
    workerFactory: ({ uid: wUid, authDir }) => {
      let connected = false;
      return {
        ownerUid: wUid,
        getAuthDir: () => authDir,
        getSnapshot: () =>
          makeSnapshot({
            status: connected ? 'connected' : 'disconnected',
            socketLive: connected,
            hasSavedSession: true,
          }),
        subscribe: () => () => undefined,
        setAuthStateUpdateListener: () => undefined,
        hasLocalRegisteredCreds: async () => true,
        disconnect: async () => makeSnapshot({ status: 'disconnected' }),
        reconnect: async () => {
          reconnectedUids.push(wUid);
          connected = true;
          return makeSnapshot({ status: 'connected', socketLive: true, hasSavedSession: true });
        },
        forceReconnectWithAuthOnDisk: async () => {
          reconnectedUids.push(wUid);
          connected = true;
          return makeSnapshot({ status: 'connected', socketLive: true, hasSavedSession: true });
        },
        updateLicenseConfig: async () => undefined,
        shutdown: async () => undefined,
      };
    },
  });

  try {
    const res = await manager.autoReconnectSavedSessions(async () => true, {
      getExtraCandidateUids: async () => {
        extraCalls += 1;
        return [uid];
      },
    });
    assert.equal(metaCalls, 1);
    assert.equal(extraCalls, 1);
    assert.equal(res.reconnected, 1);
    assert.deepEqual(reconnectedUids, [uid]);
  } finally {
    await manager.shutdownAll();
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});

test('autoReconnectSavedSessions checks eligibility before worker cap and drops unrecoverable sessions after retry', async () => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'phantom-slot-guard-'));
  const expiredUid = 'user-expired-first';
  const activeUid = 'user-active-second';
  const transientUid = 'user-transient-err';
  let transientAttempts = 0;
  let workerSpawns = 0;

  const mockBackups = {
    getProviderKind: () => 'mock',
    isProviderConfigured: () => true,
    acquireWorkerLease: async () => undefined,
    releaseWorkerLease: async () => undefined,
    scheduleBackup: () => undefined,
    markSessionRevoked: async () => undefined,
    clearSessionRevoked: async () => undefined,
    getSessionMetadata: async () => null,
    listAllSessionMetadata: async () => [
      { uid: expiredUid, backupVersion: 1, sessionRevoked: false, backupStatus: 'verified' },
      { uid: activeUid, backupVersion: 1, sessionRevoked: false, backupStatus: 'verified' },
      { uid: transientUid, backupVersion: 1, sessionRevoked: false, backupStatus: 'verified' },
    ],
    restoreSessionToDir: async ({
      targetUid,
      targetDir,
    }: {
      targetUid: string;
      targetDir: string;
    }) => {
      if (targetUid === activeUid) {
        await fs.mkdir(targetDir, { recursive: true });
        await fs.writeFile(path.join(targetDir, 'creds.json'), JSON.stringify({ registered: true }));
        return { restored: true, version: 1, fileCount: 1 };
      }
      return { restored: false, reason: 'NO_BACKUP_FOUND' };
    },
    flushPendingBackups: async () => undefined,
  } as unknown as SessionBackupService;

  const manager = new MultiCustomerSessionManager({
    baseRootDir: tempRoot,
    maxConcurrentWorkers: 1,
    sessionBackups: mockBackups,
    workerFactory: ({ uid: wUid, authDir }) => {
      workerSpawns += 1;
      let connected = false;
      return {
        ownerUid: wUid,
        getAuthDir: () => authDir,
        getSnapshot: () =>
          makeSnapshot({
            status: connected ? 'connected' : 'disconnected',
            socketLive: connected,
            hasSavedSession: wUid === activeUid,
          }),
        subscribe: () => () => undefined,
        setAuthStateUpdateListener: () => undefined,
        hasLocalRegisteredCreds: async () => wUid === activeUid,
        disconnect: async () => makeSnapshot({ status: 'disconnected' }),
        reconnect: async () => {
          connected = true;
          return makeSnapshot({ status: 'connected', socketLive: true, hasSavedSession: true });
        },
        forceReconnectWithAuthOnDisk: async () => {
          connected = true;
          return makeSnapshot({ status: 'connected', socketLive: true, hasSavedSession: true });
        },
        updateLicenseConfig: async () => undefined,
        shutdown: async () => undefined,
      };
    },
  });

  try {
    const res = await manager.autoReconnectSavedSessions(async (uid) => {
      if (uid === expiredUid) return false;
      if (uid === transientUid) {
        transientAttempts += 1;
        throw new Error('Cold start Firestore timeout');
      }
      return true;
    });
    assert.equal(res.reconnected, 1);
    assert.equal(res.dropped, 1);
    assert.equal(transientAttempts, 1);
    // Only the eligible active user should have spawned a worker — expired user didn't take the slot!
    assert.equal(workerSpawns, 1);
    assert.equal(manager.getWorkerCount(), 1);
    assert.ok(manager.getExistingWorker(activeUid));
  } finally {
    await manager.shutdownAll();
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});

test('listBackupUidsFromStorage discovers UIDs beyond 500 objects and prioritizes latest.enc.json', async () => {
  const { MemorySessionMetadataStore, SessionBackupService: RealService } = await import(
    '../../server/sessionBackupService.ts'
  );
  const { MockR2StorageProvider } = await import('../../server/r2StorageProvider.ts');
  const { loadEncryptionKeyRing } = await import('../../server/sessionEncryption.ts');
  const cryptoMod = await import('node:crypto');

  const provider = new MockR2StorageProvider();
  // Seed 520 versioned objects under early UIDs plus 1 latest pointer under a late UID
  for (let i = 0; i < 520; i += 1) {
    await provider.putObject({
      key: `sessions/aaa_early_user/primary/v${i}.enc.json`,
      body: Buffer.from('{}'),
      contentType: 'application/json',
    });
  }
  await provider.putObject({
    key: 'sessions/zzz_late_user/primary/latest.enc.json',
    body: Buffer.from('{}'),
    contentType: 'application/json',
  });

  const service = new RealService({
    provider,
    metadataStore: new MemorySessionMetadataStore(),
    keyRingLoader: () =>
      loadEncryptionKeyRing({
        SESSION_ENCRYPTION_KEY: cryptoMod.randomBytes(32).toString('hex'),
        SESSION_ENCRYPTION_KEY_ID: 'v1',
      }),
    workerId: 'w-list-discovery',
  });

  const discovered = await service.listBackupUidsFromStorage();
  assert.ok(discovered.includes('aaa_early_user'));
  assert.ok(discovered.includes('zzz_late_user'));
});

