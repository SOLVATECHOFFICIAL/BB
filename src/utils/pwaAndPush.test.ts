import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  DEFAULT_PUBLIC_SITE_URL,
  PHANTOM_BRAND,
  isHiddenRailwayOrigin,
  replaceHiddenRailwayUrlsInText,
  sanitizePublicSiteUrl,
} from './branding.ts';
import {
  getAuthHealth,
  parseServiceAccountEnv,
} from '../../server/firebaseAdmin.ts';
import {
  buildPushClickUrl,
  dispatchPushMulticast,
  getPushPublicConfig,
  hashPushSubscriptionId,
  isInvalidFcmErrorCode,
  sanitizePushToken,
  shouldIncludeGlobalBroadcastForUser,
} from '../../server/notificationService.ts';
import {
  detectDeviceEnvironment,
  detectPushSupport,
  getInstallStoreSnapshot,
  initPWAInstallListener,
  resetInstallStoreForTest,
  triggerDeferredInstall,
} from './pwa.ts';
import {
  FirestoreSessionMetadataStore,
  MemorySessionMetadataStore,
  SessionBackupService,
  SessionStorageHttpError,
} from '../../server/sessionBackupService.ts';
import { MockR2StorageProvider } from '../../server/r2StorageProvider.ts';
import { loadEncryptionKeyRing } from '../../server/sessionEncryption.ts';
import { MultiCustomerSessionManager } from '../../server/sessionManager.ts';

const ROOT = process.cwd();
const EXPECTED_URL = 'https://phantom-bot.solvatechofficial.workers.dev';

const SAMPLE_SA = {
  type: 'service_account',
  project_id: 'phantom-platform-2026',
  private_key: '-----BEGIN PRIVATE KEY-----\nTEST_LINE_1\nTEST_LINE_2\n-----END PRIVATE KEY-----\n',
  client_email: 'firebase-adminsdk@phantom-platform-2026.iam.gserviceaccount.com',
};

