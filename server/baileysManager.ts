import fs from 'node:fs/promises';
import path from 'node:path';
import makeWASocket, {
  Browsers,
  BufferJSON,
  DisconnectReason,
  type DownloadableMessage,
  type WAMessage,
  type WAMessageKey,
  type WASocket,
  downloadContentFromMessage,
  downloadMediaMessage,
  fetchLatestBaileysVersion,
  proto,
  useMultiFileAuthState,
} from '@whiskeysockets/baileys';
import pino from 'pino';
import QRCode from 'qrcode';
import {
  type VivMediaType,
  extractMessageText,
  extractQuotedContext,
  hasDecryptableMediaKeys,
  isViewOnceMessagePayload,
  isVivCommand,
  mergeQuotedWithStoredMessage,
  normalizeOwnerDmJid,
  sanitizePhoneForPairing,
  unwrapContainer,
  unwrapViewOnceMedia,
} from '../src/utils/vivParser.ts';

export type WhatsAppConnectionStatus =
  | 'disconnected'
  | 'connecting'
  | 'qr'
  | 'pairing'
  | 'connected'
  | 'error';

export interface VivLogEntry {
  id: string;
  timestamp: string;
  status: 'decrypted' | 'ignored' | 'error';
  triggerWord?: string;
  triggerDeleted?: boolean;
  mediaType?: VivMediaType;
  sizeBytes?: number;
  chatJid: string;
  senderJid: string;
  deliveredTo?: string;
  detail: string;
}

export type DeviceProfile = 'android' | 'ubuntu';

export interface WhatsAppStateSnapshot {
  status: WhatsAppConnectionStatus;
  socketLive: boolean;
  qrDataUrl: string | null;
  pairingCode: string | null;
  connectedUser: { jid: string; name: string } | null;
  hasSavedSession: boolean;
  removedFromPhone: boolean;
  lastConnectedAt: string | null;
  deviceProfile: DeviceProfile;
  browserProfile: string;
  storedMessageCount: number;
  vaultCount: number;
  lastError: string | null;
  vivLogs: VivLogEntry[];
}

type StateListener = (snapshot: WhatsAppStateSnapshot) => void;

const AUTH_DIR = path.resolve(process.cwd(), '.baileys_auth');
const MSG_STORE_PATH = path.resolve(AUTH_DIR, 'msg-store.json');
const VO_VAULT_PATH = path.resolve(AUTH_DIR, 'vo-vault.json');
const VIV_LOGS_PATH = path.resolve(AUTH_DIR, 'viv-logs.json');
const PROFILE_PATH = path.resolve(AUTH_DIR, 'profile.json');
const MAX_STORED_MESSAGES = 800;
const MAX_VAULT_MESSAGES = 500;
const logger = pino({ level: 'silent' });

function browserLabelFor(profile: DeviceProfile): string {
  return profile === 'android' ? 'Android · CipherBot' : 'Ubuntu · Chrome';
}

function formatPairingCode(code: string): string {
  const clean = code.replace(/[^A-Z0-9]/gi, '').toUpperCase();
  if (clean.length === 8) {
    return `${clean.slice(0, 4)}-${clean.slice(4)}`;
  }
  return clean;
}

