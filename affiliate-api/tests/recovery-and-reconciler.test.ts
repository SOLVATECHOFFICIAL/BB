import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hashEmail, hashPhone } from '../src/crypto.ts';
import { ensureCollectionsAndIndexes, seedAffiliateDefaults } from '../src/db/bootstrap.ts';
import { COLLECTIONS } from '../src/db/schema.ts';
import {
  approveAffiliateApplication,
  updateAffiliateSettings,
} from '../src/services/adminService.ts';
import { applyForAffiliateProgram } from '../src/services/affiliateService.ts';
import {
  finalizeReferralAttribution,
  releaseReferralReservation,
  reserveReferralAttribution,
  verifyPublicReferralCode,
} from '../src/services/attributionService.ts';
import { runLedgerConservationAudit } from '../src/services/ledgerService.ts';
import { runReconciliationCycle } from '../src/services/reconciler.ts';
import type { AttributionDoc, ReferralReservationDoc, SyncStateDoc } from '../src/types.ts';
import { createInMemoryMongoContext } from './helpers/inMemoryMongo.ts';

const SECRET = '1'.repeat(64);
const SALT = '2'.repeat(64);
const SUPER_ADMIN = { uid: 'adm_1', email: 'solvatechofficial@gmail.com', role: 'super_admin' as const };

async function setupTwoAffiliates() {
  const mongo = createInMemoryMongoContext();
  await ensureCollectionsAndIndexes(mongo.db);
  await seedAffiliateDefaults(mongo.db, 'solvatechofficial@gmail.com');
  await updateAffiliateSettings(mongo.db, SUPER_ADMIN, { programOpen: true });

  await applyForAffiliateProgram(
    mongo.db,
    { uid: 'aff_a', email: 'a@example.com', emailVerified: true, name: 'Partner A' },
    { displayName: 'Partner A' }
  );
  const affA = await approveAffiliateApplication(mongo, 'aff_a', SUPER_ADMIN);

  await applyForAffiliateProgram(
    mongo.db,
    { uid: 'aff_b', email: 'b@example.com', emailVerified: true, name: 'Partner B' },
    { displayName: 'Partner B' }
  );
  const affB = await approveAffiliateApplication(mongo, 'aff_b', SUPER_ADMIN);

  return { mongo, affA, affB };
}

test('Permanent attribution locks original referrer and blocks self-referral and reassignment', async () => {
  const { mongo, affA, affB } = await setupTwoAffiliates();

  const verA = await verifyPublicReferralCode(mongo.db, SECRET, affA.referralCode);
  assert.equal(verA.valid, true);
  if (!verA.valid) throw new Error('expected valid');

  // Self-referral blocked at reserve
  await assert.rejects(() =>
    reserveReferralAttribution(mongo, {
      referralTokenSecret: SECRET,
      hashSalt: SALT,
      confirmationToken: verA.confirmationToken,
      email: 'a@example.com',
      phone: '+2348011112222',
    })
  );

  // Reserve for legitimate customer
  const resA = await reserveReferralAttribution(mongo, {
    referralTokenSecret: SECRET,
    hashSalt: SALT,
    confirmationToken: verA.confirmationToken,
    email: 'customer@example.com',
    phone: '+2348033334444',
  });

  // Finalize for Partner A
  const finA = await finalizeReferralAttribution(mongo, {
    reservationId: resA.reservationId,
    customerUid: 'cust_perm',
    email: 'customer@example.com',
    phone: '+2348033334444',
    hashSalt: SALT,
  });
  assert.equal(finA.outcome, 'attributed');
  assert.equal(finA.attribution?.affiliateUid, 'aff_a');

  // Cannot release an already finalized reservation
  const rel = await releaseReferralReservation(mongo.db, { reservationId: resA.reservationId });
  assert.equal(rel.released, false);
  assert.equal(rel.status, 'finalized');

  // Partner B tries to claim same customer later -> original Partner A stays locked forever!
  const verB = await verifyPublicReferralCode(mongo.db, SECRET, affB.referralCode);
  assert.equal(verB.valid, true);
  if (!verB.valid) throw new Error('expected valid');
  const resB = await reserveReferralAttribution(mongo, {
    referralTokenSecret: SECRET,
    hashSalt: SALT,
    confirmationToken: verB.confirmationToken,
    email: 'customer@example.com',
    phone: '+2348033334444',
  });
  const finB = await finalizeReferralAttribution(mongo, {
    reservationId: resB.reservationId,
    customerUid: 'cust_perm',
    email: 'customer@example.com',
    phone: '+2348033334444',
    hashSalt: SALT,
  });
  assert.equal(finB.outcome, 'already_attributed');
  assert.equal(finB.attribution?.affiliateUid, 'aff_a');

  await mongo.close();
});

