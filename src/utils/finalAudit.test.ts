import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  SUPER_ADMIN_EMAIL,
  classifyRegistrationError,
  isSuperAdminEmail,
  isSuperAdminUser,
  parseServiceAccountEnv,
} from '../../server/firebaseAdmin.ts';
import {
  EXPIRY_WARNING_WINDOWS,
  selectExpiryWarningWindow,
} from '../../server/subscriptionService.ts';

const ROOT = process.cwd();

test('Super Admin identity matches official email strictly and rejects unverified spoofs', () => {
  assert.equal(SUPER_ADMIN_EMAIL, 'solvatechofficial@gmail.com');
  assert.equal(isSuperAdminEmail('solvatechofficial@gmail.com'), true);
  assert.equal(isSuperAdminEmail('  SOLVATECHOFFICIAL@GMAIL.COM  '), true);
  assert.equal(isSuperAdminEmail('attacker@example.com'), false);
  assert.equal(isSuperAdminEmail('solvatechofficial@gmail.com.evil.test'), false);
  assert.equal(isSuperAdminEmail(null), false);

  // Must require verified email to prevent unverified account spoofing
  assert.equal(
    isSuperAdminUser({
      uid: 'u1',
      email: 'solvatechofficial@gmail.com',
      emailVerified: false,
      name: 'Spoof',
    }),
    false
  );
  assert.equal(
    isSuperAdminUser({
      uid: 'u2',
      email: 'solvatechofficial@gmail.com',
      emailVerified: true,
      name: 'Official',
    }),
    true
  );
  assert.equal(
    isSuperAdminUser({
      uid: 'u3',
      email: 'other-admin@example.com',
      emailVerified: true,
      name: 'Other',
    }),
    false
  );
});

test('Expiry warning thresholds cover 24h (1 day), 12h, 30m, and 5m windows accurately', () => {
  assert.deepEqual(
    EXPIRY_WARNING_WINDOWS.map((w) => w.key),
    ['5m', '30m', '12h', '24h']
  );

  // Paid subscription windows
  assert.equal(selectExpiryWarningWindow(25 * 60 * 60 * 1000, false), null);
  assert.equal(selectExpiryWarningWindow(23 * 60 * 60 * 1000, false)?.key, '24h');
  assert.equal(selectExpiryWarningWindow(11 * 60 * 60 * 1000, false)?.key, '12h');
  assert.equal(selectExpiryWarningWindow(29 * 60 * 1000, false)?.key, '30m');
  assert.equal(selectExpiryWarningWindow(4 * 60 * 1000, false)?.key, '5m');
  assert.equal(selectExpiryWarningWindow(0, false), null);
  assert.equal(selectExpiryWarningWindow(-1000, false), null);

  // Free trial (30-minute duration) only emits the 5-minute alert to avoid signup spam
  assert.equal(selectExpiryWarningWindow(29 * 60 * 1000, true), null);
  assert.equal(selectExpiryWarningWindow(10 * 60 * 1000, true), null);
  assert.equal(selectExpiryWarningWindow(4 * 60 * 1000, true)?.key, '5m');
});

