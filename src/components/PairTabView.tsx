import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  Bot,
  Check,
  ChevronRight,
  Copy,
  CreditCard,
  Eye,
  KeyRound,
  RefreshCw,
  RotateCw,
  Shield,
  ShieldCheck,
  Users,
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
import { showErrorPopup } from '../utils/errorPopup';
import { playSound } from '../utils/soundEngine';
import { CommunityGroupBanner } from './CommunityGroupBanner';
import { PageRefChip } from './PageRefChip';
import { VideoGuideChip } from './VideoGuideChip';

interface PairTabViewProps {
  state: WhatsAppStateSnapshot;
  serverOnline: boolean;
  busyAction: boolean;
  updatingBot: boolean;
  updateNotice: { tone: 'ok' | 'warn'; text: string } | null;
  actionError: string | null;
  registeredPhone?: string | null;
  accountSuspended?: boolean;
  hasLocalSessionBackup?: boolean;
  localVaultSavedAt?: string | null;
  restoringSessionBackup?: boolean;
  autoReconnectPaused?: boolean;
  licenceActive?: boolean;
  onConnectQr: (deviceProfile: DeviceProfile, options?: { forceFresh?: boolean }) => void;
  onConnectPairing: (deviceProfile: DeviceProfile, options?: { forceFresh?: boolean }) => void;
  onReconnect: () => void;
  onDiscoverSessions: () => void;
  onRestoreSession: (sessionId: string) => void;
  onRefreshStatus: () => void;
  onUpdateBot: () => void;
  onNavigateTab: (tab: AppTabId) => void;
  onToggleVivAutoSend?: (enabled: boolean) => void;
  onSkipCommunityJoin?: () => void;
}

