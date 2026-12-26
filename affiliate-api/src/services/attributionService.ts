import type { Db } from 'mongodb';
import {
  RESERVATION_CONFIRM_WINDOW_MS,
  RESERVATION_RETAIN_MS,
} from '../config.ts';
import {
  generateId,
  hashEmail,
  hashPhone,
  isMongoDuplicateKeyError,
  normalizeReferralCode,
  sanitizeMongoSafeString,
  signReferralToken,
  verifyReferralToken,
} from '../crypto.ts';
import type { MongoContext } from '../db/mongoClient.ts';
import { COLLECTIONS } from '../db/schema.ts';
import {
  AffiliateHttpError,
  type AffiliateProfileDoc,
  type AffiliateStatsDoc,
  type AttributionDoc,
  type AttributionFinalizedVia,
  type ReferralReservationDoc,
} from '../types.ts';
import { appendAuditLog } from './auditService.ts';

export async function verifyPublicReferralCode(
  db: Db,
  referralTokenSecret: string,
  rawCode: unknown,
  nowMs = Date.now()
): Promise<
  | { valid: true; displayName: string; confirmationToken: string; expiresAt: string }
  | { valid: false; reason: string }
> {
  const code = normalizeReferralCode(rawCode);
  if (!code || code.length < 4 || code.length > 24) {
    return { valid: false, reason: 'Referral code not found.' };
  }

  // Strictly match active affiliates with assigned referral codes.
  // Suspended affiliates keep their link & referral eligibility active per blueprint.
  const profile = await db
    .collection<AffiliateProfileDoc>(COLLECTIONS.affiliateProfiles)
    .findOne({ referralCode: code, status: 'active' });

  if (!profile || !profile.referralCode) {
    return { valid: false, reason: 'Referral code not found.' };
  }

  const signed = signReferralToken({
    secret: referralTokenSecret,
    referralCode: profile.referralCode,
    affiliateUid: profile._id,
    displayName: profile.displayName,
    nowMs,
  });

  // Zero PII returned: only valid flag, public display name, and signed confirmation token.
  return {
    valid: true,
    displayName: profile.displayName,
    confirmationToken: signed.token,
    expiresAt: signed.expiresAt.toISOString(),
  };
}

export async function reserveReferralAttribution(
  mongo: MongoContext,
  params: {
    referralTokenSecret: string;
    hashSalt: string;
    confirmationToken: string;
    email?: string | null;
    phone?: string | null;
    nowMs?: number;
  }
): Promise<{
  reservationId: string;
  referralCode: string;
  confirmWindowEndsAt: string;
  retainUntil: string;
}> {
  const nowMs = params.nowMs ?? Date.now();
  const verified = verifyReferralToken({
    secret: params.referralTokenSecret,
    token: params.confirmationToken,
    nowMs,
  });
  if (!verified.valid) {
    throw new AffiliateHttpError(400, 'INVALID_REFERRAL_TOKEN', verified.reason);
  }

  const { payload, tokenHash } = verified;
  const expectedEmailHash = hashEmail(params.email, params.hashSalt);
  const expectedPhoneHash = hashPhone(params.phone, params.hashSalt);

  const profile = await mongo.db
    .collection<AffiliateProfileDoc>(COLLECTIONS.affiliateProfiles)
    .findOne({ _id: payload.aff, referralCode: payload.code, status: 'active' });

  if (!profile) {
    throw new AffiliateHttpError(404, 'AFFILIATE_NOT_ACTIVE', 'Referring affiliate is not active.');
  }

  // Self-referral check by email before user creation.
  if (params.email && profile.email.trim().toLowerCase() === params.email.trim().toLowerCase()) {
    throw new AffiliateHttpError(409, 'SELF_REFERRAL_BLOCKED', 'You cannot refer your own account.');
  }

  // Block deleted/re-registered phone reuse loop only when phone hash already matches affiliate's own attribution or self.
  const now = new Date(nowMs);
  const confirmWindowEndsAt = new Date(nowMs + RESERVATION_CONFIRM_WINDOW_MS);
  const retainUntil = new Date(nowMs + RESERVATION_RETAIN_MS);

  const reservations = mongo.db.collection<ReferralReservationDoc>(COLLECTIONS.referralReservations);

  // Idempotency if PHANTOM retries reserve with the exact same confirmationToken.
  const existing = await reservations.findOne({ tokenHash });
  if (existing) {
    if (existing.status === 'released') {
      throw new AffiliateHttpError(409, 'RESERVATION_RELEASED', 'Referral confirmation was already released.');
    }
    return {
      reservationId: existing._id,
      referralCode: existing.referralCode,
      confirmWindowEndsAt: existing.confirmWindowEndsAt.toISOString(),
      retainUntil: existing.retainUntil.toISOString(),
    };
  }

  const doc: ReferralReservationDoc = {
    _id: generateId('res', 12),
    referralCode: profile.referralCode!,
    affiliateUid: profile._id,
    tokenHash,
    status: 'reserved',
    customerUid: null,
    expectedEmailHash,
    expectedPhoneHash,
    reservedAt: now,
    confirmWindowEndsAt,
    finalizedAt: null,
    releasedAt: null,
    retainUntil,
    resolutionNote: null,
  };

  try {
    await reservations.insertOne(doc);
  } catch (err) {
    if (isMongoDuplicateKeyError(err)) {
      const raced = await reservations.findOne({ tokenHash });
      if (raced) {
        return {
          reservationId: raced._id,
          referralCode: raced.referralCode,
          confirmWindowEndsAt: raced.confirmWindowEndsAt.toISOString(),
          retainUntil: raced.retainUntil.toISOString(),
        };
      }
    }
    throw err;
  }

  return {
    reservationId: doc._id,
    referralCode: doc.referralCode,
    confirmWindowEndsAt: confirmWindowEndsAt.toISOString(),
    retainUntil: retainUntil.toISOString(),
  };
}

