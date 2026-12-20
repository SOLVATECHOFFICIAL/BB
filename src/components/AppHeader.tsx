import { useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  RefreshCw,
  Shield,
  Sparkles,
  UserRound,
} from 'lucide-react';
import {
  type AppTabId,
  type WhatsAppStateSnapshot,
  formatReadablePhone,
  formatShortTime,
  getConnectionSummary,
  getUserInitials,
} from '../types/whatsapp';

interface AppHeaderProps {
  activeTab: AppTabId;
  state: WhatsAppStateSnapshot;
  serverOnline: boolean;
  updatingBot: boolean;
  rainEnabled: boolean;
  onUpdateBot: () => void;
  onToggleRain: () => void;
}

const TAB_LABELS: Record<AppTabId, string> = {
  pair: 'Pair & Status',
  groups: 'Groups',
  automation: 'Automation',
  vault: 'View-Once Vault',
};

export function AppHeader({
  activeTab,
  state,
  serverOnline,
  updatingBot,
  rainEnabled,
  onUpdateBot,
  onToggleRain,
}: AppHeaderProps) {
  const [profileOpen, setProfileOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!profileOpen) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setProfileOpen(false);
      }
    };
    const handleEsc = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setProfileOpen(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [profileOpen]);

  const connection = getConnectionSummary(state, serverOnline);
  const displayName = state.connectedUser?.name || 'Single Account';
  const displayPhone = formatReadablePhone(state.connectedUser?.jid);
  const initials = getUserInitials(state.connectedUser?.name);
  const isUpdating = updatingBot || state.botUpdating;

  const statusDotClass =
    connection.tone === 'connected'
      ? 'bg-emerald-400'
      : connection.tone === 'error'
      ? 'bg-rose-400'
      : connection.tone === 'pending'
      ? 'bg-amber-400'
      : 'bg-slate-500';

  const statusTextClass =
    connection.tone === 'connected'
      ? 'text-emerald-400'
      : connection.tone === 'error'
      ? 'text-rose-400'
      : connection.tone === 'pending'
      ? 'text-amber-300'
      : 'text-slate-400';

  return (
    <header className="sticky top-0 z-30 h-14 bg-[#0A0E14]/90 backdrop-blur-xl border-b border-slate-800/80">
      <div className="max-w-6xl mx-auto h-full px-4 sm:px-6 flex items-center justify-between gap-3">
        {/* Left: Brand Wordmark + Active Section */}
        <div className="flex items-center gap-3 min-w-0">
            <div className="flex items-center gap-2.5 shrink-0">
              <img
                src="/src/assets/images/cipherbot_logo_1797759963306.jpg"
                alt="PHANTOM"
                className="w-8 h-8 rounded-lg object-cover border border-emerald-500/35 shadow-sm shadow-emerald-500/15"
              />
              <div className="leading-none">
                <span className="block text-sm font-bold tracking-tight text-slate-100">
                  PHANTOM
                </span>
                <span className="block text-[9px] font-mono tracking-widest text-emerald-400 uppercase mt-0.5">
                  PSYCHO
                </span>
              </div>
            </div>
          <span
            aria-hidden="true"
            className="hidden sm:inline-block w-px h-4 bg-slate-700/80"
          />
          <span className="hidden sm:inline text-sm font-medium text-slate-400 truncate">
            {TAB_LABELS[activeTab]}
          </span>
        </div>

        {/* Right: Single-Layer User Profile Trigger */}
        <div className="relative shrink-0" ref={menuRef}>
          <button
            type="button"
            data-testid="profile-menu-trigger"
            aria-expanded={profileOpen}
            aria-haspopup="dialog"
            onClick={() => setProfileOpen((open) => !open)}
            className="flex items-center gap-2.5 pl-1.5 pr-2.5 py-1 min-h-[40px] rounded-full bg-[#111822] hover:bg-[#17212E] border border-slate-800 hover:border-slate-700 transition-colors focus-visible:outline-2 focus-visible:outline-emerald-400"
          >
            <span className="relative w-7 h-7 rounded-full bg-emerald-500/15 border border-emerald-500/35 flex items-center justify-center text-[11px] font-semibold text-emerald-300 shrink-0">
              {state.connectedUser ? initials : <UserRound className="w-3.5 h-3.5" aria-hidden="true" />}
              <span
                className={`absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full ring-2 ring-[#111822] ${statusDotClass}`}
                aria-hidden="true"
              />
            </span>
            <span className="hidden sm:block text-left leading-tight max-w-[130px]">
              <span className="block text-xs font-medium text-slate-100 truncate">
                {state.connectedUser ? state.connectedUser.name : 'Account'}
              </span>
              <span className={`block text-[10px] font-medium truncate ${statusTextClass}`}>
                {connection.label}
              </span>
            </span>
            <ChevronDown
              className={`w-3.5 h-3.5 text-slate-400 transition-transform ${
                profileOpen ? 'rotate-180' : ''
              }`}
              aria-hidden="true"
            />
          </button>

          {/* Single-Layer Account Popover (Strictly NO Logout Button) */}
          {profileOpen && (
            <div
              role="dialog"
              aria-label="Account profile"
              data-testid="profile-menu-popover"
              className="absolute right-0 mt-2 w-[300px] sm:w-[320px] rounded-2xl bg-[#111822] border border-slate-700/80 shadow-2xl shadow-black/50 p-4 space-y-4 z-50"
            >
              {/* Profile Identity */}
              <div className="flex items-center gap-3 pb-3.5 border-b border-slate-800">
                <div className="relative w-12 h-12 rounded-full bg-emerald-500/15 border border-emerald-500/35 flex items-center justify-center text-base font-bold text-emerald-300 shrink-0">
                  {state.connectedUser ? initials : <UserRound className="w-5 h-5" aria-hidden="true" />}
                  <span
                    className={`absolute bottom-0 right-0 w-3 h-3 rounded-full ring-2 ring-[#111822] ${statusDotClass}`}
                    aria-hidden="true"
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-slate-100 truncate">
                    {displayName}
                  </p>
                  <p className="text-xs font-mono text-slate-400 truncate tabular-nums">
                    {displayPhone}
                  </p>
                  <p className={`text-[11px] font-medium mt-0.5 ${statusTextClass}`}>
                    {connection.label}
                    {state.lastConnectedAt && connection.tone === 'connected'
                      ? ` · since ${formatShortTime(state.lastConnectedAt)}`
                      : ''}
                  </p>
                </div>
              </div>

              {/* Compact Account Stats */}
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="rounded-xl bg-[#0A0E14]/70 border border-slate-800/80 py-2 px-1">
                  <p className="text-sm font-semibold text-slate-100 tabular-nums">
                    {state.groups.length}
                  </p>
                  <p className="text-[11px] text-slate-400">Groups</p>
                </div>
                <div className="rounded-xl bg-[#0A0E14]/70 border border-slate-800/80 py-2 px-1">
                  <p className="text-sm font-semibold text-slate-100 tabular-nums">
                    {state.decryptedMedia.length}
                  </p>
                  <p className="text-[11px] text-slate-400">Vaulted</p>
                </div>
                <div className="rounded-xl bg-[#0A0E14]/70 border border-slate-800/80 py-2 px-1">
                  <p className="text-sm font-semibold text-slate-100 font-mono truncate tabular-nums">
                    {state.waVersion ? `v${state.waVersion.split('.').slice(0, 2).join('.')}` : '—'}
                  </p>
                  <p className="text-[11px] text-slate-400">Protocol</p>
                </div>
              </div>

              {/* Quick Actions */}
              <div className="space-y-2">
                <button
                  type="button"
                  disabled={isUpdating || !serverOnline}
                  onClick={() => {
                    onUpdateBot();
                    setProfileOpen(false);
                  }}
                  className="w-full min-h-[42px] inline-flex items-center justify-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-55 text-[#052E16] transition-colors"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${isUpdating ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  {isUpdating ? 'Updating Bot...' : 'Apply Live Bot Update'}
                </button>

                <button
                  type="button"
                  onClick={onToggleRain}
                  aria-pressed={rainEnabled}
                  className="w-full min-h-[40px] flex items-center justify-between px-3 py-2 text-xs font-medium rounded-xl bg-[#17212E] hover:bg-[#1E2B3B] text-slate-200 border border-slate-700/60 transition-colors"
                >
                  <span className="inline-flex items-center gap-2">
                    <Sparkles className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                    Code Backdrop
                  </span>
                  <span
                    className={`font-mono text-[11px] ${
                      rainEnabled ? 'text-emerald-400' : 'text-slate-400'
                    }`}
                  >
                    {rainEnabled ? 'ON' : 'OFF'}
                  </span>
                </button>
              </div>

              {/* Single-User Notice (No Logout Option) */}
              <div className="pt-3 border-t border-slate-800 flex items-start gap-2 text-[11px] text-slate-400 leading-relaxed">
                <Shield className="w-3.5 h-3.5 text-slate-500 shrink-0 mt-0.5" aria-hidden="true" />
                <span>
                  Single account mode. Sign up and multi-account profiles will arrive once account services are added.
                </span>
              </div>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
