import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  assertKeyOwnedByUid,
  buildB2Endpoint,
  buildLatestObjectKey,
  buildR2Endpoint,
  buildVersionedObjectKey,
  estimateR2MonthlyCost,
  extractB2Region,
  isBaileysAuthFilename,
  validateSessionBundlePayload,
  type SessionBundlePayload,
} from './sessionStorage.ts';
import {
  decryptSessionEnvelope,
  encryptSessionPlaintext,
  loadEncryptionKeyRing,
} from '../../server/sessionEncryption.ts';
import {
  MockR2StorageProvider,
  UnconfiguredProductionStorageProvider,
  createConfiguredStorageProvider,
  getR2ConfigStatus,
  getStorageConfigStatus,
} from '../../server/r2StorageProvider.ts';
import {
  MemorySessionMetadataStore,
  SessionBackupService,
} from '../../server/sessionBackupService.ts';

function generateTestKeyHex(): string {
  return crypto.randomBytes(32).toString('hex');
}

function makeTestBundle(uid: string, sessionId: string, marker = 'v1'): SessionBundlePayload {
  const credsObj = {
    registered: true,
    me: { id: '2348000000000:1@s.whatsapp.net', name: `Test-${marker}` },
    noiseKey: { private: `fake-priv-${marker}`, public: `fake-pub-${marker}` },
    signedIdentityKey: { private: `fake-id-priv-${marker}`, public: `fake-id-pub-${marker}` },
    registrationId: 12345,
  };
  const credsBuf = Buffer.from(JSON.stringify(credsObj), 'utf8');
  const appStateBuf = Buffer.from(JSON.stringify({ keyData: `fake-sync-${marker}` }), 'utf8');
  const preKeyBuf = Buffer.from(JSON.stringify({ private: `pk-${marker}`, public: `pub-${marker}` }), 'utf8');
  return {
    schemaVersion: 1,
    uid,
    sessionId,
    capturedAt: new Date().toISOString(),
    files: [
      { relativePath: 'creds.json', contentBase64: credsBuf.toString('base64'), bytes: credsBuf.length },
      { relativePath: 'app-state-sync-key-1.json', contentBase64: appStateBuf.toString('base64'), bytes: appStateBuf.length },
      { relativePath: 'pre-key-1.json', contentBase64: preKeyBuf.toString('base64'), bytes: preKeyBuf.length },
    ],
  };
}

test('sessionStorage filters Baileys auth files strictly and enforces namespace isolation', () => {
  assert.equal(isBaileysAuthFilename('creds.json'), true);
  assert.equal(isBaileysAuthFilename('pre-key-42.json'), true);
  assert.equal(isBaileysAuthFilename('app-state-sync-version-critical_block.json'), true);
  assert.equal(isBaileysAuthFilename('../creds.json'), false);
  assert.equal(isBaileysAuthFilename('msg-store.json'), false);
  assert.equal(isBaileysAuthFilename('decrypted_media/file.jpg'), false);

  const key = buildVersionedObjectKey('cust_A', 'primary', 3);
  assert.equal(key, 'sessions/cust_A/primary/v000003.enc.json');
  assert.equal(assertKeyOwnedByUid(key, 'cust_A'), key);
  assert.throws(() => assertKeyOwnedByUid(key, 'cust_B'));
  assert.throws(() => assertKeyOwnedByUid('sessions/cust_A/../cust_B/latest.enc.json', 'cust_A'));
  assert.equal(
    buildR2Endpoint('acc123'),
    'https://acc123.r2.cloudflarestorage.com'
  );
  assert.equal(getR2ConfigStatus({}).provider, 'mock');
  assert.equal(getR2ConfigStatus({}).r2Configured, false);
});

