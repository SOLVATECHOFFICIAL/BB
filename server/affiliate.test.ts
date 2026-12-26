import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import express from 'express';
import type { ClientSession, Db } from 'mongodb';
import {
  AFFILIATE_COLLECTIONS,
  createInProcessAffiliateHandler,
  mountAffiliateRoutes,
  runInProcessReconciliationCycle,
  seedAffiliateDefaults,
  type AffiliateModuleConfig,
  type AffiliateMongoContext,
} from './affiliate/index.ts';
import {
  approveAffiliateApplication,
  deleteAffiliateCompletely,
  rejectAffiliateApplication,
  removeAffiliateAdmin,
  setAffiliateWithdrawalSuspension,
  updateAffiliateSettings,
  upsertAffiliateAdmin,
} from './affiliate/adminService.ts';
import {
  applyForAffiliateProgram,
  getAffiliateMe,
  listAffiliateCommissions,
  listAffiliateLedger,
  listAffiliateReferrals,
  listAffiliateWithdrawals,
  updatePayoutBank,
} from './affiliate/affiliateService.ts';
import { verifyPublicReferralCode } from './affiliate/attributionService.ts';
import { resolveAffiliateAdmin } from './affiliate/auth.ts';
import {
  calculateCommissionMinor,
  processPurchaseEvent,
} from './affiliate/commissionService.ts';
import { runLedgerConservationAudit } from './affiliate/ledgerService.ts';
import {
  markWithdrawalPaid,
  markWithdrawalProcessing,
  rejectWithdrawal,
  requestWithdrawal,
} from './affiliate/withdrawalService.ts';
import { normalizeEmailForIdentity } from './affiliate/crypto.ts';
import {
  buildPurchaseEventFromLicenseCode,
  checkAffiliateAllowsCustomerDeletion,
  emitPurchaseEventAndAck,
  finalizeReferralWithAffiliate,
  hashAffiliateEmail,
  hashAffiliatePhone,
  isEligibleOrderForAffiliate,
  notifyAffiliatePaidLicensesRevoked,
  registerInProcessAffiliateHandler,
  releaseReferralWithAffiliate,
  reserveReferralWithAffiliate,
  sha256Hex,
} from './affiliateEventClient.ts';
import { AffiliateHttpError, type AffiliateProfileDoc } from './affiliate/types.ts';

type Doc = { _id: string; [key: string]: any };

function matchesFilter(doc: Doc, filter: Record<string, any>): boolean {
  for (const [key, cond] of Object.entries(filter)) {
    if (key === '$or' && Array.isArray(cond)) {
      if (!cond.some((sub) => matchesFilter(doc, sub))) return false;
      continue;
    }
    const val = doc[key];
    if (cond && typeof cond === 'object' && !(cond instanceof Date) && !Array.isArray(cond)) {
      if ('$gte' in cond && !(typeof val === 'number' && val >= cond.$gte)) return false;
      if ('$ne' in cond && val === cond.$ne) return false;
      if ('$in' in cond && !Array.isArray(cond.$in)) return false;
      if ('$in' in cond && !(cond.$in as unknown[]).includes(val)) return false;
    } else if (val !== cond) {
      return false;
    }
  }
  return true;
}

function cloneDoc<T>(val: T): T {
  if (val instanceof Date) return new Date(val.getTime()) as unknown as T;
  if (Array.isArray(val)) return val.map(cloneDoc) as unknown as T;
  if (val && typeof val === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val)) out[k] = cloneDoc(v);
    return out as T;
  }
  return val;
}

function applyUpdate(doc: Doc, update: Doc): void {
  if (update.$set) {
    for (const [k, v] of Object.entries(update.$set)) {
      if (k.includes('.')) {
        const parts = k.split('.');
        let cursor: Record<string, any> = doc;
        for (let i = 0; i < parts.length - 1; i += 1) {
          const part = parts[i];
          if (!cursor[part] || typeof cursor[part] !== 'object') {
            cursor[part] = {};
          }
          cursor = cursor[part];
        }
        cursor[parts[parts.length - 1]] = cloneDoc(v);
      } else {
        doc[k] = cloneDoc(v);
      }
    }
  }
  if (update.$inc) {
    for (const [k, v] of Object.entries(update.$inc)) {
      doc[k] = (Number(doc[k]) || 0) + Number(v);
    }
  }
}

function createInMemoryMongoContext(dbName = 'phantom_sessions'): {
  mongo: AffiliateMongoContext;
  store: Map<string, Doc[]>;
} {
  const store = new Map<string, Doc[]>();
  const getCol = (name: string): Doc[] => {
    let list = store.get(name);
    if (!list) {
      list = [];
      store.set(name, list);
    }
    return list;
  };

  let txChain = Promise.resolve();

  const checkUnique = (name: string, doc: Doc, existingId?: string) => {
    const list = getCol(name);
    const other = (fn: (d: Doc) => boolean) => list.some((d) => d._id !== existingId && fn(d));
    if (other((d) => d._id === doc._id)) {
      throw Object.assign(new Error('E11000 duplicate key _id'), { code: 11000 });
    }
    if (name === AFFILIATE_COLLECTIONS.affiliateProfiles && 'referralCode' in doc) {
      if (other((d) => 'referralCode' in d && d.referralCode === doc.referralCode)) {
        throw Object.assign(new Error('E11000 duplicate key referralCode'), { code: 11000 });
      }
    }
    if (name === AFFILIATE_COLLECTIONS.withdrawals && 'payoutReference' in doc) {
      if (other((d) => 'payoutReference' in d && d.payoutReference === doc.payoutReference)) {
        throw Object.assign(new Error('E11000 duplicate key payoutReference'), { code: 11000 });
      }
    }
    if (name === AFFILIATE_COLLECTIONS.referralReservations && doc.tokenHash) {
      if (other((d) => d.tokenHash === doc.tokenHash)) {
        throw Object.assign(new Error('E11000 duplicate key tokenHash'), { code: 11000 });
      }
    }
    if (name === AFFILIATE_COLLECTIONS.processedEvents) {
      if (other((d) => d.sourceType === doc.sourceType && d.sourceId === doc.sourceId)) {
        throw Object.assign(new Error('E11000 duplicate key sourceType+sourceId'), { code: 11000 });
      }
    }
    if (name === AFFILIATE_COLLECTIONS.commissions) {
      if (other((d) => d.idempotencyKey === doc.idempotencyKey)) {
        throw Object.assign(new Error('E11000 duplicate key idempotencyKey'), { code: 11000 });
      }
      if (doc.orderPaymentIdentifier && other((d) => d.orderPaymentIdentifier === doc.orderPaymentIdentifier)) {
        throw Object.assign(new Error('E11000 duplicate key orderPaymentIdentifier'), { code: 11000 });
      }
      if (doc.transactionReferenceHash && other((d) => d.transactionReferenceHash === doc.transactionReferenceHash)) {
        throw Object.assign(new Error('E11000 duplicate key transactionReferenceHash'), { code: 11000 });
      }
    }
    if (name === AFFILIATE_COLLECTIONS.affiliateAdmins && doc.email) {
      if (other((d) => d.email === doc.email)) {
        throw Object.assign(new Error('E11000 duplicate key email'), { code: 11000 });
      }
    }
  };

  const makeCursor = (docs: Doc[]) => {
    let items = docs.map(cloneDoc);
    const cursor = {
      sort(spec: Record<string, 1 | -1>) {
        const entries = Object.entries(spec);
        items.sort((a, b) => {
          for (const [k, dir] of entries) {
            const av = a[k] instanceof Date ? a[k].getTime() : a[k];
            const bv = b[k] instanceof Date ? b[k].getTime() : b[k];
            if (av < bv) return -1 * dir;
            if (av > bv) return 1 * dir;
          }
          return 0;
        });
        return cursor;
      },
      skip(n: number) {
        items = items.slice(n);
        return cursor;
      },
      limit(n: number) {
        items = items.slice(0, n);
        return cursor;
      },
      async toArray() {
        return items;
      },
    };
    return cursor;
  };

  const db = {
    databaseName: dbName,
    collection(name: string) {
      return {
        async findOne(filter: Doc) {
          const found = getCol(name).find((d) => matchesFilter(d, filter));
          return found ? cloneDoc(found) : null;
        },
        find(filter: Record<string, any> = {}) {
          const matched = getCol(name).filter((d) => matchesFilter(d, filter));
          return makeCursor(matched);
        },
        async countDocuments(filter: Record<string, any> = {}) {
          return getCol(name).filter((d) => matchesFilter(d, filter)).length;
        },
        aggregate(pipeline: Array<Record<string, any>> = []) {
          const rows = getCol(name);
          return {
            async toArray() {
              const facetStage = pipeline.find((s) => s && '$facet' in s)?.$facet as
                | Record<string, Array<Record<string, any>>>
                | undefined;
              if (facetStage) {
                const out: Record<string, any[]> = {};
                for (const [key, subPipeline] of Object.entries(facetStage)) {
                  const matchStage = subPipeline.find((s) => s && '$match' in s)?.$match as
                    | Doc
                    | undefined;
                  const filtered = matchStage
                    ? rows.filter((d) => matchesFilter(d, matchStage))
                    : rows;
                  const hasCount = subPipeline.some((s) => s && '$count' in s);
                  out[key] = hasCount ? (filtered.length > 0 ? [{ n: filtered.length }] : []) : filtered;
                }
                return [out];
              }
              const groupStage = pipeline.find((s) => s && '$group' in s)?.$group as
                | Record<string, any>
                | undefined;
              if (groupStage && typeof groupStage._id === 'string' && groupStage._id.startsWith('$')) {
                const groupField = groupStage._id.slice(1);
                const buckets = new Map<string, Record<string, any>>();
                for (const row of rows) {
                  const key = String(row[groupField] ?? '');
                  let acc = buckets.get(key);
                  if (!acc) {
                    acc = { _id: key };
                    for (const [field, expr] of Object.entries(groupStage)) {
                      if (field === '_id') continue;
                      if (expr && typeof expr === 'object' && '$sum' in expr) acc[field] = 0;
                    }
                    buckets.set(key, acc);
                  }
                  for (const [field, expr] of Object.entries(groupStage)) {
                    if (field === '_id') continue;
                    if (expr && typeof expr === 'object' && typeof expr.$sum === 'string' && expr.$sum.startsWith('$')) {
                      acc[field] += Number(row[expr.$sum.slice(1)] ?? 0);
                    }
                  }
                }
                return Array.from(buckets.values());
              }
              if (rows.length === 0) return [];
              return [
                {
                  _id: null,
                  totalEarnedMinor: rows.reduce((s, r) => s + (r.totalEarnedMinor || 0), 0),
                  totalAvailableMinor: rows.reduce((s, r) => s + (r.availableBalanceMinor || 0), 0),
                  totalReservedMinor: rows.reduce((s, r) => s + (r.reservedBalanceMinor || 0), 0),
                  totalWithdrawnMinor: rows.reduce((s, r) => s + (r.totalWithdrawnMinor || 0), 0),
                },
              ];
            },
          };
        },
        async insertOne(doc: Doc) {
          const copy = cloneDoc(doc);
          checkUnique(name, copy);
          getCol(name).push(copy);
          return { acknowledged: true, insertedId: copy._id };
        },
        async updateOne(filter: Doc, update: Doc, opts?: { upsert?: boolean }) {
          const list = getCol(name);
          const idx = list.findIndex((d) => matchesFilter(d, filter));
          if (idx === -1) {
            if (opts?.upsert) {
              const base: Doc = { ...cloneDoc(update.$setOnInsert ?? {}) };
              if (!base._id && typeof filter._id === 'string') base._id = filter._id;
              applyUpdate(base, update);
              checkUnique(name, base);
              list.push(base);
              return { matchedCount: 0, modifiedCount: 0, upsertedCount: 1 };
            }
            return { matchedCount: 0, modifiedCount: 0, upsertedCount: 0 };
          }
          const next = cloneDoc(list[idx]);
          applyUpdate(next, update);
          checkUnique(name, next, list[idx]._id);
          list[idx] = next;
          return { matchedCount: 1, modifiedCount: 1, upsertedCount: 0 };
        },
        async deleteOne(filter: Doc) {
          const list = getCol(name);
          const idx = list.findIndex((d) => matchesFilter(d, filter));
          if (idx === -1) return { deletedCount: 0 };
          list.splice(idx, 1);
          return { deletedCount: 1 };
        },
        async deleteMany(filter: Doc) {
          const list = getCol(name);
          const before = list.length;
          const kept = list.filter((d) => !matchesFilter(d, filter));
          list.length = 0;
          list.push(...kept);
          return { deletedCount: before - kept.length };
        },
      };
    },
  } as unknown as Db;

  const mongo: AffiliateMongoContext = {
    db,
    async runInTransaction<T>(fn: (session: ClientSession) => Promise<T>): Promise<T> {
      let release!: () => void;
      const prev = txChain;
      txChain = new Promise<void>((resolve) => {
        release = resolve;
      });
      await prev;
      const snapshot = new Map<string, Doc[]>();
      for (const [k, v] of store.entries()) snapshot.set(k, cloneDoc(v));
      try {
        return await fn({} as ClientSession);
      } catch (err) {
        store.clear();
        for (const [k, v] of snapshot.entries()) store.set(k, v);
        throw err;
      } finally {
        release();
      }
    },
  };

  return { mongo, store };
}

