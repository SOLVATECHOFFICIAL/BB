import { getApiBaseUrl } from './apiUrl';

export type AffiliateProfileStatus = 'pending' | 'active' | 'rejected';
export type WithdrawalStatus = 'pending' | 'processing' | 'paid' | 'rejected';
export type CommissionStatus = 'earned' | 'needs_manual_review';
export type PurchaseSourceType = 'opay_order' | 'bank_transfer' | 'paid_license_key';
export type AffiliateAdminRole = 'super_admin' | 'affiliate_manager' | 'affiliate_auditor';
export type LedgerEntryType =
  | 'commission_earned'
  | 'withdrawal_reserved'
  | 'withdrawal_paid'
  | 'withdrawal_released';

export interface PayoutBankDetails {
  bankName: string;
  bankCode: string;
  accountNumber: string;
  accountName: string;
  firstName?: string;
  secondName?: string;
  thirdName?: string | null;
  updatedAt: string;
}

export interface AffiliateProfile {
  _id: string;
  email: string;
  displayName: string;
  referralCode: string | null;
  status: AffiliateProfileStatus;
  withdrawalSuspended: boolean;
  suspensionReason: string | null;
  payoutBank: PayoutBankDetails | null;
  appliedAt: string;
  reviewedAt: string | null;
  reviewedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AffiliateStats {
  _id: string;
  totalEarnedMinor: number;
  availableBalanceMinor: number;
  reservedBalanceMinor: number;
  totalWithdrawnMinor: number;
  referredCustomersCount: number;
  paidConversionsCount: number;
  updatedAt: string | null;
}

export interface AffiliatePublicSettings {
  minWithdrawalMinor: number;
  withdrawalsEnabled: boolean;
  processingScheduleText: string;
  programOpen: boolean;
  commissionRateBps: number;
}

export interface AffiliateMeResponse {
  profile: AffiliateProfile | null;
  stats: AffiliateStats;
  settings: AffiliatePublicSettings;
  adminRole?: AffiliateAdminRole | null;
}

export interface AffiliateReferralItem {
  reference: string;
  attributedAt: string;
  converted: boolean;
}

export interface AffiliateCommissionItem {
  id: string;
  sourceType: PurchaseSourceType;
  planName: string;
  currency: string;
  eligibleAmountMinor: number;
  discountPercent: number;
  commissionRateBps: number;
  commissionAmountMinor: number;
  status: CommissionStatus;
  sourceOccurredAt: string;
  createdAt: string;
}

export interface AffiliateLedgerItem {
  id: string;
  entryType: LedgerEntryType;
  deltaAvailableMinor: number;
  deltaReservedMinor: number;
  deltaTotalEarnedMinor: number;
  deltaTotalWithdrawnMinor: number;
  balanceAfterAvailableMinor: number;
  balanceAfterReservedMinor: number;
  currency: string;
  refType: 'commission' | 'withdrawal';
  refId: string;
  note: string;
  createdAt: string;
}

export interface AffiliateWithdrawalItem {
  _id: string;
  affiliateUid: string;
  amountMinor: number;
  currency: string;
  payoutBankSnapshot: PayoutBankDetails;
  status: WithdrawalStatus;
  payoutReference: string | null;
  adminNote: string | null;
  requestedAt: string;
  reviewedBy: string | null;
  reviewedAt: string | null;
  paidAt: string | null;
  updatedAt: string;
}

export interface AdminAffiliateListItem extends AffiliateProfile {
  stats: AffiliateStats | null;
}

export interface AdminCommissionDoc {
  _id: string;
  eventId: string;
  idempotencyKey: string;
  sourceType: PurchaseSourceType;
  sourceId: string;
  customerUid: string;
  affiliateUid: string;
  planId: string;
  planName: string;
  currency: string;
  basePriceMinor: number;
  discountPercent: number;
  eligibleAmountMinor: number;
  commissionRateBps: number;
  commissionAmountMinor: number;
  orderPaymentIdentifier?: string;
  pricingSource: string;
  pricingTimestamp: string;
  sourceOccurredAt: string;
  status: CommissionStatus;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface AdminLedgerDoc {
  _id: string;
  affiliateUid: string;
  entryType: LedgerEntryType;
  deltaAvailableMinor: number;
  deltaReservedMinor: number;
  deltaTotalEarnedMinor: number;
  deltaTotalWithdrawnMinor: number;
  balanceAfterAvailableMinor: number;
  balanceAfterReservedMinor: number;
  currency: string;
  refType: 'commission' | 'withdrawal';
  refId: string;
  actorUid: string;
  note: string;
  createdAt: string;
}

export interface AdminOverviewResponse {
  affiliates: {
    total: number;
    active: number;
    pending: number;
    rejected: number;
    withdrawalSuspended: number;
  };
  liability: {
    totalEarnedMinor: number;
    totalAvailableMinor: number;
    totalReservedMinor: number;
    totalWithdrawnMinor: number;
    outstandingMinor: number;
  };
  withdrawals: {
    pending: number;
    processing: number;
    paid: number;
    rejected: number;
  };
  manualReviewCommissions: number;
  syncState: {
    _id: string;
    lastPurchaseReconcileAt: string | null;
    lastAttributionReconcileAt: string | null;
    lastStatus: 'idle' | 'ok' | 'error';
    lastError: string | null;
    pendingReviewCount: number;
  } | null;
  settings: AffiliatePublicSettings & {
    _id?: string;
    updatedBy?: string;
    updatedAt?: string;
  } | null;
  currentAdminRole?: AffiliateAdminRole;
}

export interface AdminAffiliateDetailResponse {
  profile: AffiliateProfile;
  stats: AffiliateStats | null;
  commissions: AdminCommissionDoc[];
  ledger: AdminLedgerDoc[];
  withdrawals: AffiliateWithdrawalItem[];
}

export interface LedgerAuditReport {
  checkedAffiliates: number;
  allValid: boolean;
  mismatches: Array<{
    affiliateUid: string;
    stats: {
      availableBalanceMinor: number;
      reservedBalanceMinor: number;
      totalEarnedMinor: number;
      totalWithdrawnMinor: number;
    };
    ledgerSums: {
      availableBalanceMinor: number;
      reservedBalanceMinor: number;
      totalEarnedMinor: number;
      totalWithdrawnMinor: number;
    };
    failedInvariants: string[];
  }>;
  totals: {
    totalEarnedMinor: number;
    availableBalanceMinor: number;
    reservedBalanceMinor: number;
    totalWithdrawnMinor: number;
    conservationDeltaMinor: number;
  };
  auditedAt: string;
}

export interface AffiliateAdminUser {
  _id: string;
  email: string;
  role: AffiliateAdminRole;
  active: boolean;
  createdBy: string;
  createdAt: string;
}

export interface PaginatedResponse<T> {
  items: T[];
  limit: number;
  skip: number;
}

export type PublicReferralVerifyResult =
  | { valid: false }
  | {
      valid: true;
      displayName: string;
      confirmationToken: string;
      expiresAt: string;
    };

export class AffiliateApiError extends Error {
  status: number;
  code: string;
  isUnavailable: boolean;

