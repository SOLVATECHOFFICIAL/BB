import crypto from 'node:crypto';
import { FieldValue, Timestamp, type Firestore } from 'firebase-admin/firestore';
import type { BaileysManager } from './baileysManager.ts';
import { getAdminFirestore, isUserAdmin, type VerifiedRequestUser } from './firebaseAdmin.ts';
import {
  DAY_MS,
  EMPTY_BANK_DETAILS,
  EXISTING_BASE_PLANS,
  FREE_TRIAL_DURATION_MS,
  calculateNextExpiryMs,
  maskLicenseCode,
  normalizeLicenseCode,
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

function generateSecureLicenseCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const makeGroup = (len: number) => {
    const bytes = crypto.randomBytes(len);
    let out = '';
    for (let i = 0; i < len; i += 1) {
      out += alphabet[bytes[i] % alphabet.length];
    }
    return out;
  };
  return `PHM-${makeGroup(4)}-${makeGroup(4)}-${makeGroup(4)}`;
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
  return {
    id,
    name: typeof data.name === 'string' ? data.name : id,
    price: typeof data.price === 'number' && Number.isFinite(data.price) ? data.price : null,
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
    activatedAt: toIso(data.activatedAt),
    expiresAt: toIso(data.expiresAt),
    trialEligible: typeof data.trialEligible === 'boolean' ? data.trialEligible : !data.trialUsed,
    trialUsed: Boolean(data.trialUsed),
    trialStartedAt: toIso(data.trialStartedAt),
    trialExpiresAt: toIso(data.trialExpiresAt),
    lastPaymentId: typeof data.lastPaymentId === 'string' ? data.lastPaymentId : null,
    lastLicenseId: typeof data.lastLicenseId === 'string' ? data.lastLicenseId : null,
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

export async function getPlans(includeInactive = false): Promise<{
  plans: SubscriptionPlan[];
  source: 'firestore' | 'base_templates';
  adminConfigured: boolean;
}> {
  const db = getAdminFirestore();
  if (!db) {
    return {
      plans: EXISTING_BASE_PLANS,
      source: 'base_templates',
      adminConfigured: false,
    };
  }

  const snap = await db.collection('subscriptionPlans').orderBy('sortOrder', 'asc').get();
  if (snap.empty) {
    return {
      plans: EXISTING_BASE_PLANS,
      source: 'base_templates',
      adminConfigured: true,
    };
  }

  const mapped = snap.docs.map((d) => mapPlanDoc(d.id, d.data() as Record<string, unknown>));
  return {
    plans: includeInactive ? mapped : mapped.filter((p) => p.active),
    source: 'firestore',
    adminConfigured: true,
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
  const snap = await db.doc('appConfig/paymentDetails').get();
  if (!snap.exists) {
    return { details: EMPTY_BANK_DETAILS, adminConfigured: true };
  }
  const data = snap.data() as Record<string, unknown>;
  const bankName = typeof data.bankName === 'string' ? data.bankName : '';
  const accountName = typeof data.accountName === 'string' ? data.accountName : '';
  const accountNumber = typeof data.accountNumber === 'string' ? data.accountNumber : '';
  return {
    adminConfigured: true,
    details: {
      configured: Boolean(data.configured && bankName && accountName && accountNumber),
      bankName,
      accountName,
      accountNumber,
      instructions: typeof data.instructions === 'string' ? data.instructions : '',
      updatedAt: toIso(data.updatedAt),
    },
  };
}

/**
 * Transitions an expired active subscription to 'expired' and safely pauses
 * the bot socket WITHOUT deleting WhatsApp credentials.
 */
async function expireSubscriptionIfNeeded(
  db: Firestore,
  uid: string,
  sub: CustomerSubscription,
  baileys: BaileysManager
): Promise<CustomerSubscription> {
  const isTrial = sub.status === 'trial_active';
  const isPaid = sub.status === 'active';
  if (!isTrial && !isPaid) return sub;

  const effectiveExpiryIso = isTrial ? sub.trialExpiresAt || sub.expiresAt : sub.expiresAt;
  if (!effectiveExpiryIso) return sub;
  const expiresMs = Date.parse(effectiveExpiryIso);
  if (!Number.isFinite(expiresMs) || expiresMs > Date.now()) return sub;

  const nextStatus = isTrial ? 'trial_expired' : 'expired';
  const subRef = db.collection('subscriptions').doc(uid);
  const expiredNow = await db.runTransaction(async (tx) => {
    const fresh = await tx.get(subRef);
    const freshSub = mapSubscriptionDoc(uid, fresh.data() as Record<string, unknown> | undefined);
    if (freshSub.status !== 'active' && freshSub.status !== 'trial_active') return false;
    const freshExpIso =
      freshSub.status === 'trial_active'
        ? freshSub.trialExpiresAt || freshSub.expiresAt
        : freshSub.expiresAt;
    if (!freshExpIso || Date.parse(freshExpIso) > Date.now()) return false;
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
    await baileys.updateLicenseConfig({
      source: 'firebase',
      active: false,
      planName: isTrial ? 'Trial Expired' : sub.planName || 'Expired',
      expiresAt: effectiveExpiryIso,
    });
    // Non-destructive disconnect: preserves AUTH_DIR credentials & R2 backup for seamless renewal
    await baileys.disconnect(false).catch(() => {});
    return { ...sub, status: nextStatus };
  }
  return sub;
}

export async function getCustomerSubscriptionDashboard(
  user: VerifiedRequestUser,
  baileys: BaileysManager
) {
  const db = getAdminFirestore();
  if (!db) {
    return {
      adminConfigured: false,
      isAdmin: false,
      serverTime: new Date().toISOString(),
      subscription: mapSubscriptionDoc(user.uid),
      payments: [] as PaymentSubmission[],
      activationHistory: [] as ActivationHistoryEntry[],
    };
  }

  // Grant one-time 30-minute free trial atomically if this verified customer is brand new
  await ensureOneTimeTrialIfEligible(db, user);

  const [subSnap, paymentsSnap, historySnap, adminFlag] = await Promise.all([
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
    isUserAdmin(user.uid),
  ]);

  let subscription = mapSubscriptionDoc(
    user.uid,
    subSnap.exists ? (subSnap.data() as Record<string, unknown>) : undefined
  );
  subscription = await expireSubscriptionIfNeeded(db, user.uid, subscription, baileys);

  const payments = paymentsSnap.docs
    .map((d) => mapPaymentDoc(d.id, d.data() as Record<string, unknown>))
    .sort((a, b) => Date.parse(b.createdAt || '0') - Date.parse(a.createdAt || '0'));

  const activationHistory = historySnap.docs
    .map((d) => mapActivationHistoryDoc(d.id, d.data() as Record<string, unknown>))
    .sort((a, b) => Date.parse(b.createdAt || '0') - Date.parse(a.createdAt || '0'));

  return {
    adminConfigured: true,
    isAdmin: adminFlag,
    serverTime: new Date().toISOString(),
    subscription,
    payments,
    activationHistory,
  };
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

    tx.create(paymentRef, {
      id: paymentRef.id,
      uid: user.uid,
      customerName,
      customerEmail,
      planId: plan.id,
      planName: plan.name,
      planDurationDays: plan.durationDays,
      expectedAmount: plan.price,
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

  const saved = await paymentRef.get();
  return mapPaymentDoc(saved.id, saved.data() as Record<string, unknown>);
}

async function tryReconnectAfterRenewal(baileys: BaileysManager): Promise<boolean> {
  const snap = baileys.getSnapshot();
  if (!snap.socketLive && snap.hasSavedSession && !snap.removedFromPhone) {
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

    const currentExpiryIso =
      currentSub.status === 'trial_active'
        ? currentSub.trialExpiresAt || currentSub.expiresAt
        : currentSub.expiresAt;
    const currentExpiryMs = currentExpiryIso ? Date.parse(currentExpiryIso) : null;
    const nextExpiryMs = calculateNextExpiryMs({
      nowMs,
      currentStatus: currentSub.status,
      currentExpiresAtMs: currentExpiryMs,
      durationDays: payment.planDurationDays,
    });
    const nextActivatedAtMs =
      (currentSub.status === 'active' || currentSub.status === 'trial_active') &&
      currentExpiryMs &&
      currentExpiryMs > nowMs &&
      currentSub.activatedAt
        ? Date.parse(currentSub.activatedAt)
        : nowMs;

    const serverNow = FieldValue.serverTimestamp();
    const noteText = params.note ? String(params.note).trim().slice(0, 500) : null;

    tx.update(paymentRef, {
      status: 'approved',
      adminNote: noteText,
      reviewedBy: params.adminUser.uid,
      reviewedAt: serverNow,
      appliedToSubscription: true,
      updatedAt: serverNow,
    });

    tx.set(subRef, {
      uid: payment.uid,
      planId: payment.planId,
      planName: payment.planName,
      status: 'active',
      durationDays: payment.planDurationDays,
      activatedAt: Timestamp.fromMillis(nextActivatedAtMs),
      expiresAt: Timestamp.fromMillis(nextExpiryMs),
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
      newExpiresAt: Timestamp.fromMillis(nextExpiryMs),
      sourceRef: payment.transactionReference || payment.id,
      createdAt: serverNow,
    });

    return {
      paymentId: payment.id,
      uid: payment.uid,
      planName: payment.planName,
      expiresAtIso: new Date(nextExpiryMs).toISOString(),
      noteText,
    };
  });

  await appendAuditLog(db, {
    action: 'approved',
    uid: outcome.uid,
    actorUid: params.adminUser.uid,
    paymentId: outcome.paymentId,
    note: outcome.noteText || `Approved payment for ${outcome.planName}; expires ${outcome.expiresAtIso}.`,
  });

  await params.baileys.updateLicenseConfig({
    source: 'firebase',
    active: true,
    planName: outcome.planName,
    expiresAt: outcome.expiresAtIso,
  });
  const reconnected = await tryReconnectAfterRenewal(params.baileys);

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
  const planRef = db.collection('subscriptionPlans').doc(plan.id);
  await planRef.set(
    {
      ...plan,
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );
  await appendAuditLog(db, {
    action: 'plan_updated',
    actorUid: adminUser.uid,
    note: `Saved plan ${plan.name} (${plan.durationDays}d, ${plan.price ?? 'unset'} ${plan.currency}).`,
  });
  const saved = await planRef.get();
  return mapPlanDoc(saved.id, saved.data() as Record<string, unknown>);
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
  const saved = await ref.get();
  return {
    ...validated.data,
    updatedAt: toIso(saved.data()?.updatedAt),
  };
}

export async function generateLicenseCodeByAdmin(
  adminUser: VerifiedRequestUser,
  params: { planId: string; customDurationDays?: number }
): Promise<{ plainCode: string; record: LicenseCodeRecord }> {
  const db = requireDb();
  const planSnap = await db.collection('subscriptionPlans').doc(params.planId).get();
  const plan = planSnap.exists
    ? mapPlanDoc(planSnap.id, planSnap.data() as Record<string, unknown>)
    : EXISTING_BASE_PLANS.find((p) => p.id === params.planId);

  if (!plan) {
    throw new SubscriptionHttpError(400, 'INVALID_PLAN', 'Select a valid plan for this licence code.');
  }

  const durationDays = Math.max(
    1,
    Math.min(3650, Math.floor(Number(params.customDurationDays) || plan.durationDays))
  );

  const plainCode = generateSecureLicenseCode();
  const codeHash = sha256Hex(plainCode);
  const maskedCode = maskLicenseCode(plainCode);
  const codeRef = db.collection('licenseCodes').doc(codeHash);

  await codeRef.create({
    codeHash,
    maskedCode,
    planId: plan.id,
    planName: plan.name,
    durationDays,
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
    note: `Generated licence ${maskedCode} for ${plan.name} (${durationDays} days).`,
  });

  const saved = await codeRef.get();
  const d = saved.data() as Record<string, unknown>;
  return {
    plainCode,
    record: {
      id: codeHash,
      maskedCode,
      planId: plan.id,
      planName: plan.name,
      durationDays,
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
  codeHash: string
): Promise<void> {
  const db = requireDb();
  const codeRef = db.collection('licenseCodes').doc(codeHash);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(codeRef);
    if (!snap.exists) {
      throw new SubscriptionHttpError(404, 'LICENSE_NOT_FOUND', 'Licence code not found.');
    }
    const status = snap.data()?.status;
    if (status !== 'unused') {
      throw new SubscriptionHttpError(
        409,
        'LICENSE_NOT_UNUSED',
        `Only unused licence codes can be revoked (current status: ${status}).`
      );
    }
    tx.update(codeRef, {
      status: 'revoked',
      revokedBy: adminUser.uid,
      revokedAt: FieldValue.serverTimestamp(),
    });
  });

  await appendAuditLog(db, {
    action: 'license_revoked',
    actorUid: adminUser.uid,
    note: `Revoked unused licence ${codeHash.slice(0, 8)}...`,
  });
}

export async function redeemLicenseCode(
  user: VerifiedRequestUser,
  rawCode: string,
  baileys: BaileysManager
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

    const durationDays = typeof codeData.durationDays === 'number' ? codeData.durationDays : 30;
    const planId = typeof codeData.planId === 'string' ? codeData.planId : 'license';
    const planName = typeof codeData.planName === 'string' ? codeData.planName : 'Licence Plan';
    const maskedCode =
      typeof codeData.maskedCode === 'string' ? codeData.maskedCode : maskLicenseCode(normalized);

    const currentExpiryIso =
      currentSub.status === 'trial_active'
        ? currentSub.trialExpiresAt || currentSub.expiresAt
        : currentSub.expiresAt;
    const currentExpiryMs = currentExpiryIso ? Date.parse(currentExpiryIso) : null;
    const nextExpiryMs = calculateNextExpiryMs({
      nowMs,
      currentStatus: currentSub.status,
      currentExpiresAtMs: currentExpiryMs,
      durationDays,
    });
    const nextActivatedAtMs =
      (currentSub.status === 'active' || currentSub.status === 'trial_active') &&
      currentExpiryMs &&
      currentExpiryMs > nowMs &&
      currentSub.activatedAt
        ? Date.parse(currentSub.activatedAt)
        : nowMs;

    const serverNow = FieldValue.serverTimestamp();
    tx.update(codeRef, {
      status: 'redeemed',
      redeemedBy: user.uid,
      redeemedAt: serverNow,
    });
    tx.set(subRef, {
      uid: user.uid,
      planId,
      planName,
      status: 'active',
      durationDays,
      activatedAt: Timestamp.fromMillis(nextActivatedAtMs),
      expiresAt: Timestamp.fromMillis(nextExpiryMs),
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
      updatedAt: serverNow,
    });

    const histRef = db.collection('activationHistory').doc();
    tx.create(histRef, {
      uid: user.uid,
      type: 'license',
      planId,
      planName,
      durationMs: Math.max(1, durationDays) * DAY_MS,
      previousExpiresAt: currentExpiryIso ? Timestamp.fromDate(new Date(currentExpiryIso)) : null,
      newExpiresAt: Timestamp.fromMillis(nextExpiryMs),
      sourceRef: maskedCode,
      createdAt: serverNow,
    });

    return {
      maskedCode,
      planName,
      durationDays,
      expiresAtIso: new Date(nextExpiryMs).toISOString(),
    };
  });

  await appendAuditLog(db, {
    action: 'license_redeemed',
    uid: user.uid,
    actorUid: user.uid,
    note: `Redeemed ${outcome.maskedCode} for ${outcome.planName} (${outcome.durationDays}d).`,
  });

  await baileys.updateLicenseConfig({
    source: 'firebase',
    active: true,
    planName: outcome.planName,
    expiresAt: outcome.expiresAtIso,
  });
  const reconnected = await tryReconnectAfterRenewal(baileys);

  return { ...outcome, reconnected };
}

export async function suspendUserByAdmin(
  adminUser: VerifiedRequestUser,
  targetUid: string,
  note: string,
  baileys: BaileysManager
): Promise<void> {
  const db = requireDb();
  const userRef = db.collection('users').doc(targetUid);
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

  await baileys.updateLicenseConfig({ source: 'firebase', active: false });
  await baileys.disconnect(false).catch(() => {});
}

export async function getAdminOverview() {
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

  const payments = paymentsSnap.docs
    .map((d) => mapPaymentDoc(d.id, d.data() as Record<string, unknown>))
    .sort((a, b) => Date.parse(b.createdAt || '0') - Date.parse(a.createdAt || '0'));

  const subCounts = { active: 0, pending_payment: 0, expired: 0, suspended: 0 };
  for (const d of subsSnap.docs) {
    const s = String(d.data()?.status || 'none');
    if (s in subCounts) subCounts[s as keyof typeof subCounts] += 1;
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

  return {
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
}

/**
 * Background server-side expiration sweep: safely flips expired active subscriptions
 * to 'expired' and pauses the bot socket WITHOUT deleting WhatsApp credentials.
 */
export async function runSubscriptionExpirySweep(baileys: BaileysManager): Promise<number> {
  const db = getAdminFirestore();
  if (!db) return 0;

  try {
    const snap = await db
      .collection('subscriptions')
      .where('status', 'in', ['active', 'trial_active'])
      .limit(150)
      .get();

    let expiredCount = 0;
    for (const docSnap of snap.docs) {
      const sub = mapSubscriptionDoc(docSnap.id, docSnap.data() as Record<string, unknown>);
      const next = await expireSubscriptionIfNeeded(db, docSnap.id, sub, baileys);
      if (next.status === 'expired' || next.status === 'trial_expired') expiredCount += 1;
    }
    return expiredCount;
  } catch {
    return 0;
  }
}

/**
 * Checks whether a verified user currently has an active licence OR remaining one-time
 * 30-minute free trial (or is a verified admin) when Firebase Admin is configured.
 * Read-only status endpoints stay accessible so expired users can inspect state & renew.
 */
export async function checkPaidBotAccess(
  user: VerifiedRequestUser,
  baileys: BaileysManager
): Promise<{ allowed: true } | { allowed: false; status: number; code: string; error: string }> {
  const db = getAdminFirestore();
  if (!db) {
    return { allowed: true };
  }

  if (await isUserAdmin(user.uid)) {
    return { allowed: true };
  }

  await ensureOneTimeTrialIfEligible(db, user);

  const snap = await db.collection('subscriptions').doc(user.uid).get();
  let sub = mapSubscriptionDoc(
    user.uid,
    snap.exists ? (snap.data() as Record<string, unknown>) : undefined
  );
  sub = await expireSubscriptionIfNeeded(db, user.uid, sub, baileys);

  if (sub.status === 'active' || sub.status === 'trial_active') {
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

  return { allowed: false, status: 402, code: 'SUBSCRIPTION_REQUIRED', error: message };
}
