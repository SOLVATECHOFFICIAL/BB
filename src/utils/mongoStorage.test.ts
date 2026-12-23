import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  MongoSessionStorageProvider,
  type MongoSessionCollectionAdapter,
  type MongoSessionObjectDoc,
} from '../../server/mongoStorageProvider.ts';
import {
  createConfiguredStorageProvider,
  getStorageConfigStatus,
} from '../../server/r2StorageProvider.ts';
import {
  MemorySessionMetadataStore,
  SessionBackupService,
} from '../../server/sessionBackupService.ts';
import { loadEncryptionKeyRing } from '../../server/sessionEncryption.ts';

function createInMemoryMongoAdapter(): {
  adapter: MongoSessionCollectionAdapter;
  docs: Map<string, MongoSessionObjectDoc>;
  getListReturnedBody: () => boolean;
} {
  const docs = new Map<string, MongoSessionObjectDoc>();
  let listReturnedBody = false;

  const adapter: MongoSessionCollectionAdapter = {
    async replaceOne(filter, replacement) {
      docs.set(filter._id, replacement);
      return { acknowledged: true, upsertedCount: 1 };
    },
    async findOne(filter, options) {
      const found = docs.get(filter._id);
      if (!found) return null;
      if (options?.projection?.body === 0) {
        const { body: _omitted, ...rest } = found;
        return rest as MongoSessionObjectDoc;
      }
      return found;
    },
    async findByPrefix(prefix) {
      const out: Array<Omit<MongoSessionObjectDoc, 'body'>> = [];
      for (const [id, doc] of docs.entries()) {
        if (!id.startsWith(prefix)) continue;
        const { body: _omitted, ...rest } = doc;
        if ('body' in rest) listReturnedBody = true;
        out.push(rest);
      }
      return out.sort((a, b) => a._id.localeCompare(b._id));
    },
    async deleteOne(filter) {
      const existed = docs.delete(filter._id);
      return { deletedCount: existed ? 1 : 0 };
    },
    async deleteByPrefix(prefix) {
      let count = 0;
      for (const id of Array.from(docs.keys())) {
        if (id.startsWith(prefix)) {
          docs.delete(id);
          count += 1;
        }
      }
      return { deletedCount: count };
    },
  };

  return { adapter, docs, getListReturnedBody: () => listReturnedBody };
}

test('getStorageConfigStatus prefers MONGODB_URI over B2/R2 and fails closed when invalid', () => {
  const mongoOverB2 = getStorageConfigStatus({
    NODE_ENV: 'production',
    STORAGE_PROVIDER: 'b2',
    R2_STORAGE_PROVIDER: 'r2',
    MONGODB_URI: 'mongodb+srv://user:pass@cluster0.mongodb.net/?retryWrites=true&w=majority',
    MONGODB_DB_NAME: 'phantom_prod',
    B2_ENDPOINT: 'https://s3.us-west-004.backblazeb2.com',
    B2_BUCKET_NAME: 'old-b2',
    B2_KEY_ID: 'key',
    B2_APPLICATION_KEY: 'secret',
  });
  assert.equal(mongoOverB2.provider, 'mongodb');
  assert.equal(mongoOverB2.configured, true);
  assert.equal(mongoOverB2.mongoConfigured, true);
  assert.equal(mongoOverB2.bucketName, 'phantom_prod.session_objects');
  assert.equal(mongoOverB2.productionError, null);

  const created = createConfiguredStorageProvider({
    NODE_ENV: 'production',
    MONGODB_URI: 'mongodb+srv://user:pass@cluster0.mongodb.net/',
  });
  assert.equal(created.kind, 'mongodb');
  assert.equal(created.configured, true);

  const forcedMissing = getStorageConfigStatus({
    NODE_ENV: 'production',
    STORAGE_PROVIDER: 'mongodb',
  });
  assert.equal(forcedMissing.provider, 'mongodb');
  assert.equal(forcedMissing.configured, false);
  assert.ok(forcedMissing.productionError);

  const forcedInvalid = getStorageConfigStatus({
    NODE_ENV: 'production',
    STORAGE_PROVIDER: 'mongodb',
    MONGODB_URI: 'https://not-a-mongo-uri.example.com',
  });
  assert.equal(forcedInvalid.configured, false);
  assert.match(forcedInvalid.productionError || '', /mongodb/i);
});

