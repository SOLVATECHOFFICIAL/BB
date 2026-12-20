import { useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  KeyRound,
  QrCode,
  RefreshCw,
  RotateCw,
  Search,
  ShieldCheck,
  WifiOff,
  Wrench,
} from 'lucide-react';
import { sanitizePhoneForPairing } from '../utils/vivParser';
import { ALL_COUNTRIES, detectDefaultCountryIso } from '../utils/countries';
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
  onConnectQr: (deviceProfile: DeviceProfile) => void;
  onConnectPairing: (
    phone: string,
    deviceProfile: DeviceProfile,
    countryCode?: string
  ) => void;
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
      textClass: 'text-emerald-400',
      dotClass: 'bg-emerald-400',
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
    label: 'Code Needed',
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
  onConnectQr,
  onConnectPairing,
  onReconnect,
  onDiscoverSessions,
  onRestoreSession,
  onRefreshStatus,
  onUpdateBot,
}: PairTabViewProps) {
  const [authMode, setAuthMode] = useState<'pairing' | 'qr'>('pairing');
  const [countryIso, setCountryIso] = useState<string>(detectDefaultCountryIso);
  const [phoneInput, setPhoneInput] = useState('');
  const [copiedCode, setCopiedCode] = useState(false);
  const [manualPairView, setManualPairView] = useState(false);
  const [showDiscoveryPanel, setShowDiscoveryPanel] = useState(false);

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
  const connection = getConnectionSummary(state, serverOnline);
  const displayError = actionError || state.lastError;
  const isUpdating = updatingBot || state.botUpdating;

  const canShowSavedRecovery =
    Boolean(state.hasEverConnected) ||
    Boolean(state.hasSavedSession) ||
    state.savedSessions.length > 0;

  const hasReconnectableFallback =
    Boolean(state.hasSavedSession) ||
    state.savedSessions.some((s) => s.hasValidCreds && s.status !== 'expired');

  const showRepairPanel =
    (!isReallyConnected &&
      (!state.hasSavedSession ||
        state.removedFromPhone ||
        state.status === 'qr' ||
        state.status === 'pairing' ||
        manualPairView)) ||
    manualPairView;

  const handlePairingSubmit = (e: FormEvent) => {
    e.preventDefault();
    onConnectPairing(phoneInput, 'ubuntu', selectedCountry.dialCode);
  };

  const handleFindAndReconnect = () => {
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
      : 'text-slate-400';

  return (
    <div className="max-w-2xl mx-auto space-y-5 phantom-view-enter">
      {/* Header */}
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold tracking-tight text-slate-100">
            WhatsApp Pairing
          </h1>
          <p className={`text-xs font-mono ${statusColor} truncate`}>
            {connection.label}
            {state.waVersion ? ` · WA v${state.waVersion}` : ''}
          </p>
        </div>

        <button
          type="button"
          disabled={busyAction}
          onClick={onRefreshStatus}
          className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-xl phantom-panel hover:border-emerald-500/35 disabled:opacity-50 text-slate-200 whitespace-nowrap shrink-0"
        >
          <RefreshCw
            className={`w-3.5 h-3.5 text-emerald-400 ${busyAction ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          Refresh
        </button>
      </div>

      {/* Main Connection Card */}
      <section className="rounded-2xl phantom-panel-glow p-5 sm:p-6 space-y-5">
        {!serverOnline && (
          <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 p-3.5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs text-amber-300 font-medium">
              <WifiOff className="w-4 h-4 shrink-0" aria-hidden="true" />
              Server unreachable
            </div>
            <button
              type="button"
              disabled={busyAction}
              onClick={onRefreshStatus}
              className="min-h-[36px] px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-amber-400 hover:bg-amber-300 text-[#1F1402] transition-colors"
            >
              Wake
            </button>
          </div>
        )}

        {/* Connected View */}
        {isReallyConnected && state.connectedUser && !manualPairView && (
          <div className="space-y-4">
            <div className="rounded-xl bg-emerald-500/[0.08] border border-emerald-500/30 p-4 sm:p-5 flex items-center justify-between gap-4">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-emerald-400 text-xs font-semibold">
                  <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
                  Live
                  {state.lastConnectedAt ? ` · ${formatShortTime(state.lastConnectedAt)}` : ''}
                </div>
                <p className="text-lg font-semibold text-slate-100 truncate mt-1">
                  {state.connectedUser.name}
                </p>
                <p className="text-xs font-mono text-slate-400 tabular-nums">
                  {formatReadablePhone(state.connectedUser.jid)}
                </p>
              </div>
              <div className="text-right font-mono tabular-nums shrink-0">
                <p className="text-slate-100 text-xl font-bold">{state.groups.length}</p>
                <p className="text-[11px] text-slate-400">groups</p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={busyAction || !serverOnline}
                onClick={onReconnect}
                className="min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold rounded-xl bg-[#10161E] hover:bg-[#17212E] disabled:opacity-50 text-slate-100 border border-slate-700/80 transition-colors"
              >
                <RotateCw className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                Reconnect
              </button>
              <button
                type="button"
                disabled={busyAction}
                onClick={() => setManualPairView(true)}
                className="min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium rounded-xl bg-[#10161E] hover:bg-[#17212E] disabled:opacity-50 text-slate-300 border border-slate-800 transition-colors"
              >
                <Wrench className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
                Repair Link
              </button>
            </div>

            {canShowSavedRecovery && (
              <button
                type="button"
                data-testid="find-reconnect-button"
                disabled={state.sessionsDiscovering || !serverOnline}
                onClick={handleFindAndReconnect}
                className="w-full min-h-[42px] inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium rounded-xl phantom-inset hover:border-emerald-500/40 disabled:opacity-50 text-emerald-300 transition-colors"
              >
                <Search
                  className={`w-3.5 h-3.5 ${state.sessionsDiscovering ? 'animate-pulse' : ''}`}
                  aria-hidden="true"
                />
                {state.sessionsDiscovering ? 'Scanning saved links...' : 'Find & Reconnect'}
              </button>
            )}
          </div>
        )}

        {/* Saved Session Disconnected */}
        {!isReallyConnected && !showRepairPanel && (
          <div className="space-y-3.5">
            <p className="text-sm text-slate-300">
              {state.status === 'connecting' ? 'Reconnecting to WhatsApp...' : 'Saved session is ready to reconnect.'}
            </p>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={busyAction || !serverOnline}
                onClick={() => {
                  setManualPairView(false);
                  onReconnect();
                }}
                className="min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-[#022C1D] transition-colors"
              >
                <RotateCw className="w-3.5 h-3.5" aria-hidden="true" />
                Reconnect
              </button>
              <button
                type="button"
                disabled={busyAction}
                onClick={() => setManualPairView(true)}
                className="min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium rounded-xl bg-[#10161E] hover:bg-[#17212E] text-slate-200 border border-slate-700/80 transition-colors"
              >
                <Wrench className="w-3.5 h-3.5" aria-hidden="true" />
                Repair Link
              </button>
            </div>

            {canShowSavedRecovery && (
              <button
                type="button"
                data-testid="find-reconnect-button"
                disabled={state.sessionsDiscovering || !serverOnline}
                onClick={handleFindAndReconnect}
                className="w-full min-h-[42px] inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium rounded-xl phantom-inset hover:border-emerald-500/40 disabled:opacity-50 text-emerald-300 transition-colors"
              >
                <Search
                  className={`w-3.5 h-3.5 ${state.sessionsDiscovering ? 'animate-pulse' : ''}`}
                  aria-hidden="true"
                />
                {state.sessionsDiscovering ? 'Scanning saved links...' : 'Find & Reconnect'}
              </button>
            )}
          </div>
        )}

        {/* Pairing / Repair Flow */}
        {showRepairPanel && (
          <div className="space-y-4">
            {state.removedFromPhone && (
              <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-3.5 py-2.5 flex items-center gap-2 text-xs text-rose-200">
                <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
                Removed on phone — pair again or check saved links.
              </div>
            )}

            {canShowSavedRecovery && (
              <div className="rounded-xl phantom-inset p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="text-slate-300 font-medium">
                    Tapped Repair by mistake?
                  </span>
                  {(state.hasSavedSession || isReallyConnected) && !state.removedFromPhone && (
                    <button
                      type="button"
                      onClick={() => setManualPairView(false)}
                      className="text-slate-400 hover:text-slate-100 font-medium"
                    >
                      Cancel
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {hasReconnectableFallback && (
                    <button
                      type="button"
                      disabled={busyAction || !serverOnline}
                      onClick={() => {
                        setManualPairView(false);
                        onReconnect();
                      }}
                      className="min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 text-xs font-semibold rounded-xl bg-[#10161E] hover:bg-[#17212E] disabled:opacity-50 text-emerald-300 border border-emerald-500/30"
                    >
                      <RotateCw className="w-3.5 h-3.5" aria-hidden="true" />
                      Reconnect
                    </button>
                  )}
                  <button
                    type="button"
                    data-testid="find-reconnect-button"
                    disabled={state.sessionsDiscovering || !serverOnline}
                    onClick={handleFindAndReconnect}
                    className={`min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 text-xs font-semibold rounded-xl bg-emerald-500/12 hover:bg-emerald-500/20 disabled:opacity-50 text-emerald-300 border border-emerald-500/30 ${
                      !hasReconnectableFallback ? 'sm:col-span-2' : ''
                    }`}
                  >
                    <Search
                      className={`w-3.5 h-3.5 ${state.sessionsDiscovering ? 'animate-pulse' : ''}`}
                      aria-hidden="true"
                    />
                    {state.sessionsDiscovering ? 'Scanning...' : 'Find & Reconnect'}
                  </button>
                </div>
              </div>
            )}

            {/* Auth Mode Segmented Switch */}
            <div className="grid grid-cols-2 gap-1 p-1 rounded-xl phantom-inset">
              <button
                type="button"
                onClick={() => setAuthMode('pairing')}
                className={`min-h-[40px] inline-flex items-center justify-center gap-2 text-xs font-medium rounded-lg transition-colors ${
                  authMode === 'pairing'
                    ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 font-semibold'
                    : 'text-slate-400 hover:text-slate-200 border border-transparent'
                }`}
              >
                <KeyRound className="w-3.5 h-3.5" aria-hidden="true" />
                Phone Code
              </button>
              <button
                type="button"
                onClick={() => setAuthMode('qr')}
                className={`min-h-[40px] inline-flex items-center justify-center gap-2 text-xs font-medium rounded-lg transition-colors ${
                  authMode === 'qr'
                    ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 font-semibold'
                    : 'text-slate-400 hover:text-slate-200 border border-transparent'
                }`}
              >
                <QrCode className="w-3.5 h-3.5" aria-hidden="true" />
                QR Code
              </button>
            </div>

            {authMode === 'pairing' ? (
              <form onSubmit={handlePairingSubmit} className="space-y-3.5">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <select
                    id="wa-pairing-country"
                    value={countryIso}
                    onChange={(e) => setCountryIso(e.target.value)}
                    aria-label="Country"
                    className="min-h-[44px] px-3 py-2 text-xs rounded-xl phantom-inset text-slate-100 focus:outline-none focus:border-emerald-500"
                  >
                    {ALL_COUNTRIES.map((country) => (
                      <option key={country.iso} value={country.iso}>
                        {country.name} (+{country.dialCode})
                      </option>
                    ))}
                  </select>
                  <div className="sm:col-span-2 flex items-center gap-2">
                    <span className="min-h-[44px] inline-flex items-center px-3 text-xs font-mono rounded-xl phantom-inset text-emerald-400 tabular-nums shrink-0">
                      +{selectedCountry.dialCode}
                    </span>
                    <input
                      id="wa-pairing-phone"
                      type="tel"
                      inputMode="tel"
                      value={phoneInput}
                      onChange={(e) => setPhoneInput(e.target.value)}
                      placeholder="Phone number"
                      aria-label="Phone number"
                      className="flex-1 min-w-0 min-h-[44px] px-3.5 py-2 text-sm font-mono rounded-xl phantom-inset text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                </div>

                {normalizedPhonePreview && (
                  <p
                    className={`text-xs font-mono ${
                      normalizedPhonePreview.ok ? 'text-emerald-400' : 'text-amber-300'
                    }`}
                  >
                    {normalizedPhonePreview.ok
                      ? `+${normalizedPhonePreview.digits}`
                      : normalizedPhonePreview.error}
                  </p>
                )}

                {state.pairingCode && (
                  <div className="rounded-xl bg-[#04070B] border border-emerald-500/40 shadow-[0_0_24px_rgba(16,185,129,0.12)] p-4 flex items-center justify-between gap-3">
                    <span
                      data-testid="wa-pairing-code"
                      className="font-mono text-2xl font-bold tracking-[0.18em] text-emerald-400 tabular-nums"
                    >
                      {state.pairingCode}
                    </span>
                    <button
                      type="button"
                      onClick={handleCopyCode}
                      className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 text-xs font-medium rounded-xl bg-[#10161E] hover:bg-[#18222F] text-slate-100 border border-slate-700"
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
                  disabled={busyAction || !serverOnline}
                  className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-4 text-xs font-semibold rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-[#022C1D] transition-colors shadow-[0_0_22px_rgba(16,185,129,0.18)]"
                >
                  <KeyRound className="w-4 h-4" aria-hidden="true" />
                  {busyAction ? 'Requesting...' : 'Get Pairing Code'}
                </button>
              </form>
            ) : (
              <div className="space-y-3.5">
                {state.qrDataUrl ? (
                  <div className="flex flex-col items-center gap-3 p-5 rounded-2xl phantom-inset border-emerald-500/25">
                    <img
                      src={state.qrDataUrl}
                      alt="WhatsApp pairing QR code"
                      referrerPolicy="no-referrer"
                      className="w-52 h-52 sm:w-56 sm:h-56 rounded-xl bg-white p-2.5 shadow-[0_0_30px_rgba(16,185,129,0.18)]"
                    />
                    <p className="text-xs text-slate-400 text-center">
                      Open WhatsApp → Linked Devices → Link a Device, then scan this code.
                    </p>
                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-center gap-2 py-10 px-4 rounded-2xl phantom-inset text-center">
                    <QrCode className="w-8 h-8 text-emerald-400/75" aria-hidden="true" />
                    <p className="text-xs text-slate-400">
                      Generate a Web or Android QR code below to link WhatsApp.
                    </p>
                  </div>
                )}
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    disabled={busyAction || !serverOnline}
                    onClick={() => onConnectQr('ubuntu')}
                    className="min-h-[44px] inline-flex items-center justify-center gap-2 text-xs font-semibold rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#022C1D] disabled:opacity-50 transition-colors"
                  >
                    <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                    Web QR
                  </button>
                  <button
                    type="button"
                    disabled={busyAction || !serverOnline}
                    onClick={() => onConnectQr('android')}
                    className="min-h-[44px] inline-flex items-center justify-center gap-2 text-xs font-medium rounded-xl bg-[#10161E] hover:bg-[#17212E] text-slate-200 border border-slate-700/80 disabled:opacity-50 transition-colors"
                  >
                    <QrCode className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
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
              <h2 className="text-sm font-semibold text-slate-100">Saved Connections</h2>
              <p className="text-[11px] font-mono text-slate-400">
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
              className="text-xs text-slate-400 hover:text-slate-100 px-2.5 py-1.5 rounded-lg"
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
            <div className="rounded-xl phantom-inset p-4 text-xs text-slate-400 flex items-center gap-2">
              <RefreshCw className="w-3.5 h-3.5 animate-spin text-emerald-400" aria-hidden="true" />
              Checking saved WhatsApp links...
            </div>
          )}

          {!state.sessionsDiscovering && state.savedSessions.length === 0 && (
            <div className="rounded-xl phantom-inset p-4 text-xs text-slate-400">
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
                        <span className="text-sm font-semibold text-slate-100 truncate">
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
                      <p className="text-xs font-mono text-slate-400 tabular-nums">
                        {session.phone} ·{' '}
                        {session.deviceProfile === 'android'
                          ? 'Android · PHANTOM'
                          : 'Chrome · PHANTOM'}
                      </p>
                      <p className="text-[11px] text-slate-500">{session.statusDetail}</p>
                    </div>

                    {canConnect && (
                      <button
                        type="button"
                        disabled={busyAction || state.sessionsDiscovering || !serverOnline}
                        onClick={() => {
                          setManualPairView(false);
                          onRestoreSession(session.id);
                        }}
                        className="min-h-[40px] inline-flex items-center justify-center gap-1.5 px-4 text-xs font-semibold rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-[#022C1D] whitespace-nowrap shrink-0"
                      >
                        <RotateCw className="w-3.5 h-3.5" aria-hidden="true" />
                        {session.status === 'active' ? 'Check Backup' : 'Connect'}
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
            <p className="text-sm font-semibold text-slate-100">Bot Updates</p>
            <p className="text-xs font-mono text-slate-400 truncate">
              {state.lastBotUpdateAt
                ? `Updated ${formatShortTime(state.lastBotUpdateAt)}`
                : 'Apply updates without reconnecting'}
            </p>
          </div>
          <button
            type="button"
            disabled={isUpdating || !serverOnline}
            onClick={onUpdateBot}
            className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-55 text-[#022C1D] whitespace-nowrap shrink-0"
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
