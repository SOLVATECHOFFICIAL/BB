import { DEFAULT_LICENSE_CONFIG } from './licenseConfig.ts';

export type SubscriptionStatus =
  | 'none'
  | 'trial_active'
  | 'trial_expired'
  | 'pending_payment'
  | 'active'
  | 'expired'
  | 'suspended';

export type PaymentSubmissionStatus = 'pending' | 'approved' | 'rejected';

export type PaymentOrderStatus =
  | 'awaiting_transfer'
  | 'pending'
  | 'approved'
  | 'rejected'
  | 'window_expired';

export type LicenseCodeStatus = 'unused' | 'redeemed' | 'revoked';

export type NotificationSeverity = 'important' | 'info';

export interface SubscriptionPlan {
  id: string;
  name: string;
  /** Null until explicitly configured by an administrator. Never invented automatically. */
  price: number | null;
  currency: string;
  durationDays: number;
  description: string;
  features: string[];
  active: boolean;
  sortOrder: number;
  updatedAt?: string | null;
}

export interface BankPaymentDetails {
  configured: boolean;
  bankName: string;
  accountName: string;
  accountNumber: string;
  instructions: string;
  whatsappSupportNumber?: string;
  manualPaymentInstructions?: string;
  updatedAt?: string | null;
}

export interface PaymentOrder {
  id: string;
  uid: string;
  customerName: string;
  customerEmail: string;
  planId: string;
  planName: string;
  planDurationDays: number;
  expectedAmount: number;
  currency: string;
  status: PaymentOrderStatus;
  windowStartedAt: string;
  windowExpiresAt: string;
  senderAccountName: string | null;
  senderName: string | null;
  senderBank?: string | null;
  transactionReference: string | null;
  submittedAt: string | null;
  adminNote: string | null;
  rejectionReason: string | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
  appliedToSubscription: boolean;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface SuspensionHistoryEntry {
  id: string;
  uid: string;
  action: 'suspended' | 'reinstated';
  reason: string;
  actorUid: string | null;
  createdAt: string | null;
}

export interface CustomerNotification {
  id: string;
  recipientUid: string | null;
  recipientRole: 'customer' | 'admin' | 'all';
  isGlobal?: boolean;
  type: string;
  title: string;
  message: string;
  severity: NotificationSeverity;
  read: boolean;
  dismissed?: boolean;
  linkTab: string | null;
  createdAt: string | null;
}

export interface CustomerSubscription {
  uid: string;
  planId: string | null;
  planName: string | null;
  status: SubscriptionStatus;
  durationDays: number | null;
  isLifetime?: boolean;
  activatedAt: string | null;
  expiresAt: string | null;
  trialEligible?: boolean;
  trialUsed?: boolean;
  trialStartedAt?: string | null;
  trialExpiresAt?: string | null;
  lastPaymentId: string | null;
  lastLicenseId: string | null;
  suspendedReason?: string | null;
  suspendedAt?: string | null;
  suspendedBy?: string | null;
  updatedAt: string | null;
}

export interface ActivationHistoryEntry {
  id: string;
  uid: string;
  type: 'trial' | 'payment' | 'license';
  planId: string;
  planName: string;
  durationMs: number;
  previousExpiresAt: string | null;
  newExpiresAt: string;
  sourceRef: string;
  createdAt: string | null;
}

export interface PaymentSubmission {
  id: string;
  uid: string;
  customerName: string;
  customerEmail: string;
  planId: string;
  planName: string;
  planDurationDays: number;
  expectedAmount: number | null;
  currency: string;
  senderAccountName: string;
  senderBank: string;
  amountTransferred: number;
  transactionReference: string;
  paymentDate: string;
  status: PaymentSubmissionStatus;
  adminNote: string | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
  appliedToSubscription: boolean;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface PaymentAuditEntry {
  id: string;
  action:
    | 'submitted'
    | 'approved'
    | 'rejected'
    | 'expired'
    | 'suspended'
    | 'reinstated'
    | 'window_expired'
    | 'license_redeemed'
    | 'plan_updated'
    | 'bank_updated'
    | 'license_generated'
    | 'license_revoked'
    | 'phone_changed'
    | 'account_deleted';
  uid: string | null;
  actorUid: string | null;
  paymentId: string | null;
  note: string | null;
  createdAt: string | null;
}

export interface LicenseCodeRecord {
  id: string;
  maskedCode: string;
  planId: string;
  planName: string;
  durationDays: number;
  isLifetime?: boolean;
  status: LicenseCodeStatus;
  createdBy: string | null;
  createdAt: string | null;
  redeemedBy: string | null;
  redeemedAt: string | null;
  revokedBy: string | null;
  revokedAt: string | null;
}

export const DAY_MS = 86_400_000;
export const FREE_TRIAL_DURATION_MS = 30 * 60 * 1000; // One-time 30-minute free trial
export const PAYMENT_WINDOW_DURATION_MS = 5 * 60 * 1000; // 5-minute OPay transfer window
export const PLAN_ID_REGEX = /^[a-zA-Z0-9_-]{2,64}$/;
export const TX_REF_REGEX = /^[A-Z0-9][A-Z0-9\-_/]{3,79}$/;
export const LICENSE_CODE_REGEX = /^PHM-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/;

/**
 * Baseline plan templates copied directly from the existing project's DEFAULT_LICENSE_CONFIG.
 * Numeric prices are intentionally null so no prices are invented before an admin configures them.
 */
export const EXISTING_BASE_PLANS: SubscriptionPlan[] = DEFAULT_LICENSE_CONFIG.plans.map(
  (plan, index) => ({
    id: plan.id,
    name: plan.name,
    price: null,
    currency: 'NGN',
    durationDays: plan.durationDays,
    description: `${plan.durationDays}-day PHANTOM access plan`,
    features: plan.features
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean),
    active: true,
    sortOrder: index,
    updatedAt: null,
  })
);

export const OFFICIAL_SUPPORT_WHATSAPP = '09063285877';
export const LIFETIME_PLAN_ID = 'lifetime_unlimited';
export const LIFETIME_PLAN_NAME = 'Unlimited (Lifetime)';

/**
 * Official customer-facing compact PHANTOM Naira pricing plans.
 * Unlimited / Lifetime is intentionally excluded — admins generate it privately.
 */
export const PHANTOM_PRICING_PLANS: SubscriptionPlan[] = [
  {
    id: 'plan_1d',
    name: '1 Day',
    price: 200,
    currency: 'NGN',
    durationDays: 1,
    description: '24-hour full PHANTOM bot access',
    features: ['All bot commands', 'Anti-protections & Vault'],
    active: true,
    sortOrder: 1,
    updatedAt: null,
  },
  {
    id: 'plan_3d',
    name: '3 Days',
    price: 500,
    currency: 'NGN',
    durationDays: 3,
    description: '3-day full PHANTOM bot access',
    features: ['All bot commands', 'Anti-protections & Vault'],
    active: true,
    sortOrder: 2,
    updatedAt: null,
  },
  {
    id: 'plan_7d',
    name: '1 Week',
    price: 1000,
    currency: 'NGN',
    durationDays: 7,
    description: '7-day full PHANTOM bot access',
    features: ['All bot commands', 'Cloud R2 backup'],
    active: true,
    sortOrder: 3,
    updatedAt: null,
  },
  {
    id: 'plan_14d',
    name: '2 Weeks',
    price: 1500,
    currency: 'NGN',
    durationDays: 14,
    description: '14-day full PHANTOM bot access',
    features: ['All bot commands', 'Cloud R2 backup'],
    active: true,
    sortOrder: 4,
    updatedAt: null,
  },
  {
    id: 'plan_30d',
    name: '1 Month',
    price: 3000,
    currency: 'NGN',
    durationDays: 30,
    description: '30-day full PHANTOM bot access',
    features: ['All bot commands', 'Status Scheduler & AI'],
    active: true,
    sortOrder: 5,
    updatedAt: null,
  },
  {
    id: 'plan_60d',
    name: '2 Months',
    price: 5000,
    currency: 'NGN',
    durationDays: 60,
    description: '60-day full PHANTOM bot access',
    features: ['All bot commands', 'Status Scheduler & AI'],
    active: true,
    sortOrder: 6,
    updatedAt: null,
  },
  {
    id: 'plan_150d',
    name: '5 Months',
    price: 10000,
    currency: 'NGN',
    durationDays: 150,
    description: '150-day full PHANTOM bot access',
    features: ['All bot commands', 'Priority reconnect'],
    active: true,
    sortOrder: 7,
    updatedAt: null,
  },
  {
    id: 'plan_365d',
    name: '12 Months',
    price: 20000,
    currency: 'NGN',
    durationDays: 365,
    description: 'Full year PHANTOM bot access',
    features: ['All bot commands', 'Full year access & upgrades'],
    active: true,
    sortOrder: 8,
    updatedAt: null,
  },
];

export const EMPTY_BANK_DETAILS: BankPaymentDetails = {
  configured: false,
  bankName: '',
  accountName: '',
  accountNumber: '',
  instructions: '',
  whatsappSupportNumber: OFFICIAL_SUPPORT_WHATSAPP,
  manualPaymentInstructions: '',
  updatedAt: null,
};

export function sanitizeWhatsAppSupportDigits(raw: string | undefined | null): string {
  const digits = String(raw ?? '').replace(/[^0-9]/g, '').slice(0, 16);
  // Auto-normalize local Nigerian 11-digit mobile numbers (e.g. 09063285877 -> 2349063285877)
  if (digits.length === 11 && digits.startsWith('0')) {
    return `234${digits.slice(1)}`;
  }
  return digits;
}

export function buildManualPaymentWhatsAppUrl(params: {
  supportNumber: string | undefined | null;
  customerName?: string | null;
  customerEmail?: string | null;
  planName?: string | null;
  amountLabel?: string | null;
  orderId?: string | null;
}): string | null {
  const digits = sanitizeWhatsAppSupportDigits(params.supportNumber);
  if (digits.length < 7) return null;
  const lines = [
    'Hello PHANTOM Support, I need manual payment assistance.',
    params.planName ? `Plan: ${params.planName}` : null,
    params.amountLabel ? `Amount: ${params.amountLabel}` : null,
    params.orderId ? `Order ID: ${params.orderId}` : null,
    params.customerName ? `Name: ${params.customerName}` : null,
    params.customerEmail ? `Email: ${params.customerEmail}` : null,
  ].filter(Boolean);
  return `https://wa.me/${digits}?text=${encodeURIComponent(lines.join('\n'))}`;
}

export function isPaymentWindowExpired(windowExpiresAtIso: string | null, nowMs: number): boolean {
  if (!windowExpiresAtIso) return true;
  const expMs = Date.parse(windowExpiresAtIso);
  if (!Number.isFinite(expMs)) return true;
  return expMs <= nowMs;
}

export function formatDurationBreakdown(rawDays: number): string {
  const days = Math.max(1, Math.floor(Number(rawDays) || 1));
  if (days >= 365) {
    const years = Math.floor(days / 365);
    const remAfterYears = days % 365;
    const months = Math.floor(remAfterYears / 30);
    const remAfterMonths = remAfterYears % 30;
    const weeks = Math.floor(remAfterMonths / 7);
    const remDays = remAfterMonths % 7;
    const parts: string[] = [`${years} ${years === 1 ? 'year' : 'years'}`];
    if (months > 0) parts.push(`${months} ${months === 1 ? 'month' : 'months'}`);
    if (weeks > 0) parts.push(`${weeks} ${weeks === 1 ? 'week' : 'weeks'}`);
    if (remDays > 0) parts.push(`${remDays} ${remDays === 1 ? 'day' : 'days'}`);
    return parts.slice(0, 2).join(', ');
  }
  if (days >= 30) {
    const months = Math.floor(days / 30);
    const remAfterMonths = days % 30;
    const weeks = Math.floor(remAfterMonths / 7);
    const remDays = remAfterMonths % 7;
    const parts: string[] = [`${months} ${months === 1 ? 'month' : 'months'}`];
    if (weeks > 0) parts.push(`${weeks} ${weeks === 1 ? 'week' : 'weeks'}`);
    if (remDays > 0) parts.push(`${remDays} ${remDays === 1 ? 'day' : 'days'}`);
    return parts.slice(0, 2).join(', ');
  }
  if (days >= 7) {
    const weeks = Math.floor(days / 7);
    const remDays = days % 7;
    const parts: string[] = [`${weeks} ${weeks === 1 ? 'week' : 'weeks'}`];
    if (remDays > 0) parts.push(`${remDays} ${remDays === 1 ? 'day' : 'days'}`);
    return parts.join(', ');
  }
  return `${days} ${days === 1 ? 'day' : 'days'}`;
}

export function autoGeneratePlanName(durationDays: number): string {
  const days = Math.max(1, Math.floor(Number(durationDays) || 1));
  if (days <= 7) return 'PHANTOM Lite';
  if (days <= 14) return 'PHANTOM Plus';
  if (days <= 29) return 'PHANTOM Pro';
  if (days <= 89) return 'PHANTOM Diamond';
  if (days <= 179) return 'PHANTOM Elite';
  if (days <= 364) return 'PHANTOM Obsidian';
  return 'PHANTOM Sovereign';
}

export function autoGeneratePlanDetails(
  price: number,
  durationDays: number
): {
  name: string;
  currency: 'NGN';
  durationLabel: string;
  description: string;
  features: string[];
} {
  const cleanPrice = Math.max(1, Math.round(Number(price) || 0));
  const days = Math.max(1, Math.floor(Number(durationDays) || 1));
  const name = autoGeneratePlanName(days);
  const durationLabel = formatDurationBreakdown(days);
  const priceLabel = `₦${cleanPrice.toLocaleString('en-US')}`;
  const daysSuffix = days >= 7 ? ` (${days} days)` : '';
  const description = `${priceLabel} PHANTOM license for ${durationLabel}${daysSuffix} — full WhatsApp bot automation, security shields, auto-reply, and View-Once vault.`;
  const features =
    days <= 7
      ? ['All bot commands', 'Anti-protections & Vault']
      : days <= 29
      ? ['All bot commands', 'Anti-protections & Cloud backup']
      : days <= 179
      ? ['All bot commands', 'Status Scheduler & Cloud backup']
      : ['All bot commands', 'Priority reconnect & full upgrades'];
  return { name, currency: 'NGN', durationLabel, description, features };
}

export function buildAutoPlanId(price: number, durationDays: number): string {
  const cleanPrice = Math.max(1, Math.round(Number(price) || 0));
  const days = Math.max(1, Math.floor(Number(durationDays) || 1));
  return `plan_${days}d_${cleanPrice}`;
}

export function sortPlansLowestFirst<
  T extends Pick<SubscriptionPlan, 'id' | 'price' | 'durationDays' | 'sortOrder' | 'name'>
>(plans: readonly T[]): T[] {
  return [...plans].sort((a, b) => {
    const aLifetime = a.id === LIFETIME_PLAN_ID ? 1 : 0;
    const bLifetime = b.id === LIFETIME_PLAN_ID ? 1 : 0;
    if (aLifetime !== bLifetime) return aLifetime - bLifetime;

    const aPrice =
      typeof a.price === 'number' && Number.isFinite(a.price) && a.price > 0
        ? a.price
        : Number.POSITIVE_INFINITY;
    const bPrice =
      typeof b.price === 'number' && Number.isFinite(b.price) && b.price > 0
        ? b.price
        : Number.POSITIVE_INFINITY;
    if (aPrice !== bPrice) return aPrice - bPrice;

    if (a.durationDays !== b.durationDays) return a.durationDays - b.durationDays;
    if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
    return a.name.localeCompare(b.name);
  });
}

export function formatPlanPrice(plan: Pick<SubscriptionPlan, 'price' | 'currency'>): string {
  if (typeof plan.price !== 'number' || !Number.isFinite(plan.price) || plan.price <= 0) {
    return 'Price not configured';
  }
  const currency = (plan.currency || 'NGN').toUpperCase();
  if (currency === 'NGN') {
    return `₦${plan.price.toLocaleString('en-US', {
      maximumFractionDigits: Number.isInteger(plan.price) ? 0 : 2,
    })}`;
  }
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency,
      maximumFractionDigits: Number.isInteger(plan.price) ? 0 : 2,
    }).format(plan.price);
  } catch {
    return `${currency} ${plan.price.toLocaleString('en-US')}`;
  }
}

