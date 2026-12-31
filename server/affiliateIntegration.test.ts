import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Firestore } from 'firebase-admin/firestore';
import {
  PhantomNonceCache,
  acknowledgeSyncedAffiliateEvents,
  buildAffiliateHmacHeaders,
  buildOrderPaymentIdentifierLockKey,
  buildPurchaseEventFromLicenseCode,
  buildPurchaseEventFromOrder,
  buildPurchaseEventFromPaymentSubmission,
  collectPendingAffiliatePurchaseEvents,
  emitPurchaseEventAndAck,
  ensureCustomerAffiliateEventsAckedBeforeDelete,
  generateOrderPaymentIdentifier,
  hashAffiliateEmail,
  hashAffiliatePhone,
  isCommissionablePaidLicenseCode,
  isEligibleOrderForAffiliate,
  isEligiblePaymentSubmissionForAffiliate,
  signedAffiliatePost,
  verifyPhantomInboundHmac,
} from './affiliateEventClient.ts';
import { isJunkLicenseKeyDoc } from './mongoCleanupService.ts';
import { computeSeasonalPrice } from '../src/config/update.ts';
import {
  ORDER_PAYMENT_IDENTIFIER_REGEX,
  maskLicenseCode,
  validateLicenseCodeFormat,
} from '../src/utils/subscription.ts';

type StoredDoc = Record<string, unknown>;

function createInMemoryFirestore(initial: Record<string, Record<string, StoredDoc>> = {}): {
  db: Firestore;
  store: Map<string, Map<string, StoredDoc>>;
} {
  const store = new Map<string, Map<string, StoredDoc>>();
  for (const [col, docs] of Object.entries(initial)) {
    const map = new Map<string, StoredDoc>();
    for (const [id, data] of Object.entries(docs)) {
      map.set(id, { ...data });
    }
    store.set(col, map);
  }

  const getCol = (col: string) => {
    if (!store.has(col)) store.set(col, new Map());
    return store.get(col)!;
  };

  const makeSnap = (id: string, data: StoredDoc | undefined) => ({
    id,
    exists: data !== undefined,
    data: () => (data ? { ...data } : undefined),
  });

  const db = {
    collection: (colName: string) => ({
      doc: (docId: string) => ({
        get: async () => makeSnap(docId, getCol(colName).get(docId)),
        update: async (patch: StoredDoc) => {
          const col = getCol(colName);
          const cur = col.get(docId);
          if (!cur) throw new Error(`Doc not found: ${colName}/${docId}`);
          col.set(docId, { ...cur, ...patch });
        },
        set: async (data: StoredDoc) => {
          getCol(colName).set(docId, { ...data });
        },
      }),
      where: (field: string, op: string, value: unknown) => {
        const makeQuery = (limitN = 1000) => ({
          limit: (n: number) => makeQuery(n),
          get: async () => {
            const matches: Array<ReturnType<typeof makeSnap>> = [];
            for (const [id, data] of getCol(colName).entries()) {
              if (op === '==' && data[field] === value) {
                matches.push(makeSnap(id, data));
                if (matches.length >= limitN) break;
              }
            }
            return { docs: matches, empty: matches.length === 0 };
          },
        });
        return makeQuery();
      },
    }),
  } as unknown as Firestore;

  return { db, store };
}

test('1. Automatic order at ₦600 approved 20 days later preserves saved expectedAmount (9,000 kobo @ 15%)', () => {
  const placedAtIso = '2026-11-01T10:00:00.000Z';
  const approvedAtIso = '2026-11-21T10:00:00.000Z';
  const event = buildPurchaseEventFromOrder('ord_delay_1', {
    uid: 'cust_1',
    planId: 'weekly',
    planName: 'Weekly',
    planDurationDays: 7,
    expectedAmount: 600,
    originalAmount: 600,
    discountPercent: 0,
    currency: 'NGN',
    paymentIdentifier: 'AB3CD4EF5G',
    referenceHash: 'a'.repeat(64),
    createdAt: placedAtIso,
    reviewedAt: approvedAtIso,
  });

  assert.ok(event);
  assert.equal(event.eventId, 'evt_opay_order_ord_delay_1');
  assert.equal(event.sourceType, 'opay_order');
  assert.equal(event.expectedAmountMinor, 60_000);
  assert.equal(event.originalAmountMinor, 60_000);
  assert.equal(event.discountPercent, 0);
  assert.equal(event.orderPaymentIdentifier, 'AB3CD4EF5G');
  assert.equal(event.transactionReferenceHash, 'a'.repeat(64));
  // 15% of 60,000 kobo (₦600) is 9,000 kobo (₦90) regardless of later price rises.
  assert.equal(Math.floor((event.expectedAmountMinor! * 15) / 100), 9_000);
  assert.equal(event.sourceOccurredAtIso, placedAtIso);
});