test('MongoSessionStorageProvider enforces prefix isolation, omits body on list, and restores cleanly across fresh server dirs', async () => {
  const { adapter, docs, getListReturnedBody } = createInMemoryMongoAdapter();
  const provider = new MongoSessionStorageProvider({
    uri: 'mongodb+srv://local-test.invalid/',
    dbName: 'phantom_test',
    collectionName: 'session_objects',
    collectionAdapter: adapter,
  });

  const metadataStore = new MemorySessionMetadataStore();
  const keyRing = loadEncryptionKeyRing({
    SESSION_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'),
    SESSION_ENCRYPTION_KEY_ID: 'v1',
  });

  const service = new SessionBackupService({
    provider,
    metadataStore,
    keyRingLoader: () => keyRing,
    workerId: 'railway-old',
  });

  const makeBundle = (uid: string, marker: string) => {
    const buf = Buffer.from(
      JSON.stringify({ registered: true, me: { id: `${uid}:1@s.whatsapp.net` }, marker }),
      'utf8'
    );
    return {
      schemaVersion: 1 as const,
      uid,
      sessionId: 'primary',
      capturedAt: new Date().toISOString(),
      files: [{ relativePath: 'creds.json', contentBase64: buf.toString('base64'), bytes: buf.length }],
    };
  };

  // Upload 3 versions for cust_a and 1 for cust_b
  await service.backupSessionBundle({ uid: 'cust_a', sessionId: 'primary', bundle: makeBundle('cust_a', 'v1') });
  await service.backupSessionBundle({ uid: 'cust_a', sessionId: 'primary', bundle: makeBundle('cust_a', 'v2') });
  const r3 = await service.backupSessionBundle({
    uid: 'cust_a',
    sessionId: 'primary',
    bundle: makeBundle('cust_a', 'v3'),
  });
  await service.backupSessionBundle({ uid: 'cust_b', sessionId: 'primary', bundle: makeBundle('cust_b', 'b1') });

  assert.equal(r3.verified, true);
  assert.equal(r3.version, 3);

  // MongoDB keeps only latest.enc.json + 1 versioned doc per user to stay lean inside 512 MB free tier
  const custAObjects = await provider.listObjects('sessions/cust_a/');
  assert.equal(custAObjects.length, 2);
  assert.equal(getListReturnedBody(), false);
  assert.ok(custAObjects.some((o) => o.key.endsWith('/latest.enc.json')));
  assert.ok(custAObjects.some((o) => o.key.endsWith('/v000003.enc.json')));

  // Simulate moving to a brand new Railway account with wiped local disk & same MONGODB_URI
  const freshService = new SessionBackupService({
    provider,
    metadataStore,
    keyRingLoader: () => keyRing,
    workerId: 'railway-new',
  });
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'phantom-mongo-move-'));
  try {
    const restored = await freshService.restoreSessionToDir({
      actorUid: 'cust_a',
      targetUid: 'cust_a',
      sessionId: 'primary',
      targetDir: tmpDir,
    });
    assert.equal(restored.restored, true);
    const creds = JSON.parse(await fs.readFile(path.join(tmpDir, 'creds.json'), 'utf8'));
    assert.equal(creds.marker, 'v3');
    assert.equal(creds.registered, true);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }

  // Deleting cust_a must never touch cust_b
  const deleted = await provider.deletePrefix('sessions/cust_a/');
  assert.equal(deleted, 2);
  assert.equal(docs.size, 2);
  const custBStillThere = await provider.listObjects('sessions/cust_b/');
  assert.equal(custBStillThere.length, 2);
});

