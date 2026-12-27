import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  MemorySessionMetadataStore,
  SessionBackupService,
  SessionStorageHttpError,
} from '../../server/sessionBackupService.ts';
import {
  MockR2StorageProvider,
} from '../../server/r2StorageProvider.ts';
import {
  MultiCustomerSessionManager,
  WorkerManagerError,
  type ManagedWorkerHandle,
} from '../../server/sessionManager.ts';
import type { EncryptionKeyRing } from '../../server/sessionEncryption.ts';
import type { WhatsAppStateSnapshot } from '../types/whatsapp.ts';
import { calculateNextExpiryMs, DAY_MS } from './subscription.ts';
import { normalizePhoneToE164 } from './phoneAuth.ts';

function createTestKeyRing(): EncryptionKeyRing {
  return {
    activeKeyId: 'v1',
    keys: new Map([['v1', crypto.randomBytes(32)]]),
  };
}

function makeFakeSnapshot(overrides: Partial<WhatsAppStateSnapshot> = {}): WhatsAppStateSnapshot {
  return {
    status: 'disconnected',
    socketLive: false,
    qrDataUrl: null,
    pairingCode: null,
    pairingTargetPhone: null,
    pairingConfirmedByServer: false,
    connectedUser: null,
    hasSavedSession: false,
    hasEverConnected: false,
    savedSessions: [],
    sessionsDiscovering: false,
    lastSessionDiscoveryAt: null,
    lastSessionDiscoveryError: null,
    removedFromPhone: false,
    lastConnectedAt: null,
    deviceProfile: 'ubuntu',
    browserProfile: 'Chrome',
    storedMessageCount: 0,
    vaultCount: 0,
    lastError: null,
    vivLogs: [],
    decryptedMedia: [],
    autoReactConfig: {} as WhatsAppStateSnapshot['autoReactConfig'],
    groups: [],
    groupsLoading: false,
    groupsLastUpdatedAt: null,
    autoReactLogs: [],
    channels: [],
    channelsLoading: false,
    channelAutoReactConfig: {} as WhatsAppStateSnapshot['channelAutoReactConfig'],
    channelAutoReactLogs: [],
    tagAllLogs: [],
    antiDeleteConfig: {} as WhatsAppStateSnapshot['antiDeleteConfig'],
    antiDeleteLogs: [],
    antiEditConfig: {} as WhatsAppStateSnapshot['antiEditConfig'],
    antiEditLogs: [],
    statusAutomationConfig: {} as WhatsAppStateSnapshot['statusAutomationConfig'],
    statusAutomationLogs: [],
    fakeTypingConfig: {} as WhatsAppStateSnapshot['fakeTypingConfig'],
    statusHiddenState: {} as WhatsAppStateSnapshot['statusHiddenState'],
    pendingStatuses: [],
    pendingStatusProcessing: {} as WhatsAppStateSnapshot['pendingStatusProcessing'],
    autoReplyConfig: {} as WhatsAppStateSnapshot['autoReplyConfig'],
    autoReplyLogs: [],
    groupGreetingsConfig: {} as WhatsAppStateSnapshot['groupGreetingsConfig'],
    greetingLogs: [],
    groupSecurityConfig: {} as WhatsAppStateSnapshot['groupSecurityConfig'],
    groupSecurityLogs: [],
    scheduledStatuses: [],
    spamSettings: {} as WhatsAppStateSnapshot['spamSettings'],
    spamStatus: {} as WhatsAppStateSnapshot['spamStatus'],
    licenseConfig: {} as WhatsAppStateSnapshot['licenseConfig'],
    offlineBackup: {} as WhatsAppStateSnapshot['offlineBackup'],
    sendStatusLogs: [],
    stickerLogs: [],
    waVersion: null,
    botUpdating: false,
    lastBotUpdateAt: null,
    lastBotUpdateSummary: null,
    ...overrides,
  };
}

class FakeWorker implements ManagedWorkerHandle {
  public readonly ownerUid: string;
  private readonly authDir: string;
  public snapshot: WhatsAppStateSnapshot;
  public reconnectCalls = 0;
  public disconnectCalls: boolean[] = [];
  public lifecycle: { onRevoked?: (r: string) => void; onConnected?: () => void } | null = null;
  private listeners = new Set<(s: WhatsAppStateSnapshot) => void>();

