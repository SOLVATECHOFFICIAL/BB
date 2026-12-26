# PHANTOM Affiliate API (Independent Railway Service)

Standalone Node.js/TypeScript/Express backend for the PHANTOM Affiliate program. Completely decoupled from PHANTOM's WhatsApp/Baileys process and Firestore.

## Database Architecture (Shared Existing Atlas Cluster, Separate Database)

PHANTOM and the Affiliate API reuse the **same existing MongoDB Atlas cluster** with strict database-level separation:

- **Existing PHANTOM database**: `phantom_sessions` (untouched — `session_objects`, `phantom_app_state`, `fs_*`).
- **Affiliate database**: `phantom_affiliate` (isolated — holds all 12 Affiliate collections, validators, indexes, and transactions exclusively):
  `affiliate_profiles`, `referral_reservations`, `attributions`, `processed_events`, `commissions`, `affiliate_stats`, `affiliate_ledger`, `withdrawals`, `affiliate_settings`, `affiliate_admins`, `audit_logs`, `sync_state`.

No separate MongoDB cluster, project, or database user is required when the existing database user has `readWrite` + `dbAdmin` scoped to `phantom_affiliate` (or global equivalent such as `atlasAdmin` / `readWriteAnyDatabase` + `dbAdminAnyDatabase`). Note: `dbAdmin` on `phantom_affiliate` is required because startup runs `collMod` for strict `$jsonSchema` validators and index creation.

## Railway Setup

1. Add a **new service** inside your existing Railway project pointing to the same repo with **Root Directory** set to `affiliate-api`.
2. Railway automatically uses `affiliate-api/nixpacks.toml` and `affiliate-api/railway.json` (`/health`).
3. Set `AFFILIATE_MONGODB_URI` to the **existing PHANTOM `MONGODB_URI`** and explicitly set `AFFILIATE_MONGODB_DB=phantom_affiliate`.
4. Set all environment variables:
   - `NODE_ENV=production`
   - `PORT=4000` (or Railway-assigned)
   - `AFFILIATE_MONGODB_URI` (reuse existing PHANTOM `MONGODB_URI` SRV URI)
   - `AFFILIATE_MONGODB_DB=phantom_affiliate`
   - `FIREBASE_PROJECT_ID=phantom-platform-2026` (same Firebase project ID as PHANTOM; optional `FIREBASE_SERVICE_ACCOUNT_JSON` / `GOOGLE_APPLICATION_CREDENTIALS` only if immediate ID-token revocation checks on writes are required)
   - `PHANTOM_BASE_URL` (exact PHANTOM HTTPS origin, no trailing slash)
   - `ALLOWED_ORIGINS` (exact PHANTOM origin, comma-separated, no `*`, no trailing slash)
   - `AFFILIATE_INTERNAL_SECRET` (32+ byte CSPRNG hex — must match PHANTOM's `AFFILIATE_INTERNAL_SECRET`)
   - `PHANTOM_INTERNAL_SECRET` (32+ byte CSPRNG hex — must match PHANTOM's `PHANTOM_INTERNAL_SECRET`)
   - `REFERRAL_TOKEN_SECRET` (32+ byte CSPRNG hex — unique to `affiliate-api`)
   - `HASH_SALT` (32+ byte CSPRNG hex — **must match PHANTOM's `AFFILIATE_HASH_SALT`**)
   - `SUPER_ADMIN_EMAIL=solvatechofficial@gmail.com`
   - `RECONCILE_INTERVAL_MS=600000`
   - `RECONCILE_ENABLED=true`

`programOpen` defaults to **`false`** on bootstrap so the public affiliate program stays closed until staging tests pass.

## Local Commands

```bash
npm run lint    # Strict TypeScript check
npm test        # Automated security, financial, ledger, concurrency, and recovery tests
npm run bootstrap # Idempotent collection, validator, index, and seed bootstrap
```

## Internal HMAC-SHA256 Contract (for Phase B)

Headers: `X-Phantom-Timestamp`, `X-Phantom-Nonce`, `X-Phantom-Signature` (lowercase hex).
Canonical payload (LF-joined):

```text
METHOD\nPATH\nTIMESTAMP\nNONCE\nSHA256_HEX(RAW_BODY)
```

Use `AFFILIATE_INTERNAL_SECRET` for PHANTOM → Affiliate and `PHANTOM_INTERNAL_SECRET` for Affiliate → PHANTOM. Max allowed clock skew: ±5 minutes.

