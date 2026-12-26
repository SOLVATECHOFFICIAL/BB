import crypto from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';

export type AffiliateSyncStatus = 'none' | 'pending' | 'synced';
export type AffiliateSourceType = 'opay_order' | 'bank_transfer' | 'paid_license_key';

export interface RedemptionPricingSnapshot {
  basePriceMinor: number;
  discountPercent: number;
  eligibleAmountMinor: number;
  currency: string;
  pricingSource: string;
  computedAtIso: string;
  needsManualReview?: boolean;
  seasonEnabled?: boolean;
  serverTimezone?: string;
}

export interface AffiliatePurchaseEventPayload {
  eventId: string;
  sourceType: AffiliateSourceType;
  sourceId: string;
  customerUid: string;
  planId: string;
  planName: string;
  currency: string;
  saleType?: 'paid' | 'free' | null;
  isLifetime?: boolean;
  isCustomDuration?: boolean;
  licenseCodePrefix?: string | null;
  expectedAmountMinor?: number | null;
  originalAmountMinor?: number | null;
  discountPercent?: number | null;
  redemptionPricing?: RedemptionPricingSnapshot | null;
  orderPaymentIdentifier?: string | null;
  transactionReferenceHash?: string | null;
  sourceOccurredAtIso: string;
  metadata?: Record<string, unknown>;
}

export interface AffiliateAckItem {
  eventId: string;
  sourceType: AffiliateSourceType;
  sourceId: string;
}

export interface AffiliateClientConfig {
  baseUrl: string;
  outboundSecret: string;
  inboundSecret: string;
  hashSalt: string;
}

const ORDER_PID_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const HMAC_MAX_SKEW_MS = 5 * 60_000;
const NONCE_TTL_MS = 10 * 60_000;
const LIFETIME_PLAN_ID = 'lifetime_unlimited';
const DEFAULT_TIMEOUT_MS = 5_000;
const DEFAULT_MAX_RETRIES = 2;

export function getAffiliateClientConfig(): AffiliateClientConfig {
  const baseUrl = String(process.env.AFFILIATE_API_BASE_URL ?? '').trim().replace(/\/+$/, '');
  const outboundSecret = String(process.env.AFFILIATE_INTERNAL_SECRET ?? '').trim();
  const inboundSecret = String(process.env.PHANTOM_INTERNAL_SECRET ?? '').trim();
  const hashSalt = String(process.env.AFFILIATE_HASH_SALT ?? process.env.HASH_SALT ?? '').trim();
  return { baseUrl, outboundSecret, inboundSecret, hashSalt };
}

export interface InProcessAffiliateHandler {
  reserveReferral(params: {
    confirmationToken: string;
    email: string;
    phone: string;
  }): Promise<{ ok: true; reservationId: string } | { ok: false; status: number; error: string }>;
  finalizeReferral(params: {
    reservationId: string;
    customerUid: string;
    email: string;
    phone: string;
    finalizedVia: 'inline' | 'client_retry';
  }): Promise<boolean>;
  releaseReferral(params: { reservationId: string; reason: string }): Promise<void>;
  processPurchase(
    event: AffiliatePurchaseEventPayload
  ): Promise<{ ok: boolean; ackEventId?: string; error?: string | null }>;
  checkCanDeleteCustomer?(
    uid: string
  ): Promise<{ ok: true } | { ok: false; reason: string }>;
  purgeDeletedCustomer?(params: {
    uid: string;
    email?: string | null;
    phone?: string | null;
    actorUid: string;
  }): Promise<{ deletedTotal: number }>;
  notifyPaidLicenseRevoked?(params: {
    customerUid: string;
    revokedCodeHashes: string[];
    actorUid: string;
    note?: string | null;
  }): Promise<void>;
}

let inProcessAffiliateHandler: InProcessAffiliateHandler | null = null;

export function registerInProcessAffiliateHandler(
  handler: InProcessAffiliateHandler | null
): void {
  inProcessAffiliateHandler = handler;
}

export function hasInProcessAffiliateHandler(): boolean {
  return inProcessAffiliateHandler !== null;
}

export async function checkAffiliateAllowsCustomerDeletion(
  uid: string
): Promise<{ ok: true } | { ok: false; reason: string }> {
  if (!inProcessAffiliateHandler?.checkCanDeleteCustomer) {
    return { ok: true };
  }
  return inProcessAffiliateHandler.checkCanDeleteCustomer(uid);
}