const TEST_CONFIG: AffiliateModuleConfig = {
  isProduction: false,
  superAdminEmail: 'solvatechofficial@gmail.com',
  referralTokenSecret: 'test_referral_token_secret_0123456789abcdef',
  hashSalt: 'test_affiliate_hash_salt_0123456789abcdef',
  secretsReady: true,
  missingSecrets: [],
  reconcileEnabled: false,
  reconcileIntervalMs: 600_000,
};

test('all 12 affiliate collections use affiliate_ prefix and default to programOpen=false', async () => {
  const names = Object.values(AFFILIATE_COLLECTIONS);
  assert.equal(names.length, 12);
  assert.equal(new Set(names).size, 12);
  for (const name of names) {
    assert.ok(name.startsWith('affiliate_'), `Expected affiliate_ prefix on ${name}`);
    assert.ok(!name.includes('phantom_affiliate'));
  }

  const { mongo } = createInMemoryMongoContext('phantom_sessions');
  assert.equal(mongo.db.databaseName, 'phantom_sessions');

  await seedAffiliateDefaults(mongo.db, TEST_CONFIG.superAdminEmail);
  const settings = await mongo.db
    .collection<Doc>(AFFILIATE_COLLECTIONS.affiliateSettings)
    .findOne({ _id: 'global' });
  assert.ok(settings);
  assert.equal(settings.programOpen, false);
  assert.equal(settings.commissionRateBps, 1500);

  const superDoc = await mongo.db
    .collection(AFFILIATE_COLLECTIONS.affiliateAdmins)
    .findOne({ email: TEST_CONFIG.superAdminEmail });
  assert.ok(superDoc);
  assert.equal(superDoc.role, 'super_admin');
  assert.ok(String(superDoc._id).startsWith('bootstrap:'));
});

test('in-process lifecycle: programOpen gate, reserve/finalize/release, commissions, exclusions, withdrawals, and ledger conservation', async () => {
  const { mongo } = createInMemoryMongoContext('phantom_sessions');
  await seedAffiliateDefaults(mongo.db, TEST_CONFIG.superAdminEmail);

  registerInProcessAffiliateHandler(
    createInProcessAffiliateHandler(() => mongo, TEST_CONFIG)
  );

  try {
    const superAdmin = await resolveAffiliateAdmin(
      mongo.db,
      {
        uid: 'uid_super',
        email: TEST_CONFIG.superAdminEmail,
        emailVerified: true,
        name: 'Owner',
      },
      TEST_CONFIG.superAdminEmail
    );
    assert.ok(superAdmin);
    assert.equal(superAdmin.uid, 'uid_super');
    assert.equal(superAdmin.role, 'super_admin');

    const affUser = {
      uid: 'uid_aff_1',
      email: 'partner@example.com',
      emailVerified: true,
      name: 'Partner One',
    };

    // Applications MUST be blocked while programOpen=false
    await assert.rejects(
      () => applyForAffiliateProgram(mongo.db, affUser, { displayName: 'Partner One' }),
      (err: unknown) => err instanceof AffiliateHttpError && err.code === 'PROGRAM_CLOSED'
    );

    // Super admin opens program explicitly for test
    await updateAffiliateSettings(mongo.db, superAdmin, { programOpen: true });

    const applied = await applyForAffiliateProgram(mongo.db, affUser, {
      displayName: 'Partner One',
    });
    assert.equal(applied.status, 'pending');

    const approved = await approveAffiliateApplication(mongo, affUser.uid, superAdmin);
    assert.equal(approved.status, 'active');
    assert.ok(approved.referralCode);

    // Public referral code verification returns token with zero PII
    const verified = await verifyPublicReferralCode(
      mongo.db,
      TEST_CONFIG.referralTokenSecret,
      approved.referralCode
    );
    assert.equal(verified.valid, true);
    if (!verified.valid) return;

    // In-process reserve -> release path
    const tempReserve = await reserveReferralWithAffiliate({
      confirmationToken: verified.confirmationToken,
      email: 'temp@example.com',
      phone: '+2348000000001',
    });
    assert.equal(tempReserve.ok, true);
    if (tempReserve.ok) {
      await releaseReferralWithAffiliate({
        reservationId: tempReserve.reservationId,
        reason: 'test_release',
      });
    }

    // Fresh token -> reserve -> finalize in-process
    const verified2 = await verifyPublicReferralCode(
      mongo.db,
      TEST_CONFIG.referralTokenSecret,
      approved.referralCode
    );
    assert.equal(verified2.valid, true);
    if (!verified2.valid) return;

    const reserved = await reserveReferralWithAffiliate({
      confirmationToken: verified2.confirmationToken,
      email: 'buyer@example.com',
      phone: '+2348011112222',
    });
    assert.equal(reserved.ok, true);
    if (!reserved.ok) return;

    const finalized = await finalizeReferralWithAffiliate({
      reservationId: reserved.reservationId,
      customerUid: 'uid_buyer_1',
      email: 'buyer@example.com',
      phone: '+2348011112222',
      finalizedVia: 'inline',
    });
    assert.equal(finalized, true);

    // 1. Automatic OPay order: ₦10,000 order-time price -> 15% = ₦1,500
    const syncedWrites: Array<{ col: string; id: string; data: Record<string, unknown> }> = [];
    const fakeFirestore = {
      collection(col: string) {
        return {
          doc(id: string) {
            return {
              async update(data: Record<string, unknown>) {
                syncedWrites.push({ col, id, data });
              },
              async set(data: Record<string, unknown>) {
                syncedWrites.push({ col, id, data });
              },
            };
          },
        };
      },
    } as unknown as import('firebase-admin/firestore').Firestore;

    const opayAck = await emitPurchaseEventAndAck(fakeFirestore, {
      eventId: 'evt_opay_1',
      sourceType: 'opay_order',
      sourceId: 'ord_1',
      customerUid: 'uid_buyer_1',
      planId: 'plan_30d',
      planName: '30 Days',
      currency: 'NGN',
      expectedAmountMinor: 1_000_000,
      originalAmountMinor: 1_000_000,
      discountPercent: 0,
      orderPaymentIdentifier: 'AB12CD34EF',
      transactionReferenceHash: sha256Hex('TX-OPAY-001'),
      sourceOccurredAtIso: new Date().toISOString(),
    });
    assert.equal(opayAck.acked, true);
    assert.equal(syncedWrites.length, 1);
    assert.equal(syncedWrites[0].col, 'paymentOrders');
    assert.equal(syncedWrites[0].id, 'ord_1');
    assert.equal(syncedWrites[0].data.affiliateSyncStatus, 'synced');

    // Duplicate payment identifier MUST NOT double-credit
    const dupPid = await processPurchaseEvent(mongo, {
      eventId: 'evt_opay_dup_pid',
      sourceType: 'opay_order',
      sourceId: 'ord_2',
      customerUid: 'uid_buyer_1',
      planId: 'plan_30d',
      planName: '30 Days',
      currency: 'NGN',
      expectedAmountMinor: 1_000_000,
      orderPaymentIdentifier: 'AB12CD34EF',
      sourceOccurredAtIso: new Date().toISOString(),
    });
    assert.equal(dupPid.outcome, 'duplicate_payment_identifier');

    // 2. Bank transfer approval: ₦20,000 -> 15% = ₦3,000
    const bankRes = await processPurchaseEvent(mongo, {
      eventId: 'evt_bank_1',
      sourceType: 'bank_transfer',
      sourceId: 'sub_1',
      customerUid: 'uid_buyer_1',
      planId: 'plan_60d',
      planName: '60 Days',
      currency: 'NGN',
      expectedAmountMinor: 2_000_000,
      originalAmountMinor: 2_000_000,
      transactionReferenceHash: sha256Hex('BANK-REF-001'),
      sourceOccurredAtIso: new Date().toISOString(),
    });
    assert.equal(bankRes.outcome, 'commission_created');
    assert.equal(bankRes.commissionAmountMinor, 300_000);

    // 3. Manual PAID license key redemption with live 50% seasonal discount: ₦10,000 -> ₦5,000 -> ₦750
    const keyRes = await processPurchaseEvent(mongo, {
      eventId: 'evt_key_1',
      sourceType: 'paid_license_key',
      sourceId: sha256Hex('PHM-PAID-KEY-1'),
      customerUid: 'uid_buyer_1',
      planId: 'plan_30d',
      planName: '30 Days',
      currency: 'NGN',
      saleType: 'paid',
      licenseCodePrefix: 'PHM',
      redemptionPricing: {
        basePriceMinor: 1_000_000,
        discountPercent: 50,
        eligibleAmountMinor: 500_000,
        currency: 'NGN',
        pricingSource: 'redemption_live_discount',
        computedAtIso: new Date().toISOString(),
      },
      sourceOccurredAtIso: new Date().toISOString(),
    });
    assert.equal(keyRes.outcome, 'commission_created');
    assert.equal(keyRes.commissionAmountMinor, calculateCommissionMinor(500_000));

    // 4. Exclusions: FREE-, custom duration, lifetime, unpaid
    for (const bad of [
      { eventId: 'evt_free', sourceType: 'paid_license_key' as const, sourceId: 'k_free', saleType: 'paid', licenseCodePrefix: 'FREE-' },
      { eventId: 'evt_custom', sourceType: 'paid_license_key' as const, sourceId: 'k_custom', saleType: 'paid', isCustomDuration: true },
      { eventId: 'evt_life', sourceType: 'opay_order' as const, sourceId: 'ord_life', planId: 'lifetime_unlimited', isLifetime: true },
      { eventId: 'evt_unpaid', sourceType: 'paid_license_key' as const, sourceId: 'k_unpaid', saleType: 'free' },
    ]) {
      const r = await processPurchaseEvent(mongo, {
        ...bad,
        customerUid: 'uid_buyer_1',
        planId: bad.planId ?? 'plan_30d',
        planName: 'Test',
        sourceOccurredAtIso: new Date().toISOString(),
      });
      assert.equal(r.outcome, 'ignored_ineligible');
      assert.equal(r.commissionAmountMinor, 0);
    }

    // Total earned so far: 150,000 + 300,000 + 75,000 = 525,000 kobo (₦5,250)
    await updatePayoutBank(mongo.db, affUser, {
      bankName: 'Moniepoint',
      bankCode: '50515',
      accountNumber: '0123456789',
      firstName: 'PARTNER',
      secondName: 'ONE',
    });

    // Concurrent withdrawals: only one ₦5,000 request may succeed
    const [w1, w2] = await Promise.allSettled([
      requestWithdrawal(mongo, { affiliateUid: affUser.uid, amountMinor: 500_000 }),
      requestWithdrawal(mongo, { affiliateUid: affUser.uid, amountMinor: 500_000 }),
    ]);
    const fulfilled = [w1, w2].filter((r) => r.status === 'fulfilled');
    const rejected = [w1, w2].filter((r) => r.status === 'rejected');
    assert.equal(fulfilled.length, 1);
    assert.equal(rejected.length, 1);

    const wId = (fulfilled[0] as PromiseFulfilledResult<{ _id: string }>).value._id;
    await markWithdrawalProcessing(mongo, {
      withdrawalId: wId,
      actorUid: superAdmin.uid,
      actorRole: superAdmin.role,
    });
    await markWithdrawalPaid(mongo, {
      withdrawalId: wId,
      payoutReference: 'BANK-PAY-12345',
      actorUid: superAdmin.uid,
      actorRole: superAdmin.role,
    });

    // Earn another ₦5,000 and reject withdrawal -> funds released back to available
    await processPurchaseEvent(mongo, {
      eventId: 'evt_bank_2',
      sourceType: 'bank_transfer',
      sourceId: 'sub_2',
      customerUid: 'uid_buyer_1',
      planId: 'plan_90d',
      planName: '90 Days',
      currency: 'NGN',
      expectedAmountMinor: 3_500_000,
      sourceOccurredAtIso: new Date().toISOString(),
    });
    const w3 = await requestWithdrawal(mongo, { affiliateUid: affUser.uid, amountMinor: 500_000 });
    await rejectWithdrawal(mongo, {
      withdrawalId: w3._id,
      reason: 'Bank name mismatch',
      actorUid: superAdmin.uid,
      actorRole: superAdmin.role,
    });

    const audit = await runLedgerConservationAudit(mongo.db);
    assert.equal(audit.allValid, true);
    assert.equal(audit.mismatches.length, 0);
    assert.equal(audit.totals.conservationDeltaMinor, 0);
    assert.equal(audit.totals.totalWithdrawnMinor, 500_000);
    assert.equal(audit.totals.reservedBalanceMinor, 0);
  } finally {
    registerInProcessAffiliateHandler(null);
  }
});