test('2. Automatic order & bank transfer with seasonal discount use discounted server expectedAmount (never amountTransferred)', () => {
  const orderEvent = buildPurchaseEventFromOrder('ord_disc_1', {
    uid: 'cust_2',
    planId: 'monthly',
    planName: 'Monthly',
    planDurationDays: 30,
    expectedAmount: 300,
    originalAmount: 600,
    discountPercent: 50,
    promoLabel: 'Christmas Sale',
    currency: 'NGN',
    paymentIdentifier: 'ZX9CV8BN7M',
    createdAt: '2026-12-20T09:00:00.000Z',
    reviewedAt: '2026-12-25T09:00:00.000Z',
  });
  assert.ok(orderEvent);
  assert.equal(orderEvent.expectedAmountMinor, 30_000);
  assert.equal(orderEvent.originalAmountMinor, 60_000);
  assert.equal(orderEvent.discountPercent, 50);

  const bankEvent = buildPurchaseEventFromPaymentSubmission('pay_disc_1', {
    uid: 'cust_2',
    planId: 'monthly',
    planName: 'Monthly',
    planDurationDays: 30,
    expectedAmount: 300,
    originalAmount: 600,
    discountPercent: 50,
    // Customer typed wrong inflated transfer amount — must NEVER be used for commission.
    amountTransferred: 99_999,
    currency: 'NGN',
    referenceHash: 'b'.repeat(64),
    createdAt: '2026-12-20T09:00:00.000Z',
    reviewedAt: '2026-12-22T09:00:00.000Z',
  });
  assert.ok(bankEvent);
  assert.equal(bankEvent.expectedAmountMinor, 30_000);
  assert.equal(bankEvent.sourceType, 'bank_transfer');
});

test('3 & 4. Manual PAID key uses live discounted redemption snapshot (₦300 -> 4,500 kobo) with zero transaction reference', () => {
  const promoFixture = {
    id: 'test-promo',
    style: 'newyear',
    name: 'Seasonal Promo',
    shortLabel: 'Seasonal 50%',
    badgeText: '50% OFF',
    bannerTitle: 'Promo',
    bannerSubtitle: '',
    bannerTagline: '',
    discountPercent: 50,
    theme: {} as unknown,
    decorations: {} as unknown,
  } as unknown as Parameters<typeof computeSeasonalPrice>[2];

  const dec31 = computeSeasonalPrice(600, true, promoFixture, Date.parse('2026-12-31T12:00:00.000Z'));
  const promoFixture25 = {
    ...(promoFixture as unknown as Record<string, unknown>),
    discountPercent: 25,
  } as unknown as Parameters<typeof computeSeasonalPrice>[2];
  const jan01 = computeSeasonalPrice(
    600,
    true,
    promoFixture25,
    Date.parse('2027-01-01T12:00:00.000Z')
  );

  assert.equal(dec31.finalPrice, 300);
  assert.equal(jan01.finalPrice, 450);

  const snapshot = {
    basePriceMinor: 60_000,
    discountPercent: 50,
    eligibleAmountMinor: 30_000,
    currency: 'NGN',
    pricingSource: 'mongo_fresh',
    computedAtIso: '2026-12-25T12:00:00.000Z',
    seasonEnabled: true,
    serverTimezone: 'UTC',
  };

  const ev1 = buildPurchaseEventFromLicenseCode('hash_paid_1', {
    saleType: 'paid',
    licenseCodePrefix: 'PHM',
    maskedCode: 'PHM-ABCD-****-WXYZ',
    planId: 'weekly',
    planName: 'Weekly',
    isLifetime: false,
    isCustomDuration: false,
    redeemedBy: 'cust_3',
    redeemedAt: '2026-12-25T12:00:00.000Z',
    redemptionPricing: snapshot,
  });
  const ev2 = buildPurchaseEventFromLicenseCode('hash_paid_1', {
    saleType: 'paid',
    licenseCodePrefix: 'PHM',
    maskedCode: 'PHM-ABCD-****-WXYZ',
    planId: 'weekly',
    planName: 'Weekly',
    isLifetime: false,
    isCustomDuration: false,
    redeemedBy: 'cust_3',
    redeemedAt: '2026-12-25T12:00:00.000Z',
    redemptionPricing: snapshot,
  });

  assert.ok(ev1 && ev2);
  assert.equal(ev1.transactionReferenceHash, null);
  assert.equal(ev1.redemptionPricing?.eligibleAmountMinor, 30_000);
  assert.equal(Math.floor((ev1.redemptionPricing!.eligibleAmountMinor * 15) / 100), 4_500);
  // Retried payload is immutable and identical.
  assert.deepEqual(ev1, ev2);

  // Prefix validation & masking accept both PHM- and FREE-.
  assert.equal(validateLicenseCodeFormat('PHM-ABCD-EFGH-JKLM'), null);
  assert.equal(validateLicenseCodeFormat('FREE-ABCD-EFGH-JKLM'), null);
  assert.equal(maskLicenseCode('FREE-ABCD-EFGH-JKLM'), 'FREE-****-****-JKLM');
  assert.equal(maskLicenseCode('PHM-ABCD-EFGH-JKLM'), 'PHM-****-****-JKLM');
});