export async function purgeDeletedCustomerFromAffiliate(params: {
  uid: string;
  email?: string | null;
  phone?: string | null;
  actorUid: string;
}): Promise<{ deletedTotal: number }> {
  if (!inProcessAffiliateHandler?.purgeDeletedCustomer) {
    return { deletedTotal: 0 };
  }
  return inProcessAffiliateHandler.purgeDeletedCustomer(params);
}

export async function notifyAffiliatePaidLicensesRevoked(params: {
  customerUid: string;
  revokedCodeHashes: string[];
  actorUid: string;
  note?: string | null;
}): Promise<void> {
  if (!inProcessAffiliateHandler?.notifyPaidLicenseRevoked || params.revokedCodeHashes.length === 0) {
    return;
  }
  await inProcessAffiliateHandler.notifyPaidLicenseRevoked(params);
}

export function isAffiliateApiConfigured(cfg = getAffiliateClientConfig()): boolean {
  return Boolean(cfg.baseUrl && cfg.outboundSecret.length >= 16);
}

export function isAffiliateDispatchAvailable(cfg = getAffiliateClientConfig()): boolean {
  return inProcessAffiliateHandler !== null || isAffiliateApiConfigured(cfg);
}

export function sha256Hex(raw: string): string {
  return crypto.createHash('sha256').update(raw, 'utf8').digest('hex');
}

export function saltedAffiliateHash(raw: string | null | undefined, salt: string): string | null {
  const normalized = String(raw ?? '').trim().toLowerCase();
  if (!normalized || !salt) return null;
  return crypto.createHmac('sha256', salt).update(normalized, 'utf8').digest('hex');
}

export function hashAffiliateEmail(email: string | null | undefined, salt: string): string | null {
  return saltedAffiliateHash(email, salt);
}

export function hashAffiliatePhone(phone: string | null | undefined, salt: string): string | null {
  const clean = String(phone ?? '').replace(/[^\d+]/g, '');
  if (!clean) return null;
  return saltedAffiliateHash(clean, salt);
}

/**
 * Generates a unique 10-character uppercase alphanumeric customer-facing payment identifier
 * (separate from bank/provider transaction references). Excludes ambiguous 0/O/1/I.
 */
export function generateOrderPaymentIdentifier(): string {
  const bytes = crypto.randomBytes(10);
  let out = '';
  for (let i = 0; i < 10; i += 1) {
    out += ORDER_PID_ALPHABET[bytes[i] % ORDER_PID_ALPHABET.length];
  }
  return out;
}

/**
 * Namespaced lock key inside existing `paymentReferences` collection (`fs_payment_references`
 * post-swap) so order payment identifiers never collide with bank/provider references and
 * never create a new Firestore collection.
 */
export function buildOrderPaymentIdentifierLockKey(paymentIdentifier: string): string {
  const clean = String(paymentIdentifier ?? '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  return `ordpid_${sha256Hex(clean)}`;
}

export function toMinorUnits(amountMajor: unknown): number | null {
  if (typeof amountMajor !== 'number' || !Number.isFinite(amountMajor) || amountMajor <= 0) {
    return null;
  }
  const minor = Math.round(amountMajor * 100);
  return Number.isSafeInteger(minor) && minor > 0 ? minor : null;
}

export function toIsoOrNow(raw: unknown, fallbackIso = new Date().toISOString()): string {
  if (typeof raw === 'string' && raw.trim()) {
    const ms = Date.parse(raw);
    if (Number.isFinite(ms)) return new Date(ms).toISOString();
  }
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return new Date(raw).toISOString();
  }
  if (raw && typeof raw === 'object' && 'toDate' in raw && typeof (raw as { toDate: () => Date }).toDate === 'function') {
    try {
      return (raw as { toDate: () => Date }).toDate().toISOString();
    } catch {
      return fallbackIso;
    }
  }
  return fallbackIso;
}

export function buildAffiliateHmacCanonical(params: {
  method: string;
  path: string;
  timestamp: string;
  nonce: string;
  rawBody: string;
}): string {
  return [
    params.method.toUpperCase(),
    params.path,
    params.timestamp,
    params.nonce,
    sha256Hex(params.rawBody),
  ].join('\n');
}