export function normalizeTransactionReference(
  rawRef: string
): { valid: true; normalized: string } | { valid: false; error: string } {
  const cleaned = String(rawRef ?? '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');
  if (!cleaned) {
    return { valid: false, error: 'Enter the bank transfer transaction reference.' };
  }
  if (!TX_REF_REGEX.test(cleaned)) {
    return {
      valid: false,
      error: 'Reference must be 4–80 characters using letters, numbers, -, _, or /.',
    };
  }
  return { valid: true, normalized: cleaned };
}

export function normalizeLicenseCode(rawCode: string): string {
  return String(rawCode ?? '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');
}

export function validateLicenseCodeFormat(rawCode: string): string | null {
  const normalized = normalizeLicenseCode(rawCode);
  if (!LICENSE_CODE_REGEX.test(normalized)) {
    return 'Licence code must match format PHM-XXXX-XXXX-XXXX.';
  }
  return null;
}

export function maskLicenseCode(rawCode: string): string {
  const normalized = normalizeLicenseCode(rawCode);
  const parts = normalized.split('-');
  const last = parts[parts.length - 1] || '****';
  return `PHM-****-****-${last.slice(-4)}`;
}

/**
 * Computes the next expiry timestamp in ms (transaction-safe accumulation):
 * - Preserves ANY remaining unexpired time from an active licence OR active free trial.
 * - Never resets, deletes, or shortens remaining paid/trial time.
 * - Expired / trial_expired / none starts fresh from nowMs.
 */