test('5. 10-char order paymentIdentifier format and ordpid_ lock key namespacing avoid bank ref collision', () => {
  const seen = new Set<string>();
  for (let i = 0; i < 100; i += 1) {
    const pid = generateOrderPaymentIdentifier();
    assert.match(pid, ORDER_PAYMENT_IDENTIFIER_REGEX);
    assert.doesNotMatch(pid, /[0O1I]/);
    seen.add(pid);
  }
  assert.equal(seen.size, 100);

  const lockA = buildOrderPaymentIdentifierLockKey('AB3CD4EF5G');
  const lockB = buildOrderPaymentIdentifierLockKey('ab3cd4ef5g');
  assert.equal(lockA, lockB);
  assert.ok(lockA.startsWith('ordpid_'));
  assert.notEqual(lockA, buildOrderPaymentIdentifierLockKey('AB3CD4EF5H'));
});

test('6. Non-commissionable FREE-, custom duration, lifetime, legacy, and zero-price items are excluded', () => {
  assert.equal(
    isCommissionablePaidLicenseCode({ saleType: 'free', licenseCodePrefix: 'FREE', planId: 'weekly' }),
    false
  );
  assert.equal(
    isCommissionablePaidLicenseCode(
      { saleType: 'paid', licenseCodePrefix: 'FREE', planId: 'weekly' },
      'FREE-ABCD-EFGH-JKLM'
    ),
    false
  );
  assert.equal(
    isCommissionablePaidLicenseCode({ saleType: 'paid', isCustomDuration: true, planId: 'weekly' }),
    false
  );
  assert.equal(
    isCommissionablePaidLicenseCode({ saleType: 'paid', isLifetime: true, planId: 'lifetime_unlimited' }),
    false
  );
  // Legacy PHM- key without saleType MUST NOT earn commission.
  assert.equal(
    isCommissionablePaidLicenseCode(
      { licenseCodePrefix: 'PHM', maskedCode: 'PHM-OLD1-****-KEY1', planId: 'weekly' },
      'PHM-OLD1-2345-KEY1'
    ),
    false
  );
  assert.equal(
    isEligibleOrderForAffiliate({ planId: 'lifetime_unlimited', planDurationDays: 0, expectedAmount: 15000 }),
    false
  );
  assert.equal(
    isEligibleOrderForAffiliate({ planId: 'weekly', planDurationDays: 7, expectedAmount: 0 }),
    false
  );
  assert.equal(
    isEligiblePaymentSubmissionForAffiliate({ planId: 'weekly', planDurationDays: 7, expectedAmount: null }),
    false
  );
  assert.equal(
    buildPurchaseEventFromLicenseCode('legacy_1', {
      maskedCode: 'PHM-OLD1-****-KEY1',
      planId: 'weekly',
      redeemedBy: 'cust_x',
    }),
    null
  );
});

