import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  DAY_MS,
  EXISTING_BASE_PLANS,
  FREE_TRIAL_DURATION_MS,
  autoGeneratePlanDetails,
  calculateNextExpiryMs,
  formatCountdownMMSS,
  formatDurationBreakdown,
  formatPlanPrice,
  formatRemainingTime,
  hasActiveAccessStatus,
  isSubscriptionExpired,
  maskLicenseCode,
  normalizeTransactionReference,
  sortPlansLowestFirst,
  validateBankDetailsInput,
  validateLicenseCodeFormat,
  validatePaymentSubmissionInput,
  validatePlanInput,
} from './subscription.ts';

test('EXISTING_BASE_PLANS uses existing durations without inventing prices', () => {
  assert.equal(EXISTING_BASE_PLANS.length, 3);
  assert.deepEqual(
    EXISTING_BASE_PLANS.map((p) => p.durationDays),
    [30, 90, 365]
  );
  for (const plan of EXISTING_BASE_PLANS) {
    assert.equal(plan.price, null);
    assert.equal(formatPlanPrice(plan), 'Price not configured');
  }
});

test('normalizeTransactionReference normalizes and rejects unsafe refs', () => {
  const ok = normalizeTransactionReference(' tx-abc 123/45 ');
  assert.equal(ok.valid, true);
  if (ok.valid) assert.equal(ok.normalized, 'TX-ABC123/45');

  assert.equal(normalizeTransactionReference('').valid, false);
  assert.equal(normalizeTransactionReference('ab').valid, false);
  assert.equal(normalizeTransactionReference('../evil').valid, false);
});

test('calculateNextExpiryMs stacks active renewals and resets expired subscriptions', () => {
  const now = Date.UTC(2026, 0, 10, 12, 0, 0);
  const existingFuture = now + 5 * DAY_MS;

  const renewed = calculateNextExpiryMs({
    nowMs: now,
    currentStatus: 'active',
    currentExpiresAtMs: existingFuture,
    durationDays: 30,
  });
  assert.equal(renewed, existingFuture + 30 * DAY_MS);

  const expiredStart = calculateNextExpiryMs({
    nowMs: now,
    currentStatus: 'expired',
    currentExpiresAtMs: now - 2 * DAY_MS,
    durationDays: 30,
  });
  assert.equal(expiredStart, now + 30 * DAY_MS);

  const freshStart = calculateNextExpiryMs({
    nowMs: now,
    currentStatus: 'none',
    currentExpiresAtMs: null,
    durationDays: 90,
  });
  assert.equal(freshStart, now + 90 * DAY_MS);
});

test('isSubscriptionExpired and formatRemainingTime behave accurately', () => {
  const now = Date.UTC(2026, 0, 10, 12, 0, 0);
  assert.equal(
    isSubscriptionExpired({ status: 'active', expiresAt: new Date(now - 1000).toISOString() }, now),
    true
  );
  assert.equal(
    isSubscriptionExpired({ status: 'active', expiresAt: new Date(now + 60_000).toISOString() }, now),
    false
  );
  assert.equal(
    isSubscriptionExpired(
      {
        status: 'trial_active',
        expiresAt: new Date(now - 1000).toISOString(),
        trialExpiresAt: new Date(now - 1000).toISOString(),
      },
      now
    ),
    true
  );
  assert.equal(
    isSubscriptionExpired(
      {
        status: 'trial_active',
        expiresAt: new Date(now + 10_000).toISOString(),
        trialExpiresAt: new Date(now + 10_000).toISOString(),
      },
      now
    ),
    false
  );
  assert.equal(
    formatRemainingTime(new Date(now + 2 * DAY_MS + 3 * 3_600_000).toISOString(), now),
    '2d 03h 00m 00s remaining'
  );
  assert.equal(
    formatRemainingTime(new Date(now + 19 * 60_000 + 45_000).toISOString(), now),
    '19m 45s remaining'
  );
  assert.equal(formatRemainingTime(new Date(now - 1000).toISOString(), now), 'Expired');
});