test('canStartFreshPairing unblocks pairing when migrating from old B2 metadata to empty MongoDB', async () => {
  const { MultiCustomerSessionManager } = await import('../../server/sessionManager.ts');
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'phantom-migrate-pair-'));
  const uid = 'cust-migrated-1';

  const mockBackups = {
    getProviderKind: () => 'mongodb',
    isProviderConfigured: () => true,
    acquireWorkerLease: async () => undefined,
    releaseWorkerLease: async () => undefined,
    scheduleBackup: () => undefined,
    markSessionRevoked: async () => undefined,
    clearSessionRevoked: async () => undefined,
    getSessionMetadata: async () => ({
      uid,
      provider: 'b2',
      backupVersion: 11,
      backupStatus: 'verified',
      sessionRevoked: false,
    }),
    listCustomerBackups: async () => [],
    listAllSessionMetadata: async () => [],
    restoreSessionToDir: async () => ({ restored: false, reason: 'NO_BACKUP_FOUND' }),
    flushPendingBackups: async () => undefined,
  } as unknown as SessionBackupService;

  const manager = new MultiCustomerSessionManager({
    baseRootDir: tempRoot,
    sessionBackups: mockBackups,
  });

  try {
    const decision = await manager.canStartFreshPairing(uid);
    assert.equal(decision.allowed, true);
    assert.equal(await manager.hasRecoverableCloudBackup(uid), false);
  } finally {
    await manager.shutdownAll();
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});

