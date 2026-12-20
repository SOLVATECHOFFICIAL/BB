import { useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  Globe,
  Image as ImageIcon,
  KeyRound,
  LogOut,
  QrCode,
  RefreshCw,
  RotateCw,
  ShieldCheck,
  Smartphone,
  Terminal,
  Trash2,
  Unplug,
  Video,
  Volume2,
  WifiOff,
} from 'lucide-react';
import {
  sanitizePhoneForPairing,
  type VivMediaType,
} from '../utils/vivParser';
import {
  type AutoReactConfig,
  type AutoReactLogEntry,
  type WhatsAppGroupSummary,
} from '../utils/autoReact';
import { type TagAllLogEntry } from '../utils/tagAll';
import {
  type AntiDeleteConfig,
  type AntiDeleteLogEntry,
} from '../utils/antiDelete';
import { type SendStatusLogEntry } from '../utils/sendStatus';
import {
  type AntiEditConfig,
  type AntiEditLogEntry,
} from '../utils/antiEdit';
import {
  type StatusAutomationConfig,
  type StatusAutomationLogEntry,
} from '../utils/statusAutomation';
import { type StickerLogEntry } from '../utils/stickers';
import { ALL_COUNTRIES, detectDefaultCountryIso } from '../utils/countries';

export type WhatsAppConnectionStatus =
  | 'disconnected'
  | 'connecting'
  | 'qr'
  | 'pairing'
  | 'connected'
  | 'error';

export interface DecryptedMediaRecord {
  id: string;
  timestamp: string;
  triggerWord: string;
  mediaType: VivMediaType;
  mimetype: string;
  filename: string;
  mediaUrl: string;
  sizeBytes: number;
  chatJid: string;
  chatLabel: string;
  senderJid: string;
  caption?: string;
  dmStatus: 'sent' | 'failed' | 'skipped';
  deliveredTo?: string;
  dmError?: string;
}

export interface VivLogEntry {
  id: string;
  timestamp: string;
  status: 'decrypted' | 'ignored' | 'error';
  triggerWord?: string;
  triggerDeleted?: boolean;
  mediaType?: VivMediaType;
  sizeBytes?: number;
  chatJid: string;
  chatLabel?: string;
  senderJid: string;
  deliveredTo?: string;
  dmStatus?: 'sent' | 'failed' | 'skipped';
  dmError?: string;
  mediaUrl?: string;
  mimetype?: string;
  filename?: string;
  caption?: string;
  steps?: string[];
  detail: string;
}

export type DeviceProfile = 'android' | 'ubuntu';

export interface WhatsAppStateSnapshot {
  status: WhatsAppConnectionStatus;
  socketLive: boolean;
  qrDataUrl: string | null;
  pairingCode: string | null;
  pairingTargetPhone: string | null;
  pairingConfirmedByServer: boolean;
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
  decryptedMedia: DecryptedMediaRecord[];
  autoReactConfig: AutoReactConfig;
  groups: WhatsAppGroupSummary[];
  groupsLoading: boolean;
  groupsLastUpdatedAt: string | null;
  autoReactLogs: AutoReactLogEntry[];
  tagAllLogs: TagAllLogEntry[];
  antiDeleteConfig: AntiDeleteConfig;
  antiDeleteLogs: AntiDeleteLogEntry[];
  antiEditConfig: AntiEditConfig;
  antiEditLogs: AntiEditLogEntry[];
  statusAutomationConfig: StatusAutomationConfig;
  statusAutomationLogs: StatusAutomationLogEntry[];
  sendStatusLogs: SendStatusLogEntry[];
  stickerLogs: StickerLogEntry[];
  waVersion: string | null;
  botUpdating: boolean;
  lastBotUpdateAt: string | null;
  lastBotUpdateSummary: string | null;
}

interface WhatsAppBotViewProps {
  state: WhatsAppStateSnapshot;
  serverOnline: boolean;
  busyAction: boolean;
  actionError: string | null;
  onConnectQr: (deviceProfile: DeviceProfile) => void;
  onConnectPairing: (
    phone: string,
    deviceProfile: DeviceProfile,
    countryCode?: string
  ) => void;
  onReconnect: () => void;
  onDisconnect: (resetAuth: boolean) => void;
  onRefreshStatus: () => void;
  onDeleteMedia: (mediaId: string) => void;
}