test('Phase 5 one-time 30m trial, MM:SS countdown, and licence accumulation preserve remaining time', () => {
  assert.equal(FREE_TRIAL_DURATION_MS, 30 * 60 * 1000);
  const now = Date.UTC(2026, 0, 10, 12, 0, 0);

  // 20m remaining trial + 1-day licence => now + 20m + 1d
  const trialExpires = now + 20 * 60_000;
  const stackedFromTrial = calculateNextExpiryMs({
    nowMs: now,
    currentStatus: 'trial_active',
    currentExpiresAtMs: trialExpires,
    durationDays: 1,
  });
  assert.equal(stackedFromTrial, now + 20 * 60_000 + DAY_MS);

  // 3d active licence + 7d renewal => now + 10d
  const stackedFromActive = calculateNextExpiryMs({
    nowMs: now,
    currentStatus: 'active',
    currentExpiresAtMs: now + 3 * DAY_MS,
    durationDays: 7,
  });
  assert.equal(stackedFromActive, now + 10 * DAY_MS);

  // Expired trial resets fresh from now
  const afterTrialExpired = calculateNextExpiryMs({
    nowMs: now,
    currentStatus: 'trial_expired',
    currentExpiresAtMs: now - 60_000,
    durationDays: 30,
  });
  assert.equal(afterTrialExpired, now + 30 * DAY_MS);

  // MM:SS countdown formatting
  assert.equal(formatCountdownMMSS(new Date(now + FREE_TRIAL_DURATION_MS).toISOString(), now), '30:00');
  assert.equal(formatCountdownMMSS(new Date(now + 4 * 60_000 + 9_000).toISOString(), now), '04:09');
  assert.equal(formatCountdownMMSS(new Date(now - 5_000).toISOString(), now), '00:00');
  assert.equal(formatCountdownMMSS(null, now), '00:00');

  // Access gate helper
  assert.equal(
    hasActiveAccessStatus({ status: 'trial_active', expiresAt: new Date(trialExpires).toISOString() }, now),
    true
  );
  assert.equal(
    hasActiveAccessStatus({ status: 'trial_active', expiresAt: new Date(now - 1).toISOString() }, now),
    false
  );
  assert.equal(
    hasActiveAccessStatus({ status: 'trial_expired', expiresAt: new Date(now + 60_000).toISOString() }, now),
    false
  );
  assert.equal(
    hasActiveAccessStatus({ status: 'active', expiresAt: new Date(now + DAY_MS).toISOString() }, now),
    true
  );
  assert.equal(
    hasActiveAccessStatus({ status: 'suspended', expiresAt: new Date(now + DAY_MS).toISOString() }, now),
    false
  );
  assert.equal(hasActiveAccessStatus({ status: 'none', expiresAt: null }, now), false);
});

test('validatePaymentSubmissionInput, validatePlanInput, and validateBankDetailsInput enforce bounds', () => {
  const okPay = validatePaymentSubmissionInput({
    planId: 'starter_30d',
    senderAccountName: 'Ada Lovelace',
    senderBank: 'First Bank',
    amountTransferred: '5000',
    transactionReference: 'ref-987654',
    paymentDate: '2026-12-20',
  });
  assert.equal(okPay.valid, true);
  if (okPay.valid) {
    assert.equal(okPay.data.transactionReference, 'REF-987654');
    assert.equal(okPay.data.amountTransferred, 5000);
  }

  assert.equal(
    validatePaymentSubmissionInput({
      planId: 'starter_30d',
      senderAccountName: 'Ada',
      senderBank: 'Bank',
      amountTransferred: -10,
      transactionReference: 'REF-1234',
      paymentDate: '2026-12-20',
    }).valid,
    false
  );

  assert.equal(
    validatePlanInput({
      id: 'starter_30d',
      name: 'Monthly',
      price: 5000,
      currency: 'NGN',
      durationDays: 30,
      description: 'Monthly plan',
      features: ['All commands', 'Vault'],
      active: true,
    }).valid,
    true
  );

  assert.equal(
    validateBankDetailsInput({
      bankName: '',
      accountName: 'Test',
      accountNumber: '12',
    }).valid,
    false
  );
});