export function calculateNextExpiryMs(params: {
  nowMs: number;
  currentStatus: SubscriptionStatus;
  currentExpiresAtMs: number | null;
  durationDays?: number;
  durationMs?: number;
}): number {
  const addedMs =
    typeof params.durationMs === 'number' && Number.isFinite(params.durationMs) && params.durationMs > 0
      ? Math.floor(params.durationMs)
      : Math.max(1, Math.floor(params.durationDays ?? 1)) * DAY_MS;

  const hasRemainingUnexpiredTime =
    (params.currentStatus === 'active' || params.currentStatus === 'trial_active') &&
    typeof params.currentExpiresAtMs === 'number' &&
    Number.isFinite(params.currentExpiresAtMs) &&
    params.currentExpiresAtMs > params.nowMs;

  const baseMs = hasRemainingUnexpiredTime ? params.currentExpiresAtMs! : params.nowMs;
  return baseMs + addedMs;
}

export function isSubscriptionExpired(
  sub:
    | Pick<CustomerSubscription, 'status' | 'expiresAt' | 'trialExpiresAt' | 'isLifetime'>
    | null
    | undefined,
  nowMs: number
): boolean {
  if (!sub) return false;
  if (sub.isLifetime && sub.status === 'active') return false;
  if (sub.status === 'active' && sub.expiresAt) {
    const expiresMs = Date.parse(sub.expiresAt);
    return Number.isFinite(expiresMs) && expiresMs <= nowMs;
  }
  if (sub.status === 'trial_active' && (sub.trialExpiresAt || sub.expiresAt)) {
    const expiresMs = Date.parse((sub.trialExpiresAt || sub.expiresAt)!);
    return Number.isFinite(expiresMs) && expiresMs <= nowMs;
  }
  return false;
}