test('7 & 8. Affiliate API outage keeps event pending without throwing; restart recovery pulls & ACKs cleanly', async () => {
  const { db, store } = createInMemoryFirestore({
    paymentOrders: {
      ord_outage_1: {
        uid: 'cust_out',
        planId: 'weekly',
        planName: 'Weekly',
        planDurationDays: 7,
        expectedAmount: 600,
        originalAmount: 600,
        discountPercent: 0,
        currency: 'NGN',
        paymentIdentifier: 'KL7MN8PQ9R',
        status: 'approved',
        affiliateSyncStatus: 'pending',
        createdAt: '2026-12-20T00:00:00.000Z',
        reviewedAt: '2026-12-21T00:00:00.000Z',
      },
    },
    licenseCodes: {
      hash_restart_1: {
        saleType: 'paid',
        licenseCodePrefix: 'PHM',
        maskedCode: 'PHM-RECO-****-VERY',
        planId: 'monthly',
        planName: 'Monthly',
        isLifetime: false,
        isCustomDuration: false,
        status: 'redeemed',
        redeemedBy: 'cust_out',
        redeemedAt: '2026-12-21T01:00:00.000Z',
        affiliateSyncStatus: 'pending',
        redemptionPricing: {
          basePriceMinor: 120_000,
          discountPercent: 0,
          eligibleAmountMinor: 120_000,
          currency: 'NGN',
          pricingSource: 'mongo_fresh',
          computedAtIso: '2026-12-21T01:00:00.000Z',
        },
      },
    },
  });

  const config = {
    baseUrl: 'https://affiliate.example.test',
    outboundSecret: 'outbound-secret-0123456789',
    inboundSecret: 'inbound-secret-0123456789',
    hashSalt: 'shared-salt-0123456789',
  };

  // Simulated 503 outage on Affiliate API: never marks synced, never throws.
  const ordEvent = buildPurchaseEventFromOrder(
    'ord_outage_1',
    store.get('paymentOrders')!.get('ord_outage_1')!
  )!;
  const outageRes = await emitPurchaseEventAndAck(db, ordEvent, {
    config,
    maxRetries: 1,
    fetchImpl: (async () => new Response('Service Unavailable', { status: 503 })) as typeof fetch,
  });
  assert.equal(outageRes.acked, false);
  assert.equal(store.get('paymentOrders')!.get('ord_outage_1')!.affiliateSyncStatus, 'pending');

  // Simulated restart: reconciler collects both pending events and ACKs them on HTTP 200.
  const pending = await collectPendingAffiliatePurchaseEvents(db, 100);
  assert.equal(pending.length, 2);
  const ackRes = await acknowledgeSyncedAffiliateEvents(
    db,
    pending.map((e) => ({ eventId: e.eventId, sourceType: e.sourceType, sourceId: e.sourceId }))
  );
  assert.equal(ackRes.updated, 2);
  assert.equal(store.get('paymentOrders')!.get('ord_outage_1')!.affiliateSyncStatus, 'synced');
  assert.equal(store.get('licenseCodes')!.get('hash_restart_1')!.affiliateSyncStatus, 'synced');
});

