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
    const profile = req.body?.deviceProfile === 'ubuntu' ? 'ubuntu' : 'android';
    try {
      const state = await baileys.connectWithPairingCode(phone, profile);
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

  if (isProd) {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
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