function getEffectiveStatusLabel(
  state: WhatsAppStateSnapshot,
  serverOnline: boolean
): { label: string; colorClass: string } {
  if (!serverOnline) {
    return { label: 'Server Offline', colorClass: 'text-amber-300' };
  }
  if (state.status === 'connected' && state.socketLive) {
    return { label: 'Connected · Live', colorClass: 'text-emerald-400' };
  }
  if (state.status === 'connecting') {
    return { label: 'Connecting...', colorClass: 'text-amber-300' };
  }
  if (state.status === 'qr') {
    return { label: 'Scan QR Code', colorClass: 'text-amber-300' };
  }
  if (state.status === 'pairing') {
    return { label: 'Enter Pairing Code', colorClass: 'text-amber-300' };
  }
  if (state.removedFromPhone) {
    return { label: 'Removed from Phone', colorClass: 'text-rose-400' };
  }
  if (state.status === 'error') {
    return { label: 'Connection Error', colorClass: 'text-rose-400' };
  }
  return { label: 'Disconnected', colorClass: 'text-amber-300' };
}

function formatLogTime(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleTimeString([], { hour12: false });
  } catch {
    return iso;
  }
}

function renderMediaPreview(params: {
  mediaType?: VivMediaType;
  mediaUrl: string;
  filename?: string;
  caption?: string;
}) {
  if (params.mediaType === 'image') {
    return (
      <a
        href={params.mediaUrl}
        target="_blank"
        rel="noreferrer"
        className="block rounded-lg overflow-hidden border border-emerald-500/25 bg-[#020503]"
      >
        <img
          src={params.mediaUrl}
          alt={params.caption || params.filename || 'Decrypted View-Once picture'}
          className="w-full max-h-72 object-contain bg-[#020503]"
        />
      </a>
    );
  }
  if (params.mediaType === 'video') {
    return (
      <video
        src={params.mediaUrl}
        controls
        playsInline
        preload="metadata"
        className="w-full max-h-72 rounded-lg border border-emerald-500/25 bg-black"
      />
    );
  }
  return (
    <audio
      src={params.mediaUrl}
      controls
      preload="metadata"
      className="w-full h-10"
    />
  );
}

function formatSizeKb(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  return `${(bytes / 1024).toFixed(1)} KB`;
}

