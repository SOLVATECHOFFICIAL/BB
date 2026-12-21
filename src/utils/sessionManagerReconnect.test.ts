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
