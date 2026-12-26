import assert from 'node:assert/strict';
import http from 'node:http';
import { test } from 'node:test';
import { createAffiliateApp } from '../src/app.ts';
import type { AppConfig } from '../src/config.ts';
import {
  NonceReplayCache,
  signOutboundRequest,
  signReferralToken,
  verifyHmacSignature,
  verifyReferralToken,
} from '../src/crypto.ts';
import { ensureCollectionsAndIndexes, seedAffiliateDefaults } from '../src/db/bootstrap.ts';
import { COLLECTIONS } from '../src/db/schema.ts';
import type { AffiliateAdminDoc, VerifiedAuthUser } from '../src/types.ts';
import { createInMemoryMongoContext } from './helpers/inMemoryMongo.ts';

const TEST_CONFIG: AppConfig = {
  nodeEnv: 'test',
  isProduction: false,
  port: 0,
  mongoUri: 'mongodb://test',
  mongoDbName: 'phantom_affiliate_test',
  firebaseProjectId: 'phantom-test-project',
  phantomBaseUrl: 'https://phantom.example.com',
  allowedOrigins: ['https://phantom.example.com'],
  affiliateInternalSecret: 'a'.repeat(64),
  phantomInternalSecret: 'b'.repeat(64),
  referralTokenSecret: 'c'.repeat(64),
  hashSalt: 'd'.repeat(64),
  superAdminEmail: 'solvatechofficial@gmail.com',
  reconcileIntervalMs: 600_000,
  reconcileEnabled: false,
};

