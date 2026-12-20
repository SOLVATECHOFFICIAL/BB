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
  getConnectionSummary,
} from '../types/whatsapp';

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
  const [copiedCode, setCopiedCode] = useState(false);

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

  const handlePairingSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (controlsDisabled) return;
    onConnectPairing('ubuntu');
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
            {isReallyConnected
              ? 'Connected'
              : showPairMode
              ? state.removedFromPhone
                ? 'Disconnected'
                : 'Not paired'
              : state.status === 'connecting'
              ? 'Reconnecting...'
              : 'Disconnected'}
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
              <div className="flex items-center gap-2.5 text-emerald-400 font-semibold text-sm">
                <ShieldCheck className="w-5 h-5 shrink-0" aria-hidden="true" />
                Connected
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
                  authMode === 'pairing'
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
                  authMode === 'qr'
                    ? 'bg-[#8B5CF6] text-white font-semibold'
                    : 'text-zinc-400 hover:text-zinc-100'
                }`}
              >
                <QrCode className="w-3.5 h-3.5" aria-hidden="true" />
                QR
              </button>
            </div>

            {authMode === 'pairing' ? (
              <form onSubmit={handlePairingSubmit} className="space-y-3.5">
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
                  {busyAction ? 'Getting Code...' : 'Get Code'}
                </button>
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
                    className="min-h-[44px] inline-flex items-center justify-center gap-2 text-xs font-semibold rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white disabled:opacity-50 transition-colors"
                  >
                    <QrCode className="w-3.5 h-3.5" aria-hidden="true" />
                    Web QR
                  </button>
                  <button
                    type="button"
                    disabled={controlsDisabled || !serverOnline}
                    onClick={() => onConnectQr('android')}
                    className="min-h-[44px] inline-flex items-center justify-center gap-2 text-xs font-medium rounded-xl bg-[#181824] hover:bg-[#222233] text-zinc-200 border border-zinc-700/80 disabled:opacity-50 transition-colors"
                  >
                    <QrCode className="w-3.5 h-3.5 text-[#A78BFA]" aria-hidden="true" />
                    Android QR
                  </button>
                </div>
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
      </section>
    </div>
  );
}