export async function finalizeReferralAttribution(
  mongo: MongoContext,
  params: {
    reservationId: string;
    customerUid: string;
    email?: string | null;
    phone?: string | null;
    hashSalt: string;
    finalizedVia?: AttributionFinalizedVia;
    nowMs?: number;
  }
): Promise<{
  outcome: 'attributed' | 'already_attributed' | 'self_referral_blocked';
  attribution: AttributionDoc | null;
}> {
  const reservationId = sanitizeMongoSafeString(params.reservationId, 128);
  const customerUid = sanitizeMongoSafeString(params.customerUid, 128);
  if (!reservationId || !customerUid) {
    throw new AffiliateHttpError(400, 'INVALID_INPUT', 'reservationId and customerUid are required.');
  }

  const nowMs = params.nowMs ?? Date.now();
  const now = new Date(nowMs);
  const finalizedVia: AttributionFinalizedVia = params.finalizedVia ?? 'inline';
  const emailHash = hashEmail(params.email, params.hashSalt);
  const phoneHash = hashPhone(params.phone, params.hashSalt);

  return mongo.runInTransaction(async (session) => {
    const reservations = mongo.db.collection<ReferralReservationDoc>(COLLECTIONS.referralReservations);
    const attributions = mongo.db.collection<AttributionDoc>(COLLECTIONS.attributions);
    const profiles = mongo.db.collection<AffiliateProfileDoc>(COLLECTIONS.affiliateProfiles);
    const stats = mongo.db.collection<AffiliateStatsDoc>(COLLECTIONS.affiliateStats);

    // Hard rule: a customer can have only one original referrer for life.
    const existingAttr = await attributions.findOne({ _id: customerUid }, { session });
    if (existingAttr) {
      return { outcome: 'already_attributed' as const, attribution: existingAttr };
    }

    const resDoc = await reservations.findOne({ _id: reservationId }, { session });
    if (!resDoc) {
      throw new AffiliateHttpError(404, 'RESERVATION_NOT_FOUND', 'Referral reservation not found.');
    }

    if (resDoc.status === 'finalized' && resDoc.customerUid === customerUid) {
      const attr = await attributions.findOne({ _id: customerUid }, { session });
      return { outcome: 'already_attributed' as const, attribution: attr };
    }

    if (resDoc.status === 'finalized' && resDoc.customerUid && resDoc.customerUid !== customerUid) {
      throw new AffiliateHttpError(
        409,
        'RESERVATION_ALREADY_USED',
        'This referral reservation is already finalized for another customer.'
      );
    }

    if (resDoc.status === 'released') {
      throw new AffiliateHttpError(
        409,
        'RESERVATION_RELEASED',
        'This referral reservation was released after a failed registration.'
      );
    }

    const profile = await profiles.findOne({ _id: resDoc.affiliateUid }, { session });
    if (!profile) {
      throw new AffiliateHttpError(404, 'AFFILIATE_NOT_FOUND', 'Referring affiliate profile not found.');
    }

    // Strict self-referral blocks at finalization.
    const isSelfByUid = resDoc.affiliateUid === customerUid;
    const isSelfByEmail =
      Boolean(params.email) &&
      profile.email.trim().toLowerCase() === params.email!.trim().toLowerCase();

    if (isSelfByUid || isSelfByEmail) {
      await reservations.updateOne(
        { _id: reservationId },
        {
          $set: {
            status: 'released',
            releasedAt: now,
            retainUntil: new Date(nowMs + RESERVATION_RETAIN_MS),
            resolutionNote: isSelfByUid ? 'self_referral_uid' : 'self_referral_email',
          },
        },
        { session }
      );
      return { outcome: 'self_referral_blocked' as const, attribution: null };
    }

    // Verify identity hash matches reservation when both sides provide a hash.
    if (resDoc.expectedEmailHash && emailHash && resDoc.expectedEmailHash !== emailHash) {
      throw new AffiliateHttpError(
        409,
        'IDENTITY_MISMATCH',
        'Registration email does not match the reserved referral claim.'
      );
    }
    if (resDoc.expectedPhoneHash && phoneHash && resDoc.expectedPhoneHash !== phoneHash) {
      throw new AffiliateHttpError(
        409,
        'IDENTITY_MISMATCH',
        'Registration phone number does not match the reserved referral claim.'
      );
    }

    const attribution: AttributionDoc = {
      _id: customerUid,
      affiliateUid: resDoc.affiliateUid,
      affiliateDisplayName: profile.displayName,
      referralCode: resDoc.referralCode,
      reservationId: resDoc._id,
      phoneHash: phoneHash ?? resDoc.expectedPhoneHash,
      emailHash: emailHash ?? resDoc.expectedEmailHash,
      attributedAt: now,
      finalizedVia,
      source: 'registration',
    };

    try {
      await attributions.insertOne(attribution, { session });
    } catch (err) {
      if (isMongoDuplicateKeyError(err)) {
        const raced = await attributions.findOne({ _id: customerUid }, { session });
        return { outcome: 'already_attributed' as const, attribution: raced };
      }
      throw err;
    }

    await reservations.updateOne(
      { _id: reservationId },
      {
        $set: {
          status: 'finalized',
          customerUid,
          finalizedAt: now,
          resolutionNote: `finalized_via:${finalizedVia}`,
        },
      },
      { session }
    );

    const existingStats = await stats.findOne({ _id: resDoc.affiliateUid }, { session });
    if (!existingStats) {
      await stats.insertOne(
        {
          _id: resDoc.affiliateUid,
          totalEarnedMinor: 0,
          availableBalanceMinor: 0,
          reservedBalanceMinor: 0,
          totalWithdrawnMinor: 0,
          referredCustomersCount: 1,
          paidConversionsCount: 0,
          updatedAt: now,
        },
        { session }
      );
    } else {
      await stats.updateOne(
        { _id: resDoc.affiliateUid },
        {
          $inc: { referredCustomersCount: 1 },
          $set: { updatedAt: now },
        },
        { session }
      );
    }

    await appendAuditLog(
      mongo.db,
      {
        actorUid: 'system:phantom',
        actorRole: 'internal_service',
        action: 'attribution_finalized',
        targetType: 'attribution',
        targetId: customerUid,
        after: {
          affiliateUid: resDoc.affiliateUid,
          referralCode: resDoc.referralCode,
          reservationId: resDoc._id,
          finalizedVia,
        },
      },
      session
    );

    return { outcome: 'attributed' as const, attribution };
  });
}