async function withServer(
  usersByToken: Record<string, VerifiedAuthUser>,
  fn: (baseUrl: string, mongo: ReturnType<typeof createInMemoryMongoContext>) => Promise<void>
) {
  const mongo = createInMemoryMongoContext();
  await ensureCollectionsAndIndexes(mongo.db);
  await seedAffiliateDefaults(mongo.db, TEST_CONFIG.superAdminEmail);

  const app = createAffiliateApp({
    config: TEST_CONFIG,
    mongo,
    tokenVerifier: async (token) => {
      const user = usersByToken[token];
      if (!user) throw new Error('invalid token');
      return user;
    },
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  try {
    await fn(`http://127.0.0.1:${port}`, mongo);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await mongo.close();
  }
}

test('HMAC signature rejects tampering, clock skew, and nonce replay', () => {
  const cache = new NonceReplayCache();
  const rawBody = JSON.stringify({ hello: 'world' });
  const nowMs = Date.now();
  const headers = signOutboundRequest({
    secret: TEST_CONFIG.affiliateInternalSecret,
    method: 'POST',
    path: '/internal/events/purchase',
    rawBody,
    nowMs,
  });

  // Valid first call
  assert.equal(
    verifyHmacSignature({
      secret: TEST_CONFIG.affiliateInternalSecret,
      method: 'POST',
      path: '/internal/events/purchase',
      timestamp: headers['X-Phantom-Timestamp'],
      nonce: headers['X-Phantom-Nonce'],
      signature: headers['X-Phantom-Signature'],
      rawBody,
      nonceCache: cache,
      nowMs,
    }).valid,
    true
  );

  // Replay rejected
  assert.equal(
    verifyHmacSignature({
      secret: TEST_CONFIG.affiliateInternalSecret,
      method: 'POST',
      path: '/internal/events/purchase',
      timestamp: headers['X-Phantom-Timestamp'],
      nonce: headers['X-Phantom-Nonce'],
      signature: headers['X-Phantom-Signature'],
      rawBody,
      nonceCache: cache,
      nowMs,
    }).valid,
    false
  );

  // Tampered body rejected
  const headers2 = signOutboundRequest({
    secret: TEST_CONFIG.affiliateInternalSecret,
    method: 'POST',
    path: '/internal/events/purchase',
    rawBody,
    nowMs,
  });
  assert.equal(
    verifyHmacSignature({
      secret: TEST_CONFIG.affiliateInternalSecret,
      method: 'POST',
      path: '/internal/events/purchase',
      timestamp: headers2['X-Phantom-Timestamp'],
      nonce: headers2['X-Phantom-Nonce'],
      signature: headers2['X-Phantom-Signature'],
      rawBody: JSON.stringify({ hello: 'tampered' }),
      nonceCache: cache,
      nowMs,
    }).valid,
    false
  );

  // Clock skew rejected
  assert.equal(
    verifyHmacSignature({
      secret: TEST_CONFIG.affiliateInternalSecret,
      method: 'POST',
      path: '/internal/events/purchase',
      timestamp: String(nowMs - 10 * 60_000),
      nonce: headers2['X-Phantom-Nonce'],
      signature: headers2['X-Phantom-Signature'],
      rawBody,
      nonceCache: cache,
      nowMs,
    }).valid,
    false
  );
});

test('Referral confirmation token enforces signature and expiry', () => {
  const nowMs = Date.now();
  const signed = signReferralToken({
    secret: TEST_CONFIG.referralTokenSecret,
    referralCode: 'PHABCD2345',
    affiliateUid: 'aff_1',
    displayName: 'Alpha Partner',
    nowMs,
    ttlMs: 1000,
  });

  const ok = verifyReferralToken({
    secret: TEST_CONFIG.referralTokenSecret,
    token: signed.token,
    nowMs: nowMs + 500,
  });
  assert.equal(ok.valid, true);

  const expired = verifyReferralToken({
    secret: TEST_CONFIG.referralTokenSecret,
    token: signed.token,
    nowMs: nowMs + 1500,
  });
  assert.equal(expired.valid, false);

  const wrongSecret = verifyReferralToken({
    secret: 'x'.repeat(64),
    token: signed.token,
    nowMs,
  });
  assert.equal(wrongSecret.valid, false);
});

test('HTTP auth, emailVerified gate, CORS allowlist, bootstrap super_admin promotion, and RBAC', async () => {
  const users: Record<string, VerifiedAuthUser> = {
    tok_unverified: {
      uid: 'u_unv',
      email: 'unv@example.com',
      emailVerified: false,
      name: 'Unverified',
    },
    tok_user: {
      uid: 'u_norm',
      email: 'user@example.com',
      emailVerified: true,
      name: 'Normal User',
    },
    tok_super: {
      uid: 'uid_super_real',
      email: 'solvatechofficial@gmail.com',
      emailVerified: true,
      name: 'Super Admin',
    },
    tok_auditor: {
      uid: 'uid_auditor',
      email: 'auditor@example.com',
      emailVerified: true,
      name: 'Auditor',
    },
  };

  await withServer(users, async (baseUrl, mongo) => {
    // Health endpoint + security headers
    const health = await fetch(`${baseUrl}/health`, {
      headers: { Origin: 'https://phantom.example.com' },
    });
    assert.equal(health.status, 200);
    assert.equal(health.headers.get('access-control-allow-origin'), 'https://phantom.example.com');
    assert.equal(health.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(health.headers.get('x-frame-options'), 'DENY');

    // Disallowed origin gets no CORS header and OPTIONS returns 403
    const evilPreflight = await fetch(`${baseUrl}/api/affiliate/me`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://evil.example.org' },
    });
    assert.equal(evilPreflight.status, 403);
    assert.equal(evilPreflight.headers.get('access-control-allow-origin'), null);

    // Unverified email blocked on /api/affiliate/me
    const unv = await fetch(`${baseUrl}/api/affiliate/me`, {
      headers: { Authorization: 'Bearer tok_unverified' },
    });
    assert.equal(unv.status, 403);

    // Program defaults to closed (programOpen=false)
    const closedApply = await fetch(`${baseUrl}/api/affiliate/apply`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer tok_user',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ displayName: 'New Partner' }),
    });
    assert.equal(closedApply.status, 403);

    // Normal user denied admin overview
    const userAdm = await fetch(`${baseUrl}/api/admin/affiliates/overview`, {
      headers: { Authorization: 'Bearer tok_user' },
    });
    assert.equal(userAdm.status, 403);

    // Super admin logs in first time -> promotes bootstrap record to real Firebase UID
    const superOv = await fetch(`${baseUrl}/api/admin/affiliates/overview`, {
      headers: { Authorization: 'Bearer tok_super' },
    });
    assert.equal(superOv.status, 200);
    const promoted = await mongo.db
      .collection<AffiliateAdminDoc>(COLLECTIONS.affiliateAdmins)
      .findOne({ _id: 'uid_super_real' });
    assert.equal(promoted?.role, 'super_admin');

    // Super admin adds auditor role
    const addAud = await fetch(`${baseUrl}/api/admin/affiliates/admins`, {
      method: 'PUT',
      headers: {
        Authorization: 'Bearer tok_super',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        email: 'auditor@example.com',
        uid: 'uid_auditor',
        role: 'affiliate_auditor',
      }),
    });
    assert.equal(addAud.status, 200);

    // Auditor can read ledger audit, CANNOT mutate settings or suspend
    const audRead = await fetch(`${baseUrl}/api/admin/affiliates/ledger-audit`, {
      headers: { Authorization: 'Bearer tok_auditor' },
    });
    assert.equal(audRead.status, 200);

    const audSettings = await fetch(`${baseUrl}/api/admin/affiliates/settings`, {
      method: 'PATCH',
      headers: {
        Authorization: 'Bearer tok_auditor',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ programOpen: true }),
    });
    assert.equal(audSettings.status, 403);

    // Internal endpoint rejects unsigned call
    const unsignedInternal = await fetch(`${baseUrl}/internal/events/purchase`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(unsignedInternal.status, 401);
  });
});