test('PWA manifest meets core installability requirements and separates icon purpose', () => {
  const manifestPath = path.join(ROOT, 'public/manifest.webmanifest');
  const raw = fs.readFileSync(manifestPath, 'utf8');
  const manifest = JSON.parse(raw) as {
    id?: string;
    name?: string;
    short_name?: string;
    start_url?: string;
    scope?: string;
    display?: string;
    icons?: Array<{ src: string; sizes: string; type: string; purpose?: string }>;
  };

  assert.equal(manifest.id, '/');
  assert.ok(manifest.name?.includes('PHANTOM'));
  assert.ok(manifest.short_name && manifest.short_name.length <= 12);
  assert.equal(manifest.start_url, '/');
  assert.equal(manifest.scope, '/');
  assert.equal(manifest.display, 'standalone');
  assert.ok(Array.isArray(manifest.icons) && manifest.icons.length >= 2);

  for (const icon of manifest.icons) {
    assert.notEqual(icon.purpose, 'any maskable');
    assert.ok(fs.existsSync(path.join(ROOT, 'public', icon.src.replace(/^\//, ''))));
  }
  assert.ok(manifest.icons.some((i) => i.sizes === '192x192'));
  assert.ok(manifest.icons.some((i) => i.sizes === '512x512'));
});

test('Server sets iframe-safe defensive headers and gates destructive backup delete behind Super Admin', () => {
  const serverSource = fs.readFileSync(path.join(ROOT, 'server.ts'), 'utf8');
  assert.ok(serverSource.includes("app.disable('x-powered-by')"));
  assert.ok(serverSource.includes("'X-Content-Type-Options', 'nosniff'"));
  assert.ok(serverSource.includes("'Referrer-Policy', 'strict-origin-when-cross-origin'"));
  assert.equal(serverSource.includes('X-Frame-Options'), false);
  assert.ok(
    serverSource.includes(
      "app.delete('/api/admin/session-backups/:uid', requireSuperAdminUser"
    )
  );
  assert.equal(serverSource.includes('CipherBot'), false);
});

test('Firestore rules block client self-promotion to admin and protect server-only collections', () => {
  const rules = fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8');
  assert.ok(rules.includes('match /admins/{adminUid}'));
  assert.ok(rules.includes('allow read, write: if false;'));
  assert.ok(rules.includes("hasOnly(['fullName', 'updatedAt'])"));
  assert.ok(rules.includes('incoming().role == existing().role'));
  assert.ok(rules.includes('match /phoneRegistry/{phoneE164}'));
});

test('parseServiceAccountEnv tolerates outer quotes, double encoding, and escaped newlines', () => {
  const fakePayload = {
    project_id: 'phantom-platform-2026',
    client_email: 'test@phantom-platform-2026.iam.gserviceaccount.com',
    private_key: '-----BEGIN PRIVATE KEY-----\\nLINE1\\nLINE2\\r\\nLINE3\\n-----END PRIVATE KEY-----',
  };
  const parsedDirect = parseServiceAccountEnv(JSON.stringify(fakePayload));
  assert.equal(parsedDirect.project_id, 'phantom-platform-2026');
  assert.ok(parsedDirect.private_key?.includes('\n'));

  const parsedQuoted = parseServiceAccountEnv(`'${JSON.stringify(fakePayload)}'`);
  assert.equal(parsedQuoted.client_email, fakePayload.client_email);

  const parsedDoubleEncoded = parseServiceAccountEnv(JSON.stringify(JSON.stringify(fakePayload)));
  assert.equal(parsedDoubleEncoded.project_id, 'phantom-platform-2026');

  assert.throws(() => parseServiceAccountEnv('{"project_id":"only-one-field"}'));
});

test('classifyRegistrationError maps common Auth, Firestore, IAM, and PEM failures clearly', () => {
  assert.equal(
    classifyRegistrationError({ code: 'auth/configuration-not-found' }, 'auth_create_user').code,
    'AUTH_NOT_INITIALIZED'
  );
  assert.equal(
    classifyRegistrationError({ code: 'auth/insufficient-permission' }, 'auth_create_user').code,
    'AUTH_PERMISSION_DENIED'
  );
  assert.equal(
    classifyRegistrationError({ code: '7', message: 'PERMISSION_DENIED' }, 'firestore_phone_check').code,
    'ADMIN_PERMISSION_DENIED'
  );
  assert.equal(
    classifyRegistrationError(new Error('error:1E08010C:DECODER routines::unsupported'), 'firestore_phone_check').code,
    'INVALID_PRIVATE_KEY'
  );
  assert.equal(
    classifyRegistrationError({ code: '16', message: 'UNAUTHENTICATED' }, 'firestore_phone_check').code,
    'INVALID_ADMIN_CREDENTIALS'
  );
  assert.equal(
    classifyRegistrationError({ code: 'auth/internal-error' }, 'auth_create_user').code,
    'FIREBASE_UNAVAILABLE'
  );
});

test('isUserAdmin recognizes verified Super Admin email immediately and rejects unverified spoof', async () => {
  const { isUserAdmin } = await import('../../server/firebaseAdmin.ts');
  assert.equal(
    await isUserAdmin('super-uid', {
      uid: 'super-uid',
      email: 'solvatechofficial@gmail.com',
      emailVerified: true,
      name: 'Official',
    }),
    true
  );
  assert.equal(
    await isUserAdmin('spoof-uid', {
      uid: 'spoof-uid',
      email: 'solvatechofficial@gmail.com',
      emailVerified: false,
      name: 'Spoof',
    }),
    false
  );
  assert.equal(
    await isUserAdmin('cust-uid', {
      uid: 'cust-uid',
      email: 'customer@example.com',
      emailVerified: true,
      name: 'Customer',
    }),
    false
  );
});

test('PHANTOM_PRICING_PLANS match exact 16 Naira plans and exclude Lifetime from customers', async () => {
  const {
    LIFETIME_PLAN_ID,
    OFFICIAL_SUPPORT_WHATSAPP,
    PHANTOM_PRICING_PLANS,
  } = await import('./subscription.ts');

  assert.equal(OFFICIAL_SUPPORT_WHATSAPP, '09063285877');
  assert.equal(PHANTOM_PRICING_PLANS.length, 16);
  assert.deepEqual(
    PHANTOM_PRICING_PLANS.map((p) => p.durationDays),
    [1, 2, 3, 5, 7, 10, 14, 21, 30, 45, 60, 90, 120, 180, 270, 365]
  );
  assert.deepEqual(
    PHANTOM_PRICING_PLANS.map((p) => p.price),
    [200, 350, 500, 750, 1000, 1350, 1800, 2400, 3200, 4500, 5500, 7500, 9600, 13500, 18000, 22000]
  );
  assert.equal(
    PHANTOM_PRICING_PLANS.some((p) => p.id === LIFETIME_PLAN_ID),
    false
  );

  // Customer view must never expose the admin-only generator option
  const customerView = fs.readFileSync(
    path.join(ROOT, 'src/components/SubscriptionTabView.tsx'),
    'utf8'
  );
  assert.equal(customerView.includes('LIFETIME_PLAN_NAME'), false);
  assert.ok(customerView.includes('p.id !== LIFETIME_PLAN_ID'));

  // Payment order service must explicitly block requesting lifetime_unlimited
  const ordersSvc = fs.readFileSync(
    path.join(ROOT, 'server/paymentOrdersService.ts'),
    'utf8'
  );
  assert.ok(ordersSvc.includes('PLAN_ADMIN_ONLY'));
});

test('WhatsApp support number normalizes Nigerian 11-digit format cleanly', async () => {
  const { buildManualPaymentWhatsAppUrl, sanitizeWhatsAppSupportDigits } = await import(
    './subscription.ts'
  );
  assert.equal(sanitizeWhatsAppSupportDigits('09063285877'), '2349063285877');
  assert.equal(sanitizeWhatsAppSupportDigits('+234 906 328 5877'), '2349063285877');
  const url = buildManualPaymentWhatsAppUrl({
    supportNumber: '09063285877',
    planName: '1 Day',
    amountLabel: '₦200',
  });
  assert.ok(url?.startsWith('https://wa.me/2349063285877?text='));
});

test('Lifetime licence helpers never expire and reinstate to active', async () => {
  const {
    hasActiveAccessStatus,
    isSubscriptionExpired,
    resolveReinstatedSubscriptionStatus,
  } = await import('./subscription.ts');
  const nowMs = Date.now();
  const lifetimeSub = {
    status: 'active' as const,
    expiresAt: null,
    trialExpiresAt: null,
    isLifetime: true,
    planId: 'lifetime_unlimited',
    trialUsed: true,
  };
  assert.equal(isSubscriptionExpired(lifetimeSub, nowMs), false);
  assert.equal(hasActiveAccessStatus(lifetimeSub, nowMs), true);
  assert.equal(resolveReinstatedSubscriptionStatus(lifetimeSub, nowMs), 'active');
  assert.equal(
    hasActiveAccessStatus({ ...lifetimeSub, status: 'suspended' }, nowMs),
    false
  );
});

test('3-field OPay order submit validation accepts senderAccountName, senderBank, and transactionReference', async () => {
  const { validatePaymentOrderSubmitInput } = await import('./subscription.ts');
  const res = validatePaymentOrderSubmitInput({
    senderAccountName: 'Ada Okafor',
    senderBank: 'OPay',
    transactionReference: 'OPAY-2026-REF99',
  });
  assert.equal(res.valid, true);
  if (res.valid) {
    assert.equal(res.data.senderAccountName, 'Ada Okafor');
    assert.equal(res.data.senderBank, 'OPay');
    assert.equal(res.data.senderName, 'OPay');
    assert.equal(res.data.transactionReference, 'OPAY-2026-REF99');
  }
});

test('Web logout does not disconnect a live WhatsApp bot worker', () => {
  const authCtx = fs.readFileSync(path.join(ROOT, 'src/contexts/AuthContext.tsx'), 'utf8');
  assert.equal(authCtx.includes('/api/whatsapp/disconnect'), false);

  const sessionMgr = fs.readFileSync(path.join(ROOT, 'server/sessionManager.ts'), 'utf8');
  assert.ok(sessionMgr.includes('snap.socketLive'));
  assert.ok(sessionMgr.includes("snap.status === 'connected'"));
});

test('Primary navigation has 6 tabs in requested order (Pair, Groups, Notifications, Controls, Auto-Reply, Settings)', () => {
  const sidebar = fs.readFileSync(path.join(ROOT, 'src/components/DesktopSidebar.tsx'), 'utf8');
  const bottomBar = fs.readFileSync(path.join(ROOT, 'src/components/BottomTabBar.tsx'), 'utf8');

  const match = sidebar.match(/export const PHANTOM_PRIMARY_TABS[\s\S]*?\];/);
  assert.ok(match, 'PHANTOM_PRIMARY_TABS must be exported');
  const block = match[0];
  const ids = [...block.matchAll(/id:\s*'([^']+)'/g)].map((m) => m[1]);
  assert.deepEqual(ids, ['pair', 'groups', 'notifications', 'automation', 'autoreply', 'settings']);
  assert.equal(ids.includes('dashboard'), false);
  assert.equal(block.includes("'Home'"), false);
  assert.ok(bottomBar.includes('grid-cols-6'));
  assert.ok(bottomBar.includes('PHANTOM_PRIMARY_TABS'));
});

test('Admin WhatsApp number is never displayed in customer billing UI or error messages', () => {
  const subView = fs.readFileSync(path.join(ROOT, 'src/components/SubscriptionTabView.tsx'), 'utf8');
  const ordersSvc = fs.readFileSync(path.join(ROOT, 'server/paymentOrdersService.ts'), 'utf8');

  assert.equal(subView.includes('09063285877'), false);
  assert.equal(subView.includes('Official WhatsApp'), false);
  assert.equal(subView.includes('{supportNumberDisplay}'), false);
  assert.ok(subView.includes('Manual Transfer'));
  assert.equal(ordersSvc.includes('09063285877'), false);
});

test('Admins are Unlimited automatically and cannot suspend themselves or other admins', () => {
  const subSvc = fs.readFileSync(path.join(ROOT, 'server/subscriptionService.ts'), 'utf8');
  const ordersSvc = fs.readFileSync(path.join(ROOT, 'server/paymentOrdersService.ts'), 'utf8');
  const subView = fs.readFileSync(path.join(ROOT, 'src/components/SubscriptionTabView.tsx'), 'utf8');
  const adminView = fs.readFileSync(path.join(ROOT, 'src/components/AdminPanelView.tsx'), 'utf8');

  assert.ok(subSvc.includes("'SELF_SUSPEND_FORBIDDEN'"));
  assert.ok(subSvc.includes("'CANNOT_SUSPEND_ADMIN'"));
  assert.ok(subSvc.includes("'Admin Unlimited'"));
  assert.ok(ordersSvc.includes("'SELF_SUSPEND_FORBIDDEN'"));
  assert.ok(ordersSvc.includes("'CANNOT_SUSPEND_ADMIN'"));
  assert.ok(ordersSvc.includes("'Admin Unlimited'"));
  assert.ok(subView.includes('admin-unlimited-subscription-card'));
  assert.ok(adminView.includes('isProtectedAdmin'));
});

test('PWA service worker and global notification broadcast rules are configured', () => {
  const swPath = path.join(ROOT, 'public/sw.js');
  assert.ok(fs.existsSync(swPath));
  const sw = fs.readFileSync(swPath, 'utf8');
  assert.ok(sw.includes("'/api/'"));
  assert.ok(sw.includes("'/ws/'"));
  assert.ok(sw.includes('notificationclick'));

  const rules = fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8');
  assert.ok(rules.includes("existing().recipientRole == 'all'"));
  assert.ok(rules.includes('match /notificationStates/{uid}'));
  assert.ok(rules.includes('allow read, write: if false;'));

  const serverSrc = fs.readFileSync(path.join(ROOT, 'server.ts'), 'utf8');
  assert.ok(serverSrc.includes("'/api/notifications/:id/dismiss'"));
  assert.ok(serverSrc.includes("'/api/admin/notifications/broadcast'"));
  assert.ok(serverSrc.includes("'/api/admin/notifications/broadcasts'"));
});


