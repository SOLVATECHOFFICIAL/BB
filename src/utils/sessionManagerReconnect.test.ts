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
