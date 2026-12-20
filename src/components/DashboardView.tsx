import {
  ArrowUpRight,
  Binary,
  CloudRain,
  FolderLock,
  Link2,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  Terminal,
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

interface DashboardViewProps {
  state: WhatsAppStateSnapshot;
  serverOnline: boolean;
  updatingBot: boolean;
  updateNotice: { tone: 'ok' | 'warn'; text: string } | null;
  rainEnabled: boolean;
  onRefreshStatus: () => void;
  onUpdateBot: () => void;
  onToggleRain: () => void;
  onNavigateTab: (tab: AppTabId) => void;
}

export function DashboardView({
  state,
  serverOnline,
  updatingBot,
  updateNotice,
  rainEnabled,
  onRefreshStatus,
  onUpdateBot,
  onToggleRain,
  onNavigateTab,
}: DashboardViewProps) {
  const connection = getConnectionSummary(state, serverOnline);
  const isConnected =
    serverOnline && state.status === 'connected' && state.socketLive;
  const isUpdating = updatingBot || state.botUpdating;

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
      : 'text-slate-400';

  const quickActions: Array<{
    id: AppTabId;
    title: string;
    detail: string;
    icon: typeof Link2;
  }> = [
    {
      id: 'pair',
      title: 'Pairing & Sessions',
      detail: isConnected
        ? 'Connected and ready to manage recovery links.'
        : 'Link WhatsApp with a phone code or QR code.',
      icon: Link2,
    },
    {
      id: 'groups',
      title: 'Groups & Security',
      detail: `${state.groups.length} groups loaded · ${activeGroups} with active rules.`,
      icon: Users,
    },
    {
      id: 'automation',
      title: 'Automation & Protections',
      detail: `${activeRules} active reply rules · ${queuedSchedules} scheduled posts.`,
      icon: SlidersHorizontal,
    },
    {
      id: 'vault',
      title: 'View-Once Vault',
      detail: `${state.decryptedMedia.length} saved items · ${state.vivLogs.length} logged events.`,
      icon: FolderLock,
    },
    {
      id: 'terminal',
      title: 'Bot Terminal',
      detail: 'Run sandbox commands, audits, and custom macros.',
      icon: Terminal,
    },
    {
      id: 'rain',
      title: 'Rain Studio',
      detail: `Matrix canvas backdrop is currently ${rainEnabled ? 'on' : 'off'}.`,
      icon: CloudRain,
    },
    {
      id: 'crypto',
      title: 'Crypto Lab',
      detail: 'SHA-256, Base64, Hex, entropy, and JWT tools.',
      icon: Binary,
    },
  ];

  return (
    <div className="space-y-6 phantom-view-enter">
      {/* Hero Identity Panel */}
      <section className="relative overflow-hidden rounded-2xl phantom-panel-glow p-5 sm:p-7">
        <div
          aria-hidden="true"
          className="absolute inset-0 phantom-grid-bg opacity-50 pointer-events-none"
        />
        <div className="relative flex flex-col md:flex-row md:items-center justify-between gap-5">
          <div className="flex items-start gap-4 min-w-0">
            <PhantomLogo size="lg" />
            <div className="min-w-0 space-y-1.5">
              <p className="text-xs font-mono text-emerald-400">
                PHANTOM by PSYCHO
              </p>
              <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-100 phantom-text-balance">
                Command Dashboard
              </h1>
              <p className="text-sm text-slate-400 max-w-xl leading-relaxed">
                Manage WhatsApp pairing, group security, silent anti-protections, View-Once media recovery, and developer tools from one workspace.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => onNavigateTab('pair')}
              className="min-h-[42px] inline-flex items-center justify-center gap-2 px-5 py-2 text-xs font-semibold rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#022C1D] transition-colors whitespace-nowrap shadow-[0_0_24px_rgba(16,185,129,0.22)] focus-visible:outline-2 focus-visible:outline-emerald-300"
            >
              <Link2 className="w-3.5 h-3.5" aria-hidden="true" />
              {isConnected ? 'Manage Link' : 'Pair WhatsApp'}
            </button>
            <button
              type="button"
              onClick={onRefreshStatus}
              className="min-h-[42px] inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium rounded-xl bg-[#10161E] hover:bg-[#17212E] text-slate-200 border border-slate-700/80 transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-emerald-400"
            >
              <RefreshCw className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
              Refresh Status
            </button>
          </div>
        </div>

        {/* Live Session Strip */}
        <div className="relative mt-6 pt-5 border-t border-slate-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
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
            <span aria-hidden="true" className="text-slate-700">·</span>
            <span className="text-slate-300 truncate">
              {state.connectedUser?.name || 'No linked WhatsApp account'}
            </span>
            {state.connectedUser?.jid && (
              <>
                <span aria-hidden="true" className="hidden sm:inline text-slate-700">·</span>
                <span className="hidden sm:inline font-mono text-slate-400 tabular-nums whitespace-nowrap">
                  {formatReadablePhone(state.connectedUser.jid)}
                </span>
              </>
            )}
          </div>

          <div className="flex items-center gap-3 text-xs text-slate-400 font-mono tabular-nums shrink-0">
            {state.waVersion && <span>WA v{state.waVersion}</span>}
            {state.lastConnectedAt && isConnected && (
              <span>Since {formatShortTime(state.lastConnectedAt)}</span>
            )}
          </div>
        </div>
      </section>

      {/* Live Snapshot Counters */}
      <section aria-label="Workspace overview" className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="rounded-2xl phantom-panel p-4 space-y-1">
          <p className="text-xs text-slate-400">Groups Loaded</p>
          <p className="text-2xl font-bold text-slate-100 font-mono tabular-nums">
            {state.groups.length}
          </p>
          <p className="text-xs text-slate-500 tabular-nums">
            {activeGroups} active
          </p>
        </div>

        <div className="rounded-2xl phantom-panel p-4 space-y-1">
          <p className="text-xs text-slate-400">View-Once Vault</p>
          <p className="text-2xl font-bold text-emerald-400 font-mono tabular-nums">
            {state.decryptedMedia.length}
          </p>
          <p className="text-xs text-slate-500 tabular-nums">
            {state.vivLogs.length} events logged
          </p>
        </div>

        <div className="rounded-2xl phantom-panel p-4 space-y-1">
          <p className="text-xs text-slate-400">Pending Statuses</p>
          <p className="text-2xl font-bold text-slate-100 font-mono tabular-nums">
            {state.pendingStatuses.length}
          </p>
          <p className="text-xs text-slate-500 tabular-nums">
            {queuedSchedules} scheduled
          </p>
        </div>

        <div className="rounded-2xl phantom-panel p-4 space-y-1">
          <p className="text-xs text-slate-400">Auto-Reply Rules</p>
          <p className="text-2xl font-bold text-slate-100 font-mono tabular-nums">
            {activeRules}
          </p>
          <p className="text-xs text-slate-500 tabular-nums">
            {state.autoReplyConfig.rules.length} total configured
          </p>
        </div>
      </section>

      {/* Direct Module Navigation */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-slate-100">Workspace Modules</h2>
          <button
            type="button"
            onClick={onToggleRain}
            aria-pressed={rainEnabled}
            className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-xl bg-[#0E131A] hover:bg-[#151D27] border border-slate-800 text-slate-300 transition-colors whitespace-nowrap"
          >
            <CloudRain className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
            Rain Backdrop: {rainEnabled ? 'On' : 'Off'}
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {quickActions.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onNavigateTab(item.id)}
                className="group rounded-2xl phantom-panel hover:border-emerald-500/35 p-4 text-left flex flex-col justify-between gap-4 transition-all hover:bg-[#101821] focus-visible:outline-2 focus-visible:outline-emerald-400"
              >
                <div className="flex items-start justify-between gap-3">
                  <span className="w-10 h-10 rounded-xl bg-emerald-500/10 border border-emerald-500/25 flex items-center justify-center text-emerald-400 shrink-0">
                    <Icon className="w-4.5 h-4.5" aria-hidden="true" />
                  </span>
                  <ArrowUpRight
                    className="w-4 h-4 text-slate-600 group-hover:text-emerald-400 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-all shrink-0"
                    aria-hidden="true"
                  />
                </div>
                <div className="space-y-1">
                  <h3 className="text-sm font-semibold text-slate-100 group-hover:text-emerald-200 transition-colors">
                    {item.title}
                  </h3>
                  <p className="text-xs text-slate-400 leading-relaxed">
                    {item.detail}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Live Bot Updates Bar */}
      <section className="rounded-2xl phantom-panel p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="min-w-0 space-y-0.5">
          <h2 className="text-sm font-semibold text-slate-100">Bot Updates</h2>
          <p className="text-xs text-slate-400">
            {state.lastBotUpdateAt
              ? `Last updated at ${formatShortTime(state.lastBotUpdateAt)} · updates apply without reconnecting.`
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
          className="min-h-[40px] inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold rounded-xl bg-[#111923] hover:bg-[#192431] disabled:opacity-50 text-emerald-300 border border-emerald-500/30 transition-colors whitespace-nowrap shrink-0"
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