export function buildAffiliateHmacHeaders(params: {
  secret: string;
  method: string;
  path: string;
  rawBody: string;
  nowMs?: number;
}): Record<string, string> {
  const timestamp = String(params.nowMs ?? Date.now());
  const nonce = crypto.randomBytes(16).toString('hex');
  const signature = crypto
    .createHmac('sha256', params.secret)
    .update(
      buildAffiliateHmacCanonical({
        method: params.method,
        path: params.path,
        timestamp,
        nonce,
        rawBody: params.rawBody,
      }),
      'utf8'
    )
    .digest('hex');

  return {
    'X-Phantom-Timestamp': timestamp,
    'X-Phantom-Nonce': nonce,
    'X-Phantom-Signature': signature,
  };
}

function timingSafeHexEqual(expectedHex: string, actualHex: string): boolean {
  if (!expectedHex || !actualHex || expectedHex.length !== actualHex.length) return false;
  const a = Buffer.from(expectedHex, 'utf8');
  const b = Buffer.from(actualHex, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export class PhantomNonceCache {
  private readonly entries = new Map<string, number>();

  hasOrRecord(nonce: string, nowMs = Date.now()): boolean {
    for (const [k, exp] of this.entries) {
      if (exp <= nowMs) this.entries.delete(k);
      else break;
    }
    if (this.entries.has(nonce)) return true;
    if (this.entries.size >= 10_000) {
      const oldest = this.entries.keys().next().value;
      if (oldest) this.entries.delete(oldest);
    }
    this.entries.set(nonce, nowMs + NONCE_TTL_MS);
    return false;
  }
}

export function verifyPhantomInboundHmac(params: {
  secret: string;
  method: string;
  path: string;
  timestamp: string;
  nonce: string;
  signature: string;
  rawBody: string;
  nonceCache: PhantomNonceCache;
  nowMs?: number;
}): { valid: true } | { valid: false; reason: string } {
  if (!params.secret || params.secret.length < 16) {
    return { valid: false, reason: 'Inbound affiliate secret is not configured.' };
  }
  const nowMs = params.nowMs ?? Date.now();
  if (!params.timestamp || !params.nonce || !params.signature) {
    return { valid: false, reason: 'Missing HMAC headers.' };
  }
  if (!/^\d{10,16}$/.test(params.timestamp)) {
    return { valid: false, reason: 'Malformed timestamp header.' };
  }
  if (!/^[a-zA-Z0-9_-]{16,128}$/.test(params.nonce)) {
    return { valid: false, reason: 'Malformed nonce header.' };
  }
  if (!/^[a-fA-F0-9]{64}$/.test(params.signature)) {
    return { valid: false, reason: 'Malformed signature header.' };
  }
  const tsMs = Number(params.timestamp);
  if (!Number.isFinite(tsMs) || Math.abs(nowMs - tsMs) > HMAC_MAX_SKEW_MS) {
    return { valid: false, reason: 'Request timestamp outside allowed clock skew.' };
  }
  const expected = crypto
    .createHmac('sha256', params.secret)
    .update(
      buildAffiliateHmacCanonical({
        method: params.method,
        path: params.path,
        timestamp: params.timestamp,
        nonce: params.nonce,
        rawBody: params.rawBody,
      }),
      'utf8'
    )
    .digest('hex');

  if (!timingSafeHexEqual(expected, params.signature.toLowerCase())) {
    return { valid: false, reason: 'Invalid HMAC signature.' };
  }
  if (params.nonceCache.hasOrRecord(params.nonce, nowMs)) {
    return { valid: false, reason: 'Replay nonce detected.' };
  }
  return { valid: true };
}

export function isEligibleOrderForAffiliate(data: Record<string, unknown>): boolean {
  const planId = String(data.planId ?? '').trim();
  const isExplicitZeroDuration =
    data.planDurationDays === 0 || (typeof data.planDurationDays === 'string' && data.planDurationDays.trim() === '0');
  if (planId === LIFETIME_PLAN_ID || data.isLifetime === true || isExplicitZeroDuration) return false;
  return toMinorUnits(data.expectedAmount) !== null;
}

export function isEligiblePaymentSubmissionForAffiliate(data: Record<string, unknown>): boolean {
  const planId = String(data.planId ?? '').trim();
  const isExplicitZeroDuration =
    data.planDurationDays === 0 || (typeof data.planDurationDays === 'string' && data.planDurationDays.trim() === '0');
  if (planId === LIFETIME_PLAN_ID || data.isLifetime === true || isExplicitZeroDuration) return false;
  return toMinorUnits(data.expectedAmount) !== null;
}

export function isCommissionablePaidLicenseCode(
  codeData: Record<string, unknown>,
  normalizedCode?: string
): boolean {
  const saleType = String(codeData.saleType ?? '').trim().toLowerCase();
  if (saleType !== 'paid') return false;
  const planId = String(codeData.planId ?? '').trim();
  if (planId === LIFETIME_PLAN_ID || Boolean(codeData.isLifetime)) return false;
  if (Boolean(codeData.isCustomDuration)) return false;
  const prefix = String(codeData.licenseCodePrefix ?? '').trim().toUpperCase();
  if (prefix === 'FREE' || prefix.startsWith('FREE-')) return false;
  const norm = String(normalizedCode ?? codeData.maskedCode ?? '').trim().toUpperCase();
  if (norm.startsWith('FREE-')) return false;
  return true;
}

export function buildPurchaseEventFromOrder(
  orderId: string,
  data: Record<string, unknown>
): AffiliatePurchaseEventPayload | null {
  if (!isEligibleOrderForAffiliate(data)) return null;
  const uid = String(data.uid ?? '').trim();
  if (!uid) return null;
  const expectedAmountMinor = toMinorUnits(data.expectedAmount);
  if (!expectedAmountMinor) return null;
  const originalAmountMinor = toMinorUnits(data.originalAmount) ?? expectedAmountMinor;
  const discountPercent =
    typeof data.discountPercent === 'number' && Number.isFinite(data.discountPercent)
      ? Math.max(0, Math.min(90, Math.round(data.discountPercent)))
      : 0;
  const refHashRaw = typeof data.referenceHash === 'string' ? data.referenceHash.trim().toLowerCase() : '';
  const paymentIdentifier =
    typeof data.paymentIdentifier === 'string' && /^[A-Z0-9]{10}$/.test(data.paymentIdentifier.trim().toUpperCase())
      ? data.paymentIdentifier.trim().toUpperCase()
      : null;

  return {
    eventId: `evt_opay_order_${orderId}`,
    sourceType: 'opay_order',
    sourceId: orderId,
    customerUid: uid,
    planId: String(data.planId ?? ''),
    planName: String(data.planName ?? data.planId ?? ''),
    currency: String(data.currency ?? 'NGN').trim().toUpperCase() || 'NGN',
    isLifetime: false,
    expectedAmountMinor,
    originalAmountMinor,
    discountPercent,
    orderPaymentIdentifier: paymentIdentifier,
    transactionReferenceHash: /^[a-f0-9]{64}$/.test(refHashRaw) ? refHashRaw : null,
    sourceOccurredAtIso: toIsoOrNow(data.createdAt),
    metadata: {
      promoLabel: typeof data.promoLabel === 'string' ? data.promoLabel : null,
      approvedAtIso: toIsoOrNow(data.reviewedAt),
    },
  };
}

export function buildPurchaseEventFromPaymentSubmission(
  paymentId: string,
  data: Record<string, unknown>
): AffiliatePurchaseEventPayload | null {
  if (!isEligiblePaymentSubmissionForAffiliate(data)) return null;
  const uid = String(data.uid ?? '').trim();
  if (!uid) return null;
  // Strictly server-calculated expectedAmount saved at submission — never customer-typed amountTransferred.
  const expectedAmountMinor = toMinorUnits(data.expectedAmount);
  if (!expectedAmountMinor) return null;
  const originalAmountMinor = toMinorUnits(data.originalAmount) ?? expectedAmountMinor;
  const discountPercent =
    typeof data.discountPercent === 'number' && Number.isFinite(data.discountPercent)
      ? Math.max(0, Math.min(90, Math.round(data.discountPercent)))
      : 0;
  const refHashRaw = typeof data.referenceHash === 'string' ? data.referenceHash.trim().toLowerCase() : '';

  return {
    eventId: `evt_bank_transfer_${paymentId}`,
    sourceType: 'bank_transfer',
    sourceId: paymentId,
    customerUid: uid,
    planId: String(data.planId ?? ''),
    planName: String(data.planName ?? data.planId ?? ''),
    currency: String(data.currency ?? 'NGN').trim().toUpperCase() || 'NGN',
    isLifetime: false,
    expectedAmountMinor,
    originalAmountMinor,
    discountPercent,
    transactionReferenceHash: /^[a-f0-9]{64}$/.test(refHashRaw) ? refHashRaw : null,
    sourceOccurredAtIso: toIsoOrNow(data.createdAt),
    metadata: {
      approvedAtIso: toIsoOrNow(data.reviewedAt),
    },
  };
}

export function buildPurchaseEventFromLicenseCode(
  codeHash: string,
  data: Record<string, unknown>
): AffiliatePurchaseEventPayload | null {
  if (!isCommissionablePaidLicenseCode(data)) return null;
  const redeemedBy = String(data.redeemedBy ?? '').trim();
  if (!redeemedBy) return null;
  const snapRaw = data.redemptionPricing as Record<string, unknown> | undefined;
  const snapshot: RedemptionPricingSnapshot | null = snapRaw
    ? {
        basePriceMinor: Math.max(0, Math.round(Number(snapRaw.basePriceMinor) || 0)),
        discountPercent: Math.max(0, Math.min(90, Math.round(Number(snapRaw.discountPercent) || 0))),
        eligibleAmountMinor: Math.max(0, Math.round(Number(snapRaw.eligibleAmountMinor) || 0)),
        currency: String(snapRaw.currency ?? 'NGN').trim().toUpperCase() || 'NGN',
        pricingSource: String(snapRaw.pricingSource ?? 'redemption_snapshot'),
        computedAtIso: toIsoOrNow(snapRaw.computedAtIso),
        needsManualReview: Boolean(snapRaw.needsManualReview),
        seasonEnabled: typeof snapRaw.seasonEnabled === 'boolean' ? snapRaw.seasonEnabled : undefined,
        serverTimezone: typeof snapRaw.serverTimezone === 'string' ? snapRaw.serverTimezone : undefined,
      }
    : null;

  return {
    eventId: `evt_paid_license_key_${codeHash}`,
    sourceType: 'paid_license_key',
    sourceId: codeHash,
    customerUid: redeemedBy,
    planId: String(data.planId ?? ''),
    planName: String(data.planName ?? data.planId ?? ''),
    currency: snapshot?.currency || 'NGN',
    saleType: 'paid',
    isLifetime: false,
    isCustomDuration: false,
    licenseCodePrefix: String(data.licenseCodePrefix ?? '').trim().toUpperCase(),
    // Manual PAID keys never carry a bank/provider transaction reference.
    transactionReferenceHash: null,
    redemptionPricing: snapshot,
    sourceOccurredAtIso: snapshot?.computedAtIso ?? toIsoOrNow(data.redeemedAt),
    metadata: {
      maskedCode: typeof data.maskedCode === 'string' ? data.maskedCode : null,
    },
  };
}

export interface SignedPostResult<T = Record<string, unknown>> {
  ok: boolean;
  status: number;
  data: T | null;
  error: string | null;
}

export async function signedAffiliatePost<T = Record<string, unknown>>(
  path: string,
  body: unknown,
  options?: {
    config?: AffiliateClientConfig;
    timeoutMs?: number;
    maxRetries?: number;
    fetchImpl?: typeof fetch;
  }
): Promise<SignedPostResult<T>> {
  const cfg = options?.config ?? getAffiliateClientConfig();
  if (!isAffiliateApiConfigured(cfg)) {
    return {
      ok: false,
      status: 0,
      data: null,
      error: 'Affiliate API is not configured.',
    };
  }
  const fetchFn = options?.fetchImpl ?? fetch;
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxRetries = options?.maxRetries ?? DEFAULT_MAX_RETRIES;
  const rawBody = JSON.stringify(body);
  const url = `${cfg.baseUrl}${path}`;

  let lastError = 'Affiliate API request failed.';
  let lastStatus = 0;

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetchFn(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...buildAffiliateHmacHeaders({
            secret: cfg.outboundSecret,
            method: 'POST',
            path,
            rawBody,
          }),
        },
        body: rawBody,
        signal: controller.signal,
      });
      lastStatus = res.status;
      if (res.ok) {
        const parsed = (await res.json().catch(() => null)) as T | null;
        return { ok: true, status: res.status, data: parsed, error: null };
      }
      // Do not retry deterministic 4xx errors.
      if (res.status >= 400 && res.status < 500) {
        const text = await res.text().catch(() => '');
        return {
          ok: false,
          status: res.status,
          data: null,
          error: text.slice(0, 300) || `Affiliate API returned HTTP ${res.status}`,
        };
      }
      lastError = `Affiliate API returned HTTP ${res.status}`;
    } catch (err) {
      lastError = err instanceof Error ? err.message : 'Network error calling Affiliate API';
    } finally {
      clearTimeout(timer);
    }

    if (attempt < maxRetries) {
      await new Promise((r) => setTimeout(r, 150 * (attempt + 1)));
    }
  }

  return { ok: false, status: lastStatus, data: null, error: lastError };
}

