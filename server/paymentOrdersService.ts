import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { FieldValue, Timestamp, type Firestore } from 'firebase-admin/firestore';
import {
  getAdminFirestore,
  isSuperAdminEmail,
  isUserAdmin,
  type VerifiedRequestUser,
} from './firebaseAdmin.ts';
import { createNotification } from './notificationService.ts';
import {
  bumpAdminSyncVersion,
  bumpUserSyncVersion,
} from './adminSyncVersion.ts';
import {
  isMongoAppStateConfigured,
  mongoGetBotConfigDocStrict,
  mongoUpsertBotConfigDoc,
} from './mongoAppStateStore.ts';
import {
  invalidatePaidAccessCache,
  recordFirestoreCacheHit,
  recordFirestoreRead,
  setCachedPaidAccess,
} from './subscriptionService.ts';
import { getSeasonUpdateState } from './seasonUpdateService.ts';
import { getFreeAccessState } from './freeAccessService.ts';
import { resolveSubscriptionPauseInfo } from '../src/utils/freeAccess.ts';
import { computeSeasonalPrice } from '../src/config/update.ts';
import {
  DAY_MS,
  LIFETIME_PLAN_ID,
  PAYMENT_WINDOW_DURATION_MS,
  PHANTOM_PRICING_PLANS,
  calculateNextExpiryMs,
  isPaymentWindowExpired,
  resolveReinstatedSubscriptionStatus,
  validatePaymentOrderSubmitInput,
  type CustomerSubscription,
  type PaymentOrder,
  type PaymentOrderStatus,
  type PaymentOrderSubmitInput,
  type SuspensionHistoryEntry,
} from '../src/utils/subscription.ts';
import {
  buildOrderPaymentIdentifierLockKey,
  buildPurchaseEventFromOrder,
  emitPurchaseEventNonBlocking,
  generateOrderPaymentIdentifier,
  isEligibleOrderForAffiliate,
} from './affiliateEventClient.ts';

export class PaymentOrderHttpError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export interface CustomerSessionHooks {
  disconnectCustomerNonDestructive(uid: string): Promise<void>;
  updateCustomerLicenseIfLoaded(uid: string, config: Record<string, unknown>): Promise<void>;
  reconnectCustomerIfLoaded(uid: string): Promise<boolean>;
  ensureCustomerReconnected?(uid: string, licenseConfig?: Record<string, unknown>): Promise<boolean>;
  onAccessChanged?(uid: string): void;
  onLicenseExpired?(uid: string, reason: string): void;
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
    throw new PaymentOrderHttpError(
      503,
      'ADMIN_NOT_CONFIGURED',
      'Payment orders and account controls require Firebase Admin credentials on the server.'
    );
  }
  return db;
}

function mapOrderDoc(id: string, data: Record<string, unknown>): PaymentOrder {
  const status: PaymentOrderStatus =
    data.status === 'pending' ||
    data.status === 'approved' ||
    data.status === 'rejected' ||
    data.status === 'window_expired'
      ? data.status
      : 'awaiting_transfer';
  return {
    id,
    uid: typeof data.uid === 'string' ? data.uid : '',
    customerName: typeof data.customerName === 'string' ? data.customerName : '',
    customerEmail: typeof data.customerEmail === 'string' ? data.customerEmail : '',
    planId: typeof data.planId === 'string' ? data.planId : '',
    planName: typeof data.planName === 'string' ? data.planName : '',
    planDurationDays: typeof data.planDurationDays === 'number' ? data.planDurationDays : 30,
    expectedAmount: typeof data.expectedAmount === 'number' ? data.expectedAmount : 0,
    originalAmount:
      typeof data.originalAmount === 'number' && Number.isFinite(data.originalAmount)
        ? data.originalAmount
        : undefined,
    discountPercent:
      typeof data.discountPercent === 'number' && Number.isFinite(data.discountPercent)
        ? data.discountPercent
        : undefined,
    promoLabel: typeof data.promoLabel === 'string' ? data.promoLabel : null,
    paymentIdentifier:
      typeof data.paymentIdentifier === 'string' ? data.paymentIdentifier : null,
    affiliateSyncStatus:
      data.affiliateSyncStatus === 'pending' || data.affiliateSyncStatus === 'synced'
        ? data.affiliateSyncStatus
        : 'none',
    currency: typeof data.currency === 'string' ? data.currency : 'NGN',
    status,
    windowStartedAt: toIso(data.windowStartedAt) || new Date(0).toISOString(),
    windowExpiresAt: toIso(data.windowExpiresAt) || new Date(0).toISOString(),
    senderAccountName: typeof data.senderAccountName === 'string' ? data.senderAccountName : null,
    senderName: typeof data.senderName === 'string' ? data.senderName : null,
    senderBank: typeof data.senderBank === 'string' ? data.senderBank : null,
    transactionReference:
      typeof data.transactionReference === 'string' ? data.transactionReference : null,
    submittedAt: toIso(data.submittedAt),
    adminNote: typeof data.adminNote === 'string' ? data.adminNote : null,
    rejectionReason: typeof data.rejectionReason === 'string' ? data.rejectionReason : null,
    reviewedBy: typeof data.reviewedBy === 'string' ? data.reviewedBy : null,
    reviewedAt: toIso(data.reviewedAt),
    appliedToSubscription: Boolean(data.appliedToSubscription),
    createdAt: toIso(data.createdAt),
    updatedAt: toIso(data.updatedAt),
  };
}

function mapSuspensionHistoryDoc(id: string, data: Record<string, unknown>): SuspensionHistoryEntry {
  return {
    id,
    uid: typeof data.uid === 'string' ? data.uid : '',
    action: data.action === 'reinstated' ? 'reinstated' : 'suspended',
    reason: typeof data.reason === 'string' ? data.reason : '',
    actorUid: typeof data.actorUid === 'string' ? data.actorUid : null,
    createdAt: toIso(data.createdAt),
  };
}

const SUSPENSION_CACHE_TTL_MS = 24 * 60 * 60_000;
const CUSTOMER_ORDERS_CACHE_TTL_MS = 24 * 60 * 60_000;
const MAX_UID_CACHE_ENTRIES = 500;

type SuspensionResult = { suspended: boolean; reason: string | null; suspendedAt: string | null };
type CustomerOrdersResult = { orders: PaymentOrder[]; activeOrder: PaymentOrder | null; serverTime: string };

const suspensionCache = new Map<string, { data: SuspensionResult; cachedAtMs: number }>();
const customerOrdersCache = new Map<string, { data: CustomerOrdersResult; cachedAtMs: number }>();
const customerOrdersInFlight = new Map<string, Promise<CustomerOrdersResult>>();