test('Registration crash recovery and pending-purchase reconciliation recover after outage with strict ACK gating', async () => {
  const { mongo, affA } = await setupTwoAffiliates();

  // Simulate: referral reserved -> Firebase/Firestore registered -> Railway crashed BEFORE /finalize!
  const ver = await verifyPublicReferralCode(mongo.db, SECRET, affA.referralCode);
  assert.equal(ver.valid, true);
  if (!ver.valid) throw new Error('expected valid');

  const email = 'crashed@example.com';
  const phone = '+2348055556666';
  const reserved = await reserveReferralAttribution(mongo, {
    referralTokenSecret: SECRET,
    hashSalt: SALT,
    confirmationToken: ver.confirmationToken,
    email,
    phone,
  });

  // Verify reservation stays durable (status='reserved', retainUntil >= +14 days)
  const storedRes = await mongo.db
    .collection<ReferralReservationDoc>(COLLECTIONS.referralReservations)
    .findOne({ _id: reserved.reservationId });
  assert.equal(storedRes?.status, 'reserved');
  assert.ok(storedRes && storedRes.retainUntil.getTime() - storedRes.reservedAt.getTime() >= 13 * 24 * 60 * 60_000);

  // Step 1: PHANTOM outage -> reconciliation records error and sends ZERO ACKs
  const outageReport = await runReconciliationCycle(mongo, {
    phantomBaseUrl: 'https://phantom.example.com',
    phantomInternalSecret: 's'.repeat(64),
    hashSalt: SALT,
    intervalMs: 600_000,
    fetchImpl: async () => new Response('down', { status: 503 }),
  });
  assert.equal(outageReport.status, 'error');
  assert.equal(outageReport.purchasesAcked, 0);

  const errState = await mongo.db
    .collection<SyncStateDoc>(COLLECTIONS.syncState)
    .findOne({ _id: 'phantom_sync' });
  assert.equal(errState?.lastStatus, 'error');

  // Step 2: PHANTOM recovers -> reconciler recovers crashed attribution FIRST or commits pending purchase & ACKs!
  const ackedPayloads: unknown[] = [];
  const recoverReport = await runReconciliationCycle(mongo, {
    phantomBaseUrl: 'https://phantom.example.com',
    phantomInternalSecret: 's'.repeat(64),
    hashSalt: SALT,
    intervalMs: 600_000,
    fetchImpl: async (input, init) => {
      const url = String(input);
      if (url.includes('/api/internal/affiliate-sync/purchases')) {
        return new Response(
          JSON.stringify({
            events: [
              {
                eventId: 'ev_rec_key_1',
                sourceType: 'paid_license_key',
                sourceId: 'hash_rec_1',
                customerUid: 'cust_crashed',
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
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/api/internal/affiliate-sync/ack')) {
        ackedPayloads.push(JSON.parse(String(init?.body ?? '{}')));
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      if (url.includes('/api/internal/affiliate-sync/verify-registration')) {
        assert.ok(url.includes(`emailHash=${hashEmail(email, SALT)}`));
        assert.ok(url.includes(`phoneHash=${hashPhone(phone, SALT)}`));
        return new Response(
          JSON.stringify({ found: true, customerUid: 'cust_crashed', email, phone }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('not found', { status: 404 });
    },
  });

  assert.equal(recoverReport.status, 'ok');
  assert.equal(recoverReport.reservationsRecovered, 1);
  assert.equal(recoverReport.purchasesAcked, 1);
  assert.equal(ackedPayloads.length, 1);

  const recoveredAttr = await mongo.db
    .collection<AttributionDoc>(COLLECTIONS.attributions)
    .findOne({ _id: 'cust_crashed' });
  assert.equal(recoveredAttr?.affiliateUid, 'aff_a');
  assert.equal(recoveredAttr?.finalizedVia, 'reconciler');

  const audit = await runLedgerConservationAudit(mongo.db);
  assert.equal(audit.allValid, true);
  assert.equal(audit.totals.totalEarnedMinor, 30_000);
  assert.equal(audit.totals.availableBalanceMinor, 30_000);

  await mongo.close();
});