export async function reserveReferralWithAffiliate(params: {
  confirmationToken: string;
  email: string;
  phone: string;
  config?: AffiliateClientConfig;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: true; reservationId: string } | { ok: false; status: number; error: string }> {
  if (inProcessAffiliateHandler && !optionsProvided(params)) {
    return inProcessAffiliateHandler.reserveReferral({
      confirmationToken: params.confirmationToken,
      email: params.email,
      phone: params.phone,
    });
  }
  const res = await signedAffiliatePost<{ reservationId?: string }>(
    '/internal/attributions/reserve',
    {
      confirmationToken: params.confirmationToken,
      email: params.email,
      phone: params.phone,
    },
    { config: params.config, fetchImpl: params.fetchImpl, maxRetries: 1, timeoutMs: 4_000 }
  );
  if (!res.ok || !res.data?.reservationId) {
    return {
      ok: false,
      status: res.status,
      error: res.error || 'Could not reserve referral attribution.',
    };
  }
  return { ok: true, reservationId: res.data.reservationId };
}

function optionsProvided(opts?: { config?: AffiliateClientConfig; fetchImpl?: typeof fetch }): boolean {
  return Boolean(opts?.config || opts?.fetchImpl);
}

export async function finalizeReferralWithAffiliate(params: {
  reservationId: string;
  customerUid: string;
  email: string;
  phone: string;
  finalizedVia?: 'inline' | 'client_retry';
  config?: AffiliateClientConfig;
  fetchImpl?: typeof fetch;
}): Promise<boolean> {
  if (inProcessAffiliateHandler && !optionsProvided(params)) {
    return inProcessAffiliateHandler.finalizeReferral({
      reservationId: params.reservationId,
      customerUid: params.customerUid,
      email: params.email,
      phone: params.phone,
      finalizedVia: params.finalizedVia ?? 'inline',
    });
  }
  const res = await signedAffiliatePost(
    '/internal/attributions/finalize',
    {
      reservationId: params.reservationId,
      customerUid: params.customerUid,
      email: params.email,
      phone: params.phone,
      finalizedVia: params.finalizedVia ?? 'inline',
    },
    { config: params.config, fetchImpl: params.fetchImpl, maxRetries: 2, timeoutMs: 5_000 }
  );
  return res.ok;
}

export async function releaseReferralWithAffiliate(params: {
  reservationId: string;
  reason: string;
  config?: AffiliateClientConfig;
  fetchImpl?: typeof fetch;
}): Promise<void> {
  if (inProcessAffiliateHandler && !optionsProvided(params)) {
    await inProcessAffiliateHandler
      .releaseReferral({
        reservationId: params.reservationId,
        reason: params.reason,
      })
      .catch(() => undefined);
    return;
  }
  await signedAffiliatePost(
    '/internal/attributions/release',
    {
      reservationId: params.reservationId,
      reason: params.reason,
    },
    { config: params.config, fetchImpl: params.fetchImpl, maxRetries: 1, timeoutMs: 4_000 }
  ).catch(() => undefined);
}

export async function emitPurchaseEventAndAck(
  db: Firestore,
  event: AffiliatePurchaseEventPayload,
  options?: {
    config?: AffiliateClientConfig;
    fetchImpl?: typeof fetch;
    maxRetries?: number;
  }
): Promise<{ acked: boolean; error: string | null }> {
  let committed = false;
  let error: string | null = null;

  if (inProcessAffiliateHandler && !optionsProvided(options)) {
    try {
      const direct = await inProcessAffiliateHandler.processPurchase(event);
      committed = Boolean(direct.ok);
      error = committed ? null : direct.error || 'Affiliate module did not acknowledge event.';
    } catch (err) {
      committed = false;
      error = err instanceof Error ? err.message : 'Affiliate processing failed.';
    }
  } else {
    const res = await signedAffiliatePost<{ ok?: boolean; ackEventId?: string }>(
      '/internal/events/purchase',
      event,
      {
        config: options?.config,
        fetchImpl: options?.fetchImpl,
        maxRetries: options?.maxRetries ?? DEFAULT_MAX_RETRIES,
        timeoutMs: DEFAULT_TIMEOUT_MS,
      }
    );
    committed = Boolean(res.ok && res.data?.ok === true);
    error = committed ? null : res.error || 'Affiliate API did not acknowledge event.';
  }

  // Never mark synchronized unless Affiliate explicitly confirms durable commit ACK.
  if (!committed) {
    return { acked: false, error: error || 'Affiliate module did not acknowledge event.' };
  }

  const colName =
    event.sourceType === 'opay_order'
      ? 'paymentOrders'
      : event.sourceType === 'bank_transfer'
      ? 'paymentSubmissions'
      : 'licenseCodes';

  await db
    .collection(colName)
    .doc(event.sourceId)
    .update({
      affiliateSyncStatus: 'synced',
      affiliateSyncedAt: new Date().toISOString(),
    })
    .catch(() => undefined);

  return { acked: true, error: null };
}

export function emitPurchaseEventNonBlocking(
  db: Firestore,
  event: AffiliatePurchaseEventPayload | null
): void {
  if (!event) return;
  void emitPurchaseEventAndAck(db, event).catch((err) => {
    console.warn(
      `[affiliate-sync] async push deferred (${event.sourceType}:${event.sourceId}):`,
      err instanceof Error ? err.message : 'unknown'
    );
  });
}

export async function collectPendingAffiliatePurchaseEvents(
  db: Firestore,
  limit = 100
): Promise<AffiliatePurchaseEventPayload[]> {
  const safeLimit = Math.max(1, Math.min(200, Math.floor(limit)));
  const perChannel = Math.max(1, Math.ceil(safeLimit / 3));
  const [ordersSnap, paymentsSnap, licensesSnap] = await Promise.all([
    db.collection('paymentOrders').where('affiliateSyncStatus', '==', 'pending').limit(perChannel).get(),
    db.collection('paymentSubmissions').where('affiliateSyncStatus', '==', 'pending').limit(perChannel).get(),
    db.collection('licenseCodes').where('affiliateSyncStatus', '==', 'pending').limit(perChannel).get(),
  ]);

  const orderEvents: AffiliatePurchaseEventPayload[] = [];
  for (const doc of ordersSnap.docs) {
    const ev = buildPurchaseEventFromOrder(doc.id, doc.data() as Record<string, unknown>);
    if (ev) orderEvents.push(ev);
  }
  const paymentEvents: AffiliatePurchaseEventPayload[] = [];
  for (const doc of paymentsSnap.docs) {
    const ev = buildPurchaseEventFromPaymentSubmission(doc.id, doc.data() as Record<string, unknown>);
    if (ev) paymentEvents.push(ev);
  }
  const licenseEvents: AffiliatePurchaseEventPayload[] = [];
  for (const doc of licensesSnap.docs) {
    const ev = buildPurchaseEventFromLicenseCode(doc.id, doc.data() as Record<string, unknown>);
    if (ev) licenseEvents.push(ev);
  }

  // Round-robin interleave so a backlog in one channel never starves the other two.
  const events: AffiliatePurchaseEventPayload[] = [];
  const maxLen = Math.max(orderEvents.length, paymentEvents.length, licenseEvents.length);
  for (let i = 0; i < maxLen && events.length < safeLimit; i += 1) {
    if (i < orderEvents.length && events.length < safeLimit) events.push(orderEvents[i]);
    if (i < paymentEvents.length && events.length < safeLimit) events.push(paymentEvents[i]);
    if (i < licenseEvents.length && events.length < safeLimit) events.push(licenseEvents[i]);
  }
  return events;
}

export async function acknowledgeSyncedAffiliateEvents(
  db: Firestore,
  acks: AffiliateAckItem[]
): Promise<{ updated: number }> {
  let updated = 0;
  const nowIso = new Date().toISOString();
  for (const item of acks) {
    const sourceId = String(item?.sourceId ?? '').trim();
    const sourceType = item?.sourceType;
    if (!sourceId) continue;
    const colName =
      sourceType === 'opay_order'
        ? 'paymentOrders'
        : sourceType === 'bank_transfer'
        ? 'paymentSubmissions'
        : sourceType === 'paid_license_key'
        ? 'licenseCodes'
        : null;
    if (!colName) continue;

    try {
      const ref = db.collection(colName).doc(sourceId);
      const snap = await ref.get();
      if (!snap.exists) continue;
      await ref.update({
        affiliateSyncStatus: 'synced',
        affiliateSyncedAt: nowIso,
      });
      updated += 1;
    } catch {
      // Leave pending if write fails so reconciler retries cleanly.
    }
  }
  return { updated };
}

/**
 * ACK-gated pre-deletion check: ensures zero eligible `pending` purchase events for `uid`
 * can ever be lost when an admin deletes a customer account.
 */
export async function ensureCustomerAffiliateEventsAckedBeforeDelete(
  db: Firestore,
  uid: string,
  options?: { config?: AffiliateClientConfig; fetchImpl?: typeof fetch }
): Promise<{ ok: true; syncedCount: number } | { ok: false; pendingCount: number; reason: string }> {
  let ordersSnap;
  let paymentsSnap;
  let licensesSnap;
  try {
    [ordersSnap, paymentsSnap, licensesSnap] = await Promise.all([
      db.collection('paymentOrders').where('uid', '==', uid).get(),
      db.collection('paymentSubmissions').where('uid', '==', uid).get(),
      db.collection('licenseCodes').where('redeemedBy', '==', uid).get(),
    ]);
  } catch (err) {
    return {
      ok: false,
      pendingCount: -1,
      reason: `Cannot permanently delete customer yet: unable to verify pending affiliate purchase sync (${err instanceof Error ? err.message : 'database read error'}).`,
    };
  }

  const pendingEvents: AffiliatePurchaseEventPayload[] = [];
  for (const doc of ordersSnap?.docs ?? []) {
    const data = doc.data() as Record<string, unknown>;
    if (data.affiliateSyncStatus === 'pending') {
      const ev = buildPurchaseEventFromOrder(doc.id, data);
      if (ev) pendingEvents.push(ev);
    }
  }
  for (const doc of paymentsSnap?.docs ?? []) {
    const data = doc.data() as Record<string, unknown>;
    if (data.affiliateSyncStatus === 'pending') {
      const ev = buildPurchaseEventFromPaymentSubmission(doc.id, data);
      if (ev) pendingEvents.push(ev);
    }
  }
  for (const doc of licensesSnap?.docs ?? []) {
    const data = doc.data() as Record<string, unknown>;
    if (data.affiliateSyncStatus === 'pending') {
      const ev = buildPurchaseEventFromLicenseCode(doc.id, data);
      if (ev) pendingEvents.push(ev);
    }
  }

  if (pendingEvents.length === 0) {
    return { ok: true, syncedCount: 0 };
  }

  const cfg = options?.config ?? getAffiliateClientConfig();
  const useInProcess = inProcessAffiliateHandler !== null && !optionsProvided(options);
  if (!useInProcess && !isAffiliateApiConfigured(cfg)) {
    return {
      ok: false,
      pendingCount: pendingEvents.length,
      reason: `Cannot permanently delete customer yet: ${pendingEvents.length} qualifying purchase event(s) are pending affiliate sync and Affiliate processing is unavailable.`,
    };
  }

  let syncedCount = 0;
  for (const ev of pendingEvents) {
    const ack = await emitPurchaseEventAndAck(db, ev, {
      config: cfg,
      fetchImpl: options?.fetchImpl,
      maxRetries: 1,
    });
    if (!ack.acked) {
      return {
        ok: false,
        pendingCount: pendingEvents.length - syncedCount,
        reason: `Cannot permanently delete customer yet: ${pendingEvents.length - syncedCount} qualifying purchase event(s) could not be acknowledged by the Affiliate API.`,
      };
    }
    syncedCount += 1;
  }

  return { ok: true, syncedCount };
}
