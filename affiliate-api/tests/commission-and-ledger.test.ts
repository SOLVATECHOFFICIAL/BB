import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sha256Hex } from '../src/crypto.ts';
import { ensureCollectionsAndIndexes, seedAffiliateDefaults } from '../src/db/bootstrap.ts';
import { COLLECTIONS } from '../src/db/schema.ts';
import {
  approveAffiliateApplication,
  resolveManualReviewCommission,
  setAffiliateWithdrawalSuspension,
  updateAffiliateSettings,
} from '../src/services/adminService.ts';
import {
  applyForAffiliateProgram,
  updatePayoutBank,
} from '../src/services/affiliateService.ts';
import {
  finalizeReferralAttribution,
  reserveReferralAttribution,
  verifyPublicReferralCode,
} from '../src/services/attributionService.ts';
import { processPurchaseEvent } from '../src/services/commissionService.ts';
import { runLedgerConservationAudit } from '../src/services/ledgerService.ts';
import {
  markWithdrawalPaid,
  rejectWithdrawal,
  requestWithdrawal,
} from '../src/services/withdrawalService.ts';
import type { AffiliateStatsDoc } from '../src/types.ts';
import { createInMemoryMongoContext } from './helpers/inMemoryMongo.ts';

const SECRET = 'e'.repeat(64);
const SALT = 'f'.repeat(64);
const SUPER_ADMIN = { uid: 'adm_1', email: 'solvatechofficial@gmail.com', role: 'super_admin' as const };

async function setupActiveAffiliateWithCustomer() {
  const mongo = createInMemoryMongoContext();
  await ensureCollectionsAndIndexes(mongo.db);
  await seedAffiliateDefaults(mongo.db, 'solvatechofficial@gmail.com');
  await updateAffiliateSettings(mongo.db, SUPER_ADMIN, { programOpen: true });

  const affUser = {
    uid: 'aff_1',
    email: 'partner@example.com',
    emailVerified: true,
    name: 'Partner One',
  };
  await applyForAffiliateProgram(mongo.db, affUser, { displayName: 'Partner One' });
  const approved = await approveAffiliateApplication(mongo, affUser.uid, SUPER_ADMIN);
  await updatePayoutBank(mongo.db, affUser, {
    bankName: 'OPay',
    bankCode: '999992',
    accountNumber: '8012345678',
    accountName: 'Partner One',
  });

  const verified = await verifyPublicReferralCode(mongo.db, SECRET, approved.referralCode);
  assert.equal(verified.valid, true);
  if (!verified.valid) throw new Error('expected valid referral');

  const reserved = await reserveReferralAttribution(mongo, {
    referralTokenSecret: SECRET,
    hashSalt: SALT,
    confirmationToken: verified.confirmationToken,
    email: 'buyer@example.com',
    phone: '+2348099990001',
  });

  const finalized = await finalizeReferralAttribution(mongo, {
    reservationId: reserved.reservationId,
    customerUid: 'cust_1',
    email: 'buyer@example.com',
    phone: '+2348099990001',
    hashSalt: SALT,
  });
  assert.equal(finalized.outcome, 'attributed');

  return { mongo, affUser, approved, customerUid: 'cust_1' };
}