test('AES-256-GCM encryption uses unique nonces, binds AAD, detects tampering, and supports key rotation', () => {
  const keyV0 = generateTestKeyHex();
  const keyV1 = generateTestKeyHex();

  const ringV0 = loadEncryptionKeyRing({
    SESSION_ENCRYPTION_KEY: keyV0,
    SESSION_ENCRYPTION_KEY_ID: 'v0',
  });
  const ringV1WithRotation = loadEncryptionKeyRing({
    SESSION_ENCRYPTION_KEY: keyV1,
    SESSION_ENCRYPTION_KEY_ID: 'v1',
    SESSION_ENCRYPTION_PREVIOUS_KEYS: JSON.stringify({ v0: keyV0 }),
  });

  const plaintext = Buffer.from(JSON.stringify({ creds: 'test-only' }), 'utf8');
  const envA = encryptSessionPlaintext({ plaintext, uid: 'uidA', sessionId: 'primary', keyRing: ringV0 });
  const envB = encryptSessionPlaintext({ plaintext, uid: 'uidA', sessionId: 'primary', keyRing: ringV0 });

  assert.notEqual(envA.iv, envB.iv, 'Each encryption must generate a fresh nonce');
  assert.equal(envA.algorithm, 'AES-256-GCM');
  assert.equal(envA.keyId, 'v0');

  // Decrypt old v0 backup using v1 active keyring with v0 in previousKeys
  const decrypted = decryptSessionEnvelope({
    envelope: envA,
    uid: 'uidA',
    sessionId: 'primary',
    keyRing: ringV1WithRotation,
  });
  assert.deepEqual(decrypted, plaintext);

  // Cross-customer AAD mismatch must fail decryption
  assert.throws(() =>
    decryptSessionEnvelope({
      envelope: envA,
      uid: 'uidB',
      sessionId: 'primary',
      keyRing: ringV1WithRotation,
    })
  );

  // Tampered ciphertext must fail authentication check
  const tampered = {
    ...envA,
    ciphertext: Buffer.from('tampered-bytes').toString('base64'),
  };
  assert.throws(() =>
    decryptSessionEnvelope({
      envelope: tampered,
      uid: 'uidA',
      sessionId: 'primary',
      keyRing: ringV1WithRotation,
    })
  );
});

test('missing encryption key fails closed with MISSING_ENCRYPTION_KEY', () => {
  assert.throws(
    () => loadEncryptionKeyRing({}),
    (err: unknown) => err instanceof Error && err.message.includes('SESSION_ENCRYPTION_KEY')
  );
});