  constructor(uid: string, authDir: string) {
    this.ownerUid = uid;
    this.authDir = authDir;
    this.snapshot = makeFakeSnapshot();
  }

  getAuthDir() {
    return this.authDir;
  }

  getSnapshot() {
    return { ...this.snapshot };
  }

  subscribe(listener: (s: WhatsAppStateSnapshot) => void) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  setAuthStateUpdateListener() {}

  setSessionLifecycleListener(
    listener: { onRevoked?: (reason: string) => void; onConnected?: () => void } | null
  ) {
    this.lifecycle = listener;
  }

  async hasLocalRegisteredCreds(): Promise<boolean> {
    try {
      const raw = await fs.readFile(path.join(this.authDir, 'creds.json'), 'utf8');
      return Boolean((JSON.parse(raw) as { registered?: boolean }).registered);
    } catch {
      return false;
    }
  }

  markRevokedFromMetadata(reason?: string | null) {
    this.snapshot.hasSavedSession = false;
    this.snapshot.removedFromPhone = true;
    this.snapshot.status = 'disconnected';
    this.snapshot.lastError = reason ?? 'Session revoked.';
    for (const l of this.listeners) l(this.getSnapshot());
  }

  async writeRegisteredCreds() {
    await fs.mkdir(this.authDir, { recursive: true });
    await fs.writeFile(
      path.join(this.authDir, 'creds.json'),
      JSON.stringify({ registered: true, me: { id: `${this.ownerUid}@s.whatsapp.net` } })
    );
    this.snapshot.hasSavedSession = true;
  }

  async simulateConnected() {
    this.snapshot.status = 'connected';
    this.snapshot.socketLive = true;
    this.snapshot.hasSavedSession = true;
    this.snapshot.removedFromPhone = false;
    this.lifecycle?.onConnected?.();
    for (const l of this.listeners) l(this.getSnapshot());
  }

  async simulateRevoked(reason = 'Removed from Linked Devices') {
    this.snapshot.status = 'disconnected';
    this.snapshot.socketLive = false;
    this.snapshot.hasSavedSession = false;
    this.snapshot.removedFromPhone = true;
    this.snapshot.lastError = reason;
    this.lifecycle?.onRevoked?.(reason);
    for (const l of this.listeners) l(this.getSnapshot());
  }

  async disconnect(resetAuth = false) {
    this.disconnectCalls.push(resetAuth);
    this.snapshot.status = 'disconnected';
    this.snapshot.socketLive = false;
    return this.getSnapshot();
  }

  async reconnect() {
    this.reconnectCalls += 1;
    const hasCreds = await this.hasLocalRegisteredCreds();
    if (!hasCreds) {
      throw new Error('No saved registered credentials found locally.');
    }
    this.snapshot.status = 'connected';
    this.snapshot.socketLive = true;
    this.snapshot.hasSavedSession = true;
    this.snapshot.removedFromPhone = false;
    return this.getSnapshot();
  }

  async updateLicenseConfig() {
    return {};
  }

  async shutdown() {
    this.snapshot.socketLive = false;
  }
}

async function createTestHarness() {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), 'phantom-phase5-'));
  const provider = new MockR2StorageProvider();
  const metadataStore = new MemorySessionMetadataStore();
  const keyRing = createTestKeyRing();
  const backupService = new SessionBackupService({
    provider,
    metadataStore,
    keyRingLoader: () => keyRing,
    debounceMs: 50,
  });
  const workers = new Map<string, FakeWorker>();
  const makeManager = () =>
    new MultiCustomerSessionManager({
      baseRootDir: rootDir,
      sessionBackups: backupService,
      workerFactory: ({ uid, authDir }) => {
        const w = new FakeWorker(uid, authDir);
        workers.set(uid, w);
        return w;
      },
    });
  return { rootDir, provider, metadataStore, backupService, workers, makeManager };
}