test('safe cleanup deletes only duplicate versions, revoked backups, sample_* DBs, and stale temp files while protecting active users', async () => {
  const { adapter, docs } = createInMemoryMongoAdapter();
  const droppedDbs: string[] = [];
  const fakeDbs = new Map<string, number>([
    ['sample_mflix', 120 * 1024 * 1024],
    ['sample_airbnb', 22 * 1024 * 1024],
    ['phantom_sessions', 5 * 1024 * 1024],
    ['admin', 1024],
  ]);
  adapter.listDatabases = async () =>
    Array.from(fakeDbs.entries()).map(([name, sizeOnDisk]) => ({ name, sizeOnDisk }));
  adapter.dropDatabase = async (dbName: string) => {
    droppedDbs.push(dbName);
    return fakeDbs.delete(dbName);
  };

  const provider = new MongoSessionStorageProvider({
    uri: 'mongodb+srv://local-test.invalid/',
    dbName: 'phantom_sessions',
    collectionName: 'session_objects',
    collectionAdapter: adapter,
  });
  const metadataStore = new MemorySessionMetadataStore();
  const keyRing = loadEncryptionKeyRing({
    SESSION_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'),
    SESSION_ENCRYPTION_KEY_ID: 'v1',
  });
  const service = new SessionBackupService({
    provider,
    metadataStore,
    keyRingLoader: () => keyRing,
    workerId: 'cleanup-worker',
  });

  const makeBundle = (uid: string) => {
    const buf = Buffer.from(
      JSON.stringify({ registered: true, me: { id: `${uid}:1@s.whatsapp.net` } }),
      'utf8'
    );
    return {
      schemaVersion: 1 as const,
      uid,
      sessionId: 'primary',
      capturedAt: new Date().toISOString(),
      files: [{ relativePath: 'creds.json', contentBase64: buf.toString('base64'), bytes: buf.length }],
    };
  };

  // Active user with latest + duplicate versioned copy
  await service.backupSessionBundle({ uid: 'active_user', sessionId: 'primary', bundle: makeBundle('active_user') });
  // Revoked user (real 401 logged out)
  await service.backupSessionBundle({ uid: 'revoked_user', sessionId: 'primary', bundle: makeBundle('revoked_user') });
  await service.markSessionRevoked('revoked_user', 'WhatsApp HTTP 401 logged out from phone.');
  // Edge case: user whose latest.enc.json is missing — versioned backup MUST be protected!
  await provider.putObject({
    key: 'sessions/version_only_user/primary/v000001.enc.json',
    body: Buffer.from('protected-version'),
  });

  const preview = await service.getSafeCleanupPreview({ count: 2, bytes: 4096 });
  assert.equal(preview.duplicateVersions.count, 1);
  assert.equal(preview.revokedBackups.users, 1);
  assert.equal(preview.revokedBackups.count, 2);
  assert.equal(preview.sampleDatabases.count, 2);
  assert.equal(preview.localCacheFiles.count, 2);
  assert.equal(preview.activeProtectedUsers, 1);
  assert.ok(preview.sampleDatabases.names.includes('sample_mflix'));
  assert.ok(!preview.sampleDatabases.names.includes('phantom_sessions'));

  // Non-admin must be rejected
  await assert.rejects(
    () => service.runSafeCleanup({ actorUid: 'regular_user', actorIsAdmin: false }),
    /administrator/i
  );

  const result = await service.runSafeCleanup({
    actorUid: 'admin_uid',
    actorIsAdmin: true,
    cleanLocalTemp: async () => ({ deletedFiles: 2, freedBytes: 4096 }),
  });

  assert.equal(result.deletedDuplicates, 1);
  assert.equal(result.deletedRevokedUsers, 1);
  assert.equal(result.deletedTempFiles, 2);
  assert.deepEqual(droppedDbs.sort(), ['sample_airbnb', 'sample_mflix']);
  assert.equal(fakeDbs.has('phantom_sessions'), true);
  assert.equal(docs.has('sessions/active_user/primary/latest.enc.json'), true);
  assert.equal(docs.has('sessions/active_user/primary/v000001.enc.json'), false);
  assert.equal(docs.has('sessions/version_only_user/primary/v000001.enc.json'), true);
  assert.equal(docs.has('sessions/revoked_user/primary/latest.enc.json'), false);

  // Active user can still restore seamlessly after cleanup
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'phantom-post-cleanup-'));
  try {
    const restored = await service.restoreSessionToDir({
      actorUid: 'active_user',
      targetUid: 'active_user',
      sessionId: 'primary',
      targetDir: tmpDir,
    });
    assert.equal(restored.restored, true);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('MongoSessionStorageProvider detects MongoNetworkTimeoutError and cools down after repeated timeouts', async () => {
  const { isMongoNetworkError } = await import('../../server/mongoStorageProvider.ts');
  const timeoutErr = new Error('connection 120 to 65.62.31.51:27017 timed out');
  timeoutErr.name = 'MongoNetworkTimeoutError';
  assert.equal(isMongoNetworkError(timeoutErr), true);
  assert.equal(isMongoNetworkError(new Error('permission denied')), false);

  let findCalls = 0;
  const failingAdapter: MongoSessionCollectionAdapter = {
    async replaceOne() {
      throw timeoutErr;
    },
    async findOne() {
      findCalls += 1;
      throw timeoutErr;
    },
    async findByPrefix() {
      throw timeoutErr;
    },
    async deleteOne() {
      throw timeoutErr;
    },
    async deleteByPrefix() {
      throw timeoutErr;
    },
  };

  const provider = new MongoSessionStorageProvider({
    uri: 'mongodb+srv://local-test.invalid/',
    dbName: 'phantom_test',
    collectionName: 'session_objects',
    collectionAdapter: failingAdapter,
  });

  await assert.rejects(() => provider.getObject('sessions/a/primary/latest.enc.json'), /timed out/i);
  await assert.rejects(() => provider.getObject('sessions/a/primary/latest.enc.json'), /timed out/i);
  assert.equal(findCalls, 2);

  // 3rd call must fast-fail from cooldown without hitting the adapter again
  await assert.rejects(
    () => provider.getObject('sessions/a/primary/latest.enc.json'),
    /Cooling down/i
  );
  assert.equal(findCalls, 2);
});

test('canStartFreshPairing returns STORAGE_TIMEOUT instead of SESSION_ALREADY_EXISTS and skipCloudRestore bypasses MongoDB', async () => {
  const { MultiCustomerSessionManager } = await import('../../server/sessionManager.ts');
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'phantom-mongo-timeout-pair-'));
  const uid = 'cust-timeout-1';
  let restoreCalls = 0;
  let metaCalls = 0;

  const mockBackups = {
    getProviderKind: () => 'mongodb',
    isProviderConfigured: () => true,
    acquireWorkerLease: async () => undefined,
    releaseWorkerLease: async () => undefined,
    scheduleBackup: () => undefined,
    markSessionRevoked: async () => undefined,
    clearSessionRevoked: async () => undefined,
    getSessionMetadata: async () => {
      metaCalls += 1;
      return {
        uid,
        provider: 'mongodb',
        backupVersion: 4,
        backupStatus: 'verified',
        sessionRevoked: false,
      };
    },
    listCustomerBackups: async () => {
      const err = new Error('connection 120 to 65.62.31.51:27017 timed out');
      err.name = 'MongoNetworkTimeoutError';
      throw err;
    },
    listAllSessionMetadata: async () => [],
    restoreSessionToDir: async () => {
      restoreCalls += 1;
      const err = new Error('connection 120 to 65.62.31.51:27017 timed out');
      err.name = 'MongoNetworkTimeoutError';
      throw err;
    },
    flushPendingBackups: async () => undefined,
  } as unknown as SessionBackupService;

  const manager = new MultiCustomerSessionManager({
    baseRootDir: tempRoot,
    sessionBackups: mockBackups,
  });

  try {
    const blocked = await manager.canStartFreshPairing(uid);
    assert.equal(blocked.allowed, false);
    if (!blocked.allowed) {
      assert.equal(blocked.status, 503);
      assert.equal(blocked.code, 'STORAGE_TIMEOUT');
    }

    const allowed = await manager.canStartFreshPairing(uid, {
      allowOverwriteUnreachableBackup: true,
    });
    assert.equal(allowed.allowed, true);

    const metaBefore = metaCalls;
    await manager.getOrCreateWorker(uid, { skipCloudRestore: true });
    assert.equal(metaCalls, metaBefore);
    assert.equal(restoreCalls, 0);
  } finally {
    await manager.shutdownAll();
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});

