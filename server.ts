import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import zlib from 'node:zlib';
import express from 'express';
import { WebSocketServer, WebSocket } from 'ws';
import type { BaileysManager } from './server/baileysManager.ts';
import { userDirectoryStore } from './server/userDirectoryStore.ts';
import {
  RegistrationHttpError,
  changeCustomerPhoneByAdmin,
  deleteCustomerAccountByAdmin,
  getAdminFirestore,
  getAuthHealth,
  getCustomerPermanentPhone,
  getEmailVerifiedByUidMap,
  isUserAdmin,
  probeFirestoreConnectivity,
  reconcileAuthWithFirebase,
  registerCustomerAccount,
  requireAdminUser,
  requireAuthenticatedUser,
  requireSuperAdminUser,
  requireVerifiedUser,
  resolveEffectiveEmailVerified,
  syncAndGetServerProfile,
  verifyIdTokenString,
} from './server/firebaseAdmin.ts';
import {
  BroadcastConflictError,
  cancelAdminBroadcast,
  dismissAdminBroadcast,
  getActiveAdminBroadcast,
  startAdminWhatsappBroadcast,
  type BroadcastRecipient,
} from './server/adminBroadcastStore.ts';
import {
  SubscriptionHttpError,
  approvePaymentByAdmin,
  checkCodeGenerationAccess,
  checkPaidBotAccess,
  generateLicenseCodeByAdmin,
  getAdminOverview,
  getBankPaymentDetails,
  getCachedPaidAccessExpiryMs,
  getCustomerSubscriptionDashboard,
  getFirestoreUsageStats,
  getKnownActiveSubscriptionUids,
  getCachedPaidAccessSummary,
  getPlans,
  grantTimeToUserByAdmin,
  invalidateAdminOverviewCache,
  invalidatePaidAccessCache,
  redeemLicenseCode,
  rejectPaymentByAdmin,
  resetPlansToDefaultByAdmin,
  deleteLicenseCodeByAdmin,
  revokeAllLicensesForUserByAdmin,
  revokeLicenseCodeByAdmin,
  runCachedSubscriptionExpirySweep,
  runSubscriptionExpirySweep,
  setPricingRulerStepByAdmin,
  submitBankTransferPayment,
  updateBankDetailsByAdmin,
  upsertPlanByAdmin,
} from './server/subscriptionService.ts';
import {
  HudHttpError,
  getPublicHudMetaSummary,
  getUserAutoReplyHud,
  previewAutoReplyHudByCode,
  redeemAutoReplyHudCode,
  revertUserAutoReplyHud,
  saveUserAutoReplyHud,
  setUserAutoReplyHudVisibility,
} from './server/autoReplyHudService.ts';
import {
  extractAffiliateReferralCode,
  parsePageFromLocation,
  PUBLIC_SITEMAP_META_LIST,
  resolvePageMetaForRoute,
  type PageMetaEntry,
} from './src/utils/pageMeta.ts';
import {
  getMongoRecycleBinPreview,
  runMongoRecycleBinCleanup,
  startMongoCleanupScheduler,
} from './server/mongoCleanupService.ts';
import {
  deleteUserMongoState,
  isMongoAppStateConfigured,
  mongoDeleteCollectionDoc,
  mongoGetAppStateDoc,
  mongoListCollectionDocs,
  mongoUpsertAppStateDoc,
} from './server/mongoAppStateStore.ts';
import {
  PhantomNonceCache,
  acknowledgeSyncedAffiliateEvents,
  collectPendingAffiliatePurchaseEvents,
  getAffiliateClientConfig,
  hashAffiliateEmail,
  hashAffiliatePhone,
  toIsoOrNow,
  verifyPhantomInboundHmac,
  type AffiliateAckItem,
} from './server/affiliateEventClient.ts';
import {
  getSwapStatus,
  isFirebaseToMongoSwapCompleted,
  loadSwapStateFromMongo,
  startFirebaseToMongoSwap,
  subscribeSwapProgress,
} from './server/firebaseToMongoSwapService.ts';
import { sanitizePhoneForPairing } from './src/utils/vivParser.ts';
import {
  getSeasonUpdateState,
  setSeasonUpdateEnabled,
  subscribeSeasonUpdates,
} from './server/seasonUpdateService.ts';
import {
  createCustomVideoGuide,
  deleteCustomVideoGuide,
  disableAllVideoGuides,
  getAllAdminVideoGuides,
  getPublicVideoGuides,
  subscribeVideoGuidesUpdates,
  updateVideoGuide,
  updateVideoGuideChannelSettings,
  verifyYouTubeVideoUrl,
} from './server/videoGuidesService.ts';
import { broadcastService } from './server/broadcastService.ts';
import { renderBroadcastMessage } from './src/utils/broadcast.ts';
import {
  FreeAccessScheduleError,
  activateFreeAccess,
  addFreeAccessSchedule,
  addFreeAccessSchedulesBatch,
  checkDueFreeAccessScheduleAction,
  deactivateFreeAccess,
  getFreeAccessAdminStatus,
  getFreeAccessPublicStatus,
  getFreeAccessState,
  getFreeAccessStateSync,
  removeFreeAccessSchedule,
  retireFreeAccessSchedules,
  runFreeAccessWizardChat,
  subscribeFreeAccessUpdates,
  updateFreeAccessSchedule,
} from './server/freeAccessService.ts';
import { resolveSubscriptionPauseInfo } from './src/utils/freeAccess.ts';
import {
  buildChannelInviteUrl,
  parseChannelInviteCode,
  parseOpenGraphChannelHtml,
} from './src/utils/channelCheck.ts';
import {
  applyCompanyUserAction,
  clearCompanyPendingQueue,
  dispatchCompanyRecoveryMessages,
  getCompanyHubSnapshot,
  hasAnyCompanyAutoSendEnabled,
  runCompanyAutoSendTick,
  updateCompanyGroupRule,
  type CompanyCustomerRecord,
} from './server/companyRecoveryService.ts';
import {
  VALID_RECOVERY_GROUP_IDS,
  type RecoveryGroupId,
} from './src/utils/companyRecovery.ts';
import {
  PaymentOrderHttpError,
  getCachedAdminCustomers,
  approvePaymentOrderByAdmin,
  createPaymentOrder,
  expireStalePaymentOrders,
  getAdminPaymentOrdersAndSuspensions,
  getCustomerPaymentOrders,
  invalidateAdminPaymentOrdersCache,
  patchCachedAdminCustomer,
  isAccountSuspended,
  reinstateAccountByAdmin,
  rejectPaymentOrderByAdmin,
  submitPaymentOrderTransfer,
  suspendAccountByAdmin,
  type CustomerSessionHooks,
} from './server/paymentOrdersService.ts';
import {
  bumpAdminSyncVersion,
  bumpAffiliateSync,
  subscribeAdminSyncVersion,
  subscribeAffiliateSync,
  subscribeConfigSyncVersion,
  subscribeUserSyncVersion,
} from './server/adminSyncVersion.ts';
import {
  createGlobalNotification,
  createNotification,
  dismissNotification,
  getNotificationPreferences,
  getPushDeliveryStats,
  getPushPublicConfig,
  listGlobalBroadcasts,
  listNotificationsForUser,
  listUserPushDevices,
  markAllNotificationsRead,
  markNotificationRead,
  registerPushToken,
  saveNotificationPreferences,
  sendPushNotification,
  unregisterPushToken,
  type PushPlatform,
} from './server/notificationService.ts';
import {
  MultiCustomerSessionManager,
  WorkerManagerError,
} from './server/sessionManager.ts';
import {
  ConnectingQueueService,
  resolveConnectingQueueConcurrency,
} from './server/connectingQueueService.ts';
import {
  AFFILIATE_COLLECTIONS,
  createInProcessAffiliateHandler,
  ensureAffiliateCollectionsAndIndexes,
  getAffiliateMongoContext,
  isAffiliateMongoContextFresh,
  loadAffiliateConfig,
  mountAffiliateRoutes,
  seedAffiliateDefaults,
  startAffiliateReconciler,
  type AffiliateMongoContext,
} from './server/affiliate/index.ts';
import { registerInProcessAffiliateHandler } from './server/affiliateEventClient.ts';
import {
  SessionStorageHttpError,
  getSessionBackupService,
  isSessionEffectivelyRevoked,
  readBaileysAuthBundleFromDir,
} from './server/sessionBackupService.ts';
import { getStorageConfigStatus, getStorageMetrics } from './server/r2StorageProvider.ts';
import { getFirestoreCostMetrics } from './server/groupSharedStateService.ts';
import { isEncryptionConfigured } from './server/sessionEncryption.ts';
import {
  DEFAULT_PUBLIC_SITE_URL,
  isHiddenRailwayOrigin,
  sanitizePublicSiteUrl,
} from './src/utils/branding.ts';
import {
  isAuthOrKeyError,
  isQuotaOrRateLimitError,
  isTransientModelError,
} from './server/geminiService.ts';
import {
  type PhantomAiStreamEvent,
  runPhantomGuestAssistant,
  runPhantomSupportAssistant,
} from './server/phantomAiAssistant.ts';
import { sanitizeNavigateTab } from './src/utils/phantomAi.ts';
import {
  deleteSavedAdminTemplate,
  generateAdminTemplatesWithAi,
  listSavedAdminTemplates,
  saveAdminTemplate,
} from './server/adminMessageTemplatesService.ts';
import { registerPublicSiteOrigin } from './server/linkPreviewService.ts';

const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

function resolvePublicSiteUrl(req?: express.Request): string {
  const configured = (process.env.APP_URL || process.env.PUBLIC_SITE_URL || '')
    .trim()
    .replace(/\/+$/, '');
  if (configured && /^https?:\/\//i.test(configured) && !isHiddenRailwayOrigin(configured)) {
    registerPublicSiteOrigin(configured);
    return configured;
  }
  if (req) {
    const rawHost = String(req.headers['x-forwarded-host'] || req.headers.host || '')
      .split(',')[0]
      .trim();
    if (rawHost && /^[a-z0-9.-]+(?::\d{1,5})?$/i.test(rawHost)) {
      const rawProto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https')
        .split(',')[0]
        .trim()
        .toLowerCase();
      const proto = rawProto === 'http' || rawProto === 'https' ? rawProto : 'https';
      const origin = `${proto}://${rawHost}`;
      if (!isHiddenRailwayOrigin(origin)) {
        registerPublicSiteOrigin(origin);
        return origin;
      }
    }
  }
  return DEFAULT_PUBLIC_SITE_URL;
}

function escapeHtmlAttr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeJsonStringValue(value: string): string {
  return JSON.stringify(value).slice(1, -1).replace(/</g, '\\u003c');
}

async function resolveRouteSeoForRequest(req: express.Request): Promise<{
  origin: string;
  canonicalUrl: string;
  meta: PageMetaEntry;
}> {
  const origin = resolvePublicSiteUrl(req).replace(/\/+$/, '');
  const rawUrl = req.originalUrl || req.url || '/';
  const qIndex = rawUrl.indexOf('?');
  const pathname = qIndex >= 0 ? rawUrl.slice(0, qIndex) : rawUrl;
  const search = qIndex >= 0 ? rawUrl.slice(qIndex) : '';
  const parsed = parsePageFromLocation(pathname, search);

  let hudPreview: { code: string; ruleCount: number } | null = null;
  if (parsed.key === 'hud' && parsed.hudCode) {
    hudPreview = await getPublicHudMetaSummary(parsed.hudCode).catch(() => null);
  }
  const referralCode =
    parsed.key === 'home' ? extractAffiliateReferralCode(search) : null;
  const meta = resolvePageMetaForRoute(parsed, hudPreview, { referralCode });
  const canonicalPath =
    parsed.key === 'hud' && parsed.hudCode
      ? `/h/${encodeURIComponent(parsed.hudCode)}`
      : parsed.key === 'home' && referralCode
        ? `/?ref=${encodeURIComponent(referralCode)}`
        : meta.shortPath;
  return {
    origin,
    canonicalUrl: `${origin}${canonicalPath}`,
    meta,
  };
}

function injectRouteSeoMeta(
  html: string,
  origin: string,
  meta: PageMetaEntry,
  canonicalUrl: string
): string {
  const safeOrigin = origin.replace(/\/+$/, '');
  const safeUrl = escapeHtmlAttr(canonicalUrl);
  const safeTitle = escapeHtmlAttr(meta.title);
  const safeDesc = escapeHtmlAttr(meta.description);
  const ogImageUrl = escapeHtmlAttr(`${safeOrigin}${meta.ogImage}`);
  const jsonTitle = escapeJsonStringValue(meta.title);
  const jsonDesc = escapeJsonStringValue(meta.description);
  const jsonUrl = escapeJsonStringValue(canonicalUrl);
  const jsonImage = escapeJsonStringValue(`${safeOrigin}${meta.ogImage}`);

  return html
    .replace(/<title>[^<]*<\/title>/i, `<title>${safeTitle}</title>`)
    .replace(/<meta name="description" content="[^"]*"\s*\/?>/i, `<meta name="description" content="${safeDesc}" />`)
    .replace(/<!--\s*PHANTOM_CANONICAL_LINK\s*-->/i, `<link rel="canonical" href="${safeUrl}" />`)
    .replace(/<link rel="canonical" href="[^"]*"\s*\/?>/i, `<link rel="canonical" href="${safeUrl}" />`)
    .replace(/<meta property="og:title" content="[^"]*"\s*\/?>/i, `<meta property="og:title" content="${safeTitle}" />`)
    .replace(/<meta property="og:description" content="[^"]*"\s*\/?>/i, `<meta property="og:description" content="${safeDesc}" />`)
    .replace(/<meta property="og:url" content="[^"]*"\s*\/?>/i, `<meta property="og:url" content="${safeUrl}" />`)
    .replace(/<meta property="og:image" content="[^"]*"\s*\/?>/i, `<meta property="og:image" content="${ogImageUrl}" />`)
    .replace(/<meta property="og:image:secure_url" content="[^"]*"\s*\/?>/i, `<meta property="og:image:secure_url" content="${ogImageUrl}" />`)
    .replace(/<meta property="og:image:alt" content="[^"]*"\s*\/?>/i, `<meta property="og:image:alt" content="${safeTitle}" />`)
    .replace(/<meta name="twitter:title" content="[^"]*"\s*\/?>/i, `<meta name="twitter:title" content="${safeTitle}" />`)
    .replace(/<meta name="twitter:description" content="[^"]*"\s*\/?>/i, `<meta name="twitter:description" content="${safeDesc}" />`)
    .replace(/<meta name="twitter:image" content="[^"]*"\s*\/?>/i, `<meta name="twitter:image" content="${ogImageUrl}" />`)
    .replace(/<meta name="twitter:image:alt" content="[^"]*"\s*\/?>/i, `<meta name="twitter:image:alt" content="${safeTitle}" />`)
    .replace(/"alternateName":\s*"[^"]*"/, `"alternateName": "${jsonTitle}"`)
    .replace(/"description":\s*"[^"]*"/, `"description": "${jsonDesc}"`)
    .replace(/"url":\s*"(?:\/|https?:\/\/[^"]+)"/, `"url": "${jsonUrl}"`)
    .replace(/"image":\s*"(?:\/[^"]+\.png|https?:\/\/[^"]+\.png)"/, `"image": "${jsonImage}"`);
}

// Lightweight in-memory sliding-window rate limiter factory
function createRateLimiter(maxAttempts: number, windowMs: number) {
  const buckets = new Map<string, { count: number; resetAt: number }>();
  return (key: string): boolean => {
    const now = Date.now();
    const bucket = buckets.get(key);
    if (!bucket || now > bucket.resetAt) {
      buckets.set(key, { count: 1, resetAt: now + windowMs });
      return true;
    }
    if (bucket.count >= maxAttempts) {
      return false;
    }
    bucket.count += 1;
    return true;
  };
}

const checkRegisterRateLimit = createRateLimiter(10, 10 * 60 * 1000);
const checkPairingRateLimit = createRateLimiter(12, 5 * 60 * 1000);
const checkPaymentOrderRateLimit = createRateLimiter(15, 10 * 60 * 1000);
const checkLicenseRateLimit = createRateLimiter(10, 10 * 60 * 1000);
const checkDiagnosticRateLimit = createRateLimiter(20, 60 * 1000);
const checkPushRegisterRateLimit = createRateLimiter(20, 5 * 60 * 1000);
const checkPushTestRateLimit = createRateLimiter(5, 5 * 60 * 1000);

function collectMissingRequiredEnvVars(params: {
  adminConfigured: boolean;
  storageConfigured: boolean;
  encryptionConfigured: boolean;
  vapidKeyConfigured: boolean;
}): string[] {
  const missing: string[] = [];
  if (!params.adminConfigured) {
    missing.push('FIREBASE_SERVICE_ACCOUNT_JSON');
  }
  if (!params.storageConfigured) {
    missing.push('B2_KEY_ID', 'B2_APPLICATION_KEY', 'B2_BUCKET_NAME', 'B2_ENDPOINT');
  }
  if (!params.encryptionConfigured) {
    missing.push('SESSION_ENCRYPTION_KEY');
  }
  if (!params.vapidKeyConfigured) {
    missing.push('FIREBASE_VAPID_KEY');
  }
  return missing;
}

function sendKnownError(res: express.Response, err: unknown, fallback: string, code = 'SERVER_ERROR') {
  if (
    err instanceof SubscriptionHttpError ||
    err instanceof PaymentOrderHttpError ||
    err instanceof SessionStorageHttpError ||
    err instanceof WorkerManagerError ||
    err instanceof RegistrationHttpError
  ) {
    res.status(err.status).json({ error: err.message, code: err.code });
    return;
  }
  const status =
    typeof (err as { statusCode?: unknown })?.statusCode === 'number'
      ? (err as { statusCode: number }).statusCode
      : 500;
  res.status(status).json({
    error: err instanceof Error ? err.message : fallback,
    code,
  });
}

