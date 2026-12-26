export type AffiliateProfileStatus = 'pending' | 'active' | 'rejected';

export type ReservationStatus = 'reserved' | 'finalized' | 'released' | 'expired_unmatched';

export type AttributionFinalizedVia = 'inline' | 'client_retry' | 'reconciler';

export type PurchaseSourceType = 'opay_order' | 'bank_transfer' | 'paid_license_key';

export type ProcessedEventStatus = 'processed' | 'ignored_no_attribution' | 'needs_manual_review';

export type CommissionStatus = 'earned' | 'needs_manual_review';

export type LedgerEntryType =
  | 'commission_earned'
  | 'withdrawal_reserved'
  | 'withdrawal_paid'
  | 'withdrawal_released';

export type WithdrawalStatus = 'pending' | 'processing' | 'paid' | 'rejected';

export type AffiliateAdminRole = 'super_admin' | 'affiliate_manager' | 'affiliate_auditor';

export interface PayoutBankDetails {
  bankName: string;
  bankCode: string;
  accountNumber: string;
  accountName: string;
  firstName?: string;
  secondName?: string;
  thirdName?: string | null;
  updatedAt: Date;
}

export interface AffiliateProfileDoc {
  _id: string; // Firebase UID
  email: string;
  displayName: string;
  referralCode?: string | null;
  status: AffiliateProfileStatus;
  withdrawalSuspended: boolean;
  suspensionReason: string | null;
  payoutBank: PayoutBankDetails | null;
  payoutBankChangedAt?: Date | null;
  appliedAt: Date;
  reviewedAt: Date | null;
  reviewedBy: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface ReferralReservationDoc {
  _id: string; // reservationId
  referralCode: string;
  affiliateUid: string;
  tokenHash: string;
  status: ReservationStatus;
  customerUid: string | null;
  expectedEmailHash: string | null;
  expectedPhoneHash: string | null;
  reservedAt: Date;
  confirmWindowEndsAt: Date;
  finalizedAt: Date | null;
  releasedAt: Date | null;
  retainUntil: Date;
  resolutionNote: string | null;
}

export interface AttributionDoc {
  _id: string; // customerUid (one permanent referrer for life)
  affiliateUid: string;
  affiliateDisplayName: string;
  referralCode: string;
  reservationId: string;
  phoneHash: string | null;
  emailHash: string | null;
  attributedAt: Date;
  finalizedVia: AttributionFinalizedVia;
  source: 'registration';
}

export interface ProcessedEventDoc {
  _id: string; // eventId (lightweight idempotency receipt only)
  sourceType: PurchaseSourceType | string;
  sourceId: string;
  status: ProcessedEventStatus;
  receivedAt: Date;
  processedAt: Date;
  resultCommissionId: string | null;
}

export interface CommissionDoc {
  _id: string;
  eventId: string;
  idempotencyKey: string; // `${sourceType}:${sourceId}`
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
  orderPaymentIdentifier?: string; // sparse unique (never null)
  transactionReferenceHash?: string; // sparse unique (never set on manual PAID keys)
  pricingSource: string;
  pricingTimestamp: Date;
  sourceOccurredAt: Date;
  status: CommissionStatus;
  metadata: Record<string, unknown>;
  createdAt: Date;
}

export interface AffiliateStatsDoc {
  _id: string; // affiliateUid
  totalEarnedMinor: number;
  availableBalanceMinor: number;
  reservedBalanceMinor: number;
  totalWithdrawnMinor: number;
  referredCustomersCount: number;
  paidConversionsCount: number;
  updatedAt: Date;
}

export interface AffiliateLedgerDoc {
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
  createdAt: Date;
}

export interface WithdrawalDoc {
  _id: string;
  affiliateUid: string;
  amountMinor: number;
  currency: string;
  payoutBankSnapshot: PayoutBankDetails;
  status: WithdrawalStatus;
  payoutReference?: string | null;
  adminNote: string | null;
  requestedAt: Date;
  reviewedBy: string | null;
  reviewedAt: Date | null;
  paidAt: Date | null;
  updatedAt: Date;
}

export interface AffiliateSettingsDoc {
  _id: 'global';
  minWithdrawalMinor: number;
  withdrawalsEnabled: boolean;
  processingScheduleText: string;
  programOpen: boolean;
  commissionRateBps: number;
  updatedBy: string;
  updatedAt: Date;
}

export interface AffiliateAdminDoc {
  _id: string; // Firebase UID (or `bootstrap:<hash>` until first verified login claims it)
  email: string;
  role: AffiliateAdminRole;
  active: boolean;
  createdBy: string;
  createdAt: Date;
}

export interface AuditLogDoc {
  _id: string;
  actorUid: string;
  actorRole: string;
  action: string;
  targetType: string;
  targetId: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  note: string | null;
  createdAt: Date;
}

export interface SyncStateDoc {
  _id: 'phantom_sync';
  lastPurchaseReconcileAt: Date | null;
  lastAttributionReconcileAt: Date | null;
  lastStatus: 'idle' | 'ok' | 'error';
  lastError: string | null;
  pendingReviewCount: number;
}

export interface PurchaseEventPayload {
  eventId: string;
  sourceType: PurchaseSourceType;
  sourceId: string;
  customerUid: string;
  planId: string;
  planName: string;
  currency?: string;
  saleType?: 'paid' | 'free' | string | null;
  isLifetime?: boolean;
  isCustomDuration?: boolean;
  licenseCodePrefix?: string | null;
  expectedAmountMinor?: number | null;
  originalAmountMinor?: number | null;
  discountPercent?: number | null;
  redemptionPricing?: {
    basePriceMinor: number;
    discountPercent: number;
    eligibleAmountMinor: number;
    currency: string;
    pricingSource: string;
    computedAtIso: string;
    needsManualReview?: boolean;
    seasonEnabled?: boolean;
    serverTimezone?: string;
  } | null;
  orderPaymentIdentifier?: string | null;
  transactionReferenceHash?: string | null;
  sourceOccurredAtIso: string;
  metadata?: Record<string, unknown>;
}

/** Compatible with PHANTOM's VerifiedRequestUser (email/name normalized at boundary). */
export interface VerifiedAffiliateUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  name: string;
}

export interface ReferralTokenPayload {
  code: string;
  aff: string;
  name: string;
  exp: number;
  jti: string;
}

export class AffiliateHttpError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