test('Scenario 1: New customer with normalized phone is eligible for first-time pairing', async () => {
  const harness = await createTestHarness();
  const manager = harness.makeManager();
  try {
    const phone = normalizePhoneToE164('08031234567', '234');
    assert.equal(phone.valid, true);
    if (phone.valid) assert.equal(phone.e164, '+2348031234567');

    const check = await manager.canStartFreshPairing('customer_new_1');
    assert.deepEqual(check, { allowed: true, reason: 'no_session' });
  } finally {
    await manager.shutdownAll();
    await fs.rm(harness.rootDir, { recursive: true, force: true });
  }
});

test('Scenario 2: Temporary disconnect allows Reconnect without overwriting valid session', async () => {
  const harness = await createTestHarness();
  const manager = harness.makeManager();
  try {
    const worker = (await manager.getOrCreateWorker('customer_2')) as FakeWorker;
    await worker.writeRegisteredCreds();
    await worker.simulateConnected();
    await worker.disconnect(false);

    // Must block accidental fresh pairing while valid session exists
    const freshCheck = await manager.canStartFreshPairing('customer_2');
    assert.equal(freshCheck.allowed, false);
    if (!freshCheck.allowed) assert.equal(freshCheck.code, 'SESSION_ALREADY_EXISTS');

    // Reconnect restores without re-pairing
    const snap = await manager.reconnectWithR2Restore('customer_2');
    assert.equal(snap.status, 'connected');
    assert.equal(worker.reconnectCalls, 1);
  } finally {
    await manager.shutdownAll();
    await fs.rm(harness.rootDir, { recursive: true, force: true });
  }
});

test('Scenario 3: Simulated Railway restart restores encrypted R2 backup automatically', async () => {
  const harness = await createTestHarness();
  let manager = harness.makeManager();
  try {
    const uid = 'customer_restart_3';
    const worker = (await manager.getOrCreateWorker(uid)) as FakeWorker;
    await worker.writeRegisteredCreds();
    await harness.backupService.backupSessionFromDir({
      uid,
      authDir: worker.getAuthDir(),
      force: true,
    });
    await manager.shutdownAll();

    // Simulate ephemeral disk wipe after Railway redeploy
    await fs.rm(harness.rootDir, { recursive: true, force: true });
    await fs.mkdir(harness.rootDir, { recursive: true });

    // Fresh manager restores encrypted backup from R2 automatically
    manager = harness.makeManager();
    const freshPairCheck = await manager.canStartFreshPairing(uid);
    assert.equal(freshPairCheck.allowed, false);
    const snap = await manager.reconnectWithR2Restore(uid);
    assert.equal(snap.status, 'connected');
    assert.equal(snap.hasSavedSession, true);
  } finally {
    await manager.shutdownAll();
    await fs.rm(harness.rootDir, { recursive: true, force: true });
  }
});

test('Scenario 4 & 5: Expiry stops worker non-destructively; renewal accumulates time and reconnects from R2', async () => {
  const harness = await createTestHarness();
  const manager = harness.makeManager();
  try {
    const uid = 'customer_expiry_4';
    const worker = (await manager.getOrCreateWorker(uid)) as FakeWorker;
    await worker.writeRegisteredCreds();
    await worker.simulateConnected();
    await harness.backupService.backupSessionFromDir({
      uid,
      authDir: worker.getAuthDir(),
      force: true,
    });

    // Non-destructive disconnect on expiry preserves credentials & backup
    await manager.disconnectCustomerNonDestructive(uid);
    assert.deepEqual(worker.disconnectCalls, [false]);
    const metaAfterExpiry = await harness.backupService.getSessionMetadata(uid);
    assert.equal(metaAfterExpiry?.backupStatus, 'verified');
    assert.equal(Boolean(metaAfterExpiry?.sessionRevoked), false);

    // Renewal math accumulates cleanly when still active, starts from now when expired
    const now = Date.parse('2026-12-20T12:00:00Z');
    const renewedFromExpired = calculateNextExpiryMs({
      nowMs: now,
      currentStatus: 'expired',
      currentExpiresAtMs: now - DAY_MS,
      durationDays: 30,
    });
    assert.equal(renewedFromExpired, now + 30 * DAY_MS);

    const renewedAccumulated = calculateNextExpiryMs({
      nowMs: now,
      currentStatus: 'active',
      currentExpiresAtMs: now + 5 * DAY_MS,
      durationDays: 30,
    });
    assert.equal(renewedAccumulated, now + 35 * DAY_MS);

    // Reconnect after renewal succeeds with saved backup
    const reconnected = await manager.reconnectWithR2Restore(uid);
    assert.equal(reconnected.status, 'connected');
  } finally {
    await manager.shutdownAll();
    await fs.rm(harness.rootDir, { recursive: true, force: true });
  }
});