async function bootstrap() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  const allowedCorsOrigins = new Set<string>();
  const addAllowedOrigin = (raw: string | undefined) => {
    if (!raw) return;
    for (const token of raw.split(',')) {
      const trimmed = token.trim().replace(/\/+$/, '');
      if (!trimmed || trimmed === '*') continue;
      try {
        const parsed = new URL(trimmed);
        if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
          allowedCorsOrigins.add(parsed.origin);
        }
      } catch {
        // Ignore invalid origin entries
      }
    }
  };
  addAllowedOrigin(process.env.ALLOWED_ORIGINS);
  addAllowedOrigin(process.env.PUBLIC_SITE_URL);
  addAllowedOrigin(process.env.APP_URL);
  addAllowedOrigin(DEFAULT_PUBLIC_SITE_URL);

  const isAllowedOrigin = (
    originHeader: string | undefined,
    hostHeader: string | undefined,
    forwardedHostHeader?: string | string[] | undefined
  ): boolean => {
    if (!originHeader) return true;
    const normalized = originHeader.trim().replace(/\/+$/, '');
    if (!normalized) return true;
    try {
      const parsedOrigin = new URL(normalized);
      const originHost = parsedOrigin.host.toLowerCase();
      if (hostHeader && originHost === hostHeader.toLowerCase()) {
        return true;
      }
      if (forwardedHostHeader) {
        const rawFwd = Array.isArray(forwardedHostHeader)
          ? forwardedHostHeader.join(',')
          : forwardedHostHeader;
        for (const candidate of rawFwd.split(',')) {
          const clean = candidate.trim().toLowerCase();
          if (clean && originHost === clean) {
            return true;
          }
        }
      }
      if (allowedCorsOrigins.has(parsedOrigin.origin)) {
        return true;
      }
      return false;
    } catch {
      return false;
    }
  };

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');

    const reqOrigin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
    if (reqOrigin && allowedCorsOrigins.size > 0) {
      res.append('Vary', 'Origin');
      const allowed = isAllowedOrigin(
        reqOrigin,
        req.headers.host,
        req.headers['x-forwarded-host']
      );
      if (allowed) {
        res.setHeader('Access-Control-Allow-Origin', reqOrigin);
        res.setHeader(
          'Access-Control-Allow-Headers',
          'Authorization, Content-Type, X-Requested-With, Cache-Control, Pragma, Expires, If-None-Match'
        );
        res.setHeader(
          'Access-Control-Expose-Headers',
          'Content-Length, Content-Disposition, ETag'
        );
        res.setHeader(
          'Access-Control-Allow-Methods',
          'GET, POST, PUT, PATCH, DELETE, OPTIONS'
        );
        res.setHeader('Access-Control-Max-Age', '86400');
      }
      if (req.method === 'OPTIONS') {
        res.status(allowed ? 204 : 403).end();
        return;
      }
    }
    next();
  });

  // Lightweight built-in gzip compression (zero extra dependencies) to cut egress
  // for JSON API payloads, HTML, JS, CSS, and SVG without buffering SSE streams.
  const COMPRESSIBLE_TYPE_RE =
    /^(?:application\/(?:json|javascript|manifest\+json)|text\/(?:html|css|javascript|plain|xml)|image\/svg\+xml)/i;
  app.use((req, res, next) => {
    const acceptEncoding = String(req.headers['accept-encoding'] || '');
    if (req.method === 'HEAD' || !acceptEncoding.includes('gzip')) {
      next();
      return;
    }
    const origSend = res.send.bind(res);
    res.send = function (body?: unknown) {
      if (
        res.headersSent ||
        res.getHeader('Content-Encoding') ||
        body === undefined ||
        body === null
      ) {
        return origSend(body);
      }
      const contentType = String(res.getHeader('Content-Type') || '');
      if (contentType.includes('text/event-stream')) {
        return origSend(body);
      }
      let buf: Buffer | null = null;
      if (Buffer.isBuffer(body)) {
        buf = body;
      } else if (typeof body === 'string') {
        buf = Buffer.from(body, 'utf8');
      } else if (typeof body === 'object') {
        const serialized = JSON.stringify(body);
        if (!contentType) {
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
        }
        buf = Buffer.from(serialized, 'utf8');
      }
      const effectiveType = String(res.getHeader('Content-Type') || '');
      if (!buf || buf.length < 1024 || !COMPRESSIBLE_TYPE_RE.test(effectiveType)) {
        return origSend(body);
      }
      const compressed = zlib.gzipSync(buf, { level: 4 });
      if (compressed.length >= buf.length) {
        return origSend(body);
      }
      res.setHeader('Content-Encoding', 'gzip');
      res.append('Vary', 'Accept-Encoding');
      res.removeHeader('Content-Length');
      res.setHeader('Content-Length', String(compressed.length));
      return origSend(compressed);
    };
    next();
  });
  const defaultJsonParser = express.json({
    limit: '128kb',
    verify: (req, _res, buf) => {
      if (req.url && req.url.startsWith('/api/internal/')) {
        (req as express.Request & { rawBody?: string }).rawBody = buf.toString('utf8');
      }
    },
  });
  const vaultJsonParser = express.json({ limit: '15mb' });
  const videoGuideJsonParser = express.json({ limit: '512kb' });
  app.use((req, res, next) => {
    if (req.method === 'POST' && req.path === '/api/whatsapp/session-vault/import') {
      next();
      return;
    }
    if (
      (req.method === 'POST' && req.path === '/api/admin/video-guides') ||
      (req.method === 'PUT' &&
        req.path.startsWith('/api/admin/video-guides/') &&
        req.path !== '/api/admin/video-guides/channel')
    ) {
      next();
      return;
    }
    defaultJsonParser(req, res, next);
  });

  let connectingQueueRef: ConnectingQueueService | null = null;
  const adminWsClients = new Set<WebSocket>();
  const allWsClients = new Set<WebSocket>();
  const userWsClients = new Map<string, Set<WebSocket>>();
  const broadcastWsJson = (clients: Set<WebSocket>, payload: Record<string, unknown>) => {
    if (clients.size === 0) return;
    const raw = JSON.stringify(payload);
    for (const client of clients) {
      if (client.readyState === WebSocket.OPEN) {
        try {
          client.send(raw);
        } catch {
          // Non-fatal dead socket
        }
      }
    }
  };
  const notifyUserLicenseChanged = (uid: string, reason?: string) => {
    const clients = userWsClients.get(uid);
    if (!clients || clients.size === 0) return;
    broadcastWsJson(clients, {
      type: 'license_updated',
      uid,
      reason: reason || null,
      at: new Date().toISOString(),
    });
  };

  // Preload one-time swap status into RAM before serving traffic or running queues
  // so exclusive MongoDB routing is active from request #1 (bounded at 6s so boot never hangs).
  await Promise.race([
    loadSwapStateFromMongo().catch(() => undefined),
    new Promise<void>((resolve) => {
      const t = setTimeout(resolve, 6_000);
      if (typeof t.unref === 'function') t.unref();
    }),
  ]);

  // Automatic one-time Firebase -> MongoDB swap on boot (gentle 100-doc batches, no button needed).
  // Once completed, system:firebase_to_mongo_swap === 'completed' in MongoDB stops it permanently.
  if (isMongoAppStateConfigured() && !isFirebaseToMongoSwapCompleted()) {
    void startFirebaseToMongoSwap('system-auto-boot')
      .then((res) => {
        if (res.ok && !res.alreadyCompleted && !res.alreadyRunning) {
          console.log('[PHANTOM][auto-swap] Automatic one-time Firebase -> MongoDB swap finished.');
        }
      })
      .catch((err) => {
        console.warn(
          '[PHANTOM][auto-swap] Background auto-swap deferred:',
          err instanceof Error ? err.message : String(err)
        );
      });
  }

  // Persistent MongoDB emailVerified cache with one-way latch (true never re-queries Firebase Auth).
  const EMAIL_VERIFIED_DOC_ID = 'system:email_verified_cache';
  const emailVerifiedCache = new Map<string, { verified: boolean; atMs: number }>();
  const EMAIL_VERIFIED_CACHE_TTL_MS = 30 * 60_000;
  let emailVerifiedPersistTimer: ReturnType<typeof setTimeout> | null = null;
  const loadEmailVerifiedCacheFromMongo = async () => {
    if (!isMongoAppStateConfigured()) return;
    try {
      const data = await mongoGetAppStateDoc(EMAIL_VERIFIED_DOC_ID);
      if (!data) return;
      for (const [uid, entry] of Object.entries(data)) {
        if (!uid || !entry || typeof entry !== 'object') continue;
        const e = entry as { verified?: unknown; atMs?: unknown };
        if (typeof e.verified === 'boolean') {
          emailVerifiedCache.set(uid, {
            verified: e.verified,
            atMs: typeof e.atMs === 'number' && Number.isFinite(e.atMs) ? e.atMs : Date.now(),
          });
        }
      }
    } catch {
      // Non-fatal
    }
  };
  const persistEmailVerifiedCacheSoon = () => {
    if (!isMongoAppStateConfigured() || emailVerifiedPersistTimer) return;
    emailVerifiedPersistTimer = setTimeout(() => {
      emailVerifiedPersistTimer = null;
      const payload: Record<string, unknown> = {};
      for (const [uid, entry] of emailVerifiedCache.entries()) {
        payload[uid] = entry;
      }
      void mongoUpsertAppStateDoc(EMAIL_VERIFIED_DOC_ID, 'email_verified_cache', payload).catch(
        () => undefined
      );
    }, 1500);
    if (typeof emailVerifiedPersistTimer.unref === 'function') {
      emailVerifiedPersistTimer.unref();
    }
  };
  const recordEmailVerifiedState = (uid: string, verified: boolean, nowMs = Date.now()): boolean => {
    const prev = emailVerifiedCache.get(uid);
    // One-way latch: once verified is true, never flip back unless explicit Sync Auth forces it
    const nextVerified = prev?.verified ? true : verified;
    const changed = !prev || prev.verified !== nextVerified;
    emailVerifiedCache.set(uid, { verified: nextVerified, atMs: nowMs });
    if (changed) persistEmailVerifiedCacheSoon();
    return changed;
  };
  await Promise.race([
    loadEmailVerifiedCacheFromMongo(),
    new Promise<void>((resolve) => {
      const t = setTimeout(resolve, 4_000);
      if (typeof t.unref === 'function') t.unref();
    }),
  ]);

  const sessionBackups = getSessionBackupService();
  const sessionManager = new MultiCustomerSessionManager({
    sessionBackups,
    onWorkerConnected: (uid) => {
      connectingQueueRef?.markUserConnected(uid);
      bumpAdminSyncVersion();
    },
    onWorkerRevoked: (uid, reason) => {
      connectingQueueRef?.markUserLoggedOut(
        uid,
        reason || 'Your WhatsApp session was logged out on your phone.'
      );
      bumpAdminSyncVersion();
    },
    onWorkerExpiredPause: (uid, reason) => {
      connectingQueueRef?.markUserNoLicense(
        uid,
        reason || 'Licence expired — bot paused.'
      );
      bumpAdminSyncVersion();
    },
  });

  const triggerSingleUserLiveReconnect = (
    uid: string,
    overrides?: {
      subscriptionStatus?: string;
      isLifetime?: boolean;
      expiresAt?: string | null;
      trialExpiresAt?: string | null;
      accountStatus?: string;
    }
  ) => {
    if (!uid || !connectingQueueRef) return;
    clearAutoReconnectCache(uid);
    void (async () => {
      try {
        const currentSeason = await getSeasonUpdateState().catch(() => null);
        if (currentSeason) {
          broadcastWsJson(allWsClients, { type: 'season_update', payload: currentSeason });
        }
        const [meta, existingWorker] = await Promise.all([
          sessionBackups.getSessionMetadata?.(uid).catch(() => null) ?? Promise.resolve(null),
          Promise.resolve(sessionManager.getExistingWorker(uid)),
        ]);
        const snap = existingWorker?.getSnapshot() ?? null;
        const metaHasBackup = Boolean(
          meta && ((meta.backupVersion ?? 0) > 0 || meta.latestObjectKey || meta.objectKey)
        );
        const metaRevoked = meta ? isSessionEffectivelyRevoked(meta) : false;
        const cachedCustomers = getCachedAdminCustomers();
        const found = cachedCustomers.find((c) => c.uid === uid);

        await connectingQueueRef!.enqueueSingleUserReconnect({
          uid,
          fullName: found?.fullName ?? null,
          email: found?.email ?? null,
          phoneNumberNormalized: found?.phoneNumberNormalized ?? null,
          role: found?.role ?? 'customer',
          accountStatus: overrides?.accountStatus ?? 'active',
          subscriptionStatus: overrides?.subscriptionStatus ?? 'active',
          isLifetime: overrides?.isLifetime ?? found?.isLifetime ?? false,
          expiresAt: overrides?.expiresAt ?? found?.expiresAt ?? null,
          trialExpiresAt: overrides?.trialExpiresAt ?? found?.trialExpiresAt ?? null,
          hasSavedSession: Boolean(
            found?.hasSavedSession || snap?.hasSavedSession || metaHasBackup
          ),
          sessionRevoked: Boolean(
            (snap?.removedFromPhone && snap.failureCategory === 'auth_revoked') || metaRevoked
          ),
          isAlreadyConnected: Boolean(snap?.socketLive || snap?.status === 'connected'),
        });
      } catch (err) {
        console.warn('[live-reconnect] failed to trigger single-user reconnect:', {
          uid,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    })();
  };

  const autoReconnectCache = new Map<string, { allowed: boolean; expiresAtMs: number }>();
  const clearAutoReconnectCache = (uid: string) => {
    autoReconnectCache.delete(uid);
  };

  const sessionHooks: CustomerSessionHooks = {
    disconnectCustomerNonDestructive: (uid) =>
      sessionManager.disconnectCustomerNonDestructive(uid),
    updateCustomerLicenseIfLoaded: (uid, config) =>
      sessionManager.updateCustomerLicenseIfLoaded(uid, config),
    reconnectCustomerIfLoaded: (uid) =>
      sessionManager.ensureCustomerReconnected(uid),
    ensureCustomerReconnected: (uid, licenseConfig) =>
      sessionManager.ensureCustomerReconnected(uid, licenseConfig),
    onAccessChanged: (uid) => {
      clearAutoReconnectCache(uid);
      notifyUserLicenseChanged(uid);
    },
    onLicenseExpired: (uid, reason) => {
      clearAutoReconnectCache(uid);
      connectingQueueRef?.markUserNoLicense(uid, reason);
      patchCachedAdminCustomer(uid, { subscriptionStatus: 'expired' });
      invalidateAdminPaymentOrdersCache({ hard: true });
      invalidateAdminOverviewCache({ hard: true });
      notifyUserLicenseChanged(uid, reason);
    },
  };

  // --- Public Readiness, Auth Health, Safe Diagnostics & SEO Crawlers ---
  let cachedFirebaseDiag: { expiresAt: number; payload: Record<string, unknown> } | null = null;

  let canAutoReconnectUidRef: (uid: string) => Promise<boolean> = async () => false;

  app.get('/api/health', (_req, res) => {
    const authHealth = getAuthHealth();
    const storageStatus = getStorageConfigStatus();
    const encryptionConfigured = isEncryptionConfigured();
    const pushConfig = getPushPublicConfig();
    const usingLocalOrMockFallback = !storageStatus.configured && storageStatus.provider === 'mock';
    const missingEnvVars = collectMissingRequiredEnvVars({
      adminConfigured: authHealth.adminConfigured,
      storageConfigured: storageStatus.configured,
      encryptionConfigured,
      vapidKeyConfigured: pushConfig.vapidKeyConfigured,
    });
    const mem = process.memoryUsage();
    const workersOverview = sessionManager.getAdminWorkersOverview();
    res.json({
      ok: true,
      nodeEnv: process.env.NODE_ENV || 'development',
      port: PORT,
      uptimeSeconds: Math.round(process.uptime()),
      publicSiteUrl: resolvePublicSiteUrl(),
      memory: {
        rssMb: Number((mem.rss / (1024 * 1024)).toFixed(1)),
        heapUsedMb: Number((mem.heapUsed / (1024 * 1024)).toFixed(1)),
        heapTotalMb: Number((mem.heapTotal / (1024 * 1024)).toFixed(1)),
      },
      workers: {
        active: workersOverview.activeWorkers,
        connected: workersOverview.connectedWorkers,
        reconnecting: workersOverview.reconnectingWorkers,
        maxConcurrent: workersOverview.maxConcurrentWorkers,
        queuedRecoveries: workersOverview.reconnectionQueue.queuedCount,
        failedRecoveries: workersOverview.reconnectionQueue.totalFailedRecoveries,
      },
      firestoreMetrics: getFirestoreCostMetrics(),
      storageMetrics: getStorageMetrics(),
      firebaseAdminConfigured: authHealth.adminConfigured,
      firebaseProjectId: authHealth.projectId,
      firebaseProjectMatches: authHealth.projectMatches,
      firebaseCredentialsSource: authHealth.credentialsSource,
      firebaseErrorStage: authHealth.errorStage,
      firebaseStatusMessage: authHealth.adminStatusMessage,
      firebaseDiagnostics: authHealth.diagnostics,
      storageProvider: storageStatus.provider,
      storageConfigured: storageStatus.configured,
      b2Configured: storageStatus.b2Configured,
      r2Configured: storageStatus.r2Configured,
      storageUsingFallback: usingLocalOrMockFallback,
      storageError: storageStatus.productionError,
      encryptionConfigured,
      fcmVapidConfigured: pushConfig.vapidKeyConfigured,
      fcmConfigured: pushConfig.fcmConfigured,
      affiliateModuleReady: Boolean(affiliateInitialized && affiliateMongoContext),
      affiliateSecretsReady: affiliateConfig.secretsReady,
      affiliateProgramDefaultClosed: true,
      missingEnvVars,
    });
  });

  app.get('/api/diagnostics/firebase', async (req, res) => {
    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    if (!checkDiagnosticRateLimit(clientIp)) {
      res.status(429).json({
        ok: false,
        code: 'RATE_LIMITED',
        error: 'Too many diagnostic requests. Please wait a moment.',
      });
      return;
    }

    const now = Date.now();
    if (cachedFirebaseDiag && now < cachedFirebaseDiag.expiresAt) {
      res.json(cachedFirebaseDiag.payload);
      return;
    }

    const authHealth = getAuthHealth();
    const storageStatus = getStorageConfigStatus();
    const encryptionConfigured = isEncryptionConfigured();
    const pushConfig = getPushPublicConfig();
    const firestoreProbe = await probeFirestoreConnectivity(4000);
    const usingLocalOrMockFallback = !storageStatus.configured && storageStatus.provider === 'mock';
    const missingRequiredEnvVars = collectMissingRequiredEnvVars({
      adminConfigured: authHealth.adminConfigured,
      storageConfigured: storageStatus.configured,
      encryptionConfigured,
      vapidKeyConfigured: pushConfig.vapidKeyConfigured,
    });

    const payload = {
      ok: Boolean(
        authHealth.adminConfigured &&
          authHealth.projectMatches &&
          firestoreProbe.reachable &&
          !usingLocalOrMockFallback
      ),
      nodeEnv: process.env.NODE_ENV || 'development',
      publicSiteUrl: resolvePublicSiteUrl(),
      checkedAt: new Date(now).toISOString(),
      firebase: {
        adminInitialized: authHealth.adminConfigured,
        projectId: authHealth.projectId,
        expectedProjectId: authHealth.expectedProjectId,
        projectMatches: authHealth.projectMatches,
        databaseId: authHealth.databaseId,
        credentialsSource: authHealth.credentialsSource,
        errorStage: authHealth.errorStage,
        statusMessage: authHealth.adminStatusMessage,
        firestoreReachable: firestoreProbe.reachable,
        firestoreError: firestoreProbe.error,
        firestoreLatencyMs: firestoreProbe.latencyMs,
        messagingReady: pushConfig.fcmConfigured,
        vapidKeyConfigured: pushConfig.vapidKeyConfigured,
        safeEnvDiagnostics: authHealth.diagnostics,
      },
      storage: {
        provider: storageStatus.provider,
        configured: storageStatus.configured,
        b2Configured: storageStatus.b2Configured,
        r2Configured: storageStatus.r2Configured,
        usingLocalOrMockFallback,
        storageError: storageStatus.productionError,
        metrics: getStorageMetrics(),
      },
      firestoreMetrics: getFirestoreCostMetrics(),
      encryptionConfigured,
      missingRequiredEnvVars,
    };

    cachedFirebaseDiag = { expiresAt: now + 15_000, payload };
    res.setHeader('Cache-Control', 'no-store');
    res.json(payload);
  });

  app.get('/api/auth/health', (_req, res) => {
    res.json(getAuthHealth());
  });

  app.get('/robots.txt', (req, res) => {
    const origin = resolvePublicSiteUrl(req);
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(`User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /ws/\n\nSitemap: ${origin}/sitemap.xml\n`);
  });

  app.get('/sitemap.xml', (req, res) => {
    const origin = escapeHtmlAttr(resolvePublicSiteUrl(req).replace(/\/+$/, ''));
    const urlsXml = PUBLIC_SITEMAP_META_LIST.map((entry) => {
      const priority =
        entry.key === 'home'
          ? '1.0'
          : entry.key === 'dashboard' ||
              entry.key === 'pair' ||
              entry.key === 'groups' ||
              entry.key === 'autoreply' ||
              entry.key === 'subscription' ||
              entry.key === 'affiliate' ||
              entry.key === 'guides'
            ? '0.9'
            : entry.key === 'automation' ||
                entry.key === 'security' ||
                entry.key === 'vault' ||
                entry.key === 'broadcast'
              ? '0.8'
              : '0.7';
      return `  <url>\n    <loc>${origin}${escapeHtmlAttr(entry.shortPath)}</loc>\n    <changefreq>weekly</changefreq>\n    <priority>${priority}</priority>\n  </url>`;
    }).join('\n');
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(
      `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urlsXml}\n</urlset>\n`
    );
  });

  app.get('/og-image.png', (_req, res) => {
    const filePath = isProd
      ? path.resolve(process.cwd(), 'dist', 'og-image.png')
      : path.resolve(process.cwd(), 'public', 'og-image.png');
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.sendFile(filePath, (err) => {
      if (err && !res.headersSent) {
        res.status(404).end();
      }
    });
  });

  app.post('/api/auth/register', async (req, res) => {
    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    if (!checkRegisterRateLimit(clientIp)) {
      res.status(429).json({
        code: 'RATE_LIMITED',
        error: 'Too many registration attempts. Please wait a few minutes and try again.',
      });
      return;
    }

    try {
      const profile = await registerCustomerAccount({
        fullName: typeof req.body?.fullName === 'string' ? req.body.fullName : '',
        email: typeof req.body?.email === 'string' ? req.body.email : '',
        countryDialCode:
          typeof req.body?.countryDialCode === 'string' ? req.body.countryDialCode : '',
        phoneNumber: typeof req.body?.phoneNumber === 'string' ? req.body.phoneNumber : '',
        password: typeof req.body?.password === 'string' ? req.body.password : '',
        confirmPassword:
          typeof req.body?.confirmPassword === 'string' ? req.body.confirmPassword : '',
        referralConfirmationToken:
          typeof req.body?.referralConfirmationToken === 'string'
            ? req.body.referralConfirmationToken
            : undefined,
      });
      invalidateAdminOverviewCache();
      invalidateAdminPaymentOrdersCache();
      res.status(201).json({ profile });
    } catch (err) {
      sendKnownError(res, err, 'Failed to create account. Please try again.', 'REGISTRATION_FAILED');
    }
  });

  app.get('/api/auth/me', requireAuthenticatedUser, async (req, res) => {
    const authUser = req.authUser!;
    try {
      const { profile, adminConfigured } = await syncAndGetServerProfile(authUser);
      // Free real-time update straight from verified Firebase ID token — zero adminAuth.getUsers calls!
      const changed = recordEmailVerifiedState(authUser.uid, Boolean(authUser.emailVerified));
      if (changed && authUser.emailVerified) {
        invalidateAdminPaymentOrdersCache({ hard: true });
        bumpAdminSyncVersion();
      }
      res.json({
        user: {
          uid: authUser.uid,
          email: authUser.email,
          emailVerified: authUser.emailVerified,
          name: authUser.name,
        },
        profile,
        adminConfigured,
      });
    } catch {
      res.status(500).json({
        error: 'Unable to load account profile from server.',
      });
    }
  });

  // --- Phase 5: Persistent Customer & Admin Notification Center ---
  app.get('/api/notifications', requireAuthenticatedUser, async (req, res) => {
    try {
      const admin = await isUserAdmin(req.authUser!.uid, req.authUser);
      const data = await listNotificationsForUser({
        uid: req.authUser!.uid,
        isAdmin: admin,
      });
      res.json(data);
    } catch (err) {
      sendKnownError(res, err, 'Failed to load notifications.', 'NOTIFICATIONS_ERROR');
    }
  });

  app.post('/api/notifications/:id/read', requireAuthenticatedUser, async (req, res) => {
    try {
      const admin = await isUserAdmin(req.authUser!.uid, req.authUser);
      const ok = await markNotificationRead({
        notificationId: req.params.id,
        uid: req.authUser!.uid,
        isAdmin: admin,
      });
      if (!ok) {
        res.status(404).json({ error: 'Notification not found.', code: 'NOT_FOUND' });
        return;
      }
      res.json({ ok: true });
    } catch (err) {
      sendKnownError(res, err, 'Failed to mark notification as read.', 'NOTIFICATIONS_ERROR');
    }
  });

  app.post('/api/notifications/read-all', requireAuthenticatedUser, async (req, res) => {
    try {
      const admin = await isUserAdmin(req.authUser!.uid, req.authUser);
      const updated = await markAllNotificationsRead({
        uid: req.authUser!.uid,
        isAdmin: admin,
      });
      res.json({ ok: true, updated });
    } catch (err) {
      sendKnownError(res, err, 'Failed to mark notifications as read.', 'NOTIFICATIONS_ERROR');
    }
  });

  app.post('/api/notifications/:id/dismiss', requireAuthenticatedUser, async (req, res) => {
    try {
      const admin = await isUserAdmin(req.authUser!.uid, req.authUser);
      const ok = await dismissNotification({
        notificationId: req.params.id,
        uid: req.authUser!.uid,
        isAdmin: admin,
      });
      if (!ok) {
        res.status(404).json({ error: 'Notification not found.', code: 'NOT_FOUND' });
        return;
      }
      res.json({ ok: true });
    } catch (err) {
      sendKnownError(res, err, 'Failed to dismiss notification.', 'NOTIFICATIONS_ERROR');
    }
  });

  // --- Notification Preferences (Per-User, Persisted Server-Side) ---
  app.get('/api/notifications/preferences', requireAuthenticatedUser, async (req, res) => {
    try {
      const preferences = await getNotificationPreferences(req.authUser!.uid);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ preferences });
    } catch (err) {
      sendKnownError(res, err, 'Failed to load notification preferences.', 'PREFS_ERROR');
    }
  });

  app.put('/api/notifications/preferences', requireAuthenticatedUser, async (req, res) => {
    try {
      const preferences = await saveNotificationPreferences(req.authUser!.uid, req.body ?? {});
      res.json({ preferences });
    } catch (err) {
      sendKnownError(res, err, 'Failed to save notification preferences.', 'PREFS_ERROR');
    }
  });

  // --- Genuine FCM Web Push Registration & Self-Test Routes ---
  app.get('/api/notifications/push/config', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(getPushPublicConfig());
  });

  app.get('/api/notifications/push/status', requireVerifiedUser, async (req, res) => {
    try {
      const devices = await listUserPushDevices(req.authUser!.uid);
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        deviceCount: devices.length,
        devices,
        ...getPushPublicConfig(),
      });
    } catch (err) {
      sendKnownError(res, err, 'Failed to load push registration status.', 'PUSH_STATUS_ERROR');
    }
  });

  app.post('/api/notifications/push/register', requireVerifiedUser, async (req, res) => {
    if (!checkPushRegisterRateLimit(req.authUser!.uid)) {
      res.status(429).json({
        code: 'RATE_LIMITED',
        error: 'Too many push registration attempts. Please wait a moment.',
      });
      return;
    }
    const token = typeof req.body?.token === 'string' ? req.body.token : '';
    const previousToken =
      typeof req.body?.previousToken === 'string' ? req.body.previousToken : null;
    const rawPlatform = typeof req.body?.platform === 'string' ? req.body.platform : 'unknown';
    const platform: PushPlatform =
      rawPlatform === 'android' || rawPlatform === 'ios' || rawPlatform === 'desktop'
        ? rawPlatform
        : 'unknown';
    try {
      const admin = await isUserAdmin(req.authUser!.uid, req.authUser);
      const saved = await registerPushToken({
        uid: req.authUser!.uid,
        email: req.authUser!.email,
        isAdmin: admin,
        token,
        previousToken,
        platform,
        isStandalone: Boolean(req.body?.isStandalone),
        userAgent: req.get('user-agent') || null,
      });
      res.status(201).json({ ok: true, ...saved });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to register push device.',
        code: 'PUSH_REGISTER_FAILED',
      });
    }
  });

  app.post('/api/notifications/push/unregister', requireVerifiedUser, async (req, res) => {
    const token = typeof req.body?.token === 'string' ? req.body.token : '';
    try {
      const removed = await unregisterPushToken({
        uid: req.authUser!.uid,
        token,
      });
      res.json({ ok: true, removed });
    } catch (err) {
      sendKnownError(res, err, 'Failed to unregister push device.', 'PUSH_UNREGISTER_ERROR');
    }
  });

  app.post('/api/notifications/push/test', requireVerifiedUser, async (req, res) => {
    if (!checkPushTestRateLimit(req.authUser!.uid)) {
      res.status(429).json({
        code: 'RATE_LIMITED',
        error: 'Please wait a moment before sending another test push.',
      });
      return;
    }
    try {
      const result = await sendPushNotification({
        recipientRole: 'customer',
        recipientUid: req.authUser!.uid,
        type: 'push_test',
        title: 'PHANTOM Push Active',
        message: 'Real-time Firebase Cloud Messaging alerts are connected to this device.',
        severity: 'info',
        linkTab: 'notifications',
      });
      res.json({
        ok: result.sent > 0,
        ...result,
      });
    } catch (err) {
      sendKnownError(res, err, 'Failed to send test push notification.', 'PUSH_TEST_ERROR');
    }
  });

  // --- Central Seasonal Update Status (public so Sign-in screen themes smoothly too) ---
  app.get('/api/season/status', async (_req, res) => {
    try {
      const seasonUpdate = await getSeasonUpdateState();
      res.json(seasonUpdate);
    } catch (err) {
      sendKnownError(res, err, 'Failed to load seasonal update status.', 'SEASON_ERROR');
    }
  });

  // --- Public Video Guides (strictly returns ONLY switched-ON guides) ---
  app.get('/api/video-guides', async (_req, res) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const snapshot = await getPublicVideoGuides();
      res.json(snapshot);
    } catch (err) {
      sendKnownError(res, err, 'Failed to load video guides.', 'VIDEO_GUIDES_ERROR');
    }
  });

  // --- Global Free Access Status (public so banner updates immediately across all tabs) ---
  app.get('/api/free-access/status', async (_req, res) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const status = await getFreeAccessPublicStatus(Date.now());
      res.json(status);
    } catch (err) {
      sendKnownError(res, err, 'Failed to load free access status.', 'FREE_ACCESS_ERROR');
    }
  });

  // Zero-DB-read version endpoints so browsers keep data cached locally forever
  // and only re-fetch when an actual change occurs.
  app.get('/api/public/sync-version', async (_req, res) => {
    const { getPublicConfigVersion } = await import('./server/adminSyncVersion.ts');
    res.setHeader('Cache-Control', 'no-store');
    res.json(getPublicConfigVersion());
  });

  app.get('/api/sync-version', requireAuthenticatedUser, async (req, res) => {
    const { getSyncVersionsForUser } = await import('./server/adminSyncVersion.ts');
    res.setHeader('Cache-Control', 'no-store');
    res.json(getSyncVersionsForUser(req.authUser!.uid));
  });

  // --- Phase 3 & 5: Customer Subscription, OPay Payment Orders & Licence Endpoints ---
  app.get('/api/subscriptions/plans', requireAuthenticatedUser, async (_req, res) => {
    try {
      const [result, seasonUpdate] = await Promise.all([
        getPlans(false),
        getSeasonUpdateState(),
      ]);
      res.json({ ...result, seasonUpdate });
    } catch (err) {
      sendKnownError(res, err, 'Failed to load subscription plans.', 'SUBSCRIPTION_ERROR');
    }
  });

  app.get('/api/subscriptions/payment-details', requireVerifiedUser, async (_req, res) => {
    try {
      const result = await getBankPaymentDetails();
      res.json(result);
    } catch (err) {
      sendKnownError(res, err, 'Failed to load bank payment details.', 'SUBSCRIPTION_ERROR');
    }
  });

  app.get('/api/subscriptions/me', requireAuthenticatedUser, async (req, res) => {
    try {
      const dashboard = await getCustomerSubscriptionDashboard(req.authUser!, sessionHooks);
      res.json(dashboard);
    } catch (err) {
      sendKnownError(res, err, 'Failed to load subscription dashboard.', 'SUBSCRIPTION_ERROR');
    }
  });

  app.get('/api/subscriptions/payment-orders', requireVerifiedUser, async (req, res) => {
    try {
      const result = await getCustomerPaymentOrders(req.authUser!);
      res.json(result);
    } catch (err) {
      sendKnownError(res, err, 'Failed to load payment orders.', 'PAYMENT_ORDER_ERROR');
    }
  });

  app.post('/api/subscriptions/payment-orders', requireVerifiedUser, async (req, res) => {
    if (!checkPaymentOrderRateLimit(`create:${req.authUser!.uid}`)) {
      res.status(429).json({
        code: 'RATE_LIMITED',
        error: 'Too many payment orders created. Please wait a few minutes and try again.',
      });
      return;
    }
    try {
      // Only planId is accepted — amount and window expiry are always computed server-side
      const planId = typeof req.body?.planId === 'string' ? req.body.planId : '';
      const result = await createPaymentOrder(req.authUser!, planId);
      res.status(201).json(result);
    } catch (err) {
      sendKnownError(res, err, 'Failed to create OPay payment order.', 'PAYMENT_ORDER_ERROR');
    }
  });

  app.post(
    '/api/subscriptions/payment-orders/:orderId/submit',
    requireVerifiedUser,
    async (req, res) => {
      if (!checkPaymentOrderRateLimit(`submit:${req.authUser!.uid}`)) {
        res.status(429).json({
          code: 'RATE_LIMITED',
          error: 'Too many payment submissions. Please wait a moment and try again.',
        });
        return;
      }
      try {
        const order = await submitPaymentOrderTransfer(req.authUser!, req.params.orderId, {
          senderAccountName:
            typeof req.body?.senderAccountName === 'string' ? req.body.senderAccountName : '',
          senderName:
            typeof req.body?.senderName === 'string' ? req.body.senderName : undefined,
          senderBank:
            typeof req.body?.senderBank === 'string' ? req.body.senderBank : undefined,
          transactionReference:
            typeof req.body?.transactionReference === 'string'
              ? req.body.transactionReference
              : undefined,
        });
        res.json({ order });
      } catch (err) {
        sendKnownError(res, err, 'Failed to submit OPay transfer details.', 'PAYMENT_ORDER_ERROR');
      }
    }
  );

  app.post('/api/subscriptions/payments', requireVerifiedUser, async (req, res) => {
    try {
      const suspended = await isAccountSuspended(req.authUser!.uid);
      if (suspended.suspended) {
        res.status(403).json({
          error: `Your account is suspended: ${suspended.reason}`,
          code: 'ACCOUNT_SUSPENDED',
        });
        return;
      }
      const payment = await submitBankTransferPayment(req.authUser!, {
        planId: typeof req.body?.planId === 'string' ? req.body.planId : '',
        senderAccountName:
          typeof req.body?.senderAccountName === 'string' ? req.body.senderAccountName : '',
        senderBank: typeof req.body?.senderBank === 'string' ? req.body.senderBank : '',
        amountTransferred: req.body?.amountTransferred,
        transactionReference:
          typeof req.body?.transactionReference === 'string'
            ? req.body.transactionReference
            : '',
        paymentDate: typeof req.body?.paymentDate === 'string' ? req.body.paymentDate : '',
      });
      res.status(201).json({ payment });
    } catch (err) {
      sendKnownError(
        res,
        err,
        'Failed to submit payment verification request.',
        'SUBSCRIPTION_ERROR'
      );
    }
  });

  app.post('/api/subscriptions/redeem-license', requireVerifiedUser, async (req, res) => {
    if (!checkLicenseRateLimit(req.authUser!.uid)) {
      res.status(429).json({
        code: 'RATE_LIMITED',
        error: 'Too many licence redemption attempts. Please wait a few minutes.',
      });
      return;
    }
    const code = typeof req.body?.code === 'string' ? req.body.code : '';
    try {
      const suspended = await isAccountSuspended(req.authUser!.uid);
      if (suspended.suspended) {
        res.status(403).json({
          error: `Your account is suspended: ${suspended.reason}`,
          code: 'ACCOUNT_SUSPENDED',
        });
        return;
      }
      const customerBaileys = await sessionManager.getOrCreateBaileys(req.authUser!.uid);
      const result = await redeemLicenseCode(req.authUser!, code, customerBaileys, sessionHooks);
      invalidateAdminOverviewCache({ hard: true });
      invalidateAdminPaymentOrdersCache({ hard: true });
      triggerSingleUserLiveReconnect(req.authUser!.uid, {
        subscriptionStatus: 'active',
        isLifetime: Boolean(result.isLifetime),
        expiresAt: result.expiresAtIso ?? null,
        trialExpiresAt: null,
        accountStatus: 'active',
      });
      res.json(result);
    } catch (err) {
      sendKnownError(res, err, 'Failed to redeem licence code.', 'SUBSCRIPTION_ERROR');
    }
  });

  app.get('/api/licenses/can-generate', requireVerifiedUser, async (req, res) => {
    try {
      const check = await checkCodeGenerationAccess(req.authUser!, sessionHooks);
      if (check.allowed) {
        res.json({
          allowed: true,
          code: 'OK',
          reason: null,
          isAdmin: check.isAdmin,
          licenseActive: check.licenseActive,
        });
        return;
      }
      res.json({
        allowed: false,
        code: check.code,
        reason: check.error,
        isAdmin: check.isAdmin,
        licenseActive: check.licenseActive,
      });
    } catch (err) {
      sendKnownError(res, err, 'Failed to check code generation eligibility.', 'SUBSCRIPTION_ERROR');
    }
  });

  // --- Browser-Local PHANTOM AI Support & Full Personal Account Control ---
  // ZERO AI conversation data is saved to Firestore or MongoDB.
  // Guest chat works before login & on email verification (read-only, guidance-only).
  const aiSupportRateMap = new Map<string, number[]>();
  const aiGuestRateMap = new Map<string, number[]>();
  const AI_RATE_WINDOW_MS = 60_000;
  const AI_RATE_MAX_REQUESTS = 24;
  const AI_GUEST_RATE_MAX_REQUESTS = 14;

  const formatFriendlyAiError = (
    err: unknown
  ): { status: number; error: string; code: string; allowAdminButton: boolean } => {
    const rawMsg = err instanceof Error ? err.message : 'PHANTOM Support is busy right now.';
    console.error('[PHANTOM][ai] route error:', rawMsg.slice(0, 320));
    if (isAuthOrKeyError(err)) {
      return {
        status: 503,
        error: 'The AI key is missing or needs updating in your server settings.',
        code: 'AI_KEY_INVALID',
        allowAdminButton: false,
      };
    }
    if (isQuotaOrRateLimitError(err)) {
      return {
        status: 429,
        error: 'Support AI hit its quick limit right now. Wait a moment and try again.',
        code: 'AI_RATE_LIMITED',
        allowAdminButton: false,
      };
    }
    if (isTransientModelError(err)) {
      return {
        status: 503,
        error: 'Support AI is busy right now. Please tap Try Again in a few seconds.',
        code: 'AI_BUSY',
        allowAdminButton: false,
      };
    }
    return {
      status: 500,
      error: rawMsg.length > 180 ? 'Support AI hit a temporary error. Please tap Try Again.' : rawMsg,
      code: 'AI_ERROR',
      allowAdminButton: false,
    };
  };

  const wantsSse = (req: express.Request) =>
    req.body?.stream === true || String(req.headers.accept || '').includes('text/event-stream');

  const openSse = (req: express.Request, res: express.Response) => {
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();
    let closed = false;
    req.on('close', () => {
      closed = true;
    });
    return {
      isClosed: () => closed || res.writableEnded || res.destroyed,
      send: (evt: PhantomAiStreamEvent) => {
        if (closed || res.writableEnded || res.destroyed) return;
        res.write(`data: ${JSON.stringify(evt)}\n\n`);
      },
      end: () => {
        if (!closed && !res.writableEnded && !res.destroyed) {
          res.end();
        }
      },
    };
  };

  app.post('/api/ai/guest-chat', async (req, res) => {
    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    const nowMs = Date.now();
    const recent = (aiGuestRateMap.get(clientIp) ?? []).filter((t) => nowMs - t < AI_RATE_WINDOW_MS);
    if (recent.length >= AI_GUEST_RATE_MAX_REQUESTS) {
      res.status(429).json({
        error: 'Too many messages sent quickly. Please wait a moment and try again.',
        code: 'AI_RATE_LIMITED',
      });
      return;
    }
    recent.push(nowMs);
    aiGuestRateMap.set(clientIp, recent);

    const rawMessage = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
    if (!rawMessage) {
      res.status(400).json({ error: 'Please enter a message.', code: 'AI_EMPTY_MESSAGE' });
      return;
    }

    if (wantsSse(req)) {
      const sse = openSse(req, res);
      try {
        await runPhantomGuestAssistant({
          message: rawMessage,
          history: req.body?.history,
          authContext: req.body?.authContext,
          shouldAbort: sse.isClosed,
          onEvent: (evt) => sse.send(evt),
        });
      } catch (err) {
        const mapped = formatFriendlyAiError(err);
        sse.send({
          type: 'error',
          error: mapped.error,
          code: mapped.code,
          showAdminChatButton: mapped.allowAdminButton,
        });
      } finally {
        sse.end();
      }
      return;
    }

    try {
      const result = await runPhantomGuestAssistant({
        message: rawMessage,
        history: req.body?.history,
        authContext: req.body?.authContext,
      });
      res.json(result);
    } catch (err) {
      const mapped = formatFriendlyAiError(err);
      res.status(mapped.status).json({ error: mapped.error, code: mapped.code });
    }
  });

  app.post('/api/ai/support-chat', requireAuthenticatedUser, async (req, res) => {
    const uid = req.authUser!.uid;
    const nowMs = Date.now();
    const recent = (aiSupportRateMap.get(uid) ?? []).filter((t) => nowMs - t < AI_RATE_WINDOW_MS);
    if (recent.length >= AI_RATE_MAX_REQUESTS) {
      res.status(429).json({
        error: 'Too many messages sent quickly. Please wait a moment and try again.',
        code: 'AI_RATE_LIMITED',
      });
      return;
    }
    recent.push(nowMs);
    aiSupportRateMap.set(uid, recent);

    const rawMessage = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
    if (!rawMessage) {
      res.status(400).json({ error: 'Please enter a message.', code: 'AI_EMPTY_MESSAGE' });
      return;
    }

    const currentTab = sanitizeNavigateTab(req.body?.currentTab) ?? undefined;

    if (wantsSse(req)) {
      const sse = openSse(req, res);
      try {
        await runPhantomSupportAssistant({
          user: req.authUser!,
          message: rawMessage,
          history: req.body?.history,
          currentTab,
          sessionManager,
          sessionHooks,
          shouldAbort: sse.isClosed,
          onEvent: (evt) => sse.send(evt),
        });
      } catch (err) {
        const mapped = formatFriendlyAiError(err);
        sse.send({
          type: 'error',
          error: mapped.error,
          code: mapped.code,
          showAdminChatButton: mapped.allowAdminButton,
        });
      } finally {
        sse.end();
      }
      return;
    }

    try {
      const result = await runPhantomSupportAssistant({
        user: req.authUser!,
        message: rawMessage,
        history: req.body?.history,
        currentTab,
        sessionManager,
        sessionHooks,
      });
      res.json(result);
    } catch (err) {
      const mapped = formatFriendlyAiError(err);
      res.status(mapped.status).json({ error: mapped.error, code: mapped.code });
    }
  });

  // --- Affiliate Program (single shared `phantom_sessions` DB, RBAC enforced per role) ---
  // MUST be mounted before `app.use('/api/admin', ...)` so `affiliate_manager` and
  // `affiliate_auditor` can access affiliate routes without full PHANTOM admin privileges.
  const affiliateConfig = loadAffiliateConfig();
  let affiliateInitialized = false;
  let affiliateMongoContext: AffiliateMongoContext | null = null;
  let affiliateRefreshInFlight: Promise<AffiliateMongoContext | null> | null = null;
  let stopAffiliateReconciler: (() => void) | null = null;

  const getFreshAffiliateMongoSync = (): AffiliateMongoContext | null => {
    if (!affiliateInitialized || !affiliateMongoContext) return null;
    if (!isAffiliateMongoContextFresh()) return null;
    return affiliateMongoContext;
  };

  let affiliateInitInFlight: Promise<AffiliateMongoContext | null> | null = null;
  const initAffiliateModule = async (): Promise<AffiliateMongoContext | null> => {
    if (!isMongoAppStateConfigured()) return null;
    if (affiliateInitInFlight) return affiliateInitInFlight;
    affiliateInitInFlight = (async () => {
      try {
        const ctx = await getAffiliateMongoContext();
        if (!ctx) {
          console.warn('[PHANTOM] Affiliate init deferred: shared MongoClient is unavailable.');
          return null;
        }
        await ensureAffiliateCollectionsAndIndexes(ctx.db);
        await seedAffiliateDefaults(ctx.db, affiliateConfig.superAdminEmail);
        affiliateMongoContext = ctx;
        affiliateInitialized = true;
        registerInProcessAffiliateHandler(
          createInProcessAffiliateHandler(
            getFreshAffiliateMongoSync,
            affiliateConfig,
            refreshAffiliateMongo
          )
        );
        if (affiliateConfig.reconcileEnabled && !stopAffiliateReconciler) {
          const handle = startAffiliateReconciler(refreshAffiliateMongo, {
            hashSalt: affiliateConfig.hashSalt,
            getFirestoreDb: () => getAdminFirestore(),
            intervalMs: affiliateConfig.reconcileIntervalMs,
          });
          stopAffiliateReconciler = handle.stop;
        }
        console.log(
          `[PHANTOM] Affiliate module ready in shared db=${ctx.db.databaseName} (${Object.keys(AFFILIATE_COLLECTIONS).length} affiliate_* collections, reconciler=${affiliateConfig.reconcileEnabled ? 'on' : 'off'}).`
        );
        return ctx;
      } catch (err) {
        console.warn(
          '[PHANTOM] Affiliate module init warning (will retry automatically on next request):',
          err instanceof Error ? err.message : String(err)
        );
        return null;
      } finally {
        affiliateInitInFlight = null;
      }
    })();
    return affiliateInitInFlight;
  };

  const refreshAffiliateMongo = async (): Promise<AffiliateMongoContext | null> => {
    if (!isMongoAppStateConfigured()) return null;
    if (!affiliateInitialized) {
      return initAffiliateModule();
    }
    if (affiliateMongoContext && isAffiliateMongoContextFresh()) return affiliateMongoContext;
    if (affiliateRefreshInFlight) return affiliateRefreshInFlight;
    affiliateRefreshInFlight = getAffiliateMongoContext()
      .then((ctx) => {
        if (ctx) affiliateMongoContext = ctx;
        return ctx;
      })
      .catch(() => null)
      .finally(() => {
        affiliateRefreshInFlight = null;
      });
    return affiliateRefreshInFlight;
  };

  mountAffiliateRoutes(app, {
    getMongo: getFreshAffiliateMongoSync,
    refreshMongo: refreshAffiliateMongo,
    config: affiliateConfig,
  });

  // --- Phase 3 & 5: Admin Verification, Plans, OPay Config, Suspension & Workers ---
  app.use('/api/admin', requireVerifiedUser, requireAdminUser);

  app.get('/api/admin/season-update', async (_req, res) => {
    try {
      const seasonUpdate = await getSeasonUpdateState();
      res.json(seasonUpdate);
    } catch (err) {
      sendKnownError(res, err, 'Failed to load seasonal update setting.', 'SEASON_ERROR');
    }
  });

  app.put('/api/admin/season-update', async (req, res) => {
    try {
      if (typeof req.body?.enabled !== 'boolean') {
        res.status(400).json({ error: 'enabled (boolean) is required.' });
        return;
      }
      const updated = await setSeasonUpdateEnabled(req.body.enabled, req.authUser?.email ?? null);
      res.json(updated);
    } catch (err) {
      sendKnownError(res, err, 'Failed to update seasonal switch.', 'SEASON_ERROR');
    }
  });

  // Shared execution routines so BOTH manual buttons and the background schedule
  // run the exact same live-count, reconnect queue, unlicensed cleanup, and push logic.
  const executeFreeAccessActivation = async (params: {
    title: string;
    announcementMessage: string;
    whatsappMessage?: string;
    dailyMessages?: Array<{ dayOffset: number; label: string; message: string }>;
    plannedDurationLabel?: string | null;
    notifyInApp: boolean;
    notifyWhatsapp: boolean;
    actorUid: string;
    actorEmail?: string | null;
    scheduleId?: string | null;
  }) => {
    const isScheduled = Boolean(params.scheduleId);
    const { state, status, adminStatus } = await activateFreeAccess({
      title: params.title,
      announcementMessage: params.announcementMessage,
      whatsappMessage: params.whatsappMessage,
      dailyMessages: params.dailyMessages,
      plannedDurationLabel: params.plannedDurationLabel,
      notifyInApp: params.notifyInApp,
      // Auto-ON scheduled runs NEVER send WhatsApp broadcasts.
      notifyWhatsapp: isScheduled ? false : params.notifyWhatsapp,
      startedBy: isScheduled ? 'scheduler' : params.actorEmail ?? params.actorUid ?? null,
      scheduleId: params.scheduleId ?? null,
    });

    invalidatePaidAccessCache();
    autoReconnectCache.clear();
    broadcastWsJson(allWsClients, { type: 'free_access_update', payload: status });
    broadcastWsJson(allWsClients, {
      type: 'free_access_schedule_update',
      payload: { updatedAt: adminStatus.updatedAt },
    });

    let inAppNotificationSent = false;
    let inAppNotificationError: string | null = null;
    if (params.notifyInApp) {
      try {
        await createGlobalNotification({
          adminUid: params.actorUid,
          title: status.title || params.title,
          message: status.message || params.announcementMessage,
          severity: 'important',
          linkTab: 'subscription',
        });
        inAppNotificationSent = true;
      } catch (err) {
        inAppNotificationError =
          err instanceof Error ? err.message : 'Could not publish app notification.';
      }
    }

    let whatsappJobId: string | null = null;
    let whatsappError: string | null = null;
    if (!isScheduled && params.notifyWhatsapp) {
      const worker = sessionManager.getExistingWorker(params.actorUid);
      const snap = worker ? worker.getSnapshot() : null;
      if (!worker || !snap?.socketLive || snap.status !== 'connected') {
        whatsappError =
          'Global Free Access is ON, but WhatsApp broadcast was skipped because your admin WhatsApp bot is not connected.';
      } else if (typeof worker.sendDirectTextMessage !== 'function') {
        whatsappError =
          'Global Free Access is ON, but WhatsApp direct messaging is unavailable right now.';
      } else {
        try {
          const overview = await getAdminPaymentOrdersAndSuspensions({ forceRefresh: false });
          const recipients: BroadcastRecipient[] = overview.customers
            .filter(
              (u) =>
                u.accountStatus !== 'suspended' &&
                typeof u.phoneNumberNormalized === 'string' &&
                u.phoneNumberNormalized.replace(/\D/g, '').length >= 8
            )
            .map((u) => ({
              uid: u.uid,
              name: u.fullName || '',
              email: u.email || '',
              phone: u.phoneNumberNormalized || '',
            }));
          if (recipients.length > 0) {
            const sendDirect = worker.sendDirectTextMessage.bind(worker);
            const job = startAdminWhatsappBroadcast({
              adminUid: params.actorUid,
              recipients,
              messageTemplate: state.currentEvent?.whatsappMessage || params.announcementMessage,
              sendTextMessage: (phoneDigits, text) => sendDirect(phoneDigits, text),
            });
            whatsappJobId = job.id;
          } else {
            whatsappError = 'No eligible user phone numbers found for WhatsApp broadcast.';
          }
        } catch (err) {
          whatsappError =
            err instanceof Error ? err.message : 'Could not start WhatsApp broadcast.';
        }
      }
    }

    let queuedReconnects = 0;
    try {
      const overview = await getAdminPaymentOrdersAndSuspensions({ forceRefresh: false });
      for (const u of overview.customers) {
        if (u.accountStatus === 'suspended') continue;
        if (!u.hasSavedSession || u.sessionRevoked) continue;
        const workerNow = sessionManager.getExistingWorker(u.uid)?.getSnapshot();
        if (workerNow?.socketLive || workerNow?.status === 'connected') continue;
        queuedReconnects += 1;
      }
    } catch {
      // Non-fatal count preview
    }
    if (connectingQueueRef) {
      connectingQueueRef.start({ force: true });
    }
    bumpAdminSyncVersion();

    return {
      state,
      status,
      adminStatus,
      inAppNotificationSent,
      inAppNotificationError,
      whatsappJobId,
      whatsappError,
      queuedReconnects,
      queueStarted: Boolean(connectingQueueRef),
    };
  };

  const executeFreeAccessDeactivation = async (options?: {
    nowMs?: number;
    completedScheduleId?: string | null;
  }) => {
    const nowMs = options?.nowMs ?? Date.now();
    const { state, status, adminStatus, closedWindow } = await deactivateFreeAccess(nowMs, {
      completedScheduleId: options?.completedScheduleId ?? null,
    });
    invalidatePaidAccessCache();
    autoReconnectCache.clear();
    broadcastWsJson(allWsClients, { type: 'free_access_update', payload: status });
    broadcastWsJson(allWsClients, {
      type: 'free_access_schedule_update',
      payload: { updatedAt: adminStatus.updatedAt },
    });

    // Immediately drop any non-admin, non-lifetime user whose pause-adjusted license is not active
    // and reconcile live counts, queue state, and expiry sweep.
    let disconnectedCount = 0;
    void (async () => {
      try {
        const overview = await getAdminPaymentOrdersAndSuspensions({ forceRefresh: false });
        for (const u of overview.customers) {
          if (u.role === 'admin') continue;
          if (u.accountStatus === 'suspended') {
            await sessionManager.disconnectCustomerNonDestructive(u.uid).catch(() => undefined);
            connectingQueueRef?.markUserSuspended(u.uid, 'Account suspended.');
            disconnectedCount += 1;
            continue;
          }
          if (u.isLifetime && u.subscriptionStatus === 'active') continue;
          const pauseInfo = resolveSubscriptionPauseInfo({
            status: u.subscriptionStatus,
            isLifetime: u.isLifetime,
            expiresAt: u.expiresAt,
            trialExpiresAt: u.trialExpiresAt,
            activatedAt: u.createdAt,
            freeState: state,
            nowMs,
          });
          const hasRemaining =
            (u.subscriptionStatus === 'active' || u.subscriptionStatus === 'trial_active') &&
            pauseInfo.effectiveExpiresAtMs !== null &&
            pauseInfo.effectiveExpiresAtMs > nowMs;
          if (!hasRemaining) {
            await sessionManager.disconnectCustomerNonDestructive(u.uid).catch(() => undefined);
            connectingQueueRef?.markUserNoLicense(
              u.uid,
              'Free access event ended. Renew or redeem a licence to reconnect.'
            );
            disconnectedCount += 1;
          }
        }
        await sessionManager.enforceExpiredLicensesOnLoadedWorkers().catch(() => undefined);
        await runCachedSubscriptionExpirySweep(sessionHooks).catch(() => undefined);
        bumpAdminSyncVersion();
      } catch {
        // Sweep will also reconcile within seconds
      }
    })();

    return { state, status, adminStatus, closedWindow, disconnectedCount };
  };

  let freeAccessSchedulerRunning = false;
  const runFreeAccessScheduleTick = async () => {
    if (freeAccessSchedulerRunning) return;
    freeAccessSchedulerRunning = true;
    try {
      const nowMs = Date.now();
      const due = await checkDueFreeAccessScheduleAction(nowMs);
      if (!due) return;

      if (due.type === 'retire_past') {
        const adminStatus = await retireFreeAccessSchedules(due.retireIds, nowMs);
        broadcastWsJson(allWsClients, {
          type: 'free_access_schedule_update',
          payload: { updatedAt: adminStatus.updatedAt },
        });
        return;
      }

      if (due.type === 'activate') {
        console.log(
          `[PHANTOM][free-access-schedule] Auto-ON triggered: "${due.schedule.title}" (${due.schedule.id})`
        );
        await executeFreeAccessActivation({
          title: due.schedule.title,
          announcementMessage: due.schedule.announcementMessage,
          dailyMessages: due.schedule.dailyMessages,
          plannedDurationLabel: due.schedule.endAt ? null : 'Until turned off',
          notifyInApp: due.schedule.notifyInApp !== false,
          // Strictly NO WhatsApp broadcasts on scheduled auto-ON
          notifyWhatsapp: false,
          actorUid: 'system-scheduler',
          actorEmail: 'scheduler',
          scheduleId: due.schedule.id,
        });
        return;
      }

      if (due.type === 'deactivate') {
        console.log(
          `[PHANTOM][free-access-schedule] Auto-OFF triggered: "${due.schedule.title}" (${due.schedule.id})`
        );
        await executeFreeAccessDeactivation({
          nowMs,
          completedScheduleId: due.schedule.id,
        });
      }
    } catch (err) {
      console.warn(
        '[PHANTOM][free-access-schedule] Tick error:',
        err instanceof Error ? err.message : String(err)
      );
    } finally {
      freeAccessSchedulerRunning = false;
    }
  };

  // --- Admin Global Free Access Switch, Schedule & 3-Step AI Wizard ---
  app.get('/api/admin/free-access', async (req, res) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const adminStatus = await getFreeAccessAdminStatus(Date.now());
      const worker = sessionManager.getExistingWorker(req.authUser!.uid);
      const snap = worker ? worker.getSnapshot() : null;
      res.json({
        ...adminStatus,
        adminBotConnected: Boolean(snap?.socketLive && snap?.status === 'connected'),
      });
    } catch (err) {
      sendKnownError(res, err, 'Failed to load Global Free Access state.', 'FREE_ACCESS_ERROR');
    }
  });

  app.post('/api/admin/free-access/chat', async (req, res) => {
    try {
      const rawMessages = Array.isArray(req.body?.messages) ? req.body.messages : [];
      const result = await runFreeAccessWizardChat({
        messages: rawMessages,
        currentDateIso: new Date().toISOString(),
      });
      res.json(result);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'AI could not respond right now. Please try again.';
      const status = /GEMINI_API_KEY|API_KEY_INVALID|not configured/i.test(message) ? 503 : 500;
      res.status(status).json({ error: message, code: 'FREE_ACCESS_AI_ERROR' });
    }
  });

  app.post('/api/admin/free-access/schedules', async (req, res) => {
    try {
      const { item, adminStatus } = await addFreeAccessSchedule({
        input: {
          kind: req.body?.kind === 'close_live' ? 'close_live' : 'window',
          title: typeof req.body?.title === 'string' ? req.body.title : undefined,
          announcementMessage:
            typeof req.body?.announcementMessage === 'string'
              ? req.body.announcementMessage
              : undefined,
          dailyMessages: Array.isArray(req.body?.dailyMessages) ? req.body.dailyMessages : [],
          startAt: typeof req.body?.startAt === 'string' ? req.body.startAt : null,
          endAt: typeof req.body?.endAt === 'string' ? req.body.endAt : null,
          notifyInApp: req.body?.notifyInApp !== false,
          source: req.body?.source === 'ai' ? 'ai' : 'manual',
        },
        createdBy: req.authUser?.email ?? req.authUser?.uid ?? null,
      });
      broadcastWsJson(allWsClients, {
        type: 'free_access_schedule_update',
        payload: { updatedAt: adminStatus.updatedAt },
      });
      res.status(201).json({ ok: true, item, adminStatus });
    } catch (err) {
      if (err instanceof FreeAccessScheduleError) {
        res.status(err.statusCode).json({ error: err.message, code: err.code });
        return;
      }
      sendKnownError(res, err, 'Failed to add schedule.', 'SCHEDULE_ERROR');
    }
  });

  app.post('/api/admin/free-access/schedules/batch', async (req, res) => {
    try {
      const rawItems = Array.isArray(req.body?.schedules) ? req.body.schedules : [];
      if (rawItems.length === 0) {
        res.status(400).json({ error: 'Provide at least one schedule item.', code: 'SCHEDULE_EMPTY' });
        return;
      }
      const { added, rejected, adminStatus } = await addFreeAccessSchedulesBatch({
        inputs: rawItems.map((raw: Record<string, unknown>) => ({
          kind: raw?.kind === 'close_live' ? 'close_live' : 'window',
          title: typeof raw?.title === 'string' ? raw.title : undefined,
          announcementMessage:
            typeof raw?.announcementMessage === 'string' ? raw.announcementMessage : undefined,
          dailyMessages: Array.isArray(raw?.dailyMessages) ? raw.dailyMessages : [],
          startAt: typeof raw?.startAt === 'string' ? raw.startAt : null,
          endAt: typeof raw?.endAt === 'string' ? raw.endAt : null,
          notifyInApp: raw?.notifyInApp !== false,
          source: raw?.source === 'ai' ? 'ai' : 'manual',
        })),
        createdBy: req.authUser?.email ?? req.authUser?.uid ?? null,
      });
      if (added.length > 0) {
        broadcastWsJson(allWsClients, {
          type: 'free_access_schedule_update',
          payload: { updatedAt: adminStatus.updatedAt },
        });
      }
      if (added.length === 0 && rejected.length > 0) {
        res.status(400).json({
          error: rejected[0].error,
          code: 'SCHEDULE_INVALID',
          added,
          rejected,
          adminStatus,
        });
        return;
      }
      res.status(201).json({ ok: true, added, rejected, adminStatus });
    } catch (err) {
      if (err instanceof FreeAccessScheduleError) {
        res.status(err.statusCode).json({ error: err.message, code: err.code });
        return;
      }
      sendKnownError(res, err, 'Failed to save schedules.', 'SCHEDULE_ERROR');
    }
  });

  app.put('/api/admin/free-access/schedules/:id', async (req, res) => {
    try {
      const id = String(req.params.id || '').trim();
      const { item, adminStatus } = await updateFreeAccessSchedule({
        id,
        input: {
          kind:
            req.body?.kind === 'close_live' || req.body?.kind === 'window'
              ? req.body.kind
              : undefined,
          title: typeof req.body?.title === 'string' ? req.body.title : undefined,
          announcementMessage:
            typeof req.body?.announcementMessage === 'string'
              ? req.body.announcementMessage
              : undefined,
          dailyMessages: Array.isArray(req.body?.dailyMessages)
            ? req.body.dailyMessages
            : undefined,
          startAt:
            req.body?.startAt === null || typeof req.body?.startAt === 'string'
              ? req.body.startAt
              : undefined,
          endAt:
            req.body?.endAt === null || typeof req.body?.endAt === 'string'
              ? req.body.endAt
              : undefined,
          notifyInApp:
            typeof req.body?.notifyInApp === 'boolean' ? req.body.notifyInApp : undefined,
        },
      });
      broadcastWsJson(allWsClients, {
        type: 'free_access_schedule_update',
        payload: { updatedAt: adminStatus.updatedAt },
      });
      res.json({ ok: true, item, adminStatus });
    } catch (err) {
      if (err instanceof FreeAccessScheduleError) {
        res.status(err.statusCode).json({ error: err.message, code: err.code });
        return;
      }
      sendKnownError(res, err, 'Failed to update schedule.', 'SCHEDULE_ERROR');
    }
  });

  app.delete('/api/admin/free-access/schedules/:id', async (req, res) => {
    try {
      const id = String(req.params.id || '').trim();
      const { adminStatus } = await removeFreeAccessSchedule(id);
      broadcastWsJson(allWsClients, {
        type: 'free_access_schedule_update',
        payload: { updatedAt: adminStatus.updatedAt },
      });
      res.json({ ok: true, adminStatus });
    } catch (err) {
      if (err instanceof FreeAccessScheduleError) {
        res.status(err.statusCode).json({ error: err.message, code: err.code });
        return;
      }
      sendKnownError(res, err, 'Failed to remove schedule.', 'SCHEDULE_ERROR');
    }
  });

  app.post('/api/admin/free-access/activate', async (req, res) => {
    try {
      const title = typeof req.body?.title === 'string' ? req.body.title : '';
      const announcementMessage =
        typeof req.body?.announcementMessage === 'string' ? req.body.announcementMessage : '';
      const whatsappMessage =
        typeof req.body?.whatsappMessage === 'string' ? req.body.whatsappMessage : '';
      const plannedDurationLabel =
        typeof req.body?.plannedDurationLabel === 'string' ? req.body.plannedDurationLabel : null;
      const dailyMessages = Array.isArray(req.body?.dailyMessages) ? req.body.dailyMessages : [];
      const notifyInApp = req.body?.notifyInApp !== false; // default ON
      const notifyWhatsapp = Boolean(req.body?.notifyWhatsapp); // default OFF

      const result = await executeFreeAccessActivation({
        title,
        announcementMessage,
        whatsappMessage,
        dailyMessages,
        plannedDurationLabel,
        notifyInApp,
        notifyWhatsapp,
        actorUid: req.authUser!.uid,
        actorEmail: req.authUser?.email ?? null,
      });

      // If the wizard also included follow-up schedules, save them after turning ON.
      let scheduleRejected: Array<{ title: string; error: string }> = [];
      let finalAdminStatus = result.adminStatus;
      if (Array.isArray(req.body?.schedules) && req.body.schedules.length > 0) {
        const batchRes = await addFreeAccessSchedulesBatch({
          inputs: req.body.schedules,
          createdBy: req.authUser?.email ?? req.authUser?.uid ?? null,
        });
        scheduleRejected = batchRes.rejected;
        finalAdminStatus = batchRes.adminStatus;
        broadcastWsJson(allWsClients, {
          type: 'free_access_schedule_update',
          payload: { updatedAt: finalAdminStatus.updatedAt },
        });
      }

      res.json({
        ok: true,
        status: result.status,
        adminStatus: finalAdminStatus,
        inAppNotificationSent: result.inAppNotificationSent,
        inAppNotificationError: result.inAppNotificationError,
        whatsappJobId: result.whatsappJobId,
        whatsappError: result.whatsappError,
        queuedReconnects: result.queuedReconnects,
        queueStarted: result.queueStarted,
        scheduleRejected,
      });
    } catch (err) {
      sendKnownError(res, err, 'Failed to activate Global Free Access.', 'FREE_ACCESS_ERROR');
    }
  });

  app.post('/api/admin/free-access/deactivate', async (_req, res) => {
    try {
      const result = await executeFreeAccessDeactivation({ nowMs: Date.now() });
      res.json({
        ok: true,
        status: result.status,
        adminStatus: result.adminStatus,
        closedWindow: result.closedWindow,
        disconnectedCount: result.disconnectedCount,
      });
    } catch (err) {
      sendKnownError(res, err, 'Failed to turn off Global Free Access.', 'FREE_ACCESS_ERROR');
    }
  });

  app.get('/api/admin/video-guides', requireAdminUser, async (_req, res) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const snapshot = await getAllAdminVideoGuides();
      res.json(snapshot);
    } catch (err) {
      sendKnownError(res, err, 'Failed to load video guides.', 'VIDEO_GUIDES_ADMIN_ERROR');
    }
  });

  app.put('/api/admin/video-guides/channel', requireAdminUser, async (req, res) => {
    try {
      const body = (req.body || {}) as Record<string, unknown>;
      const result = await updateVideoGuideChannelSettings({
        channelUrl: typeof body.channelUrl === 'string' ? body.channelUrl : undefined,
        channelName: typeof body.channelName === 'string' ? body.channelName : undefined,
        strictChannelOnly:
          typeof body.strictChannelOnly === 'boolean' ? body.strictChannelOnly : undefined,
      });
      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to update channel settings.';
      res.status(400).json({ error: message, code: 'VIDEO_GUIDE_CHANNEL_ERROR' });
    }
  });

  app.post('/api/admin/video-guides/verify', requireAdminUser, async (req, res) => {
    try {
      const body = (req.body || {}) as Record<string, unknown>;
      const url = typeof body.youtubeUrl === 'string' ? body.youtubeUrl : '';
      const result = await verifyYouTubeVideoUrl(url);
      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to verify YouTube video.';
      res.status(400).json({ error: message, code: 'VIDEO_GUIDE_VERIFY_ERROR' });
    }
  });

  app.post('/api/admin/video-guides', requireAdminUser, videoGuideJsonParser, async (req, res) => {
    try {
      const body = (req.body || {}) as Record<string, unknown>;
      const result = await createCustomVideoGuide({
        title: typeof body.title === 'string' ? body.title : '',
        shortTitle: typeof body.shortTitle === 'string' ? body.shortTitle : undefined,
        description: typeof body.description === 'string' ? body.description : undefined,
        durationHint: typeof body.durationHint === 'string' ? body.durationHint : undefined,
        category: typeof body.category === 'string' ? body.category : undefined,
        placements: body.placements,
        steps: body.steps,
        icon: typeof body.icon === 'string' ? body.icon : undefined,
        youtubeUrl: typeof body.youtubeUrl === 'string' ? body.youtubeUrl : undefined,
        isShort: typeof body.isShort === 'boolean' ? body.isShort : undefined,
        customThumbnailUrl:
          typeof body.customThumbnailUrl === 'string' ? body.customThumbnailUrl : undefined,
        enabled: typeof body.enabled === 'boolean' ? body.enabled : undefined,
      });
      res.status(201).json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to create video guide.';
      res.status(400).json({ error: message, code: 'VIDEO_GUIDE_CREATE_ERROR' });
    }
  });

  app.delete('/api/admin/video-guides/:id', requireAdminUser, async (req, res) => {
    try {
      const id = String(req.params.id || '').trim();
      const result = await deleteCustomVideoGuide(id);
      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to delete video guide.';
      res.status(400).json({ error: message, code: 'VIDEO_GUIDE_DELETE_ERROR' });
    }
  });

  app.put('/api/admin/video-guides/:id', requireAdminUser, videoGuideJsonParser, async (req, res) => {
    try {
      const id = String(req.params.id || '').trim();
      const body = (req.body || {}) as Record<string, unknown>;
      const result = await updateVideoGuide(id, {
        enabled: typeof body.enabled === 'boolean' ? body.enabled : undefined,
        youtubeUrl: typeof body.youtubeUrl === 'string' ? body.youtubeUrl : undefined,
        isShort: typeof body.isShort === 'boolean' ? body.isShort : undefined,
        title: typeof body.title === 'string' ? body.title : undefined,
        shortTitle: typeof body.shortTitle === 'string' ? body.shortTitle : undefined,
        description: typeof body.description === 'string' ? body.description : undefined,
        durationHint: typeof body.durationHint === 'string' ? body.durationHint : undefined,
        customThumbnailUrl:
          typeof body.customThumbnailUrl === 'string' ? body.customThumbnailUrl : undefined,
        category: typeof body.category === 'string' ? body.category : undefined,
        placements: body.placements,
        steps: body.steps,
      });
      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to update video guide.';
      res.status(400).json({ error: message, code: 'VIDEO_GUIDE_UPDATE_ERROR' });
    }
  });

  app.post('/api/admin/video-guides/disable-all', requireAdminUser, async (_req, res) => {
    try {
      const result = await disableAllVideoGuides();
      res.json(result);
    } catch (err) {
      sendKnownError(res, err, 'Failed to disable all video guides.', 'VIDEO_GUIDES_DISABLE_ERROR');
    }
  });

  app.get('/api/admin/firestore-usage', requireAdminUser, async (_req, res) => {
    res.json(getFirestoreUsageStats());
  });

  app.get('/api/admin/overview', async (req, res) => {
    try {
      const forceRefresh = req.query?.force === '1';
      const overview = await getAdminOverview({ forceRefresh });
      res.json(overview);
    } catch (err) {
      sendKnownError(res, err, 'Failed to load admin overview.', 'SUBSCRIPTION_ERROR');
    }
  });

  app.get('/api/admin/workers', async (_req, res) => {
    res.json(sessionManager.getAdminWorkersOverview());
  });

  app.get('/api/admin/workers/backup-diagnostic/:uid', async (req, res) => {
    try {
      const targetUid = String(req.params.uid || '').trim();
      if (!targetUid) {
        res.status(400).json({ error: 'Customer UID is required.' });
        return;
      }
      const actorUid = (req as { user?: { uid?: string } }).user?.uid || 'admin';
      const diag = await sessionBackups.getBackupDiagnostic({
        actorUid,
        actorIsAdmin: true,
        targetUid,
      });
      res.setHeader('Cache-Control', 'no-store');
      res.json(diag);
    } catch (err) {
      sendKnownError(res, err, 'Failed to inspect customer backup.', 'BACKUP_DIAGNOSTIC_ERROR');
    }
  });

  app.get('/api/admin/metrics', async (_req, res) => {
    const authHealth = getAuthHealth();
    const storageStatus = getStorageConfigStatus();
    const pushConfig = getPushPublicConfig();
    const mem = process.memoryUsage();
    const workersOverview = sessionManager.getAdminWorkersOverview();
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      checkedAt: new Date().toISOString(),
      uptimeSeconds: Math.round(process.uptime()),
      memory: {
        rssMb: Number((mem.rss / (1024 * 1024)).toFixed(1)),
        heapUsedMb: Number((mem.heapUsed / (1024 * 1024)).toFixed(1)),
        heapTotalMb: Number((mem.heapTotal / (1024 * 1024)).toFixed(1)),
      },
      workers: workersOverview,
      firestore: getFirestoreCostMetrics(),
      storage: {
        provider: storageStatus.provider,
        configured: storageStatus.configured,
        b2Configured: storageStatus.b2Configured,
        r2Configured: storageStatus.r2Configured,
        bucketName: storageStatus.bucketName,
        error: storageStatus.productionError,
        metrics: getStorageMetrics(),
      },
      firebase: {
        adminConfigured: authHealth.adminConfigured,
        projectMatches: authHealth.projectMatches,
        errorStage: authHealth.errorStage,
        diagnostics: authHealth.diagnostics,
      },
      push: {
        fcmConfigured: pushConfig.fcmConfigured,
        vapidKeyConfigured: pushConfig.vapidKeyConfigured,
        delivery: getPushDeliveryStats(),
      },
      encryptionConfigured: isEncryptionConfigured(),
    });
  });

  app.get('/api/admin/notifications/broadcasts', async (_req, res) => {
    try {
      const broadcasts = await listGlobalBroadcasts(30);
      res.json({ broadcasts });
    } catch (err) {
      sendKnownError(res, err, 'Failed to load global broadcasts.', 'NOTIFICATIONS_ERROR');
    }
  });

  app.post('/api/admin/notifications/broadcast', async (req, res) => {
    try {
      const notification = await createGlobalNotification({
        adminUid: req.authUser!.uid,
        title: typeof req.body?.title === 'string' ? req.body.title : '',
        message: typeof req.body?.message === 'string' ? req.body.message : '',
        severity: req.body?.severity === 'important' ? 'important' : 'info',
        linkTab: typeof req.body?.linkTab === 'string' ? (req.body.linkTab as never) : null,
      });
      res.status(201).json({ notification });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to send global notification.',
        code: 'BROADCAST_FAILED',
      });
    }
  });

  app.get('/api/admin/plans', async (_req, res) => {
    try {
      const result = await getPlans(true);
      res.json(result);
    } catch (err) {
      sendKnownError(res, err, 'Failed to load plans.', 'SUBSCRIPTION_ERROR');
    }
  });

  app.post('/api/admin/plans', async (req, res) => {
    try {
      const plan = await upsertPlanByAdmin(req.authUser!, req.body ?? {});
      res.status(201).json({ plan });
    } catch (err) {
      sendKnownError(res, err, 'Failed to create subscription plan.', 'SUBSCRIPTION_ERROR');
    }
  });

  app.put('/api/admin/plans/ruler', async (req, res) => {
    try {
      const result = await setPricingRulerStepByAdmin(req.authUser!, req.body?.step);
      res.json(result);
    } catch (err) {
      sendKnownError(res, err, 'Failed to update price ruler.', 'SUBSCRIPTION_ERROR');
    }
  });

  app.post('/api/admin/plans/reset', async (req, res) => {
    try {
      const result = await resetPlansToDefaultByAdmin(req.authUser!);
      res.json(result);
    } catch (err) {
      sendKnownError(res, err, 'Failed to reset subscription prices.', 'SUBSCRIPTION_ERROR');
    }
  });

  app.put('/api/admin/plans/:planId', async (req, res) => {
    try {
      const plan = await upsertPlanByAdmin(req.authUser!, {
        ...(req.body ?? {}),
        id: req.params.planId,
      });
      res.json({ plan });
    } catch (err) {
      sendKnownError(res, err, 'Failed to update subscription plan.', 'SUBSCRIPTION_ERROR');
    }
  });

  app.put('/api/admin/payment-details', async (req, res) => {
    try {
      const details = await updateBankDetailsByAdmin(req.authUser!, req.body ?? {});
      res.json({ details });
    } catch (err) {
      sendKnownError(res, err, 'Failed to update bank payment details.', 'SUBSCRIPTION_ERROR');
    }
  });

  app.get('/api/admin/payments', async (req, res) => {
    try {
      const overview = await getAdminOverview();
      const statusFilter = typeof req.query?.status === 'string' ? req.query.status : '';
      const payments =
        statusFilter === 'pending' || statusFilter === 'approved' || statusFilter === 'rejected'
          ? overview.payments.filter((p) => p.status === statusFilter)
          : overview.payments;
      res.json({ payments });
    } catch (err) {
      sendKnownError(res, err, 'Failed to load payment submissions.', 'SUBSCRIPTION_ERROR');
    }
  });

  app.post('/api/admin/payments/:paymentId/approve', async (req, res) => {
    const note = typeof req.body?.note === 'string' ? req.body.note : undefined;
    try {
      // Locate target customer UID safely before invoking approvePaymentByAdmin
      const overview = await getAdminOverview();
      const target = overview.payments.find((p) => p.id === req.params.paymentId);
      const targetBaileys = target?.uid
        ? await sessionManager.getOrCreateBaileys(target.uid)
        : await sessionManager.getOrCreateBaileys(req.authUser!.uid);
      const result = await approvePaymentByAdmin({
        adminUser: req.authUser!,
        paymentId: req.params.paymentId,
        note,
        baileys: targetBaileys,
        hooks: sessionHooks,
      });
      invalidateAdminOverviewCache({ hard: true });
      invalidateAdminPaymentOrdersCache({ hard: true });
      if (target?.uid) {
        triggerSingleUserLiveReconnect(target.uid, {
          subscriptionStatus: 'active',
          isLifetime: Boolean(result.isLifetime),
          expiresAt: result.expiresAtIso ?? null,
          accountStatus: 'active',
        });
      }
      res.json(result);
    } catch (err) {
      sendKnownError(res, err, 'Failed to approve payment.', 'SUBSCRIPTION_ERROR');
    }
  });

  app.post('/api/admin/payments/:paymentId/reject', async (req, res) => {
    const note = typeof req.body?.note === 'string' ? req.body.note : undefined;
    try {
      const result = await rejectPaymentByAdmin({
        adminUser: req.authUser!,
        paymentId: req.params.paymentId,
        note,
      });
      invalidateAdminOverviewCache();
      res.json(result);
    } catch (err) {
      sendKnownError(res, err, 'Failed to reject payment.', 'SUBSCRIPTION_ERROR');
    }
  });

  app.get('/api/admin/payment-orders', async (req, res) => {
    try {
      const forceRefresh = req.query?.force === '1';
      const result = await getAdminPaymentOrdersAndSuspensions({ forceRefresh });
      res.json(result);
    } catch (err) {
      sendKnownError(res, err, 'Failed to load OPay payment orders.', 'PAYMENT_ORDER_ERROR');
    }
  });

  app.post('/api/admin/payment-orders/:orderId/approve', async (req, res) => {
    const note = typeof req.body?.note === 'string' ? req.body.note : undefined;
    try {
      const result = await approvePaymentOrderByAdmin({
        adminUser: req.authUser!,
        orderId: req.params.orderId,
        note,
        hooks: sessionHooks,
      });
      invalidateAdminOverviewCache({ hard: true });
      invalidateAdminPaymentOrdersCache({ hard: true });
      if (result?.uid) {
        triggerSingleUserLiveReconnect(result.uid, {
          subscriptionStatus: 'active',
          isLifetime: Boolean(result.isLifetime),
          expiresAt: result.expiresAtIso ?? null,
          accountStatus: 'active',
        });
      }
      res.json(result);
    } catch (err) {
      sendKnownError(res, err, 'Failed to approve OPay payment order.', 'PAYMENT_ORDER_ERROR');
    }
  });

  app.post('/api/admin/payment-orders/:orderId/reject', async (req, res) => {
    const rejectionReason =
      typeof req.body?.rejectionReason === 'string'
        ? req.body.rejectionReason
        : typeof req.body?.note === 'string'
        ? req.body.note
        : '';
    try {
      const result = await rejectPaymentOrderByAdmin({
        adminUser: req.authUser!,
        orderId: req.params.orderId,
        rejectionReason,
      });
      invalidateAdminPaymentOrdersCache();
      res.json(result);
    } catch (err) {
      sendKnownError(res, err, 'Failed to reject OPay payment order.', 'PAYMENT_ORDER_ERROR');
    }
  });

  app.post('/api/admin/users/:uid/suspend', async (req, res) => {
    const reason =
      typeof req.body?.reason === 'string'
        ? req.body.reason.trim()
        : typeof req.body?.note === 'string'
        ? req.body.note.trim()
        : '';
    try {
      await suspendAccountByAdmin({
        adminUser: req.authUser!,
        targetUid: req.params.uid,
        reason,
        hooks: sessionHooks,
      });
      invalidateAdminOverviewCache({ hard: true });
      invalidateAdminPaymentOrdersCache({ hard: true });
      connectingQueueRef?.markUserSuspended(req.params.uid, reason || 'Suspended by administrator.');
      bumpAdminSyncVersion();
      res.json({ ok: true });
    } catch (err) {
      sendKnownError(res, err, 'Failed to suspend account.', 'SUSPENSION_ERROR');
    }
  });

  app.post('/api/admin/users/:uid/reinstate', async (req, res) => {
    const note = typeof req.body?.note === 'string' ? req.body.note.trim() : '';
    try {
      const result = await reinstateAccountByAdmin({
        adminUser: req.authUser!,
        targetUid: req.params.uid,
        note,
        hooks: sessionHooks,
      });
      invalidateAdminOverviewCache({ hard: true });
      invalidateAdminPaymentOrdersCache({ hard: true });
      triggerSingleUserLiveReconnect(req.params.uid, {
        accountStatus: 'active',
        subscriptionStatus: result.restoredStatus,
      });
      bumpAdminSyncVersion();
      res.json({ ok: true, ...result });
    } catch (err) {
      sendKnownError(res, err, 'Failed to reinstate account.', 'REINSTATE_ERROR');
    }
  });

  app.get('/api/admin/licenses', async (_req, res) => {
    try {
      const overview = await getAdminOverview();
      res.json({ licenses: overview.licenses });
    } catch (err) {
      sendKnownError(res, err, 'Failed to load licence codes.', 'SUBSCRIPTION_ERROR');
    }
  });

  app.get('/api/admin/users', async (req, res) => {
    try {
      const forceRefresh = req.query?.force === '1';
      const [data, workersOverview] = await Promise.all([
        getAdminPaymentOrdersAndSuspensions({ forceRefresh }),
        Promise.resolve(sessionManager.getAdminWorkersOverview()),
      ]);
      const nowMs = Date.now();
      // Only check Firebase Auth for users NOT already latched as verified: true
      const uidsToLookup = data.customers
        .filter((c) => {
          const hit = emailVerifiedCache.get(c.uid);
          if (hit?.verified) return false;
          if (forceRefresh) return true;
          return !hit || nowMs - hit.atMs > EMAIL_VERIFIED_CACHE_TTL_MS;
        })
        .map((c) => c.uid);
      if (uidsToLookup.length > 0) {
        const freshMap = await getEmailVerifiedByUidMap(uidsToLookup).catch(
          () => new Map<string, boolean>()
        );
        for (const [uid, verified] of freshMap.entries()) {
          recordEmailVerifiedState(uid, verified, nowMs);
        }
      }
      const workerByUid = new Map(workersOverview.workers.map((w) => [w.uid, w]));
      const users = data.customers.map((c) => {
        const w = workerByUid.get(c.uid);
        let botStatus: 'connected' | 'connecting' | 'offline' | 'revoked' | 'no_session' =
          'no_session';
        if (w?.socketLive || w?.status === 'connected') {
          botStatus = 'connected';
        } else if (w?.status === 'connecting' || w?.status === 'qr' || w?.status === 'pairing') {
          botStatus = 'connecting';
        } else if (c.sessionRevoked) {
          botStatus = 'revoked';
        } else if (w?.hasSavedSession || c.hasSavedSession) {
          botStatus = 'offline';
        }
        const hit = emailVerifiedCache.get(c.uid);
        const emailVerified = hit ? hit.verified : c.accountStatus !== 'pending_verification';
        return {
          ...c,
          emailVerified,
          botStatus,
          socketLive: Boolean(w?.socketLive),
          workerStatus: w?.status ?? null,
        };
      });
      res.json({ users, serverTime: new Date().toISOString() });
    } catch (err) {
      sendKnownError(res, err, 'Failed to load registered users.', 'ADMIN_USERS_ERROR');
    }
  });

  // --- Admin WhatsApp Broadcast & Direct Message (Pure RAM / Zero Database Storage) ---
  app.get('/api/admin/whatsapp-broadcast/active', (req, res) => {
    const job = getActiveAdminBroadcast(req.authUser!.uid);
    const worker = sessionManager.getExistingWorker(req.authUser!.uid);
    const snap = worker ? worker.getSnapshot() : null;
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      job,
      adminBotConnected: Boolean(snap?.socketLive && snap?.status === 'connected'),
    });
  });

  app.post('/api/admin/whatsapp-broadcast', (req, res) => {
    const worker = sessionManager.getExistingWorker(req.authUser!.uid);
    const snap = worker ? worker.getSnapshot() : null;
    if (!worker || !snap?.socketLive || snap.status !== 'connected') {
      res.status(409).json({
        error: 'Link your WhatsApp bot first in Pair / Connect before sending WhatsApp broadcasts.',
        code: 'ADMIN_BOT_NOT_CONNECTED',
      });
      return;
    }

    const rawMessage = typeof req.body?.message === 'string' ? req.body.message : '';
    const rawRecipients = Array.isArray(req.body?.recipients) ? req.body.recipients : [];
    const recipients: BroadcastRecipient[] = rawRecipients
      .filter((r: unknown): r is Record<string, unknown> => Boolean(r) && typeof r === 'object')
      .map((r: Record<string, unknown>) => ({
        uid: typeof r.uid === 'string' ? r.uid : '',
        name: typeof r.name === 'string' ? r.name : '',
        email: typeof r.email === 'string' ? r.email : '',
        phone: typeof r.phone === 'string' ? r.phone : '',
      }));

    if (typeof worker.sendDirectTextMessage !== 'function') {
      res.status(503).json({
        error: 'WhatsApp direct messaging is unavailable on this worker right now.',
        code: 'ADMIN_BOT_UNAVAILABLE',
      });
      return;
    }

    try {
      const sendDirect = worker.sendDirectTextMessage.bind(worker);
      const job = startAdminWhatsappBroadcast({
        adminUid: req.authUser!.uid,
        recipients,
        messageTemplate: rawMessage,
        sendTextMessage: (phoneDigits, text) => sendDirect(phoneDigits, text),
      });
      res.status(202).json({ job });
    } catch (err) {
      if (err instanceof BroadcastConflictError) {
        res.status(err.statusCode).json({ error: err.message, code: err.code });
        return;
      }
      const status =
        typeof err === 'object' && err !== null && 'statusCode' in err
          ? Number((err as { statusCode?: unknown }).statusCode) || 400
          : 400;
      res.status(status).json({
        error: err instanceof Error ? err.message : 'Failed to start WhatsApp broadcast.',
        code: 'BROADCAST_START_ERROR',
      });
    }
  });

  app.post('/api/admin/whatsapp-broadcast/:jobId/cancel', (req, res) => {
    const job = cancelAdminBroadcast(req.authUser!.uid, req.params.jobId);
    if (!job) {
      res.status(404).json({ error: 'Broadcast job not found.', code: 'NOT_FOUND' });
      return;
    }
    res.json({ job });
  });

  app.delete('/api/admin/whatsapp-broadcast/:jobId', (req, res) => {
    const ok = dismissAdminBroadcast(req.authUser!.uid, req.params.jobId);
    res.json({ ok });
  });

  // --- Admin WhatsApp Message Templates & AI Generator ---
  app.get('/api/admin/message-templates', async (req, res) => {
    try {
      const templates = await listSavedAdminTemplates();
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        templates,
        publicSiteUrl: resolvePublicSiteUrl(req),
      });
    } catch (err) {
      sendKnownError(res, err, 'Failed to load saved message templates.', 'TEMPLATES_ERROR');
    }
  });

  app.post('/api/admin/message-templates', async (req, res) => {
    try {
      const template = await saveAdminTemplate({
        title: typeof req.body?.title === 'string' ? req.body.title : '',
        body: typeof req.body?.body === 'string' ? req.body.body : '',
        category: req.body?.category,
        tone: req.body?.tone,
        linkKey: req.body?.linkKey,
        linkReason: req.body?.linkReason,
      });
      res.status(201).json({ template });
    } catch (err) {
      sendKnownError(res, err, 'Failed to save message template.', 'TEMPLATES_SAVE_ERROR');
    }
  });

  app.delete('/api/admin/message-templates/:id', async (req, res) => {
    try {
      const deleted = await deleteSavedAdminTemplate(req.params.id);
      if (!deleted) {
        res.status(404).json({ error: 'Template not found.', code: 'NOT_FOUND' });
        return;
      }
      res.json({ ok: true });
    } catch (err) {
      sendKnownError(res, err, 'Failed to delete message template.', 'TEMPLATES_DELETE_ERROR');
    }
  });

  app.post('/api/admin/message-templates/generate', async (req, res) => {
    const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
    const countHint =
      typeof req.body?.count === 'number' && Number.isFinite(req.body.count)
        ? req.body.count
        : undefined;
    const requestedBaseUrl =
      typeof req.body?.baseUrl === 'string' && /^https?:\/\//i.test(req.body.baseUrl.trim())
        ? sanitizePublicSiteUrl(req.body.baseUrl.trim())
        : resolvePublicSiteUrl(req);
    try {
      const templates = await generateAdminTemplatesWithAi({
        prompt,
        countHint,
        baseUrl: requestedBaseUrl,
      });
      res.json({ templates, publicSiteUrl: requestedBaseUrl });
    } catch (err) {
      const mapped = formatFriendlyAiError(err);
      res.status(mapped.status).json({ error: mapped.error, code: mapped.code });
    }
  });

  // --- Admin Company Recovery & Follow-Up Hub (MongoDB single doc / Zero Firestore!) ---
  const getCompanyCustomers = async (forceRefresh = false): Promise<CompanyCustomerRecord[]> => {
    // When MongoDB swap is active, always pull live from MongoDB (zero wasted Firestore reads!)
    const liveFromMongo = isMongoAppStateConfigured() && isFirebaseToMongoSwapCompleted();
    const cached = !forceRefresh && !liveFromMongo ? getCachedAdminCustomers() : [];
    const baseCustomers =
      cached.length > 0 && !forceRefresh && !liveFromMongo
        ? cached
        : (await getAdminPaymentOrdersAndSuspensions({ forceRefresh: forceRefresh || liveFromMongo }))
            .customers;
    const nowMs = Date.now();
    // Persistent one-way latch: never re-query Firebase Auth for users already verified: true
    const uidsToLookup = baseCustomers
      .filter((c) => {
        const hit = emailVerifiedCache.get(c.uid);
        if (hit?.verified) return false;
        if (forceRefresh) return true;
        return !hit || nowMs - hit.atMs > EMAIL_VERIFIED_CACHE_TTL_MS;
      })
      .map((c) => c.uid);
    if (uidsToLookup.length > 0 && forceRefresh) {
      const freshMap = await getEmailVerifiedByUidMap(uidsToLookup).catch(
        () => new Map<string, boolean>()
      );
      for (const [uid, verified] of freshMap.entries()) {
        recordEmailVerifiedState(uid, verified, nowMs);
      }
    }
    return baseCustomers.map((c) => {
      const hit = emailVerifiedCache.get(c.uid);
      return {
        ...c,
        emailVerified: hit ? hit.verified : c.accountStatus !== 'pending_verification',
      };
    });
  };

  const resolveAdminSender = (adminUid: string) => {
    const worker = sessionManager.getExistingWorker(adminUid);
    const snap = worker ? worker.getSnapshot() : null;
    const connected = Boolean(
      worker &&
        snap?.socketLive &&
        snap.status === 'connected' &&
        typeof worker.sendDirectTextMessage === 'function'
    );
    const sendTextMessage = connected
      ? (phoneDigits: string, text: string) => worker!.sendDirectTextMessage!(phoneDigits, text)
      : null;
    return { connected, sendTextMessage };
  };

  app.get('/api/admin/company/hub', async (req, res) => {
    try {
      const forceRefresh = req.query?.force === '1';
      const [customers, workersOverview] = await Promise.all([
        getCompanyCustomers(forceRefresh),
        Promise.resolve(sessionManager.getAdminWorkersOverview()),
      ]);
      const { connected } = resolveAdminSender(req.authUser!.uid);
      const snapshot = await getCompanyHubSnapshot({
        customers,
        workers: workersOverview.workers,
        adminBotConnected: connected,
        siteUrl: resolvePublicSiteUrl(req),
        queueContext: connectingQueue.getCompanyQueueContext(),
      });
      res.setHeader('Cache-Control', 'no-store');
      res.json(snapshot);
    } catch (err) {
      sendKnownError(res, err, 'Failed to load Company hub.', 'COMPANY_HUB_ERROR');
    }
  });

  app.post('/api/admin/company/rules/:groupId', async (req, res) => {
    try {
      const groupId = req.params.groupId as Parameters<typeof updateCompanyGroupRule>[0];
      const rule = await updateCompanyGroupRule(groupId, {
        autoSend: typeof req.body?.autoSend === 'boolean' ? req.body.autoSend : undefined,
        cooldownHours:
          req.body?.cooldownHours !== undefined ? Number(req.body.cooldownHours) : undefined,
        maxReminders:
          req.body?.maxReminders !== undefined ? Number(req.body.maxReminders) : undefined,
        linkKey:
          typeof req.body?.linkKey === 'string'
            ? (req.body.linkKey as Parameters<typeof updateCompanyGroupRule>[1]['linkKey'])
            : undefined,
        message: typeof req.body?.message === 'string' ? req.body.message : undefined,
        followUpMessage:
          typeof req.body?.followUpMessage === 'string' ? req.body.followUpMessage : undefined,
      });
      // Immediately trigger a safe background auto-send sweep when a group is switched ON
      if (req.body?.autoSend === true) {
        void (async () => {
          try {
            const [customers, workersOverview] = await Promise.all([
              getCompanyCustomers(false),
              Promise.resolve(sessionManager.getAdminWorkersOverview()),
            ]);
            const { sendTextMessage } = resolveAdminSender(req.authUser!.uid);
            await runCompanyAutoSendTick({
              customers,
              workers: workersOverview.workers,
              siteUrl: resolvePublicSiteUrl(req),
              sendTextMessage,
              queueContext: connectingQueue.getCompanyQueueContext(),
            });
            bumpAdminSyncVersion();
          } catch {
            // Non-fatal
          }
        })();
      }
      res.json({ rule });
    } catch (err) {
      sendKnownError(res, err, 'Failed to update group rule.', 'COMPANY_RULE_ERROR');
    }
  });

  // Explicit Sync Auth & Ghost Cleanup button: checks Firebase Auth in batches of 100,
  // updates newly-verified emails, and cleans up ghost accounts deleted directly inside Firebase Console.
  app.post('/api/admin/company/sync-auth', async (_req, res) => {
    try {
      const overview = await getAdminPaymentOrdersAndSuspensions({ forceRefresh: true });
      const allUids = overview.customers
        .filter((c) => c.role !== 'admin' && c.role !== 'super_admin')
        .map((c) => c.uid);
      const result = await reconcileAuthWithFirebase(allUids);
      if (!result.available) {
        res.status(503).json({
          error: 'Firebase Auth Admin is unavailable right now.',
          code: 'AUTH_ADMIN_UNAVAILABLE',
        });
        return;
      }
      const nowMs = Date.now();
      let newlyVerified = 0;
      let updatedFlags = 0;
      for (const [uid, verified] of result.verifiedMap.entries()) {
        const prev = emailVerifiedCache.get(uid);
        if (!prev?.verified && verified) newlyVerified += 1;
        if (!prev || prev.verified !== verified) {
          emailVerifiedCache.set(uid, { verified, atMs: nowMs });
          updatedFlags += 1;
        }
      }
      let ghostsRemoved = 0;
      for (const ghostUid of result.missingUids) {
        emailVerifiedCache.delete(ghostUid);
        await Promise.all([
          mongoDeleteCollectionDoc('fs_users_mirror', ghostUid).catch(() => false),
          mongoDeleteCollectionDoc('fs_subscriptions', ghostUid).catch(() => false),
          mongoDeleteCollectionDoc('fs_whatsapp_sessions', ghostUid).catch(() => false),
          mongoDeleteCollectionDoc('fs_user_bot_configs', ghostUid).catch(() => false),
          mongoDeleteCollectionDoc('fs_notification_states', ghostUid).catch(() => false),
          deleteUserMongoState(ghostUid).catch(() => undefined),
        ]);
        ghostsRemoved += 1;
      }
      if (updatedFlags > 0 || ghostsRemoved > 0) {
        persistEmailVerifiedCacheSoon();
        invalidateAdminPaymentOrdersCache({ hard: true });
        invalidateAdminOverviewCache({ hard: true });
        bumpAdminSyncVersion();
      }
      res.json({
        ok: true,
        checked: allUids.length,
        newlyVerified,
        updatedFlags,
        ghostsRemoved,
      });
    } catch (err) {
      sendKnownError(res, err, 'Failed to sync Firebase Auth.', 'COMPANY_SYNC_AUTH_ERROR');
    }
  });

  app.post('/api/admin/company/send', async (req, res) => {
    try {
      const uids = Array.isArray(req.body?.uids)
        ? req.body.uids.filter((u: unknown): u is string => typeof u === 'string' && u.trim().length > 0)
        : [];
      const customMessage =
        typeof req.body?.customMessage === 'string' ? req.body.customMessage : undefined;
      const linkKeyOverride =
        typeof req.body?.linkKey === 'string' ? req.body.linkKey : undefined;
      const rawGroupId =
        typeof req.body?.expectedGroupId === 'string' ? req.body.expectedGroupId : '';
      const expectedGroupId = VALID_RECOVERY_GROUP_IDS.has(rawGroupId as RecoveryGroupId)
        ? (rawGroupId as RecoveryGroupId)
        : undefined;
      const queueIfOffline = req.body?.queueIfOffline !== false;

      const [customers, workersOverview] = await Promise.all([
        getCompanyCustomers(false),
        Promise.resolve(sessionManager.getAdminWorkersOverview()),
      ]);
      const { sendTextMessage } = resolveAdminSender(req.authUser!.uid);
      const result = await dispatchCompanyRecoveryMessages({
        uids,
        expectedGroupId,
        customMessage,
        linkKeyOverride,
        customers,
        workers: workersOverview.workers,
        siteUrl: resolvePublicSiteUrl(req),
        sendTextMessage,
        queueIfOffline,
        queueContext: connectingQueue.getCompanyQueueContext(),
      });
      res.json(result);
    } catch (err) {
      sendKnownError(res, err, 'Failed to send recovery messages.', 'COMPANY_SEND_ERROR');
    }
  });

  app.post('/api/admin/company/queue/send', async (req, res) => {
    try {
      const { connected, sendTextMessage } = resolveAdminSender(req.authUser!.uid);
      if (!connected || !sendTextMessage) {
        res.status(409).json({
          error: 'Link your WhatsApp bot first in Pair / Connect to send queued messages.',
          code: 'ADMIN_BOT_NOT_CONNECTED',
        });
        return;
      }
      const [customers, workersOverview] = await Promise.all([
        getCompanyCustomers(false),
        Promise.resolve(sessionManager.getAdminWorkersOverview()),
      ]);
      const result = await dispatchCompanyRecoveryMessages({
        fromPendingQueue: true,
        customers,
        workers: workersOverview.workers,
        siteUrl: resolvePublicSiteUrl(req),
        sendTextMessage,
        queueIfOffline: true,
      });
      res.json(result);
    } catch (err) {
      sendKnownError(res, err, 'Failed to send waiting queue.', 'COMPANY_QUEUE_SEND_ERROR');
    }
  });

  app.delete('/api/admin/company/queue', async (req, res) => {
    try {
      const itemId = typeof req.query?.id === 'string' ? req.query.id : undefined;
      const removed = await clearCompanyPendingQueue(itemId);
      res.json({ removed });
    } catch (err) {
      sendKnownError(res, err, 'Failed to clear waiting queue.', 'COMPANY_QUEUE_CLEAR_ERROR');
    }
  });

  app.post('/api/admin/company/users/:uid/action', async (req, res) => {
    try {
      const action = req.body?.action;
      if (
        action !== 'snooze' &&
        action !== 'unsnooze' &&
        action !== 'mute' &&
        action !== 'unmute' &&
        action !== 'resolve'
      ) {
        res.status(400).json({ error: 'Invalid action.' });
        return;
      }
      const entry = await applyCompanyUserAction({
        uid: req.params.uid,
        action,
        snoozeDays: req.body?.snoozeDays !== undefined ? Number(req.body.snoozeDays) : undefined,
      });
      res.json({ entry });
    } catch (err) {
      sendKnownError(res, err, 'Failed to update user reminder status.', 'COMPANY_ACTION_ERROR');
    }
  });

  app.post('/api/admin/users/:uid/add-time', async (req, res) => {
    const lifetime = Boolean(req.body?.lifetime);
    const days = req.body?.days !== undefined ? Number(req.body.days) : undefined;
    const note = typeof req.body?.note === 'string' ? req.body.note.trim() : undefined;
    try {
      const result = await grantTimeToUserByAdmin({
        adminUser: req.authUser!,
        targetUid: req.params.uid,
        days,
        lifetime,
        note,
        hooks: sessionHooks,
      });
      invalidateAdminOverviewCache({ hard: true });
      invalidateAdminPaymentOrdersCache({ hard: true });
      triggerSingleUserLiveReconnect(req.params.uid, {
        subscriptionStatus: result.status || 'active',
        isLifetime: Boolean(result.isLifetime),
        expiresAt: result.expiresAtIso ?? null,
        accountStatus: 'active',
      });
      bumpAdminSyncVersion();
      res.json({ ok: true, ...result });
    } catch (err) {
      sendKnownError(res, err, 'Failed to add time to user account.', 'ADD_TIME_ERROR');
    }
  });

  app.put('/api/admin/users/:uid/phone', async (req, res) => {
    const rawPhone = typeof req.body?.phoneNumber === 'string' ? req.body.phoneNumber : '';
    const countryDialCode =
      typeof req.body?.countryDialCode === 'string' ? req.body.countryDialCode : undefined;
    try {
      const result = await changeCustomerPhoneByAdmin({
        adminUser: req.authUser!,
        targetUid: req.params.uid,
        rawPhone,
        countryDialCode,
      });
      invalidateAdminPaymentOrdersCache({ hard: true });
      bumpAdminSyncVersion();
      res.json({ ok: true, ...result });
    } catch (err) {
      sendKnownError(res, err, 'Failed to update customer phone number.', 'PHONE_UPDATE_ERROR');
    }
  });

  app.post('/api/admin/users/:uid/revoke-licenses', async (req, res) => {
    const note = typeof req.body?.note === 'string' ? req.body.note.trim() : undefined;
    try {
      const result = await revokeAllLicensesForUserByAdmin({
        adminUser: req.authUser!,
        targetUid: req.params.uid,
        note,
        hooks: sessionHooks,
      });
      invalidateAdminOverviewCache({ hard: true });
      invalidateAdminPaymentOrdersCache({ hard: true });
      connectingQueueRef?.markUserNoLicense(req.params.uid, 'All licences revoked by administrator.');
      bumpAdminSyncVersion();
      res.json({ ok: true, ...result });
    } catch (err) {
      sendKnownError(res, err, 'Failed to remove customer licences.', 'LICENSE_REVOKE_ERROR');
    }
  });

  app.delete('/api/admin/users/:uid', async (req, res) => {
    if (req.body?.confirm !== 'DELETE_USER') {
      res.status(400).json({
        error: 'Explicit confirmation required to delete a user account.',
        code: 'CONFIRMATION_REQUIRED',
      });
      return;
    }
    try {
      const deleteDataTask = sessionManager
        .deleteCustomerData(req.params.uid, req.authUser!.uid)
        .catch(() => undefined);
      const result = await deleteCustomerAccountByAdmin({
        adminUser: req.authUser!,
        targetUid: req.params.uid,
      });
      // Don't hang the admin UI if remote cloud session deletion is slow; let it finish cleanly.
      await Promise.race([
        deleteDataTask,
        new Promise<void>((resolve) => {
          const t = setTimeout(resolve, 1500);
          if (typeof t.unref === 'function') t.unref();
        }),
      ]);
      invalidatePaidAccessCache(req.params.uid);
      invalidateAdminOverviewCache({ hard: true });
      invalidateAdminPaymentOrdersCache({ hard: true });
      connectingQueueRef?.removeUser(req.params.uid);
      bumpAdminSyncVersion();
      bumpAffiliateSync(req.params.uid);
      res.json({ ok: true, ...result });
    } catch (err) {
      sendKnownError(res, err, 'Failed to delete customer account.', 'DELETE_USER_ERROR');
    }
  });

  app.post('/api/admin/licenses', async (req, res) => {
    const planId = typeof req.body?.planId === 'string' ? req.body.planId : '';
    const isLifetime = Boolean(req.body?.isLifetime);
    const customDurationDays =
      req.body?.customDurationDays !== undefined
        ? Number(req.body.customDurationDays)
        : undefined;
    try {
      const access = await checkCodeGenerationAccess(req.authUser!, sessionHooks);
      if (!access.allowed) {
        res.status(access.status).json({ error: access.error, code: access.code });
        return;
      }
      const generated = await generateLicenseCodeByAdmin(req.authUser!, {
        planId,
        customDurationDays,
        isLifetime,
        saleType: req.body?.saleType === 'paid' ? 'paid' : 'free',
      });
      invalidateAdminOverviewCache();
      res.status(201).json(generated);
    } catch (err) {
      sendKnownError(res, err, 'Failed to generate licence code.', 'SUBSCRIPTION_ERROR');
    }
  });

  app.post('/api/admin/licenses/:codeHash/revoke', async (req, res) => {
    try {
      const outcome = await revokeLicenseCodeByAdmin(
        req.authUser!,
        req.params.codeHash,
        sessionHooks
      );
      invalidateAdminOverviewCache({ hard: true });
      invalidateAdminPaymentOrdersCache({ hard: true });
      if (outcome.affectedUid && outcome.resetSubscription) {
        connectingQueueRef?.markUserNoLicense(outcome.affectedUid, 'Licence key revoked by administrator.');
      }
      bumpAdminSyncVersion();
      res.json({ ok: true, ...outcome });
    } catch (err) {
      sendKnownError(res, err, 'Failed to revoke licence code.', 'SUBSCRIPTION_ERROR');
    }
  });

  app.delete('/api/admin/licenses/:codeHash', async (req, res) => {
    try {
      await deleteLicenseCodeByAdmin(req.authUser!, req.params.codeHash);
      invalidateAdminOverviewCache({ hard: true });
      bumpAdminSyncVersion();
      res.json({ ok: true });
    } catch (err) {
      sendKnownError(res, err, 'Failed to delete licence code.', 'SUBSCRIPTION_ERROR');
    }
  });

  // --- Phase 4 & 5: Encrypted R2 Session Backup & Restoration (Isolated Per Customer) ---
  app.get('/api/session-backups/status', requireVerifiedUser, async (req, res) => {
    try {
      const status = await sessionBackups.getCustomerBackupStatus(req.authUser!.uid);
      res.json(status);
    } catch (err) {
      sendKnownError(res, err, 'Failed to load session backup status.', 'SESSION_STORAGE_ERROR');
    }
  });

  app.post('/api/session-backups/backup', requireVerifiedUser, async (req, res) => {
    try {
      const access = await checkPaidBotAccess(req.authUser!, sessionHooks);
      if (!access.allowed) {
        res.status(access.status).json({ error: access.error, code: access.code });
        return;
      }
      const authDir = sessionManager.getCustomerAuthDir(req.authUser!.uid);
      const result = await sessionBackups.backupSessionFromDir({
        uid: req.authUser!.uid,
        sessionId: 'primary',
        authDir,
        force: Boolean(req.body?.force),
      });
      res.json(result);
    } catch (err) {
      sendKnownError(res, err, 'Failed to back up WhatsApp session.', 'SESSION_STORAGE_ERROR');
    }
  });

  app.post('/api/session-backups/restore', requireVerifiedUser, async (req, res) => {
    try {
      const access = await checkPaidBotAccess(req.authUser!, sessionHooks);
      if (!access.allowed) {
        res.status(access.status).json({ error: access.error, code: access.code });
        return;
      }
      const customerBaileys = await sessionManager.getOrCreateBaileys(req.authUser!.uid);
      const restored = await sessionBackups.restoreSessionToDir({
        actorUid: req.authUser!.uid,
        targetUid: req.authUser!.uid,
        sessionId: 'primary',
        targetDir: customerBaileys.getAuthDir(),
      });
      if (restored.restored) {
        await customerBaileys.reconnect().catch(() => undefined);
      }
      res.json(restored);
    } catch (err) {
      sendKnownError(res, err, 'Failed to restore WhatsApp session.', 'SESSION_STORAGE_ERROR');
    }
  });

  app.delete('/api/session-backups/me', requireVerifiedUser, async (req, res) => {
    if (req.body?.confirm !== 'DELETE_MY_BACKUPS') {
      res.status(400).json({
        error: 'Explicit confirmation required: send { "confirm": "DELETE_MY_BACKUPS" }.',
        code: 'CONFIRMATION_REQUIRED',
      });
      return;
    }
    try {
      const deleted = await sessionBackups.deleteCustomerSessionBackups({
        actorUid: req.authUser!.uid,
        targetUid: req.authUser!.uid,
      });
      res.json(deleted);
    } catch (err) {
      sendKnownError(res, err, 'Failed to delete session backups.', 'SESSION_STORAGE_ERROR');
    }
  });

  app.get('/api/admin/session-backups/metrics', async (_req, res) => {
    try {
      const overview = await sessionBackups.getAdminStorageOverview();
      res.json(overview);
    } catch (err) {
      sendKnownError(res, err, 'Failed to load storage usage metrics.', 'SESSION_STORAGE_ERROR');
    }
  });

  app.get('/api/admin/sync-version', async (_req, res) => {
    const { getAdminSyncVersion } = await import('./server/adminSyncVersion.ts');
    res.setHeader('Cache-Control', 'no-store');
    res.json(getAdminSyncVersion());
  });

  app.get('/api/admin/connecting-status', async (_req, res) => {
    try {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
      res.setHeader('Surrogate-Control', 'no-store');
      const nowMs = Date.now();
      const freeStateNow = await getFreeAccessState();
      const workersOverview = sessionManager.getAdminWorkersOverview();
      const workersByUid = new Map(
        workersOverview.workers.map((w) => [
          w.uid,
          {
            socketLive: Boolean(w.socketLive),
            status: w.status,
            removedFromPhone: w.failureCategory === 'auth_revoked',
            failureCategory: w.failureCategory ?? null,
            hasSavedSession: Boolean(w.hasSavedSession),
            lastError: w.disconnectReason ?? null,
          },
        ])
      );
      const cachedCustomers = getCachedAdminCustomers();
      const snapshotBefore = await connectingQueue.getSnapshot();
      const allUids = new Set<string>();
      for (const u of snapshotBefore.users) allUids.add(u.uid);
      for (const c of cachedCustomers) allUids.add(c.uid);
      for (const w of workersOverview.workers) allUids.add(w.uid);

      const accessByUid = new Map<
        string,
        { allowed: boolean; isAdmin?: boolean; suspended?: boolean; reason?: string | null }
      >();
      const customersByUid = new Map(cachedCustomers.map((c) => [c.uid, c]));

      for (const uid of allUids) {
        const cached = getCachedPaidAccessSummary(uid);
        if (cached) {
          const expired =
            !cached.isAdmin &&
            cached.expiresAtMs !== null &&
            nowMs >= cached.expiresAtMs;
          accessByUid.set(uid, {
            allowed: Boolean(cached.allowed && !expired),
            isAdmin: cached.isAdmin,
            suspended: cached.suspended,
            reason: cached.suspensionReason || cached.error || null,
          });
          continue;
        }
        const cust = customersByUid.get(uid);
        if (cust) {
          const isAdmin = cust.role === 'admin';
          const suspended = cust.accountStatus === 'suspended';
          const expiryRaw =
            cust.subscriptionStatus === 'trial_active'
              ? cust.trialExpiresAt || cust.expiresAt
              : cust.expiresAt;
          const expiryMs = expiryRaw ? Date.parse(expiryRaw) : null;
          const subActive =
            isAdmin ||
            (!suspended &&
              (cust.isLifetime ||
                ((cust.subscriptionStatus === 'active' || cust.subscriptionStatus === 'trial_active') &&
                  (expiryMs === null || (Number.isFinite(expiryMs) && expiryMs > nowMs)))));
          accessByUid.set(uid, {
            allowed: subActive,
            isAdmin,
            suspended,
            reason: suspended
              ? cust.suspensionReason || 'Account suspended.'
              : subActive
                ? null
                : 'No active licence.',
          });
        }
      }

      const liveUsers = cachedCustomers.map((c) => {
        const worker = workersByUid.get(c.uid);
        const access = accessByUid.get(c.uid);
        return {
          uid: c.uid,
          fullName: c.fullName,
          email: c.email,
          phoneNumberNormalized: c.phoneNumberNormalized,
          role: c.role,
          accountStatus: access?.suspended ? 'suspended' : c.accountStatus,
          subscriptionStatus: access
            ? access.allowed
              ? 'active'
              : 'expired'
            : c.subscriptionStatus,
          isLifetime: c.isLifetime,
          expiresAt: c.expiresAt,
          trialExpiresAt: c.trialExpiresAt,
          hasSavedSession: Boolean(c.hasSavedSession || worker?.hasSavedSession),
          sessionRevoked: Boolean(c.sessionRevoked || worker?.removedFromPhone),
          isAlreadyConnected: Boolean(worker && (worker.socketLive || worker.status === 'connected')),
          freeAccessActive: freeStateNow.active,
        };
      });

      const promoted = connectingQueue.syncLiveWorkerStates({
        workersByUid,
        accessByUid,
        freeAccessActive: freeStateNow.active,
        liveUsers: liveUsers.length > 0 ? liveUsers : undefined,
      });
      for (const uid of promoted) {
        triggerSingleUserLiveReconnect(uid, {
          subscriptionStatus: 'active',
          accountStatus: 'active',
        });
      }
      const snapshot = await connectingQueue.getSnapshot();
      res.json({
        ...snapshot,
        running: connectingQueue.isRunning(),
        freeAccessActive: freeStateNow.active,
        freeAccessTitle: freeStateNow.active
          ? freeStateNow.currentEvent?.title ?? 'Free Access'
          : null,
        syncedAt: new Date().toISOString(),
      });
    } catch (err) {
      sendKnownError(res, err, 'Failed to load connecting queue status.', 'CONNECTING_STATUS_ERROR');
    }
  });

  app.post('/api/admin/connecting-queue/restart', async (_req, res) => {
    try {
      connectingQueue.start({ force: true });
      const snapshot = await connectingQueue.getSnapshot();
      res.json({ started: true, ...snapshot, running: connectingQueue.isRunning() });
    } catch (err) {
      sendKnownError(res, err, 'Failed to restart connecting queue.', 'CONNECTING_RESTART_ERROR');
    }
  });

  app.post('/api/admin/sessions/reconnect-now', async (_req, res) => {
    try {
      connectingQueue.start({ force: true });
      const snapshot = await connectingQueue.getSnapshot();
      res.json({
        checked: snapshot.totalUsers,
        reconnected: snapshot.counts.connected,
        skipped: 0,
        dropped: 0,
        discovered: snapshot.totalUsers,
        queuedSequentially: true,
      });
    } catch (err) {
      sendKnownError(res, err, 'Failed to reconnect saved sessions.', 'RECONNECT_ALL_ERROR');
    }
  });

  app.get('/api/admin/storage-health', async (_req, res) => {
    try {
      const report = await sessionBackups.checkStorageHealth();
      res.setHeader('Cache-Control', 'no-store');
      res.json(report);
    } catch (err) {
      sendKnownError(res, err, 'Failed to test storage connection.', 'STORAGE_HEALTH_ERROR');
    }
  });

  app.get('/api/admin/storage-cleanup/preview', async (_req, res) => {
    try {
      const localTemp = await sessionManager.inspectStaleTempFiles();
      const preview = await sessionBackups.getSafeCleanupPreview(localTemp);
      res.setHeader('Cache-Control', 'no-store');
      res.json(preview);
    } catch (err) {
      sendKnownError(res, err, 'Failed to scan unused storage.', 'STORAGE_CLEANUP_ERROR');
    }
  });

  app.post('/api/admin/storage-cleanup/run', requireSuperAdminUser, async (req, res) => {
    try {
      const result = await sessionBackups.runSafeCleanup({
        actorUid: req.authUser!.uid,
        actorIsAdmin: true,
        cleanLocalTemp: () => sessionManager.cleanStaleTempFiles(),
      });
      res.json(result);
    } catch (err) {
      sendKnownError(res, err, 'Failed to clean unused storage.', 'STORAGE_CLEANUP_ERROR');
    }
  });

  // --- One-time lifetime Firebase -> MongoDB Swap & MongoDB Recycle Bin Cleaner ---
  app.get('/api/admin/storage/swap-status', async (_req, res) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const status = await getSwapStatus();
      res.json(status);
    } catch (err) {
      sendKnownError(res, err, 'Failed to load swap status.', 'SWAP_STATUS_ERROR');
    }
  });

  app.post('/api/admin/storage/swap-to-mongo', async (req, res) => {
    try {
      const result = await startFirebaseToMongoSwap(req.authUser!.uid);
      if (!result.ok) {
        res.status(400).json({ error: result.error || 'Could not start swap.', state: result.state });
        return;
      }
      res.json(result);
    } catch (err) {
      sendKnownError(res, err, 'Failed to start swap to MongoDB.', 'SWAP_START_ERROR');
    }
  });

  app.get('/api/admin/mongo-recycle-bin/preview', async (_req, res) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const preview = await getMongoRecycleBinPreview();
      res.json(preview);
    } catch (err) {
      sendKnownError(res, err, 'Failed to scan MongoDB Recycle Bin.', 'RECYCLE_BIN_ERROR');
    }
  });

  app.post('/api/admin/mongo-recycle-bin/clean', async (_req, res) => {
    try {
      const result = await runMongoRecycleBinCleanup();
      res.json(result);
    } catch (err) {
      sendKnownError(res, err, 'Failed to clean MongoDB Recycle Bin.', 'RECYCLE_BIN_ERROR');
    }
  });

  app.delete('/api/admin/session-backups/:uid', requireSuperAdminUser, async (req, res) => {
    try {
      const deleted = await sessionBackups.deleteCustomerSessionBackups({
        actorUid: req.authUser!.uid,
        actorIsAdmin: true,
        targetUid: req.params.uid,
      });
      res.json(deleted);
    } catch (err) {
      sendKnownError(
        res,
        err,
        'Failed to delete customer session backups.',
        'SESSION_STORAGE_ERROR'
      );
    }
  });

  // --- Phase 5: Strictly Isolated Multi-Customer WhatsApp Endpoints ---
  app.use('/api/whatsapp', requireVerifiedUser);

  // Enforce suspension & active licence/trial on all mutating WhatsApp routes
  app.use('/api/whatsapp', async (req, res, next) => {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
      next();
      return;
    }
    try {
      const access = await checkPaidBotAccess(req.authUser!, sessionHooks);
      if (!access.allowed) {
        res.status(access.status).json({ error: access.error, code: access.code });
        return;
      }
      next();
    } catch {
      res.status(503).json({
        error: 'Unable to verify subscription status right now. Please try again.',
        code: 'SUBSCRIPTION_CHECK_FAILED',
      });
    }
  });

  // Helper returning strictly THIS authenticated customer's Baileys worker
  const getCustomerWorker = (req: express.Request): Promise<BaileysManager> =>
    sessionManager.getOrCreateBaileys(req.authUser!.uid);

  const enrichStatusSnapshot = async (uid: string, snap: ReturnType<BaileysManager['getSnapshot']>) => {
    if (snap.socketLive || snap.status === 'connected' || snap.hasSavedSession) {
      return snap;
    }
    const hasCloud = await sessionManager.hasRecoverableCloudBackup(uid).catch(() => false);
    if (!hasCloud) {
      return snap;
    }
    return {
      ...snap,
      hasSavedSession: true,
      hasEverConnected: true,
      removedFromPhone: false,
      failureCategory:
        snap.failureCategory === 'auth_revoked' ? 'recovery_in_progress' : snap.failureCategory,
    };
  };

  app.get('/api/whatsapp/status', async (req, res) => {
    try {
      const uid = req.authUser!.uid;
      const existing = sessionManager.getExistingWorker(uid);
      if (existing) {
        const snap = existing.getSnapshot();
        if (snap.socketLive || snap.status === 'connected') {
          connectingQueue.markUserConnected(uid);
        }
        res.json(await enrichStatusSnapshot(uid, snap));
        return;
      }
      const suspended = await isAccountSuspended(uid);
      if (suspended.suspended) {
        res.json({
          status: 'disconnected',
          socketLive: false,
          hasSavedSession: false,
          removedFromPhone: false,
          lastError: `Account suspended: ${suspended.reason}`,
          qrDataUrl: null,
          pairingCode: null,
          groups: [],
          mediaItems: [],
        });
        return;
      }
      const baileys = await getCustomerWorker(req);
      res.json(await enrichStatusSnapshot(uid, baileys.getSnapshot()));
    } catch (err) {
      sendKnownError(res, err, 'Failed to load WhatsApp status.', 'WORKER_ERROR');
    }
  });

  app.get('/api/whatsapp/queue-status', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(connectingQueue.getUserStatus(req.authUser!.uid));
  });

  app.post('/api/whatsapp/connect/qr', async (req, res) => {
    if (!checkPairingRateLimit(req.authUser!.uid)) {
      res.status(429).json({
        code: 'RATE_LIMITED',
        error: 'Too many pairing requests. Please wait a minute and try again.',
      });
      return;
    }
    const profile =
      req.body?.deviceProfile === 'ubuntu'
        ? 'ubuntu'
        : req.body?.deviceProfile === 'android'
        ? 'android'
        : undefined;
    try {
      const allowOverwriteUnreachableBackup = req.body?.forceFresh === true;
      const freshCheck = await sessionManager.canStartFreshPairing(req.authUser!.uid, {
        allowOverwriteUnreachableBackup,
      });
      if (!freshCheck.allowed) {
        res.status(freshCheck.status).json({ code: freshCheck.code, error: freshCheck.error });
        return;
      }
      connectingQueue.cancelUserForFreshPairing(req.authUser!.uid);
      const baileys = await sessionManager.getOrCreateBaileys(req.authUser!.uid, {
        skipCloudRestore: true,
      });
      const state = await baileys.connectWithQr(profile);
      res.json(state);
    } catch (err) {
      sendKnownError(res, err, 'Failed to start WhatsApp QR session.');
    }
  });

  app.post('/api/whatsapp/connect/pairing', async (req, res) => {
    if (!checkPairingRateLimit(req.authUser!.uid)) {
      res.status(429).json({
        code: 'RATE_LIMITED',
        error: 'Too many pairing requests. Please wait a minute and try again.',
      });
      return;
    }
    const profile = req.body?.deviceProfile === 'android' ? 'android' : 'ubuntu';
    try {
      const allowOverwriteUnreachableBackup = req.body?.forceFresh === true;
      const freshCheck = await sessionManager.canStartFreshPairing(req.authUser!.uid, {
        allowOverwriteUnreachableBackup,
      });
      if (!freshCheck.allowed) {
        res.status(freshCheck.status).json({ code: freshCheck.code, error: freshCheck.error });
        return;
      }

      const permanent = await Promise.race([
        getCustomerPermanentPhone(req.authUser!.uid),
        new Promise<never>((_, reject) => {
          const t = setTimeout(() => reject(new Error('Account phone verification timed out. Please retry shortly.')), 6_000);
          if (typeof t.unref === 'function') t.unref();
        }),
      ]);
      if (!permanent.adminConfigured) {
        res.status(503).json({
          code: 'ADMIN_NOT_CONFIGURED',
          error:
            'Permanent phone verification requires Firebase Admin credentials on the server. Use QR Code pairing or configure FIREBASE_SERVICE_ACCOUNT_JSON.',
        });
        return;
      }
      if (!permanent.phoneNumberNormalized) {
        res.status(400).json({
          code: 'PHONE_NOT_REGISTERED',
          error:
            'No permanent registered phone number was found for this account. Contact support.',
        });
        return;
      }

      // Reject any attempt to supply a different phone number than the permanent registered identity
      const suppliedPhone = typeof req.body?.phone === 'string' ? req.body.phone.trim() : '';
      if (suppliedPhone) {
        const suppliedCountry =
          typeof req.body?.countryCode === 'string' ? req.body.countryCode : undefined;
        const parsedSupplied = sanitizePhoneForPairing(suppliedPhone, suppliedCountry);
        const expectedDigits = permanent.phoneNumberNormalized.replace(/^\+/, '');
        if (!parsedSupplied.ok || parsedSupplied.digits !== expectedDigits) {
          res.status(403).json({
            code: 'PHONE_CHANGE_FORBIDDEN',
            error:
              'Your registered phone number is permanent and cannot be changed. Pairing codes can only be sent to your registered account number.',
          });
          return;
        }
      }

      connectingQueue.cancelUserForFreshPairing(req.authUser!.uid);
      const pairingPhone = permanent.phoneNumberNormalized.replace(/^\+2340([789]\d{9})$/, '+234$1');
      const baileys = await sessionManager.getOrCreateBaileys(req.authUser!.uid, {
        skipCloudRestore: true,
      });
      const state = await baileys.connectWithPairingCode(pairingPhone, profile);
      res.json(state);
    } catch (err) {
      sendKnownError(res, err, 'Failed to generate pairing code.');
    }
  });

  app.post('/api/whatsapp/profile-picture/brand', async (req, res) => {
    try {
      const baileys = await getCustomerWorker(req);
      const result = await baileys.updateBotProfilePicture();
      res.json(result);
    } catch (err) {
      sendKnownError(res, err, 'Failed to update WhatsApp bot profile picture.');
    }
  });

  app.post('/api/whatsapp/reconnect', async (req, res) => {
    try {
      const uid = req.authUser!.uid;
      const access = await checkPaidBotAccess(req.authUser!, sessionHooks);
      if (!access.allowed) {
        await sessionManager.disconnectCustomerNonDestructive(uid).catch(() => undefined);
        res.status(access.status).json({ error: access.error, code: access.code });
        return;
      }
      const isManual = Boolean(req.body && req.body.manual === true);
      if (isManual) {
        sessionManager.markManualReconnectRequested(uid);
      }

      // When the post-deploy connecting queue is actively running, coordinate cleanly:
      // - Never tear down an already in-progress handshake for this user.
      // - Active manual clicks jump straight to the front of the queue (priority bump).
      // - Silent browser auto-reconnects yield to the server queue instead of hammering it.
      if (connectingQueue.isRunning()) {
        const existingWorker = sessionManager.getExistingWorker(uid);
        const existingSnap = existingWorker?.getSnapshot() ?? null;
        if (existingSnap && (existingSnap.socketLive || existingSnap.status === 'connected')) {
          res.json(existingSnap);
          return;
        }
        if (isManual) {
          const bump = connectingQueue.prioritizeUser(uid);
          if (bump.action === 'already_connected' && existingSnap) {
            res.json(existingSnap);
            return;
          }
          if (bump.action === 'already_connecting') {
            res.json({
              ...(existingSnap ?? {
                status: 'connecting',
                socketLive: false,
                hasSavedSession: true,
                removedFromPhone: false,
                qrDataUrl: null,
                pairingCode: null,
                groups: [],
                mediaItems: [],
              }),
              queued: true,
              queueStatus: connectingQueue.getUserStatus(uid),
            });
            return;
          }
          if (bump.action === 'prioritized') {
            res.status(202).json({
              ...(existingSnap ?? {
                status: 'connecting',
                socketLive: false,
                hasSavedSession: true,
                removedFromPhone: false,
                qrDataUrl: null,
                pairingCode: null,
                groups: [],
                mediaItems: [],
              }),
              queued: true,
              prioritized: true,
              queueStatus: bump.queueStatus,
            });
            return;
          }
        } else {
          const qStatus = connectingQueue.getUserStatus(uid);
          if (
            qStatus.queueActive &&
            (qStatus.status === 'waiting' || qStatus.status === 'connecting')
          ) {
            res.status(202).json({
              ...(existingSnap ?? {
                status: qStatus.status === 'connecting' ? 'connecting' : 'disconnected',
                socketLive: false,
                hasSavedSession: true,
                removedFromPhone: false,
                qrDataUrl: null,
                pairingCode: null,
                groups: [],
                mediaItems: [],
              }),
              queued: true,
              queueStatus: qStatus,
            });
            return;
          }
        }
      }

      const state = await sessionManager.reconnectWithR2Restore(uid);
      if (state.socketLive || state.status === 'connected') {
        connectingQueue.markUserConnected(uid);
      }
      res.json(state);
    } catch (err) {
      sendKnownError(res, err, 'Failed to reconnect WhatsApp session.', 'RECONNECT_FAILED');
    }
  });

  // Export ONLY the authenticated owner's Baileys auth keys so the browser vault
  // can keep them safely across Railway restarts/outages without losing the link.
  app.get('/api/whatsapp/session-vault/export', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const uid = req.authUser!.uid;
      const meta = await sessionBackups.getSessionMetadata(uid).catch(() => null);
      if (isSessionEffectivelyRevoked(meta)) {
        res.status(409).json({
          ok: false,
          code: 'SESSION_REVOKED',
          error: 'WhatsApp unlinked this device from your phone.',
        });
        return;
      }
      const authDir = sessionManager.getCustomerAuthDir(uid);
      const bundle = await readBaileysAuthBundleFromDir({
        authDir,
        uid,
        sessionId: 'primary',
      });
      const existing = sessionManager.getExistingWorker(uid);
      const snap = existing?.getSnapshot();
      res.json({
        ok: true,
        bundle,
        connectedUser: snap?.connectedUser ?? null,
        exportedAt: new Date().toISOString(),
      });
    } catch (err) {
      if (err instanceof SessionStorageHttpError && (err.status === 404 || err.status === 400)) {
        res.status(404).json({ ok: false, hasBundle: false });
        return;
      }
      sendKnownError(res, err, 'Failed to export session backup.', 'SESSION_VAULT_EXPORT_FAILED');
    }
  });

  // Accept ONLY the authenticated owner's validated Baileys auth keys back from the
  // browser vault (auth + licence middleware run BEFORE parsing the larger JSON body).
  app.post('/api/whatsapp/session-vault/import', vaultJsonParser, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const access = await checkPaidBotAccess(req.authUser!, sessionHooks);
      if (!access.allowed) {
        await sessionManager.disconnectCustomerNonDestructive(req.authUser!.uid).catch(() => undefined);
        res.status(access.status).json({ error: access.error, code: access.code });
        return;
      }
      const uid = req.authUser!.uid;
      const bundle = req.body?.bundle;
      if (!bundle || typeof bundle !== 'object') {
        res.status(400).json({
          code: 'INVALID_SESSION_BUNDLE',
          error: 'Session backup bundle is missing.',
        });
        return;
      }
      const state = await sessionManager.forceImportSessionAndReconnect(uid, bundle);
      res.json(state);
    } catch (err) {
      sendKnownError(
        res,
        err,
        'Failed to restore session keys and reconnect.',
        'SESSION_VAULT_IMPORT_FAILED'
      );
    }
  });

  app.post('/api/whatsapp/sessions/discover', async (req, res) => {
    try {
      const baileys = await getCustomerWorker(req);
      const state = await baileys.discoverSavedSessions();
      res.json(state);
    } catch (err) {
      sendKnownError(res, err, 'Failed to scan saved WhatsApp connections.');
    }
  });

  app.post('/api/whatsapp/sessions/restore', async (req, res) => {
    const sessionId = typeof req.body?.sessionId === 'string' ? req.body.sessionId.trim() : '';
    if (!sessionId) {
      res.status(400).json({ error: 'Provide a valid saved sessionId to reconnect.' });
      return;
    }
    try {
      const access = await checkPaidBotAccess(req.authUser!, sessionHooks);
      if (!access.allowed) {
        await sessionManager.disconnectCustomerNonDestructive(req.authUser!.uid).catch(() => undefined);
        res.status(access.status).json({ error: access.error, code: access.code });
        return;
      }
      const meta = await sessionBackups.getSessionMetadata(req.authUser!.uid).catch(() => null);
      if (meta?.sessionRevoked && isSessionEffectivelyRevoked(meta)) {
        res.status(409).json({
          code: 'SESSION_REVOKED',
          error:
            meta.revokedReason ||
            'PHANTOM was logged out or removed from WhatsApp Linked Devices. Your previous session cannot be restored. Start a fresh pairing using your registered phone number or QR code.',
        });
        return;
      }
      const baileys = await getCustomerWorker(req);
      const state = await baileys.restoreAndReconnectSession(sessionId);
      res.json(state);
    } catch (err) {
      res.status(400).json({
        error:
          err instanceof Error
            ? err.message
            : 'Failed to reconnect selected WhatsApp session.',
      });
    }
  });

  app.post('/api/whatsapp/disconnect', async (req, res) => {
    const resetAuth = Boolean(req.body?.resetAuth);
    try {
      const baileys = await getCustomerWorker(req);
      const state = await baileys.disconnect(resetAuth);
      res.json(state);
    } catch (err) {
      sendKnownError(res, err, 'Failed to disconnect WhatsApp session.');
    }
  });

  app.get('/api/whatsapp/media/:id', async (req, res) => {
    try {
      const baileys = await getCustomerWorker(req);
      const info = await baileys.getMediaFile(req.params.id);
      if (!info) {
        res.status(404).json({ error: 'Decrypted media file not found.' });
        return;
      }
      res.setHeader('Content-Type', info.mimetype || 'application/octet-stream');
      res.setHeader(
        'Content-Disposition',
        `inline; filename="${info.filename.replace(/"/g, '')}"`
      );
      res.setHeader('Cache-Control', 'private, max-age=3600');
      res.sendFile(info.filePath);
    } catch (err) {
      sendKnownError(res, err, 'Failed to fetch media file.');
    }
  });

  app.delete('/api/whatsapp/media/:id', async (req, res) => {
    try {
      const baileys = await getCustomerWorker(req);
      const state = await baileys.deleteMediaItem(req.params.id);
      res.json(state);
    } catch (err) {
      sendKnownError(res, err, 'Failed to delete media item.');
    }
  });

  app.post('/api/whatsapp/groups/refresh', async (req, res) => {
    try {
      const baileys = await getCustomerWorker(req);
      const state = await baileys.refreshGroups();
      res.json(state);
    } catch (err) {
      sendKnownError(res, err, 'Failed to refresh WhatsApp groups.');
    }
  });

  app.get('/api/whatsapp/groups/:jid/details', async (req, res) => {
    const jid = decodeURIComponent(req.params.jid);
    if (!jid.endsWith('@g.us')) {
      res.status(400).json({ error: 'Valid group JID ending in @g.us is required.' });
      return;
    }
    const force = req.query?.refresh === 'true';
    try {
      const baileys = await getCustomerWorker(req);
      const details = await baileys.getGroupDetails(jid, force);
      if (!details) {
        res.status(404).json({ error: 'Group details unavailable.' });
        return;
      }
      res.json(details);
    } catch (err) {
      sendKnownError(res, err, 'Failed to fetch group details.');
    }
  });

  app.post('/api/whatsapp/pending-statuses/process', async (req, res) => {
    try {
      const baileys = await getCustomerWorker(req);
      const autoLike = Boolean(req.body?.autoLike);
      const state = await baileys.processPendingStatuses({ autoLike });
      res.json(state);
    } catch (err) {
      res.status(400).json({
        error:
          err instanceof Error ? err.message : 'Failed to start pending status processing.',
      });
    }
  });

  app.post('/api/whatsapp/pending-statuses/stop', async (req, res) => {
    try {
      const baileys = await getCustomerWorker(req);
      res.json(baileys.stopPendingStatusProcessing());
    } catch (err) {
      sendKnownError(res, err, 'Failed to stop pending status processing.');
    }
  });

  app.post('/api/whatsapp/pending-statuses/clear', async (req, res) => {
    try {
      const baileys = await getCustomerWorker(req);
      res.json(baileys.clearPendingStatuses());
    } catch (err) {
      sendKnownError(res, err, 'Failed to clear pending statuses.');
    }
  });

  app.put('/api/whatsapp/moderation/policy', async (req, res) => {
    try {
      const baileys = await getCustomerWorker(req);
      const state = await baileys.updateUnifiedModerationPolicy(req.body ?? {});
      res.json(state);
    } catch (err) {
      res.status(400).json({
        error:
          err instanceof Error ? err.message : 'Failed to update unified moderation policy.',
      });
    }
  });

  app.put('/api/whatsapp/auto-react/global', async (req, res) => {
    const enabled = req.body?.enabled;
    if (typeof enabled !== 'boolean') {
      res.status(400).json({ error: 'Provide enabled as a boolean.' });
      return;
    }
    try {
      const baileys = await getCustomerWorker(req);
      const state = await baileys.updateAutoReactGlobal(enabled);
      res.json(state);
    } catch (err) {
      res.status(400).json({
        error:
          err instanceof Error
            ? err.message
            : 'Failed to update global group auto-react setting.',
      });
    }
  });

  app.put('/api/whatsapp/auto-react/emojis', async (req, res) => {
    const raw = req.body?.emojis;
    if (typeof raw !== 'string' && !Array.isArray(raw)) {
      res.status(400).json({ error: 'Provide emojis as a string or array of strings.' });
      return;
    }
    try {
      const baileys = await getCustomerWorker(req);
      const state = await baileys.updateAutoReactEmojis(
        Array.isArray(raw) ? raw.filter((v): v is string => typeof v === 'string') : raw
      );
      res.json(state);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to update emoji pool.',
      });
    }
  });

  app.put('/api/whatsapp/auto-react/group', async (req, res) => {
    const jid = typeof req.body?.jid === 'string' ? req.body.jid.trim() : '';
    const enabled =
      typeof req.body?.enabled === 'boolean' ? req.body.enabled : undefined;
    const mode =
      req.body?.mode === 'all' || req.body?.mode === 'reply_or_mention'
        ? req.body.mode
        : undefined;
    if (!jid.endsWith('@g.us')) {
      res.status(400).json({ error: 'Valid group JID ending in @g.us is required.' });
      return;
    }
    try {
      const baileys = await getCustomerWorker(req);
      const state = await baileys.updateAutoReactGroup(jid, { enabled, mode });
      res.json(state);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to update group auto-react.',
      });
    }
  });

  app.put('/api/whatsapp/auto-react/bulk', async (req, res) => {
    const rawJids = req.body?.jids;
    if (!Array.isArray(rawJids)) {
      res.status(400).json({ error: 'Provide an array of group JIDs.' });
      return;
    }
    const jids = rawJids.filter(
      (v): v is string => typeof v === 'string' && v.endsWith('@g.us')
    );
    const enabled =
      typeof req.body?.enabled === 'boolean' ? req.body.enabled : undefined;
    const mode =
      req.body?.mode === 'all' || req.body?.mode === 'reply_or_mention'
        ? req.body.mode
        : undefined;
    try {
      const baileys = await getCustomerWorker(req);
      const state = await baileys.bulkUpdateAutoReactGroups({ jids, enabled, mode });
      res.json(state);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to update groups.',
      });
    }
  });

  app.post('/api/whatsapp/channels/refresh', async (req, res) => {
    try {
      const baileys = await getCustomerWorker(req);
      const state = await baileys.refreshChannels();
      res.json(state);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to refresh followed channels.',
      });
    }
  });

  app.post('/api/whatsapp/channel-check', async (req, res) => {
    const rawLink = typeof req.body?.url === 'string' ? req.body.url : '';
    const inviteCode = parseChannelInviteCode(rawLink);
    if (!inviteCode) {
      res.status(400).json({
        error: 'Paste a valid WhatsApp Channel link (e.g. https://whatsapp.com/channel/0029Va...).',
      });
      return;
    }

    // 1) Try connected WhatsApp worker first for richest metadata (role, followers, admin count)
    let sessionError: string | null = null;
    try {
      const baileys = await getCustomerWorker(req);
      const result = await baileys.inspectChannelByInvite(inviteCode);
      res.json({ ok: true, channel: result });
      return;
    } catch (err) {
      sessionError = err instanceof Error ? err.message : null;
      console.warn('[PHANTOM][channel-check] live session lookup failed:', {
        inviteCode,
        error: sessionError || 'unknown',
      });
    }

    // 2) Safe public web preview fallback (hardcoded host, timeout & byte limit — zero SSRF)
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8_000);
    try {
      const publicUrl = buildChannelInviteUrl(inviteCode);
      const response = await fetch(publicUrl, {
        method: 'GET',
        signal: controller.signal,
        headers: {
          'User-Agent':
            'Mozilla/5.0 (compatible; PhantomChannelCheck/1.0; +https://whatsapp.com)',
          Accept: 'text/html,application/xhtml+xml',
        },
        redirect: 'follow',
      });
      if (!response.ok) {
        res.status(404).json({
          error: sessionError || 'Could not load that WhatsApp Channel link. Check that it is valid and public.',
        });
        return;
      }
      const reader = response.body?.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      const maxBytes = 256 * 1024;
      if (reader) {
        while (total < maxBytes) {
          const { done, value } = await reader.read();
          if (done || !value) break;
          chunks.push(value);
          total += value.byteLength;
        }
        await reader.cancel().catch(() => undefined);
      }
      const html = Buffer.concat(chunks).toString('utf8');
      const result = parseOpenGraphChannelHtml(html, inviteCode);
      if (!result.name && !result.description && !result.pictureUrl) {
        res.status(404).json({
          error: sessionError || 'WhatsApp did not return public info for this link. Connect your WhatsApp session and try again.',
        });
        return;
      }
      if (sessionError) {
        result.sessionWarning = sessionError;
      }
      res.json({ ok: true, channel: result });
    } catch {
      res.status(502).json({
        error:
          sessionError ||
          'Unable to reach WhatsApp right now. Connect your WhatsApp session and try again.',
      });
    } finally {
      clearTimeout(timeout);
    }
  });

  app.put('/api/whatsapp/channel-auto-react', async (req, res) => {
    const patch: {
      enabled?: boolean;
      reactToAllByDefault?: boolean;
      emojis?: string | string[];
    } = {};
    if (typeof req.body?.enabled === 'boolean') {
      patch.enabled = req.body.enabled;
    }
    if (typeof req.body?.reactToAllByDefault === 'boolean') {
      patch.reactToAllByDefault = req.body.reactToAllByDefault;
    }
    if (typeof req.body?.emojis === 'string' || Array.isArray(req.body?.emojis)) {
      patch.emojis = Array.isArray(req.body.emojis)
        ? req.body.emojis.filter((v: unknown): v is string => typeof v === 'string')
        : req.body.emojis;
    }
    try {
      const baileys = await getCustomerWorker(req);
      const state = await baileys.updateChannelAutoReact(patch);
      res.json(state);
    } catch (err) {
      res.status(400).json({
        error:
          err instanceof Error
            ? err.message
            : 'Failed to update channel auto-react settings.',
      });
    }
  });

  app.put('/api/whatsapp/channel-auto-react/channel', async (req, res) => {
    const jid = typeof req.body?.jid === 'string' ? req.body.jid.trim() : '';
    if (!jid.endsWith('@newsletter') || typeof req.body?.enabled !== 'boolean') {
      res.status(400).json({
        error: 'Provide a valid channel JID ending in @newsletter and a boolean enabled flag.',
      });
      return;
    }
    try {
      const baileys = await getCustomerWorker(req);
      const state = await baileys.updateChannelAutoReactChannel(jid, req.body.enabled);
      res.json(state);
    } catch (err) {
      res.status(400).json({
        error:
          err instanceof Error
            ? err.message
            : 'Failed to update channel auto-react exemption.',
      });
    }
  });

  app.put('/api/whatsapp/channel-auto-react/bulk', async (req, res) => {
    if (typeof req.body?.enabled !== 'boolean') {
      res.status(400).json({ error: 'Provide a boolean enabled flag.' });
      return;
    }
    const rawJids = req.body?.jids;
    const jids = Array.isArray(rawJids)
      ? rawJids.filter(
          (v: unknown): v is string => typeof v === 'string' && v.endsWith('@newsletter')
        )
      : undefined;
    try {
      const baileys = await getCustomerWorker(req);
      const state = await baileys.bulkUpdateChannelAutoReact({
        jids,
        enabled: req.body.enabled,
        clearOverrides: Boolean(req.body?.clearOverrides),
      });
      res.json(state);
    } catch (err) {
      res.status(400).json({
        error:
          err instanceof Error
            ? err.message
            : 'Failed to bulk update channel auto-react settings.',
      });
    }
  });

  app.put('/api/whatsapp/viv/auto-send', async (req, res) => {
    if (typeof req.body?.enabled !== 'boolean') {
      res.status(400).json({ error: 'Provide a boolean enabled flag.' });
      return;
    }
    try {
      const baileys = await getCustomerWorker(req);
      const state = await baileys.updateVivAutoSendToDm(req.body.enabled);
      res.json(state);
    } catch (err) {
      res.status(400).json({
        error:
          err instanceof Error ? err.message : 'Failed to update View-Once auto-capture setting.',
      });
    }
  });

  app.post('/api/whatsapp/community-group/skip', async (req, res) => {
    try {
      const baileys = await getCustomerWorker(req);
      const state = baileys.skipCommunityGroupJoin();
      res.json(state);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to skip discussion group join.',
      });
    }
  });

  app.put('/api/whatsapp/anti-delete/direct', async (req, res) => {
    if (typeof req.body?.enabled !== 'boolean') {
      res.status(400).json({ error: 'Provide a boolean enabled flag.' });
      return;
    }
    try {
      const baileys = await getCustomerWorker(req);
      const state = await baileys.updateAntiDeleteDirect(req.body.enabled);
      res.json(state);
    } catch (err) {
      res.status(400).json({
        error:
          err instanceof Error ? err.message : 'Failed to update 1v1 anti-delete setting.',
      });
    }
  });

  app.put('/api/whatsapp/anti-delete/group', async (req, res) => {
    const jid = typeof req.body?.jid === 'string' ? req.body.jid.trim() : '';
    if (!jid.endsWith('@g.us') || typeof req.body?.enabled !== 'boolean') {
      res.status(400).json({ error: 'Provide a valid group JID and boolean enabled flag.' });
      return;
    }
    try {
      const baileys = await getCustomerWorker(req);
      const state = await baileys.updateAntiDeleteGroup(jid, req.body.enabled);
      res.json(state);
    } catch (err) {
      res.status(400).json({
        error:
          err instanceof Error ? err.message : 'Failed to update group anti-delete setting.',
      });
    }
  });

  app.put('/api/whatsapp/anti-delete/bulk', async (req, res) => {
    const rawJids = req.body?.jids;
    if (!Array.isArray(rawJids) || typeof req.body?.enabled !== 'boolean') {
      res.status(400).json({
        error: 'Provide an array of group JIDs and a boolean enabled flag.',
      });
      return;
    }
    const jids = rawJids.filter(
      (v): v is string => typeof v === 'string' && v.endsWith('@g.us')
    );
    try {
      const baileys = await getCustomerWorker(req);
      const state = await baileys.bulkUpdateAntiDeleteGroups({
        jids,
        enabled: req.body.enabled,
      });
      res.json(state);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to update group anti-delete settings.',
      });
    }
  });

  app.post('/api/whatsapp/update', async (req, res) => {
    try {
      const baileys = await getCustomerWorker(req);
      const result = await baileys.applyLiveUpdate();
      res.json(result);
    } catch (err) {
      sendKnownError(res, err, 'Failed to apply live bot update.');
    }
  });

  app.put('/api/whatsapp/anti-edit/direct', async (req, res) => {
    if (typeof req.body?.enabled !== 'boolean') {
      res.status(400).json({ error: 'Provide a boolean enabled flag.' });
      return;
    }
    try {
      const baileys = await getCustomerWorker(req);
      const state = await baileys.updateAntiEditDirect(req.body.enabled);
      res.json(state);
    } catch (err) {
      res.status(400).json({
        error:
          err instanceof Error ? err.message : 'Failed to update 1v1 anti-edit setting.',
      });
    }
  });

  app.put('/api/whatsapp/anti-edit/group', async (req, res) => {
    const jid = typeof req.body?.jid === 'string' ? req.body.jid.trim() : '';
    if (!jid.endsWith('@g.us') || typeof req.body?.enabled !== 'boolean') {
      res.status(400).json({ error: 'Provide a valid group JID and boolean enabled flag.' });
      return;
    }
    try {
      const baileys = await getCustomerWorker(req);
      const state = await baileys.updateAntiEditGroup(jid, req.body.enabled);
      res.json(state);
    } catch (err) {
      res.status(400).json({
        error:
          err instanceof Error ? err.message : 'Failed to update group anti-edit setting.',
      });
    }
  });

  app.put('/api/whatsapp/anti-edit/bulk', async (req, res) => {
    const rawJids = req.body?.jids;
    if (!Array.isArray(rawJids) || typeof req.body?.enabled !== 'boolean') {
      res.status(400).json({
        error: 'Provide an array of group JIDs and a boolean enabled flag.',
      });
      return;
    }
    const jids = rawJids.filter(
      (v): v is string => typeof v === 'string' && v.endsWith('@g.us')
    );
    try {
      const baileys = await getCustomerWorker(req);
      const state = await baileys.bulkUpdateAntiEditGroups({
        jids,
        enabled: req.body.enabled,
      });
      res.json(state);
    } catch (err) {
      res.status(400).json({
        error:
          err instanceof Error ? err.message : 'Failed to update group anti-edit settings.',
      });
    }
  });

  app.put('/api/whatsapp/status-automation', async (req, res) => {
    const patch: {
      autoViewEnabled?: boolean;
      autoLikeEnabled?: boolean;
    } = {};
    if (typeof req.body?.autoViewEnabled === 'boolean') {
      patch.autoViewEnabled = req.body.autoViewEnabled;
    }
    if (typeof req.body?.autoLikeEnabled === 'boolean') {
      patch.autoLikeEnabled = req.body.autoLikeEnabled;
    }
    try {
      const baileys = await getCustomerWorker(req);
      const state = await baileys.updateStatusAutomation(patch);
      res.json(state);
    } catch (err) {
      res.status(400).json({
        error:
          err instanceof Error ? err.message : 'Failed to update status automation settings.',
      });
    }
  });

  app.put('/api/whatsapp/fake-typing', async (req, res) => {
    const patch: {
      onlineEnabled?: boolean;
      enabled?: boolean;
      directEnabled?: boolean;
      groupEveryone?: boolean;
      groupReplyTo?: boolean;
      groupTagAll?: boolean;
      groupMention?: boolean;
    } = {};
    if (typeof req.body?.onlineEnabled === 'boolean') patch.onlineEnabled = req.body.onlineEnabled;
    if (typeof req.body?.enabled === 'boolean') patch.enabled = req.body.enabled;
    if (typeof req.body?.directEnabled === 'boolean') patch.directEnabled = req.body.directEnabled;
    if (typeof req.body?.groupEveryone === 'boolean') patch.groupEveryone = req.body.groupEveryone;
    if (typeof req.body?.groupReplyTo === 'boolean') patch.groupReplyTo = req.body.groupReplyTo;
    if (typeof req.body?.groupTagAll === 'boolean') patch.groupTagAll = req.body.groupTagAll;
    if (typeof req.body?.groupMention === 'boolean') patch.groupMention = req.body.groupMention;
    try {
      const baileys = await getCustomerWorker(req);
      const state = await baileys.updateFakeTyping(patch);
      res.json(state);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to update Fake Typing settings.',
      });
    }
  });

  app.put('/api/whatsapp/new-year-wish', async (req, res) => {
    const enabled = req.body?.enabled;
    if (typeof enabled !== 'boolean') {
      res.status(400).json({ error: 'Provide a boolean enabled value.' });
      return;
    }
    try {
      const baileys = await getCustomerWorker(req);
      const state = await baileys.updateNewYearWish({ enabled });
      res.json(state);
    } catch (err) {
      res.status(400).json({
        error:
          err instanceof Error ? err.message : 'Failed to update New Year Auto-Wish settings.',
      });
    }
  });

  app.post('/api/whatsapp/new-year-wish/reset', async (req, res) => {
    try {
      const baileys = await getCustomerWorker(req);
      const cleared = await baileys.resetNewYearWishSentHistory();
      res.json({ ok: true, cleared });
    } catch (err) {
      res.status(400).json({
        error:
          err instanceof Error ? err.message : 'Failed to reset New Year Auto-Wish history.',
      });
    }
  });

  app.post('/api/whatsapp/status-automation/hidden/refresh', async (req, res) => {
    try {
      const baileys = await getCustomerWorker(req);
      const state = await baileys.scanHiddenStatuses(true);
      res.json(state);
    } catch (err) {
      res.status(400).json({
        error:
          err instanceof Error ? err.message : 'Failed to scan hidden WhatsApp statuses.',
      });
    }
  });

  app.put('/api/whatsapp/status-automation/hidden/exemption', async (req, res) => {
    if (typeof req.body?.jid !== 'string' || typeof req.body?.exempted !== 'boolean') {
      res.status(400).json({ error: 'Provide a valid contact jid and boolean exempted flag.' });
      return;
    }
    try {
      const baileys = await getCustomerWorker(req);
      const state = await baileys.setHiddenStatusExemption(req.body.jid, req.body.exempted);
      res.json(state);
    } catch (err) {
      res.status(400).json({
        error:
          err instanceof Error
            ? err.message
            : 'Failed to update hidden status exemption.',
      });
    }
  });

  app.put('/api/whatsapp/auto-reply/enabled', async (req, res) => {
    if (typeof req.body?.enabled !== 'boolean') {
      res.status(400).json({ error: 'Provide a boolean enabled flag.' });
      return;
    }
    try {
      const baileys = await getCustomerWorker(req);
      const state = await baileys.updateAutoReplyEnabled(req.body.enabled);
      res.json(state);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to update auto-reply switch.',
      });
    }
  });

  app.post('/api/whatsapp/auto-reply/rules', async (req, res) => {
    try {
      const baileys = await getCustomerWorker(req);
      const state = await baileys.addAutoReplyRule(req.body ?? {});
      res.json(state);
    } catch (err) {
      const e = err as Error & { statusCode?: number; conflict?: unknown };
      res.status(e.statusCode === 409 ? 409 : 400).json({
        error: err instanceof Error ? err.message : 'Failed to add auto-reply rule.',
        ...(e.conflict ? { conflict: e.conflict } : {}),
      });
    }
  });

  app.put('/api/whatsapp/auto-reply/rules/:id', async (req, res) => {
    try {
      const baileys = await getCustomerWorker(req);
      const state = await baileys.updateAutoReplyRule(req.params.id, req.body ?? {});
      res.json(state);
    } catch (err) {
      const e = err as Error & { statusCode?: number; conflict?: unknown };
      res.status(e.statusCode === 409 ? 409 : 400).json({
        error: err instanceof Error ? err.message : 'Failed to update auto-reply rule.',
        ...(e.conflict ? { conflict: e.conflict } : {}),
      });
    }
  });

  app.delete('/api/whatsapp/auto-reply/rules/:id', async (req, res) => {
    try {
      const baileys = await getCustomerWorker(req);
      const state = await baileys.deleteAutoReplyRule(req.params.id);
      res.json(state);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to delete auto-reply rule.',
      });
    }
  });

  // --- Zero-Firestore Auto-Reply HUD (2-key history, Revert, Public/Private, Unique-on-Redeem) ---
  app.get('/api/whatsapp/auto-reply/hud', async (req, res) => {
    try {
      const [hud, baileys] = await Promise.all([
        getUserAutoReplyHud(req.authUser!.uid),
        getCustomerWorker(req),
      ]);
      const activeHud =
        hud.activeSlot === 'previous' && hud.previous
          ? hud.previous
          : hud.current ?? hud.previous ?? null;
      let state = baileys.getSnapshot();
      const workerCfg = state.autoReplyConfig;
      if (activeHud) {
        const workerEmptyWhileHudHasRules =
          workerCfg.rules.length === 0 &&
          !workerCfg.enabled &&
          (activeHud.rules.length > 0 || activeHud.enabled);
        if (workerEmptyWhileHudHasRules) {
          state = await baileys.replaceAutoReplyConfig(activeHud.enabled, activeHud.rules);
        }
      }
      res.json({ hud, autoReplyConfig: state.autoReplyConfig });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to load Auto-Reply HUD.',
      });
    }
  });

  app.post('/api/whatsapp/auto-reply/hud/save', async (req, res) => {
    if (typeof req.body?.enabled !== 'boolean' || !Array.isArray(req.body?.rules)) {
      res.status(400).json({
        error: 'Provide a boolean enabled flag and a rules array.',
      });
      return;
    }
    try {
      const enabled = req.body.enabled;
      const rules = req.body.rules;
      const visibility =
        req.body?.visibility === 'private' || req.body?.visibility === 'public'
          ? req.body.visibility
          : undefined;
      const baileys = await getCustomerWorker(req);
      const state = await baileys.replaceAutoReplyConfig(enabled, rules);
      const hud = await saveUserAutoReplyHud({
        uid: req.authUser!.uid,
        enabled: state.autoReplyConfig.enabled,
        rules: state.autoReplyConfig.rules,
        visibility,
      });
      res.json({ state, hud });
    } catch (err) {
      if (err instanceof HudHttpError) {
        res.status(err.status).json({ error: err.message, code: err.code });
        return;
      }
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to save Auto-Reply HUD.',
      });
    }
  });

  app.post('/api/whatsapp/auto-reply/hud/revert', async (req, res) => {
    try {
      const { snapshot: hud, activeVersion } = await revertUserAutoReplyHud(req.authUser!.uid);
      const baileys = await getCustomerWorker(req);
      const state = await baileys.replaceAutoReplyConfig(
        activeVersion.enabled,
        activeVersion.rules
      );
      res.json({ state, hud });
    } catch (err) {
      if (err instanceof HudHttpError) {
        res.status(err.status).json({ error: err.message, code: err.code });
        return;
      }
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to revert Auto-Reply HUD.',
      });
    }
  });

  app.put('/api/whatsapp/auto-reply/hud/visibility', async (req, res) => {
    const visibility = req.body?.visibility === 'private' ? 'private' : 'public';
    try {
      const hud = await setUserAutoReplyHudVisibility(req.authUser!.uid, visibility);
      res.json({ hud });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to update HUD visibility.',
      });
    }
  });

  app.get('/api/whatsapp/auto-reply/hud/preview/:code', async (req, res) => {
    try {
      const preview = await previewAutoReplyHudByCode(req.params.code, req.authUser!.uid);
      res.json({ preview });
    } catch (err) {
      if (err instanceof HudHttpError) {
        res.status(err.status).json({ error: err.message, code: err.code });
        return;
      }
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to preview Auto-Reply HUD.',
      });
    }
  });

  app.post('/api/whatsapp/auto-reply/hud/redeem', async (req, res) => {
    const code = typeof req.body?.code === 'string' ? req.body.code : '';
    const mode = req.body?.mode === 'replace' ? 'replace' : 'merge';
    try {
      const baileys = await getCustomerWorker(req);
      let currentCfg = baileys.getSnapshot().autoReplyConfig;
      if (currentCfg.rules.length === 0 && !currentCfg.enabled) {
        const existingHud = await getUserAutoReplyHud(req.authUser!.uid);
        const activeHud =
          existingHud.activeSlot === 'previous' && existingHud.previous
            ? existingHud.previous
            : existingHud.current ?? existingHud.previous ?? null;
        if (activeHud && (activeHud.rules.length > 0 || activeHud.enabled)) {
          currentCfg = { enabled: activeHud.enabled, rules: activeHud.rules };
        }
      }
      const result = await redeemAutoReplyHudCode({
        uid: req.authUser!.uid,
        code,
        mode,
        existingEnabled: currentCfg.enabled,
        existingRules: currentCfg.rules,
      });
      const state = await baileys.replaceAutoReplyConfig(
        result.appliedEnabled,
        result.appliedRules
      );
      res.json({
        state,
        hud: result.snapshot,
        importedCount: result.importedCount,
      });
    } catch (err) {
      if (err instanceof HudHttpError) {
        res.status(err.status).json({ error: err.message, code: err.code });
        return;
      }
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to redeem Auto-Reply HUD.',
      });
    }
  });

  app.put('/api/whatsapp/greetings/master', async (req, res) => {
    if (typeof req.body?.enabled !== 'boolean') {
      res.status(400).json({ error: 'Provide a boolean enabled flag.' });
      return;
    }
    try {
      const baileys = await getCustomerWorker(req);
      const state = await baileys.updateGroupGreetingsMaster(req.body.enabled);
      res.json(state);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to update greetings master switch.',
      });
    }
  });

  app.put('/api/whatsapp/greetings/group', async (req, res) => {
    const jid = typeof req.body?.jid === 'string' ? req.body.jid.trim() : '';
    if (!jid.endsWith('@g.us')) {
      res.status(400).json({ error: 'Valid group JID ending in @g.us is required.' });
      return;
    }
    try {
      const baileys = await getCustomerWorker(req);
      const state = await baileys.updateGroupGreetingSettings(jid, req.body ?? {});
      res.json(state);
    } catch (err) {
      const e = err as Error & { statusCode?: number; claimedBy?: unknown };
      const status = e.statusCode === 403 || e.statusCode === 409 ? e.statusCode : 400;
      res.status(status).json({
        error: err instanceof Error ? err.message : 'Failed to update group greeting settings.',
        ...(e.claimedBy ? { claimedBy: e.claimedBy } : {}),
      });
    }
  });

  app.delete('/api/whatsapp/greetings/claim/:jid', async (req, res) => {
    try {
      const baileys = await getCustomerWorker(req);
      const state = await baileys.releaseGroupGreetingClaim(decodeURIComponent(req.params.jid));
      res.json(state);
    } catch (err) {
      const e = err as Error & { statusCode?: number };
      res.status(e.statusCode === 403 ? 403 : 400).json({
        error: err instanceof Error ? err.message : 'Failed to release group greeting claim.',
      });
    }
  });

  app.post('/api/whatsapp/greetings/test', async (req, res) => {
    const jid = typeof req.body?.jid === 'string' ? req.body.jid.trim() : '';
    const action = req.body?.action === 'leave' ? 'leave' : 'join';
    if (!jid.endsWith('@g.us')) {
      res.status(400).json({ error: 'Valid group JID ending in @g.us is required.' });
      return;
    }
    try {
      const baileys = await getCustomerWorker(req);
      const result = await baileys.sendTestGroupGreeting(jid, action);
      res.json(result);
    } catch (err) {
      const e = err as Error & { statusCode?: number };
      res.status(e.statusCode === 403 ? 403 : 400).json({
        error: err instanceof Error ? err.message : 'Failed to send test greeting.',
      });
    }
  });

  app.put('/api/whatsapp/backup/enabled', async (req, res) => {
    if (typeof req.body?.enabled !== 'boolean') {
      res.status(400).json({ error: 'Provide a boolean enabled flag.' });
      return;
    }
    try {
      const baileys = await getCustomerWorker(req);
      const state = await baileys.updateOfflineBackupEnabled(req.body.enabled);
      res.json(state);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to update 24h backup switch.',
      });
    }
  });

  app.post('/api/whatsapp/backup/catchup', async (req, res) => {
    try {
      const baileys = await getCustomerWorker(req);
      const state = await baileys.runOfflineBackupCatchUpNow();
      res.json(state);
    } catch (err) {
      sendKnownError(res, err, 'Failed to run 24h catch-up.');
    }
  });

  app.put('/api/whatsapp/group-security', async (req, res) => {
    const jid = typeof req.body?.jid === 'string' ? req.body.jid.trim() : '';
    if (!jid.endsWith('@g.us')) {
      res.status(400).json({ error: 'Valid group JID ending in @g.us is required.' });
      return;
    }
    const patch: {
      antiLinkEnabled?: boolean;
      antiSpamEnabled?: boolean;
      antiBotEnabled?: boolean;
      antiStatusEnabled?: boolean;
      muteEnabled?: boolean;
      warnLimit?: number;
      allowedDomains?: string[];
    } = {};
    if (typeof req.body?.antiLinkEnabled === 'boolean') {
      patch.antiLinkEnabled = req.body.antiLinkEnabled;
    }
    if (typeof req.body?.antiSpamEnabled === 'boolean') {
      patch.antiSpamEnabled = req.body.antiSpamEnabled;
    }
    if (typeof req.body?.antiBotEnabled === 'boolean') {
      patch.antiBotEnabled = req.body.antiBotEnabled;
    }
    if (typeof req.body?.antiStatusEnabled === 'boolean') {
      patch.antiStatusEnabled = req.body.antiStatusEnabled;
    }
    if (typeof req.body?.muteEnabled === 'boolean') {
      patch.muteEnabled = req.body.muteEnabled;
    }
    if (req.body?.warnLimit !== undefined) {
      patch.warnLimit = Number(req.body.warnLimit);
    }
    if (Array.isArray(req.body?.allowedDomains)) {
      patch.allowedDomains = req.body.allowedDomains.filter(
        (v: unknown): v is string => typeof v === 'string'
      );
    }
    try {
      const baileys = await getCustomerWorker(req);
      const state = await baileys.updateGroupSecurity(jid, patch);
      res.json(state);
    } catch (err) {
      sendKnownError(res, err, 'Failed to update group security settings.');
    }
  });

  app.delete('/api/whatsapp/group-security/warnings/:jid', async (req, res) => {
    const jid = decodeURIComponent(req.params.jid);
    if (!jid.endsWith('@g.us')) {
      res.status(400).json({ error: 'Valid group JID ending in @g.us is required.' });
      return;
    }
    const member =
      typeof req.query?.member === 'string' && req.query.member.trim()
        ? req.query.member.trim()
        : undefined;
    try {
      const baileys = await getCustomerWorker(req);
      const state = await baileys.clearGroupWarnings(jid, member);
      res.json(state);
    } catch (err) {
      sendKnownError(res, err, 'Failed to clear group warnings.');
    }
  });

  app.post('/api/whatsapp/group-security/unmute/:jid', async (req, res) => {
    const jid = decodeURIComponent(req.params.jid);
    if (!jid.endsWith('@g.us')) {
      res.status(400).json({ error: 'Valid group JID ending in @g.us is required.' });
      return;
    }
    const canonicalKeys = Array.isArray(req.body?.canonicalKeys)
      ? req.body.canonicalKeys.filter((v: unknown): v is string => typeof v === 'string' && v.trim().length > 0)
      : undefined;
    try {
      const baileys = await getCustomerWorker(req);
      const state = await baileys.unmuteGroupMembers(jid, canonicalKeys);
      res.json(state);
    } catch (err) {
      sendKnownError(res, err, 'Failed to unmute group member(s).');
    }
  });

  app.put('/api/whatsapp/status-privacy', async (req, res) => {
    try {
      const baileys = await getCustomerWorker(req);
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const state = await baileys.updateStatusPrivacyConfig({
        mode: body.mode,
        list: Array.isArray(body.list) ? body.list : undefined,
        source: 'manual',
      });
      res.json(state);
    } catch (err) {
      sendKnownError(res, err, 'Failed to update status privacy settings.');
    }
  });

  app.put('/api/whatsapp/spam/settings', async (req, res) => {
    const delayMs = Number(req.body?.delayMs);
    if (!Number.isFinite(delayMs)) {
      res.status(400).json({ error: 'Provide a numeric delayMs between 1 and 100.' });
      return;
    }
    try {
      const baileys = await getCustomerWorker(req);
      const state = await baileys.updateSpamSettings({ delayMs });
      res.json(state);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to update burst spam speed.',
      });
    }
  });

  app.post('/api/whatsapp/spam/stop', async (req, res) => {
    try {
      const baileys = await getCustomerWorker(req);
      res.json(baileys.stopActiveSpam());
    } catch (err) {
      sendKnownError(res, err, 'Failed to stop burst spam.');
    }
  });

  app.put('/api/whatsapp/license', async (req, res) => {
    try {
      const baileys = await getCustomerWorker(req);
      const state = await baileys.updateLicenseConfig(req.body ?? {});
      res.json(state);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to update license settings.',
      });
    }
  });

  app.put('/api/whatsapp/schedules/:id/time', async (req, res) => {
    const scheduledFor =
      typeof req.body?.scheduledFor === 'string' ? req.body.scheduledFor.trim() : '';
    if (!scheduledFor) {
      res.status(400).json({ error: 'Provide a valid scheduledFor date/time.' });
      return;
    }
    try {
      const baileys = await getCustomerWorker(req);
      const state = await baileys.setScheduledStatusTime(req.params.id, scheduledFor);
      res.json(state);
    } catch (err) {
      res.status(400).json({
        error:
          err instanceof Error
            ? err.message
            : 'Failed to update scheduled status time.',
      });
    }
  });

  app.post('/api/whatsapp/schedules/:id/post-now', async (req, res) => {
    try {
      const baileys = await getCustomerWorker(req);
      const state = await baileys.triggerScheduledStatusNow(req.params.id);
      res.json(state);
    } catch (err) {
      res.status(400).json({
        error:
          err instanceof Error
            ? err.message
            : 'Failed to trigger scheduled status.',
      });
    }
  });

  app.post('/api/whatsapp/schedules/:id/cancel', async (req, res) => {
    try {
      const baileys = await getCustomerWorker(req);
      const state = await baileys.cancelScheduledStatus(req.params.id);
      res.json(state);
    } catch (err) {
      res.status(400).json({
        error:
          err instanceof Error
            ? err.message
            : 'Failed to cancel scheduled status.',
      });
    }
  });

  app.delete('/api/whatsapp/schedules/:id', async (req, res) => {
    try {
      const baileys = await getCustomerWorker(req);
      const state = await baileys.deleteScheduledStatus(req.params.id);
      res.json(state);
    } catch (err) {
      res.status(400).json({
        error:
          err instanceof Error
            ? err.message
            : 'Failed to delete scheduled status.',
      });
    }
  });

  // Customer Broadcast Scheduler Routes (Bot -> Broadcast)
  broadcastService.attachSessionLookup({
    getWorkerIfLive: (uid) => {
      const worker = sessionManager.getExistingWorker(uid);
      if (
        !worker ||
        !worker.isBroadcastSocketLive ||
        !worker.prepareBroadcastRecipients ||
        !worker.sendBroadcastText
      ) {
        return null;
      }
      if (!worker.isBroadcastSocketLive()) return null;
      return {
        isSocketLive: () => Boolean(worker.isBroadcastSocketLive?.()),
        prepareBroadcastRecipients: (direct, groups) =>
          worker.prepareBroadcastRecipients!(direct, groups),
        sendBroadcastText: (jid, text) => worker.sendBroadcastText!(jid, text),
      };
    },
  });

  const sendBroadcastError = (res: express.Response, err: unknown, fallback: string) => {
    const statusCode =
      typeof (err as { statusCode?: unknown })?.statusCode === 'number'
        ? (err as { statusCode: number }).statusCode
        : 400;
    const code =
      typeof (err as { code?: unknown })?.code === 'string'
        ? (err as { code: string }).code
        : 'BROADCAST_ERROR';
    res.status(statusCode).json({
      error: err instanceof Error ? err.message : fallback,
      code,
    });
  };

  app.use('/api/broadcasts', requireVerifiedUser);

  app.get('/api/users', requireVerifiedUser, async (req, res) => {
    try {
      const baileys = await getCustomerWorker(req);
      const offset = Number(req.query.offset ?? 0) || 0;
      const limit = Number(req.query.limit ?? 25) || 25;
      const search = typeof req.query.search === 'string' ? req.query.search : '';
      const page = await baileys.getPermanentDirectUsersPage({
        offset,
        limit,
        search,
      });
      res.json(page);
    } catch (err) {
      sendBroadcastError(res, err, 'Failed to load users.');
    }
  });

  app.get('/api/broadcasts/audience', async (req, res) => {
    try {
      const baileys = await getCustomerWorker(req);
      const refresh = String(req.query.refresh || '') === '1';
      if (refresh && baileys.isBroadcastSocketLive()) {
        await baileys.refreshGroups().catch(() => undefined);
      }
      const page = await baileys.getPermanentDirectUsersPage({ offset: 0, limit: 25 });
      res.json({
        directChats: page.directChats,
        groups: baileys.getBroadcastGroups(),
        fetchedAt: new Date().toISOString(),
        connected: baileys.isBroadcastSocketLive(),
      });
    } catch (err) {
      sendBroadcastError(res, err, 'Failed to load chats and groups.');
    }
  });

  app.get('/api/broadcasts/chats', async (req, res) => {
    try {
      const baileys = await getCustomerWorker(req);
      const offset = Number(req.query.offset ?? 0) || 0;
      const limit = Number(req.query.limit ?? 25) || 25;
      const search = typeof req.query.search === 'string' ? req.query.search : '';
      const page = await baileys.getPermanentDirectUsersPage({
        offset,
        limit,
        search,
      });
      res.json(page);
    } catch (err) {
      sendBroadcastError(res, err, 'Failed to load users.');
    }
  });

  app.post('/api/broadcasts/avatars', async (req, res) => {
    try {
      const rawJids = Array.isArray(req.body?.jids) ? req.body.jids : [];
      const jids = rawJids
        .filter((j: unknown): j is string => typeof j === 'string')
        .slice(0, 5);
      if (jids.length === 0) {
        res.json({ avatars: {} });
        return;
      }
      const baileys = await getCustomerWorker(req);
      const avatars = await baileys.fetchBroadcastProfilePictures(jids);
      res.json({ avatars });
    } catch (err) {
      sendBroadcastError(res, err, 'Failed to load profile pictures.');
    }
  });

  app.get('/api/broadcasts', async (req, res) => {
    try {
      const result = await broadcastService.listBroadcasts(req.authUser!.uid);
      res.json(result);
    } catch (err) {
      sendBroadcastError(res, err, 'Failed to load broadcasts.');
    }
  });

  app.post('/api/broadcasts', async (req, res) => {
    try {
      const result = await broadcastService.createBroadcast(req.authUser!.uid, req.body ?? {});
      res.status(201).json(result);
    } catch (err) {
      sendBroadcastError(res, err, 'Failed to save broadcast.');
    }
  });

  app.put('/api/broadcasts/:id', async (req, res) => {
    try {
      const result = await broadcastService.updateBroadcast(
        req.authUser!.uid,
        String(req.params.id || ''),
        req.body ?? {}
      );
      res.json(result);
    } catch (err) {
      sendBroadcastError(res, err, 'Failed to update broadcast.');
    }
  });

  app.delete('/api/broadcasts/:id', async (req, res) => {
    try {
      const result = await broadcastService.deleteBroadcast(
        req.authUser!.uid,
        String(req.params.id || '')
      );
      res.json(result);
    } catch (err) {
      sendBroadcastError(res, err, 'Failed to delete broadcast.');
    }
  });

  app.post('/api/broadcasts/:id/send-now', async (req, res) => {
    try {
      const result = await broadcastService.triggerSendNow(
        req.authUser!.uid,
        String(req.params.id || '')
      );
      res.json(result);
    } catch (err) {
      sendBroadcastError(res, err, 'Failed to start broadcast.');
    }
  });

  app.post('/api/broadcasts/:id/pause', async (req, res) => {
    try {
      const result = await broadcastService.pauseBroadcast(
        req.authUser!.uid,
        String(req.params.id || '')
      );
      res.json(result);
    } catch (err) {
      sendBroadcastError(res, err, 'Failed to pause broadcast.');
    }
  });

  app.post('/api/broadcasts/:id/resume', async (req, res) => {
    try {
      const result = await broadcastService.resumeBroadcast(
        req.authUser!.uid,
        String(req.params.id || '')
      );
      res.json(result);
    } catch (err) {
      sendBroadcastError(res, err, 'Failed to resume broadcast.');
    }
  });

  app.post('/api/broadcasts/generate-template', async (req, res) => {
    try {
      const body = (req.body ?? {}) as {
        prompt?: unknown;
        tone?: unknown;
        target?: unknown;
        variantCount?: unknown;
        directCount?: unknown;
        groupCount?: unknown;
      };
      const target =
        body.target === 'direct' || body.target === 'group' || body.target === 'both'
          ? body.target
          : undefined;
      const result = await broadcastService.generateTemplateWithAi({
        prompt: typeof body.prompt === 'string' ? body.prompt : '',
        tone: typeof body.tone === 'string' ? body.tone : undefined,
        target,
        variantCount: typeof body.variantCount === 'number' ? body.variantCount : 2,
        directCount: typeof body.directCount === 'number' ? body.directCount : undefined,
        groupCount: typeof body.groupCount === 'number' ? body.groupCount : undefined,
      });
      res.json(result);
    } catch (err) {
      sendBroadcastError(res, err, 'Could not generate message template.');
    }
  });

  app.post('/api/broadcasts/test-send', async (req, res) => {
    try {
      const rawMessage = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
      if (!rawMessage) {
        res.status(400).json({ error: 'Write a message first before sending a test.' });
        return;
      }
      const baileys = await getCustomerWorker(req);
      if (!baileys.isBroadcastSocketLive()) {
        res.status(400).json({ error: 'Connect your WhatsApp bot first to send a test.' });
        return;
      }
      const snap = baileys.getSnapshot();
      const ownJid = snap.connectedUser?.jid;
      if (!ownJid) {
        res.status(400).json({ error: 'Could not detect your connected WhatsApp number.' });
        return;
      }
      const rendered = renderBroadcastMessage(rawMessage, {
        kind: 'direct',
        name: snap.connectedUser?.name || 'there',
      });
      await baileys.sendBroadcastText(ownJid, rendered);
      res.json({ ok: true });
    } catch (err) {
      sendBroadcastError(res, err, 'Failed to send test message.');
    }
  });

  // Legacy HMAC-authenticated endpoints (disabled by default now that Affiliate runs in-process).
  const legacyAffiliateSyncEnabled = process.env.ENABLE_LEGACY_AFFILIATE_SYNC === 'true';
  const affiliateInboundNonceCache = new PhantomNonceCache();
  const requireAffiliateInternalHmac: express.RequestHandler = (req, res, next) => {
    if (!legacyAffiliateSyncEnabled) {
      res.status(410).json({
        error: 'Legacy affiliate-sync endpoints are disabled. Affiliate runs in-process.',
        code: 'LEGACY_SYNC_DISABLED',
      });
      return;
    }
    const cfg = getAffiliateClientConfig();
    const rawBody = (req as express.Request & { rawBody?: string }).rawBody ?? '';
    const check = verifyPhantomInboundHmac({
      secret: cfg.inboundSecret,
      method: req.method,
      path: req.path,
      timestamp: String(req.headers['x-phantom-timestamp'] ?? ''),
      nonce: String(req.headers['x-phantom-nonce'] ?? ''),
      signature: String(req.headers['x-phantom-signature'] ?? ''),
      rawBody,
      nonceCache: affiliateInboundNonceCache,
    });
    if (!check.valid) {
      res.status(401).json({ error: check.reason, code: 'INVALID_HMAC' });
      return;
    }
    next();
  };

  app.get(
    '/api/internal/affiliate-sync/purchases',
    requireAffiliateInternalHmac,
    async (req, res) => {
      try {
        const db = getAdminFirestore();
        if (!db) {
          res.status(503).json({ error: 'Database not configured.', code: 'DB_UNAVAILABLE' });
          return;
        }
        const rawLimit = Number(req.query.limit ?? 100);
        const limit = Number.isFinite(rawLimit) ? rawLimit : 100;
        const events = await collectPendingAffiliatePurchaseEvents(db, limit);
        res.json({ events });
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Failed to collect pending affiliate events.',
          code: 'AFFILIATE_SYNC_ERROR',
        });
      }
    }
  );

  app.post(
    '/api/internal/affiliate-sync/ack',
    requireAffiliateInternalHmac,
    async (req, res) => {
      try {
        const db = getAdminFirestore();
        if (!db) {
          res.status(503).json({ error: 'Database not configured.', code: 'DB_UNAVAILABLE' });
          return;
        }
        const acksRaw = Array.isArray(req.body?.acks) ? req.body.acks : [];
        const acks: AffiliateAckItem[] = (acksRaw as unknown[])
          .filter((a): a is Record<string, unknown> => Boolean(a && typeof a === 'object'))
          .slice(0, 200)
          .map((a) => ({
            eventId: typeof a.eventId === 'string' ? a.eventId : '',
            sourceType: a.sourceType as AffiliateAckItem['sourceType'],
            sourceId: typeof a.sourceId === 'string' ? a.sourceId : '',
          }));
        const result = await acknowledgeSyncedAffiliateEvents(db, acks);
        res.json({ ok: true, updated: result.updated });
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Failed to acknowledge affiliate events.',
          code: 'AFFILIATE_ACK_ERROR',
        });
      }
    }
  );

  app.get(
    '/api/internal/affiliate-sync/verify-registration',
    requireAffiliateInternalHmac,
    async (req, res) => {
      try {
        const cfg = getAffiliateClientConfig();
        if (!cfg.hashSalt) {
          res.status(503).json({ error: 'AFFILIATE_HASH_SALT is not configured.', code: 'CONFIG_MISSING' });
          return;
        }
        const emailHash = typeof req.query.emailHash === 'string' ? req.query.emailHash.trim().toLowerCase() : '';
        const phoneHash = typeof req.query.phoneHash === 'string' ? req.query.phoneHash.trim().toLowerCase() : '';
        if (!emailHash && !phoneHash) {
          res.status(400).json({ error: 'Provide emailHash or phoneHash.', code: 'INVALID_QUERY' });
          return;
        }
        const afterMs = typeof req.query.afterIso === 'string' ? Date.parse(req.query.afterIso) : NaN;
        const beforeMs = typeof req.query.beforeIso === 'string' ? Date.parse(req.query.beforeIso) : NaN;

        const timingMatch = (a: string | null, b: string): boolean => {
          if (!a || !b || a.length !== b.length) return false;
          const bufA = Buffer.from(a, 'utf8');
          const bufB = Buffer.from(b, 'utf8');
          return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
        };

        let candidates: Array<{ id: string; data: Record<string, unknown> }> = [];
        if (isMongoAppStateConfigured()) {
          candidates = await mongoListCollectionDocs('fs_users_mirror');
        }
        if (candidates.length === 0) {
          const db = getAdminFirestore();
          if (db) {
            const snap = await db.collection('users').limit(1000).get();
            candidates = snap.docs.map((d) => ({ id: d.id, data: d.data() as Record<string, unknown> }));
          }
        }

        for (const doc of candidates) {
          const createdMs = Date.parse(toIsoOrNow(doc.data.createdAt, ''));
          if (Number.isFinite(afterMs) && Number.isFinite(createdMs) && createdMs < afterMs) continue;
          if (Number.isFinite(beforeMs) && Number.isFinite(createdMs) && createdMs > beforeMs) continue;

          const email = typeof doc.data.email === 'string' ? doc.data.email.trim().toLowerCase() : null;
          const phone =
            typeof doc.data.phoneNumberNormalized === 'string'
              ? doc.data.phoneNumberNormalized.trim()
              : typeof doc.data.phoneNumber === 'string'
              ? doc.data.phoneNumber.trim()
              : null;

          const emailMatched = Boolean(emailHash && timingMatch(hashAffiliateEmail(email, cfg.hashSalt), emailHash));
          const phoneMatched = Boolean(phoneHash && timingMatch(hashAffiliatePhone(phone, cfg.hashSalt), phoneHash));

          if (emailMatched || phoneMatched) {
            res.json({
              found: true,
              customerUid: typeof doc.data.uid === 'string' ? doc.data.uid : doc.id,
              email: email || undefined,
              phone: phone || undefined,
            });
            return;
          }
        }

        res.json({ found: false });
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Failed to verify registration.',
          code: 'AFFILIATE_VERIFY_ERROR',
        });
      }
    }
  );

  app.post(
    '/api/internal/notifications/affiliate',
    requireAffiliateInternalHmac,
    async (req, res) => {
      try {
        const recipientUid =
          typeof req.body?.recipientUid === 'string' && req.body.recipientUid.trim()
            ? req.body.recipientUid.trim()
            : null;
        const recipientRole: 'customer' | 'admin' =
          req.body?.recipientRole === 'admin' ? 'admin' : 'customer';
        const title = typeof req.body?.title === 'string' ? req.body.title.trim().slice(0, 120) : '';
        const message =
          typeof req.body?.message === 'string' ? req.body.message.trim().slice(0, 500) : '';
        if (!title || !message) {
          res.status(400).json({ error: 'title and message are required.', code: 'INVALID_INPUT' });
          return;
        }
        const severity =
          req.body?.severity === 'critical' || req.body?.severity === 'important'
            ? 'important'
            : 'info';
        const type =
          typeof req.body?.type === 'string' && req.body.type.trim()
            ? req.body.type.trim().slice(0, 64)
            : 'affiliate_update';

        await createNotification({
          recipientUid,
          recipientRole,
          type,
          title,
          message,
          severity,
          linkTab: null,
        });
        res.status(201).json({ ok: true });
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Failed to deliver affiliate notification.',
          code: 'AFFILIATE_NOTIFY_ERROR',
        });
      }
    }
  );

  // Return structured JSON 404 for unknown API endpoints instead of SPA HTML
  app.all('/api/*', (_req, res) => {
    res.status(404).json({
      error: 'API endpoint not found.',
      code: 'NOT_FOUND',
    });
  });

  if (isProd) {
    // Redirect direct browser visits on Railway hostnames straight to the public
    // Cloudflare frontend so users always land there and Railway never spends
    // egress serving the full site bundle. API, WebSocket, and health checks stay live.
    const resolveRedirectTargetOrigin = (): string => {
      return sanitizePublicSiteUrl(process.env.PUBLIC_SITE_URL || process.env.APP_URL);
    };
    const publicFrontendOrigin = resolveRedirectTargetOrigin();
    let publicFrontendHost = '';
    try {
      publicFrontendHost = new URL(publicFrontendOrigin).host.toLowerCase();
    } catch {
      publicFrontendHost = '';
    }
    app.use((req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        next();
        return;
      }
      const rawHost = String(req.headers['x-forwarded-host'] || req.headers.host || '');
      const reqHost = rawHost.split(',')[0].trim().split(':')[0].toLowerCase();
      if (
        !reqHost.endsWith('.up.railway.app') ||
        !publicFrontendHost ||
        reqHost === publicFrontendHost.split(':')[0]
      ) {
        next();
        return;
      }
      const reqPath = req.path || '/';
      if (
        reqPath === '/api' ||
        reqPath.startsWith('/api/') ||
        reqPath === '/ws' ||
        reqPath.startsWith('/ws/') ||
        reqPath === '/healthz'
      ) {
        next();
        return;
      }
      const safePath =
        req.originalUrl && req.originalUrl.startsWith('/') && !req.originalUrl.startsWith('//')
          ? req.originalUrl
          : '/';
      res.setHeader('Cache-Control', 'public, max-age=300');
      res.redirect(302, `${publicFrontendOrigin}${safePath}`);
    });

    const distDir = path.resolve(process.cwd(), 'dist');
    const indexHtmlPath = path.resolve(distDir, 'index.html');
    const cachedIndexHtml = fs.existsSync(indexHtmlPath)
      ? fs.readFileSync(indexHtmlPath, 'utf8')
      : '';
    const STATIC_GZIP_EXT_RE = /\.(?:js|mjs|css|svg|json|webmanifest|xml|txt)$/i;
    app.use((req, res, next) => {
      if (
        req.method !== 'GET' ||
        req.headers.range ||
        !String(req.headers['accept-encoding'] || '').includes('gzip')
      ) {
        next();
        return;
      }
      const reqPath = req.path || '';
      if (!STATIC_GZIP_EXT_RE.test(reqPath)) {
        next();
        return;
      }
      const safeRel = path.normalize(reqPath).replace(/^(\.\.(\/|\\|$))+/, '').replace(/^[/\\]+/, '');
      const fullPath = path.resolve(distDir, safeRel);
      if (!fullPath.startsWith(distDir + path.sep)) {
        next();
        return;
      }
      fs.stat(fullPath, (err, stat) => {
        if (err || !stat.isFile() || stat.size < 1024) {
          next();
          return;
        }
        const ext = path.extname(fullPath).toLowerCase();
        const mimeMap: Record<string, string> = {
          '.js': 'application/javascript; charset=utf-8',
          '.mjs': 'application/javascript; charset=utf-8',
          '.css': 'text/css; charset=utf-8',
          '.svg': 'image/svg+xml',
          '.json': 'application/json; charset=utf-8',
          '.webmanifest': 'application/manifest+json; charset=utf-8',
          '.xml': 'application/xml; charset=utf-8',
          '.txt': 'text/plain; charset=utf-8',
        };
        const contentType = mimeMap[ext];
        if (!contentType) {
          next();
          return;
        }
        const normalizedPath = fullPath.replace(/\\/g, '/');
        if (normalizedPath.includes('/assets/')) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        } else if (
          normalizedPath.endsWith('/sw.js') ||
          normalizedPath.endsWith('/manifest.webmanifest')
        ) {
          res.setHeader('Cache-Control', 'no-cache');
        } else {
          res.setHeader('Cache-Control', 'public, max-age=86400');
        }
        res.setHeader('Content-Type', contentType);
        res.setHeader('Content-Encoding', 'gzip');
        res.append('Vary', 'Accept-Encoding');
        const readStream = fs.createReadStream(fullPath);
        const gzipStream = zlib.createGzip({ level: 4 });
        readStream.on('error', () => {
          if (!res.headersSent) next();
          else res.end();
        });
        gzipStream.on('error', () => {
          if (!res.headersSent) next();
          else res.end();
        });
        res.on('close', () => {
          if (!res.writableEnded) {
            readStream.destroy();
            gzipStream.destroy();
          }
        });
        readStream.pipe(gzipStream).pipe(res);
      });
    });
    app.use(
      express.static(distDir, {
        index: false,
        etag: true,
        lastModified: true,
        setHeaders: (res, filePath) => {
          const normalizedPath = filePath.replace(/\\/g, '/');
          if (normalizedPath.includes('/assets/')) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          } else if (
            normalizedPath.endsWith('/sw.js') ||
            normalizedPath.endsWith('/manifest.webmanifest')
          ) {
            res.setHeader('Cache-Control', 'no-cache');
          } else {
            res.setHeader('Cache-Control', 'public, max-age=86400');
          }
        },
      })
    );
    app.get('*', async (req, res) => {
      const rawHtml =
        cachedIndexHtml ||
        (fs.existsSync(indexHtmlPath) ? fs.readFileSync(indexHtmlPath, 'utf8') : '');
      if (!rawHtml) {
        res.status(503).send('PHANTOM production build not found. Run npm run build.');
        return;
      }
      const { origin, canonicalUrl, meta } = await resolveRouteSeoForRequest(req);
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
      res.send(injectRouteSeoMeta(rawHtml, origin, meta, canonicalUrl));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    const devIndexHtmlPath = path.resolve(process.cwd(), 'index.html');
    app.use(async (req, res, next) => {
      if (req.method !== 'GET') {
        next();
        return;
      }
      const pathname = req.path || '/';
      if (
        pathname.startsWith('/api/') ||
        pathname.startsWith('/ws/') ||
        pathname.startsWith('/@') ||
        pathname.startsWith('/src/') ||
        pathname.startsWith('/node_modules/') ||
        pathname.startsWith('/og/') ||
        pathname.startsWith('/icons/') ||
        pathname.startsWith('/assets/') ||
        /\.[a-z0-9]{1,8}$/i.test(pathname)
      ) {
        next();
        return;
      }
      const accept = String(req.headers.accept || '');
      if (accept && !accept.includes('text/html') && !accept.includes('*/*')) {
        next();
        return;
      }
      try {
        const raw = fs.readFileSync(devIndexHtmlPath, 'utf8');
        const transformed = await vite.transformIndexHtml(req.originalUrl, raw);
        const { origin, canonicalUrl, meta } = await resolveRouteSeoForRequest(req);
        res.status(200).setHeader('Content-Type', 'text/html; charset=utf-8');
        res.end(injectRouteSeoMeta(transformed, origin, meta, canonicalUrl));
      } catch (err) {
        next(err);
      }
    });
    app.use(vite.middlewares);
  }

  const server = http.createServer(app);
  const wss = new WebSocketServer({
    server,
    path: '/ws/whatsapp',
    perMessageDeflate: {
      threshold: 1024,
      zlibDeflateOptions: { level: 4 },
      clientNoContextTakeover: true,
      serverNoContextTakeover: true,
    },
    verifyClient: (info, done) => {
      const originHeader = typeof info.req.headers.origin === 'string' ? info.req.headers.origin : '';
      if (!originHeader || allowedCorsOrigins.size === 0) {
        done(true);
        return;
      }
      const allowed = isAllowedOrigin(
        originHeader,
        info.req.headers.host,
        info.req.headers['x-forwarded-host']
      );
      done(allowed, allowed ? undefined : 403, allowed ? undefined : 'Origin not allowed');
    },
  });

  wss.on('connection', (ws) => {
    let authenticated = false;
    let unsubscribe: (() => void) | null = null;
    let pingInterval: ReturnType<typeof setInterval> | null = null;
    let lastStateHash = '';

    const authTimeout = setTimeout(() => {
      if (!authenticated && ws.readyState === WebSocket.OPEN) {
        ws.send(
          JSON.stringify({
            type: 'auth_error',
            code: 'AUTH_REQUIRED',
            error: 'Authentication timeout. Please sign in again.',
          })
        );
        ws.close(4401, 'Authentication required');
      }
    }, 10000);

    ws.on('message', (raw) => {
      let parsed: { type?: string; token?: string };
      try {
        parsed = JSON.parse(raw.toString()) as { type?: string; token?: string };
      } catch {
        return;
      }

      if (!authenticated) {
        if (parsed.type !== 'auth' || typeof parsed.token !== 'string') {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(
              JSON.stringify({
                type: 'auth_error',
                code: 'AUTH_REQUIRED',
                error: 'Send a valid Firebase ID token to subscribe.',
              })
            );
            ws.close(4401, 'Authentication required');
          }
          return;
        }

        void (async () => {
          const decoded = await verifyIdTokenString(parsed.token || '');
          if (ws.readyState !== WebSocket.OPEN) return;

          if (!decoded) {
            ws.send(
              JSON.stringify({
                type: 'auth_error',
                code: 'INVALID_TOKEN',
                error: 'Your session expired or is invalid. Please sign in again.',
              })
            );
            ws.close(4401, 'Invalid token');
            return;
          }

          const emailVerified = await resolveEffectiveEmailVerified(decoded);
          if (!emailVerified) {
            ws.send(
              JSON.stringify({
                type: 'auth_error',
                code: 'EMAIL_NOT_VERIFIED',
                error: 'Verify your email address before connecting to live updates.',
              })
            );
            ws.close(4403, 'Email not verified');
            return;
          }

          const wsAccess = await checkPaidBotAccess(
            {
              uid: decoded.uid,
              email: decoded.email ?? null,
              emailVerified: true,
              name: typeof decoded.name === 'string' ? decoded.name : null,
            },
            sessionHooks
          );
          if (!wsAccess.allowed) {
            const isSuspended = wsAccess.code === 'ACCOUNT_SUSPENDED';
            ws.send(
              JSON.stringify({
                type: isSuspended ? 'account_suspended' : 'license_required',
                code: wsAccess.code,
                error: wsAccess.error,
              })
            );
            ws.close(isSuspended ? 4403 : 4402, isSuspended ? 'Account suspended' : 'Active licence or trial required');
            return;
          }

          try {
            unsubscribe = await sessionManager.subscribeCustomer(decoded.uid, (snapshot) => {
              if (ws.readyState !== WebSocket.OPEN) return;
              const serialized = JSON.stringify({ type: 'state', payload: snapshot });
              const nextHash = crypto.createHash('sha256').update(serialized).digest('hex');
              if (nextHash === lastStateHash) return;
              lastStateHash = nextHash;
              ws.send(serialized);
            });
          } catch (err) {
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(
                JSON.stringify({
                  type: 'worker_error',
                  code: err instanceof WorkerManagerError ? err.code : 'WORKER_ERROR',
                  error:
                    err instanceof Error
                      ? err.message
                      : 'Failed to attach to your isolated WhatsApp worker.',
                })
              );
              ws.close(4503, 'Worker unavailable');
            }
            return;
          }

          authenticated = true;
          clearTimeout(authTimeout);
          allWsClients.add(ws);
          let uidBucket = userWsClients.get(decoded.uid);
          if (!uidBucket) {
            uidBucket = new Set<WebSocket>();
            userWsClients.set(decoded.uid, uidBucket);
          }
          uidBucket.add(ws);
          const wsIsAdmin = await isUserAdmin(decoded.uid, {
            uid: decoded.uid,
            email: decoded.email ?? null,
            emailVerified: true,
            name: typeof decoded.name === 'string' ? decoded.name : null,
          }).catch(() => false);
          if (wsIsAdmin) {
            adminWsClients.add(ws);
          }
          ws.send(JSON.stringify({ type: 'auth_ok', uid: decoded.uid, isAdmin: wsIsAdmin }));
          if (wsIsAdmin && ws.readyState === WebSocket.OPEN) {
            ws.send(
              JSON.stringify({
                type: 'live_connected_count',
                payload: sessionManager.getLiveConnectedSummary(),
              })
            );
          }
          void getSeasonUpdateState()
            .then((season) => {
              if (ws.readyState === WebSocket.OPEN) {
                ws.send(JSON.stringify({ type: 'season_update', payload: season }));
              }
            })
            .catch(() => undefined);
          void getPublicVideoGuides()
            .then((videoGuides) => {
              if (ws.readyState === WebSocket.OPEN) {
                ws.send(JSON.stringify({ type: 'video_guides_update', payload: videoGuides }));
              }
            })
            .catch(() => undefined);

          pingInterval = setInterval(() => {
            if (ws.readyState === WebSocket.OPEN) {
              ws.ping();
            }
          }, 20000);
        })();
        return;
      }

      if (parsed.type === 'ping' && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'pong' }));
      }
    });

    ws.on('close', () => {
      clearTimeout(authTimeout);
      if (pingInterval) clearInterval(pingInterval);
      if (unsubscribe) unsubscribe();
      allWsClients.delete(ws);
      adminWsClients.delete(ws);
      for (const [uidKey, bucket] of userWsClients.entries()) {
        if (bucket.delete(ws) && bucket.size === 0) {
          userWsClients.delete(uidKey);
        }
      }
    });
  });

  const AUTO_RECONNECT_CACHE_TTL_MS = 2 * 60_000;
  const canAutoReconnectUid = async (uid: string): Promise<boolean> => {
    if (isProd && !getAuthHealth().adminConfigured) {
      throw new Error('Firebase Admin not ready yet');
    }
    const nowMs = Date.now();
    const cached = autoReconnectCache.get(uid);
    if (cached && cached.expiresAtMs > nowMs) {
      return cached.allowed;
    }
    const access = await checkPaidBotAccess(
      { uid, email: '', name: '', emailVerified: true },
      sessionHooks
    );
    if (autoReconnectCache.size > 2000) {
      for (const [k, v] of autoReconnectCache.entries()) {
        if (v.expiresAtMs <= nowMs) autoReconnectCache.delete(k);
      }
    }
    if (access.allowed) {
      const subExpiryMs = getCachedPaidAccessExpiryMs(uid);
      const cacheUntilMs =
        subExpiryMs !== null && Number.isFinite(subExpiryMs)
          ? Math.min(nowMs + AUTO_RECONNECT_CACHE_TTL_MS, subExpiryMs)
          : nowMs + AUTO_RECONNECT_CACHE_TTL_MS;
      autoReconnectCache.set(uid, {
        allowed: true,
        expiresAtMs: cacheUntilMs,
      });
      return true;
    }
    // Never cache SUBSCRIPTION_REQUIRED ("no license") denials so newly purchased or
    // redeemed licenses reconnect immediately without any waiting window.
    if (access.code === 'ACCOUNT_SUSPENDED') {
      autoReconnectCache.set(uid, {
        allowed: false,
        expiresAtMs: nowMs + 30_000,
      });
      return false;
    }
    if (access.code === 'SUBSCRIPTION_REQUIRED') {
      autoReconnectCache.delete(uid);
      return false;
    }
    throw new Error(access.error || access.code || 'Temporary eligibility check error');
  };
  canAutoReconnectUidRef = canAutoReconnectUid;

  const connectingQueue = new ConnectingQueueService({
    concurrency: resolveConnectingQueueConcurrency(process.env.CONNECTING_QUEUE_CONCURRENCY),
    staggerMs: 2500,
    maxPasses: 3,
    maxAttemptsPerPass: 2,
    betweenUsersMs: 800,
    betweenRetriesMs: 3000,
    passCooldownMs: (nextPass) => (nextPass <= 2 ? 45_000 : 120_000),
    loadCandidates: async () => {
      const currentProvider = sessionBackups.getProviderKind();
      const [customers, metaList, storageScan] = await Promise.all([
        getCompanyCustomers(false).catch(() => [] as CompanyCustomerRecord[]),
        sessionBackups.listAllSessionMetadata().catch(() => []),
        typeof sessionBackups.listBackupUidsFromStorageWithStatus === 'function'
          ? sessionBackups.listBackupUidsFromStorageWithStatus(10_000).catch(() => ({ uids: [] as string[], ok: false }))
          : Promise.resolve({ uids: [] as string[], ok: false }),
      ]);
      const workersOverview = sessionManager.getAdminWorkersOverview();
      const workerByUid = new Map(workersOverview.workers.map((w) => [w.uid, w]));
      const metaByUid = new Map(metaList.map((m) => [m.uid, m]));
      const storageUidSet = new Set(storageScan.uids || []);

      const freeAccessActive = (await getFreeAccessState()).active;
      return customers.map((c) => {
        const w = workerByUid.get(c.uid);
        const meta = metaByUid.get(c.uid);
        const metaRevoked = meta ? isSessionEffectivelyRevoked(meta) : false;
        const metaHasBackup = Boolean(
          meta && ((meta.backupVersion ?? 0) > 0 || meta.latestObjectKey || meta.objectKey)
        );
        const storageHasBackup = storageUidSet.has(c.uid);
        const providerMismatch =
          metaHasBackup &&
          meta?.provider &&
          currentProvider &&
          meta.provider !== currentProvider &&
          !storageHasBackup
            ? `Saved backup (v${meta.backupVersion}) is on ${meta.provider.toUpperCase()}, not ${currentProvider.toUpperCase()}. Pair once to migrate it.`
            : null;

        const lastActiveCandidates = [
          w?.lastMessageProcessedAt ? Date.parse(w.lastMessageProcessedAt) : NaN,
          w?.lastActiveAt ? Date.parse(w.lastActiveAt) : NaN,
          meta?.lastBackupAt ? Date.parse(meta.lastBackupAt) : NaN,
          meta?.updatedAt ? Date.parse(meta.updatedAt) : NaN,
        ].filter((n) => Number.isFinite(n));
        const lastActiveAtMs =
          lastActiveCandidates.length > 0 ? Math.max(...lastActiveCandidates) : null;

        return {
          uid: c.uid,
          fullName: c.fullName,
          email: c.email,
          phoneNumberNormalized: c.phoneNumberNormalized,
          role: c.role,
          accountStatus: c.accountStatus,
          subscriptionStatus: c.subscriptionStatus,
          isLifetime: c.isLifetime,
          expiresAt: c.expiresAt,
          trialExpiresAt: c.trialExpiresAt,
          hasSavedSession: Boolean(
            c.hasSavedSession || w?.hasSavedSession || metaHasBackup || storageHasBackup
          ),
          sessionRevoked: Boolean(c.sessionRevoked || metaRevoked),
          isAlreadyConnected: Boolean(w?.socketLive || w?.status === 'connected'),
          providerMismatch,
          freeAccessActive,
          lastActiveAtMs,
        };
      });
    },
    reconnectOne: async (uid: string, ctx) => {
      const waitTimeoutMs = Math.max(60_000, ctx?.timeoutMs ?? 75_000);
      const maxPolls = Math.max(1, Math.ceil(waitTimeoutMs / 1500));
      const existingBefore = sessionManager.getExistingWorker(uid);
      let alreadyConnecting = false;
      if (existingBefore) {
        const snapBefore = existingBefore.getSnapshot();
        if (snapBefore.socketLive || snapBefore.status === 'connected') {
          return { status: 'connected' };
        }
        if (snapBefore.removedFromPhone && snapBefore.failureCategory === 'auth_revoked') {
          return {
            status: 'logged_out',
            reason:
              snapBefore.disconnectReason || 'Your WhatsApp session was logged out on your phone.',
          };
        }
        if (snapBefore.status === 'connecting' && snapBefore.hasSavedSession && !snapBefore.removedFromPhone) {
          alreadyConnecting = true;
        }
      }

      if (!alreadyConnecting) {
        try {
          await sessionManager.reconnectWithR2Restore(uid);
        } catch (err) {
          if (err instanceof WorkerManagerError) {
            if (err.code === 'SESSION_REVOKED') {
              return { status: 'logged_out', reason: err.message };
            }
            const permanentInPass =
              err.code === 'PROVIDER_MISMATCH' ||
              err.code === 'MISSING_ENCRYPTION_KEY' ||
              err.code === 'STORAGE_NOT_CONFIGURED' ||
              err.code === 'DECRYPTION_FAILED' ||
              err.code === 'CORRUPTED_BACKUP' ||
              err.code === 'INVALID_SESSION_BUNDLE';
            return {
              status: 'retry',
              reason: err.code ? `${err.code}: ${err.message}` : err.message,
              skipRetriesInPass: permanentInPass,
            };
          }
          return {
            status: 'retry',
            reason: err instanceof Error ? err.message : 'Reconnect failed',
          };
        }
      }

      // Pass 1 waits up to 75s; Pass 2 & Pass 3 wait up to 120s (2 minutes) without killing live handshakes.
      let nonConnectingStreak = 0;
      for (let i = 0; i < maxPolls; i += 1) {
        if (shuttingDown || ctx?.isCancelled()) return { status: 'retry', reason: 'Cancelled' };
        const worker = sessionManager.getExistingWorker(uid);
        if (worker) {
          const snap = worker.getSnapshot();
          if (snap.socketLive || snap.status === 'connected') {
            return { status: 'connected' };
          }
          if (snap.removedFromPhone && snap.failureCategory === 'auth_revoked') {
            return {
              status: 'logged_out',
              reason:
                snap.disconnectReason || 'Your WhatsApp session was logged out on your phone.',
            };
          }
          if (snap.status === 'connecting') {
            nonConnectingStreak = 0;
          } else if (snap.status === 'disconnected' || snap.status === 'error') {
            nonConnectingStreak += 1;
            // Allow 2 polls (~3s) in case Baileys is performing a quick 515 stream restart
            if (nonConnectingStreak >= 2 && i >= 2) {
              const realReason =
                (snap.lastError && snap.lastError.trim()) ||
                (snap.disconnectReason && snap.disconnectReason.trim()) ||
                `Socket ${snap.status} (${snap.failureCategory || 'unknown'})`;
              return { status: 'retry', reason: realReason };
            }
          }
        }
        await new Promise((r) => setTimeout(r, 1500));
      }

      const secs = Math.round(waitTimeoutMs / 1000);
      const finalSnap = sessionManager.getExistingWorker(uid)?.getSnapshot();
      const finalReason =
        (finalSnap?.lastError && finalSnap.lastError.trim()) ||
        (finalSnap?.disconnectReason && finalSnap.disconnectReason.trim()) ||
        (finalSnap?.status === 'connecting'
          ? `Handshake still pending after ${secs}s (WhatsApp slow to respond)`
          : `Timed out after ${secs}s (status: ${finalSnap?.status ?? 'unknown'})`);
      return { status: 'retry', reason: finalReason };
    },
    notifyLoggedOut: async (uid: string, reason: string) => {
      await createNotification({
        recipientUid: uid,
        recipientRole: 'customer',
        type: 'whatsapp_disconnected',
        title: 'WhatsApp Disconnected',
        message: reason,
        severity: 'important',
        linkTab: 'pair',
        persistInApp: true,
      });
    },
    notifyNeedsAttention: async (uid: string, reason: string) => {
      await createNotification({
        recipientUid: uid,
        recipientRole: 'customer',
        type: 'whatsapp_disconnected',
        title: 'Reconnect Needs Your Attention',
        message: `We tried reconnecting your bot automatically and could not finish (${reason.slice(0, 180)}). Open Pair to try again or link a new code.`,
        severity: 'important',
        linkTab: 'pair',
        persistInApp: true,
      });
    },
  });

  connectingQueueRef = connectingQueue;
  const unsubQueueWs = connectingQueue.subscribe((snapshot) => {
    broadcastWsJson(adminWsClients, { type: 'connecting_queue', payload: snapshot });
  });
  const unsubSwapWs = subscribeSwapProgress((swapState) => {
    broadcastWsJson(adminWsClients, { type: 'swap_progress', payload: swapState });
  });
  const unsubSeasonWs = subscribeSeasonUpdates((season) => {
    broadcastWsJson(allWsClients, { type: 'season_update', payload: season });
  });
  void getPublicVideoGuides().catch(() => undefined);
  const unsubVideoGuidesWs = subscribeVideoGuidesUpdates((videoGuides) => {
    broadcastWsJson(allWsClients, { type: 'video_guides_update', payload: videoGuides });
  });
  void getFreeAccessState().catch(() => undefined);
  const unsubFreeAccessWs = subscribeFreeAccessUpdates((freeAccess) => {
    broadcastWsJson(allWsClients, { type: 'free_access_update', payload: freeAccess });
  });
  const unsubLiveCountWs = sessionManager.subscribeLiveCount((summary) => {
    broadcastWsJson(adminWsClients, { type: 'live_connected_count', payload: summary });
  });
  const unsubAdminSyncWs = subscribeAdminSyncVersion((version, updatedAt) => {
    broadcastWsJson(adminWsClients, {
      type: 'sync_event',
      scope: 'admin',
      version,
      updatedAt,
    });
  });
  const unsubConfigSyncWs = subscribeConfigSyncVersion((version, updatedAt) => {
    broadcastWsJson(allWsClients, {
      type: 'sync_event',
      scope: 'config',
      version,
      updatedAt,
    });
  });
  const unsubUserSyncWs = subscribeUserSyncVersion((uid, version, updatedAt) => {
    const clients = userWsClients.get(uid);
    if (!clients || clients.size === 0) return;
    broadcastWsJson(clients, {
      type: 'sync_event',
      scope: 'user',
      uid,
      version,
      updatedAt,
    });
  });
  const unsubAffiliateSyncWs = subscribeAffiliateSync((uid, version, updatedAt) => {
    if (!uid) {
      broadcastWsJson(allWsClients, {
        type: 'sync_event',
        scope: 'affiliate',
        version,
        updatedAt,
      });
      return;
    }
    broadcastWsJson(adminWsClients, {
      type: 'sync_event',
      scope: 'affiliate',
      uid,
      version,
      updatedAt,
    });
    const clients = userWsClients.get(uid);
    if (clients && clients.size > 0) {
      broadcastWsJson(clients, {
        type: 'sync_event',
        scope: 'affiliate',
        uid,
        version,
        updatedAt,
      });
    }
  });

  // Background server-side sweeps (Firestore sweep pauses completely once one-time Swap to MongoDB finishes!)
  const sweepTimer = setInterval(() => {
    void (async () => {
      if (!isFirebaseToMongoSwapCompleted()) {
        await loadSwapStateFromMongo().catch(() => undefined);
      }
      if (isFirebaseToMongoSwapCompleted()) {
        await runCachedSubscriptionExpirySweep(sessionHooks);
        return;
      }
      await runSubscriptionExpirySweep(sessionHooks);
      await expireStalePaymentOrders();
    })().catch(() => undefined);
  }, 15 * 60_000);
  if (typeof sweepTimer.unref === 'function') {
    sweepTimer.unref();
  }
  const cachedExpiryTimer = setInterval(() => {
    void runCachedSubscriptionExpirySweep(sessionHooks);
    void sessionManager.enforceExpiredLicensesOnLoadedWorkers();
  }, 5_000);
  if (typeof cachedExpiryTimer.unref === 'function') {
    cachedExpiryTimer.unref();
  }
  // Pure in-memory 1-second live sync for Connecting tab & top live counter:
  // Zero Firestore reads, zero disconnects, zero reconnects of connected bots —
  // broadcasts WS updates ONLY when a user's real state or count actually changes.
  let lastBroadcastLiveSummaryKey = '';
  const liveSyncTimer = setInterval(() => {
    const workersOverview = sessionManager.getAdminWorkersOverview();
    const liveSummary = {
      connected: workersOverview.connectedWorkers,
      activeWorkers: workersOverview.activeWorkers,
      reconnecting: workersOverview.reconnectingWorkers,
      maxConcurrentWorkers: workersOverview.maxConcurrentWorkers,
    };
    const summaryKey = `${liveSummary.connected}|${liveSummary.activeWorkers}|${liveSummary.reconnecting}|${liveSummary.maxConcurrentWorkers}`;
    if (summaryKey !== lastBroadcastLiveSummaryKey) {
      lastBroadcastLiveSummaryKey = summaryKey;
      broadcastWsJson(adminWsClients, {
        type: 'live_connected_count',
        payload: { ...liveSummary, updatedAt: new Date().toISOString() },
      });
    }
    const workersByUid = new Map(
      workersOverview.workers.map((w) => [
        w.uid,
        {
          socketLive: Boolean(w.socketLive),
          status: w.status,
          removedFromPhone: w.failureCategory === 'auth_revoked',
          failureCategory: w.failureCategory ?? null,
          hasSavedSession: Boolean(w.hasSavedSession),
          lastError: w.disconnectReason ?? null,
        },
      ])
    );
    const accessByUid = new Map<
      string,
      { allowed: boolean; isAdmin?: boolean; suspended?: boolean; reason?: string | null }
    >();
    const freeActive = Boolean(getFreeAccessStateSync().active);
    const allTrackedUids = new Set<string>([
      ...workersByUid.keys(),
      ...connectingQueue.getTrackedUids(),
    ]);
    for (const uid of allTrackedUids) {
      const cached = getCachedPaidAccessSummary(uid);
      if (!cached) continue;
      const expired =
        !cached.isAdmin &&
        cached.expiresAtMs !== null &&
        Date.now() >= cached.expiresAtMs;
      accessByUid.set(uid, {
        allowed: Boolean(cached.allowed && !expired),
        isAdmin: cached.isAdmin,
        suspended: cached.suspended,
        reason: cached.suspensionReason || cached.error || null,
      });
    }
    const promoted = connectingQueue.syncLiveWorkerStates({
      workersByUid,
      accessByUid,
      freeAccessActive: freeActive,
    });
    for (const uid of promoted) {
      triggerSingleUserLiveReconnect(uid, {
        subscriptionStatus: 'active',
        accountStatus: 'active',
      });
    }
  }, 1_000);
  if (typeof liveSyncTimer.unref === 'function') {
    liveSyncTimer.unref();
  }
  const reconnectTimer = setInterval(() => {
    // Only auto-send recovery ticks run here — NEVER bulk reconnect users!
    // Wait 3 minutes after server boot so workers finish reconnecting before any auto-send runs.
    if (process.uptime() < 180) return;
    void (async () => {
      try {
        const anyAuto = await hasAnyCompanyAutoSendEnabled();
        if (!anyAuto) return;
        const companyCustomers = await getCompanyCustomers(false);
        if (companyCustomers.length === 0) return;
        const workersOverview = sessionManager.getAdminWorkersOverview();
        const onlineAdmin = workersOverview.workers.find((w) => {
          if (!w.socketLive || w.status !== 'connected') return false;
          const c = companyCustomers.find((u) => u.uid === w.uid);
          return Boolean(c && (c.role === 'admin' || c.role === 'super_admin'));
        });
        const adminWorker = onlineAdmin ? sessionManager.getExistingWorker(onlineAdmin.uid) : null;
        const sendFn =
          adminWorker && typeof adminWorker.sendDirectTextMessage === 'function'
            ? (phoneDigits: string, text: string) => adminWorker.sendDirectTextMessage!(phoneDigits, text)
            : null;
        const tickRes = await runCompanyAutoSendTick({
          customers: companyCustomers,
          workers: workersOverview.workers,
          siteUrl: resolvePublicSiteUrl(),
          sendTextMessage: sendFn,
          queueContext: connectingQueue.getCompanyQueueContext(),
        });
        if (tickRes.sent > 0 || tickRes.queued > 0) {
          bumpAdminSyncVersion();
        }
      } catch {
        // Non-fatal background check
      }
    })();
  }, 60_000);
  if (typeof reconnectTimer.unref === 'function') {
    reconnectTimer.unref();
  }
  const stopMongoCleanup = startMongoCleanupScheduler();

  // Initialize Affiliate module inside PHANTOM's single shared MongoClient & `phantom_sessions` DB.
  // Fails gracefully and self-heals on the next request without ever crashing PHANTOM.
  if (isMongoAppStateConfigured()) {
    if (!affiliateConfig.secretsReady) {
      console.warn(
        `[PHANTOM] Affiliate referral signing secrets missing in production (${affiliateConfig.missingSecrets.join(', ')}). Public referral verify/reserve endpoints will fail closed.`
      );
    }
    void initAffiliateModule();
  } else {
    console.warn('[PHANTOM] Affiliate module disabled: MONGODB_URI is not configured.');
  }

  const freeAccessScheduleTimer = setInterval(() => {
    void runFreeAccessScheduleTick();
  }, 15_000);
  if (typeof freeAccessScheduleTimer.unref === 'function') {
    freeAccessScheduleTimer.unref();
  }
  const freeAccessBootTimer = setTimeout(() => {
    void runFreeAccessScheduleTick();
  }, 5_000);
  if (typeof freeAccessBootTimer.unref === 'function') {
    freeAccessBootTimer.unref();
  }

  // Graceful controlled shutdown preserving customer credentials & R2 backup state
  let shuttingDown = false;
  let startupReconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let startupRetryTimer: ReturnType<typeof setTimeout> | null = null;
  let startupFinalRetryTimer: ReturnType<typeof setTimeout> | null = null;
  let startupNinetySecTimer: ReturnType<typeof setTimeout> | null = null;
  const handleShutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[PHANTOM] Received ${signal}. Shutting down customer workers gracefully...`);
    clearInterval(sweepTimer);
    clearInterval(cachedExpiryTimer);
    clearInterval(liveSyncTimer);
    clearInterval(reconnectTimer);
    clearInterval(freeAccessScheduleTimer);
    clearTimeout(freeAccessBootTimer);
    unsubQueueWs();
    unsubSwapWs();
    unsubSeasonWs();
    unsubVideoGuidesWs();
    unsubFreeAccessWs();
    unsubLiveCountWs();
    unsubAdminSyncWs();
    unsubConfigSyncWs();
    unsubUserSyncWs();
    unsubAffiliateSyncWs();
    connectingQueue.stop();
    stopMongoCleanup();
    if (stopAffiliateReconciler) {
      stopAffiliateReconciler();
      stopAffiliateReconciler = null;
    }
    registerInProcessAffiliateHandler(null);
    if (startupReconnectTimer) clearTimeout(startupReconnectTimer);
    if (startupRetryTimer) clearTimeout(startupRetryTimer);
    if (startupFinalRetryTimer) clearTimeout(startupFinalRetryTimer);
    if (startupNinetySecTimer) clearTimeout(startupNinetySecTimer);
    try {
      for (const client of wss.clients) {
        if (client.readyState === WebSocket.OPEN) {
          client.close(1012, 'Server restarting');
        }
      }
      wss.close();
    } catch {
      // Non-fatal during shutdown
    }
    const notifyAll =
      signal === 'SIGTERM' || signal === 'SIGINT'
        ? Promise.race([
            createGlobalNotification({
              adminUid: 'system-deploy',
              title: 'Server Update Coming Soon',
              message:
                'An update is rolling out — the server may pause for a few seconds and reconnect automatically. Your WhatsApp session and settings are saved.',
              severity: 'info',
              linkTab: 'pair',
            }).catch((err) => {
              console.warn('[PHANTOM] Maintenance broadcast skipped:', err instanceof Error ? err.message : String(err));
            }),
            new Promise<void>((resolve) => {
              const t = setTimeout(resolve, 1500);
              if (typeof t.unref === 'function') t.unref();
            }),
          ])
        : Promise.resolve();
    void Promise.allSettled([
      notifyAll,
      userDirectoryStore.flushAll(),
      sessionManager.shutdownAll(),
    ]).finally(() => {
      server.close(() => {
        process.exit(0);
      });
      setTimeout(() => process.exit(0), 8500).unref();
    });
  };
  process.on('SIGINT', () => handleShutdown('SIGINT'));
  process.on('SIGTERM', () => handleShutdown('SIGTERM'));
  process.on('unhandledRejection', (reason) => {
    const message = reason instanceof Error ? reason.message : String(reason);
    console.warn('[PHANTOM] Unhandled promise rejection (contained):', message);
  });
  process.on('uncaughtException', (err) => {
    console.error('[PHANTOM] Uncaught exception:', err instanceof Error ? err.message : String(err));
    handleShutdown('uncaughtException');
  });

  server.listen(PORT, '0.0.0.0', () => {
    const authHealth = getAuthHealth();
    const storageStatus = getStorageConfigStatus();
    const encryptionReady = isEncryptionConfigured();
    console.log(
      `PHANTOM server listening on http://0.0.0.0:${PORT} (storage=${storageStatus.provider}, storageConfigured=${storageStatus.configured}, encryption=${
        encryptionReady ? 'configured' : 'unset'
      }, firebaseAdmin=${authHealth.adminConfigured ? 'ready' : authHealth.errorStage})`
    );
    if (isProd && authHealth.errorStage !== 'none') {
      console.warn(
        `[PHANTOM] WARNING (Firebase Admin): ${authHealth.adminStatusMessage || authHealth.errorStage}`
      );
    }
    if (isProd && !storageStatus.configured) {
      console.warn(
        `[PHANTOM] WARNING (Storage): ${storageStatus.productionError || 'Permanent session backup storage is not configured.'}`
      );
    }
    if (isProd && !encryptionReady) {
      console.warn(
        '[PHANTOM] WARNING (Encryption): SESSION_ENCRYPTION_KEY is missing or invalid; encrypted session backups are paused.'
      );
    }
    // Start the single strictly-sequential (1-by-1) Connecting Queue after restart/deploy.
    // Fast-eliminates no-license, suspended, and never-linked users first, then connects
    // eligible users one after another in the background (even if the website is closed).
    startupReconnectTimer = setTimeout(() => {
      if (!shuttingDown) {
        connectingQueue.start({ force: false });
      }
    }, 3000);
    if (typeof startupReconnectTimer.unref === 'function') {
      startupReconnectTimer.unref();
    }
  });
}

bootstrap().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
