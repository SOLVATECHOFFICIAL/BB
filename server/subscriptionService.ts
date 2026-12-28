import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { FieldValue, Timestamp, type Firestore } from 'firebase-admin/firestore';
import type { BaileysManager } from './baileysManager.ts';
import {
  getAdminFirestore,
  isSuperAdminEmail,
  isUserAdmin,
  type VerifiedRequestUser,
} from './firebaseAdmin.ts';
import { createNotification } from './notificationService.ts';
import {
  bumpAdminSyncVersion,
  bumpConfigSyncVersion,
  bumpUserSyncVersion,
} from './adminSyncVersion.ts';
import type { CustomerSessionHooks } from './paymentOrdersService.ts';
import {
  isFirestoreQuotaLikeError,
  isMongoAppStateConfigured,
  mongoGetBotConfigDocStrict,
  mongoLoadAccessCache,
  mongoSaveAccessCache,
  mongoUpsertBotConfigDoc,
} from './mongoAppStateStore.ts';
import { getFreshSeasonUpdateState, getSeasonUpdateState } from './seasonUpdateService.ts';
import {
  buildPurchaseEventFromLicenseCode,
  buildPurchaseEventFromPaymentSubmission,
  emitPurchaseEventNonBlocking,
  isCommissionablePaidLicenseCode,
  isEligiblePaymentSubmissionForAffiliate,
  notifyAffiliatePaidLicensesRevoked,
  toMinorUnits,
} from './affiliateEventClient.ts';
import { getFreeAccessState, getFreeAccessStateSync } from './freeAccessService.ts';
import { resolveSubscriptionPauseInfo } from '../src/utils/freeAccess.ts';
import { computeSeasonalPrice } from '../src/config/update.ts';
import {
  DAY_MS,
  EMPTY_BANK_DETAILS,
  EXISTING_BASE_PLANS,
  FREE_TRIAL_DURATION_MS,
  LIFETIME_PLAN_ID,
  LIFETIME_PLAN_NAME,
  OFFICIAL_SUPPORT_WHATSAPP,
  PHANTOM_PRICING_PLANS,
  PRICING_RULER_MAX_STEP,
  PRICING_RULER_MIN_STEP,
  applyPricingRulerToPrice,
  autoGeneratePlanDetails,
  calculateNextExpiryMs,
  clampPricingRulerStep,
  formatDurationBreakdown,
  getPricingRulerMultiplier,
  maskLicenseCode,
  normalizeLicenseCode,
  sortPlansLowestFirst,
  validateBankDetailsInput,
  validateLicenseCodeFormat,
  validatePaymentSubmissionInput,
  validatePlanInput,
  type ActivationHistoryEntry,
  type BankPaymentDetails,
  type CustomerSubscription,
  type LicenseCodeRecord,
  type PaymentAuditEntry,
  type PaymentSubmission,
  type PaymentSubmissionInput,
  type PlanInput,
  type SubscriptionPlan,
} from '../src/utils/subscription.ts';

export class SubscriptionHttpError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function toIso(value: unknown): string | null {
  if (!value) return null;
  if (typeof value === 'string') return value;
  if (value instanceof Timestamp) return value.toDate().toISOString();
  if (
    typeof value === 'object' &&
    value !== null &&
    'toDate' in value &&
    typeof (value as { toDate?: unknown }).toDate === 'function'
  ) {
    return (value as { toDate: () => Date }).toDate().toISOString();
  }
  return null;
}

function requireDb(): Firestore {
  const db = getAdminFirestore();
  if (!db) {
    throw new SubscriptionHttpError(
      503,
      'ADMIN_NOT_CONFIGURED',
      'Subscription and payment operations require Firebase Admin credentials on the server. Configure FIREBASE_SERVICE_ACCOUNT_JSON or GOOGLE_APPLICATION_CREDENTIALS and try again.'
    );
  }
  return db;
}

function generateSecureLicenseCode(saleType: 'paid' | 'free' = 'free'): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const makeGroup = (len: number) => {
    const bytes = crypto.randomBytes(len);
    let out = '';
    for (let i = 0; i < len; i += 1) {
      out += alphabet[bytes[i] % alphabet.length];
    }
    return out;
  };
  const prefix = saleType === 'paid' ? 'PHM' : 'FREE';
  return `${prefix}-${makeGroup(4)}-${makeGroup(4)}-${makeGroup(4)}`;
}

async function appendAuditLog(
  db: Firestore,
  entry: {
    action: PaymentAuditEntry['action'];
    uid?: string | null;
    actorUid?: string | null;
    paymentId?: string | null;
    note?: string | null;
  }
): Promise<void> {
  await db.collection('paymentAuditLogs').add({
    action: entry.action,
    uid: entry.uid ?? null,
    actorUid: entry.actorUid ?? null,
    paymentId: entry.paymentId ?? null,
    note: entry.note ? String(entry.note).slice(0, 500) : null,
    createdAt: FieldValue.serverTimestamp(),
  });
}

function mapPlanDoc(id: string, data: Record<string, unknown>): SubscriptionPlan {
  const price = typeof data.price === 'number' && Number.isFinite(data.price) ? data.price : null;
  const basePrice =
    typeof data.basePrice === 'number' && Number.isFinite(data.basePrice) && data.basePrice > 0
      ? data.basePrice
      : price;
  return {
    id,
    name: typeof data.name === 'string' ? data.name : id,
    price,
    basePrice,
    currency: typeof data.currency === 'string' ? data.currency : 'NGN',
    durationDays: typeof data.durationDays === 'number' ? data.durationDays : 30,
    description: typeof data.description === 'string' ? data.description : '',
    features: Array.isArray(data.features)
      ? data.features.filter((f): f is string => typeof f === 'string')
      : [],
    active: Boolean(data.active),
    sortOrder: typeof data.sortOrder === 'number' ? data.sortOrder : 0,
    updatedAt: toIso(data.updatedAt),
  };
}

function mapPaymentDoc(id: string, data: Record<string, unknown>): PaymentSubmission {
  return {
    id,
    uid: typeof data.uid === 'string' ? data.uid : '',
    customerName: typeof data.customerName === 'string' ? data.customerName : '',
    customerEmail: typeof data.customerEmail === 'string' ? data.customerEmail : '',
    planId: typeof data.planId === 'string' ? data.planId : '',
    planName: typeof data.planName === 'string' ? data.planName : '',
    planDurationDays: typeof data.planDurationDays === 'number' ? data.planDurationDays : 30,
    expectedAmount:
      typeof data.expectedAmount === 'number' && Number.isFinite(data.expectedAmount)
        ? data.expectedAmount
        : null,
    originalAmount:
      typeof data.originalAmount === 'number' && Number.isFinite(data.originalAmount)
        ? data.originalAmount
        : null,
    discountPercent:
      typeof data.discountPercent === 'number' && Number.isFinite(data.discountPercent)
        ? data.discountPercent
        : 0,
    affiliateSyncStatus:
      data.affiliateSyncStatus === 'pending' || data.affiliateSyncStatus === 'synced'
        ? data.affiliateSyncStatus
        : 'none',
    currency: typeof data.currency === 'string' ? data.currency : 'NGN',
    senderAccountName: typeof data.senderAccountName === 'string' ? data.senderAccountName : '',
    senderBank: typeof data.senderBank === 'string' ? data.senderBank : '',
    amountTransferred: typeof data.amountTransferred === 'number' ? data.amountTransferred : 0,
    transactionReference:
      typeof data.transactionReference === 'string' ? data.transactionReference : '',
    paymentDate: typeof data.paymentDate === 'string' ? data.paymentDate : '',
    status:
      data.status === 'approved' || data.status === 'rejected' ? data.status : 'pending',
    adminNote: typeof data.adminNote === 'string' ? data.adminNote : null,
    reviewedBy: typeof data.reviewedBy === 'string' ? data.reviewedBy : null,
    reviewedAt: toIso(data.reviewedAt),
    appliedToSubscription: Boolean(data.appliedToSubscription),
    createdAt: toIso(data.createdAt),
    updatedAt: toIso(data.updatedAt),
  };
}

function mapSubscriptionDoc(uid: string, data?: Record<string, unknown>): CustomerSubscription {
  if (!data) {
    return {
      uid,
      planId: null,
      planName: null,
      status: 'none',
      durationDays: null,
      isLifetime: false,
      activatedAt: null,
      expiresAt: null,
      trialEligible: true,
      trialUsed: false,
      trialStartedAt: null,
      trialExpiresAt: null,
      lastPaymentId: null,
      lastLicenseId: null,
      updatedAt: null,
    };
  }
  const status =
    data.status === 'active' ||
    data.status === 'trial_active' ||
    data.status === 'trial_expired' ||
    data.status === 'pending_payment' ||
    data.status === 'expired' ||
    data.status === 'suspended'
      ? data.status
      : 'none';
  return {
    uid,
    planId: typeof data.planId === 'string' ? data.planId : null,
    planName: typeof data.planName === 'string' ? data.planName : null,
    status,
    durationDays: typeof data.durationDays === 'number' ? data.durationDays : null,
    isLifetime: Boolean(data.isLifetime || data.planId === LIFETIME_PLAN_ID),
    activatedAt: toIso(data.activatedAt),
    expiresAt: toIso(data.expiresAt),
    trialEligible: typeof data.trialEligible === 'boolean' ? data.trialEligible : !data.trialUsed,
    trialUsed: Boolean(data.trialUsed),
    trialStartedAt: toIso(data.trialStartedAt),
    trialExpiresAt: toIso(data.trialExpiresAt),
    lastPaymentId: typeof data.lastPaymentId === 'string' ? data.lastPaymentId : null,
    lastLicenseId: typeof data.lastLicenseId === 'string' ? data.lastLicenseId : null,
    freeAccessClockAnchorMs:
      typeof data.freeAccessClockAnchorMs === 'number' &&
      Number.isFinite(data.freeAccessClockAnchorMs)
        ? data.freeAccessClockAnchorMs
        : null,
    updatedAt: toIso(data.updatedAt),
  };
}

function mapActivationHistoryDoc(id: string, data: Record<string, unknown>): ActivationHistoryEntry {
  const type =
    data.type === 'trial' || data.type === 'license' ? data.type : 'payment';
  return {
    id,
    uid: typeof data.uid === 'string' ? data.uid : '',
    type,
    planId: typeof data.planId === 'string' ? data.planId : '',
    planName: typeof data.planName === 'string' ? data.planName : '',
    durationMs: typeof data.durationMs === 'number' ? data.durationMs : 0,
    previousExpiresAt: toIso(data.previousExpiresAt),
    newExpiresAt: toIso(data.newExpiresAt) || '',
    sourceRef: typeof data.sourceRef === 'string' ? data.sourceRef : '',
    createdAt: toIso(data.createdAt),
  };
}

/**
 * Grants a one-time server-authoritative 30-minute free trial strictly once
 * after email verification. Never grants a second trial on refresh, logout,
 * reinstall, or existing/previously used accounts.
 */
export async function ensureOneTimeTrialIfEligible(
  db: Firestore,
  user: VerifiedRequestUser
): Promise<CustomerSubscription> {
  if (!user.emailVerified) {
    const snap = await db.collection('subscriptions').doc(user.uid).get();
    return mapSubscriptionDoc(
      user.uid,
      snap.exists ? (snap.data() as Record<string, unknown>) : undefined
    );
  }

  const subRef = db.collection('subscriptions').doc(user.uid);
  const nowMs = Date.now();

  const result = await db.runTransaction(async (tx) => {
    const snap = await tx.get(subRef);
    if (snap.exists) {
      return {
        granted: false,
        sub: mapSubscriptionDoc(user.uid, snap.data() as Record<string, unknown>),
      };
    }

    const trialEndsMs = nowMs + FREE_TRIAL_DURATION_MS;
    const serverNow = FieldValue.serverTimestamp();
    const startTs = Timestamp.fromMillis(nowMs);
    const endTs = Timestamp.fromMillis(trialEndsMs);

    tx.create(subRef, {
      uid: user.uid,
      planId: 'free_trial_30m',
      planName: '30-Minute Free Trial',
      status: 'trial_active',
      durationDays: 0,
      activatedAt: startTs,
      expiresAt: endTs,
      trialEligible: false,
      trialUsed: true,
      trialStartedAt: startTs,
      trialExpiresAt: endTs,
      lastPaymentId: null,
      lastLicenseId: null,
      freeAccessClockAnchorMs: nowMs,
      updatedAt: serverNow,
    });

    const histRef = db.collection('activationHistory').doc();
    tx.create(histRef, {
      uid: user.uid,
      type: 'trial',
      planId: 'free_trial_30m',
      planName: '30-Minute Free Trial',
      durationMs: FREE_TRIAL_DURATION_MS,
      previousExpiresAt: null,
      newExpiresAt: endTs,
      sourceRef: 'one_time_verified_trial',
      createdAt: serverNow,
    });

    return {
      granted: true,
      sub: {
        uid: user.uid,
        planId: 'free_trial_30m',
        planName: '30-Minute Free Trial',
        status: 'trial_active' as const,
        durationDays: 0,
        activatedAt: new Date(nowMs).toISOString(),
        expiresAt: new Date(trialEndsMs).toISOString(),
        trialEligible: false,
        trialUsed: true,
        trialStartedAt: new Date(nowMs).toISOString(),
        trialExpiresAt: new Date(trialEndsMs).toISOString(),
        lastPaymentId: null,
        lastLicenseId: null,
        freeAccessClockAnchorMs: nowMs,
        updatedAt: new Date(nowMs).toISOString(),
      },
    };
  });

  if (result.granted) {
    await appendAuditLog(db, {
      action: 'approved',
      uid: user.uid,
      actorUid: 'system',
      note: 'Granted one-time 30-minute free trial upon email verification.',
    });
  }

  return result.sub;
}

const CONFIG_CACHE_TTL_MS = 24 * 60 * 60_000;
const CUSTOMER_DASHBOARD_CACHE_TTL_MS = 0; // Always read fresh license state (MongoDB reads are free & instant)
const CUSTOMER_DASHBOARD_CACHE_MAX = 500;

type PlansResult = {
  plans: SubscriptionPlan[];
  source: 'firestore' | 'base_templates';
  adminConfigured: boolean;
  rulerStep: number;
  rulerMultiplier: number;
};

let plansCache: { data: PlansResult; cachedAtMs: number } | null = null;
let plansInFlight: Promise<PlansResult> | null = null;
let plansCacheEpoch = 0;
let pricingRulerCache: { step: number; cachedAtMs: number } | null = null;
let bankDetailsCache: {
  data: { details: BankPaymentDetails; adminConfigured: boolean };
  cachedAtMs: number;
} | null = null;
let bankDetailsInFlight: Promise<{ details: BankPaymentDetails; adminConfigured: boolean }> | null =
  null;

type CustomerDashboardResult = {
  adminConfigured: boolean;
  isAdmin: boolean;
  serverTime: string;
  accountSuspended: boolean;
  suspensionReason: string | null;
  subscription: CustomerSubscription & { suspendedReason?: string | null };
  payments: PaymentSubmission[];
  activationHistory: ActivationHistoryEntry[];
};

const customerDashboardCache = new Map<string, { data: CustomerDashboardResult; cachedAtMs: number }>();
const customerDashboardInFlight = new Map<string, Promise<CustomerDashboardResult>>();

export function invalidatePlansCache(): void {
  plansCacheEpoch += 1;
  plansCache = null;
  plansInFlight = null;
  pricingRulerCache = null;
  bumpConfigSyncVersion();
}

export function invalidateBankDetailsCache(): void {
  bankDetailsCache = null;
  bumpConfigSyncVersion();
}

export function invalidateCustomerDashboardCache(uid?: string): void {
  if (uid) {
    customerDashboardCache.delete(uid);
  } else {
    customerDashboardCache.clear();
  }
  bumpUserSyncVersion(uid);
}

async function readPricingRulerStep(db: Firestore): Promise<number> {
  const now = Date.now();
  if (pricingRulerCache && now - pricingRulerCache.cachedAtMs < CONFIG_CACHE_TTL_MS) {
    return pricingRulerCache.step;
  }
  try {
    const rulerSnap = await db.doc('appConfig/pricingRuler').get();
    const step = !rulerSnap.exists
      ? PRICING_RULER_MIN_STEP
      : typeof rulerSnap.data()?.step === 'number'
      ? clampPricingRulerStep(rulerSnap.data()!.step)
      : PRICING_RULER_MIN_STEP;
    pricingRulerCache = { step, cachedAtMs: now };
    return step;
  } catch {
    return pricingRulerCache?.step ?? PRICING_RULER_MIN_STEP;
  }
}