test('Scenario 6: Revoked Linked Devices session blocks silent restore and allows fresh pairing', async () => {
  const harness = await createTestHarness();
  let manager = harness.makeManager();
  try {
    const uid = 'customer_revoked_6';
    const worker = (await manager.getOrCreateWorker(uid)) as FakeWorker;
    await worker.writeRegisteredCreds();
    await harness.backupService.backupSessionFromDir({
      uid,
      authDir: worker.getAuthDir(),
      force: true,
    });

    // Simulate manual removal from WhatsApp Linked Devices
    await worker.simulateRevoked('Removed from Linked Devices on phone.');
    await new Promise((r) => setTimeout(r, 20));

    // Reconnect must fail loudly with SESSION_REVOKED
    await assert.rejects(
      () => manager.reconnectWithR2Restore(uid),
      (err: unknown) => err instanceof WorkerManagerError && err.code === 'SESSION_REVOKED'
    );

    // Even after restart, revoked session is NOT silently restored from R2
    await manager.shutdownAll();
    await fs.rm(harness.rootDir, { recursive: true, force: true });
    await fs.mkdir(harness.rootDir, { recursive: true });
    manager = harness.makeManager();
    const restartedWorker = (await manager.getOrCreateWorker(uid)) as FakeWorker;
    assert.equal(restartedWorker.getSnapshot().removedFromPhone, true);

    // Customer IS allowed to start a fresh first-time pairing with their registered phone
    const freshCheck = await manager.canStartFreshPairing(uid);
    assert.deepEqual(freshCheck, { allowed: true, reason: 'session_revoked' });

    // Connecting a new valid session clears the revoked flag
    await restartedWorker.simulateConnected();
    await new Promise((r) => setTimeout(r, 20));
    const clearedMeta = await harness.backupService.getSessionMetadata(uid);
    assert.equal(clearedMeta?.sessionRevoked, false);
  } finally {
    await manager.shutdownAll();
    await fs.rm(harness.rootDir, { recursive: true, force: true });
  }
});