test('HTTP route ordering allows affiliate_manager & affiliate_auditor on affiliate routes while enforcing super_admin for programOpen', async () => {
  const { mongo } = createInMemoryMongoContext('phantom_sessions');
  await seedAffiliateDefaults(mongo.db, TEST_CONFIG.superAdminEmail);

  const superActor = { uid: 'uid_super', email: TEST_CONFIG.superAdminEmail, role: 'super_admin' as const };
  await upsertAffiliateAdmin(mongo.db, superActor, TEST_CONFIG.superAdminEmail, {
    uid: 'uid_mgr',
    email: 'manager@example.com',
    role: 'affiliate_manager',
    active: true,
  });
  await upsertAffiliateAdmin(mongo.db, superActor, TEST_CONFIG.superAdminEmail, {
    uid: 'uid_aud',
    email: 'auditor@example.com',
    role: 'affiliate_auditor',
    active: true,
  });

  const tokenUsers: Record<string, { uid: string; email: string; emailVerified: boolean; name: string }> = {
    tok_super: { uid: 'uid_super', email: TEST_CONFIG.superAdminEmail, emailVerified: true, name: 'Super' },
    tok_mgr: { uid: 'uid_mgr', email: 'manager@example.com', emailVerified: true, name: 'Manager' },
    tok_aud: { uid: 'uid_aud', email: 'auditor@example.com', emailVerified: true, name: 'Auditor' },
  };

  const app = express();
  app.use(express.json());
  mountAffiliateRoutes(app, {
    getMongo: () => mongo,
    config: TEST_CONFIG,
    verifyToken: async (tok) => {
      const u = tokenUsers[tok];
      if (!u) throw new Error('invalid');
      return u;
    },
  });
  // Simulated PHANTOM full-admin middleware mounted AFTER affiliate routes
  app.use('/api/admin', (_req, res) => {
    res.status(403).json({ error: 'PHANTOM admin required' });
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;

  try {
    // Manager & auditor CAN read affiliate overview
    const mgrOverview = await fetch(`${baseUrl}/api/admin/affiliates/overview`, {
      headers: { Authorization: 'Bearer tok_mgr' },
    });
    assert.equal(mgrOverview.status, 200);
    const overviewBody = await mgrOverview.json() as { settings: { programOpen: boolean } };
    assert.equal(overviewBody.settings.programOpen, false);

    const audOverview = await fetch(`${baseUrl}/api/admin/affiliates/overview`, {
      headers: { Authorization: 'Bearer tok_aud' },
    });
    assert.equal(audOverview.status, 200);

    // Manager & auditor CANNOT reach PHANTOM full admin endpoints
    const mgrPhantom = await fetch(`${baseUrl}/api/admin/users`, {
      headers: { Authorization: 'Bearer tok_mgr' },
    });
    assert.equal(mgrPhantom.status, 403);

    // Manager & auditor CANNOT toggle programOpen (super_admin only)
    for (const tok of ['tok_mgr', 'tok_aud']) {
      const denied = await fetch(`${baseUrl}/api/admin/affiliates/settings`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ programOpen: true }),
      });
      assert.equal(denied.status, 403);
    }

    // Super admin CAN toggle programOpen ON and back OFF
    const openRes = await fetch(`${baseUrl}/api/admin/affiliates/settings`, {
      method: 'PATCH',
      headers: { Authorization: 'Bearer tok_super', 'Content-Type': 'application/json' },
      body: JSON.stringify({ programOpen: true }),
    });
    assert.equal(openRes.status, 200);
    const openJson = await openRes.json() as { settings: { programOpen: boolean } };
    assert.equal(openJson.settings.programOpen, true);

    const closeRes = await fetch(`${baseUrl}/api/admin/affiliates/settings`, {
      method: 'PATCH',
      headers: { Authorization: 'Bearer tok_super', 'Content-Type': 'application/json' },
      body: JSON.stringify({ programOpen: false }),
    });
    assert.equal(closeRes.status, 200);
    const closeJson = await closeRes.json() as { settings: { programOpen: boolean } };
    assert.equal(closeJson.settings.programOpen, false);

    // Both /api/public/referrals/verify and legacy alias /public/referrals/verify work
    for (const p of ['/api/public/referrals/verify', '/public/referrals/verify']) {
      const pub = await fetch(`${baseUrl}${p}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ referralCode: 'NOPE1234' }),
      });
      assert.equal(pub.status, 200);
      assert.equal(pub.headers.get('cache-control'), 'no-store');
      assert.equal(pub.headers.get('x-frame-options'), 'DENY');
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('in-process reconciler recovers unresolved registration before crediting pending purchase', async () => {
  const { mongo } = createInMemoryMongoContext('phantom_sessions');
  await seedAffiliateDefaults(mongo.db, TEST_CONFIG.superAdminEmail);
  const superAdmin = await resolveAffiliateAdmin(
    mongo.db,
    { uid: 'uid_super', email: TEST_CONFIG.superAdminEmail, emailVerified: true, name: 'Owner' },
    TEST_CONFIG.superAdminEmail
  );
  assert.ok(superAdmin);
  await updateAffiliateSettings(mongo.db, superAdmin, { programOpen: true });

  const affUser = { uid: 'uid_aff_r', email: 'affr@example.com', emailVerified: true, name: 'Aff R' };
  await applyForAffiliateProgram(mongo.db, affUser, { displayName: 'Aff R' });
  const approved = await approveAffiliateApplication(mongo, affUser.uid, superAdmin);

  const verified = await verifyPublicReferralCode(
    mongo.db,
    TEST_CONFIG.referralTokenSecret,
    approved.referralCode
  );
  assert.equal(verified.valid, true);
  if (!verified.valid) return;

  const handler = createInProcessAffiliateHandler(() => mongo, TEST_CONFIG);
  const reserve = await handler.reserveReferral({
    confirmationToken: verified.confirmationToken,
    email: 'recoverme@example.com',
    phone: '+2348099998888',
  });
  assert.equal(reserve.ok, true);

  const acked: string[] = [];
  const report = await runInProcessReconciliationCycle(mongo, {
    hashSalt: TEST_CONFIG.hashSalt,
    getFirestoreDb: () => null,
    listUserCandidates: async () => [
      {
        id: 'uid_rec_1',
        data: {
          uid: 'uid_rec_1',
          email: 'recoverme@example.com',
          phoneNumberNormalized: '+2348099998888',
          createdAt: new Date().toISOString(),
        },
      },
    ],
    collectPendingEvents: async () => [
      {
        eventId: 'evt_rec_order_1',
        sourceType: 'opay_order',
        sourceId: 'ord_rec_1',
        customerUid: 'uid_rec_1',
        planId: 'plan_30d',
        planName: '30 Days',
        currency: 'NGN',
        expectedAmountMinor: 1_000_000,
        sourceOccurredAtIso: new Date().toISOString(),
      },
    ],
    ackEvents: async (_db, items) => {
      for (const item of items) acked.push(item.eventId);
      return { updated: items.length };
    },
  });

  assert.equal(report.status, 'ok');
  assert.equal(report.reservationsRecovered, 1);
  assert.equal(report.purchasesCommitted, 1);
  assert.equal(report.purchasesAcked, 1);
  assert.deepEqual(acked, ['evt_rec_order_1']);

  const audit = await runLedgerConservationAudit(mongo.db);
  assert.equal(audit.allValid, true);
  assert.equal(audit.totals.totalEarnedMinor, 150_000);
});

test('Phase K: programOpen only controls new affiliate applications and leaves existing operations untouched', async () => {
  const { mongo } = createInMemoryMongoContext('phantom_sessions');
  await seedAffiliateDefaults(mongo.db, TEST_CONFIG.superAdminEmail);
  registerInProcessAffiliateHandler(
    createInProcessAffiliateHandler(() => mongo, TEST_CONFIG)
  );

  try {
    const superAdmin = await resolveAffiliateAdmin(
      mongo.db,
      { uid: 'uid_super', email: TEST_CONFIG.superAdminEmail, emailVerified: true, name: 'Owner' },
      TEST_CONFIG.superAdminEmail
    );
    assert.ok(superAdmin);

    const existingAffiliateUser = {
      uid: 'uid_existing_aff',
      email: 'existing.partner@example.com',
      emailVerified: true,
      name: 'Existing Partner',
    };
    const newApplicantUser = {
      uid: 'uid_new_applicant',
      email: 'new.applicant@example.com',
      emailVerified: true,
      name: 'New Applicant',
    };

    // Temporarily open applications to onboard one existing approved affiliate, then close again.
    await updateAffiliateSettings(mongo.db, superAdmin, { programOpen: true });
    await applyForAffiliateProgram(mongo.db, existingAffiliateUser, { displayName: 'Existing Partner' });
    const approved = await approveAffiliateApplication(mongo, existingAffiliateUser.uid, superAdmin);
    assert.equal(approved.status, 'active');
    assert.ok(approved.referralCode);

    // Close new applications (programOpen = false)
    const closedSettings = await updateAffiliateSettings(mongo.db, superAdmin, { programOpen: false });
    assert.equal(closedSettings.programOpen, false);

    // 1. New user application MUST be blocked while programOpen = false
    await assert.rejects(
      () => applyForAffiliateProgram(mongo.db, newApplicantUser, { displayName: 'New Applicant' }),
      (err: unknown) =>
        err instanceof AffiliateHttpError && err.status === 403 && err.code === 'PROGRAM_CLOSED'
    );

    // 2. Existing affiliate referral link still verifies publicly
    const verified = await verifyPublicReferralCode(
      mongo.db,
      TEST_CONFIG.referralTokenSecret,
      approved.referralCode
    );
    assert.equal(verified.valid, true);
    if (!verified.valid) return;

    // 3. New customer registration through existing referral link still gets attributed
    const reserved = await reserveReferralWithAffiliate({
      confirmationToken: verified.confirmationToken,
      email: 'referred.while.closed@example.com',
      phone: '+2348022223333',
    });
    assert.equal(reserved.ok, true);
    if (!reserved.ok) return;

    const finalized = await finalizeReferralWithAffiliate({
      reservationId: reserved.reservationId,
      customerUid: 'uid_cust_closed_1',
      email: 'referred.while.closed@example.com',
      phone: '+2348022223333',
      finalizedVia: 'inline',
    });
    assert.equal(finalized, true);

    // 4. Qualifying purchase AND paid license key redemption still earn 15% commissions
    const opayRes = await processPurchaseEvent(mongo, {
      eventId: 'evt_k_opay_closed',
      sourceType: 'opay_order',
      sourceId: 'ord_k_closed_1',
      customerUid: 'uid_cust_closed_1',
      planId: 'plan_30d',
      planName: '30 Days',
      currency: 'NGN',
      expectedAmountMinor: 4_000_000, // ₦40,000 -> 15% = ₦6,000 (600,000 kobo)
      sourceOccurredAtIso: new Date().toISOString(),
    });
    assert.equal(opayRes.outcome, 'commission_created');
    assert.equal(opayRes.commissionAmountMinor, 600_000);

    const keyRes = await processPurchaseEvent(mongo, {
      eventId: 'evt_k_key_closed',
      sourceType: 'paid_license_key',
      sourceId: sha256Hex('PHM-CLOSED-KEY-1'),
      customerUid: 'uid_cust_closed_1',
      planId: 'plan_60d',
      planName: '60 Days',
      currency: 'NGN',
      saleType: 'paid',
      licenseCodePrefix: 'PHM',
      redemptionPricing: {
        basePriceMinor: 4_000_000,
        discountPercent: 0,
        eligibleAmountMinor: 4_000_000,
        currency: 'NGN',
        pricingSource: 'redemption_live_discount',
        computedAtIso: new Date().toISOString(),
      },
      sourceOccurredAtIso: new Date().toISOString(),
    });
    assert.equal(keyRes.outcome, 'commission_created');
    assert.equal(keyRes.commissionAmountMinor, 600_000);

    // 5. Existing affiliate can view profile/balances, referrals, commissions, ledger, and withdrawals
    const me = await getAffiliateMe(mongo.db, existingAffiliateUser);
    assert.equal(me.settings.programOpen, false);
    assert.equal(me.stats.totalEarnedMinor, 1_200_000);
    assert.equal(me.stats.availableBalanceMinor, 1_200_000);

    const refs = await listAffiliateReferrals(mongo.db, existingAffiliateUser.uid, {});
    assert.equal(refs.items.length, 1);
    assert.equal(refs.items[0].converted, true);

    const comms = await listAffiliateCommissions(mongo.db, existingAffiliateUser.uid, {});
    assert.equal(comms.items.length, 2);

    const ledger = await listAffiliateLedger(mongo.db, existingAffiliateUser.uid, {});
    assert.equal(ledger.items.length, 2);

    // 6. Existing affiliate can update payout bank and request withdrawals while programOpen = false
    await updatePayoutBank(mongo.db, existingAffiliateUser, {
      bankName: 'OPay',
      bankCode: '999992',
      accountNumber: '0987654321',
      firstName: 'EXISTING',
      secondName: 'PARTNER',
    });

    const wPay = await requestWithdrawal(mongo, {
      affiliateUid: existingAffiliateUser.uid,
      amountMinor: 500_000,
    });
    const wReject = await requestWithdrawal(mongo, {
      affiliateUid: existingAffiliateUser.uid,
      amountMinor: 500_000,
    });
    assert.equal((await listAffiliateWithdrawals(mongo.db, existingAffiliateUser.uid, {})).items.length, 2);

    // 7. Admin can approve/process/pay and reject withdrawals while programOpen = false
    await markWithdrawalProcessing(mongo, {
      withdrawalId: wPay._id,
      actorUid: superAdmin.uid,
      actorRole: superAdmin.role,
    });
    await markWithdrawalPaid(mongo, {
      withdrawalId: wPay._id,
      payoutReference: 'PAY-CLOSED-001',
      actorUid: superAdmin.uid,
      actorRole: superAdmin.role,
    });
    await rejectWithdrawal(mongo, {
      withdrawalId: wReject._id,
      reason: 'Re-submit next cycle',
      actorUid: superAdmin.uid,
      actorRole: superAdmin.role,
    });

    // 8. Opening programOpen = true allows new applications while existing flows keep working
    await updateAffiliateSettings(mongo.db, superAdmin, { programOpen: true });
    const newApplied = await applyForAffiliateProgram(mongo.db, newApplicantUser, {
      displayName: 'New Applicant',
    });
    assert.equal(newApplied.status, 'pending');

    const audit = await runLedgerConservationAudit(mongo.db);
    assert.equal(audit.allValid, true);
    assert.equal(audit.mismatches.length, 0);
    assert.equal(audit.totals.conservationDeltaMinor, 0);
    assert.equal(audit.totals.totalEarnedMinor, 1_200_000);
    assert.equal(audit.totals.totalWithdrawnMinor, 500_000);
    assert.equal(audit.totals.availableBalanceMinor, 700_000);
    assert.equal(audit.totals.reservedBalanceMinor, 0);
  } finally {
    registerInProcessAffiliateHandler(null);
  }
});

test('Phase K: withdrawal suspension is independent of programOpen and preserves earnings, reads, and pending payouts', async () => {
  const { mongo } = createInMemoryMongoContext('phantom_sessions');
  await seedAffiliateDefaults(mongo.db, TEST_CONFIG.superAdminEmail);
  registerInProcessAffiliateHandler(
    createInProcessAffiliateHandler(() => mongo, TEST_CONFIG)
  );

  try {
    const superAdmin = await resolveAffiliateAdmin(
      mongo.db,
      { uid: 'uid_super', email: TEST_CONFIG.superAdminEmail, emailVerified: true, name: 'Owner' },
      TEST_CONFIG.superAdminEmail
    );
    assert.ok(superAdmin);

    const affUser = {
      uid: 'uid_susp_aff',
      email: 'suspended.partner@example.com',
      emailVerified: true,
      name: 'Suspended Partner',
    };

    await updateAffiliateSettings(mongo.db, superAdmin, { programOpen: true });
    await applyForAffiliateProgram(mongo.db, affUser, { displayName: 'Suspended Partner' });
    const approved = await approveAffiliateApplication(mongo, affUser.uid, superAdmin);
    assert.ok(approved.referralCode);

    const verified = await verifyPublicReferralCode(
      mongo.db,
      TEST_CONFIG.referralTokenSecret,
      approved.referralCode
    );
    assert.equal(verified.valid, true);
    if (!verified.valid) return;

    const reserved = await reserveReferralWithAffiliate({
      confirmationToken: verified.confirmationToken,
      email: 'buyer.susp@example.com',
      phone: '+2348033334444',
    });
    assert.equal(reserved.ok, true);
    if (!reserved.ok) return;

    await finalizeReferralWithAffiliate({
      reservationId: reserved.reservationId,
      customerUid: 'uid_buyer_susp',
      email: 'buyer.susp@example.com',
      phone: '+2348033334444',
      finalizedVia: 'inline',
    });

    // Initial earnings: ₦100,000 -> 15% = ₦15,000 (1,500,000 kobo)
    await processPurchaseEvent(mongo, {
      eventId: 'evt_susp_initial',
      sourceType: 'opay_order',
      sourceId: 'ord_susp_1',
      customerUid: 'uid_buyer_susp',
      planId: 'plan_90d',
      planName: '90 Days',
      currency: 'NGN',
      expectedAmountMinor: 10_000_000,
      sourceOccurredAtIso: new Date().toISOString(),
    });

    await updatePayoutBank(mongo.db, affUser, {
      bankName: 'PalmPay',
      bankCode: '999991',
      accountNumber: '1122334455',
      firstName: 'SUSPENDED',
      secondName: 'PARTNER',
    });

    // Create two pre-existing pending withdrawals BEFORE suspension
    const pendingToPay = await requestWithdrawal(mongo, {
      affiliateUid: affUser.uid,
      amountMinor: 500_000,
    });
    const pendingToReject = await requestWithdrawal(mongo, {
      affiliateUid: affUser.uid,
      amountMinor: 500_000,
    });

    // Close new applications AND suspend this affiliate independently
    await updateAffiliateSettings(mongo.db, superAdmin, { programOpen: false });
    const suspendedProfile = await setAffiliateWithdrawalSuspension(mongo.db, affUser.uid, superAdmin, {
      suspended: true,
      reason: 'Risk review in progress',
    });
    assert.equal(suspendedProfile.withdrawalSuspended, true);
    assert.equal(suspendedProfile.suspensionReason, 'Risk review in progress');

    // 1. Suspended affiliate can STILL view profile, referrals, commissions, ledger, and pending withdrawals
    const meWhileSuspended = await getAffiliateMe(mongo.db, affUser);
    assert.equal(meWhileSuspended.profile?.withdrawalSuspended, true);
    assert.equal(meWhileSuspended.stats.totalEarnedMinor, 1_500_000);
    assert.equal(meWhileSuspended.stats.availableBalanceMinor, 500_000);
    assert.equal(meWhileSuspended.stats.reservedBalanceMinor, 1_000_000);

    assert.equal((await listAffiliateReferrals(mongo.db, affUser.uid, {})).items.length, 1);
    assert.equal((await listAffiliateCommissions(mongo.db, affUser.uid, {})).items.length, 1);
    assert.equal((await listAffiliateWithdrawals(mongo.db, affUser.uid, {})).items.length, 2);

    // 2. Suspended affiliate STILL earns commissions from qualifying purchases & paid license keys
    const bankWhileSuspended = await processPurchaseEvent(mongo, {
      eventId: 'evt_susp_bank',
      sourceType: 'bank_transfer',
      sourceId: 'sub_susp_1',
      customerUid: 'uid_buyer_susp',
      planId: 'plan_30d',
      planName: '30 Days',
      currency: 'NGN',
      expectedAmountMinor: 2_000_000, // +300,000 kobo commission
      sourceOccurredAtIso: new Date().toISOString(),
    });
    assert.equal(bankWhileSuspended.outcome, 'commission_created');
    assert.equal(bankWhileSuspended.commissionAmountMinor, 300_000);

    const keyWhileSuspended = await processPurchaseEvent(mongo, {
      eventId: 'evt_susp_key',
      sourceType: 'paid_license_key',
      sourceId: sha256Hex('PHM-SUSP-KEY-1'),
      customerUid: 'uid_buyer_susp',
      planId: 'plan_30d',
      planName: '30 Days',
      currency: 'NGN',
      saleType: 'paid',
      licenseCodePrefix: 'PHM',
      redemptionPricing: {
        basePriceMinor: 2_000_000,
        discountPercent: 0,
        eligibleAmountMinor: 2_000_000,
        currency: 'NGN',
        pricingSource: 'redemption_live_discount',
        computedAtIso: new Date().toISOString(),
      },
      sourceOccurredAtIso: new Date().toISOString(),
    });
    assert.equal(keyWhileSuspended.outcome, 'commission_created');
    assert.equal(keyWhileSuspended.commissionAmountMinor, 300_000);

    // 3. NEW withdrawal requests MUST be blocked while suspended (with programOpen = false)
    await assert.rejects(
      () => requestWithdrawal(mongo, { affiliateUid: affUser.uid, amountMinor: 500_000 }),
      (err: unknown) =>
        err instanceof AffiliateHttpError &&
        err.status === 403 &&
        err.code === 'WITHDRAWAL_SUSPENDED'
    );

    // 4. Toggling programOpen = true MUST NOT lift suspension
    await updateAffiliateSettings(mongo.db, superAdmin, { programOpen: true });
    const meAfterReopen = await getAffiliateMe(mongo.db, affUser);
    assert.equal(meAfterReopen.settings.programOpen, true);
    assert.equal(meAfterReopen.profile?.withdrawalSuspended, true);

    await assert.rejects(
      () => requestWithdrawal(mongo, { affiliateUid: affUser.uid, amountMinor: 500_000 }),
      (err: unknown) =>
        err instanceof AffiliateHttpError &&
        err.status === 403 &&
        err.code === 'WITHDRAWAL_SUSPENDED'
    );

    // 5. Admins can STILL process/pay and reject pre-existing pending withdrawals while suspended
    await markWithdrawalProcessing(mongo, {
      withdrawalId: pendingToPay._id,
      actorUid: superAdmin.uid,
      actorRole: superAdmin.role,
    });
    await markWithdrawalPaid(mongo, {
      withdrawalId: pendingToPay._id,
      payoutReference: 'PAY-SUSP-EXISTING-1',
      actorUid: superAdmin.uid,
      actorRole: superAdmin.role,
    });
    await rejectWithdrawal(mongo, {
      withdrawalId: pendingToReject._id,
      reason: 'Hold pending verification',
      actorUid: superAdmin.uid,
      actorRole: superAdmin.role,
    });

    // 6. Balances and ledger history are completely preserved (never erased or confiscated)
    const finalMe = await getAffiliateMe(mongo.db, affUser);
    assert.equal(finalMe.stats.totalEarnedMinor, 2_100_000);
    assert.equal(finalMe.stats.totalWithdrawnMinor, 500_000);
    assert.equal(finalMe.stats.availableBalanceMinor, 1_600_000);
    assert.equal(finalMe.stats.reservedBalanceMinor, 0);

    const ledger = await listAffiliateLedger(mongo.db, affUser.uid, {});
    assert.ok(ledger.items.length >= 6);

    const audit = await runLedgerConservationAudit(mongo.db);
    assert.equal(audit.allValid, true);
    assert.equal(audit.mismatches.length, 0);
    assert.equal(audit.totals.conservationDeltaMinor, 0);
  } finally {
    registerInProcessAffiliateHandler(null);
  }
});

test('Deep-scan fixes: currency guard, unique paidConversionsCount, Gmail alias self-referral, NUBAN, bank cooldown, and duplicate payoutReference', async () => {
  const { mongo } = createInMemoryMongoContext('phantom_sessions');
  await seedAffiliateDefaults(mongo.db, TEST_CONFIG.superAdminEmail);
  registerInProcessAffiliateHandler(
    createInProcessAffiliateHandler(() => mongo, TEST_CONFIG)
  );

  try {
    const superAdmin = await resolveAffiliateAdmin(
      mongo.db,
      { uid: 'uid_super_ds', email: TEST_CONFIG.superAdminEmail, emailVerified: true, name: 'Owner' },
      TEST_CONFIG.superAdminEmail
    );
    assert.ok(superAdmin);

    // 1. Gmail alias normalization
    assert.equal(normalizeEmailForIdentity('A.lice+ref@googlemail.com'), 'alice@gmail.com');
    assert.equal(normalizeEmailForIdentity('alice@gmail.com'), 'alice@gmail.com');

    // 2. Eligible order & license prefix fidelity
    assert.equal(isEligibleOrderForAffiliate({ planId: 'plan_30d', expectedAmount: 5000 }), true);
    assert.equal(isEligibleOrderForAffiliate({ planId: 'plan_30d', planDurationDays: 0, expectedAmount: 5000 }), false);
    const customPrefixEvent = buildPurchaseEventFromLicenseCode(sha256Hex('VIP-123'), {
      redeemedBy: 'uid_buyer_x',
      saleType: 'paid',
      planId: 'plan_30d',
      planName: '30 Days',
      licenseCodePrefix: 'VIP',
      redemptionPricing: {
        basePriceMinor: 500_000,
        discountPercent: 0,
        eligibleAmountMinor: 500_000,
        currency: 'NGN',
        pricingSource: 'redemption_snapshot',
        computedAtIso: new Date().toISOString(),
      },
    });
    assert.equal(customPrefixEvent?.licenseCodePrefix, 'VIP');

    // 3. Setup affiliate with Gmail address
    const affUser = {
      uid: 'uid_ds_aff',
      email: 'partner.one@gmail.com',
      emailVerified: true,
      name: 'Partner One',
    };
    await updateAffiliateSettings(mongo.db, superAdmin, { programOpen: true });
    await applyForAffiliateProgram(mongo.db, affUser, { displayName: 'Partner One' });
    const approved = await approveAffiliateApplication(mongo, affUser.uid, superAdmin);
    assert.ok(approved.referralCode);

    // 4. Self-referral via Gmail +alias/dot variant blocked
    const verifiedSelf = await verifyPublicReferralCode(
      mongo.db,
      TEST_CONFIG.referralTokenSecret,
      approved.referralCode
    );
    assert.equal(verifiedSelf.valid, true);
    if (!verifiedSelf.valid) return;
    const selfRes = await reserveReferralWithAffiliate({
      confirmationToken: verifiedSelf.confirmationToken,
      email: 'partnerone+alt@googlemail.com',
      phone: '+2348011112222',
    });
    assert.equal(selfRes.ok, false);
    if (!selfRes.ok) assert.equal(selfRes.status, 409);

    // 5. Legitimate customer attribution
    const verified = await verifyPublicReferralCode(
      mongo.db,
      TEST_CONFIG.referralTokenSecret,
      approved.referralCode
    );
    assert.equal(verified.valid, true);
    if (!verified.valid) return;
    const res = await reserveReferralWithAffiliate({
      confirmationToken: verified.confirmationToken,
      email: 'legit.buyer@example.com',
      phone: '+2348099998888',
    });
    assert.equal(res.ok, true);
    if (!res.ok) return;
    await finalizeReferralWithAffiliate({
      reservationId: res.reservationId,
      customerUid: 'uid_ds_buyer',
      email: 'legit.buyer@example.com',
      phone: '+2348099998888',
      finalizedVia: 'inline',
    });

    // 6. Non-default currency flagged for manual review (0 balance credit)
    const usdRes = await processPurchaseEvent(mongo, {
      eventId: 'evt_ds_usd',
      sourceType: 'opay_order',
      sourceId: 'ord_ds_usd',
      customerUid: 'uid_ds_buyer',
      planId: 'plan_30d',
      planName: '30 Days',
      currency: 'USD',
      expectedAmountMinor: 500_000,
      sourceOccurredAtIso: new Date().toISOString(),
    });
    assert.equal(usdRes.outcome, 'needs_manual_review');
    assert.equal(usdRes.commissionAmountMinor, 0);

    // 7. Two NGN purchases from same customer increment paidConversionsCount only once
    await processPurchaseEvent(mongo, {
      eventId: 'evt_ds_ngn_1',
      sourceType: 'opay_order',
      sourceId: 'ord_ds_1',
      customerUid: 'uid_ds_buyer',
      planId: 'plan_30d',
      planName: '30 Days',
      currency: 'NGN',
      expectedAmountMinor: 10_000_000,
      sourceOccurredAtIso: new Date().toISOString(),
    });
    await processPurchaseEvent(mongo, {
      eventId: 'evt_ds_ngn_2',
      sourceType: 'opay_order',
      sourceId: 'ord_ds_2',
      customerUid: 'uid_ds_buyer',
      planId: 'plan_30d',
      planName: '30 Days',
      currency: 'NGN',
      expectedAmountMinor: 5_000_000,
      sourceOccurredAtIso: new Date().toISOString(),
    });
    const meStats = await getAffiliateMe(mongo.db, affUser);
    assert.equal(meStats.stats.paidConversionsCount, 1);
    assert.equal(meStats.stats.totalEarnedMinor, 2_250_000);

    // 8. Paid license revocation flags matching commission
    const keyHash = sha256Hex('VIP-REVOKE-1');
    await processPurchaseEvent(mongo, {
      eventId: 'evt_ds_key_rev',
      sourceType: 'paid_license_key',
      sourceId: keyHash,
      customerUid: 'uid_ds_buyer',
      planId: 'plan_30d',
      planName: '30 Days',
      currency: 'NGN',
      saleType: 'paid',
      licenseCodePrefix: 'VIP',
      redemptionPricing: {
        basePriceMinor: 2_000_000,
        discountPercent: 0,
        eligibleAmountMinor: 2_000_000,
        currency: 'NGN',
        pricingSource: 'redemption_snapshot',
        computedAtIso: new Date().toISOString(),
      },
      sourceOccurredAtIso: new Date().toISOString(),
    });
    await notifyAffiliatePaidLicensesRevoked({
      customerUid: 'uid_ds_buyer',
      revokedCodeHashes: [keyHash],
      actorUid: superAdmin.uid,
      note: 'Chargeback',
    });
    const flaggedCom = await mongo.db
      .collection(AFFILIATE_COLLECTIONS.commissions)
      .findOne({ sourceType: 'paid_license_key', sourceId: keyHash });
    assert.equal(flaggedCom?.metadata?.revocationReviewNeeded, true);

    // 9. Deletion guard blocks deleting affiliate with unpaid balance
    const deleteCheck = await checkAffiliateAllowsCustomerDeletion(affUser.uid);
    assert.equal(deleteCheck.ok, false);

    // 10. Strict 10-digit NUBAN validation
    await assert.rejects(
      () =>
        updatePayoutBank(mongo.db, affUser, {
          bankName: 'Moniepoint',
          bankCode: '50515',
          accountNumber: '12345678',
          firstName: 'PARTNER',
          secondName: 'ONE',
        }),
      (err: unknown) => err instanceof AffiliateHttpError && err.code === 'INVALID_ACCOUNT_NUMBER'
    );

    // Unsupported bank rejected strictly
    await assert.rejects(
      () =>
        updatePayoutBank(mongo.db, affUser, {
          bankName: 'GTBank',
          bankCode: '058',
          accountNumber: '0123456789',
          firstName: 'PARTNER',
          secondName: 'ONE',
        }),
      (err: unknown) => err instanceof AffiliateHttpError && err.code === 'INVALID_BANK_NAME'
    );

    // Missing second name rejected strictly
    await assert.rejects(
      () =>
        updatePayoutBank(mongo.db, affUser, {
          bankName: 'Moniepoint',
          bankCode: '50515',
          accountNumber: '0123456789',
          firstName: 'PARTNER',
          secondName: '',
        }),
      (err: unknown) => err instanceof AffiliateHttpError && err.code === 'INVALID_ACCOUNT_NAME'
    );

    // Initial bank setup allows immediate withdrawals & forces strict UPPERCASE
    const savedInitial = await updatePayoutBank(mongo.db, affUser, {
      bankName: 'Moniepoint',
      bankCode: '999999', // server overrides with canonical 50515
      accountNumber: '0123456789',
      firstName: 'partner',
      secondName: 'one',
      thirdName: 'junior',
    });
    assert.equal(savedInitial.bankName, 'Moniepoint');
    assert.equal(savedInitial.bankCode, '50515');
    assert.equal(savedInitial.accountName, 'PARTNER ONE JUNIOR');
    assert.equal(savedInitial.firstName, 'PARTNER');
    assert.equal(savedInitial.secondName, 'ONE');
    assert.equal(savedInitial.thirdName, 'JUNIOR');

    const w1 = await requestWithdrawal(mongo, { affiliateUid: affUser.uid, amountMinor: 500_000 });
    const w2 = await requestWithdrawal(mongo, { affiliateUid: affUser.uid, amountMinor: 500_000 });

    // 11. Duplicate payoutReference rejected
    await markWithdrawalPaid(mongo, {
      withdrawalId: w1._id,
      payoutReference: 'NIP-UNIQUE-REF-99',
      actorUid: superAdmin.uid,
      actorRole: superAdmin.role,
    });
    await assert.rejects(
      () =>
        markWithdrawalPaid(mongo, {
          withdrawalId: w2._id,
          payoutReference: 'NIP-UNIQUE-REF-99',
          actorUid: superAdmin.uid,
          actorRole: superAdmin.role,
        }),
      (err: unknown) =>
        err instanceof AffiliateHttpError && err.status === 409 && err.code === 'DUPLICATE_PAYOUT_REFERENCE'
    );

    // 12. Replacing existing bank triggers 24h withdrawal cooldown
    await updatePayoutBank(mongo.db, affUser, {
      bankName: 'OPay',
      bankCode: '999992',
      accountNumber: '9876543210',
      firstName: 'PARTNER',
      secondName: 'ONE',
    });
    await assert.rejects(
      () => requestWithdrawal(mongo, { affiliateUid: affUser.uid, amountMinor: 500_000 }),
      (err: unknown) =>
        err instanceof AffiliateHttpError && err.status === 403 && err.code === 'PAYOUT_BANK_COOLDOWN'
    );
  } finally {
    registerInProcessAffiliateHandler(null);
  }
});

test('Deep-scan fixes: reconciler enforces AND-match, strict createdAt guard, and per-item error isolation', async () => {
  const { mongo } = createInMemoryMongoContext('phantom_sessions');
  await seedAffiliateDefaults(mongo.db, TEST_CONFIG.superAdminEmail);
  const nowMs = Date.now();

  await mongo.db.collection<{ _id: string; [k: string]: unknown }>(AFFILIATE_COLLECTIONS.affiliateProfiles).insertOne({
    _id: 'uid_rec_aff',
    email: 'rec.aff@example.com',
    displayName: 'Rec Aff',
    referralCode: 'PHREC001',
    status: 'active',
    withdrawalSuspended: false,
    suspensionReason: null,
    payoutBank: null,
    appliedAt: new Date(nowMs - 3_600_000),
    reviewedAt: new Date(nowMs - 3_600_000),
    reviewedBy: 'uid_super',
    createdAt: new Date(nowMs - 3_600_000),
    updatedAt: new Date(nowMs - 3_600_000),
  });

  // Reservation 1: email matches candidate, phone does NOT -> must NOT finalize/crash
  await mongo.db.collection<{ _id: string; [k: string]: unknown }>(AFFILIATE_COLLECTIONS.referralReservations).insertOne({
    _id: 'res_partial_mismatch',
    referralCode: 'PHREC001',
    affiliateUid: 'uid_rec_aff',
    tokenHash: sha256Hex('tok_partial'),
    status: 'reserved',
    customerUid: null,
    expectedEmailHash: hashAffiliateEmail('same@example.com', TEST_CONFIG.hashSalt),
    expectedPhoneHash: hashAffiliatePhone('+2348011111111', TEST_CONFIG.hashSalt),
    reservedAt: new Date(nowMs - 60_000),
    confirmWindowEndsAt: new Date(nowMs + 60_000),
    finalizedAt: null,
    releasedAt: null,
    retainUntil: new Date(nowMs + 3_600_000),
    resolutionNote: null,
  });

  // Reservation 2: valid full match with valid timestamp -> must recover even after partial mismatch above
  await mongo.db.collection<{ _id: string; [k: string]: unknown }>(AFFILIATE_COLLECTIONS.referralReservations).insertOne({
    _id: 'res_full_match',
    referralCode: 'PHREC001',
    affiliateUid: 'uid_rec_aff',
    tokenHash: sha256Hex('tok_full'),
    status: 'reserved',
    customerUid: null,
    expectedEmailHash: hashAffiliateEmail('good@example.com', TEST_CONFIG.hashSalt),
    expectedPhoneHash: hashAffiliatePhone('+2348022222222', TEST_CONFIG.hashSalt),
    reservedAt: new Date(nowMs - 60_000),
    confirmWindowEndsAt: new Date(nowMs + 60_000),
    finalizedAt: null,
    releasedAt: null,
    retainUntil: new Date(nowMs + 3_600_000),
    resolutionNote: null,
  });

  const report = await runInProcessReconciliationCycle(
    mongo,
    {
      hashSalt: TEST_CONFIG.hashSalt,
      getFirestoreDb: () => null,
      listUserCandidates: async () => [
        // Missing createdAt -> must be skipped by strict date guard
        {
          id: 'uid_no_date',
          data: { uid: 'uid_no_date', email: 'same@example.com', phoneNumberNormalized: '+2348011111111' },
        },
        // Matching email, WRONG phone -> must NOT match
        {
          id: 'uid_wrong_phone',
          data: {
            uid: 'uid_wrong_phone',
            email: 'same@example.com',
            phoneNumberNormalized: '+2348099999999',
            createdAt: new Date(nowMs).toISOString(),
          },
        },
        // Full match
        {
          id: 'uid_good_match',
          data: {
            uid: 'uid_good_match',
            email: 'good@example.com',
            phoneNumberNormalized: '+2348022222222',
            createdAt: new Date(nowMs).toISOString(),
          },
        },
      ],
      collectPendingEvents: async () => [],
      ackEvents: async () => ({ updated: 0 }),
    },
    nowMs
  );

  assert.equal(report.status, 'ok');
  assert.equal(report.reservationsChecked, 2);
  assert.equal(report.reservationsRecovered, 1);
  assert.equal(report.itemErrors, 0);
  const recoveredAttr = await mongo.db
    .collection<{ _id: string }>(AFFILIATE_COLLECTIONS.attributions)
    .findOne({ _id: 'uid_good_match' });
  assert.ok(recoveredAttr);
  const notRecovered = await mongo.db
    .collection<{ _id: string }>(AFFILIATE_COLLECTIONS.attributions)
    .findOne({ _id: 'uid_wrong_phone' });
  assert.equal(notRecovered, null);
});

test('Deep-scan fixes: /api/admin/affiliates/:uid/suspension validates boolean and /me + /overview return roles', async () => {
  const { mongo } = createInMemoryMongoContext('phantom_sessions');
  await seedAffiliateDefaults(mongo.db, TEST_CONFIG.superAdminEmail);
  const app = express();
  app.use(express.json());
  mountAffiliateRoutes(app, {
    getMongo: () => mongo,
    config: TEST_CONFIG,
    verifyToken: async (token) => {
      if (token === 'tok_super') {
        return { uid: 'uid_s', email: TEST_CONFIG.superAdminEmail, emailVerified: true, name: 'Super' };
      }
      if (token === 'tok_aud') {
        return { uid: 'uid_a', email: 'aud@example.com', emailVerified: true, name: 'Auditor' };
      }
      throw new Error('bad token');
    },
  });

  const superAdmin = await resolveAffiliateAdmin(
    mongo.db,
    { uid: 'uid_s', email: TEST_CONFIG.superAdminEmail, emailVerified: true, name: 'Super' },
    TEST_CONFIG.superAdminEmail
  );
  assert.ok(superAdmin);
  await upsertAffiliateAdmin(mongo.db, superAdmin, TEST_CONFIG.superAdminEmail, {
    email: 'aud@example.com',
    uid: 'uid_a',
    role: 'affiliate_auditor',
    active: true,
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
  try {
    const badSusp = await fetch(`${baseUrl}/api/admin/affiliates/uid_x/suspension`, {
      method: 'POST',
      headers: {
        authorization: 'Bearer tok_super',
        'content-type': 'application/json',
      },
      body: JSON.stringify({}),
    });
    assert.equal(badSusp.status, 400);
    const badBody = (await badSusp.json()) as { code: string };
    assert.equal(badBody.code, 'INVALID_INPUT');

    const meRes = await fetch(`${baseUrl}/api/affiliate/me`, {
      headers: { authorization: 'Bearer tok_aud' },
    });
    assert.equal(meRes.status, 200);
    const meBody = (await meRes.json()) as { adminRole: string | null };
    assert.equal(meBody.adminRole, 'affiliate_auditor');

    const ovRes = await fetch(`${baseUrl}/api/admin/affiliates/overview`, {
      headers: { authorization: 'Bearer tok_aud' },
    });
    assert.equal(ovRes.status, 200);
    const ovBody = (await ovRes.json()) as { currentAdminRole: string };
    assert.equal(ovBody.currentAdminRole, 'affiliate_auditor');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('admins can reject a pending affiliate and accept a rejected affiliate back, but cannot reject an approved affiliate', async () => {
  const { mongo } = createInMemoryMongoContext('phantom_sessions');
  await seedAffiliateDefaults(mongo.db, TEST_CONFIG.superAdminEmail);
  const superAdmin = await resolveAffiliateAdmin(
    mongo.db,
    { uid: 'uid_super_re', email: TEST_CONFIG.superAdminEmail, emailVerified: true, name: 'Owner' },
    TEST_CONFIG.superAdminEmail
  );
  assert.ok(superAdmin);
  await updateAffiliateSettings(mongo.db, superAdmin, { programOpen: true });

  const user = {
    uid: 'uid_aff_re',
    email: 'reapply@example.com',
    emailVerified: true,
    name: 'Reapply User',
  };
  await applyForAffiliateProgram(mongo.db, user, { displayName: 'Reapply User' });

  // Pending -> Rejected
  const firstReject = await rejectAffiliateApplication(mongo, user.uid, superAdmin, 'Incomplete info');
  assert.equal(firstReject.status, 'rejected');

  // Rejected -> Active (accepted back)
  const reapproved = await approveAffiliateApplication(mongo, user.uid, superAdmin);
  assert.equal(reapproved.status, 'active');
  assert.ok(reapproved.referralCode);
  const originalCode = reapproved.referralCode;

  // Active -> Rejected must be blocked
  await assert.rejects(
    () => rejectAffiliateApplication(mongo, user.uid, superAdmin, 'Cannot reject after approval'),
    (err: unknown) => {
      assert.ok(err instanceof AffiliateHttpError);
      assert.equal(err.status, 409);
      assert.equal(err.code, 'INVALID_STATUS_TRANSITION');
      return true;
    }
  );

  // Affiliate remains active with exact same referral code
  const stored = await mongo.db
    .collection<AffiliateProfileDoc>(AFFILIATE_COLLECTIONS.affiliateProfiles)
    .findOne({ _id: user.uid });
  assert.equal(stored?.status, 'active');
  assert.equal(stored?.referralCode, originalCode);
});

test('multiple pending affiliate applications and pending withdrawals never collide on referralCode or payoutReference', async () => {
  const { mongo, store } = createInMemoryMongoContext('phantom_sessions');
  await seedAffiliateDefaults(mongo.db, TEST_CONFIG.superAdminEmail);
  const superAdmin = await resolveAffiliateAdmin(
    mongo.db,
    { uid: 'uid_super_multi', email: TEST_CONFIG.superAdminEmail, emailVerified: true, name: 'Owner' },
    TEST_CONFIG.superAdminEmail
  );
  assert.ok(superAdmin);
  await updateAffiliateSettings(mongo.db, superAdmin, { programOpen: true });

  const users = [
    { uid: 'uid_ext_1', email: 'ext1@example.com', emailVerified: true, name: 'External One' },
    { uid: 'uid_ext_2', email: 'ext2@example.com', emailVerified: true, name: 'External Two' },
    { uid: 'uid_ext_3', email: 'ext3@example.com', emailVerified: true, name: 'External Three' },
  ];

  for (const u of users) {
    const applied = await applyForAffiliateProgram(mongo.db, u, { displayName: u.name });
    assert.equal(applied.status, 'pending');
    assert.equal(applied.referralCode, null);
  }

  // Verify raw stored Mongo documents omit referralCode (safe even on legacy sparse unique indexes)
  const storedProfiles = store.get(AFFILIATE_COLLECTIONS.affiliateProfiles) ?? [];
  assert.equal(storedProfiles.length, 3);
  for (const p of storedProfiles) {
    assert.equal('referralCode' in p, false);
  }

  // Approve first affiliate, credit balance, and submit two pending withdrawals back-to-back
  await approveAffiliateApplication(mongo, users[0].uid, superAdmin);
  await updatePayoutBank(mongo.db, users[0], {
    bankName: 'PalmPay',
    bankCode: '999991',
    accountNumber: '0123456789',
    firstName: 'EXTERNAL',
    secondName: 'ONE',
  });
  await mongo.db
    .collection<{ _id: string; totalEarnedMinor: number; availableBalanceMinor: number }>(
      AFFILIATE_COLLECTIONS.affiliateStats
    )
    .updateOne(
      { _id: users[0].uid },
      { $set: { totalEarnedMinor: 2_000_000, availableBalanceMinor: 2_000_000 } }
    );

  await requestWithdrawal(mongo, { affiliateUid: users[0].uid, amountMinor: 500_000 });
  await requestWithdrawal(mongo, { affiliateUid: users[0].uid, amountMinor: 500_000 });
  const storedWithdrawals = store.get(AFFILIATE_COLLECTIONS.withdrawals) ?? [];
  assert.equal(storedWithdrawals.length, 2);
  for (const w of storedWithdrawals) {
    assert.equal('payoutReference' in w, false);
  }
});

test('primary owner can remove affiliate_auditor, affiliate_manager, and secondary super_admin immediately; primary owner is protected', async () => {
  const { mongo } = createInMemoryMongoContext('phantom_sessions');
  await seedAffiliateDefaults(mongo.db, TEST_CONFIG.superAdminEmail);
  const owner = await resolveAffiliateAdmin(
    mongo.db,
    { uid: 'uid_owner_rm', email: TEST_CONFIG.superAdminEmail, emailVerified: true, name: 'Owner' },
    TEST_CONFIG.superAdminEmail
  );
  assert.ok(owner);

  const auditorDoc = await upsertAffiliateAdmin(mongo.db, owner, TEST_CONFIG.superAdminEmail, {
    email: 'auditor-rm@example.com',
    uid: 'uid_aud_rm',
    role: 'affiliate_auditor',
    active: true,
  });
  const managerDoc = await upsertAffiliateAdmin(mongo.db, owner, TEST_CONFIG.superAdminEmail, {
    email: 'manager-rm@example.com',
    uid: 'uid_mgr_rm',
    role: 'affiliate_manager',
    active: true,
  });
  const superADoc = await upsertAffiliateAdmin(mongo.db, owner, TEST_CONFIG.superAdminEmail, {
    email: 'super-a@example.com',
    uid: 'uid_super_a',
    role: 'super_admin',
    active: true,
  });
  const superBDoc = await upsertAffiliateAdmin(mongo.db, owner, TEST_CONFIG.superAdminEmail, {
    email: 'super-b@example.com',
    uid: 'uid_super_b',
    role: 'super_admin',
    active: true,
  });

  const superACtx = await resolveAffiliateAdmin(
    mongo.db,
    { uid: 'uid_super_a', email: 'super-a@example.com', emailVerified: true, name: 'Super A' },
    TEST_CONFIG.superAdminEmail
  );
  assert.ok(superACtx);

  // Secondary super_admin cannot remove primary owner or another peer super_admin
  await assert.rejects(
    () => removeAffiliateAdmin(mongo.db, superACtx, TEST_CONFIG.superAdminEmail, owner.uid),
    (err: unknown) => err instanceof AffiliateHttpError && err.status === 403 && err.code === 'CANNOT_REMOVE_SUPER_ADMIN'
  );
  await assert.rejects(
    () => removeAffiliateAdmin(mongo.db, superACtx, TEST_CONFIG.superAdminEmail, superBDoc._id),
    (err: unknown) => err instanceof AffiliateHttpError && err.status === 403 && err.code === 'FORBIDDEN_SUPER_ADMIN_REMOVAL'
  );
  await assert.rejects(
    () =>
      upsertAffiliateAdmin(mongo.db, superACtx, TEST_CONFIG.superAdminEmail, {
        email: 'super-b@example.com',
        role: 'affiliate_auditor',
        active: true,
      }),
    (err: unknown) => err instanceof AffiliateHttpError && err.status === 403 && err.code === 'FORBIDDEN_SUPER_ADMIN_UPDATE'
  );

  // Primary owner can remove read-only auditor, manager, and secondary super_admin
  await removeAffiliateAdmin(mongo.db, owner, TEST_CONFIG.superAdminEmail, auditorDoc._id);
  await removeAffiliateAdmin(mongo.db, owner, TEST_CONFIG.superAdminEmail, managerDoc._id);
  await removeAffiliateAdmin(mongo.db, owner, TEST_CONFIG.superAdminEmail, superBDoc._id);

  // Secondary super_admin can remove themselves
  await removeAffiliateAdmin(mongo.db, superACtx, TEST_CONFIG.superAdminEmail, superADoc._id);

  // Access is revoked immediately on next resolveAffiliateAdmin call
  assert.equal(
    await resolveAffiliateAdmin(
      mongo.db,
      { uid: 'uid_aud_rm', email: 'auditor-rm@example.com', emailVerified: true, name: 'Aud' },
      TEST_CONFIG.superAdminEmail
    ),
    null
  );
  assert.equal(
    await resolveAffiliateAdmin(
      mongo.db,
      { uid: 'uid_super_b', email: 'super-b@example.com', emailVerified: true, name: 'Super B' },
      TEST_CONFIG.superAdminEmail
    ),
    null
  );
  assert.equal(
    await resolveAffiliateAdmin(
      mongo.db,
      { uid: 'uid_super_a', email: 'super-a@example.com', emailVerified: true, name: 'Super A' },
      TEST_CONFIG.superAdminEmail
    ),
    null
  );

  // Primary owner still cannot remove itself
  await assert.rejects(
    () => removeAffiliateAdmin(mongo.db, owner, TEST_CONFIG.superAdminEmail, owner.uid),
    (err: unknown) => err instanceof AffiliateHttpError && err.status === 403 && err.code === 'CANNOT_REMOVE_SUPER_ADMIN'
  );
});

test('in-process reserveReferral refreshes stale MongoClient instead of failing with Client must be connected', async () => {
  const { mongo } = createInMemoryMongoContext('phantom_sessions');
  await seedAffiliateDefaults(mongo.db, TEST_CONFIG.superAdminEmail);
  const owner = await resolveAffiliateAdmin(
    mongo.db,
    { uid: 'uid_owner_disc', email: TEST_CONFIG.superAdminEmail, emailVerified: true, name: 'Owner' },
    TEST_CONFIG.superAdminEmail
  );
  assert.ok(owner);
  await updateAffiliateSettings(mongo.db, owner, { programOpen: true });

  const affUser = {
    uid: 'uid_aff_disc',
    email: 'aff-disc@example.com',
    emailVerified: true,
    name: 'Disc Affiliate',
  };
  await applyForAffiliateProgram(mongo.db, affUser, { displayName: 'Disc Affiliate' });
  const approved = await approveAffiliateApplication(mongo, affUser.uid, owner);
  assert.ok(approved.referralCode);

  const verified = await verifyPublicReferralCode(
    mongo.db,
    TEST_CONFIG.referralTokenSecret,
    approved.referralCode
  );
  assert.equal(verified.valid, true);
  assert.ok(verified.confirmationToken);

  let refreshCount = 0;
  const makeClosedErr = () => {
    const err = new Error('Client must be connected before running operations');
    err.name = 'MongoNotConnectedError';
    return err;
  };
  const staleMongo: AffiliateMongoContext = {
    db: {
      collection() {
        throw makeClosedErr();
      },
    } as unknown as Db,
    async runInTransaction() {
      throw makeClosedErr();
    },
  };

  const handler = createInProcessAffiliateHandler(
    () => staleMongo,
    TEST_CONFIG,
    async () => {
      refreshCount += 1;
      return mongo;
    }
  );

  const reserved = await handler.reserveReferral({
    confirmationToken: verified.confirmationToken,
    email: 'new-signup@example.com',
    phone: '+2348012345678',
  });
  assert.equal(reserved.ok, true);
  assert.equal(refreshCount, 1);
});

test('purgeDeletedCustomer completely wipes deleted user from all affiliate collections while keeping others and primary owner intact', async () => {
  const { mongo } = createInMemoryMongoContext('phantom_sessions');
  await seedAffiliateDefaults(mongo.db, TEST_CONFIG.superAdminEmail);
  const owner = await resolveAffiliateAdmin(
    mongo.db,
    { uid: 'uid_owner_pg', email: TEST_CONFIG.superAdminEmail, emailVerified: true, name: 'Owner' },
    TEST_CONFIG.superAdminEmail
  );
  assert.ok(owner);
  await updateAffiliateSettings(mongo.db, owner, { programOpen: true });

  const victim = {
    uid: 'uid_victim_pg',
    email: 'victim@example.com',
    emailVerified: true,
    name: 'Victim User',
  };
  const keeper = {
    uid: 'uid_keeper_pg',
    email: 'keeper@example.com',
    emailVerified: true,
    name: 'Keeper User',
  };

  await applyForAffiliateProgram(mongo.db, victim, { displayName: 'Victim User' });
  await applyForAffiliateProgram(mongo.db, keeper, { displayName: 'Keeper User' });
  await approveAffiliateApplication(mongo, keeper.uid, owner);
  await upsertAffiliateAdmin(mongo.db, owner, TEST_CONFIG.superAdminEmail, {
    email: victim.email,
    uid: victim.uid,
    role: 'affiliate_auditor',
    active: true,
  });

  // Add victim reservation/attribution/commission/ledger/withdrawal records
  const emailHash = hashAffiliateEmail(victim.email, TEST_CONFIG.hashSalt);
  await mongo.db.collection<Doc>(AFFILIATE_COLLECTIONS.referralReservations).insertOne({
    _id: 'res_victim_1',
    customerUid: victim.uid,
    affiliateUid: keeper.uid,
    emailHash,
    status: 'reserved',
  });
  await mongo.db.collection<Doc>(AFFILIATE_COLLECTIONS.attributions).insertOne({
    _id: 'attr_victim_1',
    customerUid: victim.uid,
    affiliateUid: keeper.uid,
  });
  await mongo.db.collection<Doc>(AFFILIATE_COLLECTIONS.affiliateStats).insertOne({
    _id: victim.uid,
    totalEarnedMinor: 0,
    availableBalanceMinor: 0,
    reservedBalanceMinor: 0,
    totalWithdrawnMinor: 0,
  });
  await mongo.db.collection<Doc>(AFFILIATE_COLLECTIONS.commissions).insertOne({
    _id: 'com_victim_1',
    affiliateUid: victim.uid,
    customerUid: keeper.uid,
  });
  await mongo.db.collection<Doc>(AFFILIATE_COLLECTIONS.affiliateLedger).insertOne({
    _id: 'led_victim_1',
    affiliateUid: victim.uid,
  });
  await mongo.db.collection<Doc>(AFFILIATE_COLLECTIONS.withdrawals).insertOne({
    _id: 'wd_victim_1',
    affiliateUid: victim.uid,
    status: 'rejected',
  });

  const handler = createInProcessAffiliateHandler(() => mongo, TEST_CONFIG);
  const purged = await handler.purgeDeletedCustomer!({
    uid: victim.uid,
    email: victim.email,
    phone: '+2348011112222',
    actorUid: owner.uid,
  });
  assert.ok(purged.deletedTotal >= 8);

  // Victim must be gone from EVERY affiliate collection
  assert.equal(await mongo.db.collection<Doc>(AFFILIATE_COLLECTIONS.affiliateProfiles).findOne({ _id: victim.uid }), null);
  assert.equal(await mongo.db.collection<Doc>(AFFILIATE_COLLECTIONS.affiliateStats).findOne({ _id: victim.uid }), null);
  assert.equal(await mongo.db.collection<Doc>(AFFILIATE_COLLECTIONS.affiliateAdmins).findOne({ _id: victim.uid }), null);
  assert.equal(await mongo.db.collection<Doc>(AFFILIATE_COLLECTIONS.referralReservations).findOne({ _id: 'res_victim_1' }), null);
  assert.equal(await mongo.db.collection<Doc>(AFFILIATE_COLLECTIONS.attributions).findOne({ _id: 'attr_victim_1' }), null);
  assert.equal(await mongo.db.collection<Doc>(AFFILIATE_COLLECTIONS.commissions).findOne({ _id: 'com_victim_1' }), null);
  assert.equal(await mongo.db.collection<Doc>(AFFILIATE_COLLECTIONS.affiliateLedger).findOne({ _id: 'led_victim_1' }), null);
  assert.equal(await mongo.db.collection<Doc>(AFFILIATE_COLLECTIONS.withdrawals).findOne({ _id: 'wd_victim_1' }), null);

  // Keeper and primary owner remain untouched
  assert.ok(await mongo.db.collection<Doc>(AFFILIATE_COLLECTIONS.affiliateProfiles).findOne({ _id: keeper.uid }));
  assert.ok(
    await mongo.db
      .collection<Doc>(AFFILIATE_COLLECTIONS.affiliateAdmins)
      .findOne({ email: TEST_CONFIG.superAdminEmail })
  );
});

test('deleteAffiliateCompletely erases affiliate code, balances, withdrawals, and history while keeping other affiliates and admin roles intact', async () => {
  const { mongo } = createInMemoryMongoContext('phantom_sessions');
  await seedAffiliateDefaults(mongo.db, TEST_CONFIG.superAdminEmail);
  const owner = await resolveAffiliateAdmin(
    mongo.db,
    { uid: 'uid_owner_del', email: TEST_CONFIG.superAdminEmail, emailVerified: true, name: 'Owner' },
    TEST_CONFIG.superAdminEmail
  );
  assert.ok(owner);
  await updateAffiliateSettings(mongo.db, owner, { programOpen: true });

  const target = {
    uid: 'uid_aff_del',
    email: 'affdel@example.com',
    emailVerified: true,
    name: 'Delete Me Affiliate',
  };
  const bystander = {
    uid: 'uid_aff_keep',
    email: 'affkeep@example.com',
    emailVerified: true,
    name: 'Keep Me Affiliate',
  };

  await applyForAffiliateProgram(mongo.db, target, { displayName: target.name });
  const approvedTarget = await approveAffiliateApplication(mongo, target.uid, owner);
  assert.ok(approvedTarget.referralCode);

  await applyForAffiliateProgram(mongo.db, bystander, { displayName: bystander.name });
  const approvedBystander = await approveAffiliateApplication(mongo, bystander.uid, owner);

  // Confirm old code is initially valid
  const beforeVerify = await verifyPublicReferralCode(
    mongo.db,
    TEST_CONFIG.referralTokenSecret,
    approvedTarget.referralCode
  );
  assert.equal(beforeVerify.valid, true);

  await mongo.db.collection<Doc>(AFFILIATE_COLLECTIONS.withdrawals).insertOne({
    _id: 'wd_pending_del',
    affiliateUid: target.uid,
    status: 'pending',
    amountMinor: 50000,
  });
  await mongo.db.collection<Doc>(AFFILIATE_COLLECTIONS.withdrawals).insertOne({
    _id: 'wd_processing_del',
    affiliateUid: target.uid,
    status: 'processing',
    amountMinor: 25000,
  });
  await mongo.db.collection<Doc>(AFFILIATE_COLLECTIONS.commissions).insertOne({
    _id: 'com_del_1',
    affiliateUid: target.uid,
    status: 'earned',
  });
  await mongo.db.collection<Doc>(AFFILIATE_COLLECTIONS.affiliateLedger).insertOne({
    _id: 'led_del_1',
    affiliateUid: target.uid,
  });
  await mongo.db.collection<Doc>(AFFILIATE_COLLECTIONS.attributions).insertOne({
    _id: 'cust_referred_by_del',
    affiliateUid: target.uid,
    referralCode: approvedTarget.referralCode,
  });
  await mongo.db.collection<Doc>(AFFILIATE_COLLECTIONS.referralReservations).insertOne({
    _id: 'res_by_del',
    affiliateUid: target.uid,
    referralCode: approvedTarget.referralCode,
    status: 'reserved',
  });
  // Add an attribution where target was REFERRED by bystander — must stay untouched
  await mongo.db.collection<Doc>(AFFILIATE_COLLECTIONS.attributions).insertOne({
    _id: target.uid,
    affiliateUid: bystander.uid,
    referralCode: approvedBystander.referralCode,
  });

  const result = await deleteAffiliateCompletely(mongo, target.uid, owner, 'Reset affiliate account');
  assert.equal(result.deletedUid, target.uid);
  assert.equal(result.deletedCode, approvedTarget.referralCode);
  assert.equal(result.deletedCounts.profiles, 1);
  assert.equal(result.deletedCounts.stats, 1);
  assert.equal(result.deletedCounts.withdrawals, 2);
  assert.equal(result.deletedCounts.commissions, 1);
  assert.equal(result.deletedCounts.ledger, 1);
  assert.equal(result.deletedCounts.attributions, 1);
  assert.equal(result.deletedCounts.referralReservations, 1);

  // Old code must immediately return invalid
  const afterVerify = await verifyPublicReferralCode(
    mongo.db,
    TEST_CONFIG.referralTokenSecret,
    approvedTarget.referralCode
  );
  assert.equal(afterVerify.valid, false);

  // Customer can re-apply fresh with zero balance and no profile
  const meAfter = await getAffiliateMe(mongo.db, target);
  assert.equal(meAfter.profile, null);
  assert.equal(meAfter.stats.availableBalanceMinor, 0);
  assert.equal(meAfter.stats.totalEarnedMinor, 0);

  // Audit log recorded
  const auditEntry = await mongo.db
    .collection<Doc>(AFFILIATE_COLLECTIONS.auditLogs)
    .findOne({ action: 'affiliate_deleted_by_admin', targetId: target.uid });
  assert.ok(auditEntry);

  // Bystander and bystander's attribution of target remain intact
  assert.ok(
    await mongo.db
      .collection<Doc>(AFFILIATE_COLLECTIONS.affiliateProfiles)
      .findOne({ _id: bystander.uid })
  );
  assert.ok(
    await mongo.db.collection<Doc>(AFFILIATE_COLLECTIONS.attributions).findOne({ _id: target.uid })
  );
});