  constructor(params: {
    status: number;
    code: string;
    message: string;
    isUnavailable?: boolean;
  }) {
    super(params.message);
    this.name = 'AffiliateApiError';
    this.status = params.status;
    this.code = params.code;
    this.isUnavailable = Boolean(params.isUnavailable);
  }
}

export type GetIdTokenFn = (forceRefresh?: boolean) => Promise<string | null>;

const DEFAULT_TIMEOUT_MS = 12_000;

export function getAffiliateApiBaseUrl(): string {
  const viteEnv =
    typeof import.meta !== 'undefined' && import.meta.env
      ? (import.meta.env.VITE_AFFILIATE_API_BASE_URL as string | undefined)
      : undefined;
  const raw = (viteEnv ?? '').trim();
  if (raw && /^https?:\/\//i.test(raw)) {
    return raw.replace(/\/+$/, '');
  }
  return getApiBaseUrl();
}

export function isAffiliateApiBaseConfigured(): boolean {
  // Affiliate runs inside the PHANTOM backend by default (same-origin).
  return true;
}

export function normalizeReferralCodeInput(raw: string): string {
  return String(raw ?? '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 32);
}

export function readReferralCodeFromSearch(search: string): string {
  try {
    const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
    const raw = params.get('ref') || '';
    return normalizeReferralCodeInput(raw);
  } catch {
    return '';
  }
}

export function buildAffiliateShareUrl(referralCode: string, origin?: string): string {
  const cleanCode = normalizeReferralCodeInput(referralCode);
  const safeOrigin =
    origin && /^https?:\/\//i.test(origin)
      ? origin.replace(/\/+$/, '')
      : typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin.replace(/\/+$/, '')
      : '';
  if (!safeOrigin || !cleanCode) return '';
  return `${safeOrigin}/?ref=${encodeURIComponent(cleanCode)}`;
}

export function formatMinorAmount(amountMinor: number | null | undefined, currency = 'NGN'): string {
  const safeMinor = typeof amountMinor === 'number' && Number.isFinite(amountMinor) ? amountMinor : 0;
  const major = safeMinor / 100;
  const upper = (currency || 'NGN').toUpperCase();
  const isWhole = Math.abs(major - Math.round(major)) < 0.001;
  if (upper === 'NGN') {
    const sign = major < 0 ? '-' : '';
    return `${sign}₦${Math.abs(major).toLocaleString('en-US', {
      minimumFractionDigits: isWhole ? 0 : 2,
      maximumFractionDigits: isWhole ? 0 : 2,
    })}`;
  }
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: upper,
      minimumFractionDigits: isWhole ? 0 : 2,
      maximumFractionDigits: isWhole ? 0 : 2,
    }).format(major);
  } catch {
    return `${upper} ${major.toFixed(isWhole ? 0 : 2)}`;
  }
}