test('MongoSessionStorageProvider.checkHealth reports healthy read/write and diagnoses network timeouts', async () => {
  const { adapter } = createInMemoryMongoAdapter();
  const okProvider = new MongoSessionStorageProvider({
    uri: 'mongodb+srv://local-test.invalid/',
    dbName: 'phantom_test',
    collectionName: 'session_objects',
    collectionAdapter: adapter,
  });
  await okProvider.putObject({ key: 'sessions/u1/primary/latest.enc.json', body: Buffer.from('abc') });
  const healthy = await okProvider.checkHealth();
  assert.equal(healthy.ok, true);
  assert.equal(healthy.canRead, true);
  assert.equal(healthy.canWrite, true);
  assert.equal(healthy.sessionDocsCount, 1);

  const timeoutErr = new Error('connection 120 to 65.62.31.51:27017 timed out');
  timeoutErr.name = 'MongoNetworkTimeoutError';
  const badProvider = new MongoSessionStorageProvider({
    uri: 'mongodb+srv://local-test.invalid/',
    dbName: 'phantom_test',
    collectionName: 'session_objects',
    collectionAdapter: {
      replaceOne: async () => {
        throw timeoutErr;
      },
      findOne: async () => {
        throw timeoutErr;
      },
      findByPrefix: async () => {
        throw timeoutErr;
      },
      deleteOne: async () => {
        throw timeoutErr;
      },
      deleteByPrefix: async () => {
        throw timeoutErr;
      },
    },
  });
  const failed = await badProvider.checkHealth();
  assert.equal(failed.ok, false);
  assert.equal(failed.canRead, false);
  assert.equal(failed.canWrite, false);
  assert.match(failed.diagnosis, /0\.0\.0\.0\/0/);
});