test('Exact 15% commission rules: OPay order, bank transfer, manual PAID key, zero-commission gates, and duplicate locks', async () => {
  const { mongo, customerUid } = await setupActiveAffiliateWithCustomer();

  // 1. OPay order uses saved order-time expectedAmountMinor (₦2,000 discounted from ₦2,500 -> 15% = ₦300 = 30,000 kobo)
  const opay = await processPurchaseEvent(mongo, {
    eventId: 'ev_opay_1',
    sourceType: 'opay_order',
    sourceId: 'ord_1',
    customerUid,
    planId: 'plan_30d',
    planName: '30 Days',
    expectedAmountMinor: 200_000,
    originalAmountMinor: 250_000,
    discountPercent: 20,
    orderPaymentIdentifier: 'AB23CD45EF',
    transactionReferenceHash: sha256Hex('OPAYREF111'),
    sourceOccurredAtIso: new Date().toISOString(),
  });
  assert.equal(opay.outcome, 'commission_created');
  assert.equal(opay.commissionAmountMinor, 30_000);

  // Duplicate event replay -> 0 new commission
  const opayReplay = await processPurchaseEvent(mongo, {
    eventId: 'ev_opay_1',
    sourceType: 'opay_order',
    sourceId: 'ord_1',
    customerUid,
    planId: 'plan_30d',
    planName: '30 Days',
    expectedAmountMinor: 200_000,
    sourceOccurredAtIso: new Date().toISOString(),
  });
  assert.equal(opayReplay.outcome, 'duplicate_event');
  assert.equal(opayReplay.commissionAmountMinor, 0);

  // Cross-channel duplicate transactionReferenceHash (bank transfer reusing OPAYREF111) -> blocked
  const dupTxRef = await processPurchaseEvent(mongo, {
    eventId: 'ev_bank_dup_ref',
    sourceType: 'bank_transfer',
    sourceId: 'pay_dup_1',
    customerUid,
    planId: 'plan_30d',
    planName: '30 Days',
    expectedAmountMinor: 300_000,
    transactionReferenceHash: sha256Hex('OPAYREF111'),
    sourceOccurredAtIso: new Date().toISOString(),
  });
  assert.equal(dupTxRef.outcome, 'duplicate_transaction_reference');
  assert.equal(dupTxRef.commissionAmountMinor, 0);

  // Duplicate 10-char orderPaymentIdentifier on different orderId -> blocked
  const dupOrderId = await processPurchaseEvent(mongo, {
    eventId: 'ev_opay_dup_pid',
    sourceType: 'opay_order',
    sourceId: 'ord_2',
    customerUid,
    planId: 'plan_30d',
    planName: '30 Days',
    expectedAmountMinor: 300_000,
    orderPaymentIdentifier: 'AB23CD45EF',
    sourceOccurredAtIso: new Date().toISOString(),
  });
  assert.equal(dupOrderId.outcome, 'duplicate_payment_identifier');
  assert.equal(dupOrderId.commissionAmountMinor, 0);

  // 2. Manual PAID license key with NO transaction reference: uses immutable redemptionPricing snapshot (₦2,400 -> ₦360)
  const paidKey = await processPurchaseEvent(mongo, {
    eventId: 'ev_key_paid_1',
    sourceType: 'paid_license_key',
    sourceId: 'hash_paid_key_1',
    customerUid,
    planId: 'plan_30d',
    planName: '30 Days',
    saleType: 'paid',
    licenseCodePrefix: 'PHM',
    redemptionPricing: {
      basePriceMinor: 300_000,
      discountPercent: 20,
      eligibleAmountMinor: 240_000,
      currency: 'NGN',
      pricingSource: 'direct_tx_plan_doc',
      computedAtIso: new Date().toISOString(),
    },
    sourceOccurredAtIso: new Date().toISOString(),
  });
  assert.equal(paidKey.outcome, 'commission_created');
  assert.equal(paidKey.commissionAmountMinor, 36_000);

  // 3. Second manual PAID key with NO transaction ref succeeds (sparse unique index ignores omitted ref)
  const paidKey2 = await processPurchaseEvent(mongo, {
    eventId: 'ev_key_paid_2',
    sourceType: 'paid_license_key',
    sourceId: 'hash_paid_key_2',
    customerUid,
    planId: 'plan_30d',
    planName: '30 Days',
    saleType: 'paid',
    licenseCodePrefix: 'PHM',
    redemptionPricing: {
      basePriceMinor: 200_000,
      discountPercent: 0,
      eligibleAmountMinor: 200_000,
      currency: 'NGN',
      pricingSource: 'direct_tx_plan_doc',
      computedAtIso: new Date().toISOString(),
    },
    sourceOccurredAtIso: new Date().toISOString(),
  });
  assert.equal(paidKey2.outcome, 'commission_created');
  assert.equal(paidKey2.commissionAmountMinor, 30_000);

  // 4. Zero-commission gates: FREE- prefix, missing saleType (legacy), customDuration, lifetime
  const freePrefix = await processPurchaseEvent(mongo, {
    eventId: 'ev_free_1',
    sourceType: 'paid_license_key',
    sourceId: 'hash_free_1',
    customerUid,
    planId: 'plan_30d',
    planName: '30 Days',
    saleType: 'paid',
    licenseCodePrefix: 'FREE',
    redemptionPricing: {
      basePriceMinor: 200_000,
      discountPercent: 0,
      eligibleAmountMinor: 200_000,
      currency: 'NGN',
      pricingSource: 'direct_tx_plan_doc',
      computedAtIso: new Date().toISOString(),
    },
    sourceOccurredAtIso: new Date().toISOString(),
  });
  assert.equal(freePrefix.outcome, 'ignored_ineligible');

  const legacyKey = await processPurchaseEvent(mongo, {
    eventId: 'ev_legacy_1',
    sourceType: 'paid_license_key',
    sourceId: 'hash_legacy_1',
    customerUid,
    planId: 'plan_30d',
    planName: '30 Days',
    saleType: null,
    sourceOccurredAtIso: new Date().toISOString(),
  });
  assert.equal(legacyKey.outcome, 'ignored_ineligible');

  const customDur = await processPurchaseEvent(mongo, {
    eventId: 'ev_custom_1',
    sourceType: 'paid_license_key',
    sourceId: 'hash_custom_1',
    customerUid,
    planId: 'plan_30d',
    planName: 'Custom',
    saleType: 'paid',
    isCustomDuration: true,
    sourceOccurredAtIso: new Date().toISOString(),
  });
  assert.equal(customDur.outcome, 'ignored_ineligible');

  const lifetime = await processPurchaseEvent(mongo, {
    eventId: 'ev_life_1',
    sourceType: 'opay_order',
    sourceId: 'ord_life',
    customerUid,
    planId: 'lifetime_unlimited',
    planName: 'Unlimited',
    isLifetime: true,
    expectedAmountMinor: 1_000_000,
    sourceOccurredAtIso: new Date().toISOString(),
  });
  assert.equal(lifetime.outcome, 'ignored_ineligible');

  // 5. Missing redemption pricing routes to needs_manual_review, resolved by admin
  const missingPrice = await processPurchaseEvent(mongo, {
    eventId: 'ev_review_1',
    sourceType: 'paid_license_key',
    sourceId: 'hash_review_1',
    customerUid,
    planId: 'deleted_plan',
    planName: 'Deleted Plan',
    saleType: 'paid',
    redemptionPricing: {
      basePriceMinor: 0,
      discountPercent: 0,
      eligibleAmountMinor: 0,
      currency: 'NGN',
      pricingSource: 'missing',
      computedAtIso: new Date().toISOString(),
      needsManualReview: true,
    },
    sourceOccurredAtIso: new Date().toISOString(),
  });
  assert.equal(missingPrice.outcome, 'needs_manual_review');
  assert.ok(missingPrice.commissionId);

  const resolved = await resolveManualReviewCommission(mongo, missingPrice.commissionId!, SUPER_ADMIN, {
    eligibleAmountMinor: 100_000, // ₦1,000 -> ₦150 = 15,000 kobo
    note: 'Confirmed original tier price from audit log.',
  });
  assert.equal(resolved.commissionAmountMinor, 15_000);

  // Final total earned: 30,000 + 36,000 + 30,000 + 15,000 = 111,000 kobo (₦1,110)
  const audit = await runLedgerConservationAudit(mongo.db);
  assert.equal(audit.allValid, true);
  assert.equal(audit.totals.totalEarnedMinor, 111_000);
  assert.equal(audit.totals.availableBalanceMinor, 111_000);
  assert.equal(audit.totals.conservationDeltaMinor, 0);

  await mongo.close();
});

