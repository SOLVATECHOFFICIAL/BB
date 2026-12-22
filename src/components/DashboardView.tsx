import {
  ArrowUpRight,
  Eye,
  FolderLock,
  Link2,
  RefreshCw,
  Shield,
  ShieldCheck,
  SlidersHorizontal,
  Users,
  WifiOff,
} from 'lucide-react';
import {
  type AppTabId,
  type WhatsAppStateSnapshot,
  formatReadablePhone,
  formatShortTime,
  getConnectionSummary,
} from '../types/whatsapp';
import { PhantomLogo } from './PhantomBrand';
import { SeasonalBanner } from './SeasonalOverlay';
import { CommunityGroupBanner } from './CommunityGroupBanner';
import { useSeason } from '../context/SeasonContext';

interface DashboardViewProps {
  state: WhatsAppStateSnapshot;
  serverOnline: boolean;
  updatingBot: boolean;
  updateNotice: { tone: 'ok' | 'warn'; text: string } | null;
  onRefreshStatus: () => void;
  onUpdateBot: () => void;
  onNavigateTab: (tab: AppTabId) => void;
  onToggleVivAutoSend?: (enabled: boolean) => void;
  onSkipCommunityJoin?: () => void;
}

export function DashboardView({
  state,
  serverOnline,
  updatingBot,
  updateNotice,
  onRefreshStatus,
  onUpdateBot,
  onNavigateTab,
  onToggleVivAutoSend,
  onSkipCommunityJoin,
}: DashboardViewProps) {
  const vivAutoSendEnabled = state.vivAutoSendToDm !== false;
  const connection = getConnectionSummary(state, serverOnline);
  const isConnected =
    serverOnline && state.status === 'connected' && state.socketLive;
  const isUpdating = updatingBot || state.botUpdating;

  const activeSecurityGroups = state.groups.filter((g) => {
    const sec = state.groupSecurityConfig.groups[g.jid];
    return (
      Boolean(state.antiDeleteConfig.groups[g.jid]) ||
      Boolean(state.antiEditConfig.groups[g.jid]) ||
      Boolean(sec?.antiLinkEnabled) ||
      Boolean(sec?.antiSpamEnabled) ||
      Boolean(sec?.antiBotEnabled) ||
      Boolean(sec?.antiStatusEnabled)
    );
  }).length;

  const activeGroups = state.groups.filter((g) => {
    const sec = state.groupSecurityConfig.groups[g.jid];
    return (
      Boolean(state.autoReactConfig.groups[g.jid]?.enabled) ||
      Boolean(state.antiDeleteConfig.groups[g.jid]) ||
      Boolean(state.antiEditConfig.groups[g.jid]) ||
      Boolean(state.groupGreetingsConfig.groups[g.jid]?.enabled) ||
      Boolean(sec?.antiLinkEnabled) ||
      Boolean(sec?.antiSpamEnabled) ||
      Boolean(sec?.antiBotEnabled) ||
      Boolean(sec?.antiStatusEnabled)
    );
  }).length;

  const activeRules = state.autoReplyConfig.rules.filter((r) => r.enabled).length;
  const queuedSchedules = state.scheduledStatuses.filter(
    (s) => s.status === 'pending' || s.status === 'awaiting_time'
  ).length;

  const statusToneClass =
    connection.tone === 'connected'
      ? 'text-emerald-400'
      : connection.tone === 'error'
      ? 'text-rose-400'
      : connection.tone === 'pending'
      ? 'text-amber-300'
      : 'text-zinc-400';

  const modules: Array<{
    id: AppTabId;
    title: string;
    detail: string;
    icon: typeof Link2;
  }> = [
    {
      id: 'pair',
      title: 'WhatsApp Pairing',
      detail: isConnected
        ? 'Connected and ready to manage recovery links.'
        : 'Link WhatsApp with a phone code or QR code.',
      icon: Link2,
    },
    {
      id: 'groups',
      title: 'Groups',
      detail: `${state.groups.length} groups loaded · ${activeGroups} configured.`,
      icon: Users,
    },
    {
      id: 'automation',
      title: 'Automation',
      detail: `${activeRules} active reply rules · ${queuedSchedules} scheduled posts.`,
      icon: SlidersHorizontal,
    },
    {
      id: 'security',
      title: 'Security & Protections',
      detail: `${activeSecurityGroups} groups protected · Anti-Link, Spam, Bot, Delete & Edit.`,
      icon: Shield,
    },
    {
      id: 'vault',
      title: 'View-Once Vault',
      detail: `${state.decryptedMedia.length} saved items · ${state.vivLogs.length} events logged.`,
      icon: FolderLock,
    },
  ];

  const season = useSeason();

  return (
    <div className="space-y-6 phantom-view-enter">
      <SeasonalBanner
        enabled={season.enabled}
        config={season.activeUpdate}
        onAction={() => onNavigateTab('subscription')}
        actionLabel="View Plans"
      />
      <CommunityGroupBanner
        connected={connection.tone === 'connected'}
        status={state.communityGroupStatus}
        onSkip={onSkipCommunityJoin}
      />
      {/* Auto-Capture View-Once Switch (directly above Pairing) */}
      <section
        data-testid="viv-auto-send-card"
        className="rounded-2xl phantom-panel p-4 sm:p-5 flex items-center justify-between gap-4 border border-[#8B5CF6]/25"
      >
        <div className="flex items-start gap-3 min-w-0">
          <span className="w-10 h-10 rounded-xl bg-[#8B5CF6]/15 border border-[#8B5CF6]/30 flex items-center justify-center text-[#A78BFA] shrink-0">
            <Eye className="w-4.5 h-4.5" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-sm sm:text-base font-semibold text-white">
                Auto-Capture View-Once
              </h2>
              <span
                className={`text-[11px] font-mono font-semibold ${
                  vivAutoSendEnabled ? 'text-emerald-400' : 'text-amber-300'
                }`}
              >
                {vivAutoSendEnabled ? 'Auto-Deliver ON' : 'Manual Reveal'}
              </span>
            </div>
            <p className="text-xs text-zinc-400 mt-0.5 leading-relaxed">
              {vivAutoSendEnabled
                ? 'Automatically delivers incoming View-Once photos, videos & voice notes to your WhatsApp DM.'
                : 'Keeps incoming View-Once media ready — reply "open" whenever you want to view it.'}
            </p>
          </div>
        </div>
        <button
          type="button"
          role="switch"
          data-testid="viv-auto-send-toggle"
          aria-checked={vivAutoSendEnabled}
          aria-label="Toggle Auto-Capture View-Once"
          disabled={!onToggleVivAutoSend}
          onClick={() => onToggleVivAutoSend?.(!vivAutoSendEnabled)}
          className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full border transition-colors ${
            vivAutoSendEnabled
              ? 'bg-[#8B5CF6] border-[#A78BFA]/60'
              : 'bg-zinc-800 border-zinc-700'
          } disabled:opacity-50`}
        >
          <span
            className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
              vivAutoSendEnabled ? 'translate-x-6' : 'translate-x-1'
            }`}
          />
        </button>
      </section>

      {/* Hero Summary Card */}
      <section className="rounded-2xl phantom-panel-accent p-5 sm:p-7">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-5">
          <div className="flex items-start gap-4 min-w-0">
            <PhantomLogo size="lg" />
            <div className="min-w-0 space-y-1.5">
              <p className="text-xs font-mono text-[#A78BFA]">
                PHANTOM by PSYCHO
              </p>
              <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-white phantom-text-balance">
                Dashboard
              </h1>
              <p className="text-sm text-zinc-400 max-w-xl leading-relaxed">
                Manage WhatsApp pairing, groups, status automation, anti-protections, and View-Once media recovery from one clean console.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => onNavigateTab('pair')}
              className="min-h-[42px] inline-flex items-center justify-center gap-2 px-5 py-2 text-xs font-semibold rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white transition-colors whitespace-nowrap"
            >
              <Link2 className="w-3.5 h-3.5" aria-hidden="true" />
              {isConnected ? 'Manage Link' : 'Pair WhatsApp'}
            </button>
            <button
              type="button"
              onClick={onRefreshStatus}
              className="min-h-[42px] inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium rounded-xl bg-[#181824] hover:bg-[#222233] text-zinc-200 border border-zinc-700/80 transition-colors whitespace-nowrap"
            >
              <RefreshCw className="w-3.5 h-3.5 text-[#A78BFA]" aria-hidden="true" />
              Refresh Status
            </button>
          </div>
        </div>

        {/* Live Session Line */}
        <div className="mt-6 pt-5 border-t border-zinc-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-xs min-w-0">
            {!serverOnline ? (
              <WifiOff className="w-4 h-4 text-amber-300 shrink-0" aria-hidden="true" />
            ) : (
              <ShieldCheck
                className={`w-4 h-4 shrink-0 ${statusToneClass}`}
                aria-hidden="true"
              />
            )}
            <span className={`font-semibold whitespace-nowrap ${statusToneClass}`}>
              {connection.label}
            </span>
            <span aria-hidden="true" className="text-zinc-700">·</span>
            <span className="text-zinc-200 truncate">
              {state.connectedUser?.name || 'No linked WhatsApp account'}
            </span>
            {state.connectedUser?.jid && (
              <>
                <span aria-hidden="true" className="hidden sm:inline text-zinc-700">·</span>
                <span className="hidden sm:inline font-mono text-zinc-400 tabular-nums whitespace-nowrap">
                  {formatReadablePhone(state.connectedUser.jid)}
                </span>
              </>
            )}
          </div>

          <div className="flex items-center gap-3 text-xs text-zinc-400 font-mono tabular-nums shrink-0">
            {state.waVersion && <span>WA v{state.waVersion}</span>}
            {state.lastConnectedAt && isConnected && (
              <span>Since {formatShortTime(state.lastConnectedAt)}</span>
            )}
          </div>
        </div>
      </section>

      {/* Core Metrics */}
      <section aria-label="Workspace overview" className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="rounded-2xl phantom-panel p-4 space-y-1">
          <p className="text-xs text-zinc-400">Groups Loaded</p>
          <p className="text-2xl font-bold text-white font-mono tabular-nums">
            {state.groups.length}
          </p>
          <p className="text-xs text-zinc-500 tabular-nums">
            {activeGroups} active
          </p>
        </div>

        <div className="rounded-2xl phantom-panel p-4 space-y-1">
          <p className="text-xs text-zinc-400">Protected Groups</p>
          <p className="text-2xl font-bold text-[#A78BFA] font-mono tabular-nums">
            {activeSecurityGroups}
          </p>
          <p className="text-xs text-zinc-500 tabular-nums">
            of {state.groups.length} total
          </p>
        </div>

        <div className="rounded-2xl phantom-panel p-4 space-y-1">
          <p className="text-xs text-zinc-400">Pending Statuses</p>
          <p className="text-2xl font-bold text-white font-mono tabular-nums">
            {state.pendingStatuses.length}
          </p>
          <p className="text-xs text-zinc-500 tabular-nums">
            {queuedSchedules} scheduled
          </p>
        </div>

        <div className="rounded-2xl phantom-panel p-4 space-y-1">
          <p className="text-xs text-zinc-400">View-Once Vault</p>
          <p className="text-2xl font-bold text-white font-mono tabular-nums">
            {state.decryptedMedia.length}
          </p>
          <p className="text-xs text-zinc-500 tabular-nums">
            {activeRules} auto-reply rules
          </p>
        </div>
      </section>

      {/* Core Sections */}
      <section className="space-y-3">
        <h2 className="text-base font-semibold text-white">Sections</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {modules.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onNavigateTab(item.id)}
                className="group rounded-2xl phantom-panel hover:border-[#8B5CF6]/45 p-4 text-left flex flex-col justify-between gap-4 transition-colors hover:bg-[#171722]"
              >
                <div className="flex items-start justify-between gap-3">
                  <span className="w-10 h-10 rounded-xl bg-[#8B5CF6]/15 border border-[#8B5CF6]/30 flex items-center justify-center text-[#A78BFA] shrink-0">
                    <Icon className="w-4.5 h-4.5" aria-hidden="true" />
                  </span>
                  <ArrowUpRight
                    className="w-4 h-4 text-zinc-600 group-hover:text-[#A78BFA] transition-colors shrink-0"
                    aria-hidden="true"
                  />
                </div>
                <div className="space-y-1">
                  <h3 className="text-sm font-semibold text-white group-hover:text-[#C4B5FD] transition-colors">
                    {item.title}
                  </h3>
                  <p className="text-xs text-zinc-400 leading-relaxed">
                    {item.detail}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Live Bot Updates */}
      <section className="rounded-2xl phantom-panel p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="min-w-0 space-y-0.5">
          <h2 className="text-sm font-semibold text-white">Bot Updates</h2>
          <p className="text-xs text-zinc-400">
            {state.lastBotUpdateAt
              ? `Last updated at ${formatShortTime(state.lastBotUpdateAt)} · applies without reconnecting.`
              : 'Reload live bot code without dropping your active WhatsApp link.'}
          </p>
          {updateNotice && (
            <p
              className={`text-xs font-mono pt-1 ${
                updateNotice.tone === 'warn' ? 'text-amber-300' : 'text-emerald-400'
              }`}
            >
              {updateNotice.text}
            </p>
          )}
        </div>
        <button
          type="button"
          disabled={isUpdating || !serverOnline}
          onClick={onUpdateBot}
          className="min-h-[40px] inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold rounded-xl bg-[#181824] hover:bg-[#222233] disabled:opacity-50 text-[#C4B5FD] border border-[#8B5CF6]/35 transition-colors whitespace-nowrap shrink-0"
        >
          <RefreshCw
            className={`w-3.5 h-3.5 ${isUpdating ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          {isUpdating ? 'Updating...' : 'Apply Bot Update'}
        </button>
      </section>
    </div>
  );
}