export function WhatsAppBotView({
  state,
  serverOnline,
  busyAction,
  actionError,
  onConnectQr,
  onConnectPairing,
  onReconnect,
  onDisconnect,
  onRefreshStatus,
  onDeleteMedia,
}: WhatsAppBotViewProps) {
  const [authMode, setAuthMode] = useState<'pairing' | 'qr'>('pairing');
  const [countryIso, setCountryIso] = useState<string>(detectDefaultCountryIso);
  const [phoneInput, setPhoneInput] = useState('');
  const [copiedCode, setCopiedCode] = useState(false);
  const [manualPairView, setManualPairView] = useState(false);

  const selectedCountry = useMemo(
    () => ALL_COUNTRIES.find((c) => c.iso === countryIso) ?? ALL_COUNTRIES[0],
    [countryIso]
  );

  const normalizedPhonePreview = useMemo(() => {
    if (!phoneInput.trim()) return null;
    return sanitizePhoneForPairing(phoneInput, selectedCountry.dialCode);
  }, [phoneInput, selectedCountry.dialCode]);

  const isReallyConnected =
    serverOnline && state.status === 'connected' && state.socketLive;

  // Show pairing / re-pair panel automatically when no valid session exists,
  // when removed from the phone, during QR/pairing code flow, or if user asks to Re-Pair.
  const showRepairPanel =
    !isReallyConnected &&
    (!state.hasSavedSession ||
      state.removedFromPhone ||
      state.status === 'qr' ||
      state.status === 'pairing' ||
      manualPairView);

  const handlePairingSubmit = (e: FormEvent) => {
    e.preventDefault();
    onConnectPairing(phoneInput, 'ubuntu', selectedCountry.dialCode);
  };

  const handleCopyCode = async () => {
    if (!state.pairingCode) return;
    try {
      await navigator.clipboard.writeText(state.pairingCode);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 1500);
    } catch {
      // Clipboard may be restricted in headless contexts
    }
  };

  const statusBadge = getEffectiveStatusLabel(state, serverOnline);
  const displayError = actionError || state.lastError;
  const hasViewOnceFanoutBlock =
    state.deviceProfile === 'ubuntu' &&
    state.vivLogs.some(
      (entry) =>
        entry.status === 'error' &&
        (entry.detail.includes('view_once_unavailable_fanout') ||
          entry.detail.includes('Chrome Web link'))
    );

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Left: Real Connection, Reconnect & Re-Pair Panel */}
      <section
        aria-label="WhatsApp Connection and Pairing"
        className="lg:col-span-5 rounded-xl bg-[#050b06]/88 backdrop-blur-md border border-emerald-500/25 p-5 space-y-5"
      >
        <div className="flex items-start justify-between gap-3 pb-4 border-b border-emerald-500/20">
          <div>
            <h2 className="text-base font-semibold text-emerald-50">
              WhatsApp Connection
            </h2>
            <p className="text-xs text-emerald-300/75 mt-0.5">
              {state.browserProfile} · {state.vaultCount} View-Once vaulted
            </p>
          </div>
          <span
            data-testid="wa-connection-status"
            className={`text-xs font-mono font-semibold whitespace-nowrap ${statusBadge.colorClass}`}
          >
            {statusBadge.label}
          </span>
        </div>

        {/* 1. Server offline / sleeping recovery banner */}
        {!serverOnline && (
          <div className="rounded-lg bg-amber-950/40 border border-amber-500/35 p-4 space-y-3">
            <div className="flex items-center gap-2 text-amber-200 text-xs font-semibold">
              <WifiOff className="w-4 h-4 text-amber-300 shrink-0" aria-hidden="true" />
              Bot Server Sleeping or Unreachable
            </div>
            <p className="text-xs text-amber-100/80 leading-relaxed">
              Live connection to the bot backend was interrupted. Tap below to wake the server and check your real WhatsApp session state.
            </p>
            <button
              type="button"
              disabled={busyAction}
              onClick={onRefreshStatus}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-lg bg-amber-400 hover:bg-amber-300 disabled:opacity-50 text-[#031207] transition-colors whitespace-nowrap"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              {busyAction ? 'Checking Server...' : 'Wake & Check Status'}
            </button>
          </div>
        )}

        {/* 2. Verified Connected State */}
        {isReallyConnected && state.connectedUser && (
          <div className="space-y-4">
            <div className="rounded-lg bg-[#030704]/85 border border-emerald-500/35 p-4 space-y-2">
              <div className="flex items-center gap-2 text-emerald-300 text-xs font-semibold">
                <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
                Active WhatsApp Session
              </div>
              <p className="text-sm font-semibold text-emerald-50">
                {state.connectedUser.name}
              </p>
              <p className="text-xs font-mono text-emerald-300/80 break-all">
                DM Target: {state.connectedUser.jid}
              </p>
              {state.lastConnectedAt && (
                <p className="text-[11px] font-mono text-emerald-400/70">
                  Linked since {formatLogTime(state.lastConnectedAt)}
                </p>
              )}
            </div>

            {hasViewOnceFanoutBlock && (
              <div className="rounded-lg bg-amber-950/40 border border-amber-500/35 p-3.5 space-y-2.5">
                <p className="text-xs font-semibold text-amber-200">
                  WhatsApp Blocked View-Once Keys on Web Link
                </p>
                <p className="text-[11px] text-amber-100/85 leading-relaxed">
                  WhatsApp&apos;s servers blocked View-Once payloads on this Chrome Web session. Switch to View-Once QR (Android mode) on personal WhatsApp to receive View-Once keys directly.
                </p>
                <button
                  type="button"
                  disabled={busyAction}
                  onClick={() => {
                    setAuthMode('qr');
                    setManualPairView(true);
                    onConnectQr('android');
                  }}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-amber-400 hover:bg-amber-300 disabled:opacity-50 text-[#031207] transition-colors whitespace-nowrap"
                >
                  <QrCode className="w-3.5 h-3.5" aria-hidden="true" />
                  Link via View-Once QR (Android)
                </button>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={busyAction}
                onClick={() => onDisconnect(false)}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 text-xs font-medium rounded-lg bg-emerald-950/70 hover:bg-emerald-900/70 disabled:opacity-50 text-emerald-100 border border-emerald-500/25 transition-colors whitespace-nowrap"
              >
                <Unplug className="w-3.5 h-3.5" aria-hidden="true" />
                Disconnect
              </button>
              <button
                type="button"
                disabled={busyAction}
                onClick={() => {
                  setManualPairView(false);
                  onDisconnect(true);
                }}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 text-xs font-medium rounded-lg bg-rose-950/50 hover:bg-rose-900/60 disabled:opacity-50 text-rose-200 border border-rose-500/30 transition-colors whitespace-nowrap"
              >
                <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                Unpair Device
              </button>
            </div>
          </div>
        )}

        {/* 3. Disconnected with Saved Session -> One-Tap Reconnect (+ optional Re-Pair) */}
        {!isReallyConnected && !showRepairPanel && (
          <div className="space-y-4">
            <div className="rounded-lg bg-[#030704]/85 border border-amber-500/30 p-4 space-y-2">
              <p className="text-xs font-semibold text-amber-200">
                {state.status === 'connecting'
                  ? 'Reconnecting to WhatsApp...'
                  : 'WhatsApp Disconnected (Session Saved)'}
              </p>
              <p className="text-xs text-emerald-200/80 leading-relaxed">
                Your device pairing is saved. Tap Reconnect to bring the View-Once bot back online, or tap Re-Pair if you removed this device from your phone.
              </p>
            </div>

            <div className="flex flex-col sm:flex-row gap-2">
              <button
                type="button"
                disabled={busyAction || !serverOnline}
                onClick={() => {
                  setManualPairView(false);
                  onReconnect();
                }}
                className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-[#031207] transition-colors whitespace-nowrap"
              >
                <RotateCw className="w-3.5 h-3.5" aria-hidden="true" />
                {busyAction || state.status === 'connecting'
                  ? 'Reconnecting...'
                  : 'Reconnect WhatsApp'}
              </button>
              <button
                type="button"
                disabled={busyAction}
                onClick={() => setManualPairView(true)}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-xs font-medium rounded-lg bg-emerald-950/70 hover:bg-emerald-900/70 disabled:opacity-50 text-emerald-100 border border-emerald-500/25 transition-colors whitespace-nowrap"
              >
                <KeyRound className="w-3.5 h-3.5" aria-hidden="true" />
                Re-Pair Device
              </button>
            </div>
          </div>
        )}

        {/* 4. Removed from Phone or Fresh Pairing Flow */}
        {!isReallyConnected && showRepairPanel && (
          <div className="space-y-4">
            {state.removedFromPhone && (
              <div className="rounded-lg bg-rose-950/40 border border-rose-500/35 p-3.5 flex items-start gap-2.5">
                <AlertTriangle
                  className="w-4 h-4 text-rose-300 shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <p className="text-xs text-rose-100/90 leading-relaxed">
                  This session was removed from your phone&apos;s Linked Devices. Enter your number or scan a new QR code below to pair again.
                </p>
              </div>
            )}

            {state.hasSavedSession && !state.removedFromPhone && (
              <div className="flex items-center justify-between gap-2 pb-1">
                <span className="text-xs text-emerald-300/80">
                  Link a new device or replace current pairing
                </span>
                <button
                  type="button"
                  onClick={() => setManualPairView(false)}
                  className="text-xs font-medium text-emerald-300 hover:text-emerald-200 underline underline-offset-4 whitespace-nowrap"
                >
                  Back to Reconnect
                </button>
              </div>
            )}

            {/* Auth Method Toggle */}
            <div className="grid grid-cols-2 gap-1.5 p-1 rounded-lg bg-[#030704]/80 border border-emerald-500/20">
              <button
                type="button"
                onClick={() => setAuthMode('pairing')}
                className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  authMode === 'pairing'
                    ? 'bg-emerald-500 text-[#031207] font-semibold'
                    : 'text-emerald-200/80 hover:text-emerald-50'
                }`}
              >
                <KeyRound className="w-3.5 h-3.5" aria-hidden="true" />
                Pair Phone
              </button>
              <button
                type="button"
                onClick={() => setAuthMode('qr')}
                className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  authMode === 'qr'
                    ? 'bg-emerald-500 text-[#031207] font-semibold'
                    : 'text-emerald-200/80 hover:text-emerald-50'
                }`}
              >
                <QrCode className="w-3.5 h-3.5" aria-hidden="true" />
                QR Code
              </button>
            </div>

            {authMode === 'pairing' ? (
              <form onSubmit={handlePairingSubmit} className="space-y-4">
                <div className="space-y-3">
                  <div>
                    <label
                      htmlFor="wa-pairing-country"
                      className="block text-xs font-medium text-emerald-200 mb-1.5"
                    >
                      Country
                    </label>
                    <div className="flex items-center gap-2">
                      <Globe
                        className="w-4 h-4 text-emerald-400 shrink-0"
                        aria-hidden="true"
                      />
                      <select
                        id="wa-pairing-country"
                        value={countryIso}
                        onChange={(e) => setCountryIso(e.target.value)}
                        className="flex-1 min-w-0 px-3 py-2 text-sm rounded-lg bg-[#030704]/90 border border-emerald-500/25 text-emerald-50 focus:outline-none focus:border-emerald-400"
                      >
                        {ALL_COUNTRIES.map((country) => (
                          <option
                            key={country.iso}
                            value={country.iso}
                            className="bg-[#050b06] text-emerald-50"
                          >
                            {country.name} (+{country.dialCode})
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="wa-pairing-phone"
                      className="block text-xs font-medium text-emerald-200 mb-1.5"
                    >
                      Phone Number
                    </label>
                    <div className="flex items-center gap-2">
                      <Smartphone
                        className="w-4 h-4 text-emerald-400 shrink-0"
                        aria-hidden="true"
                      />
                      <span className="px-2.5 py-2 text-sm font-mono rounded-lg bg-[#030704]/90 border border-emerald-500/25 text-emerald-300 shrink-0 tabular-nums">
                        +{selectedCountry.dialCode}
                      </span>
                      <input
                        id="wa-pairing-phone"
                        type="tel"
                        inputMode="tel"
                        value={phoneInput}
                        onChange={(e) => setPhoneInput(e.target.value)}
                        placeholder="07083838373 or 9063248637"
                        className="flex-1 min-w-0 px-3 py-2 text-sm font-mono rounded-lg bg-[#030704]/90 border border-emerald-500/25 text-emerald-50 placeholder:text-emerald-500/45 focus:outline-none focus:border-emerald-400"
                      />
                    </div>
                    {normalizedPhonePreview ? (
                      <p
                        className={`text-[11px] font-mono mt-1.5 ${
                          normalizedPhonePreview.ok
                            ? 'text-emerald-300'
                            : 'text-amber-300'
                        }`}
                      >
                        {normalizedPhonePreview.ok
                          ? `Will pair WhatsApp number: +${normalizedPhonePreview.digits}`
                          : normalizedPhonePreview.error}
                      </p>
                    ) : (
                      <p className="text-[11px] text-emerald-300/70 mt-1.5">
                        Enter your normal local number (10 or 11 digits, with or without leading 0). Then open WhatsApp Linked Devices &rarr; Link with phone number instead.
                      </p>
                    )}
                  </div>
                </div>

                {state.pairingCode && (
                  <div className="rounded-lg bg-[#030704]/90 border border-emerald-500/35 p-4 space-y-3">
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <span className="block text-[11px] text-emerald-300/85">
                          {state.pairingConfirmedByServer && state.pairingTargetPhone
                            ? `WhatsApp notification sent to +${state.pairingTargetPhone}`
                            : 'Enter this code on your phone'}
                        </span>
                        <span
                          data-testid="wa-pairing-code"
                          className="block font-mono text-2xl font-bold tracking-widest text-emerald-300 mt-1 tabular-nums"
                        >
                          {state.pairingCode}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={handleCopyCode}
                        aria-label="Copy pairing code"
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-emerald-950/70 hover:bg-emerald-900/70 text-emerald-100 border border-emerald-500/25 transition-colors shrink-0"
                      >
                        {copiedCode ? (
                          <>
                            <Check className="w-3.5 h-3.5" aria-hidden="true" /> Copied
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" aria-hidden="true" /> Copy
                          </>
                        )}
                      </button>
                    </div>
                    <p className="text-[11px] text-emerald-200/80 leading-relaxed">
                      Check your WhatsApp or WhatsApp Business notification on{' '}
                      {state.pairingTargetPhone ? (
                        <span className="font-mono text-emerald-300">
                          +{state.pairingTargetPhone}
                        </span>
                      ) : (
                        'your phone'
                      )}{' '}
                      to confirm your account (works with Switch Account too), or open Linked Devices &rarr; Link a Device &rarr; Link with phone number instead.
                    </p>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={busyAction || !serverOnline}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-[#031207] transition-colors"
                >
                  <KeyRound className="w-3.5 h-3.5" aria-hidden="true" />
                  {busyAction
                    ? 'Sending & Confirming...'
                    : state.removedFromPhone
                    ? 'Re-Pair with Phone Code'
                    : 'Get Pairing Code'}
                </button>
              </form>
            ) : (
              <div className="space-y-4">
                {state.qrDataUrl ? (
                  <div className="flex flex-col items-center gap-3 p-4 rounded-lg bg-[#030704]/90 border border-emerald-500/25">
                    <img
                      src={state.qrDataUrl}
                      alt="WhatsApp Baileys QR code"
                      referrerPolicy="no-referrer"
                      className="w-56 h-56 rounded-lg border border-emerald-400/40 bg-emerald-50"
                    />
                    <p className="text-xs text-emerald-200/85 text-center leading-relaxed">
                      Open WhatsApp on your phone, tap Linked Devices, select Link a Device, and scan this code.
                    </p>
                  </div>
                ) : (
                  <div className="p-4 rounded-lg bg-[#030704]/75 border border-emerald-500/20 text-xs text-emerald-200/80 leading-relaxed">
                    {state.status === 'connecting'
                      ? 'Establishing encrypted Noise handshake with WhatsApp servers...'
                      : 'Generate a live WhatsApp Web QR code if you are scanning from another phone.'}
                  </div>
                )}

                <div className="space-y-2">
                  <button
                    type="button"
                    disabled={busyAction || !serverOnline}
                    onClick={() => onConnectQr('ubuntu')}
                    className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-xs font-semibold rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-[#031207] transition-colors whitespace-nowrap"
                  >
                    <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                    {state.qrDataUrl && state.deviceProfile === 'ubuntu'
                      ? 'Refresh QR Code'
                      : state.removedFromPhone
                      ? 'Generate Re-Pair QR'
                      : 'Generate QR Code'}
                  </button>
                  <button
                    type="button"
                    disabled={busyAction || !serverOnline}
                    onClick={() => onConnectQr('android')}
                    className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-emerald-950/70 hover:bg-emerald-900/70 disabled:opacity-50 text-emerald-100 border border-emerald-500/25 transition-colors whitespace-nowrap"
                  >
                    <QrCode className="w-3.5 h-3.5" aria-hidden="true" />
                    {state.qrDataUrl && state.deviceProfile === 'android'
                      ? 'Refresh View-Once QR (Android)'
                      : 'Generate View-Once QR (Android Mode)'}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {displayError && (
          <p
            role="alert"
            className="text-xs text-rose-300 bg-rose-950/40 border border-rose-500/30 rounded-lg px-3.5 py-2.5"
          >
            {displayError}
          </p>
        )}
      </section>

      {/* Right: View-Once DM Decryptor Specification & Live Activity */}
      <section
        aria-label="View-Once Decryptor Activity"
        className="lg:col-span-7 rounded-xl bg-[#050b06]/88 backdrop-blur-md border border-emerald-500/25 overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-emerald-500/20 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-emerald-50">
              View-Once Decryptor Feed &amp; Logs
            </h2>
            <p className="text-xs text-emerald-300/75 mt-0.5">
              Live step-by-step diagnostic trace for every open / .open trigger, plus direct website media display.
            </p>
          </div>
          <span className="text-xs font-mono text-emerald-300 tabular-nums whitespace-nowrap">
            {state.vivLogs.length} events
          </span>
        </div>

        {/* Protocol Summary */}
        <div className="px-5 py-3.5 border-b border-emerald-500/15 bg-[#030704]/60 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div>
            <span className="block text-emerald-400/75">Auto-Capture</span>
            <span className="font-mono font-semibold text-emerald-100">
              On Arrival (Chats &amp; Groups)
            </span>
          </div>
          <div>
            <span className="block text-emerald-400/75">Manual Trigger</span>
            <span className="font-mono font-semibold text-emerald-100">
              open / .open (View-Once only)
            </span>
          </div>
          <div>
            <span className="block text-emerald-400/75">Execution Order</span>
            <span className="font-mono font-semibold text-emerald-300">
              Save on Web &rarr; Send DM
            </span>
          </div>
        </div>

        {/* Live Decryption Stream */}
        <div className="terminal-scroll max-h-[540px] overflow-y-auto divide-y divide-emerald-500/15">
          {state.vivLogs.length === 0 ? (
            <div className="px-5 py-12 text-center space-y-1.5">
              <p className="text-sm font-medium text-emerald-100">
                {isReallyConnected
                  ? 'Bot is live and listening for View-Once media in all chats & groups'
                  : 'Connect or Reconnect WhatsApp to listen for View-Once media'}
              </p>
              <p className="text-xs text-emerald-300/70 max-w-md mx-auto leading-relaxed">
                Any incoming View-Once voice note, picture, or video is auto-captured on arrival to this website and your Self DM. Normal non-View-Once media is automatically ignored.
              </p>
            </div>
          ) : (
            state.vivLogs.map((entry) => (
              <div key={entry.id} className="px-5 py-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`font-mono font-semibold ${
                        entry.status === 'decrypted'
                          ? 'text-emerald-400'
                          : entry.status === 'ignored'
                          ? 'text-amber-300'
                          : 'text-rose-400'
                      }`}
                    >
                      {entry.status === 'decrypted'
                        ? `${entry.triggerWord === 'auto' ? 'Auto-Captured' : 'Decrypted'} View-Once ${entry.mediaType ?? 'media'}`
                        : entry.status === 'ignored'
                        ? 'Ignored (Not View-Once)'
                        : 'View-Once Error'}
                    </span>
                    {entry.dmStatus === 'failed' && (
                      <span className="text-[11px] font-mono text-amber-300">
                        · DM Failed (Saved on Web)
                      </span>
                    )}
                    {entry.dmStatus === 'skipped' && (
                      <span className="text-[11px] font-mono text-amber-300">
                        · DM Skipped (Saved on Web)
                      </span>
                    )}
                    {entry.dmStatus === 'sent' && (
                      <span className="text-[11px] font-mono text-emerald-300/85">
                        · Sent to DM &amp; Web
                      </span>
                    )}
                  </div>
                  <span className="font-mono text-[11px] text-emerald-400/75 tabular-nums">
                    {formatLogTime(entry.timestamp)}
                  </span>
                </div>

                <p className="text-xs font-mono text-emerald-100/95 break-words">
                  {entry.detail}
                </p>

                {entry.mediaUrl && (
                  <div className="space-y-2 pt-1">
                    {renderMediaPreview({
                      mediaType: entry.mediaType,
                      mediaUrl: entry.mediaUrl,
                      filename: entry.filename,
                      caption: entry.caption,
                    })}
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-emerald-300/80">
                      <span>
                        {entry.filename}
                        {entry.sizeBytes ? ` · ${formatSizeKb(entry.sizeBytes)}` : ''}
                      </span>
                      <a
                        href={entry.mediaUrl}
                        download={entry.filename || true}
                        className="inline-flex items-center gap-1 text-emerald-300 hover:text-emerald-200 underline underline-offset-4"
                      >
                        <Download className="w-3 h-3" aria-hidden="true" />
                        Download
                      </a>
                    </div>
                  </div>
                )}

                {entry.steps && entry.steps.length > 0 && (
                  <div className="rounded-lg bg-[#030704]/90 border border-emerald-500/20 p-3 space-y-1.5">
                    <div className="flex items-center gap-1.5 text-[11px] font-mono font-semibold text-emerald-300/90">
                      <Terminal className="w-3 h-3 text-emerald-400" aria-hidden="true" />
                      Diagnostic Step Trace
                    </div>
                    <ol className="space-y-1 text-[11px] font-mono text-emerald-100/80 list-decimal list-inside break-words">
                      {entry.steps.map((step, idx) => (
                        <li key={idx} className="leading-relaxed">
                          {step}
                        </li>
                      ))}
                    </ol>
                  </div>
                )}

                <p className="text-[11px] font-mono text-emerald-400/70 break-all">
                  Chat: {entry.chatLabel || entry.chatJid} · Sender: {entry.senderJid}
                </p>
              </div>
            ))
          )}
        </div>
      </section>
      </div>

      {/* Bottom: Direct Website Decrypted Media Gallery (Personal Chats & Groups) */}
      <section
        aria-label="Website Decrypted Media Viewer"
        className="rounded-xl bg-[#050b06]/88 backdrop-blur-md border border-emerald-500/25 overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-emerald-500/20 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-emerald-50">
              Website Decrypted Media
            </h2>
            <p className="text-xs text-emerald-300/75 mt-0.5">
              Every decrypted View-Once picture, video, or voice note from personal chats and groups is saved here for instant viewing — even if Self DM delivery fails.
            </p>
          </div>
          <span className="text-xs font-mono text-emerald-300 tabular-nums whitespace-nowrap">
            {state.decryptedMedia.length} saved
          </span>
        </div>

        {state.decryptedMedia.length === 0 ? (
          <div className="px-5 py-10 text-center space-y-1.5">
            <p className="text-sm font-medium text-emerald-100">
              No decrypted media saved yet
            </p>
            <p className="text-xs text-emerald-300/70 max-w-lg mx-auto leading-relaxed">
              Reply <span className="font-mono text-emerald-300">open</span> or{' '}
              <span className="font-mono text-emerald-300">.open</span> to any View-Once message in a personal chat or group. Decrypted photos, videos, and voice notes will render directly here.
            </p>
          </div>
        ) : (
          <div className="p-5 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {state.decryptedMedia.map((item) => (
              <article
                key={item.id}
                className="rounded-lg bg-[#030704]/90 border border-emerald-500/25 p-3.5 flex flex-col justify-between gap-3"
              >
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2 text-xs font-mono">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-300 capitalize">
                      {item.mediaType === 'image' ? (
                        <ImageIcon className="w-3.5 h-3.5" aria-hidden="true" />
                      ) : item.mediaType === 'video' ? (
                        <Video className="w-3.5 h-3.5" aria-hidden="true" />
                      ) : (
                        <Volume2 className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                      {item.mediaType}
                    </span>
                    <span className="text-[11px] text-emerald-400/75 tabular-nums">
                      {formatLogTime(item.timestamp)} · {formatSizeKb(item.sizeBytes)}
                    </span>
                  </div>

                  {renderMediaPreview({
                    mediaType: item.mediaType,
                    mediaUrl: item.mediaUrl,
                    filename: item.filename,
                    caption: item.caption,
                  })}

                  <div className="space-y-1 text-[11px] font-mono">
                    <p className="text-emerald-100/90 break-all">
                      Chat: {item.chatLabel || item.chatJid}
                    </p>
                    <p className="text-emerald-300/75 break-all">
                      Sender: {item.senderJid}
                    </p>
                    {item.caption && (
                      <p className="text-emerald-200/85 break-words">
                        Caption: {item.caption}
                      </p>
                    )}
                    <p
                      className={
                        item.dmStatus === 'sent'
                          ? 'text-emerald-400'
                          : 'text-amber-300'
                      }
                    >
                      {item.dmStatus === 'sent'
                        ? `DM Sent (${item.deliveredTo || 'Self DM'})`
                        : item.dmStatus === 'failed'
                        ? `DM Failed: ${item.dmError || 'Unknown error'}`
                        : `DM Skipped: ${item.dmError || 'Unavailable'}`}
                    </p>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 pt-2 border-t border-emerald-500/15">
                  <a
                    href={item.mediaUrl}
                    download={item.filename}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-200 border border-emerald-500/30 transition-colors"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    Download
                  </a>
                  <button
                    type="button"
                    onClick={() => onDeleteMedia(item.id)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md bg-rose-950/40 hover:bg-rose-900/50 text-rose-200 border border-rose-500/25 transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    Remove
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
