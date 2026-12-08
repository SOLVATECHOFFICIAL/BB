import { useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  KeyRound,
  LogOut,
  QrCode,
  RefreshCw,
  RotateCw,
  ShieldCheck,
  Smartphone,
  Unplug,
  WifiOff,
} from 'lucide-react';
import type { VivMediaType } from '../utils/vivParser';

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

interface WhatsAppBotViewProps {
  state: WhatsAppStateSnapshot;
  serverOnline: boolean;
  busyAction: boolean;
  actionError: string | null;
  onConnectQr: (deviceProfile: DeviceProfile) => void;
  onConnectPairing: (phone: string, deviceProfile: DeviceProfile) => void;
  onReconnect: () => void;
  onDisconnect: (resetAuth: boolean) => void;
  onRefreshStatus: () => void;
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
}: WhatsAppBotViewProps) {
  const [authMode, setAuthMode] = useState<'pairing' | 'qr'>('pairing');
  const [selectedProfile, setSelectedProfile] = useState<DeviceProfile>('android');
  const [phoneInput, setPhoneInput] = useState('');
  const [copiedCode, setCopiedCode] = useState(false);
  const [manualPairView, setManualPairView] = useState(false);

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
    onConnectPairing(phoneInput, selectedProfile);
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

  return (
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

            {state.deviceProfile === 'ubuntu' && (
              <div className="rounded-lg bg-amber-950/40 border border-amber-500/35 p-3.5 space-y-1.5">
                <p className="text-xs font-semibold text-amber-200">
                  Linked via Web Browser Profile (Ubuntu · Chrome)
                </p>
                <p className="text-[11px] text-amber-100/85 leading-relaxed">
                  WhatsApp withholds View-Once media payloads from Web/Chrome linked devices, so only normal media decrypts on this session. Tap <span className="font-semibold text-amber-200">Unpair Device</span> and re-pair using <span className="font-semibold text-amber-200">Android Companion</span> to receive View-Once photos, videos, and voice notes.
                </p>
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

            {/* Device Profile Selector */}
            <div className="space-y-1.5">
              <span className="block text-[11px] font-medium text-emerald-300/80">
                Linked Device Type
              </span>
              <div className="grid grid-cols-2 gap-1.5 p-1 rounded-lg bg-[#030704]/80 border border-emerald-500/20">
                <button
                  type="button"
                  onClick={() => setSelectedProfile('android')}
                  className={`px-3 py-1.5 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap ${
                    selectedProfile === 'android'
                      ? 'bg-emerald-500/25 text-emerald-200 border border-emerald-400/40 font-semibold'
                      : 'text-emerald-200/70 hover:text-emerald-50'
                  }`}
                >
                  Android (View-Once)
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedProfile('ubuntu')}
                  className={`px-3 py-1.5 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap ${
                    selectedProfile === 'ubuntu'
                      ? 'bg-emerald-500/25 text-emerald-200 border border-emerald-400/40 font-semibold'
                      : 'text-emerald-200/70 hover:text-emerald-50'
                  }`}
                >
                  Ubuntu · Chrome
                </button>
              </div>
            </div>

            {/* Device Profile Selector */}
            <div className="space-y-1.5">
              <span className="block text-[11px] font-medium text-emerald-300/80">
                Linked Device Type
              </span>
              <div className="grid grid-cols-2 gap-1.5 p-1 rounded-lg bg-[#030704]/80 border border-emerald-500/20">
                <button
                  type="button"
                  onClick={() => setSelectedProfile('android')}
                  className={`px-3 py-1.5 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap ${
                    selectedProfile === 'android'
                      ? 'bg-emerald-500/25 text-emerald-200 border border-emerald-400/40 font-semibold'
                      : 'text-emerald-200/70 hover:text-emerald-50'
                  }`}
                >
                  Android (View-Once)
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedProfile('ubuntu')}
                  className={`px-3 py-1.5 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap ${
                    selectedProfile === 'ubuntu'
                      ? 'bg-emerald-500/25 text-emerald-200 border border-emerald-400/40 font-semibold'
                      : 'text-emerald-200/70 hover:text-emerald-50'
                  }`}
                >
                  Ubuntu · Chrome
                </button>
              </div>
            </div>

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
                <div>
                  <label
                    htmlFor="wa-pairing-phone"
                    className="block text-xs font-medium text-emerald-200 mb-1.5"
                  >
                    WhatsApp Phone Number (with country code)
                  </label>
                  <div className="flex items-center gap-2">
                    <Smartphone
                      className="w-4 h-4 text-emerald-400 shrink-0"
                      aria-hidden="true"
                    />
                    <input
                      id="wa-pairing-phone"
                      type="tel"
                      value={phoneInput}
                      onChange={(e) => setPhoneInput(e.target.value)}
                      placeholder="e.g. 2348012345678"
                      className="flex-1 min-w-0 px-3 py-2 text-sm font-mono rounded-lg bg-[#030704]/90 border border-emerald-500/25 text-emerald-50 placeholder:text-emerald-500/45 focus:outline-none focus:border-emerald-400"
                    />
                  </div>
                  <p className="text-[11px] text-emerald-300/70 mt-1.5">
                    Enter country code + number (no +). Open WhatsApp Linked Devices &rarr; Link with phone number instead.
                  </p>
                </div>

                {state.pairingCode && (
                  <div className="rounded-lg bg-[#030704]/90 border border-emerald-500/35 p-4 flex items-center justify-between gap-3">
                    <div>
                      <span className="block text-[11px] text-emerald-300/75">
                        Enter this code on your phone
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
                )}

                <button
                  type="submit"
                  disabled={busyAction || !serverOnline}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-[#031207] transition-colors"
                >
                  <KeyRound className="w-3.5 h-3.5" aria-hidden="true" />
                  {busyAction
                    ? 'Requesting Code...'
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

                <button
                  type="button"
                  disabled={busyAction || !serverOnline}
                  onClick={() => onConnectQr(selectedProfile)}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-xs font-semibold rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-[#031207] transition-colors whitespace-nowrap"
                >
                  <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                  {state.qrDataUrl
                    ? 'Refresh QR Code'
                    : state.removedFromPhone
                    ? 'Generate Re-Pair QR'
                    : 'Generate QR Code'}
                </button>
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
              View-Once Decryptor Feed
            </h2>
            <p className="text-xs text-emerald-300/75 mt-0.5">
              Captures View-Once keys live while connected and forwards decrypted media to your Self DM.
            </p>
          </div>
          <span className="text-xs font-mono text-emerald-300 tabular-nums whitespace-nowrap">
            {state.vivLogs.length} events
          </span>
        </div>

        {/* Protocol Summary */}
        <div className="px-5 py-3.5 border-b border-emerald-500/15 bg-[#030704]/60 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div>
            <span className="block text-emerald-400/75">Active Triggers</span>
            <span className="font-mono font-semibold text-emerald-100">open · .vv · .viv</span>
          </div>
          <div>
            <span className="block text-emerald-400/75">Execution Order</span>
            <span className="font-mono font-semibold text-emerald-100">
              Decrypt to DM &rarr; Delete trigger
            </span>
          </div>
          <div>
            <span className="block text-emerald-400/75">Supported Media</span>
            <span className="font-mono font-semibold text-emerald-300">
              Voice Notes · Pictures · Videos
            </span>
          </div>
        </div>

        {/* Live Decryption Stream */}
        <div className="terminal-scroll max-h-[420px] overflow-y-auto divide-y divide-emerald-500/15">
          {state.vivLogs.length === 0 ? (
            <div className="px-5 py-12 text-center space-y-1.5">
              <p className="text-sm font-medium text-emerald-100">
                {isReallyConnected
                  ? 'Bot is live and listening for View-Once triggers'
                  : 'Connect or Reconnect WhatsApp to listen for View-Once triggers'}
              </p>
              <p className="text-xs text-emerald-300/70 max-w-md mx-auto leading-relaxed">
                Quote any View-Once voice note, picture, or video and reply{' '}
                <span className="font-mono text-emerald-300">open</span>,{' '}
                <span className="font-mono text-emerald-300">.vv</span>, or{' '}
                <span className="font-mono text-emerald-300">.viv</span>. The decrypted file is sent to your DM first, then your reply is deleted.
              </p>
            </div>
          ) : (
            state.vivLogs.map((entry) => (
              <div key={entry.id} className="px-5 py-3.5 space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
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
                      ? `Decrypted ${entry.mediaType ?? 'media'}`
                      : entry.status === 'ignored'
                      ? 'Ignored Trigger'
                      : 'Decryption Error'}
                  </span>
                  <span className="font-mono text-[11px] text-emerald-400/75 tabular-nums">
                    {formatLogTime(entry.timestamp)}
                  </span>
                </div>
                <p className="text-xs font-mono text-emerald-100/90 break-words">
                  {entry.detail}
                </p>
                <p className="text-[11px] font-mono text-emerald-400/70 break-all">
                  Chat: {entry.chatJid} · Sender: {entry.senderJid}
                </p>
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  );
}
