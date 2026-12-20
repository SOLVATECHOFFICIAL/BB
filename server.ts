import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { WebSocketServer, WebSocket } from 'ws';
import { BaileysManager } from './server/baileysManager.ts';

const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

async function bootstrap() {
  const app = express();
  app.use(express.json({ limit: '128kb' }));

  const baileys = new BaileysManager();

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
    const unsubscribe = baileys.subscribe((snapshot) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'state', payload: snapshot }));
      }
    });

    ws.on('message', (raw) => {
      try {
        const parsed = JSON.parse(raw.toString()) as { type?: string };
        if (parsed.type === 'ping' && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'pong' }));
        }
      } catch {
        // Ignore malformed client frames
      }
    });

    const pingInterval = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.ping();
      }
    }, 20000);

    ws.on('close', () => {
      clearInterval(pingInterval);
      unsubscribe();
    });
  });

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`CipherBot server listening on http://0.0.0.0:${PORT}`);
  });
}

bootstrap().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
