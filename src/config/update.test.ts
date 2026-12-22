import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { ACTIVE_SEASON_UPDATE, computeSeasonalPrice } from './update';

test('computeSeasonalPrice applies 20% seasonal discount only when enabled without mutating base price', () => {
  assert.equal(ACTIVE_SEASON_UPDATE.id, 'christmas');
  assert.equal(ACTIVE_SEASON_UPDATE.discountPercent, 20);

  const on200 = computeSeasonalPrice(200, true);
  assert.deepEqual(on200, {
    basePrice: 200,
    finalPrice: 160,
    discountAmount: 40,
    discountPercent: 20,
    hasDiscount: true,
  });

  const on1000 = computeSeasonalPrice(1000, true);
  assert.deepEqual(on1000, {
    basePrice: 1000,
    finalPrice: 800,
    discountAmount: 200,
    discountPercent: 20,
    hasDiscount: true,
  });

  const off200 = computeSeasonalPrice(200, false);
  assert.deepEqual(off200, {
    basePrice: 200,
    finalPrice: 200,
    discountAmount: 0,
    discountPercent: 0,
    hasDiscount: false,
  });

  const zeroPrice = computeSeasonalPrice(0, true);
  assert.equal(zeroPrice.hasDiscount, false);
  assert.equal(zeroPrice.finalPrice, 0);
});

test('Seasonal update toggle and server-side discount wiring exist in expected files', () => {
  const serverSrc = fs.readFileSync('server.ts', 'utf8');
  const ordersSrc = fs.readFileSync('server/paymentOrdersService.ts', 'utf8');
  const adminSrc = fs.readFileSync('src/components/AdminPanelView.tsx', 'utf8');
  const subSrc = fs.readFileSync('src/components/SubscriptionTabView.tsx', 'utf8');

  assert.match(serverSrc, /\/api\/season\/status/);
  assert.match(serverSrc, /\/api\/admin\/season-update/);
  assert.match(ordersSrc, /computeSeasonalPrice\(/);
  assert.match(adminSrc, /admin-season-update-toggle/);
  assert.match(subSrc, /computeSeasonalPrice\(/);
});

test('Customer and admin UI copy no longer leaks Firebase, Firestore, or View-Once TTL internals', () => {
  const files = [
    'src/components/AuthScreen.tsx',
    'src/components/DashboardView.tsx',
    'src/components/PairTabView.tsx',
    'src/components/ChannelCheckView.tsx',
    'src/components/NotificationsView.tsx',
    'src/components/SubscriptionTabView.tsx',
    'src/components/AdminPanelView.tsx',
  ];
  for (const file of files) {
    const content = fs.readFileSync(file, 'utf8');
    assert.doesNotMatch(content, /Firebase Authentication|FIREBASE_SERVICE_ACCOUNT_JSON|FIREBASE_VAPID_KEY|Firebase Cloud Messaging|Firestore &amp; Cache|Firebase login|0 Firebase quota|3 days if unopened|auto-deletes after 24 hours/);
  }
});

test('Christmas seasonal update enables blinking light rope, glowing trees, hanging garlands, and multicolor bulbs', () => {
  assert.equal(ACTIVE_SEASON_UPDATE.decorations.showLightRope, true);
  assert.equal(ACTIVE_SEASON_UPDATE.decorations.showTrees, true);
  assert.equal(ACTIVE_SEASON_UPDATE.decorations.showHangingGarlands, true);
  assert.ok(ACTIVE_SEASON_UPDATE.decorations.bulbColors.length >= 5);

  const overlaySrc = fs.readFileSync('src/components/SeasonalOverlay.tsx', 'utf8');
  const cssSrc = fs.readFileSync('src/index.css', 'utf8');
  assert.match(overlaySrc, /seasonal-light-rope/);
  assert.match(overlaySrc, /GlowingChristmasTree/);
  assert.match(overlaySrc, /HangingCornerGarland/);
  assert.match(cssSrc, /seasonBulbTwinkleA/);
  assert.match(cssSrc, /seasonStarPulse/);
  assert.match(cssSrc, /\.season-layer-gpu/);
  assert.match(cssSrc, /contain:\s*layout style paint/);
  assert.match(cssSrc, /seasonShimmerSweep/);
  assert.doesNotMatch(cssSrc, /seasonRainbowFlow|seasonAmbientBreath/);
});