export function parseMajorToMinor(raw: string): number | null {
  const cleaned = String(raw ?? '').replace(/[,\s₦]/g, '').trim();
  if (!cleaned || !/^\d+(?:\.\d{1,2})?$/.test(cleaned)) return null;
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num <= 0) return null;
  const minor = Math.round(num * 100);
  if (!Number.isSafeInteger(minor) || minor <= 0) return null;
  return minor;
}

export function formatCommissionRate(bps: number | null | undefined): string {
  const safe = typeof bps === 'number' && Number.isFinite(bps) ? bps : 1500;
  const pct = safe / 100;
  return `${Number.isInteger(pct) ? pct.toFixed(0) : pct.toFixed(2)}%`;
}

export function resolveReferralSubmissionDecision(params: {
  rawCode: string;
  verifyState: 'idle' | 'verifying' | 'valid' | 'invalid' | 'unavailable';
  confirmed: boolean;
  confirmationToken: string | null;
  skipReferral: boolean;
}):
  | { action: 'submit'; referralConfirmationToken?: string }
  | { action: 'need_confirm' }
  | { action: 'need_verify' }
  | { action: 'blocked_unavailable' } {
  const cleanCode = normalizeReferralCodeInput(params.rawCode);
  if (!cleanCode || params.skipReferral) {
    return { action: 'submit' };
  }
  if (params.verifyState === 'invalid') {
    // Ordinary registration is never blocked by an invalid optional referral code
    return { action: 'submit' };
  }
  if (params.verifyState === 'unavailable') {
    return { action: 'blocked_unavailable' };
  }
  if (params.verifyState === 'valid' && params.confirmationToken) {
    if (params.confirmed) {
      return { action: 'submit', referralConfirmationToken: params.confirmationToken };
    }
    return { action: 'need_confirm' };
  }
  return { action: 'need_verify' };
}