export async function getPlans(includeInactive = false): Promise<PlansResult> {
  const db = getAdminFirestore();
  if (!db) {
    return {
      plans: sortPlansLowestFirst(PHANTOM_PRICING_PLANS),
      source: 'base_templates',
      adminConfigured: false,
      rulerStep: 0,
      rulerMultiplier: 1,
    };
  }

  const now = Date.now();
  if (plansCache && now - plansCache.cachedAtMs < CONFIG_CACHE_TTL_MS) {
    return {
      ...plansCache.data,
      plans: includeInactive
        ? plansCache.data.plans
        : plansCache.data.plans.filter((p) => p.active),
    };
  }

  if (!plansInFlight) {
    const myEpoch = plansCacheEpoch;
    const run = (async (): Promise<PlansResult> => {
      const [snap, rulerStep] = await Promise.all([
        db.collection('subscriptionPlans').get(),
        readPricingRulerStep(db),
      ]);
      const rulerMultiplier = getPricingRulerMultiplier(rulerStep);

      if (snap.empty) {
        const scaledDefaults = PHANTOM_PRICING_PLANS.map((p) => {
          const base = p.basePrice ?? p.price ?? 0;
          const nextPrice = applyPricingRulerToPrice(base, rulerStep);
          const auto = autoGeneratePlanDetails(nextPrice, p.durationDays);
          return {
            ...p,
            price: nextPrice,
            basePrice: base,
            description: auto.description,
            sortOrder: nextPrice,
          };
        });
        const result: PlansResult = {
          plans: sortPlansLowestFirst(scaledDefaults),
          source: 'base_templates',
          adminConfigured: true,
          rulerStep,
          rulerMultiplier,
        };
        if (myEpoch === plansCacheEpoch) {
          plansCache = { data: result, cachedAtMs: Date.now() };
        }
        return result;
      }

      const mapped = sortPlansLowestFirst(
        snap.docs
          .map((d) => mapPlanDoc(d.id, d.data() as Record<string, unknown>))
          // Lifetime / Unlimited is strictly admin-only and never exposed in the public plan catalog
          .filter((p) => p.id !== LIFETIME_PLAN_ID)
      );
      const result: PlansResult = {
        plans: mapped,
        source: 'firestore',
        adminConfigured: true,
        rulerStep,
        rulerMultiplier,
      };
      if (myEpoch === plansCacheEpoch) {
        plansCache = { data: result, cachedAtMs: Date.now() };
      }
      return result;
    })();
    plansInFlight = run;
    void run.finally(() => {
      if (plansInFlight === run) plansInFlight = null;
    });
  }

  const all = await plansInFlight;
  return {
    ...all,
    plans: includeInactive ? all.plans : all.plans.filter((p) => p.active),
  };
}

export async function getBankPaymentDetails(): Promise<{
  details: BankPaymentDetails;
  adminConfigured: boolean;
}> {
  const db = getAdminFirestore();
  if (!db) {
    return { details: EMPTY_BANK_DETAILS, adminConfigured: false };
  }
  const now = Date.now();
  if (bankDetailsCache && now - bankDetailsCache.cachedAtMs < CONFIG_CACHE_TTL_MS) {
    return bankDetailsCache.data;
  }
  if (bankDetailsInFlight) {
    return bankDetailsInFlight;
  }

  const run = (async () => {
    const snap = await db.doc('appConfig/paymentDetails').get();
    const result = !snap.exists
      ? { details: EMPTY_BANK_DETAILS, adminConfigured: true }
      : (() => {
          const data = snap.data() as Record<string, unknown>;
          const bankName = typeof data.bankName === 'string' ? data.bankName : '';
          const accountName = typeof data.accountName === 'string' ? data.accountName : '';
          const accountNumber = typeof data.accountNumber === 'string' ? data.accountNumber : '';
          const savedSupport =
            typeof data.whatsappSupportNumber === 'string' && data.whatsappSupportNumber.trim()
              ? data.whatsappSupportNumber.trim()
              : OFFICIAL_SUPPORT_WHATSAPP;
          return {
            adminConfigured: true,
            details: {
              configured: Boolean(data.configured && bankName && accountName && accountNumber),
              bankName,
              accountName,
              accountNumber,
              instructions: typeof data.instructions === 'string' ? data.instructions : '',
              whatsappSupportNumber: savedSupport,
              manualPaymentInstructions:
                typeof data.manualPaymentInstructions === 'string'
                  ? data.manualPaymentInstructions
                  : '',
              updatedAt: toIso(data.updatedAt),
            },
          };
        })();
    bankDetailsCache = { data: result, cachedAtMs: Date.now() };
    return result;
  })();

  bankDetailsInFlight = run;
  try {
    return await run;
  } finally {
    if (bankDetailsInFlight === run) bankDetailsInFlight = null;
  }
}

/**
 * Transitions an expired active subscription to 'expired' and safely pauses
 * the bot socket WITHOUT deleting WhatsApp credentials.
 */
async function expireSubscriptionIfNeeded(
  db: Firestore,
  uid: string,
  sub: CustomerSubscription,
  hooks: CustomerSessionHooks | BaileysManager | null
): Promise<CustomerSubscription> {
  // Lifetime / Unlimited subscriptions never expire
  if (sub.isLifetime && sub.status === 'active') return sub;
  const isTrial = sub.status === 'trial_active';
  const isPaid = sub.status === 'active';
  if (!isTrial && !isPaid) return sub;

  const freeState = await getFreeAccessState();
  if (freeState.active) {
    return sub;
  }
  const nowMs = Date.now();
  const pauseInfo = resolveSubscriptionPauseInfo({
    status: sub.status,
    isLifetime: sub.isLifetime,
    expiresAt: sub.expiresAt,
    trialExpiresAt: sub.trialExpiresAt,
    trialStartedAt: sub.trialStartedAt,
    activatedAt: sub.activatedAt,
    updatedAt: sub.updatedAt,
    freeAccessClockAnchorMs: sub.freeAccessClockAnchorMs,
    freeState,
    nowMs,
  });
  const effectiveExpiryIso =
    pauseInfo.effectiveExpiresAtIso || (isTrial ? sub.trialExpiresAt || sub.expiresAt : sub.expiresAt);
  if (!effectiveExpiryIso) return sub;
  const expiresMs = Date.parse(effectiveExpiryIso);
  if (!Number.isFinite(expiresMs) || expiresMs > nowMs) return sub;

  const nextStatus = isTrial ? 'trial_expired' : 'expired';
  const subRef = db.collection('subscriptions').doc(uid);
  const expiredNow = await db.runTransaction(async (tx) => {
    const fresh = await tx.get(subRef);
    const freshSub = mapSubscriptionDoc(uid, fresh.data() as Record<string, unknown> | undefined);
    if (freshSub.status !== 'active' && freshSub.status !== 'trial_active') return false;
    const freshPause = resolveSubscriptionPauseInfo({
      status: freshSub.status,
      isLifetime: freshSub.isLifetime,
      expiresAt: freshSub.expiresAt,
      trialExpiresAt: freshSub.trialExpiresAt,
      trialStartedAt: freshSub.trialStartedAt,
      activatedAt: freshSub.activatedAt,
      updatedAt: freshSub.updatedAt,
      freeAccessClockAnchorMs: freshSub.freeAccessClockAnchorMs,
      freeState,
      nowMs: Date.now(),
    });
    if (!freshPause.effectiveExpiresAtMs || freshPause.effectiveExpiresAtMs > Date.now()) {
      return false;
    }
    tx.update(subRef, {
      status: freshSub.status === 'trial_active' ? 'trial_expired' : 'expired',
      updatedAt: FieldValue.serverTimestamp(),
    });
    return true;
  });

  if (expiredNow) {
    await appendAuditLog(db, {
      action: 'expired',
      uid,
      actorUid: 'system',
      note: isTrial
        ? `One-time 30-minute free trial expired (${effectiveExpiryIso}). Licence required to continue. WhatsApp credentials preserved.`
        : `Subscription expired automatically (previous expiry ${effectiveExpiryIso}). WhatsApp credentials preserved.`,
    });
    await createNotification({
      recipientUid: uid,
      recipientRole: 'customer',
      type: isTrial ? 'trial_expired' : 'licence_expired',
      title: isTrial ? 'Free Trial Expired' : 'Licence Expired',
      message: isTrial
        ? 'Your 30-minute free trial has ended. Your WhatsApp credentials are preserved — select a plan to continue.'
        : 'Your PHANTOM licence has expired. Your WhatsApp credentials are preserved — renew to resume bot features.',
      severity: 'important',
      linkTab: 'subscription',
    });
    const licensePayload = {
      source: 'firebase',
      active: false,
      planName: isTrial ? 'Trial Expired' : sub.planName || 'Expired',
      expiresAt: effectiveExpiryIso,
    } as Record<string, unknown>;
    if (hooks && 'disconnectCustomerNonDestructive' in hooks) {
      await hooks.updateCustomerLicenseIfLoaded(uid, licensePayload);
      await hooks.disconnectCustomerNonDestructive(uid);
    } else if (hooks) {
      await hooks.updateLicenseConfig(licensePayload);
      await hooks.disconnect(false).catch(() => {});
    }
    return { ...sub, status: nextStatus };
  }
  return sub;
}

export type ExpiryWarningWindow = '24h' | '12h' | '30m' | '5m';

export const EXPIRY_WARNING_WINDOWS: ReadonlyArray<{
  key: ExpiryWarningWindow;
  thresholdMs: number;
  notificationType:
    | 'licence_expiring_5m'
    | 'licence_expiring_30m'
    | 'licence_expiring_12h'
    | 'licence_expiring_24h';
  fieldName:
    | 'notified5mForExpiry'
    | 'notified30mForExpiry'
    | 'notified12hForExpiry'
    | 'notified24hForExpiry';
  label: string;
}> = [
  {
    key: '5m',
    thresholdMs: 5 * 60 * 1000,
    notificationType: 'licence_expiring_5m',
    fieldName: 'notified5mForExpiry',
    label: '5 minutes',
  },
  {
    key: '30m',
    thresholdMs: 30 * 60 * 1000,
    notificationType: 'licence_expiring_30m',
    fieldName: 'notified30mForExpiry',
    label: '30 minutes',
  },
  {
    key: '12h',
    thresholdMs: 12 * 60 * 60 * 1000,
    notificationType: 'licence_expiring_12h',
    fieldName: 'notified12hForExpiry',
    label: '12 hours',
  },
  {
    key: '24h',
    thresholdMs: 24 * 60 * 60 * 1000,
    notificationType: 'licence_expiring_24h',
    fieldName: 'notified24hForExpiry',
    label: '1 day',
  },
];

/**
 * Selects the tightest expiry warning window (5m, 30m, 12h, or 24h) for remaining time.
 * For 30-minute free trials, only the 5-minute warning is emitted to avoid noisy alerts at signup.
 */
export function selectExpiryWarningWindow(
  remainingMs: number,
  isTrial: boolean
): (typeof EXPIRY_WARNING_WINDOWS)[number] | null {
  if (!Number.isFinite(remainingMs) || remainingMs <= 0) return null;
  for (const w of EXPIRY_WARNING_WINDOWS) {
    if (isTrial && w.key !== '5m') continue;
    if (remainingMs <= w.thresholdMs) {
      return w;
    }
  }
  return null;
}