test('licence code validation and masking never expose full code', () => {
  assert.equal(validateLicenseCodeFormat('PHM-AB12-CD34-EF56'), null);
  assert.notEqual(validateLicenseCodeFormat('BAD-CODE'), null);
  assert.equal(maskLicenseCode('PHM-AB12-CD34-EF56'), 'PHM-****-****-EF56');
});

test('firestore.rules locks down all Phase 3 & 5 billing, payment, audit, history, and licence collections', () => {
  const rules = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
  assert.match(rules, /match \/subscriptionPlans\/\{planId\}/);
  assert.match(rules, /match \/appConfig\/paymentDetails/);
  assert.match(rules, /match \/subscriptions\/\{uid\}/);
  assert.match(rules, /match \/paymentSubmissions\/\{paymentId\}/);
  assert.match(rules, /match \/activationHistory\/\{entryId\}/);
  assert.match(rules, /match \/paymentReferences\/\{referenceHash\}\s*\{\s*allow read, write: if false;/);
  assert.match(rules, /match \/paymentAuditLogs\/\{auditId\}\s*\{\s*allow read, write: if false;/);
  assert.match(rules, /match \/licenseCodes\/\{codeHash\}\s*\{\s*allow read, write: if false;/);
});

test('AppHeader profile popover removes duplicate Vault/Groups/Protocol stats and pairing/update shortcuts', () => {
  const header = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/AppHeader.tsx'),
    'utf8'
  );
  assert.doesNotMatch(header, /Apply Live Bot Update/);
  assert.doesNotMatch(header, /Manage WhatsApp Pairing/);
  assert.doesNotMatch(header, />Vaulted</);
  assert.doesNotMatch(header, />Protocol</);
  assert.match(header, /Subscription & Licence/);
  assert.match(header, /Sign out/);
});

test('Naira plan helpers auto-label weeks/days, auto-name tiers, validate minimal input, and sort lowest first', () => {
  assert.equal(formatDurationBreakdown(1), '1 day');
  assert.equal(formatDurationBreakdown(5), '5 days');
  assert.equal(formatDurationBreakdown(7), '1 week');
  assert.equal(formatDurationBreakdown(8), '1 week, 1 day');
  assert.equal(formatDurationBreakdown(14), '2 weeks');
  assert.equal(formatDurationBreakdown(30), '1 month');

  const spark = autoGeneratePlanDetails(200, 1);
  assert.equal(spark.name, 'PHANTOM Spark');
  assert.equal(spark.currency, 'NGN');
  assert.ok(spark.description.includes('₦200'));
  assert.ok(spark.description.includes('1 day'));

  const weekly = autoGeneratePlanDetails(1000, 7);
  assert.equal(weekly.name, 'PHANTOM Core');
  assert.ok(weekly.description.includes('1 week'));

  const pro = autoGeneratePlanDetails(3000, 30);
  assert.equal(pro.name, 'PHANTOM Pro');

  const minimal = validatePlanInput({ price: 200, durationDays: 1 });
  assert.equal(minimal.valid, true);
  if (minimal.valid) {
    assert.equal(minimal.data.currency, 'NGN');
    assert.equal(minimal.data.name, 'PHANTOM Spark');
    assert.equal(minimal.data.active, true);
  }
  assert.equal(validatePlanInput({ price: 0, durationDays: 7 }).valid, false);
  assert.equal(validatePlanInput({ price: 500, durationDays: 0 }).valid, false);

  const sorted = sortPlansLowestFirst([
    { id: 'c', name: 'High', price: 3000, durationDays: 30, sortOrder: 1 },
    { id: 'a', name: 'Low', price: 200, durationDays: 1, sortOrder: 99 },
    { id: 'b', name: 'Mid', price: 1000, durationDays: 7, sortOrder: 50 },
  ]);
  assert.deepEqual(
    sorted.map((p) => p.price),
    [200, 1000, 3000]
  );
});
