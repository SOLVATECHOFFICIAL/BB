import { useState, type FormEvent } from 'react';
import {
  Check,
  Copy,
  KeyRound,
  QrCode,
  RefreshCw,
  RotateCw,
  ShieldCheck,
  WifiOff,
} from 'lucide-react';
import {
  type AppTabId,
  type DeviceProfile,
  type WhatsAppStateSnapshot,
  formatShortTime,
  getConnectionSummary,
} from '../types/whatsapp';
import { formatFailureCategoryLabel } from '../utils/connectionRecovery';

interface PairTabViewProps {
  state: WhatsAppStateSnapshot;
  serverOnline: boolean;
  busyAction: boolean;
  updatingBot: boolean;
  updateNotice: { tone: 'ok' | 'warn'; text: string } | null;
  actionError: string | null;
  registeredPhone?: string | null;
  accountSuspended?: boolean;
  onConnectQr: (deviceProfile: DeviceProfile) => void;
  onConnectPairing: (deviceProfile: DeviceProfile) => void;
  onReconnect: () => void;
  onDiscoverSessions: () => void;
  onRestoreSession: (sessionId: string) => void;
  onRefreshStatus: () => void;
  onUpdateBot: () => void;
  onNavigateTab: (tab: AppTabId) => void;
}

export function PairTabView({
  state,
  serverOnline,
  busyAction,
  actionError,
  accountSuspended = false,
  onConnectQr,
  onConnectPairing,
  onReconnect,
  onRefreshStatus,
}: PairTabViewProps) {
  const [authMode, setAuthMode] = useState<'pairing' | 'qr'>('pairing');
  const [pairingProfile, setPairingProfile] = useState<DeviceProfile>('android');
  const [copiedCode, setCopiedCode] = useState(false);
  const [confirmAndroidSwitch, setConfirmAndroidSwitch] = useState(false);

  const controlsDisabled = busyAction || accountSuspended;
  const isReallyConnected =
    serverOnline && state.status === 'connected' && state.socketLive;
  const connection = getConnectionSummary(state, serverOnline);
  const displayError = actionError || state.lastError;

  const hasValidReconnectableSession =
    !state.removedFromPhone &&
    (Boolean(state.hasSavedSession) ||
      Boolean(state.hasEverConnected) ||
      state.savedSessions.some((s) => s.hasValidCreds && s.status !== 'expired'));

  // Only show Pair when WhatsApp truly unlinked / can't reach the user or no session exists yet.
  const showPairMode =
    !isReallyConnected &&
    (state.removedFromPhone ||
      !hasValidReconnectableSession ||
      state.status === 'qr' ||
      state.status === 'pairing');

  const isAndroidMode = state.deviceProfile === 'android';
  const effectiveAuthMode: 'pairing' | 'qr' =
    state.status === 'qr' && state.qrDataUrl
      ? 'qr'
      : state.status === 'pairing' && state.pairingCode
      ? 'pairing'
      : authMode;

  const handleStartAndroidQr = () => {
    if (controlsDisabled || !serverOnline) return;
    setConfirmAndroidSwitch(false);
    setAuthMode('qr');
    onConnectQr('android');
  };

  const handleStartAndroidCode = () => {
    if (controlsDisabled || !serverOnline) return;
    setConfirmAndroidSwitch(false);
    setPairingProfile('android');
    setAuthMode('pairing');
    onConnectPairing('android');
  };

  const handlePairingSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (controlsDisabled) return;
    onConnectPairing(pairingProfile);
  };

  const handleCopyCode = async () => {
    if (!state.pairingCode) return;
    try {
      await navigator.clipboard.writeText(state.pairingCode);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 1500);
    } catch {
      // Ignore clipboard restriction
    }
  };

  const statusColor =
    connection.tone === 'connected'
      ? 'text-emerald-400'
      : connection.tone === 'error'
      ? 'text-rose-400'
      : connection.tone === 'pending'
      ? 'text-amber-300'
      : 'text-zinc-400';

  return (
    <div className="max-w-lg mx-auto space-y-5 phantom-view-enter">
      {/* Header */}
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold tracking-tight text-white">
            {showPairMode ? 'Pair' : 'Connection'}
          </h1>
          <p className={`text-xs font-mono ${statusColor} truncate`}>
            {connection.label}
          </p>
        </div>

        <button
          type="button"
          disabled={controlsDisabled}
          onClick={onRefreshStatus}
          className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-xl phantom-panel hover:border-[#8B5CF6]/45 disabled:opacity-50 text-zinc-200 whitespace-nowrap shrink-0 transition-colors"
        >
          <RefreshCw
            className={`w-3.5 h-3.5 text-[#A78BFA] ${busyAction ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          Refresh
        </button>
      </div>

      {/* Main Card */}
      <section className="rounded-2xl phantom-panel-accent p-5 sm:p-6 space-y-4">
        {!serverOnline && (
          <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 p-3.5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs text-amber-300 font-medium">
              <WifiOff className="w-4 h-4 shrink-0" aria-hidden="true" />
              Server offline
            </div>
            <button
              type="button"
              disabled={controlsDisabled}
              onClick={onRefreshStatus}
              className="min-h-[36px] px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-amber-400 hover:bg-amber-300 disabled:opacity-50 text-[#1F1402] transition-colors"
            >
              Refresh
            </button>
          </div>
        )}

        {/* Connected */}
        {isReallyConnected && (
          <div className="space-y-4" data-testid="connected-panel">
            <div className="rounded-xl bg-emerald-500/[0.08] border border-emerald-500/25 p-4 flex items-center justify-between gap-4">
              <div className="min-w-0">
                <div className="flex items-center gap-2.5 text-emerald-400 font-semibold text-sm">
                  <ShieldCheck className="w-5 h-5 shrink-0" aria-hidden="true" />
                  Connected
                </div>
                <p className="text-[11px] text-zinc-400 mt-1">
                  {isAndroidMode
                    ? 'Android companion mode'
                    : 'Chrome Web mode (View-Once may be blocked by WhatsApp)'}
                </p>
              </div>
              <div className="text-right font-mono tabular-nums shrink-0">
                <span className="text-white text-lg font-bold">{state.groups.length}</span>
                <span className="text-[11px] text-zinc-400 ml-1.5">groups</span>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                data-testid="reconnect-button"
                disabled={controlsDisabled || !serverOnline}
                onClick={onReconnect}
                className="min-h-[44px] inline-flex items-center justify-center gap-2 px-4 text-xs font-semibold rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] disabled:opacity-50 text-white transition-colors"
              >
                <RotateCw
                  className={`w-3.5 h-3.5 ${busyAction ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                Reconnect
              </button>
              <button
                type="button"
                disabled={controlsDisabled}
                onClick={onRefreshStatus}
                className="min-h-[44px] inline-flex items-center justify-center gap-2 px-4 text-xs font-medium rounded-xl bg-[#181824] hover:bg-[#222233] disabled:opacity-50 text-zinc-200 border border-zinc-700/80 transition-colors"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 text-[#A78BFA] ${busyAction ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                Refresh
              </button>
            </div>

            {!isAndroidMode && (
              <div className="rounded-xl bg-[#0A0A0F]/80 border border-white/[0.08] p-3.5 space-y-2.5">
                {confirmAndroidSwitch ? (
                  <div className="space-y-2.5">
                    <p className="text-[11px] text-zinc-300 leading-relaxed">
                      This will unlink your current Chrome Web session so you can re-link in Android companion mode (for View-Once). Your settings and saved history stay safe.
                    </p>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={controlsDisabled || !serverOnline}
                        onClick={handleStartAndroidCode}
                        data-testid="confirm-android-code-button"
                        className="min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 text-xs font-semibold rounded-lg bg-[#8B5CF6] hover:bg-[#7C3AED] disabled:opacity-50 text-white transition-colors"
                      >
                        <KeyRound className="w-3.5 h-3.5" aria-hidden="true" />
                        Android Code
                      </button>
                      <button
                        type="button"
                        disabled={controlsDisabled || !serverOnline}
                        onClick={handleStartAndroidQr}
                        data-testid="confirm-android-qr-button"
                        className="min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 text-xs font-medium rounded-lg bg-[#181824] hover:bg-[#222233] disabled:opacity-50 text-zinc-200 border border-zinc-700/80 transition-colors"
                      >
                        <QrCode className="w-3.5 h-3.5" aria-hidden="true" />
                        Android QR
                      </button>
                    </div>
                    <button
                      type="button"
                      disabled={controlsDisabled}
                      onClick={() => setConfirmAndroidSwitch(false)}
                      className="w-full min-h-[36px] inline-flex items-center justify-center px-3 text-xs font-medium rounded-lg text-zinc-400 hover:text-zinc-200 transition-colors"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={controlsDisabled || !serverOnline}
                    onClick={() => setConfirmAndroidSwitch(true)}
                    data-testid="switch-android-qr-button"
                    className="w-full min-h-[42px] inline-flex items-center justify-center gap-2 px-3 text-xs font-medium rounded-lg bg-[#181824] hover:bg-[#222233] disabled:opacity-50 text-[#C4B5FD] border border-[#8B5CF6]/35 transition-colors"
                  >
                    <KeyRound className="w-3.5 h-3.5" aria-hidden="true" />
                    Switch to Android Mode (for View-Once)
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {/* Saved session present — Reconnect + Refresh only */}
        {!isReallyConnected && !showPairMode && (
          <div className="space-y-3.5" data-testid="reconnect-flow-panel">
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                data-testid="reconnect-button"
                disabled={controlsDisabled || !serverOnline}
                onClick={onReconnect}
                className="min-h-[46px] inline-flex items-center justify-center gap-2 px-4 text-sm font-semibold rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] disabled:opacity-50 text-white transition-colors"
              >
                <RotateCw
                  className={`w-4 h-4 ${busyAction ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                Reconnect
              </button>
              <button
                type="button"
                disabled={controlsDisabled}
                onClick={onRefreshStatus}
                className="min-h-[46px] inline-flex items-center justify-center gap-2 px-4 text-sm font-medium rounded-xl bg-[#181824] hover:bg-[#222233] disabled:opacity-50 text-zinc-200 border border-zinc-700/80 transition-colors"
              >
                <RefreshCw
                  className={`w-4 h-4 text-[#A78BFA] ${busyAction ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                Refresh
              </button>
            </div>
          </div>
        )}

        {/* Pair mode — shown only when unlinked / no active session */}
        {showPairMode && (
          <div className="space-y-4" data-testid="first-time-pair-panel">
            <div className="grid grid-cols-2 gap-1 p-1 rounded-xl phantom-inset">
              <button
                type="button"
                disabled={controlsDisabled}
                onClick={() => setAuthMode('pairing')}
                className={`min-h-[40px] inline-flex items-center justify-center gap-2 text-xs font-medium rounded-lg transition-colors disabled:opacity-50 ${
                  effectiveAuthMode === 'pairing'
                    ? 'bg-[#8B5CF6] text-white font-semibold'
                    : 'text-zinc-400 hover:text-zinc-100'
                }`}
              >
                <KeyRound className="w-3.5 h-3.5" aria-hidden="true" />
                Code
              </button>
              <button
                type="button"
                disabled={controlsDisabled}
                onClick={() => setAuthMode('qr')}
                className={`min-h-[40px] inline-flex items-center justify-center gap-2 text-xs font-medium rounded-lg transition-colors disabled:opacity-50 ${
                  effectiveAuthMode === 'qr'
                    ? 'bg-[#8B5CF6] text-white font-semibold'
                    : 'text-zinc-400 hover:text-zinc-100'
                }`}
              >
                <QrCode className="w-3.5 h-3.5" aria-hidden="true" />
                QR
              </button>
            </div>

            {effectiveAuthMode === 'pairing' ? (
              <form onSubmit={handlePairingSubmit} className="space-y-3.5">
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={controlsDisabled}
                    onClick={() => setPairingProfile('android')}
                    data-testid="pairing-profile-android"
                    className={`min-h-[38px] text-xs font-medium rounded-lg border transition-colors disabled:opacity-50 ${
                      pairingProfile === 'android'
                        ? 'bg-[#8B5CF6]/20 border-[#8B5CF6]/60 text-[#DDD6FE] font-semibold'
                        : 'bg-[#181824]/70 border-white/[0.08] text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    Android Code
                  </button>
                  <button
                    type="button"
                    disabled={controlsDisabled}
                    onClick={() => setPairingProfile('ubuntu')}
                    data-testid="pairing-profile-ubuntu"
                    className={`min-h-[38px] text-xs font-medium rounded-lg border transition-colors disabled:opacity-50 ${
                      pairingProfile === 'ubuntu'
                        ? 'bg-[#8B5CF6]/20 border-[#8B5CF6]/60 text-[#DDD6FE] font-semibold'
                        : 'bg-[#181824]/70 border-white/[0.08] text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    Web Code
                  </button>
                </div>

                {state.pairingCode && (
                  <div className="rounded-xl bg-[#0A0A0F] border border-[#8B5CF6]/45 p-4 flex items-center justify-between gap-3">
                    <span
                      data-testid="wa-pairing-code"
                      className="font-mono text-2xl font-bold tracking-[0.18em] text-[#C4B5FD] tabular-nums"
                    >
                      {state.pairingCode}
                    </span>
                    <button
                      type="button"
                      disabled={accountSuspended}
                      onClick={handleCopyCode}
                      className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 text-xs font-medium rounded-xl bg-[#181824] hover:bg-[#222233] disabled:opacity-50 text-white border border-zinc-700"
                    >
                      {copiedCode ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                          Copy
                        </>
                      )}
                    </button>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={controlsDisabled || !serverOnline}
                  className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 px-4 text-sm font-semibold rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] disabled:opacity-50 text-white transition-colors"
                >
                  <KeyRound className="w-4 h-4" aria-hidden="true" />
                  {busyAction
                    ? 'Getting Code...'
                    : pairingProfile === 'android'
                    ? 'Get Android Code'
                    : 'Get Web Code'}
                </button>
                <p className="text-[11px] text-zinc-400 text-center">
                  Android Code sends a verified pairing code using a WhatsApp-accepted handshake and registers as an Android companion for View-Once. Use Web Code if your phone rejects Android mode.
                </p>
              </form>
            ) : (
              <div className="space-y-3.5">
                {state.qrDataUrl ? (
                  <div className="flex flex-col items-center p-5 rounded-2xl phantom-inset border-[#8B5CF6]/25">
                    <div className="phantom-qr-frame">
                      <img
                        src={state.qrDataUrl}
                        alt="WhatsApp pairing QR code"
                        referrerPolicy="no-referrer"
                        className="w-52 h-52 sm:w-60 sm:h-60 rounded-lg block"
                      />
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-center py-10 px-4 rounded-2xl phantom-inset">
                    <QrCode className="w-8 h-8 text-[#A78BFA]/80" aria-hidden="true" />
                  </div>
                )}
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    disabled={controlsDisabled || !serverOnline}
                    onClick={() => onConnectQr('ubuntu')}
                    className="min-h-[44px] inline-flex items-center justify-center gap-2 text-xs font-medium rounded-xl bg-[#181824] hover:bg-[#222233] text-zinc-200 border border-zinc-700/80 disabled:opacity-50 transition-colors"
                  >
                    <QrCode className="w-3.5 h-3.5" aria-hidden="true" />
                    Web QR
                  </button>
                  <button
                    type="button"
                    disabled={controlsDisabled || !serverOnline}
                    onClick={() => onConnectQr('android')}
                    className="min-h-[44px] inline-flex items-center justify-center gap-2 text-xs font-semibold rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white disabled:opacity-50 transition-colors"
                  >
                    <QrCode className="w-3.5 h-3.5" aria-hidden="true" />
                    Android QR
                  </button>
                </div>
                <p className="text-[11px] text-zinc-400 text-center">
                  Android QR and Android Code both request Android companion mode for View-Once. WhatsApp may still withhold some View-Once keys on linked devices.
                </p>
              </div>
            )}
          </div>
        )}

        {displayError && (
          <p
            role="alert"
            className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-xl px-3.5 py-2.5"
          >
            {displayError}
          </p>
        )}

        {(state.failureCategory ||
          state.disconnectReason ||
          (state.retryAttempts ?? 0) > 0 ||
          state.nextRetryAt ||
          state.lastConnectedAt ||
          state.lastMessageProcessedAt ||
          state.lastRecoveryAt) && (
          <div
            className="rounded-xl bg-[#0A0A0F]/85 border border-white/[0.08] p-3.5 space-y-2"
            data-testid="connection-health-panel"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                Connection Health
              </span>
              {state.failureCategory && !isReallyConnected && (
                <span className="text-[10px] font-mono text-amber-300">
                  {formatFailureCategoryLabel(state.failureCategory)}
                </span>
              )}
            </div>

            {state.disconnectReason && !isReallyConnected && (
              <p className="text-[11px] text-zinc-300 leading-relaxed break-words">
                {state.disconnectReason}
              </p>
            )}

            <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-[11px] font-mono tabular-nums">
              {typeof state.retryAttempts === 'number' && state.retryAttempts > 0 && (
                <div>
                  <span className="text-zinc-500">Retries: </span>
                  <span className="text-zinc-200">{state.retryAttempts}</span>
                </div>
              )}
              {state.nextRetryAt && !isReallyConnected && (
                <div>
                  <span className="text-zinc-500">Next try: </span>
                  <span className="text-amber-300">{formatShortTime(state.nextRetryAt)}</span>
                </div>
              )}
              {state.lastConnectedAt && (
                <div>
                  <span className="text-zinc-500">Last online: </span>
                  <span className="text-zinc-200">{formatShortTime(state.lastConnectedAt)}</span>
                </div>
              )}
              {state.lastRecoveryAt && (
                <div>
                  <span className="text-zinc-500">Last recovery: </span>
                  <span className="text-emerald-300">{formatShortTime(state.lastRecoveryAt)}</span>
                </div>
              )}
              {state.lastMessageProcessedAt && (
                <div className="col-span-2">
                  <span className="text-zinc-500">Last message: </span>
                  <span className="text-zinc-200">
                    {formatShortTime(state.lastMessageProcessedAt)}
                  </span>
                </div>
              )}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
