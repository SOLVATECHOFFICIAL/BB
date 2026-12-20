import { useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  KeyRound,
  Lock,
  QrCode,
  RefreshCw,
  RotateCw,
  Search,
  ShieldCheck,
  WifiOff,
} from 'lucide-react';
import {
  type AppTabId,
  type DeviceProfile,
  type SavedSessionSummary,
  type WhatsAppStateSnapshot,
  formatReadablePhone,
  formatShortTime,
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

function getSessionStatusStyle(status: SavedSessionSummary['status']): {
  label: string;
  textClass: string;
  dotClass: string;
} {
  if (status === 'active') {
    return {
      label: 'Live Now',
      textClass: 'text-emerald-400',
      dotClass: 'bg-emerald-400',
    };
  }
  if (status === 'reconnectable') {
    return {
      label: 'No Code Needed',
      textClass: 'text-[#A78BFA]',
      dotClass: 'bg-[#8B5CF6]',
    };
  }
  if (status === 'unverified') {
    return {
      label: 'Saved Backup',
      textClass: 'text-amber-300',
      dotClass: 'bg-amber-400',
    };
  }
  return {
    label: 'Revoked / Code Needed',
    textClass: 'text-rose-400',
    dotClass: 'bg-rose-400',
  };
}

export function PairTabView({
  state,
  serverOnline,
  busyAction,
  updatingBot,
  updateNotice,
  actionError,
  registeredPhone,
  accountSuspended = false,
  onConnectQr,
  onConnectPairing,
  onReconnect,
  onDiscoverSessions,
  onRestoreSession,
  onRefreshStatus,
  onUpdateBot,
}: PairTabViewProps) {
  const [authMode, setAuthMode] = useState<'pairing' | 'qr'>('pairing');
  const [copiedCode, setCopiedCode] = useState(false);
  const [showDiscoveryPanel, setShowDiscoveryPanel] = useState(false);

  const controlsDisabled = busyAction || accountSuspended;
  const isReallyConnected =
    serverOnline && state.status === 'connected' && state.socketLive;
  const connection = getConnectionSummary(state, serverOnline);
  const displayError = actionError || state.lastError;
  const isUpdating = updatingBot || state.botUpdating;

  const hasValidReconnectableSession =
    !state.removedFromPhone &&
    (Boolean(state.hasSavedSession) ||
      state.savedSessions.some((s) => s.hasValidCreds && s.status !== 'expired'));

  const canShowSavedRecovery =
    !state.removedFromPhone &&
    (Boolean(state.hasEverConnected) ||
      Boolean(state.hasSavedSession) ||
      state.savedSessions.some((s) => s.canReconnectWithoutCode && s.status !== 'expired'));

  // First-time pair (or fresh pair after revocation on WhatsApp Linked Devices)
  // is strictly separated from Reconnect so valid saved sessions are never overwritten.
  const showFirstTimePairing =
    !isReallyConnected &&
    (state.removedFromPhone ||
      !hasValidReconnectableSession ||
      state.status === 'qr' ||
      state.status === 'pairing');

  const handlePairingSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (controlsDisabled || !registeredPhone) return;
    onConnectPairing('ubuntu');
  };

  const handleFindAndReconnect = () => {
    if (controlsDisabled) return;
    setShowDiscoveryPanel(true);
    onDiscoverSessions();
  };

  const handleCopyCode = async () => {
    if (!state.pairingCode) return;
    try {
      await navigator.clipboard.writeText(state.pairingCode);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 1500);
    } catch {
      // Clipboard may be restricted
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
    <div className="max-w-2xl mx-auto space-y-5 phantom-view-enter">
      {/* Header */}
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold tracking-tight text-white">
            {showFirstTimePairing ? 'First-Time WhatsApp Pairing' : 'WhatsApp Connection'}
          </h1>
          <p className={`text-xs font-mono ${statusColor} truncate`}>
            {connection.label}
            {state.waVersion ? ` · WA v${state.waVersion}` : ''}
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

      {/* Permanent Read-Only Registered Phone Identity */}
      <div
        data-testid="permanent-registered-phone"
        className="rounded-xl phantom-panel px-4 py-3 flex items-center justify-between gap-3"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <Lock className="w-4 h-4 text-[#A78BFA] shrink-0" aria-hidden="true" />
          <div className="min-w-0">
            <p className="text-[11px] uppercase tracking-wider text-zinc-400 font-medium">
              Registered Account Phone (Permanent)
            </p>
            <p className="text-sm font-mono text-white tabular-nums truncate">
              {registeredPhone || 'Not registered on account'}
            </p>
          </div>
        </div>
        <span className="text-[10px] font-mono uppercase tracking-wider px-2 py-1 rounded-md bg-[#8B5CF6]/15 border border-[#8B5CF6]/30 text-[#C4B5FD] shrink-0">
          Read-Only
        </span>
      </div>

      {/* Main Connection Card */}
      <section className="rounded-2xl phantom-panel-accent p-5 sm:p-6 space-y-5">
        {!serverOnline && (
          <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 p-3.5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs text-amber-300 font-medium">
              <WifiOff className="w-4 h-4 shrink-0" aria-hidden="true" />
              Server unreachable
            </div>
            <button
              type="button"
              disabled={controlsDisabled}
              onClick={onRefreshStatus}
              className="min-h-[36px] px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-amber-400 hover:bg-amber-300 disabled:opacity-50 text-[#1F1402] transition-colors"
            >
              Wake
            </button>
          </div>
        )}

        {/* Flow 1: Live Connected */}
        {isReallyConnected && state.connectedUser && (
          <div className="space-y-4">
            <div className="rounded-xl bg-emerald-500/[0.08] border border-emerald-500/25 p-4 sm:p-5 flex items-center justify-between gap-4">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-emerald-400 text-xs font-semibold">
                  <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
                  Live
                  {state.lastConnectedAt ? ` · ${formatShortTime(state.lastConnectedAt)}` : ''}
                </div>
                <p className="text-lg font-semibold text-white truncate mt-1">
                  {state.connectedUser.name}
                </p>
                <p className="text-xs font-mono text-zinc-400 tabular-nums">
                  {formatReadablePhone(state.connectedUser.jid)}
                </p>
              </div>
              <div className="text-right font-mono tabular-nums shrink-0">
                <p className="text-white text-xl font-bold">{state.groups.length}</p>
                <p className="text-[11px] text-zinc-400">groups</p>
              </div>
            </div>

            <button
              type="button"
              disabled={controlsDisabled || !serverOnline}
              onClick={onReconnect}
              className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] disabled:opacity-50 text-white transition-colors"
            >
              <RotateCw className="w-3.5 h-3.5" aria-hidden="true" />
              Reconnect Session
            </button>
          </div>
        )}

        {/* Flow 2: Reconnect Existing Valid Session (R2 Restore — No Phone Input / No QR) */}
        {!isReallyConnected && !showFirstTimePairing && (
          <div className="space-y-4" data-testid="reconnect-flow-panel">
            <div className="rounded-xl phantom-inset p-4 space-y-1.5">
              <p className="text-sm font-semibold text-white">
                {state.status === 'connecting'
                  ? 'Reconnecting to WhatsApp...'
                  : 'Saved Session Ready to Reconnect'}
              </p>
              <p className="text-xs text-zinc-400 leading-relaxed">
                Your encrypted WhatsApp credentials are preserved in cloud storage. Tap
                Reconnect to restore your session without entering your phone number or
                scanning a new QR code.
              </p>
            </div>

            <button
              type="button"
              data-testid="reconnect-button"
              disabled={controlsDisabled || !serverOnline}
              onClick={onReconnect}
              className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] disabled:opacity-50 text-white transition-colors"
            >
              <RotateCw
                className={`w-4 h-4 ${busyAction ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              {busyAction ? 'Restoring & Reconnecting...' : 'Reconnect'}
            </button>

            {canShowSavedRecovery && (
              <button
                type="button"
                data-testid="find-reconnect-button"
                disabled={controlsDisabled || state.sessionsDiscovering || !serverOnline}
                onClick={handleFindAndReconnect}
                className="w-full min-h-[42px] inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium rounded-xl phantom-inset hover:border-[#8B5CF6]/45 disabled:opacity-50 text-[#C4B5FD] transition-colors"
              >
                {state.sessionsDiscovering ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Search className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                {state.sessionsDiscovering ? 'Scanning saved links...' : 'Check Saved Backups'}
              </button>
            )}
          </div>
        )}

        {/* Flow 3: First-Time Pairing (New Customers or After Revocation Only) */}
        {showFirstTimePairing && (
          <div className="space-y-4" data-testid="first-time-pair-panel">
            {state.removedFromPhone && (
              <div
                role="alert"
                data-testid="session-revoked-notice"
                className="rounded-xl bg-rose-500/10 border border-rose-500/35 px-4 py-3 flex items-start gap-2.5 text-xs text-rose-100 leading-relaxed"
              >
                <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <p className="font-semibold text-rose-200">
                    Previous Session Cannot Be Restored
                  </p>
                  <p className="text-rose-100/85 mt-0.5">
                    PHANTOM was logged out or removed from WhatsApp Linked Devices. Your
                    account history is preserved — start a fresh pairing below using your
                    permanent registered phone number or QR code.
                  </p>
                </div>
              </div>
            )}

            {/* Auth Mode Segmented Switch */}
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
                Registered Phone Code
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
                QR Code
              </button>
            </div>

            {authMode === 'pairing' ? (
              <form onSubmit={handlePairingSubmit} className="space-y-3.5">
                <div className="rounded-xl phantom-inset p-4 space-y-1.5">
                  <p className="text-xs text-zinc-400">
                    A WhatsApp pairing code will be sent strictly to your permanent
                    registered number:
                  </p>
                  <p className="text-base font-mono font-semibold text-white tabular-nums">
                    {registeredPhone || 'Unavailable — register a phone number first'}
                  </p>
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
                  disabled={controlsDisabled || !serverOnline || !registeredPhone}
                  className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-4 text-xs font-semibold rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] disabled:opacity-50 text-white transition-colors"
                >
                  <KeyRound className="w-4 h-4" aria-hidden="true" />
                  {busyAction ? 'Requesting Pairing Code...' : 'Get Pairing Code'}
                </button>
              </form>
            ) : (
              <div className="space-y-3.5">
                {state.qrDataUrl ? (
                  <div className="flex flex-col items-center gap-3.5 p-5 sm:p-6 rounded-2xl phantom-inset border-[#8B5CF6]/25">
                    <div className="phantom-qr-frame">
                      <img
                        src={state.qrDataUrl}
                        alt="WhatsApp pairing QR code"
                        referrerPolicy="no-referrer"
                        className="w-52 h-52 sm:w-60 sm:h-60 rounded-lg block"
                      />
                    </div>
                    <p className="text-xs text-zinc-300 text-center max-w-xs leading-relaxed">
                      Open WhatsApp → Linked Devices → Link a Device, then scan this code.
                    </p>
                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-center gap-2 py-10 px-4 rounded-2xl phantom-inset text-center">
                    <QrCode className="w-8 h-8 text-[#A78BFA]/80" aria-hidden="true" />
                    <p className="text-xs text-zinc-400">
                      Generate a Web or Android QR code below to link WhatsApp for the first time.
                    </p>
                  </div>
                )}
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    disabled={controlsDisabled || !serverOnline}
                    onClick={() => onConnectQr('ubuntu')}
                    className="min-h-[44px] inline-flex items-center justify-center gap-2 text-xs font-semibold rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white disabled:opacity-50 transition-colors"
                  >
                    <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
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

      {/* Discovered Saved Connections Panel */}
      {canShowSavedRecovery && (showDiscoveryPanel || state.sessionsDiscovering) && (
        <section
          data-testid="saved-sessions-panel"
          className="rounded-2xl phantom-panel p-5 space-y-3.5"
        >
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-white">Saved Connections</h2>
              <p className="text-[11px] font-mono text-zinc-400">
                {state.sessionsDiscovering
                  ? 'Checking WhatsApp for links that work without a code...'
                  : state.lastSessionDiscoveryAt
                  ? `Checked ${formatShortTime(state.lastSessionDiscoveryAt)} · checks 24h backup on connect`
                  : 'Checks which links can reconnect without a code'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowDiscoveryPanel(false)}
              className="text-xs text-zinc-400 hover:text-white px-2.5 py-1.5 rounded-lg"
            >
              Hide
            </button>
          </div>

          {state.lastSessionDiscoveryError && (
            <p className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-xl px-3.5 py-2.5">
              {state.lastSessionDiscoveryError}
            </p>
          )}

          {state.sessionsDiscovering && state.savedSessions.length === 0 && (
            <div className="rounded-xl phantom-inset p-4 text-xs text-zinc-400 flex items-center gap-2">
              <RefreshCw className="w-3.5 h-3.5 animate-spin text-[#A78BFA]" aria-hidden="true" />
              Checking saved WhatsApp links...
            </div>
          )}

          {!state.sessionsDiscovering && state.savedSessions.length === 0 && (
            <div className="rounded-xl phantom-inset p-4 text-xs text-zinc-400">
              No saved WhatsApp links found on this server yet.
            </div>
          )}

          {state.savedSessions.length > 0 && (
            <div className="space-y-2.5">
              {state.savedSessions.map((session) => {
                const badge = getSessionStatusStyle(session.status);
                const canConnect =
                  session.canReconnectWithoutCode && session.status !== 'expired';
                return (
                  <div
                    key={session.id}
                    className="rounded-xl phantom-inset p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${badge.dotClass}`}
                          aria-hidden="true"
                        />
                        <span className="text-sm font-semibold text-white truncate">
                          {session.name}
                        </span>
                        <span className={`text-[11px] font-mono ${badge.textClass}`}>
                          {badge.label}
                        </span>
                        {session.pendingCommandsCount > 0 && (
                          <span className="text-[11px] font-mono text-amber-300">
                            · {session.pendingCommandsCount} pending cmd
                            {session.pendingCommandsCount === 1 ? '' : 's'}
                          </span>
                        )}
                      </div>
                      <p className="text-xs font-mono text-zinc-400 tabular-nums">
                        {session.phone} ·{' '}
                        {session.deviceProfile === 'android'
                          ? 'Android · PHANTOM'
                          : 'Chrome · PHANTOM'}
                      </p>
                      <p className="text-[11px] text-zinc-500">{session.statusDetail}</p>
                    </div>

                    {canConnect && (
                      <button
                        type="button"
                        disabled={controlsDisabled || state.sessionsDiscovering || !serverOnline}
                        onClick={() => onRestoreSession(session.id)}
                        className="min-h-[40px] inline-flex items-center justify-center gap-1.5 px-4 text-xs font-semibold rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] disabled:opacity-50 text-white whitespace-nowrap shrink-0 transition-colors"
                      >
                        <RotateCw className="w-3.5 h-3.5" aria-hidden="true" />
                        {session.status === 'active' ? 'Check Backup' : 'Reconnect'}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Live Update Bar */}
      <section className="rounded-2xl phantom-panel px-5 py-4 space-y-2">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-semibold text-white">Bot Updates</p>
            <p className="text-xs font-mono text-zinc-400 truncate">
              {state.lastBotUpdateAt
                ? `Updated ${formatShortTime(state.lastBotUpdateAt)}`
                : 'Apply updates without reconnecting'}
            </p>
          </div>
          <button
            type="button"
            disabled={isUpdating || accountSuspended || !serverOnline}
            onClick={onUpdateBot}
            className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] disabled:opacity-55 text-white whitespace-nowrap shrink-0 transition-colors"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${isUpdating ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            {isUpdating ? 'Updating...' : 'Update Bot'}
          </button>
        </div>

        {updateNotice && (
          <p
            className={`text-xs font-mono ${
              updateNotice.tone === 'warn' ? 'text-amber-300' : 'text-emerald-400'
            }`}
          >
            {updateNotice.text}
          </p>
        )}
      </section>
    </div>
  );
}