async function affiliateFetchJson<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
    body?: Record<string, unknown>;
    getIdToken?: GetIdTokenFn;
    forceRefreshToken?: boolean;
    timeoutMs?: number;
  } = {}
): Promise<T> {
  const baseUrl = getAffiliateApiBaseUrl();
  const method = options.method ?? 'GET';
  const url = `${baseUrl}${path}`;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  const execute = async (bearer: string | null): Promise<Response> => {
    const controller = new AbortController();
    const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);
    try {
      const headers = new Headers();
      if (options.body !== undefined) {
        headers.set('Content-Type', 'application/json');
      }
      if (bearer) {
        headers.set('Authorization', `Bearer ${bearer}`);
      }
      return await fetch(url, {
        method,
        headers,
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
        signal: controller.signal,
      });
    } catch (err) {
      const isAbort = err instanceof Error && err.name === 'AbortError';
      throw new AffiliateApiError({
        status: 503,
        code: isAbort ? 'AFFILIATE_API_TIMEOUT' : 'AFFILIATE_API_UNREACHABLE',
        message: isAbort
          ? 'The Affiliate service took too long to respond. Please retry.'
          : 'Unable to reach the Affiliate service right now. Please try again shortly.',
        isUnavailable: true,
      });
    } finally {
      globalThis.clearTimeout(timer);
    }
  };

  let token: string | null = null;
  let usedForcedRefresh = Boolean(options.forceRefreshToken);
  if (options.getIdToken) {
    token = await options.getIdToken(usedForcedRefresh);
    if (!token) {
      throw new AffiliateApiError({
        status: 401,
        code: 'AUTH_REQUIRED',
        message: 'Please sign in with a verified account to access Affiliate features.',
      });
    }
  }

  let res = await execute(token);
  const parseResponseJson = async (response: Response) => {
    const rawText = await response.text().catch(() => '');
    if (!rawText) return { parsed: {} as { code?: string; error?: string }, validJson: true };
    try {
      return {
        parsed: JSON.parse(rawText) as { code?: string; error?: string },
        validJson: true,
      };
    } catch {
      return { parsed: {} as { code?: string; error?: string }, validJson: false };
    }
  };
  let { parsed: data, validJson } = await parseResponseJson(res);

  // Retry once with a fresh Firebase ID token when the cached token is expired (401)
  // or still carries a stale email_verified=false claim (403 EMAIL_NOT_VERIFIED).
  const shouldRefreshAndRetry =
    !usedForcedRefresh &&
    Boolean(options.getIdToken) &&
    (res.status === 401 || (res.status === 403 && data.code === 'EMAIL_NOT_VERIFIED'));

  if (shouldRefreshAndRetry && options.getIdToken) {
    usedForcedRefresh = true;
    const refreshed = await options.getIdToken(true);
    if (refreshed) {
      res = await execute(refreshed);
      ({ parsed: data, validJson } = await parseResponseJson(res));
    }
  }

  if (!res.ok) {
    throw new AffiliateApiError({
      status: res.status,
      code: data.code || `HTTP_${res.status}`,
      message: data.error || `Affiliate request failed (HTTP ${res.status}).`,
      isUnavailable: res.status >= 502 && res.status <= 504,
    });
  }

  if (!validJson) {
    throw new AffiliateApiError({
      status: 502,
      code: 'AFFILIATE_API_INVALID_RESPONSE',
      message: 'The Affiliate service returned an unexpected response. Please retry.',
      isUnavailable: true,
    });
  }

  return data as T;
}

function buildQuery(params: Record<string, string | number | undefined>): string {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== '') qs.set(k, String(v));
  }
  const str = qs.toString();
  return str ? `?${str}` : '';
}

// --- Public Endpoint ---
export async function verifyPublicReferralCode(
  referralCode: string
): Promise<PublicReferralVerifyResult> {
  const clean = normalizeReferralCodeInput(referralCode);
  if (!clean) return { valid: false };
  return affiliateFetchJson<PublicReferralVerifyResult>('/api/public/referrals/verify', {
    method: 'POST',
    body: { referralCode: clean },
  });
}

// --- Authenticated Affiliate Customer Endpoints ---
export function fetchAffiliateMe(getIdToken: GetIdTokenFn, forceRefreshToken = false) {
  return affiliateFetchJson<AffiliateMeResponse>('/api/affiliate/me', {
    getIdToken,
    forceRefreshToken,
  });
}

export function applyAffiliate(getIdToken: GetIdTokenFn, displayName: string) {
  return affiliateFetchJson<{ profile: AffiliateProfile }>('/api/affiliate/apply', {
    method: 'POST',
    getIdToken,
    body: { displayName },
  });
}

export function updateAffiliatePayoutBank(
  getIdToken: GetIdTokenFn,
  input: {
    bankName: string;
    bankCode: string;
    accountNumber: string;
    accountName?: string;
    firstName: string;
    secondName: string;
    thirdName?: string | null;
  }
) {
  return affiliateFetchJson<{ payoutBank: PayoutBankDetails }>('/api/affiliate/payout-bank', {
    method: 'PATCH',
    getIdToken,
    body: input,
  });
}