test('backup upload, verification, duplicate skip, restoration, and hosting restart recovery work on mock R2', async () => {
  const provider = new MockR2StorageProvider();
  const metadataStore = new MemorySessionMetadataStore();
  const keyRing = loadEncryptionKeyRing({
    SESSION_ENCRYPTION_KEY: generateTestKeyHex(),
    SESSION_ENCRYPTION_KEY_ID: 'v1',
  });
  const service = new SessionBackupService({
    provider,
    metadataStore,
    keyRingLoader: () => keyRing,
    workerId: 'worker-1',
    debounceMs: 50,
    maxRetainedVersions: 2,
  });

  const bundle1 = makeTestBundle('cust_1', 'primary', 'm1');
  const first = await service.backupSessionBundle({
    uid: 'cust_1',
    sessionId: 'primary',
    bundle: bundle1,
  });
  assert.equal(first.uploaded, true);
  assert.equal(first.verified, true);
  assert.equal(first.version, 1);
  assert.ok(first.encryptedBytes > first.plaintextBytes);

  // Confirm stored R2 payload is encrypted (plaintext marker does NOT appear)
  const storedRaw = await provider.getObject(buildLatestObjectKey('cust_1', 'primary'));
  assert.ok(storedRaw);
  assert.equal(storedRaw.body.toString('utf8').includes('fake-priv-m1'), false);

  // Unchanged session skips duplicate upload
  const duplicate = await service.backupSessionBundle({
    uid: 'cust_1',
    sessionId: 'primary',
    bundle: bundle1,
  });
  assert.equal(duplicate.uploaded, false);
  assert.equal(duplicate.skippedDuplicate, true);
  assert.equal(service.getMetrics().skippedDuplicateCount, 1);

  // Simulate hosting restart by restoring into a fresh empty temp dir
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'phantom-r2-restore-'));
  try {
    const restoreRes = await service.restoreSessionToDir({
      actorUid: 'cust_1',
      targetUid: 'cust_1',
      sessionId: 'primary',
      targetDir: tmpDir,
    });
    assert.equal(restoreRes.restored, true);
    assert.equal(restoreRes.fileCount, 3);
    const restoredCreds = JSON.parse(await fs.readFile(path.join(tmpDir, 'creds.json'), 'utf8'));
    assert.equal(restoredCreds.noiseKey.private, 'fake-priv-m1');
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('customer isolation, concurrent write serialization, worker lease lock, outage recovery, and empty guard', async () => {
  const provider = new MockR2StorageProvider();
  const metadataStore = new MemorySessionMetadataStore();
  const keyRing = loadEncryptionKeyRing({
    SESSION_ENCRYPTION_KEY: generateTestKeyHex(),
    SESSION_ENCRYPTION_KEY_ID: 'v1',
  });

  const workerA = new SessionBackupService({
    provider,
    metadataStore,
    keyRingLoader: () => keyRing,
    workerId: 'worker-A',
    leaseTtlMs: 60_000,
  });
  const workerB = new SessionBackupService({
    provider,
    metadataStore,
    keyRingLoader: () => keyRing,
    workerId: 'worker-B',
    leaseTtlMs: 60_000,
  });

  // Upload two sequential/concurrent updates for cust_iso
  const [r1, r2, r3] = await Promise.all([
    workerA.backupSessionBundle({
      uid: 'cust_iso',
      sessionId: 'primary',
      bundle: makeTestBundle('cust_iso', 'primary', 'c1'),
    }),
    workerA.backupSessionBundle({
      uid: 'cust_iso',
      sessionId: 'primary',
      bundle: makeTestBundle('cust_iso', 'primary', 'c2'),
    }),
    workerA.backupSessionBundle({
      uid: 'cust_iso',
      sessionId: 'primary',
      bundle: makeTestBundle('cust_iso', 'primary', 'c3'),
    }),
  ]);
  assert.deepEqual([r1.version, r2.version, r3.version], [1, 2, 3]);

  // Customer isolation: another customer cannot list, restore, or delete cust_iso backups
  await assert.rejects(() =>
    workerA.listCustomerBackups({ actorUid: 'cust_other', targetUid: 'cust_iso' })
  );
  await assert.rejects(() =>
    workerA.retrieveAndDecryptBackup({ actorUid: 'cust_other', targetUid: 'cust_iso' })
  );
  await assert.rejects(() =>
    workerA.deleteCustomerSessionBackups({ actorUid: 'cust_other', targetUid: 'cust_iso' })
  );

  // Worker lease lock prevents worker-B from taking over active session when distributed leases are enabled
  const prevDistributedLeases = process.env.ENABLE_DISTRIBUTED_LEASES;
  process.env.ENABLE_DISTRIBUTED_LEASES = 'true';
  try {
    await workerA.acquireWorkerLease('cust_iso', 'primary');
    await assert.rejects(
      () => workerB.acquireWorkerLease('cust_iso', 'primary'),
      /session is syncing/i
    );

    // Releasing lease lets worker-B acquire cleanly
    await workerA.releaseWorkerLease('cust_iso');
    const acquiredB = await workerB.acquireWorkerLease('cust_iso', 'primary');
    assert.equal(acquiredB.leaseWorkerId, 'worker-B');
  } finally {
    if (prevDistributedLeases === undefined) {
      delete process.env.ENABLE_DISTRIBUTED_LEASES;
    } else {
      process.env.ENABLE_DISTRIBUTED_LEASES = prevDistributedLeases;
    }
  }

  // Empty/invalid session must never overwrite a valid backup
  const badCheck = validateSessionBundlePayload({
    schemaVersion: 1,
    uid: 'cust_iso',
    sessionId: 'primary',
    capturedAt: new Date().toISOString(),
    files: [{ relativePath: 'creds.json', contentBase64: '', bytes: 0 }],
  });
  assert.equal(badCheck.valid, false);
  await assert.rejects(() =>
    workerB.backupSessionBundle({
      uid: 'cust_iso',
      sessionId: 'primary',
      bundle: {
        schemaVersion: 1,
        uid: 'cust_iso',
        sessionId: 'primary',
        capturedAt: new Date().toISOString(),
        files: [],
      },
    })
  );

  // Simulated R2 outage fails cleanly without corrupting previous verified v3 backup
  provider.injectFailure('put', 1);
  await assert.rejects(() =>
    workerB.backupSessionBundle({
      uid: 'cust_iso',
      sessionId: 'primary',
      bundle: makeTestBundle('cust_iso', 'primary', 'c4'),
    })
  );
  const afterFailure = await workerB.retrieveAndDecryptBackup({
    actorUid: 'cust_iso',
    targetUid: 'cust_iso',
  });
  assert.ok(afterFailure);
  assert.equal(afterFailure.version, 3);
  const credsAfterFailure = JSON.parse(
    Buffer.from(afterFailure.bundle.files.find((f) => f.relativePath === 'creds.json')!.contentBase64, 'base64').toString('utf8')
  );
  assert.equal(credsAfterFailure.noiseKey.private, 'fake-priv-c3');

  // Cost estimator returns transparent assumptions
  const est = estimateR2MonthlyCost({
    customerCount: 100,
    avgEncryptedBytes: r3.encryptedBytes,
    backupsPerCustomerPerDay: 4,
    retainedVersionsPerCustomer: 3,
  });
  assert.ok(est.estimatedTotalUsdPerMonth >= 0);
  assert.ok(est.pricingAssumptions.note.includes('Cloudflare R2'));
});

test('subscription expiry preserves encrypted backup & metadata; renewal restores seamlessly', async () => {
  const provider = new MockR2StorageProvider();
  const metadataStore = new MemorySessionMetadataStore();
  const keyRing = loadEncryptionKeyRing({
    SESSION_ENCRYPTION_KEY: generateTestKeyHex(),
    SESSION_ENCRYPTION_KEY_ID: 'v1',
  });
  const service = new SessionBackupService({
    provider,
    metadataStore,
    keyRingLoader: () => keyRing,
    workerId: 'worker-sub',
  });

  await service.backupSessionBundle({
    uid: 'cust_sub',
    sessionId: 'primary',
    bundle: makeTestBundle('cust_sub', 'primary', 'renew-test'),
  });

  // Expiry releases lease but keeps encrypted backup & Firestore metadata intact
  await service.releaseWorkerLease('cust_sub');
  const metaDuringExpiry = await metadataStore.get('cust_sub');
  assert.ok(metaDuringExpiry);
  assert.equal(metaDuringExpiry.backupStatus, 'verified');
  assert.equal(metaDuringExpiry.leaseWorkerId, null);

  // Renewal restores session into a clean directory without needing a new QR code
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'phantom-r2-renewal-'));
  try {
    const restored = await service.restoreSessionToDir({
      actorUid: 'cust_sub',
      targetUid: 'cust_sub',
      sessionId: 'primary',
      targetDir: tmpDir,
    });
    assert.equal(restored.restored, true);
    const creds = JSON.parse(await fs.readFile(path.join(tmpDir, 'creds.json'), 'utf8'));
    assert.equal(creds.registered, true);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('firestore.rules locks whatsappSessions metadata to owner/admin reads and backend-only writes', async () => {
  const rules = await fs.readFile(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
  assert.match(rules, /match \/whatsappSessions\/\{uid\}/);
  assert.match(rules, /allow get: if isValidId\(uid\) && isEmailVerified\(\) && \(isOwner\(uid\) \|\| isAdmin\(\)\);/);
  assert.match(rules, /allow list, write: if false;/);
});

test('Backblaze B2 config resolution, R2 backward compatibility, and fail-closed production guards', async () => {
  assert.equal(buildB2Endpoint('us-west-004'), 'https://s3.us-west-004.backblazeb2.com');
  assert.equal(
    buildB2Endpoint('', 's3.eu-central-003.backblazeb2.com/'),
    'https://s3.eu-central-003.backblazeb2.com'
  );
  assert.equal(extractB2Region('https://s3.us-east-005.backblazeb2.com'), 'us-east-005');

  // Auto-selects Backblaze B2 when B2_* vars are present
  const b2Env = {
    NODE_ENV: 'production',
    B2_ENDPOINT: 'https://s3.us-west-004.backblazeb2.com',
    B2_BUCKET_NAME: 'phantom-sessions-prod',
    B2_KEY_ID: '004testkeyid',
    B2_APPLICATION_KEY: 'test-app-key-secret',
  };
  const b2Status = getStorageConfigStatus(b2Env);
  assert.equal(b2Status.provider, 'b2');
  assert.equal(b2Status.configured, true);
  assert.equal(b2Status.b2Configured, true);
  assert.equal(b2Status.region, 'us-west-004');
  assert.equal(b2Status.productionError, null);
  const b2Provider = createConfiguredStorageProvider(b2Env);
  assert.equal(b2Provider.kind, 'b2');
  assert.equal(b2Provider.configured, true);

  // Preserves backward compatibility with R2_* when B2_* is absent
  const r2Env = {
    NODE_ENV: 'production',
    R2_ACCOUNT_ID: 'acc-123',
    R2_BUCKET_NAME: 'phantom-r2-legacy',
    R2_ACCESS_KEY_ID: 'r2-key',
    R2_SECRET_ACCESS_KEY: 'r2-secret',
  };
  const r2Status = getStorageConfigStatus(r2Env);
  assert.equal(r2Status.provider, 'r2');
  assert.equal(r2Status.configured, true);
  assert.equal(r2Status.r2Configured, true);
  const r2Provider = createConfiguredStorageProvider(r2Env);
  assert.equal(r2Provider.kind, 'r2');

  // Production with missing credentials fails closed (never falls back to mock)
  const prodMissing = getStorageConfigStatus({ NODE_ENV: 'production' });
  assert.equal(prodMissing.configured, false);
  assert.ok(prodMissing.productionError);
  const missingProvider = createConfiguredStorageProvider({ NODE_ENV: 'production' });
  assert.ok(missingProvider instanceof UnconfiguredProductionStorageProvider);
  assert.equal(missingProvider.configured, false);
  await assert.rejects(() =>
    missingProvider.putObject({ key: 'sessions/a/primary/latest.enc.json', body: Buffer.from('x') })
  );

  // Production with STORAGE_PROVIDER=mock is explicitly rejected
  const prodMock = getStorageConfigStatus({
    NODE_ENV: 'production',
    STORAGE_PROVIDER: 'mock',
  });
  assert.equal(prodMock.configured, false);
  assert.match(prodMock.productionError || '', /mock/i);

  // SessionBackupService refuses to write or restore when provider is unconfigured in production
  const metadataStore = new MemorySessionMetadataStore();
  const keyRing = loadEncryptionKeyRing({
    SESSION_ENCRYPTION_KEY: generateTestKeyHex(),
    SESSION_ENCRYPTION_KEY_ID: 'v1',
  });
  const unconfiguredService = new SessionBackupService({
    provider: missingProvider,
    metadataStore,
    keyRingLoader: () => keyRing,
  });
  await assert.rejects(
    () =>
      unconfiguredService.backupSessionBundle({
        uid: 'cust_prod',
        sessionId: 'primary',
        bundle: makeTestBundle('cust_prod', 'primary', 'prod-fail-safe'),
      }),
    /not configured/i
  );
  await assert.rejects(
    () =>
      unconfiguredService.restoreSessionToDir({
        actorUid: 'cust_prod',
        targetUid: 'cust_prod',
        sessionId: 'primary',
        targetDir: os.tmpdir(),
      }),
    /not configured/i
  );
});