describe('PHANTOM permanent production URL & SEO metadata', () => {
  it('uses https://phantom-bot.solvatechofficial.workers.dev as the central production URL', () => {
    assert.equal(DEFAULT_PUBLIC_SITE_URL, EXPECTED_URL);
    assert.equal(PHANTOM_BRAND.productionUrl, EXPECTED_URL);
  });

  it('builds absolute click URLs for FCM notifications and respects APP_URL override', () => {
    const prevApp = process.env.APP_URL;
    const prevPublic = process.env.PUBLIC_SITE_URL;
    try {
      delete process.env.APP_URL;
      delete process.env.PUBLIC_SITE_URL;
      assert.equal(buildPushClickUrl(null), `${EXPECTED_URL}/`);
      assert.equal(buildPushClickUrl('notifications'), `${EXPECTED_URL}/n`);
      assert.equal(buildPushClickUrl('pair'), `${EXPECTED_URL}/p`);
      assert.equal(buildPushClickUrl('subscription'), `${EXPECTED_URL}/s`);

      process.env.PUBLIC_SITE_URL = 'https://custom-host.example.com/';
      assert.equal(buildPushClickUrl('admin'), 'https://custom-host.example.com/adm');

      // Hidden Railway backend origins must never leak into push notification URLs
      process.env.PUBLIC_SITE_URL = 'https://phantom-x.up.railway.app';
      assert.equal(buildPushClickUrl('subscription'), `${EXPECTED_URL}/s`);
      assert.equal(isHiddenRailwayOrigin('https://phantom-x.up.railway.app'), true);
      assert.equal(isHiddenRailwayOrigin(EXPECTED_URL), false);
      assert.equal(sanitizePublicSiteUrl('https://phantom-x.up.railway.app/'), EXPECTED_URL);
      assert.equal(
        replaceHiddenRailwayUrlsInText('Renew at https://phantom-x.up.railway.app/s now'),
        `Renew at ${EXPECTED_URL}/s now`
      );
    } finally {
      if (prevApp === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = prevApp;
      if (prevPublic === undefined) delete process.env.PUBLIC_SITE_URL;
      else process.env.PUBLIC_SITE_URL = prevPublic;
    }
  });

  it('excludes pre-signup global broadcasts for new users while keeping post-signup and admin history', () => {
    const signupMs = Date.parse('2026-12-27T12:00:00.000Z');
    assert.equal(
      shouldIncludeGlobalBroadcastForUser('2026-12-27T11:59:59.000Z', signupMs, false),
      false
    );
    assert.equal(
      shouldIncludeGlobalBroadcastForUser('2026-12-27T12:00:00.000Z', signupMs, false),
      true
    );
    assert.equal(
      shouldIncludeGlobalBroadcastForUser('2026-12-27T12:05:00.000Z', signupMs, false),
      true
    );
    assert.equal(
      shouldIncludeGlobalBroadcastForUser(null, signupMs, false),
      false
    );
    assert.equal(
      shouldIncludeGlobalBroadcastForUser('2026-12-27T12:05:00.000Z', null, false),
      false
    );
    assert.equal(
      shouldIncludeGlobalBroadcastForUser('2026-01-01T00:00:00.000Z', signupMs, true),
      true
    );
  });

  it('keeps canonical, OG, Twitter, JSON-LD, robots.txt, and sitemap.xml aligned to production URL', () => {
    const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    const robots = fs.readFileSync(path.join(ROOT, 'public/robots.txt'), 'utf8');
    const sitemap = fs.readFileSync(path.join(ROOT, 'public/sitemap.xml'), 'utf8');

    assert.match(indexHtml, new RegExp(`<link rel="canonical" href="${EXPECTED_URL}/"\\s*/>`));
    assert.match(indexHtml, new RegExp(`<meta property="og:url" content="${EXPECTED_URL}/"\\s*/>`));
    assert.match(indexHtml, new RegExp(`<meta property="og:image" content="${EXPECTED_URL}/og/home\\.png"\\s*/>`));
    assert.match(indexHtml, new RegExp(`<meta property="og:image:secure_url" content="${EXPECTED_URL}/og/home\\.png"\\s*/>`));
    assert.match(indexHtml, new RegExp(`<meta name="twitter:image" content="${EXPECTED_URL}/og/home\\.png"\\s*/>`));
    assert.match(indexHtml, new RegExp(`"url":\\s*"${EXPECTED_URL}/"`));
    assert.match(indexHtml, new RegExp(`"image":\\s*"${EXPECTED_URL}/og/home\\.png"`));
    assert.match(indexHtml, /name="twitter:card"\s+content="summary_large_image"/);
    assert.match(indexHtml, /name="mobile-web-app-capable"\s+content="yes"/);

    assert.match(robots, new RegExp(`Sitemap:\\s*${EXPECTED_URL}/sitemap\\.xml`));
    assert.match(sitemap, new RegExp(`<loc>${EXPECTED_URL}/</loc>`));
  });
});

describe('Firebase Admin service account parsing & safe diagnostics', () => {
  it('parses standard JSON, outer-quoted, double-encoded, base64, and unescaped-newline variants', () => {
    const standard = JSON.stringify(SAMPLE_SA);
    const parsedStd = parseServiceAccountEnv(standard);
    assert.equal(parsedStd.project_id, 'phantom-platform-2026');
    assert.equal(parsedStd.client_email, SAMPLE_SA.client_email);
    assert.ok(parsedStd.private_key?.includes('\nTEST_LINE_1\n'));

    const singleQuoted = `'${standard}'`;
    assert.equal(parseServiceAccountEnv(singleQuoted).project_id, 'phantom-platform-2026');

    const doubleEncoded = JSON.stringify(standard);
    assert.equal(parseServiceAccountEnv(doubleEncoded).project_id, 'phantom-platform-2026');

    const base64Encoded = Buffer.from(standard, 'utf8').toString('base64');
    assert.equal(parseServiceAccountEnv(base64Encoded).project_id, 'phantom-platform-2026');

    const rawNewlines = standard.replace(/\\n/g, '\n');
    assert.equal(parseServiceAccountEnv(rawNewlines).project_id, 'phantom-platform-2026');
  });

  it('rejects malformed or incomplete service account strings', () => {
    assert.throws(() => parseServiceAccountEnv('not-json-at-all'));
    assert.throws(() => parseServiceAccountEnv(JSON.stringify({ project_id: 'only-id' })));
  });

  it('returns safe diagnostic health fields without leaking credentials', () => {
    const health = getAuthHealth();
    assert.equal(health.expectedProjectId, 'phantom-platform-2026');
    assert.equal(health.databaseId, '(default)');
    assert.ok('credentialsSource' in health);
    assert.ok('errorStage' in health);
    assert.ok('projectMatches' in health);
    const serialized = JSON.stringify(health);
    assert.doesNotMatch(serialized, /BEGIN PRIVATE KEY/i);
    assert.doesNotMatch(serialized, /client_email/i);
  });

  it('fails closed in production when Firestore Admin is unavailable', async () => {
    const prevEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      const store = new FirestoreSessionMetadataStore();
      const health = getAuthHealth();
      if (!health.adminConfigured) {
        await assert.rejects(
          () => store.get('test-uid'),
          (err: unknown) =>
            err instanceof SessionStorageHttpError &&
            err.status === 503 &&
            err.code === 'FIRESTORE_NOT_CONFIGURED'
        );
      }
    } finally {
      process.env.NODE_ENV = prevEnv;
    }
  });
});