export function fetchAffiliateReferrals(getIdToken: GetIdTokenFn, limit = 25, skip = 0) {
  return affiliateFetchJson<PaginatedResponse<AffiliateReferralItem>>(
    `/api/affiliate/referrals${buildQuery({ limit, skip })}`,
    { getIdToken }
  );
}

export function fetchAffiliateCommissions(getIdToken: GetIdTokenFn, limit = 25, skip = 0) {
  return affiliateFetchJson<PaginatedResponse<AffiliateCommissionItem>>(
    `/api/affiliate/commissions${buildQuery({ limit, skip })}`,
    { getIdToken }
  );
}

export function fetchAffiliateLedger(getIdToken: GetIdTokenFn, limit = 25, skip = 0) {
  return affiliateFetchJson<PaginatedResponse<AffiliateLedgerItem>>(
    `/api/affiliate/ledger${buildQuery({ limit, skip })}`,
    { getIdToken }
  );
}

export function fetchAffiliateWithdrawals(getIdToken: GetIdTokenFn, limit = 25, skip = 0) {
  return affiliateFetchJson<PaginatedResponse<AffiliateWithdrawalItem>>(
    `/api/affiliate/withdrawals${buildQuery({ limit, skip })}`,
    { getIdToken }
  );
}

export function createAffiliateWithdrawal(getIdToken: GetIdTokenFn, amountMinor: number) {
  return affiliateFetchJson<{ withdrawal: AffiliateWithdrawalItem }>('/api/affiliate/withdrawals', {
    method: 'POST',
    getIdToken,
    body: { amountMinor },
  });
}

// --- Authorized Affiliate Admin Endpoints (RBAC strictly enforced by backend) ---
export function fetchAdminAffiliateOverview(getIdToken: GetIdTokenFn) {
  return affiliateFetchJson<AdminOverviewResponse>('/api/admin/affiliates/overview', {
    getIdToken,
  });
}

export function fetchAdminLedgerAudit(getIdToken: GetIdTokenFn) {
  return affiliateFetchJson<LedgerAuditReport>('/api/admin/affiliates/ledger-audit', {
    getIdToken,
  });
}

export function fetchAdminAffiliates(
  getIdToken: GetIdTokenFn,
  params: { status?: string; limit?: number; skip?: number } = {}
) {
  return affiliateFetchJson<PaginatedResponse<AdminAffiliateListItem>>(
    `/api/admin/affiliates${buildQuery(params)}`,
    { getIdToken }
  );
}

export function fetchAdminAffiliateDetail(getIdToken: GetIdTokenFn, uid: string) {
  return affiliateFetchJson<AdminAffiliateDetailResponse>(
    `/api/admin/affiliates/${encodeURIComponent(uid)}`,
    { getIdToken }
  );
}

export function approveAdminAffiliate(getIdToken: GetIdTokenFn, uid: string) {
  return affiliateFetchJson<{ profile: AffiliateProfile }>(
    `/api/admin/affiliates/${encodeURIComponent(uid)}/approve`,
    { method: 'POST', getIdToken }
  );
}

export function rejectAdminAffiliate(getIdToken: GetIdTokenFn, uid: string, reason: string) {
  return affiliateFetchJson<{ profile: AffiliateProfile }>(
    `/api/admin/affiliates/${encodeURIComponent(uid)}/reject`,
    { method: 'POST', getIdToken, body: { reason } }
  );
}

export function setAdminAffiliateSuspension(
  getIdToken: GetIdTokenFn,
  uid: string,
  input: { suspended: boolean; reason?: string }
) {
  return affiliateFetchJson<{ profile: AffiliateProfile }>(
    `/api/admin/affiliates/${encodeURIComponent(uid)}/suspension`,
    { method: 'POST', getIdToken, body: input }
  );
}

export interface DeleteAdminAffiliateResponse {
  ok: boolean;
  deletedUid: string;
  deletedCode: string | null;
  deletedEmail: string | null;
  deletedDisplayName: string | null;
  deletedCounts: {
    profiles: number;
    stats: number;
    withdrawals: number;
    ledger: number;
    commissions: number;
    attributions: number;
    referralReservations: number;
  };
  deletedTotal: number;
}