test('Scenario 7: Server enforces code-generation license check (with confirmed admin exemption)', async () => {
  const subSrc = await fs.readFile(path.resolve('server/subscriptionService.ts'), 'utf8');
  const serverSrc = await fs.readFile(path.resolve('server.ts'), 'utf8');
  const adminSrc = await fs.readFile(path.resolve('src/components/AdminPanelView.tsx'), 'utf8');

  assert.match(subSrc, /export async function checkCodeGenerationAccess/);
  assert.match(subSrc, /LICENSE_REQUIRED_FOR_CODES/);
  assert.match(subSrc, /if \(admin\) \{\s*return \{ allowed: true, isAdmin: true, licenseActive \};/);
  assert.match(serverSrc, /app\.get\('\/api\/licenses\/can-generate'/);
  assert.match(serverSrc, /checkCodeGenerationAccess\(req\.authUser!, sessionHooks\)/);
  assert.match(adminSrc, /\/api\/licenses\/can-generate/);
  assert.match(adminSrc, /Code generation unavailable/);
});

test('Scenario 8: Suspended account UI disables and greys out all non-admin controls', async () => {
  const appSrc = await fs.readFile(path.resolve('src/App.tsx'), 'utf8');
  const pairSrc = await fs.readFile(path.resolve('src/components/PairTabView.tsx'), 'utf8');
  const headerSrc = await fs.readFile(path.resolve('src/components/AppHeader.tsx'), 'utf8');
  const serverSrc = await fs.readFile(path.resolve('server.ts'), 'utf8');

  assert.match(
    appSrc,
    /<fieldset[\s\S]*disabled=\{effectivelySuspended && activeTab !== 'admin' && activeTab !== 'affiliate'\}/
  );
  assert.match(appSrc, /<SubscriptionTabView[\s\S]*<\/fieldset>/);
  assert.match(appSrc, /global-account-suspended-banner/);
  assert.match(pairSrc, /accountSuspended/);
  assert.match(pairSrc, /controlsDisabled = busyAction \|\| accountSuspended/);
  // Ensure sessions/restore cannot bypass revocation check
  assert.match(serverSrc, /app\.post\('\/api\/whatsapp\/sessions\/restore'[\s\S]*meta\?\.sessionRevoked/);
  // Keep AppHeader profile popover test #88 invariant intact
  assert.doesNotMatch(headerSrc, /Apply Live Bot Update/);
  assert.doesNotMatch(headerSrc, /Manage WhatsApp Pairing/);
});

test('Scenario 9: Permanent phone identity rejects tampering and removes editable pairing inputs', async () => {
  const serverSrc = await fs.readFile(path.resolve('server.ts'), 'utf8');
  const pairSrc = await fs.readFile(path.resolve('src/components/PairTabView.tsx'), 'utf8');
  const rulesSrc = await fs.readFile(path.resolve('firestore.rules'), 'utf8');

  assert.match(serverSrc, /getCustomerPermanentPhone\(req\.authUser!\.uid\)/);
  assert.match(serverSrc, /PHONE_CHANGE_FORBIDDEN/);
  assert.doesNotMatch(pairSrc, /id="wa-pairing-phone"/);
  assert.doesNotMatch(pairSrc, /id="wa-pairing-country"/);
  assert.doesNotMatch(pairSrc, /type="tel"/);
  assert.match(rulesSrc, /hasOnly\(\['fullName', 'updatedAt'\]\)/);
});

test('Scenario 10: Two customers are strictly isolated with zero cross-session access', async () => {
  const harness = await createTestHarness();
  const manager = harness.makeManager();
  try {
    const workerA = (await manager.getOrCreateWorker('customer_alpha')) as FakeWorker;
    const workerB = (await manager.getOrCreateWorker('customer_beta')) as FakeWorker;
    assert.notEqual(workerA.getAuthDir(), workerB.getAuthDir());

    await workerA.writeRegisteredCreds();
    await harness.backupService.backupSessionFromDir({
      uid: 'customer_alpha',
      authDir: workerA.getAuthDir(),
      force: true,
    });

    // Customer B attempting to list/retrieve/restore/delete Customer A's session MUST fail
    await assert.rejects(
      () =>
        harness.backupService.listCustomerBackups({
          actorUid: 'customer_beta',
          targetUid: 'customer_alpha',
        }),
      (err: unknown) => err instanceof SessionStorageHttpError && err.code === 'FORBIDDEN_NAMESPACE'
    );
    await assert.rejects(
      () =>
        harness.backupService.retrieveAndDecryptBackup({
          actorUid: 'customer_beta',
          targetUid: 'customer_alpha',
        }),
      (err: unknown) => err instanceof SessionStorageHttpError && err.code === 'FORBIDDEN_NAMESPACE'
    );
    await assert.rejects(
      () =>
        harness.backupService.restoreSessionToDir({
          actorUid: 'customer_beta',
          targetUid: 'customer_alpha',
          targetDir: workerB.getAuthDir(),
        }),
      (err: unknown) => err instanceof SessionStorageHttpError && err.code === 'FORBIDDEN_NAMESPACE'
    );
    await assert.rejects(
      () =>
        harness.backupService.deleteCustomerSessionBackups({
          actorUid: 'customer_beta',
          targetUid: 'customer_alpha',
        }),
      (err: unknown) => err instanceof SessionStorageHttpError && err.code === 'FORBIDDEN_NAMESPACE'
    );
  } finally {
    await manager.shutdownAll();
    await fs.rm(harness.rootDir, { recursive: true, force: true });
  }
});