test('Concurrent withdrawals cannot double-spend; dual-bucket ledger invariants hold through paid and reject', async () => {
  const { mongo, affUser, customerUid } = await setupActiveAffiliateWithCustomer();

  // Credit exactly ₦5,000 commission (on ₦33,333.33 -> 3,333,333 kobo -> 500,000 kobo)
  await processPurchaseEvent(mongo, {
    eventId: 'ev_seed_5k',
    sourceType: 'bank_transfer',
    sourceId: 'pay_seed_1',
    customerUid,
    planId: 'plan_365d',
    planName: 'Yearly',
    expectedAmountMinor: 3_333_333,
    transactionReferenceHash: sha256Hex('BANKREF5K'),
    sourceOccurredAtIso: new Date().toISOString(),
  });

  // Fire 5 simultaneous ₦5,000 withdrawal requests -> EXACTLY 1 succeeds
  const attempts = await Promise.allSettled(
    Array.from({ length: 5 }, () =>
      requestWithdrawal(mongo, { affiliateUid: affUser.uid, amountMinor: 500_000 })
    )
  );
  const succeeded = attempts.filter((a) => a.status === 'fulfilled');
  const failed = attempts.filter((a) => a.status === 'rejected');
  assert.equal(succeeded.length, 1);
  assert.equal(failed.length, 4);

  const firstWdr = (succeeded[0] as PromiseFulfilledResult<{ _id: string }>).value;

  let stats = await mongo.db.collection<AffiliateStatsDoc>(COLLECTIONS.affiliateStats).findOne({ _id: affUser.uid });
  assert.equal(stats?.availableBalanceMinor, 0);
  assert.equal(stats?.reservedBalanceMinor, 500_000);

  // Reject returns reserved -> available
  await rejectWithdrawal(mongo, {
    withdrawalId: firstWdr._id,
    reason: 'Account name mismatch',
    actorUid: SUPER_ADMIN.uid,
    actorRole: SUPER_ADMIN.role,
  });

  stats = await mongo.db.collection<AffiliateStatsDoc>(COLLECTIONS.affiliateStats).findOne({ _id: affUser.uid });
  assert.equal(stats?.availableBalanceMinor, 500_000);
  assert.equal(stats?.reservedBalanceMinor, 0);

  // Request again and suspend withdrawals BEFORE admin marks paid
  const secondWdr = await requestWithdrawal(mongo, { affiliateUid: affUser.uid, amountMinor: 500_000 });
  await setAffiliateWithdrawalSuspension(mongo.db, affUser.uid, SUPER_ADMIN, {
    suspended: true,
    reason: 'Review requested',
  });

  // New withdrawal blocked while suspended
  await assert.rejects(() =>
    requestWithdrawal(mongo, { affiliateUid: affUser.uid, amountMinor: 500_000 })
  );

  // Qualifying commission STILL credits even while withdrawalSuspended is true!
  const whileSuspended = await processPurchaseEvent(mongo, {
    eventId: 'ev_while_susp',
    sourceType: 'paid_license_key',
    sourceId: 'hash_susp_1',
    customerUid,
    planId: 'plan_30d',
    planName: '30 Days',
    saleType: 'paid',
    redemptionPricing: {
      basePriceMinor: 200_000,
      discountPercent: 0,
      eligibleAmountMinor: 200_000,
      currency: 'NGN',
      pricingSource: 'direct_tx_plan_doc',
      computedAtIso: new Date().toISOString(),
    },
    sourceOccurredAtIso: new Date().toISOString(),
  });
  assert.equal(whileSuspended.commissionAmountMinor, 30_000);

  // Pending withdrawal cannot be marked paid without payoutReference
  await assert.rejects(() =>
    markWithdrawalPaid(mongo, {
      withdrawalId: secondWdr._id,
      payoutReference: '',
      actorUid: SUPER_ADMIN.uid,
      actorRole: SUPER_ADMIN.role,
    })
  );

  // Marking pending withdrawal paid succeeds even while suspended
  await markWithdrawalPaid(mongo, {
    withdrawalId: secondWdr._id,
    payoutReference: 'NIP-2026-000123',
    actorUid: SUPER_ADMIN.uid,
    actorRole: SUPER_ADMIN.role,
  });

  // Verify ALL 5 dual-bucket ledger invariants hold exactly
  const audit = await runLedgerConservationAudit(mongo.db);
  assert.equal(audit.allValid, true);
  assert.deepEqual(audit.mismatches, []);
  assert.equal(audit.totals.totalEarnedMinor, 530_000);
  assert.equal(audit.totals.availableBalanceMinor, 30_000);
  assert.equal(audit.totals.reservedBalanceMinor, 0);
  assert.equal(audit.totals.totalWithdrawnMinor, 500_000);
  assert.equal(audit.totals.conservationDeltaMinor, 0);

  // Verify optimized overview aggregation, page-scoped affiliate list, and masked referral lookup
  const { getAdminOverview, listAffiliatesForAdmin } = await import('../src/services/adminService.ts');
  const { listAffiliateReferrals } = await import('../src/services/affiliateService.ts');

  const overview = await getAdminOverview(mongo.db);
  assert.equal(overview.affiliates.total, 1);
  assert.equal(overview.affiliates.active, 1);
  assert.equal(overview.affiliates.withdrawalSuspended, 1);
  assert.equal(overview.liability.totalEarnedMinor, 530_000);
  assert.equal(overview.liability.totalAvailableMinor, 30_000);
  assert.equal(overview.liability.totalReservedMinor, 0);
  assert.equal(overview.liability.totalWithdrawnMinor, 500_000);
  assert.equal(overview.liability.outstandingMinor, 30_000);
  assert.equal(overview.withdrawals.paid, 1);
  assert.equal(overview.withdrawals.rejected, 1);

  const pageList = await listAffiliatesForAdmin(mongo.db, { status: 'active', limit: 10, skip: 0 });
  assert.equal(pageList.items.length, 1);
  assert.equal(pageList.items[0].stats?.availableBalanceMinor, 30_000);

  const refs = await listAffiliateReferrals(mongo.db, affUser.uid, { limit: 10, skip: 0 });
  assert.equal(refs.items.length, 1);
  assert.equal(refs.items[0].converted, true);
  assert.match(refs.items[0].reference, /^CUST-/);

  await mongo.close();
});