export function deleteAdminAffiliate(
  getIdToken: GetIdTokenFn,
  uid: string,
  reason?: string
) {
  return affiliateFetchJson<DeleteAdminAffiliateResponse>(
    `/api/admin/affiliates/${encodeURIComponent(uid)}`,
    {
      method: 'DELETE',
      getIdToken,
      body: {
        confirm: 'DELETE_AFFILIATE',
        ...(reason?.trim() ? { reason: reason.trim() } : {}),
      },
    }
  );
}

export function fetchAdminWithdrawals(
  getIdToken: GetIdTokenFn,
  params: { status?: string; limit?: number; skip?: number } = {}
) {
  return affiliateFetchJson<PaginatedResponse<AffiliateWithdrawalItem>>(
    `/api/admin/affiliates/withdrawals${buildQuery(params)}`,
    { getIdToken }
  );
}

export function markAdminWithdrawalProcessing(
  getIdToken: GetIdTokenFn,
  id: string,
  note?: string
) {
  return affiliateFetchJson<{ withdrawal: AffiliateWithdrawalItem }>(
    `/api/admin/affiliates/withdrawals/${encodeURIComponent(id)}/mark-processing`,
    { method: 'POST', getIdToken, body: note ? { note } : {} }
  );
}

export function markAdminWithdrawalPaid(
  getIdToken: GetIdTokenFn,
  id: string,
  input: { payoutReference: string; note?: string }
) {
  return affiliateFetchJson<{ withdrawal: AffiliateWithdrawalItem }>(
    `/api/admin/affiliates/withdrawals/${encodeURIComponent(id)}/mark-paid`,
    { method: 'POST', getIdToken, body: input }
  );
}

export function rejectAdminWithdrawal(
  getIdToken: GetIdTokenFn,
  id: string,
  reason: string
) {
  return affiliateFetchJson<{ withdrawal: AffiliateWithdrawalItem }>(
    `/api/admin/affiliates/withdrawals/${encodeURIComponent(id)}/reject`,
    { method: 'POST', getIdToken, body: { reason } }
  );
}

export function fetchAdminCommissions(
  getIdToken: GetIdTokenFn,
  params: { status?: string; limit?: number; skip?: number } = {}
) {
  return affiliateFetchJson<PaginatedResponse<AdminCommissionDoc>>(
    `/api/admin/affiliates/commissions${buildQuery(params)}`,
    { getIdToken }
  );
}

export function resolveAdminManualCommission(
  getIdToken: GetIdTokenFn,
  id: string,
  input: { eligibleAmountMinor: number; note: string }
) {
  return affiliateFetchJson<{ commission: AdminCommissionDoc }>(
    `/api/admin/affiliates/commissions/${encodeURIComponent(id)}/resolve`,
    { method: 'POST', getIdToken, body: input }
  );
}

export function updateAdminAffiliateSettings(
  getIdToken: GetIdTokenFn,
  input: {
    minWithdrawalMinor?: number;
    withdrawalsEnabled?: boolean;
    processingScheduleText?: string;
    programOpen?: boolean;
  }
) {
  return affiliateFetchJson<{ settings: AffiliatePublicSettings }>(
    '/api/admin/affiliates/settings',
    { method: 'PATCH', getIdToken, body: input }
  );
}

export function fetchAdminAffiliateAdmins(getIdToken: GetIdTokenFn) {
  return affiliateFetchJson<{ items: AffiliateAdminUser[]; primarySuperAdminEmail?: string }>(
    '/api/admin/affiliates/admins',
    { getIdToken }
  );
}

export function upsertAdminAffiliateAdmin(
  getIdToken: GetIdTokenFn,
  input: { email: string; uid?: string; role: AffiliateAdminRole; active?: boolean }
) {
  return affiliateFetchJson<{ admin: AffiliateAdminUser }>(
    '/api/admin/affiliates/admins',
    { method: 'PUT', getIdToken, body: input }
  );
}

export function removeAdminAffiliateAdmin(getIdToken: GetIdTokenFn, id: string) {
  return affiliateFetchJson<{ removed: AffiliateAdminUser }>(
    `/api/admin/affiliates/admins/${encodeURIComponent(id)}`,
    { method: 'DELETE', getIdToken }
  );
}
