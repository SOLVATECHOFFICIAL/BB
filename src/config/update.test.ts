import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  ACTIVE_SEASON_UPDATE,
  NEW_YEAR_TARGET_MS,
  computeSeasonalPrice,
  getNewYearCountdown,
  resolveNewYearSchedule,
} from './update';

test('computeSeasonalPrice applies flat 25% New Year discount only when enabled without mutating base price', () => {
  assert.equal(ACTIVE_SEASON_UPDATE.id, 'newyear');
  assert.equal(ACTIVE_SEASON_UPDATE.style, 'newyear');
  assert.equal(ACTIVE_SEASON_UPDATE.discountPercent, 25);

  const on200 = computeSeasonalPrice(200, true);
  assert.deepEqual(on200, {
    basePrice: 200,
    finalPrice: 150,
    discountAmount: 50,
    discountPercent: 25,
    hasDiscount: true,
  });

  const on1000 = computeSeasonalPrice(1000, true);
  assert.deepEqual(on1000, {
    basePrice: 1000,
    finalPrice: 750,
    discountAmount: 250,
    discountPercent: 25,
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

test('Global Lagos countdown & New Year schedule flip accurately at 2027-01-01 00:00 WAT', () => {
  const oneHourBefore = NEW_YEAR_TARGET_MS - 3_600_000;
  const cdBefore = getNewYearCountdown(oneHourBefore);
  assert.equal(cdBefore.reached, false);
  assert.equal(cdBefore.days, 0);
  assert.equal(cdBefore.hours, 1);
  assert.equal(cdBefore.minutes, 0);
  assert.equal(cdBefore.timezoneLabel, 'Lagos time (WAT)');

  const phaseBefore = resolveNewYearSchedule(oneHourBefore, 25);
  assert.equal(phaseBefore.phase, 'countdown');
  assert.equal(phaseBefore.discountPercent, 25);
  assert.equal(phaseBefore.isNewYearDay, false);

  const atMidnightLagos = NEW_YEAR_TARGET_MS;
  const cdAt = getNewYearCountdown(atMidnightLagos);
  assert.equal(cdAt.reached, true);
  assert.equal(cdAt.formatted, '00 : 00 : 00 : 00');

  const phaseDay = resolveNewYearSchedule(atMidnightLagos, 25);
  assert.equal(phaseDay.phase, 'day');
  assert.equal(phaseDay.isNewYearDay, true);
  assert.equal(phaseDay.discountPercent, 25);

  const jan2Lagos = NEW_YEAR_TARGET_MS + 25 * 3_600_000;
  const phaseAfter = resolveNewYearSchedule(jan2Lagos, 25);
  assert.equal(phaseAfter.phase, 'celebration');
  assert.equal(phaseAfter.discountPercent, 25);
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

test('New Year 2027 update enables celebration lights, fireworks, countdown, and removes Christmas trees', () => {
  assert.equal(ACTIVE_SEASON_UPDATE.decorations.showLightRope, true);
  assert.equal(ACTIVE_SEASON_UPDATE.decorations.showTrees, false);
  assert.equal(ACTIVE_SEASON_UPDATE.decorations.showFireworks, true);
  assert.ok(ACTIVE_SEASON_UPDATE.decorations.bulbColors.length >= 5);

  const overlaySrc = fs.readFileSync('src/components/SeasonalOverlay.tsx', 'utf8');
  const cssSrc = fs.readFileSync('src/index.css', 'utf8');
  assert.match(overlaySrc, /seasonal-light-rope/);
  assert.match(overlaySrc, /CornerFireworkBurst/);
  assert.match(overlaySrc, /newyear-countdown/);
  assert.doesNotMatch(overlaySrc, /GlowingChristmasTree|ChristmasLightRope|CandyCane|Snowflake/);
  assert.match(cssSrc, /html\[data-season='newyear'\]/);
  assert.doesNotMatch(cssSrc, /html\[data-season='christmas'\]/);
  assert.match(cssSrc, /seasonBulbTwinkleA/);
  assert.match(cssSrc, /seasonFireworkBloomA/);
  assert.match(cssSrc, /\.season-layer-gpu/);
  assert.match(cssSrc, /contain:\s*layout style paint/);
  assert.match(cssSrc, /seasonShimmerSweep/);
});