export function invalidateSuspensionCache(uid?: string): void {
  if (uid) suspensionCache.delete(uid);
  else suspensionCache.clear();
  bumpUserSyncVersion(uid);
}

export function invalidateCustomerOrdersCache(uid?: string): void {
  if (uid) customerOrdersCache.delete(uid);
  else customerOrdersCache.clear();
  bumpUserSyncVersion(uid);
}

export async function isAccountSuspended(uid: string): Promise<SuspensionResult> {
  const db = getAdminFirestore();
  if (!db || !uid) return { suspended: false, reason: null, suspendedAt: null };
  const now = Date.now();
  const cached = suspensionCache.get(uid);
  if (cached && now - cached.cachedAtMs < SUSPENSION_CACHE_TTL_MS) {
    return cached.data;
  }
  try {
    const snap = await db.collection('users').doc(uid).get();
    const result: SuspensionResult = !snap.exists
      ? { suspended: false, reason: null, suspendedAt: null }
      : (() => {
          const data = snap.data() as Record<string, unknown>;
          if (data.accountStatus === 'suspended') {
            return {
              suspended: true,
              reason:
                typeof data.suspensionReason === 'string' && data.suspensionReason.trim()
                  ? data.suspensionReason.trim()
                  : 'Account suspended by administrator.',
              suspendedAt: toIso(data.suspendedAt),
            };
          }
          return { suspended: false, reason: null, suspendedAt: null };
        })();
    if (suspensionCache.size >= MAX_UID_CACHE_ENTRIES) {
      const oldest = suspensionCache.keys().next().value;
      if (oldest) suspensionCache.delete(oldest);
    }
    suspensionCache.set(uid, { data: result, cachedAtMs: now });
    return result;
  } catch {
    return cached?.data ?? { suspended: false, reason: null, suspendedAt: null };
  }
}

