# PHANTOM Affiliate API (Independent Railway Service)

Standalone Node.js/TypeScript/Express backend for the PHANTOM Affiliate program. Completely decoupled from PHANTOM's WhatsApp/Baileys process, Firestore, and operational MongoDB.

## Railway Setup

1. Add a **new service** inside your existing Railway project pointing to the same repo with **Root Directory** set to `affiliate-api`.
2. Railway automatically uses `affiliate-api/nixpacks.toml` and `affiliate-api/railway.json` (`/health`).
3. Provision a **dedicated MongoDB Atlas cluster** (recommended **M10+** with Cloud Backups & PITR) — do **not** reuse PHANTOM's operational cluster.
4. Set all environment variables from `.env.example`:
   - `NODE_ENV=production`
   - `PORT=4000` (or Railway-assigned)
   - `AFFILIATE_MONGODB_URI` (dedicated cluster SRV URI)
   - `AFFILIATE_MONGODB_DB=phantom_affiliate`
   - `FIREBASE_PROJECT_ID` (same Firebase project ID as PHANTOM — **no private key / service account**)
   - `PHANTOM_BASE_URL` (PHANTOM production HTTPS origin)
   - `ALLOWED_ORIGINS` (exact PHANTOM production origin, comma-separated, no `*`)
   - `AFFILIATE_INTERNAL_SECRET` (32+ byte CSPRNG hex — PHANTOM → Affiliate HMAC)
   - `PHANTOM_INTERNAL_SECRET` (32+ byte CSPRNG hex — Affiliate → PHANTOM HMAC)
   - `REFERRAL_TOKEN_SECRET` (32+ byte CSPRNG hex)
   - `HASH_SALT` (32+ byte CSPRNG hex)
   - `SUPER_ADMIN_EMAIL=solvatechofficial@gmail.com`
   - `RECONCILE_INTERVAL_MS=600000`
   - `RECONCILE_ENABLED=true`

`programOpen` defaults to **`false`** on bootstrap so the public affiliate program stays closed until staging tests and Phase B/C integration pass.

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