export function formatRemainingTime(expiresAtIso: string | null, nowMs: number): string {
  if (!expiresAtIso) return '—';
  const expiresMs = Date.parse(expiresAtIso);
  if (!Number.isFinite(expiresMs)) return '—';
  const diff = expiresMs - nowMs;
  if (diff <= 0) return 'Expired';
  const totalSeconds = Math.floor(diff / 1000);
  const days = Math.floor(totalSeconds / 86_400);
  const hours = Math.floor((totalSeconds % 86_400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (days > 0) return `${days}d ${hours}h ${minutes}m remaining`;
  if (hours > 0) return `${hours}h ${minutes}m remaining`;
  if (minutes > 0) return `${minutes}m ${String(seconds).padStart(2, '0')}s remaining`;
  return `${seconds}s remaining`;
}

export function formatCountdownMMSS(expiresAtIso: string | null, nowMs: number): string {
  if (!expiresAtIso) return '00:00';
  const expiresMs = Date.parse(expiresAtIso);
  if (!Number.isFinite(expiresMs)) return '00:00';
  const diff = Math.max(0, expiresMs - nowMs);
  const totalSeconds = Math.floor(diff / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export function getSubscriptionStatusLabel(status: SubscriptionStatus): string {
  switch (status) {
    case 'active':
      return 'Active Licence';
    case 'trial_active':
      return 'Free Trial Active';
    case 'trial_expired':
      return 'Trial Expired';
    case 'pending_payment':
      return 'Pending Payment';
    case 'expired':
      return 'Expired';
    case 'suspended':
      return 'Suspended';
    default:
      return 'No Licence';
  }
}

export function hasActiveAccessStatus(
  sub:
    | Pick<CustomerSubscription, 'status' | 'expiresAt' | 'trialExpiresAt' | 'isLifetime'>
    | null
    | undefined,
  nowMs: number
): boolean {
  if (!sub) return false;
  if (sub.isLifetime && sub.status === 'active') return true;
  if (sub.status === 'active' && sub.expiresAt) {
    return Date.parse(sub.expiresAt) > nowMs;
  }
  if (sub.status === 'trial_active' && (sub.trialExpiresAt || sub.expiresAt)) {
    return Date.parse((sub.trialExpiresAt || sub.expiresAt)!) > nowMs;
  }
  return false;
}

export interface PaymentSubmissionInput {
  planId: string;
  senderAccountName: string;
  senderBank: string;
  amountTransferred: number | string;
  transactionReference: string;
  paymentDate: string;
}

export function validatePaymentSubmissionInput(input: PaymentSubmissionInput):
  | {
      valid: true;
      data: {
        planId: string;
        senderAccountName: string;
        senderBank: string;
        amountTransferred: number;
        transactionReference: string;
        paymentDate: string;
      };
    }
  | { valid: false; error: string } {
  const planId = String(input.planId ?? '').trim();
  if (!PLAN_ID_REGEX.test(planId)) {
    return { valid: false, error: 'Select a valid subscription plan.' };
  }

  const senderAccountName = String(input.senderAccountName ?? '').trim().replace(/\s+/g, ' ');
  if (senderAccountName.length < 2 || senderAccountName.length > 120) {
    return { valid: false, error: "Enter the sender's account name (2–120 characters)." };
  }

  const senderBank = String(input.senderBank ?? '').trim().replace(/\s+/g, ' ');
  if (senderBank.length < 2 || senderBank.length > 100) {
    return { valid: false, error: "Enter the sender's bank name (2–100 characters)." };
  }

  const amount = Number(input.amountTransferred);
  if (!Number.isFinite(amount) || amount <= 0 || amount > 100_000_000) {
    return { valid: false, error: 'Enter a valid transfer amount greater than 0.' };
  }

  const refCheck = normalizeTransactionReference(input.transactionReference);
  if (!refCheck.valid) {
    return { valid: false, error: refCheck.error };
  }

  const paymentDate = String(input.paymentDate ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(paymentDate) || Number.isNaN(Date.parse(paymentDate))) {
    return { valid: false, error: 'Enter a valid payment date (YYYY-MM-DD).' };
  }

  return {
    valid: true,
    data: {
      planId,
      senderAccountName,
      senderBank,
      amountTransferred: Math.round(amount * 100) / 100,
      transactionReference: refCheck.normalized,
      paymentDate,
    },
  };
}

export interface PlanInput {
  id?: string;
  name?: string;
  price: number | null;
  currency?: string;
  durationDays: number;
  description?: string;
  features?: string[] | string;
  active?: boolean;
  sortOrder?: number;
}

export function validatePlanInput(input: PlanInput):
  | { valid: true; data: Omit<SubscriptionPlan, 'updatedAt'> }
  | { valid: false; error: string } {
  const rawPrice = input.price;
  if (rawPrice === null || rawPrice === undefined || String(rawPrice).trim() === '') {
    return { valid: false, error: 'Enter the amount in Naira (numbers only).' };
  }
  const parsedPrice = Number(rawPrice);
  if (!Number.isFinite(parsedPrice) || parsedPrice <= 0 || parsedPrice > 100_000_000) {
    return { valid: false, error: 'Amount must be a number greater than 0.' };
  }
  const price = Math.round(parsedPrice);

  const parsedDays = Number(input.durationDays);
  if (!Number.isFinite(parsedDays) || !Number.isInteger(parsedDays) || parsedDays < 1 || parsedDays > 3650) {
    return { valid: false, error: 'Days must be a whole number between 1 and 3650.' };
  }
  const durationDays = parsedDays;

  const auto = autoGeneratePlanDetails(price, durationDays);

  const rawId = String(input.id ?? '').trim();
  const id = rawId || buildAutoPlanId(price, durationDays);
  if (!PLAN_ID_REGEX.test(id)) {
    return { valid: false, error: 'Invalid plan ID.' };
  }

  const rawName = String(input.name ?? '').trim();
  const name = rawName.length >= 2 ? rawName.slice(0, 80) : auto.name;

  const currency = 'NGN';
  const rawDesc = String(input.description ?? '').trim();
  const description = rawDesc ? rawDesc.slice(0, 300) : auto.description;

  const parsedFeatures = Array.isArray(input.features)
    ? input.features.map((f) => String(f).trim()).filter(Boolean).slice(0, 15)
    : String(input.features ?? '')
        .split(/[\n,]/)
        .map((f) => f.trim())
        .filter(Boolean)
        .slice(0, 15);
  const features = parsedFeatures.length > 0 ? parsedFeatures : auto.features;

  return {
    valid: true,
    data: {
      id,
      name,
      price,
      currency,
      durationDays,
      description,
      features,
      active: input.active === undefined ? true : Boolean(input.active),
      sortOrder: Math.max(0, Math.floor(Number(input.sortOrder) || price)),
    },
  };
}

export interface PaymentOrderSubmitInput {
  senderAccountName: string;
  senderName?: string;
  senderBank?: string;
  transactionReference?: string;
}

export function validatePaymentOrderSubmitInput(input: PaymentOrderSubmitInput):
  | {
      valid: true;
      data: {
        senderAccountName: string;
        senderName: string;
        senderBank: string | null;
        transactionReference: string | null;
      };
    }
  | { valid: false; error: string } {
  const senderAccountName = String(input.senderAccountName ?? '').trim().replace(/\s+/g, ' ');
  if (senderAccountName.length < 2 || senderAccountName.length > 120) {
    return {
      valid: false,
      error: 'Enter the name registered on the sending bank account (2–120 characters).',
    };
  }
  const rawBank = String(input.senderBank ?? '').trim().replace(/\s+/g, ' ');
  if (rawBank.length > 0 && (rawBank.length < 2 || rawBank.length > 100)) {
    return { valid: false, error: "Enter the sender's bank name (2–100 characters)." };
  }
  const rawSenderName = String(input.senderName ?? '').trim().replace(/\s+/g, ' ');
  const senderName = rawSenderName || rawBank || senderAccountName;
  if (senderName.length < 2 || senderName.length > 120) {
    return { valid: false, error: "Enter the sender's name or bank (2–120 characters)." };
  }
  const rawRef = String(input.transactionReference ?? '').trim();
  let transactionReference: string | null = null;
  if (rawRef.length > 0) {
    const check = normalizeTransactionReference(rawRef);
    if (!check.valid) return { valid: false, error: check.error };
    transactionReference = check.normalized;
  }
  return {
    valid: true,
    data: {
      senderAccountName,
      senderName,
      senderBank: rawBank || null,
      transactionReference,
    },
  };
}

/**
 * Recomputes a customer's real subscription status from server timestamps on reinstatement
 * without resetting, extending, or freezing any licence countdown.
 */
export function resolveReinstatedSubscriptionStatus(
  sub: Pick<
    CustomerSubscription,
    'planId' | 'expiresAt' | 'trialUsed' | 'trialExpiresAt' | 'isLifetime'
  >,
  nowMs: number
): SubscriptionStatus {
  if (sub.isLifetime) return 'active';
  if (sub.expiresAt) {
    const expMs = Date.parse(sub.expiresAt);
    if (Number.isFinite(expMs)) {
      if (expMs > nowMs) {
        return sub.planId === 'free_trial_30m' ? 'trial_active' : 'active';
      }
      return sub.planId === 'free_trial_30m' ? 'trial_expired' : 'expired';
    }
  }
  if (sub.trialExpiresAt) {
    const trialExpMs = Date.parse(sub.trialExpiresAt);
    if (Number.isFinite(trialExpMs)) {
      return trialExpMs > nowMs ? 'trial_active' : 'trial_expired';
    }
  }
  return sub.trialUsed ? 'expired' : 'none';
}

export function validateBankDetailsInput(input: Partial<BankPaymentDetails>):
  | { valid: true; data: Omit<BankPaymentDetails, 'updatedAt'> }
  | { valid: false; error: string } {
  const bankName = String(input.bankName ?? '').trim().slice(0, 120);
  const accountName = String(input.accountName ?? '').trim().slice(0, 120);
  const accountNumber = String(input.accountNumber ?? '').trim().slice(0, 40);
  const instructions = String(input.instructions ?? '').trim().slice(0, 500);
  const whatsappSupportNumber = String(input.whatsappSupportNumber ?? '').trim().slice(0, 32);
  const manualPaymentInstructions = String(input.manualPaymentInstructions ?? '')
    .trim()
    .slice(0, 500);

  if (bankName.length < 2 || accountName.length < 2 || accountNumber.length < 4) {
    return {
      valid: false,
      error: 'OPay bank/account label, account name, and account number are all required.',
    };
  }

  return {
    valid: true,
    data: {
      configured: true,
      bankName,
      accountName,
      accountNumber,
      instructions,
      whatsappSupportNumber,
      manualPaymentInstructions,
    },
  };
}
