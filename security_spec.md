# PHANTOM Phase 2 — Security Specification

## Data Invariants
1. **Default Deny**: Any collection path not explicitly allowed (`users/{uid}`) is denied for all client reads and writes.
2. **Backend-Only Registration**: Customer profiles (`users/{uid}`) and uniqueness locks (`phoneRegistry/{phoneE164}`) are created strictly inside a trusted Firebase Admin Firestore transaction so E.164 phone uniqueness cannot be bypassed or raced from client SDKs.
3. **Owner-Only Verified Reads**: Only a signed-in user whose `request.auth.token.email_verified == true` and `request.auth.uid == uid` (or a verified UID present in `admins/{uid}`) may read `users/{uid}`. Client `list` queries on `/users` are denied to prevent customer enumeration.
4. **Immutable Privileges & Identity**: Customers may update only `fullName` and server-validated `updatedAt == request.time`. `uid`, `email`, `phoneNumber`, `phoneNumberNormalized`, `role`, `accountStatus`, and `createdAt` are immutable from client SDKs.
5. **No Payment/Subscription Self-Approval**: Strict `hasOnly(...)` schema allowlists reject any shadow fields (such as `subscriptionActive`, `paymentApproved`, `isAdmin`, or `plan`).
6. **Zero Password Storage**: Passwords are never persisted to Firestore, IndexedDB, `localStorage`, `sessionStorage`, or logs.
7. **Admin Preparation**: No first-user auto-promotion and no hardcoded UIDs. Administrator rights require an explicit server/Console-created `admins/{uid}` document.

## Adversarial Payloads Rejected ("Dirty Dozen")
1. **Self-assigned admin on create**: `users/{uid}` create with `{ role: "admin" }` → DENIED (`allow create: if false`).
2. **Privilege escalation on update**: `users/{uid}` update changing `{ role: "admin" }` → DENIED (`affectedKeys().hasOnly(['fullName', 'updatedAt'])` + `role == existing().role`).
3. **Account status override**: `users/{uid}` update changing `{ accountStatus: "active" }` from `"suspended"` → DENIED.
4. **Shadow payment/subscription field**: `users/{uid}` update adding `{ subscriptionActive: true, paymentApproved: true }` → DENIED (`hasOnly` allowlist).
5. **Cross-customer PII read**: User A calls `get` on `users/{userB}` → DENIED (`isOwner(uid) || isAdmin()`).
6. **Customer directory scrape**: Any customer calls `list` on `/users` → DENIED (`allow list: if false`).
7. **Unverified email access**: Signed-in user with `email_verified: false` reads `users/{uid}` → DENIED (`isEmailVerified()`).
8. **Direct phoneRegistry probe/tamper**: Client reads or writes `phoneRegistry/+2348012345678` → DENIED (`allow read, write: if false`).
9. **Self-grant admin document**: Client writes `admins/{uid}` → DENIED (`allow read, write: if false`).
10. **Phone hijack on update**: Customer changes `phoneNumberNormalized` to another user's number → DENIED (immutable field).
11. **Client timestamp spoofing**: Customer updates `updatedAt` to a past/future timestamp instead of `request.time` → DENIED (`incoming().updatedAt == request.time`).
12. **Oversized string poisoning / invalid ID**: Customer submits a 500-char `fullName` or invalid doc ID → DENIED (`fullName.size() <= 120`, `isValidId(uid)`).

---

# PHANTOM Phase 3 — Subscription, Payment & Licence Security Specification

## Data Invariants
1. **Server-Only Financial Writes**: All writes to `subscriptions/{uid}`, `paymentSubmissions/{paymentId}`, `paymentReferences/{referenceHash}`, `paymentAuditLogs/{auditId}`, `licenseCodes/{codeHash}`, `subscriptionPlans/{planId}`, and `appConfig/paymentDetails` are denied from client SDKs (`allow write: if false`). Only the trusted backend running Firebase Admin SDK writes them inside atomic Firestore transactions.
2. **Duplicate Transaction Reference Prevention**: Every submitted bank transfer transaction reference is normalized (trimmed, uppercased, whitespace stripped) and SHA-256 hashed to reserve `paymentReferences/{referenceHash}` inside the same transaction that creates `paymentSubmissions/{paymentId}`.
3. **Single-Application Approval Lock**: Approving a payment atomically checks `status == 'pending' && appliedToSubscription == false`, sets `status = 'approved'` and `appliedToSubscription = true`, and extends/activates `subscriptions/{uid}`. Double approval is rejected with `409 ALREADY_PROCESSED`.
4. **Hashed Single-Use Licence Codes**: Licence codes (`PHM-XXXX-XXXX-XXXX`) are generated with CSPRNG, returned in plaintext only once at generation time, and stored strictly as SHA-256 hashes in `licenseCodes/{codeHash}`. Redemption transitions `unused -> redeemed` atomically.
5. **Owner-Only Subscription & Payment Reads**: Verified customers may read only their own `subscriptions/{uid}` and `paymentSubmissions` where `resource.data.uid == request.auth.uid`. Customers cannot read `paymentReferences`, `paymentAuditLogs`, `licenseCodes`, or another customer's subscription/payment records.
6. **Non-Destructive Expiration Enforcement**: When a subscription expires, server-side checks mark it `expired`, log an audit entry, block mutating `/api/whatsapp/*` requests with `402 SUBSCRIPTION_REQUIRED`, and call `baileys.disconnect(false)` so WhatsApp credentials are preserved for seamless renewal reconnect.
7. **Authoritative Admin Checks**: Every `/api/admin/*` route enforces `requireVerifiedUser` + `requireAdminUser`, verifying `admins/{uid}` via Firebase Admin SDK (never trusting frontend role values). Fails closed with `503 ADMIN_NOT_CONFIGURED` when Admin credentials are missing and `403 ADMIN_REQUIRED` for non-admins.
8. **No Invented Pricing or Bank Details**: Base plans default to `price: null` and bank details default to `configured: false` until an administrator explicitly sets them. Submissions are rejected if either is unset.

