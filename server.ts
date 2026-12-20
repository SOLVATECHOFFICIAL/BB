import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { WebSocketServer, WebSocket } from 'ws';
import { BaileysManager } from './server/baileysManager.ts';
import {
  RegistrationHttpError,
  getAuthHealth,
  registerCustomerAccount,
  requireAdminUser,
  requireAuthenticatedUser,
  requireVerifiedUser,
  syncAndGetServerProfile,
  verifyIdTokenString,
} from './server/firebaseAdmin.ts';
import {
  SubscriptionHttpError,
  approvePaymentByAdmin,
  checkPaidBotAccess,
  generateLicenseCodeByAdmin,
  getAdminOverview,
  getBankPaymentDetails,
  getCustomerSubscriptionDashboard,
  getPlans,
  redeemLicenseCode,
  rejectPaymentByAdmin,
  revokeLicenseCodeByAdmin,
  runSubscriptionExpirySweep,
  submitBankTransferPayment,
  suspendUserByAdmin,
  updateBankDetailsByAdmin,
  upsertPlanByAdmin,
} from './server/subscriptionService.ts';
import {
  SessionStorageHttpError,
  getSessionBackupService,
} from './server/sessionBackupService.ts';
import { isEncryptionConfigured } from './server/sessionEncryption.ts';

const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