describe('FCM push token handling, delivery, invalid-token cleanup, and authorization', () => {
  it('sanitizes push tokens and hashes document IDs deterministically', () => {
    assert.equal(sanitizePushToken('short'), '');
    assert.equal(sanitizePushToken('bad token with spaces!!' + 'a'.repeat(30)), '');
    const valid = 'fcm_token_example-' + 'A1b2C3d4E5f6'.repeat(4);
    assert.equal(sanitizePushToken(`  ${valid}  `), valid);
    const id1 = hashPushSubscriptionId('uid_1', valid);
    const id2 = hashPushSubscriptionId('uid_1', valid);
    const id3 = hashPushSubscriptionId('uid_2', valid);
    assert.equal(id1, id2);
    assert.notEqual(id1, id3);
    assert.equal(id1.length, 48);
  });

  it('classifies invalid/expired FCM error codes accurately', () => {
    assert.equal(isInvalidFcmErrorCode('messaging/registration-token-not-registered'), true);
    assert.equal(isInvalidFcmErrorCode('messaging/invalid-registration-token'), true);
    assert.equal(isInvalidFcmErrorCode('messaging/unregistered'), true);
    assert.equal(isInvalidFcmErrorCode('messaging/mismatched-credential'), true);
    assert.equal(isInvalidFcmErrorCode('messaging/internal-error'), false);
    assert.equal(isInvalidFcmErrorCode('messaging/server-unavailable'), false);
  });

  it('delivers multicast pushes, deletes invalid tokens, and records transient failures', async () => {
    const sentIds: string[] = [];
    const deletedIds: string[] = [];
    const transientFailures: Array<{ id: string; code: string }> = [];
    let capturedPayload: Record<string, unknown> | null = null;

    const result = await dispatchPushMulticast({
      messaging: {
        sendEachForMulticast: async (msg) => {
          capturedPayload = msg;
          return {
            responses: [
              { success: true },
              { success: false, error: { code: 'messaging/registration-token-not-registered' } },
              { success: false, error: { code: 'messaging/mismatched-credential' } },
              { success: false, error: { code: 'messaging/server-unavailable' } },
            ],
          };
        },
      },
      store: {
        markSent: async (id) => {
          sentIds.push(id);
        },
        deleteById: async (id) => {
          deletedIds.push(id);
        },
        markTransientFailure: async (id, code) => {
          transientFailures.push({ id, code });
        },
      },
      targets: [
        { id: 'doc_ok', token: 'tok_ok' },
        { id: 'doc_unreg', token: 'tok_unreg' },
        { id: 'doc_mismatch', token: 'tok_mismatch' },
        { id: 'doc_temp', token: 'tok_temp' },
      ],
      type: 'payment_approved',
      title: 'Payment Approved',
      body: 'Your PHANTOM licence is active.',
      severity: 'important',
      linkTab: 'subscription',
      clickUrl: `${EXPECTED_URL}/?tab=subscription`,
      iconUrl: `${EXPECTED_URL}/icons/phantom-192.png`,
    });

    assert.deepEqual(result, { attempted: 4, sent: 1, failed: 3, removedInvalid: 2 });
    assert.deepEqual(sentIds, ['doc_ok']);
    assert.deepEqual(deletedIds, ['doc_unreg', 'doc_mismatch']);
    assert.deepEqual(transientFailures, [{ id: 'doc_temp', code: 'messaging/server-unavailable' }]);
    assert.ok(capturedPayload);
    const webpush = (capturedPayload as Record<string, Record<string, unknown>>).webpush;
    assert.equal((webpush.fcmOptions as Record<string, string>).link, `${EXPECTED_URL}/?tab=subscription`);
    assert.equal((webpush.headers as Record<string, string>).Urgency, 'high');
  });

  it('reports VAPID key presence accurately from server env', () => {
    const prevVapid = process.env.FIREBASE_VAPID_KEY;
    const prevViteVapid = process.env.VITE_FIREBASE_VAPID_KEY;
    try {
      delete process.env.FIREBASE_VAPID_KEY;
      delete process.env.VITE_FIREBASE_VAPID_KEY;
      const missing = getPushPublicConfig();
      assert.equal(missing.vapidKeyConfigured, false);
      assert.equal(missing.vapidPublicKey, null);

      process.env.FIREBASE_VAPID_KEY = 'BExamplePublicVapidKey123456';
      const present = getPushPublicConfig();
      assert.equal(present.vapidKeyConfigured, true);
      assert.equal(present.vapidPublicKey, 'BExamplePublicVapidKey123456');
    } finally {
      if (prevVapid === undefined) delete process.env.FIREBASE_VAPID_KEY;
      else process.env.FIREBASE_VAPID_KEY = prevVapid;
      if (prevViteVapid === undefined) delete process.env.VITE_FIREBASE_VAPID_KEY;
      else process.env.VITE_FIREBASE_VAPID_KEY = prevViteVapid;
    }
  });

  it('includes push, notificationclick, API/WS bypass, and PHANTOM icon in sw.js', () => {
    const sw = fs.readFileSync(path.join(ROOT, 'public/sw.js'), 'utf8');
    assert.match(sw, /addEventListener\('push'/);
    assert.match(sw, /addEventListener\('notificationclick'/);
    assert.match(sw, /\/api\//);
    assert.match(sw, /\/ws\//);
    assert.match(sw, /\/icons\/phantom-192\.png/);
    assert.doesNotMatch(sw, /importScripts/);
  });

  it('enforces authentication and backend-only Firestore rules for push endpoints and tokens', () => {
    const serverSrc = fs.readFileSync(path.join(ROOT, 'server.ts'), 'utf8');
    const rulesSrc = fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8');
    const authCtx = fs.readFileSync(path.join(ROOT, 'src/contexts/AuthContext.tsx'), 'utf8');

    assert.match(serverSrc, /\/api\/diagnostics\/firebase/);
    assert.match(serverSrc, /\/api\/notifications\/push\/config/);
    assert.match(serverSrc, /\/api\/notifications\/push\/status', requireVerifiedUser/);
    assert.match(serverSrc, /\/api\/notifications\/push\/register', requireVerifiedUser/);
    assert.match(serverSrc, /\/api\/notifications\/push\/unregister', requireVerifiedUser/);
    assert.match(serverSrc, /\/api\/notifications\/push\/test', requireVerifiedUser/);
    assert.match(serverSrc, /previousToken/);
    assert.match(serverSrc, /DEFAULT_PUBLIC_SITE_URL/);
    assert.match(rulesSrc, /match \/pushSubscriptions\/\{subscriptionId\}\s*\{\s*allow read, write: if false;\s*\}/);
    assert.match(authCtx, /unregisterCurrentPushToken/);
  });

  it('detects Android Chrome, iOS Safari, and iOS standalone PWA requirements accurately', () => {
    const androidUa =
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';
    const iosSafariUa =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
    const iosChromeUa =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/126.0.6478.108 Mobile/15E148 Safari/604.1';

    assert.deepEqual(detectDeviceEnvironment(androidUa, false), {
      isIOS: false,
      isIOSSafari: false,
      isAndroid: true,
      isStandalone: false,
    });
    assert.deepEqual(detectDeviceEnvironment(iosSafariUa, false), {
      isIOS: true,
      isIOSSafari: true,
      isAndroid: false,
      isStandalone: false,
    });
    assert.deepEqual(detectDeviceEnvironment(iosChromeUa, false), {
      isIOS: true,
      isIOSSafari: false,
      isAndroid: false,
      isStandalone: false,
    });
    assert.equal(detectPushSupport(iosSafariUa, false).needsIOSInstallFirst, true);
    assert.equal(detectPushSupport(iosSafariUa, true).needsIOSInstallFirst, false);
    assert.equal(detectPushSupport(androidUa, false).needsIOSInstallFirst, false);
  });

  it('handles native beforeinstallprompt honestly and only marks installed after appinstalled', async () => {
    const listeners = new Map<string, Array<(e: Event) => void>>();
    const prevWindow = (globalThis as { window?: unknown }).window;
    let promptCalled = 0;

    const fakeWindow = {
      addEventListener: (type: string, cb: (e: Event) => void) => {
        const list = listeners.get(type) ?? [];
        list.push(cb);
        listeners.set(type, list);
      },
      matchMedia: () => ({ matches: false, addEventListener: () => {} }),
    };

    try {
      (globalThis as { window?: unknown }).window = fakeWindow;
      resetInstallStoreForTest();
      initPWAInstallListener();

      assert.equal(getInstallStoreSnapshot().deferredPrompt, null);
      assert.equal(await triggerDeferredInstall(), 'unavailable');

      let prevented = false;
      const fakePromptEvent = {
        preventDefault: () => {
          prevented = true;
        },
        prompt: async () => {
          promptCalled += 1;
        },
        userChoice: Promise.resolve({ outcome: 'accepted' as const, platform: 'web' }),
      } as unknown as Event;

      for (const cb of listeners.get('beforeinstallprompt') ?? []) cb(fakePromptEvent);
      assert.equal(prevented, true);
      assert.ok(getInstallStoreSnapshot().deferredPrompt);

      // Accepted prompt does NOT falsely flip isStandalone before appinstalled fires
      const outcome = await triggerDeferredInstall();
      assert.equal(outcome, 'accepted');
      assert.equal(promptCalled, 1);
      assert.equal(getInstallStoreSnapshot().deferredPrompt, null);
      assert.equal(getInstallStoreSnapshot().installAcceptedPending, true);
      assert.equal(getInstallStoreSnapshot().isStandalone, false);

      // Only once browser fires appinstalled do we confirm installation
      for (const cb of listeners.get('appinstalled') ?? []) cb({} as Event);
      assert.equal(getInstallStoreSnapshot().installAcceptedPending, false);
      assert.equal(getInstallStoreSnapshot().isStandalone, true);
    } finally {
      resetInstallStoreForTest();
      if (prevWindow === undefined) delete (globalThis as { window?: unknown }).window;
      else (globalThis as { window?: unknown }).window = prevWindow;
    }
  });

  it('uses PHANTOM branding and real buttons across Notifications, Settings, and Install banner', () => {
    const notif = fs.readFileSync(path.join(ROOT, 'src/components/NotificationsView.tsx'), 'utf8');
    const settings = fs.readFileSync(path.join(ROOT, 'src/components/SettingsHubView.tsx'), 'utf8');
    const banner = fs.readFileSync(path.join(ROOT, 'src/components/InstallPromptBanner.tsx'), 'utf8');
    const pwa = fs.readFileSync(path.join(ROOT, 'src/utils/pwa.ts'), 'utf8');

    assert.match(notif, /Enable Notifications/);
    assert.match(notif, /Send Test Push/);
    assert.match(settings, /Install PHANTOM/);
    assert.match(settings, /Installed/);
    assert.match(banner, /Install PHANTOM/);
    assert.doesNotMatch(pwa, /\/favicon\.ico/);
    assert.match(pwa, /\/icons\/phantom-192\.png/);

    for (const src of [notif, settings, banner]) {
      assert.doesNotMatch(src, /#00a884/i);
      assert.doesNotMatch(src, /#25d366/i);
      assert.doesNotMatch(src, /#0e1513/i);
    }
  });
});

describe('Railway production reliability safeguards', () => {
  it('explains malformed FIREBASE_SERVICE_ACCOUNT_JSON safely without exposing secrets', () => {
    assert.throws(
      () => parseServiceAccountEnv('{"project_id":"phantom-platform-2026","client_email":"x@y.com"'),
      /truncated|closing/i
    );
    assert.throws(
      () => parseServiceAccountEnv('{"project_id":"p","client_email":"a@b.c",}'),
      /trailing comma/i
    );
    assert.throws(
      () =>
        parseServiceAccountEnv(
          JSON.stringify({
            type: 'authorized_user',
            project_id: 'phantom-platform-2026',
            client_email: 'secret@example.com',
            private_key: 'SUPER_SECRET_KEY_VALUE',
          })
        ),
      (err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        return /authorized_user/.test(msg) && !msg.includes('SUPER_SECRET_KEY_VALUE');
      }
    );
    assert.throws(
      () =>
        parseServiceAccountEnv(
          JSON.stringify({
            type: 'service_account',
            project_id: 'phantom-platform-2026',
            client_email: 'bot@example.com',
            private_key: 'NOT_A_PEM_SECRET_12345',
          })
        ),
      (err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        return /PEM/i.test(msg) && !msg.includes('NOT_A_PEM_SECRET_12345');
      }
    );
  });

  it('flushes pending debounced backups immediately during graceful shutdown', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phantom-flush-'));
    try {
      const authDir = path.join(tmpDir, 'auth');
      fs.mkdirSync(authDir, { recursive: true });
      fs.writeFileSync(
        path.join(authDir, 'creds.json'),
        JSON.stringify({ registered: true, noiseKey: { public: 'abc' } }),
        'utf8'
      );
      const keyHex = crypto.randomBytes(32).toString('hex');
      const backupService = new SessionBackupService({
        provider: new MockR2StorageProvider(),
        metadataStore: new MemorySessionMetadataStore(),
        keyRingLoader: () => loadEncryptionKeyRing({ SESSION_ENCRYPTION_KEY: keyHex }),
        debounceMs: 60_000,
      });

      backupService.scheduleBackup({ uid: 'userFlush01', sessionId: 'primary', authDir });
      const res = await backupService.flushPendingBackups(3000);
      assert.equal(res.flushed, 1);
      assert.equal(res.failed, 0);

      const meta = await backupService.getSessionMetadata('userFlush01');
      assert.equal(meta?.backupStatus, 'verified');
      assert.equal(meta?.backupVersion, 1);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('defaults MAX_CONCURRENT_WORKERS to 200 and guards nixpacks install', () => {
    const prev = process.env.MAX_CONCURRENT_WORKERS;
    delete process.env.MAX_CONCURRENT_WORKERS;
    const manager = new MultiCustomerSessionManager({
      baseRootDir: os.tmpdir(),
    });
    try {
      assert.equal(manager.getAdminWorkersOverview().maxConcurrentWorkers, 200);
    } finally {
      if (prev === undefined) delete process.env.MAX_CONCURRENT_WORKERS;
      else process.env.MAX_CONCURRENT_WORKERS = prev;
      void manager.shutdownAll();
    }

    const nixpacks = fs.readFileSync(path.join(ROOT, 'nixpacks.toml'), 'utf8');
    assert.match(nixpacks, /package-lock\.json/);
    assert.match(nixpacks, /npm install/);
    assert.match(nixpacks, /ffmpeg/);
    assert.match(nixpacks, /imagemagick/);
  });
});