## Phase 3 Adversarial Payloads Rejected
1. **Duplicate bank reference replay**: Submitting an already-used `transactionReference` (even lowercase or with spaces) → DENIED (`409 DUPLICATE_REFERENCE` via `paymentReferences/{sha256}`).
2. **Double payment approval**: Admin clicks approve twice / races two requests on the same `paymentId` → DENIED (`409 ALREADY_PROCESSED`).
3. **Customer self-approval**: Client updates `paymentSubmissions/{id}` or `subscriptions/{uid}` to `{ status: "active" }` → DENIED (`allow write: if false`).
4. **Client expiry extension**: Client modifies `subscriptions/{uid}.expiresAt` → DENIED (`allow write: if false`).
5. **Client licence code forgery**: Client creates `licenseCodes/{hash}` or reads existing hashes → DENIED (`allow read, write: if false`).
6. **Licence code reuse**: Redeeming a `redeemed` or `revoked` code → DENIED (`409 LICENSE_ALREADY_USED`).
7. **Non-admin accessing admin API**: Customer calls `/api/admin/*` (even with spoofed body `{ role: "admin" }`) → DENIED (`403 ADMIN_REQUIRED`).
8. **Cross-customer payment inspection**: User A reads `paymentSubmissions/{userBPayment}` or `subscriptions/{userB}` → DENIED by Firestore rules and backend `uid` scoping.
9. **Paid bot bypass while expired**: Expired/unpaid/suspended non-admin calls `POST /api/whatsapp/connect/qr` or mutating routes → DENIED (`402 SUBSCRIPTION_REQUIRED`).
10. **Payment submission with unset price/bank details**: Submitting payment before admin sets plan price and bank details → DENIED (`400 PLAN_PRICE_UNSET` / `BANK_DETAILS_UNCONFIGURED`).

---

# PHANTOM Phase 4 — Encrypted R2 Persistent Session Storage Security Specification

## Data Invariants
1. **Zero Unencrypted Secrets in Firestore / R2 / Client**: Firestore `whatsappSessions/{uid}` holds only non-secret pointers, backup versions, checksums, sizes, and worker lease fields. All Baileys credentials are encrypted client-side on the server using AES-256-GCM before leaving compute.
2. **Versioned AES-256-GCM With Unique Nonces & AAD**: Every backup generates a fresh 12-byte CSPRNG IV and authenticates ciphertext with AAD `phantom-session:<formatVersion>:<keyId>:<uid>:<sessionId>`. Encryption keys live strictly in backend env vars (`SESSION_ENCRYPTION_KEY`, optional `SESSION_ENCRYPTION_PREVIOUS_KEYS`).
3. **Strict Namespace Isolation**: Every object key is enforced to start with `sessions/{uid}/{sessionId}/`. Path traversal (`..`, `\`, `\0`) and cross-customer access are rejected before storage calls execute.
4. **Lease & Mutex Concurrency Control**: Per-session async mutexes serialize writes inside a worker, while Firestore/memory leases (`leaseWorkerId`, `leaseExpiresAt`) prevent multiple workers from controlling the same customer session simultaneously.
5. **Verified Atomic Backup Promotion**: Versioned objects (`vXXXXXX.enc.json`) are uploaded and verified (`HEAD` size + `GET` SHA-256) before promoting `latest.enc.json` or advancing Firestore metadata. Empty/corrupt bundles never overwrite valid backups.
6. **Non-Destructive Subscription Lifecycle**: Subscription expiration stops the bot worker (`baileys.disconnect(false)`) while preserving encrypted R2 backups and Firestore metadata; renewal restores from backup if local creds are missing and reconnects without requesting a new QR code.
7. **Authorized Deletion Only**: Backups can only be deleted via explicit owner confirmation (`DELETE_MY_BACKUPS`) or verified administrator request.

---

# PHANTOM Phase 5 — One-Time Trial, Accumulation & Licence Enforcement

## Data Invariants
1. **One-Time Server-Authoritative 30-Minute Trial**: `ensureOneTimeTrialIfEligible(db, user)` runs inside an atomic Firestore transaction on `subscriptions/{uid}` only when `emailVerified === true` and no subscription document exists yet (`trialUsed` is permanently set to `true`). Refreshing, logging out, opening new tabs, or reinstalling cannot reset `trialExpiresAt` or grant a second trial.
2. **Transaction-Safe Time Accumulation**: Both payment approval (`approvePaymentByAdmin`) and licence redemption (`redeemLicenseCode`) call `calculateNextExpiryMs` inside a Firestore transaction, preserving any remaining unexpired time from either `active` licences or `trial_active` free trials. Expired (`expired` / `trial_expired`) accounts start fresh from server `now`.
3. **Permanent Activation History**: Every trial grant, approved bank transfer, and licence code redemption appends an immutable document to `activationHistory/{entryId}` (`allow write: if false` in `firestore.rules`; readable only by the verified owner or verified admin).
4. **Full Backend & WebSocket Access Enforcement**: Both mutating REST `/api/whatsapp/*` routes (`402`) and `/ws/whatsapp` authentication handshakes (`{ type: 'license_required' }` + close code `4402`) enforce `checkPaidBotAccess` server-side for non-admin accounts.
5. **Non-Destructive Trial Expiry**: On expiry, the server transitions `trial_active -> trial_expired`, calls `baileys.disconnect(false)` to stop the bot safely while preserving WhatsApp credentials and encrypted backups, and surfaces a clear licence-required message.
