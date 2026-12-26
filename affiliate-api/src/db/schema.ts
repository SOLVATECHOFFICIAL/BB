import type { IndexDescription } from 'mongodb';

export const COLLECTIONS = {
  affiliateProfiles: 'affiliate_profiles',
  referralReservations: 'referral_reservations',
  attributions: 'attributions',
  processedEvents: 'processed_events',
  commissions: 'commissions',
  affiliateStats: 'affiliate_stats',
  affiliateLedger: 'affiliate_ledger',
  withdrawals: 'withdrawals',
  affiliateSettings: 'affiliate_settings',
  affiliateAdmins: 'affiliate_admins',
  auditLogs: 'audit_logs',
  syncState: 'sync_state',
} as const;

export const COLLECTION_VALIDATORS: Record<string, Record<string, unknown>> = {
  [COLLECTIONS.affiliateProfiles]: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['_id', 'email', 'displayName', 'status', 'withdrawalSuspended', 'appliedAt', 'createdAt', 'updatedAt'],
      properties: {
        _id: { bsonType: 'string' },
        email: { bsonType: 'string' },
        displayName: { bsonType: 'string' },
        referralCode: { bsonType: ['string', 'null'] },
        status: { enum: ['pending', 'active', 'rejected'] },
        withdrawalSuspended: { bsonType: 'bool' },
      },
    },
  },
  [COLLECTIONS.referralReservations]: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['_id', 'referralCode', 'affiliateUid', 'tokenHash', 'status', 'reservedAt', 'confirmWindowEndsAt', 'retainUntil'],
      properties: {
        _id: { bsonType: 'string' },
        referralCode: { bsonType: 'string' },
        affiliateUid: { bsonType: 'string' },
        tokenHash: { bsonType: 'string' },
        status: { enum: ['reserved', 'finalized', 'released', 'expired_unmatched'] },
        customerUid: { bsonType: ['string', 'null'] },
      },
    },
  },
  [COLLECTIONS.attributions]: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['_id', 'affiliateUid', 'affiliateDisplayName', 'referralCode', 'reservationId', 'attributedAt', 'finalizedVia', 'source'],
      properties: {
        _id: { bsonType: 'string' },
        affiliateUid: { bsonType: 'string' },
        referralCode: { bsonType: 'string' },
        finalizedVia: { enum: ['inline', 'client_retry', 'reconciler'] },
        source: { enum: ['registration'] },
      },
    },
  },
  [COLLECTIONS.processedEvents]: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['_id', 'sourceType', 'sourceId', 'status', 'receivedAt', 'processedAt'],
      properties: {
        _id: { bsonType: 'string' },
        sourceType: { bsonType: 'string' },
        sourceId: { bsonType: 'string' },
        status: { enum: ['processed', 'ignored_no_attribution', 'needs_manual_review'] },
      },
    },
  },
  [COLLECTIONS.commissions]: {
    $jsonSchema: {
      bsonType: 'object',
      required: [
        '_id',
        'eventId',
        'idempotencyKey',
        'sourceType',
        'sourceId',
        'customerUid',
        'affiliateUid',
        'currency',
        'eligibleAmountMinor',
        'commissionRateBps',
        'commissionAmountMinor',
        'status',
        'createdAt',
      ],
      properties: {
        sourceType: { enum: ['opay_order', 'bank_transfer', 'paid_license_key'] },
        eligibleAmountMinor: { bsonType: ['int', 'long', 'double'], minimum: 0 },
        commissionRateBps: { bsonType: ['int', 'long', 'double'], minimum: 0, maximum: 10000 },
        commissionAmountMinor: { bsonType: ['int', 'long', 'double'], minimum: 0 },
        status: { enum: ['earned', 'needs_manual_review'] },
      },
    },
  },
  [COLLECTIONS.affiliateStats]: {
    $jsonSchema: {
      bsonType: 'object',
      required: [
        '_id',
        'totalEarnedMinor',
        'availableBalanceMinor',
        'reservedBalanceMinor',
        'totalWithdrawnMinor',
        'referredCustomersCount',
        'paidConversionsCount',
        'updatedAt',
      ],
      properties: {
        totalEarnedMinor: { bsonType: ['int', 'long', 'double'], minimum: 0 },
        availableBalanceMinor: { bsonType: ['int', 'long', 'double'], minimum: 0 },
        reservedBalanceMinor: { bsonType: ['int', 'long', 'double'], minimum: 0 },
        totalWithdrawnMinor: { bsonType: ['int', 'long', 'double'], minimum: 0 },
      },
    },
  },
  [COLLECTIONS.affiliateLedger]: {
    $jsonSchema: {
      bsonType: 'object',
      required: [
        '_id',
        'affiliateUid',
        'entryType',
        'deltaAvailableMinor',
        'deltaReservedMinor',
        'deltaTotalEarnedMinor',
        'deltaTotalWithdrawnMinor',
        'balanceAfterAvailableMinor',
        'balanceAfterReservedMinor',
        'currency',
        'refType',
        'refId',
        'actorUid',
        'createdAt',
      ],
      properties: {
        entryType: { enum: ['commission_earned', 'withdrawal_reserved', 'withdrawal_paid', 'withdrawal_released'] },
        refType: { enum: ['commission', 'withdrawal'] },
        balanceAfterAvailableMinor: { bsonType: ['int', 'long', 'double'], minimum: 0 },
        balanceAfterReservedMinor: { bsonType: ['int', 'long', 'double'], minimum: 0 },
      },
    },
  },
  [COLLECTIONS.withdrawals]: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['_id', 'affiliateUid', 'amountMinor', 'currency', 'payoutBankSnapshot', 'status', 'requestedAt', 'updatedAt'],
      properties: {
        amountMinor: { bsonType: ['int', 'long', 'double'], minimum: 1 },
        status: { enum: ['pending', 'processing', 'paid', 'rejected'] },
        payoutReference: { bsonType: ['string', 'null'] },
      },
    },
  },
  [COLLECTIONS.affiliateSettings]: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['_id', 'minWithdrawalMinor', 'withdrawalsEnabled', 'programOpen', 'commissionRateBps', 'updatedAt'],
      properties: {
        _id: { enum: ['global'] },
        minWithdrawalMinor: { bsonType: ['int', 'long', 'double'], minimum: 100 },
        withdrawalsEnabled: { bsonType: 'bool' },
        programOpen: { bsonType: 'bool' },
        commissionRateBps: { bsonType: ['int', 'long', 'double'], minimum: 0, maximum: 10000 },
      },
    },
  },
  [COLLECTIONS.affiliateAdmins]: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['_id', 'email', 'role', 'active', 'createdBy', 'createdAt'],
      properties: {
        email: { bsonType: 'string' },
        role: { enum: ['super_admin', 'affiliate_manager', 'affiliate_auditor'] },
        active: { bsonType: 'bool' },
      },
    },
  },
  [COLLECTIONS.auditLogs]: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['_id', 'actorUid', 'actorRole', 'action', 'targetType', 'targetId', 'createdAt'],
    },
  },
  [COLLECTIONS.syncState]: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['_id', 'lastStatus'],
      properties: {
        _id: { enum: ['phantom_sync'] },
        lastStatus: { enum: ['idle', 'ok', 'error'] },
      },
    },
  },
};