test('9. ACK-gated customer deletion blocks while pending and succeeds once Affiliate API ACKs', async () => {
  const { db, store } = createInMemoryFirestore({
    paymentOrders: {
      ord_del_1: {
        uid: 'cust_del',
        planId: 'weekly',
        planName: 'Weekly',
        planDurationDays: 7,
        expectedAmount: 600,
        currency: 'NGN',
        paymentIdentifier: 'ST2UV3WX4Y',
        status: 'approved',
        affiliateSyncStatus: 'pending',
        createdAt: '2026-12-20T00:00:00.000Z',
        reviewedAt: '2026-12-21T00:00:00.000Z',
      },
    },
  });

  const config = {
    baseUrl: 'https://affiliate.example.test',
    outboundSecret: 'outbound-secret-0123456789',
    inboundSecret: 'inbound-secret-0123456789',
    hashSalt: 'shared-salt-0123456789',
  };

  const blocked = await ensureCustomerAffiliateEventsAckedBeforeDelete(db, 'cust_del', {
    config,
    fetchImpl: (async () => new Response('Down', { status: 503 })) as typeof fetch,
  });
  assert.equal(blocked.ok, false);
  if (!blocked.ok) {
    assert.equal(blocked.pendingCount, 1);
  }
  assert.equal(store.get('paymentOrders')!.get('ord_del_1')!.affiliateSyncStatus, 'pending');

  const allowed = await ensureCustomerAffiliateEventsAckedBeforeDelete(db, 'cust_del', {
    config,
    fetchImpl: (async () =>
      new Response(JSON.stringify({ ok: true, ackEventId: 'evt_opay_order_ord_del_1' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch,
  });
  assert.equal(allowed.ok, true);
  if (allowed.ok) {
    assert.equal(allowed.syncedCount, 1);
  }
  assert.equal(store.get('paymentOrders')!.get('ord_del_1')!.affiliateSyncStatus, 'synced');
});

test('10. Recycle Bin protects paid keys and pending sync keys while cleaning >7d redeemed FREE keys', () => {
  const nowMs = Date.parse('2026-12-25T12:00:00.000Z');
  const tenDaysAgo = new Date(nowMs - 10 * 86_400_000).toISOString();

  assert.equal(
    isJunkLicenseKeyDoc(
      { saleType: 'paid', status: 'redeemed', redeemedBy: 'u1', redeemedAt: tenDaysAgo },
      nowMs
    ),
    false
  );
  assert.equal(
    isJunkLicenseKeyDoc(
      {
        saleType: 'free',
        affiliateSyncStatus: 'pending',
        status: 'redeemed',
        redeemedBy: 'u1',
        redeemedAt: tenDaysAgo,
      },
      nowMs
    ),
    false
  );
  assert.equal(
    isJunkLicenseKeyDoc(
      {
        saleType: 'free',
        affiliateSyncStatus: 'none',
        status: 'redeemed',
        redeemedBy: 'u1',
        redeemedAt: tenDaysAgo,
      },
      nowMs
    ),
    true
  );
});

test('11. HMAC signing, replay rejection, deterministic 4xx non-retry, and salted contact hashing', async () => {
  const secret = 'super-secret-hmac-key-0123456789';
  const rawBody = JSON.stringify({ acks: [] });
  const nowMs = 1_760_000_000_000;
  const headers = buildAffiliateHmacHeaders({
    secret,
    method: 'POST',
    path: '/api/internal/affiliate-sync/ack',
    rawBody,
    nowMs,
  });
  const cache = new PhantomNonceCache();

  const ok = verifyPhantomInboundHmac({
    secret,
    method: 'POST',
    path: '/api/internal/affiliate-sync/ack',
    timestamp: headers['X-Phantom-Timestamp'],
    nonce: headers['X-Phantom-Nonce'],
    signature: headers['X-Phantom-Signature'],
    rawBody,
    nonceCache: cache,
    nowMs,
  });
  assert.equal(ok.valid, true);

  // Replay with same nonce must fail.
  const replay = verifyPhantomInboundHmac({
    secret,
    method: 'POST',
    path: '/api/internal/affiliate-sync/ack',
    timestamp: headers['X-Phantom-Timestamp'],
    nonce: headers['X-Phantom-Nonce'],
    signature: headers['X-Phantom-Signature'],
    rawBody,
    nonceCache: cache,
    nowMs,
  });
  assert.equal(replay.valid, false);

  // Deterministic 4xx must not retry.
  let calls = 0;
  const bad = await signedAffiliatePost(
    '/internal/events/purchase',
    { eventId: 'evt_x' },
    {
      config: {
        baseUrl: 'https://affiliate.example.test',
        outboundSecret: secret,
        inboundSecret: secret,
        hashSalt: 'salt',
      },
      maxRetries: 3,
      fetchImpl: (async () => {
        calls += 1;
        return new Response('Bad Request', { status: 400 });
      }) as typeof fetch,
    }
  );
  assert.equal(bad.ok, false);
  assert.equal(bad.status, 400);
  assert.equal(calls, 1);

  // Salted email/phone hashing normalizes case & formatting.
  assert.equal(
    hashAffiliateEmail(' User@Example.COM ', 'salt-1'),
    hashAffiliateEmail('user@example.com', 'salt-1')
  );
  assert.equal(
    hashAffiliatePhone('+234 801-234-5678', 'salt-1'),
    hashAffiliatePhone('+2348012345678', 'salt-1')
  );
});

test('12. Pre-deletion ACK guard fails closed if database read fails', async () => {
  const failingDb = {
    collection: () => ({
      where: () => ({
        get: async () => {
          throw new Error('simulated transient read outage');
        },
      }),
    }),
  } as unknown as Firestore;

  const result = await ensureCustomerAffiliateEventsAckedBeforeDelete(failingDb, 'cust_err');
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.pendingCount, -1);
    assert.match(result.reason, /unable to verify pending affiliate purchase sync/i);
  }
});