export async function releaseReferralReservation(
  db: Db,
  params: { reservationId: string; reason?: string | null; nowMs?: number }
): Promise<{ released: boolean; status: string }> {
  const reservationId = sanitizeMongoSafeString(params.reservationId, 128);
  if (!reservationId) {
    throw new AffiliateHttpError(400, 'INVALID_INPUT', 'reservationId is required.');
  }
  const nowMs = params.nowMs ?? Date.now();
  const reservations = db.collection<ReferralReservationDoc>(COLLECTIONS.referralReservations);
  const existing = await reservations.findOne({ _id: reservationId });
  if (!existing) {
    return { released: false, status: 'not_found' };
  }
  if (existing.status === 'finalized') {
    // Safety rule: never release an already finalized attribution claim.
    return { released: false, status: 'finalized' };
  }
  if (existing.status === 'released') {
    return { released: true, status: 'released' };
  }

  await reservations.updateOne(
    { _id: reservationId, status: 'reserved' },
    {
      $set: {
        status: 'released',
        releasedAt: new Date(nowMs),
        retainUntil: new Date(nowMs + RESERVATION_RETAIN_MS),
        resolutionNote: sanitizeMongoSafeString(params.reason ?? 'registration_failed', 200),
      },
    }
  );
  return { released: true, status: 'released' };
}