async function emitExpiryWarningNotificationIfNeeded(
  db: Firestore,
  uid: string,
  sub: CustomerSubscription,
  rawData: Record<string, unknown>,
  nowMs = Date.now()
): Promise<ExpiryWarningWindow | null> {
  if (sub.isLifetime) return null;
  const isTrial = sub.status === 'trial_active';
  const isPaid = sub.status === 'active';
  if (!isTrial && !isPaid) return null;

  const freeState = await getFreeAccessState();
  if (freeState.active) return null;
  const pauseInfo = resolveSubscriptionPauseInfo({
    status: sub.status,
    isLifetime: sub.isLifetime,
    expiresAt: sub.expiresAt,
    trialExpiresAt: sub.trialExpiresAt,
    trialStartedAt: sub.trialStartedAt,
    activatedAt: sub.activatedAt,
    updatedAt: sub.updatedAt,
    freeAccessClockAnchorMs: sub.freeAccessClockAnchorMs,
    freeState,
    nowMs,
  });
  const effectiveExpiryIso =
    pauseInfo.effectiveExpiresAtIso || (isTrial ? sub.trialExpiresAt || sub.expiresAt : sub.expiresAt);
  if (!effectiveExpiryIso) return null;
  const expiresMs = Date.parse(effectiveExpiryIso);
  if (!Number.isFinite(expiresMs)) return null;

  const remainingMs = expiresMs - nowMs;
  const windowDef = selectExpiryWarningWindow(remainingMs, isTrial);
  if (!windowDef) return null;

  if (rawData[windowDef.fieldName] === effectiveExpiryIso) {
    return null;
  }

  await db
    .collection('subscriptions')
    .doc(uid)
    .set(
      {
        [windowDef.fieldName]: effectiveExpiryIso,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

  await createNotification({
    recipientUid: uid,
    recipientRole: 'customer',
    type: windowDef.notificationType,
    title: isTrial
      ? `Free Trial Ends in ${windowDef.label}`
      : `Licence Expires in ${windowDef.label}`,
    message: isTrial
      ? `Your 30-minute free trial expires in less than ${windowDef.label}. Choose a PHANTOM plan to avoid interruption.`
      : `Your PHANTOM licence expires in less than ${windowDef.label}. Renew now to keep automation running — your WhatsApp credentials remain preserved.`,
    severity: 'important',
    linkTab: 'subscription',
  });

  return windowDef.key;
}

export async function getCustomerSubscriptionDashboard(
  user: VerifiedRequestUser,
  hooks: CustomerSessionHooks | BaileysManager | null
): Promise<CustomerDashboardResult> {
  const db = getAdminFirestore();
  if (!db) {
    return {
      adminConfigured: false,
      isAdmin: false,
      serverTime: new Date().toISOString(),
      accountSuspended: false,
      suspensionReason: null as string | null,
      subscription: mapSubscriptionDoc(user.uid),
      payments: [] as PaymentSubmission[],
      activationHistory: [] as ActivationHistoryEntry[],
    };
  }

  const nowMs = Date.now();
  if (CUSTOMER_DASHBOARD_CACHE_TTL_MS > 0 && !isMongoAppStateConfigured()) {
    const cached = customerDashboardCache.get(user.uid);
    if (cached && nowMs - cached.cachedAtMs < CUSTOMER_DASHBOARD_CACHE_TTL_MS) {
      const expIso =
        cached.data.subscription.status === 'trial_active'
          ? cached.data.subscription.trialExpiresAt || cached.data.subscription.expiresAt
          : cached.data.subscription.status === 'active' && !cached.data.subscription.isLifetime
          ? cached.data.subscription.expiresAt
          : null;
      const expMs = expIso ? Date.parse(expIso) : null;
      if (expMs === null || nowMs < expMs) {
        return { ...cached.data, serverTime: new Date(nowMs).toISOString() };
      }
      customerDashboardCache.delete(user.uid);
    }
  } else {
    customerDashboardCache.delete(user.uid);
  }

  const existingFlight = customerDashboardInFlight.get(user.uid);
  if (existingFlight) {
    return existingFlight;
  }

  const run = (async (): Promise<CustomerDashboardResult> => {
    // Grant one-time 30-minute free trial atomically if this verified customer is brand new
    await ensureOneTimeTrialIfEligible(db, user);

    const [userSnap, subSnap, paymentsSnap, historySnap, adminFlag] = await Promise.all([
      db.collection('users').doc(user.uid).get(),
      db.collection('subscriptions').doc(user.uid).get(),
      db
        .collection('paymentSubmissions')
        .where('uid', '==', user.uid)
        .orderBy('createdAt', 'desc')
        .limit(30)
        .get()
        .catch(async () =>
          db.collection('paymentSubmissions').where('uid', '==', user.uid).limit(30).get()
        ),
      db
        .collection('activationHistory')
        .where('uid', '==', user.uid)
        .orderBy('createdAt', 'desc')
        .limit(50)
        .get()
        .catch(async () =>
          db.collection('activationHistory').where('uid', '==', user.uid).limit(50).get()
        ),
      isUserAdmin(user.uid, user),
    ]);

    const userData = userSnap.exists ? (userSnap.data() as Record<string, unknown>) : undefined;
    const accountSuspended = !adminFlag && userData?.accountStatus === 'suspended';
    const suspensionReason =
      accountSuspended && typeof userData?.suspensionReason === 'string'
        ? userData.suspensionReason
        : accountSuspended
        ? 'Account suspended by administrator.'
        : null;

    let subscription = mapSubscriptionDoc(
      user.uid,
      subSnap.exists ? (subSnap.data() as Record<string, unknown>) : undefined
    );
    if (adminFlag) {
      subscription = {
        ...subscription,
        uid: user.uid,
        planId: 'admin_unlimited',
        planName: 'Admin Unlimited',
        status: 'active',
        durationDays: null,
        isLifetime: true,
        expiresAt: null,
        trialEligible: false,
        trialExpiresAt: null,
      };
    } else {
      // Expiry counts down on pause-adjusted server time (freezes cleanly during Global Free Access)
      subscription = await expireSubscriptionIfNeeded(db, user.uid, subscription, hooks);
      const freeState = await getFreeAccessState();
      const pauseInfo = resolveSubscriptionPauseInfo({
        status: subscription.status,
        isLifetime: subscription.isLifetime,
        expiresAt: subscription.expiresAt,
        trialExpiresAt: subscription.trialExpiresAt,
        trialStartedAt: subscription.trialStartedAt,
        activatedAt: subscription.activatedAt,
        updatedAt: subscription.updatedAt,
        freeAccessClockAnchorMs: subscription.freeAccessClockAnchorMs,
        freeState,
        nowMs: Date.now(),
      });
      if (pauseInfo.effectiveExpiresAtIso) {
        if (subscription.status === 'trial_active') {
          subscription = {
            ...subscription,
            expiresAt: pauseInfo.effectiveExpiresAtIso,
            trialExpiresAt: pauseInfo.effectiveExpiresAtIso,
          };
        } else if (subscription.status === 'active' && !subscription.isLifetime) {
          subscription = {
            ...subscription,
            expiresAt: pauseInfo.effectiveExpiresAtIso,
          };
        }
      }
    }

    const payments = paymentsSnap.docs
      .map((d) => mapPaymentDoc(d.id, d.data() as Record<string, unknown>))
      .sort((a, b) => Date.parse(b.createdAt || '0') - Date.parse(a.createdAt || '0'));

    const activationHistory = historySnap.docs
      .map((d) => mapActivationHistoryDoc(d.id, d.data() as Record<string, unknown>))
      .sort((a, b) => Date.parse(b.createdAt || '0') - Date.parse(a.createdAt || '0'));

    const result: CustomerDashboardResult = {
      adminConfigured: true,
      isAdmin: adminFlag,
      serverTime: new Date().toISOString(),
      accountSuspended,
      suspensionReason,
      subscription: {
        ...subscription,
        suspendedReason: suspensionReason,
      },
      payments,
      activationHistory,
    };
    if (customerDashboardCache.size >= CUSTOMER_DASHBOARD_CACHE_MAX) {
      const oldest = customerDashboardCache.keys().next().value;
      if (oldest) customerDashboardCache.delete(oldest);
    }
    customerDashboardCache.set(user.uid, { data: result, cachedAtMs: Date.now() });
    return result;
  })();

  customerDashboardInFlight.set(user.uid, run);
  try {
    return await run;
  } finally {
    if (customerDashboardInFlight.get(user.uid) === run) {
      customerDashboardInFlight.delete(user.uid);
    }
  }
}

export async function submitBankTransferPayment(
  user: VerifiedRequestUser,
  input: PaymentSubmissionInput
): Promise<PaymentSubmission> {
  const validated = validatePaymentSubmissionInput(input);
  if (!validated.valid) {
    throw new SubscriptionHttpError(400, 'INVALID_INPUT', validated.error);
  }

  const db = requireDb();
  const {
    planId,
    senderAccountName,
    senderBank,
    amountTransferred,
    transactionReference,
    paymentDate,
  } = validated.data;

  const planSnap = await db.collection('subscriptionPlans').doc(planId).get();
  if (!planSnap.exists) {
    throw new SubscriptionHttpError(
      400,
      'PLAN_NOT_CONFIGURED',
      'Selected subscription plan has not been configured by the administrator yet.'
    );
  }
  const plan = mapPlanDoc(planSnap.id, planSnap.data() as Record<string, unknown>);
  if (!plan.active) {
    throw new SubscriptionHttpError(400, 'PLAN_INACTIVE', 'Selected plan is currently unavailable.');
  }
  if (plan.price === null || plan.price <= 0) {
    throw new SubscriptionHttpError(
      400,
      'PLAN_PRICE_UNSET',
      'The administrator has not configured a price for this plan yet.'
    );
  }

  const bankSnap = await db.doc('appConfig/paymentDetails').get();
  if (!bankSnap.exists || !bankSnap.data()?.configured) {
    throw new SubscriptionHttpError(
      400,
      'BANK_DETAILS_UNCONFIGURED',
      'Bank transfer account details have not been configured by the administrator yet.'
    );
  }

  const userSnap = await db.collection('users').doc(user.uid).get();
  const userData = userSnap.data() as Record<string, unknown> | undefined;
  const customerName =
    typeof userData?.fullName === 'string' ? userData.fullName : user.name || '';
  const customerEmail =
    typeof userData?.email === 'string' ? userData.email : user.email || '';

  const referenceHash = sha256Hex(transactionReference);
  const refLockRef = db.collection('paymentReferences').doc(referenceHash);
  const paymentRef = db.collection('paymentSubmissions').doc();
  const subRef = db.collection('subscriptions').doc(user.uid);

  await db.runTransaction(async (tx) => {
    const existingRef = await tx.get(refLockRef);
    if (existingRef.exists) {
      throw new SubscriptionHttpError(
        409,
        'DUPLICATE_REFERENCE',
        'This transaction reference has already been submitted. Enter a unique bank transfer reference.'
      );
    }

    const existingSubSnap = await tx.get(subRef);
    const currentSub = mapSubscriptionDoc(
      user.uid,
      existingSubSnap.exists ? (existingSubSnap.data() as Record<string, unknown>) : undefined
    );

    if (currentSub.status === 'suspended') {
      throw new SubscriptionHttpError(
        403,
        'ACCOUNT_SUSPENDED',
        'Your subscription is currently suspended. Contact support.'
      );
    }

    const now = FieldValue.serverTimestamp();
    tx.create(refLockRef, {
      referenceHash,
      paymentId: paymentRef.id,
      uid: user.uid,
      createdAt: now,
    });

    const seasonState = await getSeasonUpdateState();
    const pricing = computeSeasonalPrice(
      typeof plan.price === 'number' ? plan.price : 0,
      seasonState.enabled,
      seasonState.activeUpdate
    );

    tx.create(paymentRef, {
      id: paymentRef.id,
      uid: user.uid,
      customerName,
      customerEmail,
      planId: plan.id,
      planName: plan.name,
      planDurationDays: plan.durationDays,
      expectedAmount: pricing.finalPrice,
      originalAmount: pricing.basePrice,
      discountPercent: pricing.hasDiscount ? pricing.discountPercent : 0,
      affiliateSyncStatus: 'none',
      currency: plan.currency,
      senderAccountName,
      senderBank,
      amountTransferred,
      transactionReference,
      referenceHash,
      paymentDate,
      status: 'pending',
      adminNote: null,
      reviewedBy: null,
      reviewedAt: null,
      appliedToSubscription: false,
      createdAt: now,
      updatedAt: now,
    });

    // Only set pending_payment if the user does not currently have active paid or trial time
    if (
      currentSub.status === 'none' ||
      currentSub.status === 'expired' ||
      currentSub.status === 'trial_expired'
    ) {
      tx.set(
        subRef,
        {
          uid: user.uid,
          planId: plan.id,
          planName: plan.name,
          status: 'pending_payment',
          durationDays: plan.durationDays,
          activatedAt: currentSub.activatedAt ? Timestamp.fromDate(new Date(currentSub.activatedAt)) : null,
          expiresAt: currentSub.expiresAt ? Timestamp.fromDate(new Date(currentSub.expiresAt)) : null,
          trialEligible: false,
          trialUsed: Boolean(currentSub.trialUsed),
          trialStartedAt: currentSub.trialStartedAt
            ? Timestamp.fromDate(new Date(currentSub.trialStartedAt))
            : null,
          trialExpiresAt: currentSub.trialExpiresAt
            ? Timestamp.fromDate(new Date(currentSub.trialExpiresAt))
            : null,
          lastPaymentId: paymentRef.id,
          lastLicenseId: currentSub.lastLicenseId,
          updatedAt: now,
        },
        { merge: true }
      );
    }
  });

  await appendAuditLog(db, {
    action: 'submitted',
    uid: user.uid,
    actorUid: user.uid,
    paymentId: paymentRef.id,
    note: `Submitted ${plan.currency} ${amountTransferred} for ${plan.name} (ref ${transactionReference}).`,
  });

  await createNotification({
    recipientRole: 'admin',
    type: 'payment_submitted',
    title: 'New Payment Submission',
    message: `${customerName || customerEmail || user.uid} submitted ${plan.currency} ${amountTransferred} for ${plan.name}.`,
    severity: 'important',
    linkTab: 'admin',
  });

  invalidateCustomerDashboardCache(user.uid);
  invalidateAdminOverviewCache();
  const saved = await paymentRef.get();
  return mapPaymentDoc(saved.id, saved.data() as Record<string, unknown>);
}

async function tryReconnectAfterRenewal(baileys: BaileysManager): Promise<boolean> {
  const snap = baileys.getSnapshot();
  if (snap.socketLive && snap.status === 'connected') {
    return true;
  }
  const hasLocal =
    typeof baileys.hasLocalRegisteredCreds === 'function'
      ? await baileys.hasLocalRegisteredCreds().catch(() => false)
      : false;
  if (!snap.socketLive && !snap.removedFromPhone && (snap.hasSavedSession || hasLocal)) {
    try {
      await baileys.reconnect();
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

export async function approvePaymentByAdmin(params: {
  adminUser: VerifiedRequestUser;
  paymentId: string;
  note?: string;
  baileys: BaileysManager;
  hooks?: CustomerSessionHooks;
}) {
  const db = requireDb();
  const paymentRef = db.collection('paymentSubmissions').doc(params.paymentId);
  const nowMs = Date.now();

  const outcome = await db.runTransaction(async (tx) => {
    const paymentSnap = await tx.get(paymentRef);
    if (!paymentSnap.exists) {
      throw new SubscriptionHttpError(404, 'PAYMENT_NOT_FOUND', 'Payment submission not found.');
    }
    const payment = mapPaymentDoc(paymentSnap.id, paymentSnap.data() as Record<string, unknown>);
    if (payment.status !== 'pending' || payment.appliedToSubscription) {
      throw new SubscriptionHttpError(
        409,
        'ALREADY_PROCESSED',
        `Payment has already been ${payment.status} and cannot be approved again.`
      );
    }

    const subRef = db.collection('subscriptions').doc(payment.uid);
    const subSnap = await tx.get(subRef);
    const currentSub = mapSubscriptionDoc(
      payment.uid,
      subSnap.exists ? (subSnap.data() as Record<string, unknown>) : undefined
    );

    const paymentIsLifetime = Boolean(
      payment.planId === LIFETIME_PLAN_ID || payment.planDurationDays === 0
    );
    const keepLifetime = Boolean(currentSub.isLifetime || paymentIsLifetime);
    const freeState = await getFreeAccessState();
    const pauseInfo = resolveSubscriptionPauseInfo({
      status: currentSub.status,
      isLifetime: currentSub.isLifetime,
      expiresAt: currentSub.expiresAt,
      trialExpiresAt: currentSub.trialExpiresAt,
      trialStartedAt: currentSub.trialStartedAt,
      activatedAt: currentSub.activatedAt,
      updatedAt: currentSub.updatedAt,
      freeAccessClockAnchorMs: currentSub.freeAccessClockAnchorMs,
      freeState,
      nowMs,
    });
    const currentExpiryIso =
      pauseInfo.effectiveExpiresAtIso ||
      (currentSub.status === 'trial_active'
        ? currentSub.trialExpiresAt || currentSub.expiresAt
        : currentSub.expiresAt);
    const currentExpiryMs = currentExpiryIso ? Date.parse(currentExpiryIso) : null;
    const nextExpiryMs = keepLifetime
      ? null
      : calculateNextExpiryMs({
          nowMs,
          currentStatus: currentSub.status,
          currentExpiresAtMs: currentExpiryMs,
          durationDays: payment.planDurationDays,
        });
    const nextActivatedAtMs =
      (currentSub.status === 'active' || currentSub.status === 'trial_active') &&
      currentSub.activatedAt &&
      (keepLifetime || (currentExpiryMs && currentExpiryMs > nowMs))
        ? Date.parse(currentSub.activatedAt)
        : nowMs;

    const rawPaymentData = paymentSnap.data() as Record<string, unknown>;
    const affiliateEligible = isEligiblePaymentSubmissionForAffiliate(rawPaymentData);
    const serverNow = FieldValue.serverTimestamp();
    const noteText = params.note ? String(params.note).trim().slice(0, 500) : null;

    tx.update(paymentRef, {
      status: 'approved',
      adminNote: noteText,
      reviewedBy: params.adminUser.uid,
      reviewedAt: serverNow,
      appliedToSubscription: true,
      affiliateSyncStatus: affiliateEligible ? 'pending' : 'none',
      updatedAt: serverNow,
    });

    tx.set(subRef, {
      uid: payment.uid,
      planId: keepLifetime ? LIFETIME_PLAN_ID : payment.planId,
      planName: keepLifetime ? LIFETIME_PLAN_NAME : payment.planName,
      status: 'active',
      durationDays: keepLifetime ? 0 : payment.planDurationDays,
      isLifetime: keepLifetime,
      activatedAt: Timestamp.fromMillis(nextActivatedAtMs),
      expiresAt: nextExpiryMs === null ? null : Timestamp.fromMillis(nextExpiryMs),
      trialEligible: false,
      trialUsed: true,
      trialStartedAt: currentSub.trialStartedAt
        ? Timestamp.fromDate(new Date(currentSub.trialStartedAt))
        : null,
      trialExpiresAt: currentSub.trialExpiresAt
        ? Timestamp.fromDate(new Date(currentSub.trialExpiresAt))
        : null,
      lastPaymentId: payment.id,
      lastLicenseId: currentSub.lastLicenseId,
      freeAccessClockAnchorMs: nowMs,
      updatedAt: serverNow,
    });

    const histRef = db.collection('activationHistory').doc();
    tx.create(histRef, {
      uid: payment.uid,
      type: 'payment',
      planId: payment.planId,
      planName: payment.planName,
      durationMs: Math.max(1, payment.planDurationDays) * DAY_MS,
      previousExpiresAt: currentExpiryIso ? Timestamp.fromDate(new Date(currentExpiryIso)) : null,
      newExpiresAt: nextExpiryMs === null ? null : Timestamp.fromMillis(nextExpiryMs),
      sourceRef: payment.transactionReference || payment.id,
      createdAt: serverNow,
    });

    return {
      paymentId: payment.id,
      uid: payment.uid,
      planName: keepLifetime ? LIFETIME_PLAN_NAME : payment.planName,
      isLifetime: keepLifetime,
      expiresAtIso: nextExpiryMs === null ? null : new Date(nextExpiryMs).toISOString(),
      noteText,
      affiliateEligible,
      // Strictly preserves submission-time expectedAmount (never customer-typed amountTransferred).
      paymentSnapshot: {
        ...rawPaymentData,
        uid: payment.uid,
        status: 'approved',
        reviewedAt: new Date(nowMs).toISOString(),
        affiliateSyncStatus: affiliateEligible ? 'pending' : 'none',
      },
    };
  });

  recordFirestoreWrite(4);

  if (outcome.affiliateEligible) {
    emitPurchaseEventNonBlocking(
      db,
      buildPurchaseEventFromPaymentSubmission(outcome.paymentId, outcome.paymentSnapshot)
    );
  }

  await appendAuditLog(db, {
    action: 'approved',
    uid: outcome.uid,
    actorUid: params.adminUser.uid,
    paymentId: outcome.paymentId,
    note:
      outcome.noteText ||
      `Approved payment for ${outcome.planName}; expires ${outcome.expiresAtIso ?? 'never (Lifetime)'}.`,
  });

  await createNotification({
    recipientUid: outcome.uid,
    recipientRole: 'customer',
    type: 'payment_approved',
    title: 'Payment Approved',
    message: outcome.expiresAtIso
      ? `Your payment for ${outcome.planName} was approved. Your licence is active until ${new Date(outcome.expiresAtIso).toLocaleString()}.`
      : `Your payment for ${outcome.planName} was approved. Your Lifetime licence is active.`,
    severity: 'important',
    linkTab: 'subscription',
  });

  const expiresAtMs = outcome.expiresAtIso ? Date.parse(outcome.expiresAtIso) : null;
  setCachedPaidAccess(outcome.uid, {
    allowed: true,
    isAdmin: false,
    suspended: false,
    expiresAtMs: Number.isFinite(expiresAtMs) ? expiresAtMs : null,
    status: 200,
    code: 'OK',
    error: '',
  });
  invalidateAdminOverviewCache({ hard: true });
  params.hooks?.onAccessChanged?.(outcome.uid);
  const licensePayload = {
    source: 'firebase' as const,
    active: true,
    planName: outcome.planName,
    expiresAt: outcome.expiresAtIso,
    isLifetime: outcome.isLifetime,
  };
  await params.baileys.updateLicenseConfig(licensePayload);
  const reconnected = params.hooks?.ensureCustomerReconnected
    ? await params.hooks.ensureCustomerReconnected(outcome.uid, licensePayload)
    : await tryReconnectAfterRenewal(params.baileys);

  return { ...outcome, reconnected };
}

export async function rejectPaymentByAdmin(params: {
  adminUser: VerifiedRequestUser;
  paymentId: string;
  note?: string;
}) {
  const db = requireDb();
  const paymentRef = db.collection('paymentSubmissions').doc(params.paymentId);
  const noteText = params.note ? String(params.note).trim().slice(0, 500) : '';

  const outcome = await db.runTransaction(async (tx) => {
    const paymentSnap = await tx.get(paymentRef);
    if (!paymentSnap.exists) {
      throw new SubscriptionHttpError(404, 'PAYMENT_NOT_FOUND', 'Payment submission not found.');
    }
    const payment = mapPaymentDoc(paymentSnap.id, paymentSnap.data() as Record<string, unknown>);
    if (payment.status !== 'pending' || payment.appliedToSubscription) {
      throw new SubscriptionHttpError(
        409,
        'ALREADY_PROCESSED',
        `Payment has already been ${payment.status}.`
      );
    }

    const subRef = db.collection('subscriptions').doc(payment.uid);
    const subSnap = await tx.get(subRef);
    const currentSub = mapSubscriptionDoc(
      payment.uid,
      subSnap.exists ? (subSnap.data() as Record<string, unknown>) : undefined
    );

    const serverNow = FieldValue.serverTimestamp();
    tx.update(paymentRef, {
      status: 'rejected',
      adminNote: noteText || 'Payment could not be verified.',
      reviewedBy: params.adminUser.uid,
      reviewedAt: serverNow,
      updatedAt: serverNow,
    });

    if (currentSub.status === 'pending_payment' && currentSub.lastPaymentId === payment.id) {
      const nextStatus =
        currentSub.expiresAt && Date.parse(currentSub.expiresAt) <= Date.now()
          ? 'expired'
          : 'none';
      tx.update(subRef, {
        status: nextStatus,
        updatedAt: serverNow,
      });
    }

    return { paymentId: payment.id, uid: payment.uid };
  });

  await appendAuditLog(db, {
    action: 'rejected',
    uid: outcome.uid,
    actorUid: params.adminUser.uid,
    paymentId: outcome.paymentId,
    note: noteText || 'Payment rejected by administrator.',
  });

  await createNotification({
    recipientUid: outcome.uid,
    recipientRole: 'customer',
    type: 'payment_rejected',
    title: 'Payment Rejected',
    message: noteText || 'Your payment submission could not be verified. Check details and resubmit.',
    severity: 'important',
    linkTab: 'subscription',
  });

  invalidateCustomerDashboardCache(outcome.uid);
  invalidateAdminOverviewCache();
  return outcome;
}

export async function upsertPlanByAdmin(
  adminUser: VerifiedRequestUser,
  input: PlanInput
): Promise<SubscriptionPlan> {
  const validated = validatePlanInput(input);
  if (!validated.valid) {
    throw new SubscriptionHttpError(400, 'INVALID_PLAN', validated.error);
  }
  const db = requireDb();
  const plan = validated.data;
  const rulerStep = await readPricingRulerStep(db);
  const multiplier = getPricingRulerMultiplier(rulerStep);
  const computedBasePrice =
    typeof input.basePrice === 'number' && Number.isFinite(input.basePrice) && input.basePrice > 0
      ? Math.round(input.basePrice)
      : Math.max(1, Math.round((plan.price ?? 1) / multiplier));
  const planRef = db.collection('subscriptionPlans').doc(plan.id);
  await planRef.set(
    {
      ...plan,
      basePrice: computedBasePrice,
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );
  await appendAuditLog(db, {
    action: 'plan_updated',
    actorUid: adminUser.uid,
    note: `Saved plan ${plan.name} (${formatDurationBreakdown(plan.durationDays)}, ₦${plan.price ?? 'unset'}).`,
  });
  invalidatePlansCache();
  const saved = await planRef.get();
  return mapPlanDoc(saved.id, saved.data() as Record<string, unknown>);
}

/**
 * Sets the global price multiplier ruler (step 0..90 -> ×1.0..×10.0) in Firestore
 * and atomically updates every non-lifetime plan from its stored basePrice so
 * moving the ruler back and forth never compounds rounding drift.
 */
export async function setPricingRulerStepByAdmin(
  adminUser: VerifiedRequestUser,
  rawStep: unknown
): Promise<{ step: number; multiplier: number; plans: SubscriptionPlan[] }> {
  const parsed = Number(rawStep);
  if (
    !Number.isFinite(parsed) ||
    !Number.isInteger(parsed) ||
    parsed < PRICING_RULER_MIN_STEP ||
    parsed > PRICING_RULER_MAX_STEP
  ) {
    throw new SubscriptionHttpError(
      400,
      'INVALID_RULER_STEP',
      `Ruler step must be a whole number between ${PRICING_RULER_MIN_STEP} and ${PRICING_RULER_MAX_STEP}.`
    );
  }

  const step = clampPricingRulerStep(parsed);
  const multiplier = getPricingRulerMultiplier(step);
  const db = requireDb();
  const collectionRef = db.collection('subscriptionPlans');
  const existingSnap = await collectionRef.get();
  const batch = db.batch();

  batch.set(db.doc('appConfig/pricingRuler'), {
    step,
    multiplier,
    updatedBy: adminUser.uid,
    updatedAt: FieldValue.serverTimestamp(),
  });

  if (existingSnap.empty) {
    for (const plan of PHANTOM_PRICING_PLANS) {
      const basePrice = plan.basePrice ?? plan.price ?? 0;
      const nextPrice = applyPricingRulerToPrice(basePrice, step);
      const auto = autoGeneratePlanDetails(nextPrice, plan.durationDays);
      batch.set(collectionRef.doc(plan.id), {
        id: plan.id,
        name: plan.name,
        price: nextPrice,
        basePrice,
        currency: 'NGN',
        durationDays: plan.durationDays,
        description: auto.description,
        features: plan.features,
        active: true,
        sortOrder: nextPrice,
        updatedAt: FieldValue.serverTimestamp(),
      });
    }
  } else {
    for (const doc of existingSnap.docs) {
      if (doc.id === LIFETIME_PLAN_ID) continue;
      const mapped = mapPlanDoc(doc.id, doc.data() as Record<string, unknown>);
      const defaultMatch = PHANTOM_PRICING_PLANS.find((p) => p.id === doc.id);
      const basePrice =
        mapped.basePrice && mapped.basePrice > 0
          ? Math.round(mapped.basePrice)
          : mapped.price && mapped.price > 0
          ? Math.round(mapped.price)
          : defaultMatch?.basePrice ?? defaultMatch?.price ?? 0;
      if (basePrice <= 0) continue;
      const nextPrice = applyPricingRulerToPrice(basePrice, step);
      const auto = autoGeneratePlanDetails(nextPrice, mapped.durationDays);
      batch.set(
        doc.ref,
        {
          price: nextPrice,
          basePrice,
          sortOrder: nextPrice,
          description: auto.description,
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
    }
  }

  await batch.commit();
  await appendAuditLog(db, {
    action: 'plan_updated',
    actorUid: adminUser.uid,
    note: `Price ruler set to ${step} (×${multiplier.toFixed(1)}, +${step * 10}%).`,
  });

  invalidatePlansCache();
  const refreshed = await getPlans(true);
  return { step, multiplier, plans: refreshed.plans };
}

/**
 * Replaces all non-lifetime subscription plans in Firestore with the 16 official
 * default PHANTOM Naira tiers ("The longer, the cheaper!") and resets the ruler to 0.
 * Preserves any admin-only LIFETIME_PLAN_ID record.
 */
export async function resetPlansToDefaultByAdmin(
  adminUser: VerifiedRequestUser
): Promise<{ step: number; multiplier: number; plans: SubscriptionPlan[] }> {
  const db = requireDb();
  const collectionRef = db.collection('subscriptionPlans');
  const existingSnap = await collectionRef.get();
  const defaultIds = new Set(PHANTOM_PRICING_PLANS.map((p) => p.id));

  const batch = db.batch();
  batch.set(db.doc('appConfig/pricingRuler'), {
    step: 0,
    multiplier: 1,
    updatedBy: adminUser.uid,
    updatedAt: FieldValue.serverTimestamp(),
  });

  for (const doc of existingSnap.docs) {
    if (doc.id === LIFETIME_PLAN_ID) continue;
    if (!defaultIds.has(doc.id)) {
      batch.delete(doc.ref);
    }
  }

  for (const plan of PHANTOM_PRICING_PLANS) {
    batch.set(collectionRef.doc(plan.id), {
      id: plan.id,
      name: plan.name,
      price: plan.price,
      basePrice: plan.basePrice ?? plan.price,
      currency: plan.currency,
      durationDays: plan.durationDays,
      description: plan.description,
      features: plan.features,
      active: true,
      sortOrder: plan.sortOrder,
      updatedAt: FieldValue.serverTimestamp(),
    });
  }

  await batch.commit();
  await appendAuditLog(db, {
    action: 'plan_updated',
    actorUid: adminUser.uid,
    note: `Reset all subscription prices to the ${PHANTOM_PRICING_PLANS.length} default PHANTOM tiers (ruler reset to 0 / ×1.0).`,
  });

  invalidatePlansCache();
  const refreshed = await getPlans(true);
  return { step: 0, multiplier: 1, plans: refreshed.plans };
}

export async function updateBankDetailsByAdmin(
  adminUser: VerifiedRequestUser,
  input: Partial<BankPaymentDetails>
): Promise<BankPaymentDetails> {
  const validated = validateBankDetailsInput(input);
  if (!validated.valid) {
    throw new SubscriptionHttpError(400, 'INVALID_BANK_DETAILS', validated.error);
  }
  const db = requireDb();
  const ref = db.doc('appConfig/paymentDetails');
  await ref.set({
    ...validated.data,
    updatedBy: adminUser.uid,
    updatedAt: FieldValue.serverTimestamp(),
  });
  await appendAuditLog(db, {
    action: 'bank_updated',
    actorUid: adminUser.uid,
    note: `Updated bank transfer destination (${validated.data.bankName}).`,
  });
  invalidateBankDetailsCache();
  const saved = await ref.get();
  return {
    ...validated.data,
    updatedAt: toIso(saved.data()?.updatedAt),
  };
}

export async function generateLicenseCodeByAdmin(
  adminUser: VerifiedRequestUser,
  params: {
    planId: string;
    customDurationDays?: number;
    isLifetime?: boolean;
    saleType?: 'paid' | 'free';
  }
): Promise<{ plainCode: string; record: LicenseCodeRecord }> {
  const db = requireDb();
  const makeLifetime = Boolean(params.isLifetime || params.planId === LIFETIME_PLAN_ID);

  let planId = LIFETIME_PLAN_ID;
  let planName = LIFETIME_PLAN_NAME;
  let durationDays = 0;
  let isCustomDuration = false;

  if (!makeLifetime) {
    const planSnap = await db.collection('subscriptionPlans').doc(params.planId).get();
    const plan = planSnap.exists
      ? mapPlanDoc(planSnap.id, planSnap.data() as Record<string, unknown>)
      : PHANTOM_PRICING_PLANS.find((p) => p.id === params.planId) ||
        EXISTING_BASE_PLANS.find((p) => p.id === params.planId);

    if (!plan) {
      throw new SubscriptionHttpError(
        400,
        'INVALID_PLAN',
        'Select a valid plan for this licence code.'
      );
    }

    planId = plan.id;
    planName = plan.name;
    const requestedCustomDays =
      params.customDurationDays !== undefined && Number.isFinite(Number(params.customDurationDays))
        ? Math.floor(Number(params.customDurationDays))
        : 0;
    isCustomDuration = requestedCustomDays > 0 && requestedCustomDays !== plan.durationDays;
    durationDays = Math.max(
      1,
      Math.min(3650, requestedCustomDays > 0 ? requestedCustomDays : plan.durationDays)
    );
  }

  // Lifetime and custom-duration keys are always non-commissionable FREE keys.
  // No transaction reference is required when generating manual PAID keys.
  const effectiveSaleType: 'paid' | 'free' =
    makeLifetime || isCustomDuration
      ? 'free'
      : params.saleType === 'paid'
      ? 'paid'
      : 'free';
  const licenseCodePrefix: 'PHM' | 'FREE' = effectiveSaleType === 'paid' ? 'PHM' : 'FREE';

  const plainCode = generateSecureLicenseCode(effectiveSaleType);
  const codeHash = sha256Hex(plainCode);
  const maskedCode = maskLicenseCode(plainCode);
  const codeRef = db.collection('licenseCodes').doc(codeHash);

  await codeRef.create({
    codeHash,
    maskedCode,
    planId,
    planName,
    durationDays,
    isLifetime: makeLifetime,
    saleType: effectiveSaleType,
    isCustomDuration,
    licenseCodePrefix,
    affiliateSyncStatus: 'none',
    status: 'unused',
    createdBy: adminUser.uid,
    createdAt: FieldValue.serverTimestamp(),
    redeemedBy: null,
    redeemedAt: null,
    revokedBy: null,
    revokedAt: null,
  });

  await appendAuditLog(db, {
    action: 'license_generated',
    actorUid: adminUser.uid,
    note: makeLifetime
      ? `Generated UNLIMITED (Lifetime) FREE licence ${maskedCode}.`
      : `Generated ${effectiveSaleType.toUpperCase()} licence ${maskedCode} for ${planName} (${durationDays} days).`,
  });

  const saved = await codeRef.get();
  const d = saved.data() as Record<string, unknown>;
  return {
    plainCode,
    record: {
      id: codeHash,
      maskedCode,
      planId,
      planName,
      durationDays,
      isLifetime: makeLifetime,
      saleType: effectiveSaleType,
      isCustomDuration,
      licenseCodePrefix,
      affiliateSyncStatus: 'none',
      status: 'unused',
      createdBy: adminUser.uid,
      createdAt: toIso(d.createdAt),
      redeemedBy: null,
      redeemedAt: null,
      revokedBy: null,
      revokedAt: null,
    },
  };
}

export async function revokeLicenseCodeByAdmin(
  adminUser: VerifiedRequestUser,
  codeHash: string,
  hooks?: CustomerSessionHooks
): Promise<{ previousStatus: string; affectedUid: string | null; resetSubscription: boolean }> {
  const db = requireDb();
  const codeRef = db.collection('licenseCodes').doc(codeHash);

  const outcome = await db.runTransaction(async (tx) => {
    const snap = await tx.get(codeRef);
    if (!snap.exists) {
      throw new SubscriptionHttpError(404, 'LICENSE_NOT_FOUND', 'Licence code not found.');
    }
    const data = snap.data() as Record<string, unknown>;
    const status = typeof data.status === 'string' ? data.status : 'unused';
    const redeemedBy = typeof data.redeemedBy === 'string' && data.redeemedBy.trim() ? data.redeemedBy.trim() : null;
    if (status === 'revoked') {
      return { previousStatus: 'revoked', affectedUid: redeemedBy, resetSubscription: false };
    }
    tx.update(codeRef, {
      status: 'revoked',
      revokedBy: adminUser.uid,
      revokedAt: FieldValue.serverTimestamp(),
    });
    return { previousStatus: status, affectedUid: redeemedBy, resetSubscription: false };
  });

  // If the revoked code was already redeemed by a non-admin customer, remove their active licence if it matches
  let resetSubscription = false;
  if (
    outcome.previousStatus === 'redeemed' &&
    outcome.affectedUid &&
    outcome.affectedUid !== adminUser.uid &&
    !(await isUserAdmin(outcome.affectedUid))
  ) {
    const subRef = db.collection('subscriptions').doc(outcome.affectedUid);
    const subSnap = await subRef.get();
    if (subSnap.exists) {
      const subData = subSnap.data() as Record<string, unknown>;
      const matchesRevokedKey =
        subData.lastLicenseId === codeHash ||
        (!subData.lastLicenseId &&
          (subData.status === 'active' || subData.status === 'trial_active'));
      if (matchesRevokedKey) {
        await subRef.set(
          {
            uid: outcome.affectedUid,
            planId: null,
            planName: null,
            status: 'none',
            durationDays: 0,
            isLifetime: false,
            activatedAt: null,
            expiresAt: null,
            lastLicenseId: null,
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true }
        );
        resetSubscription = true;
        // Set paidAccessCache to denied BEFORE disconnecting so nothing sees stale allowed: true
        setCachedPaidAccess(outcome.affectedUid, {
          allowed: false,
          isAdmin: false,
          suspended: false,
          expiresAtMs: null,
          status: 402,
          code: 'SUBSCRIPTION_REQUIRED',
          error:
            'Your PHANTOM licence was revoked by an administrator. Purchase or redeem a new licence to resume bot access.',
        });
        if (hooks) {
          hooks.onAccessChanged?.(outcome.affectedUid);
          hooks.onLicenseExpired?.(
            outcome.affectedUid,
            'Your PHANTOM licence was revoked by an administrator.'
          );
          void Promise.resolve()
            .then(async () => {
              await hooks.updateCustomerLicenseIfLoaded(outcome.affectedUid!, {
                source: 'firebase',
                active: false,
                planName: null,
                expiresAt: null,
                isLifetime: false,
              });
              await hooks.disconnectCustomerNonDestructive(outcome.affectedUid!);
            })
            .catch(() => undefined);
        }
        invalidateCustomerDashboardCache(outcome.affectedUid);
        invalidateAdminOverviewCache({ hard: true });
        void createNotification({
          recipientUid: outcome.affectedUid,
          recipientRole: 'customer',
          type: 'licence_expired',
          title: 'Licence Revoked',
          message:
            'An administrator revoked your redeemed PHANTOM licence code. Purchase or redeem a new licence to resume bot access.',
          severity: 'important',
          linkTab: 'subscription',
        }).catch(() => undefined);
      }
    }
  }

  void appendAuditLog(db, {
    action: 'license_revoked',
    uid: outcome.affectedUid || undefined,
    actorUid: adminUser.uid,
    note: `Revoked ${outcome.previousStatus} licence ${codeHash.slice(0, 8)}...${resetSubscription ? ' (active subscription cleared)' : ''}`,
  }).catch(() => undefined);

  return {
    previousStatus: outcome.previousStatus,
    affectedUid: outcome.affectedUid,
    resetSubscription,
  };
}

export async function deleteLicenseCodeByAdmin(
  adminUser: VerifiedRequestUser,
  codeHash: string
): Promise<void> {
  const db = requireDb();
  const codeRef = db.collection('licenseCodes').doc(codeHash);
  const snap = await codeRef.get();
  if (!snap.exists) {
    throw new SubscriptionHttpError(404, 'LICENSE_NOT_FOUND', 'Licence code not found.');
  }
  const data = snap.data() as Record<string, unknown>;
  await codeRef.delete();
  await appendAuditLog(db, {
    action: 'license_revoked',
    uid: typeof data.redeemedBy === 'string' ? data.redeemedBy : undefined,
    actorUid: adminUser.uid,
    note: `Permanently deleted licence record ${typeof data.maskedCode === 'string' ? data.maskedCode : codeHash.slice(0, 8)}.`,
  });
}

export async function redeemLicenseCode(
  user: VerifiedRequestUser,
  rawCode: string,
  baileys: BaileysManager,
  hooks?: CustomerSessionHooks
) {
  const formatErr = validateLicenseCodeFormat(rawCode);
  if (formatErr) {
    throw new SubscriptionHttpError(400, 'INVALID_CODE_FORMAT', formatErr);
  }
  const db = requireDb();
  const normalized = normalizeLicenseCode(rawCode);
  const codeHash = sha256Hex(normalized);
  const codeRef = db.collection('licenseCodes').doc(codeHash);
  const subRef = db.collection('subscriptions').doc(user.uid);
  const nowMs = Date.now();
  const freshSeason = await getFreshSeasonUpdateState();

  const outcome = await db.runTransaction(async (tx) => {
    const codeSnap = await tx.get(codeRef);
    if (!codeSnap.exists) {
      throw new SubscriptionHttpError(404, 'INVALID_LICENSE', 'Licence code is invalid.');
    }
    const codeData = codeSnap.data() as Record<string, unknown>;
    if (codeData.status !== 'unused') {
      throw new SubscriptionHttpError(
        409,
        'LICENSE_ALREADY_USED',
        codeData.status === 'revoked'
          ? 'This licence code has been revoked.'
          : 'This licence code has already been redeemed.'
      );
    }

    const subSnap = await tx.get(subRef);
    const currentSub = mapSubscriptionDoc(
      user.uid,
      subSnap.exists ? (subSnap.data() as Record<string, unknown>) : undefined
    );
    if (currentSub.status === 'suspended') {
      throw new SubscriptionHttpError(
        403,
        'ACCOUNT_SUSPENDED',
        'Your account subscription is suspended. Contact support.'
      );
    }

    const codeIsLifetime = Boolean(
      codeData.isLifetime || codeData.planId === LIFETIME_PLAN_ID
    );
    const keepLifetime = Boolean(codeIsLifetime || currentSub.isLifetime);
    const durationDays = keepLifetime
      ? 0
      : typeof codeData.durationDays === 'number'
      ? codeData.durationDays
      : 30;
    const planId = keepLifetime
      ? LIFETIME_PLAN_ID
      : typeof codeData.planId === 'string'
      ? codeData.planId
      : 'license';
    const planName = keepLifetime
      ? LIFETIME_PLAN_NAME
      : typeof codeData.planName === 'string'
      ? codeData.planName
      : 'Licence Plan';
    const maskedCode =
      typeof codeData.maskedCode === 'string' ? codeData.maskedCode : maskLicenseCode(normalized);

    const freeState = await getFreeAccessState();
    const pauseInfo = resolveSubscriptionPauseInfo({
      status: currentSub.status,
      isLifetime: currentSub.isLifetime,
      expiresAt: currentSub.expiresAt,
      trialExpiresAt: currentSub.trialExpiresAt,
      trialStartedAt: currentSub.trialStartedAt,
      activatedAt: currentSub.activatedAt,
      updatedAt: currentSub.updatedAt,
      freeAccessClockAnchorMs: currentSub.freeAccessClockAnchorMs,
      freeState,
      nowMs,
    });
    const currentExpiryIso =
      pauseInfo.effectiveExpiresAtIso ||
      (currentSub.status === 'trial_active'
        ? currentSub.trialExpiresAt || currentSub.expiresAt
        : currentSub.expiresAt);
    const currentExpiryMs = currentExpiryIso ? Date.parse(currentExpiryIso) : null;
    const nextExpiryMs = keepLifetime
      ? null
      : calculateNextExpiryMs({
          nowMs,
          currentStatus: currentSub.status,
          currentExpiresAtMs: currentExpiryMs,
          durationDays,
        });
    const nextActivatedAtMs =
      (currentSub.status === 'active' || currentSub.status === 'trial_active') &&
      currentSub.activatedAt &&
      (keepLifetime || (currentExpiryMs && currentExpiryMs > nowMs))
        ? Date.parse(currentSub.activatedAt)
        : nowMs;

    // Snapshot live discounted plan price atomically at redemption for commissionable PAID keys.
    const isCommissionable = isCommissionablePaidLicenseCode(codeData, normalized);
    let redemptionPricing: Record<string, unknown> | null = null;
    if (isCommissionable) {
      const serverTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
      const livePlanSnap = await tx.get(db.collection('subscriptionPlans').doc(planId));
      const livePlanData = livePlanSnap.exists
        ? (livePlanSnap.data() as Record<string, unknown>)
        : null;
      const livePlanPrice =
        livePlanData && typeof livePlanData.price === 'number' && Number.isFinite(livePlanData.price)
          ? livePlanData.price
          : null;
      const liveCurrency =
        livePlanData && typeof livePlanData.currency === 'string' && livePlanData.currency.trim()
          ? livePlanData.currency.trim().toUpperCase()
          : 'NGN';

      if (livePlanPrice !== null && livePlanPrice > 0) {
        const seasonalPricing = computeSeasonalPrice(
          livePlanPrice,
          freshSeason.status.enabled,
          freshSeason.status.activeUpdate,
          nowMs
        );
        const basePriceMinor = toMinorUnits(seasonalPricing.basePrice) ?? 0;
        const eligibleAmountMinor = toMinorUnits(seasonalPricing.finalPrice) ?? 0;
        redemptionPricing = {
          basePriceMinor,
          discountPercent: seasonalPricing.hasDiscount ? seasonalPricing.discountPercent : 0,
          eligibleAmountMinor,
          currency: liveCurrency,
          pricingSource: freshSeason.source,
          computedAtIso: new Date(nowMs).toISOString(),
          needsManualReview: eligibleAmountMinor <= 0,
          seasonEnabled: freshSeason.status.enabled,
          serverTimezone,
        };
      } else {
        // Still activate the customer's license, flagging affiliate review instead of failing redemption.
        redemptionPricing = {
          basePriceMinor: 0,
          discountPercent: 0,
          eligibleAmountMinor: 0,
          currency: liveCurrency,
          pricingSource: livePlanSnap.exists ? 'plan_price_missing' : 'plan_not_found',
          computedAtIso: new Date(nowMs).toISOString(),
          needsManualReview: true,
          seasonEnabled: freshSeason.status.enabled,
          serverTimezone,
        };
      }
    }

    const serverNow = FieldValue.serverTimestamp();
    const codeUpdatePayload: Record<string, unknown> = {
      status: 'redeemed',
      redeemedBy: user.uid,
      redeemedAt: serverNow,
      affiliateSyncStatus: isCommissionable ? 'pending' : 'none',
    };
    if (redemptionPricing) {
      codeUpdatePayload.redemptionPricing = redemptionPricing;
    }
    tx.update(codeRef, codeUpdatePayload);
    tx.set(subRef, {
      uid: user.uid,
      planId,
      planName,
      status: 'active',
      durationDays,
      isLifetime: keepLifetime,
      activatedAt: Timestamp.fromMillis(nextActivatedAtMs),
      expiresAt: nextExpiryMs === null ? null : Timestamp.fromMillis(nextExpiryMs),
      trialEligible: false,
      trialUsed: true,
      trialStartedAt: currentSub.trialStartedAt
        ? Timestamp.fromDate(new Date(currentSub.trialStartedAt))
        : null,
      trialExpiresAt: currentSub.trialExpiresAt
        ? Timestamp.fromDate(new Date(currentSub.trialExpiresAt))
        : null,
      lastPaymentId: currentSub.lastPaymentId,
      lastLicenseId: codeHash,
      freeAccessClockAnchorMs: nowMs,
      updatedAt: serverNow,
    });

    const histRef = db.collection('activationHistory').doc();
    tx.create(histRef, {
      uid: user.uid,
      type: 'license',
      planId,
      planName,
      durationMs: keepLifetime ? 0 : Math.max(1, durationDays) * DAY_MS,
      previousExpiresAt: currentExpiryIso ? Timestamp.fromDate(new Date(currentExpiryIso)) : null,
      newExpiresAt: nextExpiryMs === null ? null : Timestamp.fromMillis(nextExpiryMs),
      sourceRef: maskedCode,
      createdAt: serverNow,
    });

    return {
      maskedCode,
      planName,
      durationDays,
      isLifetime: keepLifetime,
      expiresAtIso: nextExpiryMs === null ? null : new Date(nextExpiryMs).toISOString(),
      affiliateEligible: isCommissionable,
      licenseSnapshot: {
        ...codeData,
        status: 'redeemed',
        redeemedBy: user.uid,
        redeemedAt: new Date(nowMs).toISOString(),
        affiliateSyncStatus: isCommissionable ? 'pending' : 'none',
        ...(redemptionPricing ? { redemptionPricing } : {}),
      },
    };
  });

  recordFirestoreWrite(3);

  if (outcome.affiliateEligible) {
    emitPurchaseEventNonBlocking(
      db,
      buildPurchaseEventFromLicenseCode(codeHash, outcome.licenseSnapshot)
    );
  }

  await appendAuditLog(db, {
    action: 'license_redeemed',
    uid: user.uid,
    actorUid: user.uid,
    note: outcome.isLifetime
      ? `Redeemed ${outcome.maskedCode} for Unlimited (Lifetime).`
      : `Redeemed ${outcome.maskedCode} for ${outcome.planName} (${outcome.durationDays}d).`,
  });

  const redeemedExpiresAtMs = outcome.expiresAtIso ? Date.parse(outcome.expiresAtIso) : null;
  setCachedPaidAccess(user.uid, {
    allowed: true,
    isAdmin: false,
    suspended: false,
    expiresAtMs: Number.isFinite(redeemedExpiresAtMs) ? redeemedExpiresAtMs : null,
    status: 200,
    code: 'OK',
    error: '',
  });
  invalidateAdminOverviewCache({ hard: true });
  hooks?.onAccessChanged?.(user.uid);
  const licensePayload = {
    source: 'firebase' as const,
    active: true,
    planName: outcome.planName,
    expiresAt: outcome.expiresAtIso,
    isLifetime: outcome.isLifetime,
  };
  await baileys.updateLicenseConfig(licensePayload);
  const reconnected = hooks?.ensureCustomerReconnected
    ? await hooks.ensureCustomerReconnected(user.uid, licensePayload)
    : await tryReconnectAfterRenewal(baileys);

  return { ...outcome, reconnected };
}

export async function suspendUserByAdmin(
  adminUser: VerifiedRequestUser,
  targetUid: string,
  note: string,
  baileys: BaileysManager
): Promise<void> {
  if (targetUid === adminUser.uid) {
    throw new SubscriptionHttpError(
      400,
      'SELF_SUSPEND_FORBIDDEN',
      'Administrators cannot suspend their own account.'
    );
  }
  const db = requireDb();
  const userRef = db.collection('users').doc(targetUid);
  const targetSnap = await userRef.get();
  const targetData = targetSnap.exists ? (targetSnap.data() as Record<string, unknown>) : undefined;
  const targetEmail = typeof targetData?.email === 'string' ? targetData.email : '';
  if (
    targetData?.role === 'admin' ||
    isSuperAdminEmail(targetEmail) ||
    (await isUserAdmin(targetUid))
  ) {
    throw new SubscriptionHttpError(
      403,
      'CANNOT_SUSPEND_ADMIN',
      'Administrator accounts are protected and cannot be suspended.'
    );
  }
  const subRef = db.collection('subscriptions').doc(targetUid);

  const batch = db.batch();
  batch.set(
    userRef,
    { accountStatus: 'suspended', updatedAt: FieldValue.serverTimestamp() },
    { merge: true }
  );
  batch.set(
    subRef,
    {
      uid: targetUid,
      status: 'suspended',
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );
  await batch.commit();

  await appendAuditLog(db, {
    action: 'suspended',
    uid: targetUid,
    actorUid: adminUser.uid,
    note: note || 'Account suspended by administrator.',
  });

  await createNotification({
    recipientUid: targetUid,
    recipientRole: 'customer',
    type: 'account_suspended',
    title: 'Account Suspended',
    message: note || 'Your PHANTOM account was suspended by an administrator.',
    severity: 'important',
    linkTab: 'subscription',
  });

  invalidatePaidAccessCache(targetUid);
  await baileys.updateLicenseConfig({ source: 'firebase', active: false });
  await baileys.disconnect(false).catch(() => {});
}

/**
 * Lets an admin directly add days (e.g. +7 days, +30 days) or grant Unlimited (Lifetime)
 * to any customer account, syncing Firestore, notifications, and live worker immediately.
 */
export async function grantTimeToUserByAdmin(params: {
  adminUser: VerifiedRequestUser;
  targetUid: string;
  days?: number;
  lifetime?: boolean;
  note?: string;
  hooks: CustomerSessionHooks;
}) {
  const db = requireDb();
  const cleanUid = String(params.targetUid ?? '').trim();
  if (!cleanUid) {
    throw new SubscriptionHttpError(400, 'INVALID_UID', 'Select a valid customer account.');
  }

  const makeLifetime = Boolean(params.lifetime);
  const days = makeLifetime ? 0 : Math.floor(Number(params.days) || 0);
  if (!makeLifetime && (!Number.isFinite(days) || days < 1 || days > 3650)) {
    throw new SubscriptionHttpError(
      400,
      'INVALID_DAYS',
      'Enter between 1 and 3650 days to add, or choose Unlimited (Lifetime).'
    );
  }

  const subRef = db.collection('subscriptions').doc(cleanUid);
  const nowMs = Date.now();

  const outcome = await db.runTransaction(async (tx) => {
    const subSnap = await tx.get(subRef);
    const currentSub = mapSubscriptionDoc(
      cleanUid,
      subSnap.exists ? (subSnap.data() as Record<string, unknown>) : undefined
    );
    const keepLifetime = Boolean(makeLifetime || currentSub.isLifetime);
    const freeState = await getFreeAccessState();
    const pauseInfo = resolveSubscriptionPauseInfo({
      status: currentSub.status,
      isLifetime: currentSub.isLifetime,
      expiresAt: currentSub.expiresAt,
      trialExpiresAt: currentSub.trialExpiresAt,
      trialStartedAt: currentSub.trialStartedAt,
      activatedAt: currentSub.activatedAt,
      updatedAt: currentSub.updatedAt,
      freeAccessClockAnchorMs: currentSub.freeAccessClockAnchorMs,
      freeState,
      nowMs,
    });
    const currentExpiryIso =
      pauseInfo.effectiveExpiresAtIso ||
      (currentSub.status === 'trial_active'
        ? currentSub.trialExpiresAt || currentSub.expiresAt
        : currentSub.expiresAt);
    const currentExpiryMs = currentExpiryIso ? Date.parse(currentExpiryIso) : null;
    const nextExpiryMs = keepLifetime
      ? null
      : calculateNextExpiryMs({
          nowMs,
          currentStatus: currentSub.status,
          currentExpiresAtMs: currentExpiryMs,
          durationDays: days,
        });
    const nextActivatedAtMs =
      (currentSub.status === 'active' || currentSub.status === 'trial_active') &&
      currentSub.activatedAt &&
      (keepLifetime || (currentExpiryMs && currentExpiryMs > nowMs))
        ? Date.parse(currentSub.activatedAt)
        : nowMs;

    const planId = keepLifetime ? LIFETIME_PLAN_ID : currentSub.planId || `admin_${days}d`;
    const planName = keepLifetime
      ? LIFETIME_PLAN_NAME
      : currentSub.planName && currentSub.status === 'active'
      ? currentSub.planName
      : `Admin Grant (+${days}d)`;
    const serverNow = FieldValue.serverTimestamp();

    tx.set(subRef, {
      uid: cleanUid,
      planId,
      planName,
      status: currentSub.status === 'suspended' ? 'suspended' : 'active',
      durationDays: keepLifetime ? 0 : days,
      isLifetime: keepLifetime,
      activatedAt: Timestamp.fromMillis(nextActivatedAtMs),
      expiresAt: nextExpiryMs === null ? null : Timestamp.fromMillis(nextExpiryMs),
      trialEligible: false,
      trialUsed: true,
      trialStartedAt: currentSub.trialStartedAt
        ? Timestamp.fromDate(new Date(currentSub.trialStartedAt))
        : null,
      trialExpiresAt: currentSub.trialExpiresAt
        ? Timestamp.fromDate(new Date(currentSub.trialExpiresAt))
        : null,
      lastPaymentId: currentSub.lastPaymentId,
      lastLicenseId: currentSub.lastLicenseId,
      freeAccessClockAnchorMs: nowMs,
      updatedAt: serverNow,
    });

    const histRef = db.collection('activationHistory').doc();
    tx.create(histRef, {
      uid: cleanUid,
      type: 'license',
      planId,
      planName: keepLifetime ? LIFETIME_PLAN_NAME : `Admin Grant (+${days}d)`,
      durationMs: keepLifetime ? 0 : days * DAY_MS,
      previousExpiresAt: currentExpiryIso ? Timestamp.fromDate(new Date(currentExpiryIso)) : null,
      newExpiresAt: nextExpiryMs === null ? null : Timestamp.fromMillis(nextExpiryMs),
      sourceRef: params.note?.trim().slice(0, 80) || `admin:${params.adminUser.uid.slice(0, 8)}`,
      createdAt: serverNow,
    });

    return {
      isLifetime: keepLifetime,
      days,
      planName,
      status: currentSub.status === 'suspended' ? 'suspended' : 'active',
      expiresAtIso: nextExpiryMs === null ? null : new Date(nextExpiryMs).toISOString(),
    };
  });

  void appendAuditLog(db, {
    action: 'approved',
    uid: cleanUid,
    actorUid: params.adminUser.uid,
    note: outcome.isLifetime
      ? `Admin granted Unlimited (Lifetime) access${params.note ? `: ${params.note}` : '.'}`
      : `Admin added +${days} day(s)${outcome.expiresAtIso ? ` (new expiry ${outcome.expiresAtIso})` : ''}${params.note ? ` — ${params.note}` : '.'}`,
  }).catch(() => undefined);

  void createNotification({
    recipientUid: cleanUid,
    recipientRole: 'customer',
    type: 'licence_extended',
    title: outcome.isLifetime ? 'Unlimited Access Granted' : 'Licence Extended',
    message: outcome.isLifetime
      ? 'An administrator granted your PHANTOM account Unlimited (Lifetime) access.'
      : `An administrator added +${days} day${days === 1 ? '' : 's'} to your PHANTOM licence.`,
    severity: 'important',
    linkTab: 'subscription',
  }).catch(() => undefined);

  if (outcome.status === 'active') {
    const grantedExpiresAtMs = outcome.expiresAtIso ? Date.parse(outcome.expiresAtIso) : null;
    setCachedPaidAccess(cleanUid, {
      allowed: true,
      isAdmin: false,
      suspended: false,
      expiresAtMs: Number.isFinite(grantedExpiresAtMs) ? grantedExpiresAtMs : null,
      status: 200,
      code: 'OK',
      error: '',
    });
    invalidateCustomerDashboardCache(cleanUid);
    invalidateAdminOverviewCache({ hard: true });
    params.hooks.onAccessChanged?.(cleanUid);
    const licensePayload = {
      source: 'firebase',
      active: true,
      planName: outcome.planName,
      expiresAt: outcome.expiresAtIso,
      isLifetime: outcome.isLifetime,
    };
    void Promise.resolve()
      .then(async () => {
        await params.hooks.updateCustomerLicenseIfLoaded(cleanUid, licensePayload);
        if (params.hooks.ensureCustomerReconnected) {
          await params.hooks.ensureCustomerReconnected(cleanUid, licensePayload);
        } else {
          await params.hooks.reconnectCustomerIfLoaded(cleanUid);
        }
      })
      .catch(() => undefined);
  } else {
    invalidatePaidAccessCache(cleanUid);
    invalidateCustomerDashboardCache(cleanUid);
    invalidateAdminOverviewCache({ hard: true });
    params.hooks.onAccessChanged?.(cleanUid);
  }

  return { ...outcome, reconnected: false };
}

/**
 * Removes/revokes every active, trial, or Unlimited (Lifetime) licence for a customer
 * and resets their account back to zero active licences immediately.
 */
export async function revokeAllLicensesForUserByAdmin(params: {
  adminUser: VerifiedRequestUser;
  targetUid: string;
  note?: string;
  hooks: CustomerSessionHooks;
}): Promise<{ revokedCodes: number; previousPlan: string | null }> {
  const db = requireDb();
  const cleanUid = String(params.targetUid ?? '').trim();
  if (!cleanUid) {
    throw new SubscriptionHttpError(400, 'INVALID_UID', 'Select a valid customer account.');
  }
  if (cleanUid === params.adminUser.uid) {
    throw new SubscriptionHttpError(400, 'CANNOT_REVOKE_SELF', 'You cannot remove licences from your own admin account.');
  }
  if (await isUserAdmin(cleanUid)) {
    throw new SubscriptionHttpError(403, 'CANNOT_REVOKE_ADMIN', 'Administrator accounts cannot have licences removed.');
  }

  const subRef = db.collection('subscriptions').doc(cleanUid);
  const previousPlan = await db.runTransaction(async (tx) => {
    const snap = await tx.get(subRef);
    const prev = snap.exists
      ? mapSubscriptionDoc(cleanUid, snap.data() as Record<string, unknown>)
      : null;
    const serverNow = FieldValue.serverTimestamp();
    tx.set(subRef, {
      uid: cleanUid,
      planId: null,
      planName: null,
      status: 'none',
      durationDays: 0,
      isLifetime: false,
      activatedAt: null,
      expiresAt: null,
      trialEligible: false,
      trialUsed: true,
      trialStartedAt: null,
      trialExpiresAt: null,
      lastPaymentId: null,
      lastLicenseId: null,
      updatedAt: serverNow,
    });

    const histRef = db.collection('activationHistory').doc();
    tx.create(histRef, {
      uid: cleanUid,
      type: 'license',
      planId: 'revoked_to_zero',
      planName: 'All Licences Removed by Admin',
      durationMs: 0,
      previousExpiresAt:
        prev?.expiresAt && !Number.isNaN(Date.parse(prev.expiresAt))
          ? Timestamp.fromDate(new Date(prev.expiresAt))
          : null,
      newExpiresAt: null,
      sourceRef: params.note?.trim().slice(0, 80) || `admin:${params.adminUser.uid.slice(0, 8)}`,
      createdAt: serverNow,
    });

    return prev?.planName || (prev?.isLifetime ? LIFETIME_PLAN_NAME : null);
  });

  // Also revoke any licenseCodes redeemed by this user
  let revokedCodes = 0;
  const revokedPaidCodeHashes: string[] = [];
  try {
    const codesSnap = await db
      .collection('licenseCodes')
      .where('redeemedBy', '==', cleanUid)
      .limit(100)
      .get();
    if (!codesSnap.empty) {
      const batch = db.batch();
      for (const docSnap of codesSnap.docs) {
        const data = docSnap.data() as Record<string, unknown>;
        if (data.status !== 'revoked') {
          batch.update(docSnap.ref, {
            status: 'revoked',
            revokedBy: params.adminUser.uid,
            revokedAt: FieldValue.serverTimestamp(),
          });
          revokedCodes += 1;
          if (String(data.saleType ?? '').trim().toLowerCase() === 'paid') {
            revokedPaidCodeHashes.push(docSnap.id);
          }
        }
      }
      if (revokedCodes > 0) {
        await batch.commit();
      }
    }
  } catch {
    // Non-fatal if code index query fails; subscription doc is already reset to zero
  }

  if (revokedPaidCodeHashes.length > 0) {
    void notifyAffiliatePaidLicensesRevoked({
      customerUid: cleanUid,
      revokedCodeHashes: revokedPaidCodeHashes,
      actorUid: params.adminUser.uid,
      note: params.note ?? null,
    }).catch(() => undefined);
  }

  // Immediately lock paid access cache BEFORE responding so live queue/guards update on the spot
  setCachedPaidAccess(cleanUid, {
    allowed: false,
    isAdmin: false,
    suspended: false,
    expiresAtMs: null,
    status: 402,
    code: 'SUBSCRIPTION_REQUIRED',
    error: 'Your PHANTOM licence was removed. Purchase or redeem a new licence to resume bot access.',
  });
  invalidateCustomerDashboardCache(cleanUid);
  invalidateAdminOverviewCache({ hard: true });
  params.hooks.onAccessChanged?.(cleanUid);

  recordFirestoreWrite(1 + revokedCodes);

  // Run slow cloud backup, socket pause, audit log, and notification in the background
  // so the admin UI bounces back with the result immediately instead of waiting.
  void Promise.resolve()
    .then(async () => {
      await params.hooks.updateCustomerLicenseIfLoaded(cleanUid, {
        source: 'firebase',
        active: false,
        planName: null,
        expiresAt: null,
        isLifetime: false,
      });
      await params.hooks.disconnectCustomerNonDestructive(cleanUid);
    })
    .catch(() => undefined);

  void appendAuditLog(db, {
    action: 'license_revoked',
    uid: cleanUid,
    actorUid: params.adminUser.uid,
    note: `Admin removed all licences (reset to zero; previous: ${previousPlan || 'none'}, codes revoked: ${revokedCodes})${params.note ? ` — ${params.note}` : '.'}`,
  }).catch(() => undefined);

  void createNotification({
    recipientUid: cleanUid,
    recipientRole: 'customer',
    type: 'licence_expired',
    title: 'Licence Removed',
    message:
      'An administrator removed your active PHANTOM licence. Purchase or redeem a new licence to resume bot access.',
    severity: 'important',
    linkTab: 'subscription',
  }).catch(() => undefined);

  return { revokedCodes, previousPlan };
}

const ADMIN_OVERVIEW_CACHE_TTL_MS = 24 * 60 * 60_000;
const ADMIN_OVERVIEW_SOFT_REFRESH_COOLDOWN_MS = 15 * 60_000;
const ADMIN_OVERVIEW_DOC_ID = 'system:admin_overview_cache';
const ADMIN_OVERVIEW_FILE_PATH = path.resolve(process.cwd(), 'data', 'admin-overview-cache.json');
let adminOverviewHydrated = false;
let adminOverviewCache: {
  data: {
    counts: {
      pendingPayments: number;
      activeSubscriptions: number;
      expiredSubscriptions: number;
      unusedLicenses: number;
    };
    payments: PaymentSubmission[];
    licenses: LicenseCodeRecord[];
    auditLogs: PaymentAuditEntry[];
  };
  cachedAtMs: number;
} | null = null;
let adminOverviewDirtyAtMs = 0;
let adminOverviewInFlight: Promise<{
  counts: {
    pendingPayments: number;
    activeSubscriptions: number;
    expiredSubscriptions: number;
    unusedLicenses: number;
  };
  payments: PaymentSubmission[];
  licenses: LicenseCodeRecord[];
  auditLogs: PaymentAuditEntry[];
}> | null = null;

async function hydrateAdminOverviewCacheOnce(): Promise<void> {
  if (adminOverviewHydrated) return;
  adminOverviewHydrated = true;
  if (adminOverviewCache) return;
  try {
    if (isMongoAppStateConfigured()) {
      const res = await mongoGetBotConfigDocStrict(ADMIN_OVERVIEW_DOC_ID);
      if (res.status === 'found' && res.data?.data && typeof res.data.cachedAtMs === 'number') {
        adminOverviewCache = {
          data: res.data.data as NonNullable<typeof adminOverviewCache>['data'],
          cachedAtMs: res.data.cachedAtMs,
        };
        return;
      }
    }
    const raw = await fs.readFile(ADMIN_OVERVIEW_FILE_PATH, 'utf8');
    const parsed = JSON.parse(raw) as { data?: NonNullable<typeof adminOverviewCache>['data']; cachedAtMs?: number };
    if (parsed?.data && typeof parsed.cachedAtMs === 'number') {
      adminOverviewCache = { data: parsed.data, cachedAtMs: parsed.cachedAtMs };
    }
  } catch {
    // No persisted cache available yet
  }
}

function persistAdminOverviewCache(entry: NonNullable<typeof adminOverviewCache>): void {
  void fs
    .mkdir(path.dirname(ADMIN_OVERVIEW_FILE_PATH), { recursive: true })
    .then(() => fs.writeFile(ADMIN_OVERVIEW_FILE_PATH, JSON.stringify(entry), 'utf8'))
    .catch(() => undefined);
  if (isMongoAppStateConfigured()) {
    void mongoUpsertBotConfigDoc(
      ADMIN_OVERVIEW_DOC_ID,
      entry as unknown as Record<string, unknown>
    ).catch(() => undefined);
  }
}

export function invalidateAdminOverviewCache(options?: { hard?: boolean }): void {
  if (options?.hard) {
    adminOverviewCache = null;
    adminOverviewDirtyAtMs = 0;
  } else {
    adminOverviewDirtyAtMs = Date.now();
  }
  bumpAdminSyncVersion();
}

export async function getAdminOverview(options?: { forceRefresh?: boolean }) {
  if (!options?.forceRefresh && !adminOverviewCache) {
    await hydrateAdminOverviewCacheOnce();
  }
  const nowMs = Date.now();
  const effectiveOverviewCooldownMs = isMongoAppStateConfigured()
    ? 1_000
    : ADMIN_OVERVIEW_SOFT_REFRESH_COOLDOWN_MS;
  const isDirtyAndCooledDown =
    adminOverviewDirtyAtMs > 0 &&
    nowMs - (adminOverviewCache?.cachedAtMs ?? 0) >= effectiveOverviewCooldownMs;
  if (
    !options?.forceRefresh &&
    !isDirtyAndCooledDown &&
    adminOverviewCache &&
    nowMs - adminOverviewCache.cachedAtMs < ADMIN_OVERVIEW_CACHE_TTL_MS
  ) {
    recordFirestoreCacheHit(1);
    return adminOverviewCache.data;
  }
  if (!options?.forceRefresh && adminOverviewInFlight) {
    return adminOverviewInFlight;
  }

  const run = (async () => {
    const db = requireDb();
    const [paymentsSnap, subsSnap, licensesSnap, auditSnap] = await Promise.all([
      db.collection('paymentSubmissions').orderBy('createdAt', 'desc').limit(100).get().catch(async () =>
        db.collection('paymentSubmissions').limit(100).get()
      ),
      db.collection('subscriptions').limit(200).get(),
      db.collection('licenseCodes').limit(200).get(),
      db.collection('paymentAuditLogs').orderBy('createdAt', 'desc').limit(50).get().catch(async () =>
        db.collection('paymentAuditLogs').limit(50).get()
      ),
    ]);
    recordFirestoreRead(
      Math.max(1, paymentsSnap.size) +
      Math.max(1, subsSnap.size) +
      Math.max(1, licensesSnap.size) +
      Math.max(1, auditSnap.size)
    );
    adminOverviewDirtyAtMs = 0;

    const payments = paymentsSnap.docs
      .map((d) => mapPaymentDoc(d.id, d.data() as Record<string, unknown>))
      .sort((a, b) => Date.parse(b.createdAt || '0') - Date.parse(a.createdAt || '0'));

    const freeState = await getFreeAccessState();
    const overviewNowMs = Date.now();
    const subCounts = { active: 0, pending_payment: 0, expired: 0, suspended: 0 };
    for (const d of subsSnap.docs) {
      const subData = d.data() as Record<string, unknown>;
      const rawStatus = String(subData?.status || 'none');
      const isLifetimeDoc = Boolean(subData?.isLifetime || subData?.planId === LIFETIME_PLAN_ID);
      if (
        !isLifetimeDoc &&
        !freeState.active &&
        (rawStatus === 'active' || rawStatus === 'trial_active')
      ) {
        const rawExp = toIso(subData?.expiresAt);
        const rawTrialExp = toIso(subData?.trialExpiresAt);
        const pauseInfo = resolveSubscriptionPauseInfo({
          status: rawStatus,
          isLifetime: false,
          expiresAt: rawExp,
          trialExpiresAt: rawTrialExp,
          trialStartedAt: toIso(subData?.trialStartedAt),
          activatedAt: toIso(subData?.activatedAt),
          updatedAt: toIso(subData?.updatedAt),
          freeAccessClockAnchorMs:
            typeof subData?.freeAccessClockAnchorMs === 'number'
              ? subData.freeAccessClockAnchorMs
              : null,
          freeState,
          nowMs: overviewNowMs,
        });
        const effIso =
          pauseInfo.effectiveExpiresAtIso ||
          (rawStatus === 'trial_active' ? rawTrialExp || rawExp : rawExp);
        const effMs = effIso ? Date.parse(effIso) : NaN;
        if (Number.isFinite(effMs) && effMs <= overviewNowMs) {
          subCounts.expired += 1;
          continue;
        }
      }
      if (rawStatus === 'trial_active') {
        subCounts.active += 1;
      } else if (rawStatus === 'trial_expired') {
        subCounts.expired += 1;
      } else if (rawStatus in subCounts) {
        subCounts[rawStatus as keyof typeof subCounts] += 1;
      }
    }

    const licenses: LicenseCodeRecord[] = licensesSnap.docs
      .map((d) => {
        const data = d.data() as Record<string, unknown>;
        return {
          id: d.id,
          maskedCode: typeof data.maskedCode === 'string' ? data.maskedCode : 'PHM-****-****-****',
          planId: typeof data.planId === 'string' ? data.planId : '',
          planName: typeof data.planName === 'string' ? data.planName : '',
          durationDays: typeof data.durationDays === 'number' ? data.durationDays : 30,
          isLifetime: Boolean(data.isLifetime || data.planId === LIFETIME_PLAN_ID),
          saleType: (data.saleType === 'paid' || data.saleType === 'free'
            ? data.saleType
            : undefined) as LicenseCodeRecord['saleType'],
          isCustomDuration:
            typeof data.isCustomDuration === 'boolean' ? data.isCustomDuration : undefined,
          licenseCodePrefix: (data.licenseCodePrefix === 'PHM' || data.licenseCodePrefix === 'FREE'
            ? data.licenseCodePrefix
            : undefined) as LicenseCodeRecord['licenseCodePrefix'],
          affiliateSyncStatus: (data.affiliateSyncStatus === 'pending' ||
          data.affiliateSyncStatus === 'synced'
            ? data.affiliateSyncStatus
            : 'none') as LicenseCodeRecord['affiliateSyncStatus'],
          status: (data.status === 'redeemed' || data.status === 'revoked'
            ? data.status
            : 'unused') as LicenseCodeRecord['status'],
          createdBy: typeof data.createdBy === 'string' ? data.createdBy : null,
          createdAt: toIso(data.createdAt),
          redeemedBy: typeof data.redeemedBy === 'string' ? data.redeemedBy : null,
          redeemedAt: toIso(data.redeemedAt),
          revokedBy: typeof data.revokedBy === 'string' ? data.revokedBy : null,
          revokedAt: toIso(data.revokedAt),
        };
      })
      .sort((a, b) => Date.parse(b.createdAt || '0') - Date.parse(a.createdAt || '0'));

    const auditLogs: PaymentAuditEntry[] = auditSnap.docs
      .map((d) => {
        const data = d.data() as Record<string, unknown>;
        return {
          id: d.id,
          action: (typeof data.action === 'string' ? data.action : 'submitted') as PaymentAuditEntry['action'],
          uid: typeof data.uid === 'string' ? data.uid : null,
          actorUid: typeof data.actorUid === 'string' ? data.actorUid : null,
          paymentId: typeof data.paymentId === 'string' ? data.paymentId : null,
          note: typeof data.note === 'string' ? data.note : null,
          createdAt: toIso(data.createdAt),
        };
      })
      .sort((a, b) => Date.parse(b.createdAt || '0') - Date.parse(a.createdAt || '0'));

    const result = {
      counts: {
        pendingPayments: payments.filter((p) => p.status === 'pending').length,
        activeSubscriptions: subCounts.active,
        expiredSubscriptions: subCounts.expired,
        unusedLicenses: licenses.filter((l) => l.status === 'unused').length,
      },
      payments,
      licenses,
      auditLogs,
    };
    adminOverviewCache = { data: result, cachedAtMs: Date.now() };
    persistAdminOverviewCache(adminOverviewCache);
    return result;
  })();

  adminOverviewInFlight = run;
  try {
    return await run;
  } finally {
    if (adminOverviewInFlight === run) {
      adminOverviewInFlight = null;
    }
  }
}

/**
 * Background server-side expiration sweep: safely flips expired active subscriptions
 * to 'expired' and pauses the bot socket WITHOUT deleting WhatsApp credentials.
 */
interface CachedPaidAccessEntry {
  allowed: boolean;
  isAdmin: boolean;
  suspended: boolean;
  suspensionReason?: string;
  expiresAtMs: number | null;
  status: number;
  code: string;
  error: string;
  cachedAtMs: number;
}

const FIRESTORE_QUOTA_COOLDOWN_MS = 10 * 60_000;
const ACCESS_LIVE_CACHE_TTL_MS = 5 * 60_000;
const ACCESS_DENIED_CACHE_TTL_MS = 10_000;
const FULL_WARM_SWEEP_INTERVAL_MS = 60 * 60_000;
const SWEEP_PAGE_SIZE = 250;
const ACCESS_CACHE_PATH = path.resolve(process.cwd(), '.baileys_customers', '_access_cache.json');
const paidAccessCache = new Map<string, CachedPaidAccessEntry>();
let accessCacheLoaded = false;
let accessCachePersistTimer: ReturnType<typeof setTimeout> | null = null;
let firestoreQuotaCooldownUntilMs = 0;
let lastFullWarmSweepAtMs = 0;

export function isFirestoreQuotaExhaustedError(err: unknown): boolean {
  return isFirestoreQuotaLikeError(err);
}

export function isFirestoreQuotaCooldownActive(): boolean {
  return Date.now() < firestoreQuotaCooldownUntilMs;
}

/**
 * Clears a user's cached paid access immediately after any admin or billing mutation
 * so suspensions, renewals, revocations, and code redemptions take effect with 0s delay.
 */
export function invalidatePaidAccessCache(uid?: string): void {
  if (uid) {
    paidAccessCache.delete(uid);
  } else {
    paidAccessCache.clear();
  }
  invalidateCustomerDashboardCache(uid);
  bumpAdminSyncVersion();
  schedulePersistAccessCache();
}

function tripFirestoreQuotaCooldown(err: unknown): boolean {
  if (!isFirestoreQuotaExhaustedError(err)) return false;
  const alreadyActive = isFirestoreQuotaCooldownActive();
  firestoreQuotaCooldownUntilMs = Date.now() + FIRESTORE_QUOTA_COOLDOWN_MS;
  if (!alreadyActive) {
    console.warn(
      '[PHANTOM] Firestore daily quota exhausted — serving cached access & pausing Firestore reads/writes for 10m:',
      new Date(firestoreQuotaCooldownUntilMs).toISOString()
    );
  }
  return true;
}

function sanitizeCachedAccessEntry(raw: unknown): CachedPaidAccessEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const entry = raw as Partial<CachedPaidAccessEntry>;
  return {
    allowed: Boolean(entry.allowed),
    isAdmin: Boolean(entry.isAdmin),
    suspended: Boolean(entry.suspended),
    suspensionReason:
      typeof entry.suspensionReason === 'string' ? entry.suspensionReason : undefined,
    expiresAtMs:
      typeof entry.expiresAtMs === 'number' && Number.isFinite(entry.expiresAtMs)
        ? entry.expiresAtMs
        : null,
    status: typeof entry.status === 'number' ? entry.status : 402,
    code: typeof entry.code === 'string' ? entry.code : 'SUBSCRIPTION_REQUIRED',
    error:
      typeof entry.error === 'string'
        ? entry.error
        : 'An active PHANTOM licence is required.',
    cachedAtMs: typeof entry.cachedAtMs === 'number' ? entry.cachedAtMs : Date.now(),
  };
}

function mergeAccessCacheMap(raw: Record<string, unknown> | null): void {
  if (!raw || typeof raw !== 'object') return;
  for (const [uid, value] of Object.entries(raw)) {
    if (!uid) continue;
    const clean = sanitizeCachedAccessEntry(value);
    if (!clean) continue;
    // Never resurrect stale "no license" denials from disk/MongoDB — only trust
    // persisted allowed/admin/suspended entries so a newly paid user is never locked out.
    if (!clean.allowed && !clean.isAdmin && !clean.suspended) continue;
    const existing = paidAccessCache.get(uid);
    if (!existing || clean.cachedAtMs >= existing.cachedAtMs) {
      paidAccessCache.set(uid, clean);
    }
  }
}

async function ensureAccessCacheLoaded(): Promise<void> {
  if (accessCacheLoaded) return;
  accessCacheLoaded = true;
  // 1) Local disk snapshot (instant)
  try {
    const raw = await fs.readFile(ACCESS_CACHE_PATH, 'utf8');
    mergeAccessCacheMap(JSON.parse(raw) as Record<string, unknown>);
  } catch {
    // Missing or unreadable cache file is non-fatal
  }
  // 2) MongoDB mirror (survives Railway account switches with no volume)
  try {
    const mongoEntries = await mongoLoadAccessCache();
    mergeAccessCacheMap(mongoEntries);
  } catch {
    // Non-fatal
  }
}

function schedulePersistAccessCache(): void {
  if (accessCachePersistTimer) return;
  accessCachePersistTimer = setTimeout(() => {
    accessCachePersistTimer = null;
    const obj: Record<string, CachedPaidAccessEntry> = {};
    for (const [uid, entry] of paidAccessCache.entries()) {
      // Do not persist non-suspended "no license" denials so restarts never lock out paying users.
      if (!entry.allowed && !entry.isAdmin && !entry.suspended) continue;
      obj[uid] = entry;
    }
    void fs
      .mkdir(path.dirname(ACCESS_CACHE_PATH), { recursive: true })
      .then(() => fs.writeFile(ACCESS_CACHE_PATH, JSON.stringify(obj), 'utf8'))
      .catch(() => undefined);
    void mongoSaveAccessCache(obj as Record<string, unknown>).catch(() => undefined);
  }, 15_000);
  if (typeof accessCachePersistTimer.unref === 'function') {
    accessCachePersistTimer.unref();
  }
}

function resolveSubscriptionExpiryMs(sub: CustomerSubscription): number | null {
  if (sub.isLifetime && sub.status === 'active') return null;
  const pauseInfo = resolveSubscriptionPauseInfo({
    status: sub.status,
    isLifetime: sub.isLifetime,
    expiresAt: sub.expiresAt,
    trialExpiresAt: sub.trialExpiresAt,
    trialStartedAt: sub.trialStartedAt,
    activatedAt: sub.activatedAt,
    updatedAt: sub.updatedAt,
    freeAccessClockAnchorMs: sub.freeAccessClockAnchorMs,
    freeState: getFreeAccessStateSync(),
    nowMs: Date.now(),
  });
  if (pauseInfo.effectiveExpiresAtMs !== null) {
    return pauseInfo.effectiveExpiresAtMs;
  }
  if (sub.status === 'trial_active') {
    const ms = sub.trialExpiresAt ? Date.parse(sub.trialExpiresAt) : NaN;
    return Number.isFinite(ms) ? ms : null;
  }
  if (sub.status === 'active') {
    if (sub.isLifetime) return null;
    const ms = sub.expiresAt ? Date.parse(sub.expiresAt) : NaN;
    return Number.isFinite(ms) ? ms : null;
  }
  return null;
}

export function setCachedPaidAccess(uid: string, entry: Omit<CachedPaidAccessEntry, 'cachedAtMs'>): void {
  paidAccessCache.set(uid, { ...entry, cachedAtMs: Date.now() });
  schedulePersistAccessCache();
}

export function getCachedPaidAccessExpiryMs(uid: string): number | null {
  return paidAccessCache.get(uid)?.expiresAtMs ?? null;
}

export function getCachedPaidAccessSummary(uid: string): CachedPaidAccessEntry | null {
  const entry = paidAccessCache.get(uid);
  if (!entry) return null;
  const ttl =
    !entry.allowed && !entry.isAdmin && !entry.suspended
      ? ACCESS_DENIED_CACHE_TTL_MS
      : ACCESS_LIVE_CACHE_TTL_MS;
  if (Date.now() - entry.cachedAtMs >= ttl) {
    paidAccessCache.delete(uid);
    return null;
  }
  return entry;
}

// Lightweight Admin-only Firestore read/write/cache telemetry (reset on server restart)
const firestoreTelemetry = {
  reads: 0,
  writes: 0,
  cacheHits: 0,
  cacheMisses: 0,
  startedAt: new Date().toISOString(),
};

export function recordFirestoreRead(count = 1): void {
  firestoreTelemetry.reads += Math.max(0, Math.floor(count));
}

export function recordFirestoreWrite(count = 1): void {
  firestoreTelemetry.writes += Math.max(0, Math.floor(count));
}

export function recordFirestoreCacheHit(count = 1): void {
  firestoreTelemetry.cacheHits += Math.max(0, Math.floor(count));
}

export function getFirestoreUsageStats(): {
  reads: number;
  writes: number;
  cacheHits: number;
  cacheMisses: number;
  cachedUsers: number;
  quotaCooldownActive: boolean;
  quotaCooldownUntilIso: string | null;
  hitRatePercent: number;
  startedAt: string;
} {
  const totalLookups = firestoreTelemetry.cacheHits + firestoreTelemetry.cacheMisses;
  return {
    reads: firestoreTelemetry.reads,
    writes: firestoreTelemetry.writes,
    cacheHits: firestoreTelemetry.cacheHits,
    cacheMisses: firestoreTelemetry.cacheMisses,
    cachedUsers: paidAccessCache.size,
    quotaCooldownActive: isFirestoreQuotaCooldownActive(),
    quotaCooldownUntilIso: isFirestoreQuotaCooldownActive()
      ? new Date(firestoreQuotaCooldownUntilMs).toISOString()
      : null,
    hitRatePercent:
      totalLookups > 0 ? Math.round((firestoreTelemetry.cacheHits / totalLookups) * 100) : 100,
    startedAt: firestoreTelemetry.startedAt,
  };
}

/**
 * Returns every known active/trial subscriber and admin UID from the MongoDB-mirrored
 * in-memory access cache plus (when Firestore is ready and not in quota cooldown) live
 * Firestore `subscriptions` and `admins` collections. Used on server startup/redeploy so
 * active bots auto-reconnect in the background even if nobody opens the website.
 */
export async function getKnownActiveSubscriptionUids(): Promise<string[]> {
  await ensureAccessCacheLoaded();
  const uids = new Set<string>();
  const nowMs = Date.now();
  for (const [uid, entry] of paidAccessCache.entries()) {
    if (!uid || entry.suspended) continue;
    if (entry.isAdmin) {
      uids.add(uid);
      continue;
    }
    if (entry.allowed && (entry.expiresAtMs === null || entry.expiresAtMs > nowMs)) {
      uids.add(uid);
    }
  }

  const db = getAdminFirestore();
  if (!db || isFirestoreQuotaCooldownActive()) {
    return Array.from(uids);
  }

  try {
    const adminSnap = await db.collection('admins').limit(100).get();
    for (const d of adminSnap.docs) {
      if (d.id) uids.add(d.id);
    }
  } catch (err) {
    if (tripFirestoreQuotaCooldown(err)) {
      return Array.from(uids);
    }
  }

  try {
    let lastDoc: FirebaseFirestore.QueryDocumentSnapshot | null = null;
    const maxPages = 8; // Up to 2,000 active/trial subscriptions
    for (let page = 0; page < maxPages; page += 1) {
      let query = db
        .collection('subscriptions')
        .where('status', 'in', ['active', 'trial_active'])
        .orderBy('__name__')
        .limit(SWEEP_PAGE_SIZE);
      if (lastDoc) query = query.startAfter(lastDoc);
      const snap = await query.get();
      if (snap.empty) break;
      for (const docSnap of snap.docs) {
        const data = docSnap.data() as Record<string, unknown>;
        const sub = mapSubscriptionDoc(docSnap.id, data);
        const expiryMs = resolveSubscriptionExpiryMs(sub);
        if (expiryMs === null || expiryMs > nowMs) {
          uids.add(docSnap.id);
        }
      }
      if (snap.docs.length < SWEEP_PAGE_SIZE) break;
      lastDoc = snap.docs[snap.docs.length - 1];
    }
  } catch (err) {
    if (tripFirestoreQuotaCooldown(err)) {
      return Array.from(uids);
    }
    // Fallback without orderBy('__name__') if composite index is absent
    try {
      const snap = await db
        .collection('subscriptions')
        .where('status', 'in', ['active', 'trial_active'])
        .limit(1000)
        .get();
      for (const docSnap of snap.docs) {
        const data = docSnap.data() as Record<string, unknown>;
        const sub = mapSubscriptionDoc(docSnap.id, data);
        const expiryMs = resolveSubscriptionExpiryMs(sub);
        if (expiryMs === null || expiryMs > nowMs) {
          uids.add(docSnap.id);
        }
      }
    } catch (fallbackErr) {
      tripFirestoreQuotaCooldown(fallbackErr);
    }
  }

  return Array.from(uids);
}

async function disconnectUidSafely(
  uid: string,
  hooks: CustomerSessionHooks | BaileysManager | null
): Promise<void> {
  if (!hooks) return;
  try {
    if ('disconnectCustomerNonDestructive' in hooks) {
      await hooks.disconnectCustomerNonDestructive(uid);
    } else if (
      'disconnectNonDestructive' in hooks &&
      typeof hooks.disconnectNonDestructive === 'function'
    ) {
      await hooks.disconnectNonDestructive();
    }
  } catch {
    // Non-fatal during cached expiry pause
  }
}

async function evaluateCachedPaidAccess(
  uid: string,
  hooks: CustomerSessionHooks | BaileysManager | null
): Promise<{ allowed: true } | { allowed: false; status: number; code: string; error: string }> {
  await ensureAccessCacheLoaded();
  const entry = paidAccessCache.get(uid);
  if (!entry) {
    return {
      allowed: false,
      status: 503,
      code: 'FIRESTORE_QUOTA_EXCEEDED',
      error:
        'Database daily quota is reached. New accounts and updates resume after midnight Pacific.',
    };
  }
  if (entry.suspended && !entry.isAdmin) {
    return {
      allowed: false,
      status: 403,
      code: 'ACCOUNT_SUSPENDED',
      error: entry.suspensionReason || 'Account suspended by administrator.',
    };
  }
  if (entry.isAdmin) {
    return { allowed: true };
  }
  if (!entry.allowed) {
    return {
      allowed: false,
      status: entry.status || 402,
      code: entry.code || 'SUBSCRIPTION_REQUIRED',
      error: entry.error || 'An active PHANTOM licence is required for this action.',
    };
  }
  if (entry.expiresAtMs !== null && Date.now() >= entry.expiresAtMs) {
    const expiredError =
      'Your licence or free trial has expired. Renew or redeem a licence code once service resets.';
    setCachedPaidAccess(uid, {
      ...entry,
      allowed: false,
      status: 402,
      code: 'SUBSCRIPTION_REQUIRED',
      error: expiredError,
    });
    await disconnectUidSafely(uid, hooks);
    return {
      allowed: false,
      status: 402,
      code: 'SUBSCRIPTION_REQUIRED',
      error: expiredError,
    };
  }
  return { allowed: true };
}

const emittedCachedWarningKeys = new Set<string>();
const WARNING_DEDUPE_PATH = path.resolve(process.cwd(), 'data', 'expiry-warning-dedupe.json');
let warningDedupeLoaded = false;
let warningDedupePersistTimer: NodeJS.Timeout | null = null;

async function ensureWarningDedupeLoaded(): Promise<void> {
  if (warningDedupeLoaded) return;
  warningDedupeLoaded = true;
  try {
    const raw = await fs.readFile(WARNING_DEDUPE_PATH, 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        if (typeof item === 'string' && item.trim()) {
          emittedCachedWarningKeys.add(item);
        }
      }
    }
  } catch {
    // Non-fatal if file does not exist yet
  }
}

function schedulePersistWarningDedupe(): void {
  if (warningDedupePersistTimer) return;
  warningDedupePersistTimer = setTimeout(() => {
    warningDedupePersistTimer = null;
    const list = Array.from(emittedCachedWarningKeys).slice(-4000);
    void fs
      .mkdir(path.dirname(WARNING_DEDUPE_PATH), { recursive: true })
      .then(() => fs.writeFile(WARNING_DEDUPE_PATH, JSON.stringify(list), 'utf8'))
      .catch(() => undefined);
  }, 5_000);
  if (typeof warningDedupePersistTimer.unref === 'function') {
    warningDedupePersistTimer.unref();
  }
}

export async function runCachedSubscriptionExpirySweep(
  hooks: CustomerSessionHooks | BaileysManager | null
): Promise<number> {
  const freeState = await getFreeAccessState();
  if (freeState.active) return 0;
  await ensureAccessCacheLoaded();
  await ensureWarningDedupeLoaded();
  const nowMs = Date.now();
  let expiredCount = 0;
  for (const [uid, entry] of paidAccessCache.entries()) {
    if (!entry.allowed || entry.isAdmin || entry.expiresAtMs === null) continue;
    const remainingMs = entry.expiresAtMs - nowMs;
    if (remainingMs <= 0) {
      const expiredMessage =
        'Your licence or free trial has expired. Renew or redeem a licence code to reconnect automatically.';
      setCachedPaidAccess(uid, {
        ...entry,
        allowed: false,
        expiresAtMs: null,
        status: 402,
        code: 'SUBSCRIPTION_REQUIRED',
        error: expiredMessage,
      });
      // Persist expired status BEFORE firing onLicenseExpired so Admin re-fetches never see stale "active"
      const db = getAdminFirestore();
      if (db && isMongoAppStateConfigured()) {
        await db
          .collection('subscriptions')
          .doc(uid)
          .set(
            {
              uid,
              status: 'expired',
              updatedAt: FieldValue.serverTimestamp(),
            },
            { merge: true }
          )
          .catch(() => undefined);
      }
      if (hooks && 'updateCustomerLicenseIfLoaded' in hooks) {
        await hooks
          .updateCustomerLicenseIfLoaded(uid, {
            source: 'firebase',
            active: false,
            isLifetime: false,
            expiresAt: null,
          })
          .catch(() => undefined);
        hooks.onAccessChanged?.(uid);
        hooks.onLicenseExpired?.(uid, expiredMessage);
      }
      await disconnectUidSafely(uid, hooks);
      invalidateCustomerDashboardCache(uid);
      invalidateAdminOverviewCache({ hard: true });
      expiredCount += 1;
      continue;
    }
    // Automatic 1 day / 12h / 30m / 5m expiry warnings from the 30s in-memory sweep (persisted across restarts)
    const windowDef = selectExpiryWarningWindow(remainingMs, false);
    if (windowDef) {
      const dedupeKey = `${uid}:${windowDef.key}:${Math.floor(entry.expiresAtMs / 60_000)}`;
      if (!emittedCachedWarningKeys.has(dedupeKey)) {
        if (emittedCachedWarningKeys.size > 5000) {
          emittedCachedWarningKeys.clear();
        }
        emittedCachedWarningKeys.add(dedupeKey);
        schedulePersistWarningDedupe();
        const db = getAdminFirestore();
        if (db && !isFirestoreQuotaCooldownActive()) {
          recordFirestoreRead(1);
          void db
            .collection('subscriptions')
            .doc(uid)
            .get()
            .then((snap) => {
              if (!snap.exists) return;
              const rawData = snap.data() as Record<string, unknown>;
              const sub = mapSubscriptionDoc(uid, rawData);
              return emitExpiryWarningNotificationIfNeeded(db, uid, sub, rawData, nowMs);
            })
            .catch(() => undefined);
        }
      }
    }
  }
  return expiredCount;
}

async function processSweepDoc(
  db: Firestore,
  docId: string,
  rawData: Record<string, unknown>,
  hooks: CustomerSessionHooks | BaileysManager | null,
  nowMs: number
): Promise<boolean> {
  const sub = mapSubscriptionDoc(docId, rawData);
  const next = await expireSubscriptionIfNeeded(db, docId, sub, hooks);
  if (next.status === 'expired' || next.status === 'trial_expired') {
    setCachedPaidAccess(docId, {
      allowed: false,
      isAdmin: false,
      suspended: false,
      expiresAtMs: null,
      status: 402,
      code: 'SUBSCRIPTION_REQUIRED',
      error:
        next.status === 'trial_expired'
          ? 'Your 30-minute free trial has expired. A PHANTOM licence is required to continue.'
          : 'Your licence has expired. Renew or redeem a licence code to continue.',
    });
    return true;
  }
  const existing = paidAccessCache.get(docId);
  setCachedPaidAccess(docId, {
    allowed: true,
    isAdmin: Boolean(existing?.isAdmin),
    suspended: false,
    expiresAtMs: resolveSubscriptionExpiryMs(next),
    status: 200,
    code: 'OK',
    error: '',
  });
  await emitExpiryWarningNotificationIfNeeded(db, docId, next, rawData, nowMs);
  return false;
}

export async function runSubscriptionExpirySweep(
  hooks: CustomerSessionHooks | BaileysManager | null
): Promise<number> {
  const freeState = await getFreeAccessState();
  if (freeState.active) return 0;
  const db = getAdminFirestore();
  if (!db) return runCachedSubscriptionExpirySweep(hooks);
  if (isFirestoreQuotaCooldownActive()) {
    return runCachedSubscriptionExpirySweep(hooks);
  }

  try {
    await ensureAccessCacheLoaded();
    let expiredCount = await runCachedSubscriptionExpirySweep(hooks);
    const nowMs = Date.now();
    const nowTs = Timestamp.fromMillis(nowMs);
    const seenIds = new Set<string>();

    // Fast path: targeted expired-only queries (near-zero reads even with 600+ users)
    try {
      const [expiredActiveSnap, expiredTrialSnap] = await Promise.all([
        db
          .collection('subscriptions')
          .where('status', '==', 'active')
          .where('expiresAt', '<=', nowTs)
          .limit(100)
          .get(),
        db
          .collection('subscriptions')
          .where('status', '==', 'trial_active')
          .where('trialExpiresAt', '<=', nowTs)
          .limit(100)
          .get(),
      ]);
      recordFirestoreRead(
        Math.max(1, expiredActiveSnap.size) + Math.max(1, expiredTrialSnap.size)
      );
      for (const docSnap of [...expiredActiveSnap.docs, ...expiredTrialSnap.docs]) {
        if (seenIds.has(docSnap.id)) continue;
        seenIds.add(docSnap.id);
        const didExpire = await processSweepDoc(
          db,
          docSnap.id,
          docSnap.data() as Record<string, unknown>,
          hooks,
          nowMs
        );
        if (didExpire) expiredCount += 1;
      }
    } catch (err) {
      if (tripFirestoreQuotaCooldown(err)) {
        return expiredCount;
      }
      // Composite index may not exist yet — fall through to paginated sweep below
    }

    // Full paginated warm-up scan runs at most once per hour (even if composite index is absent)
    // so all 600+ users stay cached without burning daily Firestore read quota on every sweep tick.
    const needsFullWarmSweep =
      nowMs - lastFullWarmSweepAtMs >= FULL_WARM_SWEEP_INTERVAL_MS;

    if (needsFullWarmSweep) {
      let lastDoc: FirebaseFirestore.QueryDocumentSnapshot | null = null;
      const maxPages = 10; // Safety cap: up to 2,500 active/trial users
      for (let page = 0; page < maxPages; page += 1) {
        let query = db
          .collection('subscriptions')
          .where('status', 'in', ['active', 'trial_active'])
          .orderBy('__name__')
          .limit(SWEEP_PAGE_SIZE);
        if (lastDoc) {
          query = query.startAfter(lastDoc);
        }
        const snap = await query.get();
        recordFirestoreRead(Math.max(1, snap.size));
        if (snap.empty) break;

        for (const docSnap of snap.docs) {
          if (seenIds.has(docSnap.id)) continue;
          seenIds.add(docSnap.id);
          const didExpire = await processSweepDoc(
            db,
            docSnap.id,
            docSnap.data() as Record<string, unknown>,
            hooks,
            nowMs
          );
          if (didExpire) expiredCount += 1;
        }
        if (snap.docs.length < SWEEP_PAGE_SIZE) break;
        lastDoc = snap.docs[snap.docs.length - 1];
      }
      lastFullWarmSweepAtMs = nowMs;
    }

    return expiredCount;
  } catch (err) {
    if (tripFirestoreQuotaCooldown(err)) {
      return runCachedSubscriptionExpirySweep(hooks);
    }
    return 0;
  }
}

/**
 * Checks whether a verified user is NOT suspended AND currently has an active licence OR
 * remaining one-time 30-minute free trial (or is a verified admin).
 * Account suspension is enforced independently of subscription expiry.
 *
 * Uses a 5-minute in-memory TTL cache (cleared immediately on every admin/billing mutation)
 * while still checking `Date.now() >= expiresAtMs` on EVERY call for exact-second expiry.
 */
export async function checkPaidBotAccess(
  user: VerifiedRequestUser,
  hooks: CustomerSessionHooks | BaileysManager | null
): Promise<{ allowed: true } | { allowed: false; status: number; code: string; error: string }> {
  const db = getAdminFirestore();
  if (!db) {
    return { allowed: true };
  }

  await ensureAccessCacheLoaded();
  const freeState = await getFreeAccessState();
  if (isFirestoreQuotaCooldownActive()) {
    if (freeState.active) {
      const entry = paidAccessCache.get(user.uid);
      if (entry?.suspended && !entry.isAdmin) {
        return {
          allowed: false,
          status: 403,
          code: 'ACCOUNT_SUSPENDED',
          error: entry.suspensionReason || 'Account suspended by administrator.',
        };
      }
      return { allowed: true };
    }
    return evaluateCachedPaidAccess(user.uid, hooks);
  }

  // Serve fresh in-memory cache while enforcing real-clock expiry on every single call
  const cached = paidAccessCache.get(user.uid);
  const cachedTtlMs =
    cached && !cached.allowed && !cached.isAdmin && !cached.suspended
      ? ACCESS_DENIED_CACHE_TTL_MS
      : ACCESS_LIVE_CACHE_TTL_MS;
  if (cached && Date.now() - cached.cachedAtMs < cachedTtlMs) {
    firestoreTelemetry.cacheHits += 1;
    if (cached.suspended && !cached.isAdmin) {
      return {
        allowed: false,
        status: 403,
        code: 'ACCOUNT_SUSPENDED',
        error: cached.suspensionReason || 'Account suspended by administrator.',
      };
    }
    if (cached.isAdmin || freeState.active) {
      return { allowed: true };
    }
    if (cached.allowed) {
      if (cached.expiresAtMs !== null && Date.now() >= cached.expiresAtMs) {
        // Real clock passed expiry inside TTL window — pause immediately & verify live
        invalidatePaidAccessCache(user.uid);
        await disconnectUidSafely(user.uid, hooks);
      } else {
        return { allowed: true };
      }
    }
    // Never disconnect a user from a cached non-suspended denial — always fall through
    // to a live Firestore check so newly purchased/redeemed licenses take effect instantly.
  }

  try {
    firestoreTelemetry.cacheMisses += 1;
    firestoreTelemetry.reads += 2;
    // Always enforce account suspension separately from subscription status
    const userSnap = await db.collection('users').doc(user.uid).get();
    const userData = userSnap.exists ? (userSnap.data() as Record<string, unknown>) : undefined;
    const admin = await isUserAdmin(user.uid, user);
    if (userData?.accountStatus === 'suspended' && !admin) {
      const reason =
        typeof userData.suspensionReason === 'string' && userData.suspensionReason.trim()
          ? userData.suspensionReason.trim()
          : 'Account suspended by administrator.';
      const error = `Your account is suspended: ${reason}`;
      setCachedPaidAccess(user.uid, {
        allowed: false,
        isAdmin: false,
        suspended: true,
        suspensionReason: error,
        expiresAtMs: null,
        status: 403,
        code: 'ACCOUNT_SUSPENDED',
        error,
      });
      return {
        allowed: false,
        status: 403,
        code: 'ACCOUNT_SUSPENDED',
        error,
      };
    }

    if (admin) {
      setCachedPaidAccess(user.uid, {
        allowed: true,
        isAdmin: true,
        suspended: false,
        expiresAtMs: null,
        status: 200,
        code: 'OK',
        error: '',
      });
      return { allowed: true };
    }

    if (freeState.active) {
      return { allowed: true };
    }

    await ensureOneTimeTrialIfEligible(db, user);

    recordFirestoreRead(1);
    const snap = await db.collection('subscriptions').doc(user.uid).get();
    let sub = mapSubscriptionDoc(
      user.uid,
      snap.exists ? (snap.data() as Record<string, unknown>) : undefined
    );
    sub = await expireSubscriptionIfNeeded(db, user.uid, sub, hooks);

    if (sub.status === 'active' || sub.status === 'trial_active') {
      setCachedPaidAccess(user.uid, {
        allowed: true,
        isAdmin: false,
        suspended: false,
        expiresAtMs: resolveSubscriptionExpiryMs(sub),
        status: 200,
        code: 'OK',
        error: '',
      });
      return { allowed: true };
    }

    const message =
      sub.status === 'trial_expired'
        ? 'Your 30-minute free trial has expired. A PHANTOM licence is required to continue.'
        : sub.status === 'expired'
        ? 'Your licence has expired. Renew or redeem a licence code to continue.'
        : sub.status === 'suspended'
        ? 'Your account is suspended. Contact support.'
        : sub.status === 'pending_payment'
        ? 'Your payment is pending administrator verification.'
        : 'An active PHANTOM licence is required for this action.';

    setCachedPaidAccess(user.uid, {
      allowed: false,
      isAdmin: false,
      suspended: sub.status === 'suspended',
      suspensionReason: sub.status === 'suspended' ? message : undefined,
      expiresAtMs: null,
      status: 402,
      code: 'SUBSCRIPTION_REQUIRED',
      error: message,
    });

    return { allowed: false, status: 402, code: 'SUBSCRIPTION_REQUIRED', error: message };
  } catch (err) {
    if (tripFirestoreQuotaCooldown(err)) {
      return evaluateCachedPaidAccess(user.uid, hooks);
    }
    throw err;
  }
}

/**
 * Enforces strict eligibility for generating license codes:
 * - Suspended accounts are always blocked.
 * - Verified non-suspended admins are exempt from holding a personal paid license.
 * - Any non-admin account must hold an active, non-expired license or trial.
 */
export async function checkCodeGenerationAccess(
  user: VerifiedRequestUser,
  hooks: CustomerSessionHooks | BaileysManager | null
): Promise<
  | { allowed: true; isAdmin: boolean; licenseActive: boolean }
  | { allowed: false; status: number; code: string; error: string; isAdmin: boolean; licenseActive: boolean }
> {
  const db = getAdminFirestore();
  if (!db) {
    return {
      allowed: false,
      status: 503,
      code: 'ADMIN_NOT_CONFIGURED',
      error: 'License verification requires Firebase Admin credentials on the server.',
      isAdmin: false,
      licenseActive: false,
    };
  }

  const [userSnap, admin, subSnap] = await Promise.all([
    db.collection('users').doc(user.uid).get(),
    isUserAdmin(user.uid, user),
    db.collection('subscriptions').doc(user.uid).get(),
  ]);

  const userData = userSnap.exists ? (userSnap.data() as Record<string, unknown>) : undefined;
  if (userData?.accountStatus === 'suspended') {
    const reason =
      typeof userData.suspensionReason === 'string' && userData.suspensionReason.trim()
        ? userData.suspensionReason.trim()
        : 'Account suspended by administrator.';
    return {
      allowed: false,
      status: 403,
      code: 'ACCOUNT_SUSPENDED',
      error: `Your account is suspended and cannot generate license codes: ${reason}`,
      isAdmin: admin,
      licenseActive: false,
    };
  }

  let sub = mapSubscriptionDoc(
    user.uid,
    subSnap.exists ? (subSnap.data() as Record<string, unknown>) : undefined
  );
  sub = await expireSubscriptionIfNeeded(db, user.uid, sub, hooks);
  const licenseActive = sub.status === 'active' || sub.status === 'trial_active';

  // Verified non-suspended administrators are explicitly exempt from personal license requirement
  if (admin) {
    return { allowed: true, isAdmin: true, licenseActive };
  }

  const freeState = await getFreeAccessState();
  if (licenseActive || freeState.active) {
    return { allowed: true, isAdmin: false, licenseActive: true };
  }

  const reason =
    sub.status === 'trial_expired'
      ? 'Your 30-minute free trial has expired. An active PHANTOM license is required to generate license codes.'
      : sub.status === 'expired'
      ? 'Your PHANTOM license has expired. Renew your license before generating license codes.'
      : 'An active, non-expired PHANTOM license is required to generate license codes.';

  return {
    allowed: false,
    status: 403,
    code: 'LICENSE_REQUIRED_FOR_CODES',
    error: reason,
    isAdmin: false,
    licenseActive: false,
  };
}