// Lightweight per-IP rate limiter for account registration (max 10 requests / 10 minutes)
const registerRateBuckets = new Map<string, { count: number; resetAt: number }>();
function checkRegisterRateLimit(ip: string): boolean {
  const now = Date.now();
  const windowMs = 10 * 60 * 1000;
  const maxAttempts = 10;
  const bucket = registerRateBuckets.get(ip);
  if (!bucket || now > bucket.resetAt) {
    registerRateBuckets.set(ip, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (bucket.count >= maxAttempts) {
    return false;
  }
  bucket.count += 1;
  return true;
}

async function bootstrap() {
  const app = express();
  app.use(express.json({ limit: '128kb' }));

  const baileys = new BaileysManager();
  const sessionBackups = getSessionBackupService();
  let activeSessionOwnerUid: string | null = null;

  // Coalesce Baileys creds.update writes into debounced encrypted backups (only when key is configured)
  baileys.setAuthStateUpdateListener(() => {
    if (!activeSessionOwnerUid || !isEncryptionConfigured()) return;
    sessionBackups.scheduleBackup({
      uid: activeSessionOwnerUid,
      sessionId: 'primary',
      authDir: baileys.getAuthDir(),
    });
  });

  // --- Public Auth Health & Backend-Controlled Customer Registration ---
  app.get('/api/auth/health', (_req, res) => {
    res.json(getAuthHealth());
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
      });
      res.status(201).json({ profile });
    } catch (err) {
      if (err instanceof RegistrationHttpError) {
        res.status(err.status).json({ error: err.message, code: err.code });
        return;
      }
      res.status(500).json({
        error: 'Failed to create account. Please try again.',
        code: 'REGISTRATION_FAILED',
      });
    }
  });

  app.get('/api/auth/me', requireAuthenticatedUser, async (req, res) => {
    const authUser = req.authUser!;
    try {
      const { profile, adminConfigured } = await syncAndGetServerProfile(authUser);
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

  // --- Phase 3: Customer Subscription, Payment & Licence Endpoints ---
  const sendSubError = (res: express.Response, err: unknown, fallback: string) => {
    if (err instanceof SubscriptionHttpError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    res.status(500).json({ error: fallback, code: 'SUBSCRIPTION_ERROR' });
  };

  app.get('/api/subscriptions/plans', requireVerifiedUser, async (_req, res) => {
    try {
      const result = await getPlans(false);
      res.json(result);
    } catch (err) {
      sendSubError(res, err, 'Failed to load subscription plans.');
    }
  });

  app.get('/api/subscriptions/payment-details', requireVerifiedUser, async (_req, res) => {
    try {
      const result = await getBankPaymentDetails();
      res.json(result);
    } catch (err) {
      sendSubError(res, err, 'Failed to load bank payment details.');
    }
  });

  app.get('/api/subscriptions/me', requireVerifiedUser, async (req, res) => {
    try {
      const dashboard = await getCustomerSubscriptionDashboard(req.authUser!, baileys);
      res.json(dashboard);
    } catch (err) {
      sendSubError(res, err, 'Failed to load subscription dashboard.');
    }
  });

  app.post('/api/subscriptions/payments', requireVerifiedUser, async (req, res) => {
    try {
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
      sendSubError(res, err, 'Failed to submit payment verification request.');
    }
  });

  app.post('/api/subscriptions/redeem-license', requireVerifiedUser, async (req, res) => {
    const code = typeof req.body?.code === 'string' ? req.body.code : '';
    try {
      const result = await redeemLicenseCode(req.authUser!, code, baileys);
      res.json(result);
    } catch (err) {
      sendSubError(res, err, 'Failed to redeem licence code.');
    }
  });

  // --- Phase 3: Admin Verification, Plans, Bank Config & Licence Endpoints ---
  app.use('/api/admin', requireVerifiedUser, requireAdminUser);

  app.get('/api/admin/overview', async (_req, res) => {
    try {
      const overview = await getAdminOverview();
      res.json(overview);
    } catch (err) {
      sendSubError(res, err, 'Failed to load admin overview.');
    }
  });

  app.get('/api/admin/plans', async (_req, res) => {
    try {
      const result = await getPlans(true);
      res.json(result);
    } catch (err) {
      sendSubError(res, err, 'Failed to load plans.');
    }
  });

  app.post('/api/admin/plans', async (req, res) => {
    try {
      const plan = await upsertPlanByAdmin(req.authUser!, req.body ?? {});
      res.status(201).json({ plan });
    } catch (err) {
      sendSubError(res, err, 'Failed to create subscription plan.');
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
      sendSubError(res, err, 'Failed to update subscription plan.');
    }
  });

  app.put('/api/admin/payment-details', async (req, res) => {
    try {
      const details = await updateBankDetailsByAdmin(req.authUser!, req.body ?? {});
      res.json({ details });
    } catch (err) {
      sendSubError(res, err, 'Failed to update bank payment details.');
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
      sendSubError(res, err, 'Failed to load payment submissions.');
    }
  });

  app.post('/api/admin/payments/:paymentId/approve', async (req, res) => {
    const note = typeof req.body?.note === 'string' ? req.body.note : undefined;
    try {
      const result = await approvePaymentByAdmin({
        adminUser: req.authUser!,
        paymentId: req.params.paymentId,
        note,
        baileys,
      });
      res.json(result);
    } catch (err) {
      sendSubError(res, err, 'Failed to approve payment.');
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
      res.json(result);
    } catch (err) {
      sendSubError(res, err, 'Failed to reject payment.');
    }
  });

  app.post('/api/admin/users/:uid/suspend', async (req, res) => {
    const note = typeof req.body?.note === 'string' ? req.body.note.trim() : '';
    try {
      await suspendUserByAdmin(req.authUser!, req.params.uid, note, baileys);
      res.json({ ok: true });
    } catch (err) {
      sendSubError(res, err, 'Failed to suspend account.');
    }
  });

  app.get('/api/admin/licenses', async (_req, res) => {
    try {
      const overview = await getAdminOverview();
      res.json({ licenses: overview.licenses });
    } catch (err) {
      sendSubError(res, err, 'Failed to load licence codes.');
    }
  });

  app.post('/api/admin/licenses', async (req, res) => {
    const planId = typeof req.body?.planId === 'string' ? req.body.planId : '';
    const customDurationDays =
      req.body?.customDurationDays !== undefined
        ? Number(req.body.customDurationDays)
        : undefined;
    try {
      const generated = await generateLicenseCodeByAdmin(req.authUser!, {
        planId,
        customDurationDays,
      });
      res.status(201).json(generated);
    } catch (err) {
      sendSubError(res, err, 'Failed to generate licence code.');
    }
  });

  app.post('/api/admin/licenses/:codeHash/revoke', async (req, res) => {
    try {
      await revokeLicenseCodeByAdmin(req.authUser!, req.params.codeHash);
      res.json({ ok: true });
    } catch (err) {
      sendSubError(res, err, 'Failed to revoke licence code.');
    }
  });

  // --- Phase 4: Encrypted Session Backup & Restoration Endpoints ---
  const sendStorageError = (res: express.Response, err: unknown, fallback: string) => {
    if (err instanceof SessionStorageHttpError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    res.status(500).json({ error: fallback, code: 'SESSION_STORAGE_ERROR' });
  };

  app.get('/api/session-backups/status', requireVerifiedUser, async (req, res) => {
    try {
      const status = await sessionBackups.getCustomerBackupStatus(req.authUser!.uid);
      res.json(status);
    } catch (err) {
      sendStorageError(res, err, 'Failed to load session backup status.');
    }
  });

  app.post('/api/session-backups/backup', requireVerifiedUser, async (req, res) => {
    try {
      const access = await checkPaidBotAccess(req.authUser!, baileys);
      if (!access.allowed) {
        res.status(access.status).json({ error: access.error, code: access.code });
        return;
      }
      activeSessionOwnerUid = req.authUser!.uid;
      const result = await sessionBackups.backupSessionFromDir({
        uid: req.authUser!.uid,
        sessionId: 'primary',
        authDir: baileys.getAuthDir(),
        force: Boolean(req.body?.force),
      });
      res.json(result);
    } catch (err) {
      sendStorageError(res, err, 'Failed to back up WhatsApp session.');
    }
  });

  app.post('/api/session-backups/restore', requireVerifiedUser, async (req, res) => {
    try {
      const access = await checkPaidBotAccess(req.authUser!, baileys);
      if (!access.allowed) {
        res.status(access.status).json({ error: access.error, code: access.code });
        return;
      }
      const restored = await sessionBackups.restoreSessionToDir({
        actorUid: req.authUser!.uid,
        targetUid: req.authUser!.uid,
        sessionId: 'primary',
        targetDir: baileys.getAuthDir(),
      });
      if (restored.restored) {
        activeSessionOwnerUid = req.authUser!.uid;
        await baileys.reconnect().catch(() => undefined);
      }
      res.json(restored);
    } catch (err) {
      sendStorageError(res, err, 'Failed to restore WhatsApp session.');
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
      sendStorageError(res, err, 'Failed to delete session backups.');
    }
  });

  app.get('/api/admin/session-backups/metrics', async (_req, res) => {
    try {
      const overview = await sessionBackups.getAdminStorageOverview();
      res.json(overview);
    } catch (err) {
      sendStorageError(res, err, 'Failed to load storage usage metrics.');
    }
  });

  app.delete('/api/admin/session-backups/:uid', async (req, res) => {
    try {
      const deleted = await sessionBackups.deleteCustomerSessionBackups({
        actorUid: req.authUser!.uid,
        actorIsAdmin: true,
        targetUid: req.params.uid,
      });
      res.json(deleted);
    } catch (err) {
      sendStorageError(res, err, 'Failed to delete customer session backups.');
    }
  });

  // Require a valid, email-verified Firebase ID token on ALL WhatsApp backend endpoints
  app.use('/api/whatsapp', requireVerifiedUser);

  // Enforce active subscription for mutating WhatsApp bot actions when Admin SDK is configured;
  // read-only status/media endpoints remain accessible so customers can inspect state and renew.
  app.use('/api/whatsapp', async (req, res, next) => {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
      next();
      return;
    }
    try {
      const access = await checkPaidBotAccess(req.authUser!, baileys);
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

  app.get('/api/whatsapp/status', (_req, res) => {
    res.json(baileys.getSnapshot());
  });

  app.post('/api/whatsapp/connect/qr', async (req, res) => {
    const profile =
      req.body?.deviceProfile === 'ubuntu'
        ? 'ubuntu'
        : req.body?.deviceProfile === 'android'
        ? 'android'
        : undefined;
    try {
      const state = await baileys.connectWithQr(profile);
      res.json(state);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to start WhatsApp QR session.',
      });
    }
  });

  app.post('/api/whatsapp/connect/pairing', async (req, res) => {
    const phone = typeof req.body?.phone === 'string' ? req.body.phone : '';
    const countryCode =
      typeof req.body?.countryCode === 'string' ? req.body.countryCode : undefined;
    const profile = req.body?.deviceProfile === 'android' ? 'android' : 'ubuntu';
    try {
      const state = await baileys.connectWithPairingCode(phone, profile, countryCode);
      res.json(state);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to generate pairing code.',
      });
    }
  });

  app.post('/api/whatsapp/reconnect', async (_req, res) => {
    try {
      const state = await baileys.reconnect();
      res.json(state);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to reconnect WhatsApp session.',
      });
    }
  });

  app.post('/api/whatsapp/sessions/discover', async (_req, res) => {
    try {
      const state = await baileys.discoverSavedSessions();
      res.json(state);
    } catch (err) {
      res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : 'Failed to scan saved WhatsApp connections.',
      });
    }
  });

  app.post('/api/whatsapp/sessions/restore', async (req, res) => {
    const sessionId = typeof req.body?.sessionId === 'string' ? req.body.sessionId.trim() : '';
    if (!sessionId) {
      res.status(400).json({ error: 'Provide a valid saved sessionId to reconnect.' });
      return;
    }
    try {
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
      const state = await baileys.disconnect(resetAuth);
      res.json(state);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to disconnect WhatsApp session.',
      });
    }
  });

  app.get('/api/whatsapp/media/:id', async (req, res) => {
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
  });

  app.delete('/api/whatsapp/media/:id', async (req, res) => {
    try {
      const state = await baileys.deleteMediaItem(req.params.id);
      res.json(state);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to delete media item.',
      });
    }
  });

  app.post('/api/whatsapp/groups/refresh', async (_req, res) => {
    try {
      const state = await baileys.refreshGroups();
      res.json(state);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to refresh WhatsApp groups.',
      });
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
      const details = await baileys.getGroupDetails(jid, force);
      if (!details) {
        res.status(404).json({ error: 'Group details unavailable.' });
        return;
      }
      res.json(details);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to fetch group details.',
      });
    }
  });

  app.post('/api/whatsapp/pending-statuses/process', async (req, res) => {
    try {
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

  app.post('/api/whatsapp/pending-statuses/stop', (_req, res) => {
    res.json(baileys.stopPendingStatusProcessing());
  });

  app.post('/api/whatsapp/pending-statuses/clear', (_req, res) => {
    res.json(baileys.clearPendingStatuses());
  });

  app.put('/api/whatsapp/moderation/policy', async (req, res) => {
    try {
      const state = await baileys.updateUnifiedModerationPolicy(req.body ?? {});
      res.json(state);
    } catch (err) {
      res.status(400).json({
        error:
          err instanceof Error ? err.message : 'Failed to update unified moderation policy.',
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
      const state = await baileys.bulkUpdateAutoReactGroups({ jids, enabled, mode });
      res.json(state);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to update groups.',
      });
    }
  });

  app.put('/api/whatsapp/anti-delete/direct', async (req, res) => {
    if (typeof req.body?.enabled !== 'boolean') {
      res.status(400).json({ error: 'Provide a boolean enabled flag.' });
      return;
    }
    try {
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
      res.status(400).json({ error: 'Provide an array of group JIDs and a boolean enabled flag.' });
      return;
    }
    const jids = rawJids.filter(
      (v): v is string => typeof v === 'string' && v.endsWith('@g.us')
    );
    try {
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

  app.post('/api/whatsapp/update', async (_req, res) => {
    try {
      const result = await baileys.applyLiveUpdate();
      res.json(result);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to apply live bot update.',
      });
    }
  });

  app.put('/api/whatsapp/anti-edit/direct', async (req, res) => {
    if (typeof req.body?.enabled !== 'boolean') {
      res.status(400).json({ error: 'Provide a boolean enabled flag.' });
      return;
    }
    try {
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
      res.status(400).json({ error: 'Provide an array of group JIDs and a boolean enabled flag.' });
      return;
    }
    const jids = rawJids.filter(
      (v): v is string => typeof v === 'string' && v.endsWith('@g.us')
    );
    try {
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
      const state = await baileys.updateStatusAutomation(patch);
      res.json(state);
    } catch (err) {
      res.status(400).json({
        error:
          err instanceof Error ? err.message : 'Failed to update status automation settings.',
      });
    }
  });

  app.put('/api/whatsapp/auto-reply/enabled', async (req, res) => {
    if (typeof req.body?.enabled !== 'boolean') {
      res.status(400).json({ error: 'Provide a boolean enabled flag.' });
      return;
    }
    try {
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
      const state = await baileys.deleteAutoReplyRule(req.params.id);
      res.json(state);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to delete auto-reply rule.',
      });
    }
  });

  app.put('/api/whatsapp/greetings/master', async (req, res) => {
    if (typeof req.body?.enabled !== 'boolean') {
      res.status(400).json({ error: 'Provide a boolean enabled flag.' });
      return;
    }
    try {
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
      const state = await baileys.releaseGroupGreetingClaim(decodeURIComponent(req.params.jid));
      res.json(state);
    } catch (err) {
      const e = err as Error & { statusCode?: number };
      res.status(e.statusCode === 403 ? 403 : 400).json({
        error: err instanceof Error ? err.message : 'Failed to release group greeting claim.',
      });
    }
  });

  app.put('/api/whatsapp/backup/enabled', async (req, res) => {
    if (typeof req.body?.enabled !== 'boolean') {
      res.status(400).json({ error: 'Provide a boolean enabled flag.' });
      return;
    }
    try {
      const state = await baileys.updateOfflineBackupEnabled(req.body.enabled);
      res.json(state);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to update 24h backup switch.',
      });
    }
  });

  app.post('/api/whatsapp/backup/catchup', async (_req, res) => {
    try {
      const state = await baileys.runOfflineBackupCatchUpNow();
      res.json(state);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to run 24h catch-up.',
      });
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
    if (req.body?.warnLimit !== undefined) {
      patch.warnLimit = Number(req.body.warnLimit);
    }
    if (Array.isArray(req.body?.allowedDomains)) {
      patch.allowedDomains = req.body.allowedDomains.filter(
        (v: unknown): v is string => typeof v === 'string'
      );
    }
    try {
      const state = await baileys.updateGroupSecurity(jid, patch);
      res.json(state);
    } catch (err) {
      const status =
        typeof (err as { statusCode?: unknown })?.statusCode === 'number'
          ? (err as { statusCode: number }).statusCode
          : 400;
      res.status(status).json({
        error:
          err instanceof Error
            ? err.message
            : 'Failed to update group security settings.',
      });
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
      const state = await baileys.clearGroupWarnings(jid, member);
      res.json(state);
    } catch (err) {
      res.status(400).json({
        error:
          err instanceof Error ? err.message : 'Failed to clear group warnings.',
      });
    }
  });

  app.put('/api/whatsapp/spam/settings', async (req, res) => {
    const delayMs = Number(req.body?.delayMs);
    if (!Number.isFinite(delayMs)) {
      res.status(400).json({ error: 'Provide a numeric delayMs between 1 and 100.' });
      return;
    }
    try {
      const state = await baileys.updateSpamSettings({ delayMs });
      res.json(state);
    } catch (err) {
      res.status(400).json({
        error:
          err instanceof Error ? err.message : 'Failed to update burst spam speed.',
      });
    }
  });

  app.post('/api/whatsapp/spam/stop', (_req, res) => {
    const state = baileys.stopActiveSpam();
    res.json(state);
  });

  app.put('/api/whatsapp/license', async (req, res) => {
    try {
      const state = await baileys.updateLicenseConfig(req.body ?? {});
      res.json(state);
    } catch (err) {
      res.status(400).json({
        error:
          err instanceof Error ? err.message : 'Failed to update license settings.',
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

  if (isProd) {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws/whatsapp' });

  wss.on('connection', (ws) => {
    let authenticated = false;
    let unsubscribe: (() => void) | null = null;
    let pingInterval: ReturnType<typeof setInterval> | null = null;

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

          if (!decoded.email_verified) {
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
            baileys
          );
          if (!wsAccess.allowed) {
            ws.send(
              JSON.stringify({
                type: 'license_required',
                code: wsAccess.code,
                error: wsAccess.error,
              })
            );
            ws.close(4402, 'Active licence or trial required');
            return;
          }

          authenticated = true;
          clearTimeout(authTimeout);
          ws.send(JSON.stringify({ type: 'auth_ok', uid: decoded.uid }));

          unsubscribe = baileys.subscribe((snapshot) => {
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({ type: 'state', payload: snapshot }));
            }
          });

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
    });
  });

  // Background server-side expiry sweep (every 60s; preserves WhatsApp credentials on expiry)
  const expiryTimer = setInterval(() => {
    void runSubscriptionExpirySweep(baileys);
  }, 60_000);
  if (typeof expiryTimer.unref === 'function') {
    expiryTimer.unref();
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`PHANTOM server listening on http://0.0.0.0:${PORT}`);
  });
}

bootstrap().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