export function PairTabView({
  state,
  serverOnline,
  busyAction,
  actionError,
  registeredPhone = null,
  accountSuspended = false,
  hasLocalSessionBackup = false,
  localVaultSavedAt = null,
  restoringSessionBackup = false,
  autoReconnectPaused = false,
  licenceActive = true,
  onConnectPairing,
  onReconnect,
  onRefreshStatus,
  onNavigateTab,
  onSkipCommunityJoin,
}: PairTabViewProps) {
  const [copiedCode, setCopiedCode] = useState(false);

  const controlsDisabled = busyAction || accountSuspended || !licenceActive;
  const isReallyConnected =
    serverOnline && state.status === 'connected' && state.socketLive;
  const connection = getConnectionSummary(state, serverOnline);
  const lastPoppedErrorRef = useRef<string | null>(null);

  useEffect(() => {
    if (!state.lastError) {
      lastPoppedErrorRef.current = null;
      return;
    }
    const isTransientLiveNoise =
      isReallyConnected &&
      /timed out waiting for response to query|rate-overlimit|temporarily rate-limited/i.test(
        state.lastError
      );
    if (isTransientLiveNoise) {
      return;
    }
    if (lastPoppedErrorRef.current !== state.lastError) {
      lastPoppedErrorRef.current = state.lastError;
      const friendlyMessage = /rate-overlimit/i.test(state.lastError)
        ? 'WhatsApp temporarily slowed down requests (rate limit). Wait a minute and try again.'
        : state.lastError;
      showErrorPopup(friendlyMessage, 'WhatsApp Connection Error');
    }
  }, [state.lastError, isReallyConnected]);

  const isConfirmedPhoneUnlink =
    state.failureCategory === 'auth_revoked' &&
    Boolean(state.removedFromPhone);

  const hasValidReconnectableSession =
    !isConfirmedPhoneUnlink &&
    (Boolean(state.hasSavedSession) ||
      Boolean(state.hasEverConnected) ||
      Boolean(hasLocalSessionBackup) ||
      state.savedSessions.some((s) => s.hasValidCreds && s.status !== 'expired'));

  const isStorageTimeoutError = Boolean(
    actionError &&
      /MongoNetworkTimeoutError|MongoServerSelectionError|STORAGE_TIMEOUT|MONGODB_TIMEOUT|Cloud storage.*timed out|timed out while checking your saved backup/i.test(
        actionError
      )
  );

  // Never show Pair when Railway/server is offline or restoring saved session keys!
  // For old users with a saved session, ONLY switch automatically to Pairing Code
  // when WhatsApp genuinely confirmed the device was unlinked from their phone.
  const showPairMode =
    serverOnline &&
    !restoringSessionBackup &&
    !isReallyConnected &&
    (isConfirmedPhoneUnlink ||
      !hasValidReconnectableSession ||
      state.status === 'qr' ||
      state.status === 'pairing');

  const handlePairingSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (controlsDisabled || !serverOnline) return;
    playSound('connecting');
    // Universal Chrome companion profile works on WhatsApp Business, regular WhatsApp, Android, and iPhone.
    // Browsers.android('Chrome') sends PlatformType.ANDROID_PHONE which WhatsApp Business rejects with
    // "Use the same app on both devices".
    if (autoReconnectPaused || isStorageTimeoutError) {
      onConnectPairing('ubuntu', { forceFresh: true });
      return;
    }
    onConnectPairing('ubuntu');
  };

  const handleCopyCode = async () => {
    if (!state.pairingCode) return;
    try {
      await navigator.clipboard.writeText(state.pairingCode);
      playSound('connecting');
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

  const autoReplyCount = state.autoReplyConfig?.rules?.filter((r) => r.enabled).length ?? 0;
  const quickTools: Array<{
    id: AppTabId;
    title: string;
    subtitle: string;
    stat: string;
    icon: typeof Bot;
    accent: string;
    borderHover: string;
  }> = [
    {
      id: 'automation',
      title: 'Controls & Switches',
      subtitle: 'All universal switches: View-Once, Status, Channels, Groups & Anti',
      stat:
        state.statusAutomationConfig?.autoViewEnabled &&
        state.statusAutomationConfig?.autoLikeEnabled
          ? 'View + Like ON'
          : state.statusAutomationConfig?.autoViewEnabled
          ? 'Auto-View ON'
          : 'Open Controls',
      icon: Bot,
      accent: 'bg-[#8B5CF6]/15 text-[#A78BFA]',
      borderHover: 'hover:border-[#8B5CF6]/55',
    },
    {
      id: 'autoreply',
      title: 'Auto-Reply Rules',
      subtitle: 'Manage reply rules, matching logic, and test simulator',
      stat:
        autoReplyCount > 0
          ? `${autoReplyCount} rule${autoReplyCount === 1 ? '' : 's'} ON`
          : 'Tap to configure',
      icon: Shield,
      accent: 'bg-sky-500/15 text-sky-400',
      borderHover: 'hover:border-sky-500/50',
    },
    {
      id: 'vault',
      title: 'View-Once Vault',
      subtitle: 'Saved View-Once photos, videos, and event log',
      stat:
        state.decryptedMedia.length > 0
          ? `${state.decryptedMedia.length} saved`
          : 'No items yet',
      icon: Eye,
      accent: 'bg-amber-500/15 text-amber-400',
      borderHover: 'hover:border-amber-500/50',
    },
    {
      id: 'subscription',
      title: 'Plans & Licence',
      subtitle: 'Check remaining time, renew, or redeem a code',
      stat: 'Manage access',
      icon: CreditCard,
      accent: 'bg-emerald-500/15 text-emerald-400',
      borderHover: 'hover:border-emerald-500/50',
    },
  ];

  return (
    <div className="max-w-[1520px] mx-auto space-y-6 phantom-view-enter">
      {/* Header */}
      <div className="sticky top-[var(--phantom-sticky-top,56px)] lg:top-[var(--phantom-sticky-top-lg,64px)] z-20 w-full max-w-full min-w-0 pt-2 pb-2 bg-[#09090F]/95 backdrop-blur-md border-b border-white/[0.06] flex items-start sm:items-center justify-between gap-2.5">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-white">
              {showPairMode ? 'Pair & Quick Controls' : 'Connection & Quick Controls'}
            </h1>
            <PageRefChip tab="pair" refTag="pair_page" label="Link" className="!min-h-[26px] !py-0.5 !px-2 !text-[10px]" />
            <VideoGuideChip placement="pair" />
          </div>
          <p className={`text-xs sm:text-[13px] font-mono ${statusColor} truncate mt-0.5`}>
            {connection.label}
          </p>
        </div>

        <button
          type="button"
          disabled={controlsDisabled}
          onClick={onRefreshStatus}
          className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-xl phantom-panel hover:border-[#8B5CF6]/45 disabled:opacity-50 text-zinc-200 whitespace-nowrap shrink-0 transition-colors"
        >
          <RefreshCw
            className={`w-3.5 h-3.5 text-[#A78BFA] ${busyAction ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          Refresh
        </button>
      </div>

      <CommunityGroupBanner
        connected={connection.tone === 'connected'}
        status={state.communityGroupStatus}
        onSkip={onSkipCommunityJoin}
      />

      {/* Stretched 2-Column Laptop Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 lg:gap-6 items-start">
      {/* Main Card */}
      <section className="lg:col-span-5 rounded-2xl phantom-panel-accent p-5 sm:p-6 space-y-4">
        {!serverOnline && (
          <div
            data-testid="server-paused-panel"
            className="rounded-xl bg-amber-500/10 border border-amber-500/30 p-4 space-y-3"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5 min-w-0">
                <WifiOff className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" aria-hidden="true" />
                <div className="min-w-0">
                  <p className="text-xs sm:text-sm font-semibold text-amber-200">
                    Service Temporarily Unavailable
                  </p>
                  <p className="text-[11px] text-amber-100/80 mt-1 leading-relaxed">
                    {hasValidReconnectableSession
                      ? 'Pairing is paused while the service restarts. Your session and settings are safely preserved and will reconnect automatically once service resumes — or select Reconnect anytime.'
                      : 'Pairing requires an active service connection. Waiting for service to resume automatically — select Reconnect anytime to check again.'}
                  </p>
                  {localVaultSavedAt && (
                    <p className="text-[10px] font-mono text-amber-200/75 mt-1.5">
                      Session keys saved: {formatShortTime(localVaultSavedAt)}
                    </p>
                  )}
                </div>
              </div>
              {!licenceActive ? (
                <button
                  type="button"
                  data-testid="reconnect-locked-renew-button"
                  onClick={() => onNavigateTab('subscription')}
                  className="min-h-[36px] inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-amber-500 hover:bg-amber-400 text-[#1F1402] transition-colors shrink-0"
                >
                  Renew / Get Licence
                </button>
              ) : (
                <button
                  type="button"
                  data-testid="server-down-reconnect-button"
                  disabled={controlsDisabled}
                  onClick={onReconnect}
                  className="min-h-[36px] inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-amber-400 hover:bg-amber-300 disabled:opacity-50 text-[#1F1402] transition-colors shrink-0"
                >
                  <RotateCw
                    className={`w-3.5 h-3.5 ${busyAction ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  Reconnect
                </button>
              )}
            </div>
          </div>
        )}

        {serverOnline && restoringSessionBackup && licenceActive && (
          <div
            data-testid="restoring-session-panel"
            className="rounded-xl bg-[#8B5CF6]/10 border border-[#8B5CF6]/35 p-4 flex items-center gap-3"
          >
            <RefreshCw className="w-4 h-4 text-[#C4B5FD] animate-spin shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <p className="text-xs sm:text-sm font-semibold text-white">
                Restoring Session Keys &amp; Reconnecting...
              </p>
              <p className="text-[11px] text-zinc-300 mt-0.5 leading-relaxed">
                Handing your saved WhatsApp session back to the server so your bot resumes without pairing again.
              </p>
            </div>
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
                  Linked via universal pairing code (WhatsApp &amp; WhatsApp Business)
                </p>
              </div>
              <div className="text-right font-mono tabular-nums shrink-0">
                <span className="text-white text-lg font-bold">{state.groups.length}</span>
                <span className="text-[11px] text-zinc-400 ml-1.5">groups</span>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              {!licenceActive ? (
                <button
                  type="button"
                  data-testid="reconnect-locked-renew-button"
                  onClick={() => onNavigateTab('subscription')}
                  className="min-h-[44px] inline-flex items-center justify-center gap-2 px-3 text-xs font-semibold rounded-xl bg-amber-500 hover:bg-amber-400 text-[#1F1402] transition-colors"
                >
                  Renew / Get Licence
                </button>
              ) : (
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
              )}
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

        {/* Saved session present — automatic background recovery + manual controls */}
        {serverOnline && !restoringSessionBackup && !isReallyConnected && !showPairMode && (
          <div className="space-y-3.5" data-testid="reconnect-flow-panel">
            {!licenceActive ? (
              <div className="rounded-xl bg-amber-500/10 border border-amber-500/35 p-3.5 flex items-start gap-2.5">
                <CreditCard className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" aria-hidden="true" />
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-amber-100">
                    Licence required to reconnect
                  </p>
                  <p className="text-[11px] text-amber-100/80 mt-0.5 leading-relaxed">
                    Your WhatsApp session is safely saved — renew or redeem a licence code and your bot will reconnect automatically in the background even when your phone is off.
                  </p>
                </div>
              </div>
            ) : (
              <div className="rounded-xl bg-[#8B5CF6]/10 border border-[#8B5CF6]/30 p-3.5 flex items-start gap-2.5">
                <RefreshCw className="w-4 h-4 text-[#C4B5FD] animate-spin shrink-0 mt-0.5" aria-hidden="true" />
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-white">
                    Reconnecting your saved session automatically
                  </p>
                  <p className="text-[11px] text-zinc-300 mt-0.5 leading-relaxed">
                    No need to pair again — PHANTOM is restoring your saved WhatsApp link in the background.
                  </p>
                </div>
              </div>
            )}
            <div className="grid grid-cols-2 gap-2.5">
              {!licenceActive ? (
                <button
                  type="button"
                  data-testid="reconnect-locked-renew-button"
                  onClick={() => onNavigateTab('subscription')}
                  className="min-h-[46px] inline-flex items-center justify-center gap-2 px-3 text-xs sm:text-sm font-semibold rounded-xl bg-amber-500 hover:bg-amber-400 text-[#1F1402] transition-colors"
                >
                  Renew / Get Licence
                </button>
              ) : (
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
              )}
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
            {isStorageTimeoutError && (
              <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 p-3.5 space-y-2.5">
                <p className="text-[11px] text-amber-100 leading-relaxed">
                  Backup sync timed out while restoring your saved session. You can retry reconnecting above, or generate a new pairing code to link fresh.
                </p>
                <button
                  type="button"
                  data-testid="force-fresh-pairing-button"
                  disabled={controlsDisabled || !serverOnline}
                  onClick={() => onConnectPairing('ubuntu', { forceFresh: true })}
                  className="w-full min-h-[40px] inline-flex items-center justify-center gap-2 px-3.5 text-xs font-semibold rounded-lg bg-amber-400 hover:bg-amber-300 disabled:opacity-50 text-[#1F1402] transition-colors"
                >
                  <KeyRound className="w-3.5 h-3.5" aria-hidden="true" />
                  {busyAction ? 'Getting Code...' : 'Generate New Pairing Code'}
                </button>
              </div>
            )}
          </div>
        )}

        {/* Pair mode — single universal pairing code flow (no QR clutter) */}
        {showPairMode && (
          <div className="space-y-4" data-testid="first-time-pair-panel">
            {isConfirmedPhoneUnlink && !state.pairingCode && (
              <div
                data-testid="whatsapp-unlinked-banner"
                className="rounded-xl bg-rose-500/10 border border-rose-500/35 px-3.5 py-2.5 text-[11px] text-rose-100 leading-relaxed"
              >
                <strong className="text-rose-200">You unlinked your WhatsApp.</strong>{' '}
                Your phone removed this device from Linked Devices, so we can&apos;t reconnect automatically. Get a pairing code below to link your WhatsApp again.
              </div>
            )}
            {(autoReconnectPaused || isStorageTimeoutError) && !isConfirmedPhoneUnlink && !state.pairingCode && (
              <div
                data-testid="auto-reconnect-paused-banner"
                className="rounded-xl bg-amber-500/10 border border-amber-500/30 px-3.5 py-2.5 text-[11px] text-amber-100 leading-relaxed"
              >
                <strong className="text-amber-200">Could not reach your saved session.</strong>{' '}
                Tap <strong className="text-white">Get Pairing Code</strong> below if you want to link fresh right now — your bot settings stay safe.
              </div>
            )}
            <form onSubmit={handlePairingSubmit} className="space-y-3.5">
              {registeredPhone && (
                <div className="rounded-xl bg-[#0A0A0F]/80 border border-zinc-800 px-3.5 py-2.5 flex items-center justify-between gap-2">
                  <span className="text-[11px] text-zinc-400">Linking number</span>
                  <span
                    data-testid="pairing-registered-phone"
                    className="font-mono text-xs font-semibold text-zinc-100 tabular-nums"
                  >
                    {registeredPhone}
                  </span>
                </div>
              )}
              {state.pairingCode && (
                <div className="rounded-xl bg-[#0A0A0F] border border-[#8B5CF6]/45 p-3.5 sm:p-4 flex flex-wrap items-center justify-between gap-3">
                  <span
                    data-testid="wa-pairing-code"
                    className="font-mono text-xl min-[380px]:text-2xl font-bold tracking-[0.12em] sm:tracking-[0.18em] text-[#C4B5FD] tabular-nums break-all"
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
                data-testid="get-pairing-code-button"
                disabled={controlsDisabled || !serverOnline}
                className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 px-4 text-sm font-semibold rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] disabled:opacity-50 text-white transition-colors"
              >
                <KeyRound className="w-4 h-4" aria-hidden="true" />
                {busyAction ? 'Getting Code...' : 'Get Pairing Code'}
              </button>
              {!licenceActive ? (
                <button
                  type="button"
                  data-testid="reconnect-locked-renew-button"
                  onClick={() => onNavigateTab('subscription')}
                  className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-4 text-sm font-semibold rounded-xl bg-amber-500 hover:bg-amber-400 text-[#1F1402] transition-colors"
                >
                  Renew / Get Licence to Reconnect
                </button>
              ) : (
                <button
                  type="button"
                  data-testid="reconnect-button"
                  disabled={controlsDisabled || !serverOnline}
                  onClick={onReconnect}
                  className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-4 text-sm font-semibold rounded-xl bg-[#181824] hover:bg-[#222233] disabled:opacity-50 text-[#C4B5FD] border border-[#8B5CF6]/40 transition-colors"
                >
                  <RotateCw
                    className={`w-4 h-4 ${busyAction ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  {busyAction ? 'Reconnecting...' : 'Reconnect Saved Session'}
                </button>
              )}
              {isStorageTimeoutError && (
                <button
                  type="button"
                  data-testid="force-fresh-pairing-button"
                  disabled={controlsDisabled || !serverOnline}
                  onClick={() => onConnectPairing('ubuntu', { forceFresh: true })}
                  className="w-full min-h-[42px] inline-flex items-center justify-center gap-2 px-4 text-xs font-semibold rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-50 text-[#1F1402] transition-colors"
                >
                  <KeyRound className="w-3.5 h-3.5" aria-hidden="true" />
                  {busyAction ? 'Getting Code...' : 'Generate New Pairing Code Anyway'}
                </button>
              )}
              <p className="text-[11px] text-zinc-400 text-center leading-relaxed">
                Already linked before? PHANTOM tries to reconnect automatically in the background — or tap <strong className="text-zinc-200">Reconnect Saved Session</strong> above to restore from backup right now.
              </p>
              <p className="text-[11px] text-zinc-400 text-center leading-relaxed">
                Works with WhatsApp and WhatsApp Business on both Android and iPhone. Open Linked devices &gt; Link a device &gt; Link with phone number instead, then enter your 8-character code.
              </p>
              <p className="text-[11px] text-amber-200/90 bg-amber-500/10 border border-amber-500/25 rounded-xl px-3 py-2 leading-relaxed">
                <strong>Getting &ldquo;Couldn&rsquo;t link device&rdquo;?</strong> Make sure the linking number shown above matches your WhatsApp account (no wrong digit or extra 0), wait for a fresh code by tapping <em>Get Pairing Code</em> again, and enter it immediately before it expires. If your saved number has a mistake, contact the admin to change it.
              </p>
            </form>
          </div>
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

      {/* Right Column: Instant 1-Click Access to the 4 Core Bot Tools */}
      <section className="lg:col-span-7 space-y-3.5">
        <div className="flex items-center justify-between gap-2 px-0.5">
          <div>
            <h2 className="text-sm font-semibold text-zinc-100">Quick Bot Controls</h2>
            <p className="text-xs text-zinc-400">
              Jump straight to Auto-Reply, Security, Vault, or Plans without digging in Settings.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigateTab('groups')}
            className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#141420] hover:bg-[#1E1E30] border border-zinc-800 text-xs font-medium text-zinc-200 transition-colors shrink-0"
          >
            <Users className="w-3.5 h-3.5 text-[#A78BFA]" aria-hidden="true" />
            Groups ({state.groups.length})
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          {quickTools.map((tool) => {
            const Icon = tool.icon;
            return (
              <button
                key={tool.id}
                type="button"
                data-testid={`quick-tool-${tool.id}`}
                onClick={() => onNavigateTab(tool.id)}
                className={`group text-left rounded-2xl border border-zinc-800/90 bg-[#11111A] hover:bg-[#171526] ${tool.borderHover} p-4 sm:p-5 transition-all hover:-translate-y-0.5 flex flex-col justify-between gap-4 cursor-pointer`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div
                    className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 ${tool.accent}`}
                  >
                    <Icon className="w-5 h-5" aria-hidden="true" />
                  </div>
                  <ChevronRight className="w-4 h-4 text-zinc-500 group-hover:text-zinc-100 group-hover:translate-x-0.5 transition shrink-0" />
                </div>
                <div className="space-y-1">
                  <p className="text-[15px] font-semibold text-zinc-100 group-hover:text-white leading-tight">
                    {tool.title}
                  </p>
                  <p className="text-[12.5px] text-zinc-400 leading-snug">
                    {tool.subtitle}
                  </p>
                  <p className="text-[11px] font-mono text-[#C4B5FD] pt-1">{tool.stat}</p>
                </div>
              </button>
            );
          })}
        </div>

        <div className="rounded-2xl border border-zinc-800/80 bg-[#0F0F18] px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-zinc-400">
          <span>
            <strong className="text-zinc-200">Always-on bot:</strong> Signing out of this browser never stops your WhatsApp bot. It only stops if your licence expires, your account is suspended, or you unlink it from WhatsApp.
          </span>
        </div>
      </section>
      </div>
    </div>
  );
}