test('Phase D: affiliate_manager RBAC limits, super_admin demotion block, bootstrap failure recovery, and IP spoofing defense', async () => {
  const { hasFirebaseAdminRevocationCredentials, resolveAffiliateAdmin } = await import(
    '../src/middleware/auth.ts'
  );
  const { getClientIp } = await import('../src/middleware/rateLimit.ts');

  // 1. projectId-only credential detection (no env vars set -> false)
  const prevCreds = process.env.GOOGLE_APPLICATION_CREDENTIALS;
  const prevSaJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  const prevSa = process.env.FIREBASE_SERVICE_ACCOUNT;
  delete process.env.GOOGLE_APPLICATION_CREDENTIALS;
  delete process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  delete process.env.FIREBASE_SERVICE_ACCOUNT;
  try {
    assert.equal(hasFirebaseAdminRevocationCredentials(), false);
    process.env.FIREBASE_SERVICE_ACCOUNT_JSON = JSON.stringify({
      project_id: 'phantom-test',
      client_email: 'sa@phantom-test.iam.gserviceaccount.com',
      private_key: '-----BEGIN PRIVATE KEY-----\nTEST\n-----END PRIVATE KEY-----\n',
    });
    assert.equal(hasFirebaseAdminRevocationCredentials(), true);
  } finally {
    if (prevCreds !== undefined) process.env.GOOGLE_APPLICATION_CREDENTIALS = prevCreds;
    else delete process.env.GOOGLE_APPLICATION_CREDENTIALS;
    if (prevSaJson !== undefined) process.env.FIREBASE_SERVICE_ACCOUNT_JSON = prevSaJson;
    else delete process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
    if (prevSa !== undefined) process.env.FIREBASE_SERVICE_ACCOUNT = prevSa;
    else delete process.env.FIREBASE_SERVICE_ACCOUNT;
  }

  // 2. Spoofed X-Forwarded-For header must be ignored in favor of Express req.ip
  const spoofedReq = {
    headers: { 'x-forwarded-for': '203.0.113.9, 10.0.0.1' },
    ip: '198.51.100.42',
    socket: { remoteAddress: '127.0.0.1' },
  } as unknown as Parameters<typeof getClientIp>[0];
  assert.equal(getClientIp(spoofedReq), '198.51.100.42');

  // 3. affiliate_manager cannot mutate global settings, view/edit admins, or demote super_admin
  const users: Record<string, VerifiedAuthUser> = {
    tok_super: {
      uid: 'uid_super_real',
      email: 'solvatechofficial@gmail.com',
      emailVerified: true,
      name: 'Super Admin',
    },
    tok_mgr: {
      uid: 'uid_mgr',
      email: 'manager@example.com',
      emailVerified: true,
      name: 'Manager',
    },
  };

  await withServer(users, async (baseUrl, mongo) => {
    const addMgr = await fetch(`${baseUrl}/api/admin/affiliates/admins`, {
      method: 'PUT',
      headers: {
        Authorization: 'Bearer tok_super',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        email: 'manager@example.com',
        uid: 'uid_mgr',
        role: 'affiliate_manager',
      }),
    });
    assert.equal(addMgr.status, 200);

    // Super admin cannot be demoted or deactivated
    const demoteSuper = await fetch(`${baseUrl}/api/admin/affiliates/admins`, {
      method: 'PUT',
      headers: {
        Authorization: 'Bearer tok_super',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        email: 'solvatechofficial@gmail.com',
        role: 'affiliate_auditor',
        active: false,
      }),
    });
    assert.equal(demoteSuper.status, 403);

    // Manager can read overview
    const mgrOv = await fetch(`${baseUrl}/api/admin/affiliates/overview`, {
      headers: { Authorization: 'Bearer tok_mgr' },
    });
    assert.equal(mgrOv.status, 200);

    // Manager CANNOT change global settings or list/modify affiliate admins
    const mgrSettings = await fetch(`${baseUrl}/api/admin/affiliates/settings`, {
      method: 'PATCH',
      headers: {
        Authorization: 'Bearer tok_mgr',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ programOpen: true }),
    });
    assert.equal(mgrSettings.status, 403);

    const mgrAdminsList = await fetch(`${baseUrl}/api/admin/affiliates/admins`, {
      headers: { Authorization: 'Bearer tok_mgr' },
    });
    assert.equal(mgrAdminsList.status, 403);

    const mgrAdminsPut = await fetch(`${baseUrl}/api/admin/affiliates/admins`, {
      method: 'PUT',
      headers: {
        Authorization: 'Bearer tok_mgr',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        email: 'hacker@example.com',
        role: 'super_admin',
      }),
    });
    assert.equal(mgrAdminsPut.status, 403);

    // 4. Bootstrap promotion restores bootstrap:<hash> record on non-duplicate insert error
    const col = mongo.db.collection<AffiliateAdminDoc>(COLLECTIONS.affiliateAdmins);
    const bootstrapDoc: AffiliateAdminDoc = {
      _id: 'bootstrap:recover_test_1',
      email: 'recover-super@example.com',
      role: 'super_admin',
      active: true,
      createdBy: 'system:bootstrap',
      createdAt: new Date(),
    };
    await col.insertOne(bootstrapDoc);

    const origInsertOne = col.insertOne.bind(col);
    let failFirst = true;
    const wrappedDb = {
      collection: () => ({
        findOne: col.findOne.bind(col),
        deleteOne: col.deleteOne.bind(col),
        insertOne: async (doc: AffiliateAdminDoc) => {
          if (failFirst) {
            failFirst = false;
            throw new Error('transient network failure');
          }
          return origInsertOne(doc);
        },
      }),
    } as unknown as Parameters<typeof resolveAffiliateAdmin>[0];

    await assert.rejects(() =>
      resolveAffiliateAdmin(
        wrappedDb,
        {
          uid: 'uid_recover_real',
          email: 'recover-super@example.com',
          emailVerified: true,
          name: 'Recover',
        },
        'recover-super@example.com'
      )
    );

    const restored = await col.findOne({ _id: 'bootstrap:recover_test_1' });
    assert.equal(restored?.email, 'recover-super@example.com');
    assert.equal(restored?.role, 'super_admin');
  });
});