export async function createPaymentOrder(
  user: VerifiedRequestUser,
  planId: string
): Promise<{ order: PaymentOrder; serverTime: string }> {
  const db = requireDb();
  const suspended = await isAccountSuspended(user.uid);
  if (suspended.suspended) {
    throw new PaymentOrderHttpError(
      403,
      'ACCOUNT_SUSPENDED',
      `Your account is suspended: ${suspended.reason}`
    );
  }

  const cleanPlanId = String(planId ?? '').trim();
  if (!cleanPlanId) {
    throw new PaymentOrderHttpError(400, 'INVALID_PLAN', 'Select a valid subscription plan.');
  }
  if (cleanPlanId === LIFETIME_PLAN_ID) {
    throw new PaymentOrderHttpError(
      403,
      'PLAN_ADMIN_ONLY',
      'Unlimited (Lifetime) access cannot be requested or purchased.'
    );
  }

  const [planSnap, bankSnap, userSnap] = await Promise.all([
    db.collection('subscriptionPlans').doc(cleanPlanId).get(),
    db.doc('appConfig/paymentDetails').get(),
    db.collection('users').doc(user.uid).get(),
  ]);

  const fallbackPlan = PHANTOM_PRICING_PLANS.find((p) => p.id === cleanPlanId) ?? null;
  if (!planSnap.exists && !fallbackPlan) {
    throw new PaymentOrderHttpError(
      400,
      'PLAN_NOT_CONFIGURED',
      'Selected subscription plan has not been configured by the administrator.'
    );
  }
  const planData = planSnap.exists
    ? (planSnap.data() as Record<string, unknown>)
    : ({
        name: fallbackPlan!.name,
        price: fallbackPlan!.price,
        currency: fallbackPlan!.currency,
        durationDays: fallbackPlan!.durationDays,
        active: fallbackPlan!.active,
      } as Record<string, unknown>);
  if (!planData.active) {
    throw new PaymentOrderHttpError(400, 'PLAN_INACTIVE', 'Selected plan is currently unavailable.');
  }
  const price = typeof planData.price === 'number' && Number.isFinite(planData.price) ? planData.price : 0;
  if (price <= 0) {
    throw new PaymentOrderHttpError(
      400,
      'PLAN_PRICE_UNSET',
      'The administrator has not configured a price for this plan yet.'
    );
  }
  if (!bankSnap.exists || !bankSnap.data()?.configured) {
    throw new PaymentOrderHttpError(
      400,
      'BANK_DETAILS_UNCONFIGURED',
      'Receiving account details have not been configured yet. Use the Manual Transfer button or try again shortly.'
    );
  }

  const nowMs = Date.now();
  // Expire any stale open awaiting_transfer orders for this customer (never deleting records)
  const existingOpenSnap = await db
    .collection('paymentOrders')
    .where('uid', '==', user.uid)
    .where('status', '==', 'awaiting_transfer')
    .limit(20)
    .get()
    .catch(() => null);

  if (existingOpenSnap && !existingOpenSnap.empty) {
    const batch = db.batch();
    let touched = 0;
    for (const d of existingOpenSnap.docs) {
      batch.update(d.ref, {
        status: 'window_expired',
        updatedAt: FieldValue.serverTimestamp(),
      });
      touched += 1;
    }
    if (touched > 0) await batch.commit();
  }

  const userData = userSnap.data() as Record<string, unknown> | undefined;
  const customerName =
    typeof userData?.fullName === 'string' && userData.fullName.trim()
      ? userData.fullName.trim()
      : user.name || 'PHANTOM Customer';
  const customerEmail =
    typeof userData?.email === 'string' && userData.email.trim()
      ? userData.email.trim()
      : user.email || '';

  const orderId = `ord_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
  const orderRef = db.collection('paymentOrders').doc(orderId);
  const windowExpiresMs = nowMs + PAYMENT_WINDOW_DURATION_MS;
  const planName = typeof planData.name === 'string' ? planData.name : cleanPlanId;
  const planDurationDays =
    typeof planData.durationDays === 'number' && planData.durationDays > 0
      ? Math.floor(planData.durationDays)
      : 30;
  const currency =
    typeof planData.currency === 'string' && planData.currency.trim()
      ? planData.currency.trim().toUpperCase()
      : 'NGN';

  const seasonState = await getSeasonUpdateState();
  const pricing = computeSeasonalPrice(price, seasonState.enabled, seasonState.activeUpdate);

  let createdWithIdentifier = false;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const candidatePid = generateOrderPaymentIdentifier();
    const pidLockRef = db
      .collection('paymentReferences')
      .doc(buildOrderPaymentIdentifierLockKey(candidatePid));

    try {
      await db.runTransaction(async (tx) => {
        const existingPidSnap = await tx.get(pidLockRef);
        if (existingPidSnap.exists) {
          throw new Error('ORDER_PID_COLLISION');
        }
        const serverNow = FieldValue.serverTimestamp();
        tx.create(pidLockRef, {
          kind: 'order_payment_identifier',
          paymentIdentifier: candidatePid,
          orderId,
          uid: user.uid,
          createdAt: serverNow,
        });
        tx.create(orderRef, {
          id: orderId,
          uid: user.uid,
          customerName,
          customerEmail,
          planId: cleanPlanId,
          planName,
          planDurationDays,
          expectedAmount: pricing.finalPrice,
          originalAmount: pricing.basePrice,
          discountPercent: pricing.hasDiscount ? pricing.discountPercent : 0,
          promoLabel: pricing.hasDiscount ? seasonState.activeUpdate.shortLabel : null,
          paymentIdentifier: candidatePid,
          affiliateSyncStatus: 'none',
          currency,
          status: 'awaiting_transfer',
          windowStartedAt: Timestamp.fromMillis(nowMs),
          windowExpiresAt: Timestamp.fromMillis(windowExpiresMs),
          senderAccountName: null,
          senderName: null,
          senderBank: null,
          transactionReference: null,
          referenceHash: null,
          submittedAt: null,
          adminNote: null,
          rejectionReason: null,
          reviewedBy: null,
          reviewedAt: null,
          appliedToSubscription: false,
          createdAt: serverNow,
          updatedAt: serverNow,
        });
      });
      createdWithIdentifier = true;
      break;
    } catch (err) {
      if (err instanceof Error && err.message === 'ORDER_PID_COLLISION' && attempt < 4) {
        continue;
      }
      throw err;
    }
  }
  if (!createdWithIdentifier) {
    throw new PaymentOrderHttpError(
      503,
      'PAYMENT_ID_GENERATION_FAILED',
      'Could not allocate a unique payment identifier. Please try again.'
    );
  }

  invalidateCustomerOrdersCache(user.uid);
  invalidateAdminPaymentOrdersCache();
  const saved = await orderRef.get();
  return {
    order: mapOrderDoc(saved.id, saved.data() as Record<string, unknown>),
    serverTime: new Date(nowMs).toISOString(),
  };
}

export async function getCustomerPaymentOrders(
  user: VerifiedRequestUser
): Promise<CustomerOrdersResult> {
  const db = getAdminFirestore();
  const nowMs = Date.now();
  if (!db) {
    return { orders: [], activeOrder: null, serverTime: new Date(nowMs).toISOString() };
  }

  const cached = customerOrdersCache.get(user.uid);
  if (cached && nowMs - cached.cachedAtMs < CUSTOMER_ORDERS_CACHE_TTL_MS) {
    const activeExpMs = cached.data.activeOrder?.windowExpiresAt
      ? Date.parse(cached.data.activeOrder.windowExpiresAt)
      : null;
    if (activeExpMs === null || nowMs < activeExpMs) {
      return { ...cached.data, serverTime: new Date(nowMs).toISOString() };
    }
    customerOrdersCache.delete(user.uid);
  }

  const inFlight = customerOrdersInFlight.get(user.uid);
  if (inFlight) {
    return inFlight;
  }

  const run = (async (): Promise<CustomerOrdersResult> => {
    const snap = await db
      .collection('paymentOrders')
      .where('uid', '==', user.uid)
      .orderBy('createdAt', 'desc')
      .limit(50)
      .get()
      .catch(async () =>
        db.collection('paymentOrders').where('uid', '==', user.uid).limit(50).get()
      );

    const orders: PaymentOrder[] = [];
    const expiredBatch = db.batch();
    let expiredCount = 0;

    for (const d of snap.docs) {
      const order = mapOrderDoc(d.id, d.data() as Record<string, unknown>);
      if (order.status === 'awaiting_transfer' && isPaymentWindowExpired(order.windowExpiresAt, nowMs)) {
        order.status = 'window_expired';
        expiredBatch.update(d.ref, {
          status: 'window_expired',
          updatedAt: FieldValue.serverTimestamp(),
        });
        expiredCount += 1;
      }
      orders.push(order);
    }
    if (expiredCount > 0) {
      await expiredBatch.commit().catch(() => undefined);
    }

    orders.sort((a, b) => Date.parse(b.createdAt || '0') - Date.parse(a.createdAt || '0'));
    const activeOrder =
      orders.find(
        (o) => o.status === 'awaiting_transfer' && !isPaymentWindowExpired(o.windowExpiresAt, nowMs)
      ) ?? null;

    const result: CustomerOrdersResult = {
      orders,
      activeOrder,
      serverTime: new Date(nowMs).toISOString(),
    };
    if (customerOrdersCache.size >= MAX_UID_CACHE_ENTRIES) {
      const oldest = customerOrdersCache.keys().next().value;
      if (oldest) customerOrdersCache.delete(oldest);
    }
    customerOrdersCache.set(user.uid, { data: result, cachedAtMs: Date.now() });
    return result;
  })();

  customerOrdersInFlight.set(user.uid, run);
  try {
    return await run;
  } finally {
    if (customerOrdersInFlight.get(user.uid) === run) {
      customerOrdersInFlight.delete(user.uid);
    }
  }
}

export async function submitPaymentOrderTransfer(
  user: VerifiedRequestUser,
  orderId: string,
  input: PaymentOrderSubmitInput
): Promise<PaymentOrder> {
  const db = requireDb();
  const suspended = await isAccountSuspended(user.uid);
  if (suspended.suspended) {
    throw new PaymentOrderHttpError(
      403,
      'ACCOUNT_SUSPENDED',
      `Your account is suspended: ${suspended.reason}`
    );
  }

  const validated = validatePaymentOrderSubmitInput(input);
  if (!validated.valid) {
    throw new PaymentOrderHttpError(400, 'INVALID_INPUT', validated.error);
  }

  const cleanOrderId = String(orderId ?? '').trim();
  const orderRef = db.collection('paymentOrders').doc(cleanOrderId);
  const nowMs = Date.now();
  const referenceHash = validated.data.transactionReference
    ? sha256Hex(validated.data.transactionReference)
    : null;

  const submittedOrder = await db.runTransaction(async (tx) => {
    const snap = await tx.get(orderRef);
    if (!snap.exists) {
      throw new PaymentOrderHttpError(404, 'ORDER_NOT_FOUND', 'Payment order not found.');
    }
    const order = mapOrderDoc(snap.id, snap.data() as Record<string, unknown>);
    if (order.uid !== user.uid) {
      throw new PaymentOrderHttpError(403, 'FORBIDDEN_ORDER', 'You do not own this payment order.');
    }
    if (order.status !== 'awaiting_transfer') {
      throw new PaymentOrderHttpError(
        409,
        'ORDER_NOT_OPEN',
        order.status === 'window_expired'
          ? 'The 5-minute payment window has expired. Create a new payment order or contact support.'
          : `This payment order is already ${order.status}.`
      );
    }
    if (isPaymentWindowExpired(order.windowExpiresAt, nowMs)) {
      tx.update(orderRef, {
        status: 'window_expired',
        updatedAt: FieldValue.serverTimestamp(),
      });
      throw new PaymentOrderHttpError(
        410,
        'PAYMENT_WINDOW_EXPIRED',
        'The 5-minute payment transfer window has ended. Please start a new order or contact support.'
      );
    }

    if (referenceHash) {
      const refLock = db.collection('paymentReferences').doc(referenceHash);
      const existingRef = await tx.get(refLock);
      if (existingRef.exists) {
        throw new PaymentOrderHttpError(
          409,
          'DUPLICATE_REFERENCE',
          'This transaction reference has already been submitted.'
        );
      }
      tx.create(refLock, {
        referenceHash,
        paymentId: cleanOrderId,
        uid: user.uid,
        createdAt: FieldValue.serverTimestamp(),
      });
    }

    tx.update(orderRef, {
      status: 'pending',
      senderAccountName: validated.data.senderAccountName,
      senderName: validated.data.senderName,
      senderBank: validated.data.senderBank,
      transactionReference: validated.data.transactionReference,
      referenceHash,
      submittedAt: Timestamp.fromMillis(nowMs),
      updatedAt: FieldValue.serverTimestamp(),
    });

    return order;
  });

  await db.collection('paymentAuditLogs').add({
    action: 'submitted',
    uid: user.uid,
    actorUid: user.uid,
    paymentId: cleanOrderId,
    note: `OPay transfer submitted for ${submittedOrder.planName} (${submittedOrder.currency} ${submittedOrder.expectedAmount}).`,
    createdAt: FieldValue.serverTimestamp(),
  });

  await createNotification({
    recipientRole: 'admin',
    type: 'payment_submitted',
    title: 'New OPay Payment Pending',
    message: `${submittedOrder.customerName} submitted ${submittedOrder.currency} ${submittedOrder.expectedAmount.toLocaleString('en-US')} for ${submittedOrder.planName}.`,
    severity: 'important',
    linkTab: 'admin',
  });

  invalidateCustomerOrdersCache(user.uid);
  invalidateAdminPaymentOrdersCache();
  const updated = await orderRef.get();
  return mapOrderDoc(updated.id, updated.data() as Record<string, unknown>);
}

export async function approvePaymentOrderByAdmin(params: {
  adminUser: VerifiedRequestUser;
  orderId: string;
  note?: string;
  hooks: CustomerSessionHooks;
}) {
  const db = requireDb();
  const orderRef = db.collection('paymentOrders').doc(params.orderId);
  const nowMs = Date.now();

  const outcome = await db.runTransaction(async (tx) => {
    const orderSnap = await tx.get(orderRef);
    if (!orderSnap.exists) {
      throw new PaymentOrderHttpError(404, 'ORDER_NOT_FOUND', 'Payment order not found.');
    }
    const order = mapOrderDoc(orderSnap.id, orderSnap.data() as Record<string, unknown>);
    if (order.status !== 'pending' || order.appliedToSubscription) {
      throw new PaymentOrderHttpError(
        409,
        'ALREADY_PROCESSED',
        `Payment order is already ${order.status} and cannot be approved again.`
      );
    }

    const subRef = db.collection('subscriptions').doc(order.uid);
    const subSnap = await tx.get(subRef);
    const subData = subSnap.exists ? (subSnap.data() as Record<string, unknown>) : undefined;
    const currentStatus = (subData?.status as CustomerSubscription['status']) || 'none';
    const freeState = await getFreeAccessState();
    const pauseInfo = resolveSubscriptionPauseInfo({
      status: currentStatus,
      isLifetime: Boolean(subData?.isLifetime || subData?.planId === LIFETIME_PLAN_ID),
      expiresAt: toIso(subData?.expiresAt),
      trialExpiresAt: toIso(subData?.trialExpiresAt),
      trialStartedAt: toIso(subData?.trialStartedAt),
      activatedAt: toIso(subData?.activatedAt),
      updatedAt: toIso(subData?.updatedAt),
      freeAccessClockAnchorMs:
        typeof subData?.freeAccessClockAnchorMs === 'number'
          ? subData.freeAccessClockAnchorMs
          : null,
      freeState,
      nowMs,
    });
    const currentExpiryIso =
      pauseInfo.effectiveExpiresAtIso ||
      (currentStatus === 'trial_active'
        ? toIso(subData?.trialExpiresAt) || toIso(subData?.expiresAt)
        : toIso(subData?.expiresAt));
    const currentExpiryMs = currentExpiryIso ? Date.parse(currentExpiryIso) : null;

    const alreadyLifetime =
      Boolean(subData?.isLifetime || subData?.planId === LIFETIME_PLAN_ID) &&
      currentStatus === 'active';
    const nextExpiryMs = alreadyLifetime
      ? null
      : calculateNextExpiryMs({
          nowMs,
          currentStatus,
          currentExpiresAtMs: currentExpiryMs,
          durationDays: order.planDurationDays,
        });
    const nextActivatedAtMs =
      (alreadyLifetime ||
        ((currentStatus === 'active' || currentStatus === 'trial_active') &&
          currentExpiryMs &&
          currentExpiryMs > nowMs)) &&
      toIso(subData?.activatedAt)
        ? Date.parse(toIso(subData?.activatedAt)!)
        : nowMs;

    const rawOrderData = orderSnap.data() as Record<string, unknown>;
    const affiliateEligible = isEligibleOrderForAffiliate(rawOrderData);
    const noteText = params.note ? String(params.note).trim().slice(0, 500) : null;
    const serverNow = FieldValue.serverTimestamp();

    tx.update(orderRef, {
      status: 'approved',
      adminNote: noteText,
      reviewedBy: params.adminUser.uid,
      reviewedAt: serverNow,
      appliedToSubscription: true,
      affiliateSyncStatus: affiliateEligible ? 'pending' : 'none',
      updatedAt: serverNow,
    });

    tx.set(
      subRef,
      alreadyLifetime
        ? {
            uid: order.uid,
            status: 'active',
            isLifetime: true,
            expiresAt: null,
            trialEligible: false,
            trialUsed: true,
            lastPaymentId: order.id,
            freeAccessClockAnchorMs: nowMs,
            updatedAt: serverNow,
          }
        : {
            uid: order.uid,
            planId: order.planId,
            planName: order.planName,
            status: 'active',
            durationDays: order.planDurationDays,
            isLifetime: false,
            activatedAt: Timestamp.fromMillis(nextActivatedAtMs),
            expiresAt: Timestamp.fromMillis(nextExpiryMs!),
            trialEligible: false,
            trialUsed: true,
            lastPaymentId: order.id,
            freeAccessClockAnchorMs: nowMs,
            updatedAt: serverNow,
          },
      { merge: true }
    );

    tx.create(db.collection('activationHistory').doc(), {
      uid: order.uid,
      type: 'payment',
      planId: order.planId,
      planName: alreadyLifetime ? `${order.planName} (Lifetime preserved)` : order.planName,
      durationMs: alreadyLifetime ? 0 : Math.max(1, order.planDurationDays) * DAY_MS,
      previousExpiresAt: currentExpiryIso ? Timestamp.fromDate(new Date(currentExpiryIso)) : null,
      newExpiresAt: nextExpiryMs !== null ? Timestamp.fromMillis(nextExpiryMs) : null,
      sourceRef: order.transactionReference || order.id,
      createdAt: serverNow,
    });

    return {
      orderId: order.id,
      uid: order.uid,
      planName: alreadyLifetime ? (subData?.planName as string) || order.planName : order.planName,
      isLifetime: alreadyLifetime,
      expiresAtIso: nextExpiryMs !== null ? new Date(nextExpiryMs).toISOString() : null,
      affiliateEligible,
      // Strictly preserves original order-time expectedAmount — never recalculated on approval.
      orderSnapshot: {
        ...rawOrderData,
        status: 'approved',
        reviewedAt: new Date(nowMs).toISOString(),
        affiliateSyncStatus: affiliateEligible ? 'pending' : 'none',
      },
    };
  });

  if (outcome.affiliateEligible) {
    emitPurchaseEventNonBlocking(
      db,
      buildPurchaseEventFromOrder(outcome.orderId, outcome.orderSnapshot)
    );
  }

  await db.collection('paymentAuditLogs').add({
    action: 'approved',
    uid: outcome.uid,
    actorUid: params.adminUser.uid,
    paymentId: outcome.orderId,
    note: outcome.isLifetime
      ? `Approved OPay order for ${outcome.planName}; existing Lifetime access preserved.`
      : `Approved OPay order for ${outcome.planName}; expires ${outcome.expiresAtIso}.`,
    createdAt: FieldValue.serverTimestamp(),
  });

  await createNotification({
    recipientUid: outcome.uid,
    recipientRole: 'customer',
    type: 'payment_approved',
    title: 'Payment Approved — Licence Active',
    message: outcome.isLifetime
      ? `Your payment was verified. Your ∞ Lifetime licence remains active.`
      : `Your ${outcome.planName} payment was verified. Licence is active until ${new Date(
          outcome.expiresAtIso!
        ).toLocaleString()}.`,
    severity: 'important',
    linkTab: 'subscription',
  });

  invalidatePaidAccessCache(outcome.uid);
  invalidateCustomerOrdersCache(outcome.uid);
  invalidateAdminPaymentOrdersCache({ hard: true });
  params.hooks.onAccessChanged?.(outcome.uid);
  // Check if customer is currently suspended before reconnecting worker
  const susp = await isAccountSuspended(outcome.uid);
  if (!susp.suspended) {
    const approvedExpiresAtMs = outcome.expiresAtIso ? Date.parse(outcome.expiresAtIso) : null;
    setCachedPaidAccess(outcome.uid, {
      allowed: true,
      isAdmin: false,
      suspended: false,
      expiresAtMs: Number.isFinite(approvedExpiresAtMs) ? approvedExpiresAtMs : null,
      status: 200,
      code: 'OK',
      error: '',
    });
  }
  const licensePayload = {
    source: 'firebase',
    active: !susp.suspended,
    planName: outcome.planName,
    expiresAt: outcome.expiresAtIso,
    isLifetime: outcome.isLifetime,
  };
  await params.hooks.updateCustomerLicenseIfLoaded(outcome.uid, licensePayload);
  const reconnected = susp.suspended
    ? false
    : params.hooks.ensureCustomerReconnected
      ? await params.hooks.ensureCustomerReconnected(outcome.uid, licensePayload)
      : await params.hooks.reconnectCustomerIfLoaded(outcome.uid);

  return { ...outcome, reconnected };
}

export async function rejectPaymentOrderByAdmin(params: {
  adminUser: VerifiedRequestUser;
  orderId: string;
  rejectionReason: string;
}) {
  const db = requireDb();
  const orderRef = db.collection('paymentOrders').doc(params.orderId);
  const reasonText =
    String(params.rejectionReason ?? '').trim().slice(0, 500) ||
    'Incoming OPay transfer could not be verified.';

  const outcome = await db.runTransaction(async (tx) => {
    const snap = await tx.get(orderRef);
    if (!snap.exists) {
      throw new PaymentOrderHttpError(404, 'ORDER_NOT_FOUND', 'Payment order not found.');
    }
    const order = mapOrderDoc(snap.id, snap.data() as Record<string, unknown>);
    if (order.status !== 'pending' || order.appliedToSubscription) {
      throw new PaymentOrderHttpError(
        409,
        'ALREADY_PROCESSED',
        `Payment order is already ${order.status}.`
      );
    }
    tx.update(orderRef, {
      status: 'rejected',
      rejectionReason: reasonText,
      adminNote: reasonText,
      reviewedBy: params.adminUser.uid,
      reviewedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    return { orderId: order.id, uid: order.uid, planName: order.planName };
  });

  await db.collection('paymentAuditLogs').add({
    action: 'rejected',
    uid: outcome.uid,
    actorUid: params.adminUser.uid,
    paymentId: outcome.orderId,
    note: reasonText,
    createdAt: FieldValue.serverTimestamp(),
  });

  invalidateCustomerOrdersCache(outcome.uid);
  invalidateAdminPaymentOrdersCache();
  await createNotification({
    recipientUid: outcome.uid,
    recipientRole: 'customer',
    type: 'payment_rejected',
    title: 'Payment Rejected',
    message: `Your payment for ${outcome.planName} was rejected: ${reasonText}`,
    severity: 'important',
    linkTab: 'subscription',
  });

  return outcome;
}

export async function suspendAccountByAdmin(params: {
  adminUser: VerifiedRequestUser;
  targetUid: string;
  reason: string;
  hooks: CustomerSessionHooks;
}): Promise<void> {
  if (params.targetUid === params.adminUser.uid) {
    throw new PaymentOrderHttpError(
      400,
      'SELF_SUSPEND_FORBIDDEN',
      'Administrators cannot suspend their own account.'
    );
  }
  const db = requireDb();
  const userRef = db.collection('users').doc(params.targetUid);
  const targetSnap = await userRef.get();
  const targetData = targetSnap.exists ? (targetSnap.data() as Record<string, unknown>) : undefined;
  const targetEmail = typeof targetData?.email === 'string' ? targetData.email : '';
  const targetIsAdmin =
    targetData?.role === 'admin' ||
    isSuperAdminEmail(targetEmail) ||
    (await isUserAdmin(params.targetUid));
  if (targetIsAdmin) {
    throw new PaymentOrderHttpError(
      403,
      'CANNOT_SUSPEND_ADMIN',
      'Administrator accounts are protected and cannot be suspended.'
    );
  }

  const reasonText =
    String(params.reason ?? '').trim().slice(0, 500) ||
    'Account suspended by administrator.';

  const subRef = db.collection('subscriptions').doc(params.targetUid);
  const histRef = db.collection('suspensionHistory').doc();

  const batch = db.batch();
  batch.set(
    userRef,
    {
      accountStatus: 'suspended',
      suspensionReason: reasonText,
      suspendedAt: FieldValue.serverTimestamp(),
      suspendedBy: params.adminUser.uid,
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );
  // Keep expiresAt untouched so the licence countdown NEVER pauses or freezes!
  batch.set(
    subRef,
    {
      uid: params.targetUid,
      suspendedReason: reasonText,
      suspendedAt: FieldValue.serverTimestamp(),
      suspendedBy: params.adminUser.uid,
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );
  batch.create(histRef, {
    uid: params.targetUid,
    action: 'suspended',
    reason: reasonText,
    actorUid: params.adminUser.uid,
    createdAt: FieldValue.serverTimestamp(),
  });
  await batch.commit();

  invalidateSuspensionCache(params.targetUid);
  invalidatePaidAccessCache(params.targetUid);

  void db.collection('paymentAuditLogs').add({
    action: 'suspended',
    uid: params.targetUid,
    actorUid: params.adminUser.uid,
    note: reasonText,
    createdAt: FieldValue.serverTimestamp(),
  }).catch(() => undefined);

  void createNotification({
    recipientUid: params.targetUid,
    recipientRole: 'customer',
    type: 'account_suspended',
    title: 'Account Suspended',
    message: `Your PHANTOM account has been suspended. Reason: ${reasonText}`,
    severity: 'important',
    linkTab: 'dashboard',
  }).catch(() => undefined);

  // Non-destructive disconnect runs in the background so the admin action returns instantly
  void Promise.resolve()
    .then(async () => {
      await params.hooks.updateCustomerLicenseIfLoaded(params.targetUid, {
        source: 'firebase',
        active: false,
      });
      await params.hooks.disconnectCustomerNonDestructive(params.targetUid);
    })
    .catch(() => undefined);
}

export async function reinstateAccountByAdmin(params: {
  adminUser: VerifiedRequestUser;
  targetUid: string;
  note?: string;
  hooks: CustomerSessionHooks;
}): Promise<{ restoredStatus: string; reconnected: boolean }> {
  const db = requireDb();
  const noteText =
    String(params.note ?? '').trim().slice(0, 500) ||
    'Account reinstated by administrator.';

  const userRef = db.collection('users').doc(params.targetUid);
  const subRef = db.collection('subscriptions').doc(params.targetUid);
  const nowMs = Date.now();

  const restoredStatus = await db.runTransaction(async (tx) => {
    const subSnap = await tx.get(subRef);
    const subData = subSnap.exists ? (subSnap.data() as Record<string, unknown>) : undefined;
    const realStatus = subData
      ? resolveReinstatedSubscriptionStatus(
          {
            planId: typeof subData.planId === 'string' ? subData.planId : null,
            expiresAt: toIso(subData.expiresAt),
            trialUsed: Boolean(subData.trialUsed),
            trialExpiresAt: toIso(subData.trialExpiresAt),
          },
          nowMs
        )
      : 'none';

    tx.set(
      userRef,
      {
        accountStatus: 'active',
        suspensionReason: null,
        suspendedAt: null,
        suspendedBy: null,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
    if (subSnap.exists) {
      tx.set(
        subRef,
        {
          status: realStatus,
          suspendedReason: null,
          suspendedAt: null,
          suspendedBy: null,
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
    }
    tx.create(db.collection('suspensionHistory').doc(), {
      uid: params.targetUid,
      action: 'reinstated',
      reason: noteText,
      actorUid: params.adminUser.uid,
      createdAt: FieldValue.serverTimestamp(),
    });
    return realStatus;
  });

  const hasActiveLicence = restoredStatus === 'active' || restoredStatus === 'trial_active';
  invalidateSuspensionCache(params.targetUid);
  invalidatePaidAccessCache(params.targetUid);

  void db.collection('paymentAuditLogs').add({
    action: 'reinstated',
    uid: params.targetUid,
    actorUid: params.adminUser.uid,
    note: `${noteText} (restored licence status: ${restoredStatus})`,
    createdAt: FieldValue.serverTimestamp(),
  }).catch(() => undefined);

  void createNotification({
    recipientUid: params.targetUid,
    recipientRole: 'customer',
    type: 'account_reinstated',
    title: 'Account Reinstated',
    message: hasActiveLicence
      ? 'Your PHANTOM account has been reinstated. Access matches your remaining licence time.'
      : 'Your PHANTOM account has been reinstated. Your previous licence has expired — renew to resume bot features.',
    severity: 'important',
    linkTab: hasActiveLicence ? 'dashboard' : 'subscription',
  }).catch(() => undefined);

  if (hasActiveLicence) {
    void Promise.resolve()
      .then(async () => {
        await params.hooks.updateCustomerLicenseIfLoaded(params.targetUid, {
          source: 'firebase',
          active: true,
        });
        await params.hooks.reconnectCustomerIfLoaded(params.targetUid);
      })
      .catch(() => undefined);
  }

  return { restoredStatus, reconnected: false };
}

type AdminPaymentOrdersOverviewResult = {
  paymentOrders: PaymentOrder[];
  suspensionHistory: SuspensionHistoryEntry[];
  customers: Array<{
    uid: string;
    fullName: string;
    email: string;
    phoneNumberNormalized: string;
    role: string;
    accountStatus: string;
    suspensionReason: string | null;
    subscriptionStatus: string;
    planName: string | null;
    isLifetime: boolean;
    expiresAt: string | null;
    trialExpiresAt: string | null;
    hasSavedSession: boolean;
    sessionRevoked: boolean;
    createdAt: string | null;
  }>;
};

const ADMIN_ORDERS_CACHE_TTL_MS = 24 * 60 * 60_000;
const ADMIN_ORDERS_SOFT_REFRESH_COOLDOWN_MS = 15 * 60_000;
const ADMIN_ORDERS_DOC_ID = 'system:admin_orders_cache';
const ADMIN_ORDERS_FILE_PATH = path.resolve(process.cwd(), 'data', 'admin-orders-cache.json');
let adminOrdersHydrated = false;
let adminOrdersCache: { data: AdminPaymentOrdersOverviewResult; cachedAtMs: number } | null = null;
let adminOrdersDirtyAtMs = 0;
let adminOrdersInFlight: Promise<AdminPaymentOrdersOverviewResult> | null = null;

async function hydrateAdminOrdersCacheOnce(): Promise<void> {
  if (adminOrdersHydrated) return;
  adminOrdersHydrated = true;
  if (adminOrdersCache) return;
  try {
    if (isMongoAppStateConfigured()) {
      const res = await mongoGetBotConfigDocStrict(ADMIN_ORDERS_DOC_ID);
      if (res.status === 'found' && res.data?.data && typeof res.data.cachedAtMs === 'number') {
        adminOrdersCache = {
          data: res.data.data as AdminPaymentOrdersOverviewResult,
          cachedAtMs: res.data.cachedAtMs,
        };
        return;
      }
    }
    const raw = await fs.readFile(ADMIN_ORDERS_FILE_PATH, 'utf8');
    const parsed = JSON.parse(raw) as { data?: AdminPaymentOrdersOverviewResult; cachedAtMs?: number };
    if (parsed?.data && typeof parsed.cachedAtMs === 'number') {
      adminOrdersCache = { data: parsed.data, cachedAtMs: parsed.cachedAtMs };
    }
  } catch {
    // No persisted cache available yet
  }
}

function persistAdminOrdersCache(entry: { data: AdminPaymentOrdersOverviewResult; cachedAtMs: number }): void {
  void fs
    .mkdir(path.dirname(ADMIN_ORDERS_FILE_PATH), { recursive: true })
    .then(() => fs.writeFile(ADMIN_ORDERS_FILE_PATH, JSON.stringify(entry), 'utf8'))
    .catch(() => undefined);
  if (isMongoAppStateConfigured()) {
    void mongoUpsertBotConfigDoc(
      ADMIN_ORDERS_DOC_ID,
      entry as unknown as Record<string, unknown>
    ).catch(() => undefined);
  }
}

export function invalidateAdminPaymentOrdersCache(options?: { hard?: boolean }): void {
  if (options?.hard) {
    adminOrdersCache = null;
    adminOrdersDirtyAtMs = 0;
  } else {
    // Coalesce rapid mutations into at most 1 re-scan per 15 minutes instead of wiping 5 collections on every click
    adminOrdersDirtyAtMs = Date.now();
  }
  bumpAdminSyncVersion();
}

export function patchCachedAdminCustomer(
  uid: string,
  patch: Partial<AdminPaymentOrdersOverviewResult['customers'][number]>
): void {
  if (!adminOrdersCache || !uid) return;
  const nextCustomers = adminOrdersCache.data.customers.map((c) =>
    c.uid === uid ? { ...c, ...patch } : c
  );
  adminOrdersCache = {
    ...adminOrdersCache,
    data: { ...adminOrdersCache.data, customers: nextCustomers },
  };
  persistAdminOrdersCache(adminOrdersCache);
  bumpAdminSyncVersion();
}

export function patchCachedAdminOrder(
  orderId: string,
  patch: Partial<AdminPaymentOrdersOverviewResult['paymentOrders'][number]>
): void {
  if (!adminOrdersCache || !orderId) return;
  const nextOrders = adminOrdersCache.data.paymentOrders.map((o) =>
    o.id === orderId ? { ...o, ...patch } : o
  );
  adminOrdersCache = {
    ...adminOrdersCache,
    data: { ...adminOrdersCache.data, paymentOrders: nextOrders },
  };
  persistAdminOrdersCache(adminOrdersCache);
  bumpAdminSyncVersion();
}

export function getCachedAdminCustomers(): AdminPaymentOrdersOverviewResult['customers'] {
  return adminOrdersCache?.data?.customers ?? [];
}

export async function getAdminPaymentOrdersAndSuspensions(options?: {
  forceRefresh?: boolean;
}): Promise<AdminPaymentOrdersOverviewResult> {
  if (!options?.forceRefresh && !adminOrdersCache) {
    await hydrateAdminOrdersCacheOnce();
  }
  const nowMs = Date.now();
  const effectiveCooldownMs = isMongoAppStateConfigured()
    ? 1_000
    : ADMIN_ORDERS_SOFT_REFRESH_COOLDOWN_MS;
  const isDirtyAndCooledDown =
    adminOrdersDirtyAtMs > 0 &&
    nowMs - (adminOrdersCache?.cachedAtMs ?? 0) >= effectiveCooldownMs;
  if (
    !options?.forceRefresh &&
    !isDirtyAndCooledDown &&
    adminOrdersCache &&
    nowMs - adminOrdersCache.cachedAtMs < ADMIN_ORDERS_CACHE_TTL_MS
  ) {
    recordFirestoreCacheHit(1);
    return adminOrdersCache.data;
  }
  if (!options?.forceRefresh && adminOrdersInFlight) {
    return adminOrdersInFlight;
  }

  const run = (async (): Promise<AdminPaymentOrdersOverviewResult> => {
    const db = requireDb();
  const [ordersSnap, suspSnap, usersSnap, subsSnap, sessionsSnap] = await Promise.all([
    db
      .collection('paymentOrders')
      .orderBy('createdAt', 'desc')
      .limit(150)
      .get()
      .catch(async () => db.collection('paymentOrders').limit(150).get()),
    db
      .collection('suspensionHistory')
      .orderBy('createdAt', 'desc')
      .limit(100)
      .get()
      .catch(async () => db.collection('suspensionHistory').limit(100).get()),
    db.collection('users').limit(500).get(),
    db.collection('subscriptions').limit(500).get(),
    db.collection('whatsappSessions').limit(500).get().catch(() => null),
  ]);
  recordFirestoreRead(
    Math.max(1, ordersSnap.size) +
    Math.max(1, suspSnap.size) +
    Math.max(1, usersSnap.size) +
    Math.max(1, subsSnap.size) +
    (sessionsSnap ? Math.max(1, sessionsSnap.size) : 0)
  );

  const paymentOrders = ordersSnap.docs
    .map((d) => {
      const order = mapOrderDoc(d.id, d.data() as Record<string, unknown>);
      if (order.status === 'awaiting_transfer' && isPaymentWindowExpired(order.windowExpiresAt, nowMs)) {
        order.status = 'window_expired';
      }
      return order;
    })
    .sort((a, b) => Date.parse(b.createdAt || '0') - Date.parse(a.createdAt || '0'));

  const suspensionHistory = suspSnap.docs
    .map((d) => mapSuspensionHistoryDoc(d.id, d.data() as Record<string, unknown>))
    .sort((a, b) => Date.parse(b.createdAt || '0') - Date.parse(a.createdAt || '0'));

  const subsByUid = new Map<string, Record<string, unknown>>();
  for (const s of subsSnap.docs) {
    subsByUid.set(s.id, s.data() as Record<string, unknown>);
  }
  const sessionsByUid = new Map<string, Record<string, unknown>>();
  if (sessionsSnap) {
    for (const sess of sessionsSnap.docs) {
      sessionsByUid.set(sess.id, sess.data() as Record<string, unknown>);
    }
  }

  const freeState = await getFreeAccessState();
  const customers = usersSnap.docs.map((u) => {
    const data = u.data() as Record<string, unknown>;
    const sub = subsByUid.get(u.id);
    const sess = sessionsByUid.get(u.id);
    const email = typeof data.email === 'string' ? data.email : '';
    const isAdminRow = data.role === 'admin' || isSuperAdminEmail(email);
    const rawSubStatus = typeof sub?.status === 'string' ? sub.status : 'none';
    const isLifetimeRow = isAdminRow
      ? true
      : Boolean(sub?.isLifetime || sub?.planId === LIFETIME_PLAN_ID);
    const rawExpiresAt = isAdminRow ? null : toIso(sub?.expiresAt);
    const rawTrialExpiresAt = isAdminRow ? null : toIso(sub?.trialExpiresAt);
    let effectiveSubStatus = isAdminRow ? 'active' : rawSubStatus;
    let effectiveExpiresAt = rawExpiresAt;
    if (
      !isAdminRow &&
      !isLifetimeRow &&
      (rawSubStatus === 'active' || rawSubStatus === 'trial_active')
    ) {
      const pauseInfo = resolveSubscriptionPauseInfo({
        status: rawSubStatus,
        isLifetime: false,
        expiresAt: rawExpiresAt,
        trialExpiresAt: rawTrialExpiresAt,
        trialStartedAt: toIso(sub?.trialStartedAt),
        activatedAt: toIso(sub?.activatedAt),
        updatedAt: toIso(sub?.updatedAt),
        freeAccessClockAnchorMs:
          typeof sub?.freeAccessClockAnchorMs === 'number'
            ? sub.freeAccessClockAnchorMs
            : null,
        freeState,
        nowMs,
      });
      const expiryIso =
        pauseInfo.effectiveExpiresAtIso ||
        (rawSubStatus === 'trial_active'
          ? rawTrialExpiresAt || rawExpiresAt
          : rawExpiresAt);
      if (pauseInfo.effectiveExpiresAtIso) {
        effectiveExpiresAt = pauseInfo.effectiveExpiresAtIso;
      }
      const expiryMs = expiryIso ? Date.parse(expiryIso) : NaN;
      if (!freeState.active && Number.isFinite(expiryMs) && expiryMs <= nowMs) {
        effectiveSubStatus = rawSubStatus === 'trial_active' ? 'trial_expired' : 'expired';
      }
    }
    return {
      uid: u.id,
      fullName: typeof data.fullName === 'string' ? data.fullName : '',
      email,
      phoneNumberNormalized:
        typeof data.phoneNumberNormalized === 'string' ? data.phoneNumberNormalized : '',
      role: isAdminRow ? 'admin' : typeof data.role === 'string' ? data.role : 'customer',
      accountStatus: isAdminRow
        ? 'active'
        : typeof data.accountStatus === 'string'
        ? data.accountStatus
        : 'active',
      suspensionReason: isAdminRow
        ? null
        : typeof data.suspensionReason === 'string'
        ? data.suspensionReason
        : null,
      subscriptionStatus: effectiveSubStatus,
      planName: isAdminRow
        ? 'Admin Unlimited'
        : typeof sub?.planName === 'string'
        ? sub.planName
        : null,
      isLifetime: isLifetimeRow,
      expiresAt: effectiveExpiresAt,
      trialExpiresAt: rawTrialExpiresAt,
      hasSavedSession: Boolean(sess?.lastBackupAt || sess?.latestObjectKey),
      sessionRevoked: Boolean(sess?.sessionRevoked),
      createdAt: toIso(data.createdAt),
    };
  });

    const result = { paymentOrders, suspensionHistory, customers };
    adminOrdersCache = { data: result, cachedAtMs: Date.now() };
    adminOrdersDirtyAtMs = 0;
    persistAdminOrdersCache(adminOrdersCache);
    return result;
  })();

  adminOrdersInFlight = run;
  try {
    return await run;
  } finally {
    if (adminOrdersInFlight === run) {
      adminOrdersInFlight = null;
    }
  }
}

let paymentSweepQuotaCooldownUntilMs = 0;

export async function expireStalePaymentOrders(): Promise<number> {
  if (Date.now() < paymentSweepQuotaCooldownUntilMs) return 0;
  const db = getAdminFirestore();
  if (!db) return 0;
  try {
    const nowMs = Date.now();
    const snap = await db
      .collection('paymentOrders')
      .where('status', '==', 'awaiting_transfer')
      .limit(100)
      .get();
    const batch = db.batch();
    let count = 0;
    for (const d of snap.docs) {
      const expIso = toIso(d.data()?.windowExpiresAt);
      if (isPaymentWindowExpired(expIso, nowMs)) {
        batch.update(d.ref, {
          status: 'window_expired',
          updatedAt: FieldValue.serverTimestamp(),
        });
        count += 1;
      }
    }
    if (count > 0) await batch.commit();
    return count;
  } catch (err) {
    const e = err as { code?: unknown; message?: unknown };
    if (
      e?.code === 8 ||
      /RESOURCE_EXHAUSTED|Quota exceeded/i.test(String(e?.message || ''))
    ) {
      paymentSweepQuotaCooldownUntilMs = Date.now() + 10 * 60_000;
    }
    return 0;
  }
}