export const COLLECTION_INDEXES: Record<string, IndexDescription[]> = {
  [COLLECTIONS.affiliateProfiles]: [
    {
      key: { referralCode: 1 },
      name: 'uniq_referral_code',
      unique: true,
      partialFilterExpression: { referralCode: { $type: 'string' } },
    },
    { key: { status: 1, appliedAt: -1 }, name: 'idx_status_appliedAt' },
  ],
  [COLLECTIONS.referralReservations]: [
    { key: { tokenHash: 1 }, name: 'uniq_token_hash', unique: true },
    { key: { status: 1, reservedAt: 1 }, name: 'idx_status_reservedAt' },
    {
      key: { retainUntil: 1 },
      name: 'ttl_resolved_reservations',
      expireAfterSeconds: 0,
      partialFilterExpression: { status: { $in: ['released', 'expired_unmatched'] } },
    },
  ],
  [COLLECTIONS.attributions]: [
    { key: { affiliateUid: 1, attributedAt: -1 }, name: 'idx_affiliate_attributedAt' },
    { key: { phoneHash: 1 }, name: 'idx_phone_hash', sparse: true },
    { key: { emailHash: 1 }, name: 'idx_email_hash', sparse: true },
  ],
  [COLLECTIONS.processedEvents]: [
    { key: { sourceType: 1, sourceId: 1 }, name: 'uniq_source_type_id', unique: true },
  ],
  [COLLECTIONS.commissions]: [
    { key: { idempotencyKey: 1 }, name: 'uniq_idempotency_key', unique: true },
    {
      key: { orderPaymentIdentifier: 1 },
      name: 'uniq_order_payment_id',
      unique: true,
      partialFilterExpression: { orderPaymentIdentifier: { $type: 'string' } },
    },
    {
      key: { transactionReferenceHash: 1 },
      name: 'uniq_tx_ref_hash',
      unique: true,
      partialFilterExpression: { transactionReferenceHash: { $type: 'string' } },
    },
    { key: { affiliateUid: 1, createdAt: -1 }, name: 'idx_affiliate_createdAt' },
    { key: { customerUid: 1, createdAt: -1 }, name: 'idx_customer_createdAt' },
    { key: { status: 1, createdAt: -1 }, name: 'idx_status_createdAt' },
  ],
  [COLLECTIONS.affiliateLedger]: [
    { key: { affiliateUid: 1, createdAt: -1 }, name: 'idx_affiliate_createdAt' },
    { key: { refType: 1, refId: 1, entryType: 1 }, name: 'uniq_ledger_ref_entry', unique: true },
  ],
  [COLLECTIONS.withdrawals]: [
    { key: { affiliateUid: 1, requestedAt: -1 }, name: 'idx_affiliate_requestedAt' },
    { key: { status: 1, requestedAt: 1 }, name: 'idx_status_requestedAt_fifo' },
  ],
  [COLLECTIONS.affiliateAdmins]: [
    { key: { email: 1 }, name: 'uniq_admin_email', unique: true },
  ],
  [COLLECTIONS.auditLogs]: [
    { key: { targetType: 1, targetId: 1, createdAt: -1 }, name: 'idx_target_createdAt' },
  ],
};