async function fileExists(targetPath: string): Promise<boolean> {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

export class BaileysManager {
  private sock: WASocket | null = null;
  private status: WhatsAppConnectionStatus = 'disconnected';
  private qrDataUrl: string | null = null;
  private pairingCode: string | null = null;
  private connectedUser: { jid: string; name: string } | null = null;
  private hasSavedSession = false;
  private removedFromPhone = false;
  private lastConnectedAt: string | null = null;
  private deviceProfile: DeviceProfile = 'android';
  private lastError: string | null = null;
  private vivLogs: VivLogEntry[] = [];
  private listeners = new Set<StateListener>();
  private processedMsgIds = new Set<string>();
  private withheldViewOnceIds = new Set<string>();
  private pendingPairingPhone: string | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private keepAliveTimer: NodeJS.Timeout | null = null;
  private storePersistTimer: NodeJS.Timeout | null = null;
  private manualDisconnect = false;
  private sessionSeq = 0;

  // Stores original incoming & synced messages so older or already-opened view-once
  // messages retain their full mediaKey/directPath for .vv / .viv / open decryption.
  private msgStore = new Map<string, WAMessage>();
  private msgIdIndex = new Map<string, string>();
  private voVault = new Map<string, WAMessage>();

  constructor() {
    void this.initExistingSession();
  }

  private hasMessageMediaKey(msg: WAMessage | undefined | null): boolean {
    if (!msg?.message) return false;
    const inner = unwrapContainer(msg.message as Record<string, unknown>);
    if (!inner) return false;
    for (const key of ['imageMessage', 'videoMessage', 'audioMessage']) {
      const node = inner[key];
      if (node && typeof node === 'object' && hasDecryptableMediaKeys(node as Record<string, unknown>)) {
        return true;
      }
    }
    return false;
  }

  private async loadMessageStore(): Promise<void> {
    try {
      if (await fileExists(VIV_LOGS_PATH)) {
        const rawLogs = await fs.readFile(VIV_LOGS_PATH, 'utf8');
        const parsedLogs = JSON.parse(rawLogs) as VivLogEntry[];
        if (Array.isArray(parsedLogs)) {
          this.vivLogs = parsedLogs.slice(0, 50);
        }
      }
    } catch {
      // Ignore corrupt log file
    }

    try {
      if (await fileExists(VO_VAULT_PATH)) {
        const rawVault = await fs.readFile(VO_VAULT_PATH, 'utf8');
        const vaultItems = JSON.parse(rawVault, BufferJSON.reviver) as WAMessage[];
        if (Array.isArray(vaultItems)) {
          for (const item of vaultItems) {
            if (item?.key?.id) {
              this.voVault.set(item.key.id, item);
            }
          }
        }
      }
    } catch {
      // Ignore corrupt vault file
    }

    try {
      if (!(await fileExists(MSG_STORE_PATH))) return;
      const raw = await fs.readFile(MSG_STORE_PATH, 'utf8');
      const items = JSON.parse(raw, BufferJSON.reviver) as WAMessage[];
      if (!Array.isArray(items)) return;
      for (const item of items) {
        this.indexStoredMessage(item, false, false);
      }
    } catch {
      // Ignore corrupt store file
    }
  }

  private schedulePersistStore(): void {
    if (this.storePersistTimer) return;
    this.storePersistTimer = setTimeout(() => {
      this.storePersistTimer = null;
      void this.persistMessageStore();
    }, 1000);
  }

  private async persistMessageStore(): Promise<void> {
    try {
      await fs.mkdir(AUTH_DIR, { recursive: true });
      const values = Array.from(this.msgStore.values());
      await fs.writeFile(
        MSG_STORE_PATH,
        JSON.stringify(values, BufferJSON.replacer),
        'utf8'
      );
      const vaultValues = Array.from(this.voVault.values());
      await fs.writeFile(
        VO_VAULT_PATH,
        JSON.stringify(vaultValues, BufferJSON.replacer),
        'utf8'
      );
    } catch {
      // Ignore disk write issues
    }
  }

  private async persistVivLogs(): Promise<void> {
    try {
      await fs.mkdir(AUTH_DIR, { recursive: true });
      await fs.writeFile(VIV_LOGS_PATH, JSON.stringify(this.vivLogs), 'utf8');
    } catch {
      // Ignore disk write issues
    }
  }

  private async saveDeviceProfile(profile: DeviceProfile): Promise<void> {
    this.deviceProfile = profile;
    try {
      await fs.mkdir(AUTH_DIR, { recursive: true });
      await fs.writeFile(PROFILE_PATH, JSON.stringify({ deviceProfile: profile }), 'utf8');
    } catch {
      // Ignore disk write issues
    }
  }

  private indexStoredMessage(
    msg: WAMessage | undefined | null,
    persist = true,
    fromHistory = false
  ): void {
    const msgId = msg?.key?.id;
    if (!msgId) return;

    const flaggedUnavailableViewOnce =
      Boolean((msg.key as { isViewOnce?: boolean }).isViewOnce) && !msg.message;

    if (flaggedUnavailableViewOnce && !fromHistory) {
      if (!this.withheldViewOnceIds.has(msgId)) {
        this.withheldViewOnceIds.add(msgId);
        if (this.withheldViewOnceIds.size > 300) {
          const oldest = this.withheldViewOnceIds.values().next().value;
          if (oldest) this.withheldViewOnceIds.delete(oldest);
        }
        const chatJid = msg.key.remoteJid || 'unknown';
        const senderJid = msg.key.participant || msg.key.remoteJid || 'unknown';
        this.pushVivLog({
          status: 'error',
          triggerDeleted: false,
          chatJid,
          senderJid,
          detail:
            this.deviceProfile === 'ubuntu'
              ? 'WhatsApp withheld a live View-Once payload from Ubuntu · Chrome (view_once_unavailable_fanout). Unpair and Re-Pair using Android Companion mode.'
              : 'WhatsApp withheld this View-Once envelope (view_once_unavailable_fanout) without sending decryption keys.',
        });
      }
      return;
    }

    if (!msg.message) return;
    if (msg.message.protocolMessage) return;

    const hasKeys = this.hasMessageMediaKey(msg);
    const isViewOnce = isViewOnceMessagePayload(msg.message);

    let enteredVault = false;
    if (isViewOnce && hasKeys) {
      if (this.voVault.has(msgId)) {
        this.voVault.delete(msgId);
      }
      this.voVault.set(msgId, msg);
      enteredVault = true;
      while (this.voVault.size > MAX_VAULT_MESSAGES) {
        const oldestId = this.voVault.keys().next().value;
        if (!oldestId) break;
        this.voVault.delete(oldestId);
      }
    }

    const remoteJid = msg.key.remoteJid || 'unknown';
    const compositeKey = `${remoteJid}::${msgId}`;

    const existing = this.msgStore.get(compositeKey);
    if (existing && this.hasMessageMediaKey(existing) && !hasKeys) {
      // Never overwrite a decryptable cached media message with a post-open stub
      return;
    }

    // Do not let old history-sync batches evict newer live messages
    if (fromHistory && !this.msgStore.has(compositeKey) && this.msgStore.size >= MAX_STORED_MESSAGES) {
      return;
    }

    if (this.msgStore.has(compositeKey)) {
      this.msgStore.delete(compositeKey);
    }
    this.msgStore.set(compositeKey, msg);
    this.msgIdIndex.set(msgId, compositeKey);

    while (this.msgStore.size > MAX_STORED_MESSAGES) {
      const oldestKey = this.msgStore.keys().next().value;
      if (!oldestKey) break;
      const oldest = this.msgStore.get(oldestKey);
      this.msgStore.delete(oldestKey);
      if (oldest?.key?.id && this.msgIdIndex.get(oldest.key.id) === oldestKey) {
        this.msgIdIndex.delete(oldest.key.id);
      }
    }

    if (enteredVault) {
      void this.persistMessageStore();
      this.emitState();
    } else if (persist) {
      this.schedulePersistStore();
    }
  }

  private getStoredMessage(chatJid: string, stanzaId: string | null): WAMessage | null {
    if (!stanzaId) return null;
    const vaulted = this.voVault.get(stanzaId);
    if (vaulted) return vaulted;
    const exact = this.msgStore.get(`${chatJid}::${stanzaId}`);
    if (exact) return exact;
    const indexedKey = this.msgIdIndex.get(stanzaId);
    if (indexedKey) {
      return this.msgStore.get(indexedKey) ?? null;
    }
    return null;
  }

  private async initExistingSession(): Promise<void> {
    await this.loadMessageStore();
    const credsPath = path.resolve(AUTH_DIR, 'creds.json');
    if (await fileExists(PROFILE_PATH)) {
      try {
        const rawProfile = await fs.readFile(PROFILE_PATH, 'utf8');
        const parsedProfile = JSON.parse(rawProfile) as { deviceProfile?: string };
        if (parsedProfile.deviceProfile === 'android' || parsedProfile.deviceProfile === 'ubuntu') {
          this.deviceProfile = parsedProfile.deviceProfile;
        }
      } catch {
        // Keep default profile
      }
    } else if (await fileExists(credsPath)) {
      // Existing pre-upgrade pairing used Ubuntu Chrome
      this.deviceProfile = 'ubuntu';
    }

    if (await fileExists(credsPath)) {
      try {
        const raw = await fs.readFile(credsPath, 'utf8');
        const parsed = JSON.parse(raw) as { registered?: boolean };
        this.hasSavedSession = Boolean(parsed.registered);
        this.emitState();
        if (parsed.registered) {
          await this.startSocket({ mode: 'qr' });
        }
      } catch {
        this.hasSavedSession = false;
        this.emitState();
      }
    }
  }

  public subscribe(listener: StateListener): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private isSocketLive(): boolean {
    if (!this.sock) return false;
    const sockStatus = this.sock.getStatus?.();
    const wsOpen = Boolean((this.sock as { ws?: { isOpen?: boolean } }).ws?.isOpen);
    return sockStatus === 'open' && wsOpen;
  }

  public getSnapshot(): WhatsAppStateSnapshot {
    const socketLive = this.isSocketLive();
    const effectiveStatus: WhatsAppConnectionStatus =
      this.status === 'connected' && !socketLive ? 'disconnected' : this.status;

    return {
      status: effectiveStatus,
      socketLive,
      qrDataUrl: this.qrDataUrl,
      pairingCode: this.pairingCode,
      connectedUser: effectiveStatus === 'connected' ? this.connectedUser : null,
      hasSavedSession: this.hasSavedSession,
      removedFromPhone: this.removedFromPhone,
      lastConnectedAt: this.lastConnectedAt,
      deviceProfile: this.deviceProfile,
      browserProfile: browserLabelFor(this.deviceProfile),
      storedMessageCount: this.msgStore.size,
      vaultCount: this.voVault.size,
      lastError: this.lastError,
      vivLogs: this.vivLogs,
    };
  }

  private emitState(): void {
    const snapshot = this.getSnapshot();
    for (const listener of this.listeners) {
      listener(snapshot);
    }
  }

  private pushVivLog(entry: Omit<VivLogEntry, 'id' | 'timestamp'>): void {
    const record: VivLogEntry = {
      ...entry,
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: new Date().toISOString(),
    };
    this.vivLogs = [record, ...this.vivLogs.slice(0, 49)];
    void this.persistVivLogs();
    this.emitState();
  }

  private clearTimers(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.keepAliveTimer) {
      clearInterval(this.keepAliveTimer);
      this.keepAliveTimer = null;
    }
  }

  private async teardownSocket(): Promise<void> {
    this.clearTimers();
    this.sessionSeq += 1;
    if (this.sock) {
      const current = this.sock;
      this.sock = null;
      try {
        current.ev.removeAllListeners('connection.update');
        current.ev.removeAllListeners('creds.update');
        current.ev.removeAllListeners('messages.upsert');
        current.ev.removeAllListeners('messaging-history.set');
        await current.end(undefined);
      } catch {
        // Ignore socket teardown errors
      }
    }
  }

  private async wipeAuthDir(): Promise<void> {
    const resolved = path.resolve(AUTH_DIR);
    if (!resolved.startsWith(path.resolve(process.cwd()) + path.sep)) {
      return;
    }
    try {
      await fs.rm(resolved, { recursive: true, force: true });
    } catch {
      // Ignore cleanup errors
    }
    this.msgStore.clear();
    this.msgIdIndex.clear();
    this.voVault.clear();
    this.withheldViewOnceIds.clear();
    this.hasSavedSession = false;
  }

  public async connectWithQr(deviceProfile?: DeviceProfile): Promise<WhatsAppStateSnapshot> {
    this.manualDisconnect = false;
    this.removedFromPhone = false;
    this.pendingPairingPhone = null;
    this.pairingCode = null;
    this.lastError = null;
    if (deviceProfile && deviceProfile !== this.deviceProfile && !this.hasSavedSession) {
      await this.saveDeviceProfile(deviceProfile);
    } else if (deviceProfile && deviceProfile !== this.deviceProfile) {
      await this.teardownSocket();
      await this.wipeAuthDir();
      await this.saveDeviceProfile(deviceProfile);
    }
    await this.startSocket({ mode: 'qr' });
    return this.getSnapshot();
  }

  public async connectWithPairingCode(
    phoneInput: string,
    deviceProfile: DeviceProfile = 'android'
  ): Promise<WhatsAppStateSnapshot> {
    const check = sanitizePhoneForPairing(phoneInput);
    if (!check.ok) {
      this.lastError = check.error;
      this.status = 'error';
      this.emitState();
      throw new Error(check.error);
    }

    // Pairing code requires a fresh unregistered session
    this.manualDisconnect = false;
    this.removedFromPhone = false;
    await this.teardownSocket();
    await this.wipeAuthDir();
    await this.saveDeviceProfile(deviceProfile);

    this.pendingPairingPhone = check.digits;
    this.qrDataUrl = null;
    this.pairingCode = null;
    this.lastError = null;
    await this.startSocket({ mode: 'pairing' });
    return this.getSnapshot();
  }

  public async reconnect(): Promise<WhatsAppStateSnapshot> {
    const credsPath = path.resolve(AUTH_DIR, 'creds.json');
    let registered = false;
    if (await fileExists(credsPath)) {
      try {
        const raw = await fs.readFile(credsPath, 'utf8');
        const parsed = JSON.parse(raw) as { registered?: boolean };
        registered = Boolean(parsed.registered);
      } catch {
        registered = false;
      }
    }
    if (!registered) {
      this.hasSavedSession = false;
      this.removedFromPhone = true;
      this.lastError = 'No active WhatsApp link saved. Tap Pair Phone or QR Code to link again.';
      this.status = 'disconnected';
      this.emitState();
      throw new Error(this.lastError);
    }

    this.manualDisconnect = false;
    this.removedFromPhone = false;
    this.pendingPairingPhone = null;
    this.lastError = null;
    await this.startSocket({ mode: 'qr' });
    return this.getSnapshot();
  }

  public async disconnect(resetAuth = false): Promise<WhatsAppStateSnapshot> {
    this.manualDisconnect = true;
    this.pendingPairingPhone = null;
    if (resetAuth && this.sock && this.status === 'connected') {
      try {
        await this.sock.logout('Disconnected from CipherBot');
      } catch {
        // Continue teardown if logout times out
      }
    }
    await this.teardownSocket();
    if (resetAuth) {
      await this.wipeAuthDir();
    }
    this.status = 'disconnected';
    this.qrDataUrl = null;
    this.pairingCode = null;
    this.connectedUser = null;
    this.lastError = null;
    this.emitState();
    return this.getSnapshot();
  }

  private async downloadDecryptedBuffer(
    sock: WASocket,
    targetMsg: WAMessage,
    mediaNode: Record<string, unknown>,
    mediaType: VivMediaType
  ): Promise<Buffer> {
    // Tier 1: Baileys downloadMediaMessage with automatic reupload support
    try {
      const buf = await downloadMediaMessage(
        targetMsg,
        'buffer',
        {},
        {
          reuploadRequest: sock.updateMediaMessage,
          logger,
        }
      );
      if (buf && buf.byteLength > 0) {
        return buf;
      }
    } catch {
      // Fall through to explicit reupload request
    }

    // Tier 2: Explicitly ask WhatsApp / sender device to reupload expired/opened media
    try {
      const refreshed = await sock.updateMediaMessage(targetMsg);
      const buf = await downloadMediaMessage(
        refreshed,
        'buffer',
        {},
        {
          reuploadRequest: sock.updateMediaMessage,
          logger,
        }
      );
      if (buf && buf.byteLength > 0) {
        return buf;
      }
    } catch {
      // Fall through to direct stream download
    }

    // Tier 3: Direct encrypted CDN stream download using mediaKey + directPath/url
    const stream = await downloadContentFromMessage(
      mediaNode as DownloadableMessage,
      mediaType
    );
    const chunks: Buffer[] = [];
    for await (const chunk of stream) {
      chunks.push(Buffer.from(chunk));
    }
    const directBuf = Buffer.concat(chunks);
    if (directBuf.byteLength === 0) {
      throw new Error('Downloaded media buffer was empty (media expired on WhatsApp servers).');
    }
    return directBuf;
  }

  private async startSocket(options: { mode: 'qr' | 'pairing' }): Promise<void> {
    await this.teardownSocket();
    const mySeq = this.sessionSeq;

    this.status = 'connecting';
    this.lastError = null;
    this.emitState();

    await fs.mkdir(AUTH_DIR, { recursive: true });
    const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
    this.hasSavedSession = Boolean(state.creds?.registered);

    let version: [number, number, number] | undefined;
    try {
      const latest = await fetchLatestBaileysVersion();
      version = latest.version;
    } catch {
      version = undefined;
    }

    const sock = makeWASocket({
      ...(version ? { version } : {}),
      auth: state,
      logger,
      browser:
        this.deviceProfile === 'android'
          ? Browsers.android('CipherBot')
          : Browsers.ubuntu('Chrome'),
      printQRInTerminal: false,
      markOnlineOnConnect: false,
      syncFullHistory: false,
      emitOwnEvents: true,
      keepAliveIntervalMs: 15000,
      connectTimeoutMs: 60000,
      defaultQueryTimeoutMs: 60000,
      retryRequestDelayMs: 500,
      getMessage: async (key: WAMessageKey) => {
        const stored = this.getStoredMessage(key.remoteJid || 'unknown', key.id || null);
        return stored?.message as proto.IMessage | undefined;
      },
    });

    this.sock = sock;

    sock.ev.on('creds.update', async () => {
      await saveCreds();
      this.hasSavedSession = Boolean(state.creds?.registered);
    });

    sock.ev.on('messaging-history.set', ({ messages }) => {
      if (mySeq !== this.sessionSeq) return;
      for (const m of messages) {
        this.indexStoredMessage(m, false, true);
      }
      this.schedulePersistStore();
      this.emitState();
    });

    sock.ev.on('connection.update', async (update) => {
      if (mySeq !== this.sessionSeq) return;
      const { connection, lastDisconnect, qr } = update;

      if (qr) {
        if (options.mode === 'pairing' && this.pendingPairingPhone && !state.creds.registered) {
          const digits = this.pendingPairingPhone;
          this.pendingPairingPhone = null;
          try {
            const rawCode = await sock.requestPairingCode(digits);
            if (mySeq !== this.sessionSeq) return;
            this.pairingCode = formatPairingCode(rawCode);
            this.qrDataUrl = null;
            this.status = 'pairing';
            this.emitState();
          } catch (err) {
            this.lastError =
              err instanceof Error ? err.message : 'Failed to request WhatsApp pairing code.';
            this.status = 'error';
            this.emitState();
          }
        } else if (options.mode === 'qr') {
          try {
            this.qrDataUrl = await QRCode.toDataURL(qr, {
              width: 280,
              margin: 2,
              color: {
                dark: '#020603',
                light: '#ECFDF5',
              },
            });
            this.pairingCode = null;
            this.status = 'qr';
            this.emitState();
          } catch {
            // Ignore transient QR render issue
          }
        }
      }

      if (connection === 'open') {
        const ownerJid = normalizeOwnerDmJid(sock.user?.id) ?? sock.user?.id ?? 'unknown';
        this.status = 'connected';
        this.qrDataUrl = null;
        this.pairingCode = null;
        this.lastError = null;
        this.hasSavedSession = true;
        this.removedFromPhone = false;
        this.lastConnectedAt = new Date().toISOString();
        this.connectedUser = {
          jid: ownerJid,
          name: sock.user?.name || ownerJid.split('@')[0] || 'WhatsApp User',
        };
        this.emitState();

        // Keep-alive check so real socket drops are reflected immediately and recovered
        if (this.keepAliveTimer) clearInterval(this.keepAliveTimer);
        this.keepAliveTimer = setInterval(() => {
          if (mySeq !== this.sessionSeq || this.manualDisconnect) return;
          if (!this.isSocketLive()) {
            this.status = 'disconnected';
            this.connectedUser = null;
            this.emitState();
            void this.startSocket({ mode: 'qr' });
          }
        }, 10000);
      } else if (connection === 'close') {
        const statusCode = (lastDisconnect?.error as { output?: { statusCode?: number } } | undefined)
          ?.output?.statusCode;
        const unlinkedFromPhone =
          statusCode === DisconnectReason.loggedOut ||
          statusCode === DisconnectReason.badSession ||
          statusCode === DisconnectReason.multideviceMismatch;
        const shouldReconnect =
          !this.manualDisconnect &&
          !unlinkedFromPhone &&
          statusCode !== DisconnectReason.forbidden;

        this.connectedUser = null;
        this.qrDataUrl = null;

        if (unlinkedFromPhone) {
          await this.wipeAuthDir();
          this.status = 'disconnected';
          this.removedFromPhone = true;
          this.pairingCode = null;
          this.lastError =
            'Device was removed from WhatsApp on your phone. Re-pair with Phone Code or QR Code below.';
          this.emitState();
          return;
        }

        if (shouldReconnect) {
          this.status = 'connecting';
          this.lastError =
            statusCode === DisconnectReason.restartRequired
              ? null
              : 'Connection interrupted — reconnecting to WhatsApp...';
          this.emitState();
          this.clearTimers();
          this.reconnectTimer = setTimeout(() => {
            if (mySeq === this.sessionSeq && !this.manualDisconnect) {
              void this.startSocket({ mode: 'qr' });
            }
          }, 1500);
        } else if (!this.manualDisconnect) {
          this.status = 'disconnected';
          this.lastError = 'WhatsApp closed this connection. Tap Reconnect to wake your session.';
          this.emitState();
        }
      }
    });

    sock.ev.on('messages.upsert', async ({ messages, type }) => {
      if (mySeq !== this.sessionSeq) return;

      // Index all incoming/appended messages so old or opened view-once media remains recoverable
      for (const m of messages) {
        this.indexStoredMessage(m, false, false);
      }
      this.schedulePersistStore();

      if (type !== 'notify' && type !== 'append') return;

      const nowSec = Math.floor(Date.now() / 1000);

      for (const msg of messages) {
        const msgId = msg.key?.id;
        if (!msgId || !msg.message) continue;

        if (type === 'append') {
          const ts = Number(msg.messageTimestamp || 0);
          if (!ts || nowSec - ts > 600) {
            continue;
          }
        }

        if (this.processedMsgIds.has(msgId)) continue;
        this.processedMsgIds.add(msgId);
        if (this.processedMsgIds.size > 1000) {
          const oldest = this.processedMsgIds.values().next().value;
          if (oldest) this.processedMsgIds.delete(oldest);
        }

        const text = extractMessageText(msg.message);
        if (!isVivCommand(text)) continue;

        const triggerWord = text.trim().split(/\s+/)[0].toLowerCase();
        const chatJid = msg.key.remoteJid || 'unknown';
        const senderJid = msg.key.participant || msg.key.remoteJid || 'unknown';

        const quotedCtx = extractQuotedContext(msg.message);
        const storedOriginal = this.getStoredMessage(chatJid, quotedCtx.stanzaId);
        const mergedQuoted = mergeQuotedWithStoredMessage(
          quotedCtx.quotedMessage,
          (storedOriginal?.message as Record<string, unknown> | undefined) ?? null
        );
        const media = unwrapViewOnceMedia(mergedQuoted);

        if (!media) {
          this.pushVivLog({
            status: 'ignored',
            triggerWord,
            triggerDeleted: false,
            chatJid,
            senderJid,
            detail: `${triggerWord} ignored: reply to a voice note, picture, or video View-Once message.`,
          });
          continue;
        }

        if (!hasDecryptableMediaKeys(media.mediaNode)) {
          const wasBlockedByFanout = Boolean(
            quotedCtx.stanzaId && this.withheldViewOnceIds.has(quotedCtx.stanzaId)
          );
          this.pushVivLog({
            status: 'error',
            triggerWord,
            triggerDeleted: false,
            mediaType: media.mediaType,
            chatJid,
            senderJid,
            detail: wasBlockedByFanout || this.deviceProfile === 'ubuntu'
              ? `WhatsApp withheld the decryption key for this View-Once ${media.mediaType} (view_once_unavailable_fanout on ${browserLabelFor(
                  this.deviceProfile
                )}). Unpair and Re-Pair using Android Companion mode so WhatsApp delivers View-Once payloads.`
              : `WhatsApp already stripped the decryption key for this ${media.mediaType} (opened or sent before the bot was connected).`,
          });
          continue;
        }

        const ownerDmJid = normalizeOwnerDmJid(sock.user?.id);
        if (!ownerDmJid) {
          this.pushVivLog({
            status: 'error',
            triggerWord,
            triggerDeleted: false,
            mediaType: media.mediaType,
            chatJid,
            senderJid,
            detail: 'Cannot forward decrypted media: connected owner DM JID is unavailable.',
          });
          continue;
        }

        const targetWaMsg: WAMessage = {
          key: storedOriginal?.key ?? {
            remoteJid: chatJid,
            id: quotedCtx.stanzaId || msgId,
            fromMe: false,
            ...(quotedCtx.participant ? { participant: quotedCtx.participant } : {}),
          },
          message: media.normalizedMessage as proto.IMessage,
        };

        try {
          // 1. Decrypt the View-Once voice note, picture, or video first
          const buffer = await this.downloadDecryptedBuffer(
            sock,
            targetWaMsg,
            media.mediaNode,
            media.mediaType
          );

          const captionLines = [
            `Decrypted via ${triggerWord}`,
            `Chat: ${chatJid}`,
            `Sender: ${quotedCtx.participant || senderJid}`,
          ];
          if (media.caption) {
            captionLines.push(`Caption: ${media.caption}`);
          }
          const fullCaption = captionLines.join('\n');

          // 2. Deliver decrypted media to the user's own DM before deleting the trigger
          if (media.mediaType === 'image') {
            await sock.sendMessage(ownerDmJid, {
              image: buffer,
              mimetype: media.mimetype,
              caption: fullCaption,
            });
          } else if (media.mediaType === 'video') {
            await sock.sendMessage(ownerDmJid, {
              video: buffer,
              mimetype: media.mimetype,
              caption: fullCaption,
            });
          } else {
            await sock.sendMessage(ownerDmJid, {
              audio: buffer,
              mimetype: media.mimetype,
              ptt: media.ptt || media.mimetype.toLowerCase().includes('ogg'),
            });
            await sock.sendMessage(ownerDmJid, { text: fullCaption });
          }

          // 3. Only after DM delivery succeeds, delete the trigger message ("open", ".vv", ".viv")
          let triggerDeleted = false;
          try {
            await sock.sendMessage(chatJid, { delete: msg.key });
            triggerDeleted = true;
          } catch {
            triggerDeleted = false;
          }

          this.pushVivLog({
            status: 'decrypted',
            triggerWord,
            triggerDeleted,
            mediaType: media.mediaType,
            sizeBytes: buffer.byteLength,
            chatJid,
            senderJid: quotedCtx.participant || senderJid,
            deliveredTo: ownerDmJid,
            detail: `Sent ${media.mediaType} (${(buffer.byteLength / 1024).toFixed(
              1
            )} KB) to DM ${ownerDmJid}${
              triggerDeleted ? ` · then deleted ${triggerWord}` : ''
            }.`,
          });
        } catch (err) {
          const reason = err instanceof Error ? err.message : 'Media decryption failed.';
          this.pushVivLog({
            status: 'error',
            triggerWord,
            triggerDeleted: false,
            mediaType: media.mediaType,
            chatJid,
            senderJid,
            detail: `Failed to decrypt ${media.mediaType} (trigger kept): ${reason}`,
          });
        }
      }
    });
  }
}
