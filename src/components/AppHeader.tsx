import { useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  CloudRain,
  RefreshCw,
  Settings,
  Shield,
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
import { PhantomLogo } from './PhantomBrand';
import { PHANTOM_NAV_ITEMS } from './DesktopSidebar';

interface AppHeaderProps {
  activeTab: AppTabId;
  state: WhatsAppStateSnapshot;
  serverOnline: boolean;
  updatingBot: boolean;
  rainEnabled: boolean;
  onUpdateBot: () => void;
  onToggleRain: () => void;
  onNavigateTab: (tab: AppTabId) => void;
}

export function AppHeader({
  activeTab,
  state,
  serverOnline,
  updatingBot,
  rainEnabled,
  onUpdateBot,
  onToggleRain,
  onNavigateTab,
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
  const activeMeta = PHANTOM_NAV_ITEMS.find((item) => item.id === activeTab);
  const displayName = state.connectedUser?.name || 'Operator Account';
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
    <header className="sticky top-0 z-30 h-14 lg:h-16 bg-[#06090D]/88 backdrop-blur-xl border-b border-slate-800/75 pt-safe">
      <div className="w-full max-w-6xl mx-auto h-full px-3.5 sm:px-6 flex items-center justify-between gap-4">
        {/* Mobile/Tablet Brand + Desktop Contextual Title */}
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={() => onNavigateTab('dashboard')}
            className="flex lg:hidden items-center gap-2.5 shrink-0 focus-visible:outline-2 focus-visible:outline-emerald-400 rounded-lg"
          >
            <PhantomLogo size="sm" />
            <div className="leading-none text-left">
              <span className="block text-sm font-bold tracking-[0.08em] text-slate-100 whitespace-nowrap">
                PHANTOM
              </span>
              <span className="block text-[10px] font-mono text-emerald-400/90 mt-0.5 whitespace-nowrap">
                PSYCHO
              </span>
            </div>
          </button>

          <span
            aria-hidden="true"
            className="hidden sm:inline-block lg:hidden w-px h-4 bg-slate-800"
          />

          <div className="hidden sm:flex items-center gap-2 text-sm min-w-0">
            <span className="hidden lg:inline text-slate-500 whitespace-nowrap">
              PHANTOM
            </span>
            <span aria-hidden="true" className="hidden lg:inline text-slate-700">
              /
            </span>
            <span className="font-semibold text-slate-100 truncate whitespace-nowrap">
              {activeMeta?.label ?? 'Dashboard'}
            </span>
          </div>
        </div>

        {/* Right: Single Account Profile Trigger */}
        <div className="relative shrink-0" ref={menuRef}>
          <button
            type="button"
            data-testid="profile-menu-trigger"
            aria-expanded={profileOpen}
            aria-haspopup="dialog"
            onClick={() => setProfileOpen((open) => !open)}
            className="flex items-center gap-2.5 pl-1.5 pr-2.5 py-1 min-h-[40px] rounded-full bg-[#0C1118]/90 hover:bg-[#131B25] border border-slate-800/90 hover:border-emerald-500/35 transition-colors focus-visible:outline-2 focus-visible:outline-emerald-400"
          >
            <span className="relative w-7 h-7 rounded-full bg-emerald-500/15 border border-emerald-500/35 flex items-center justify-center text-[11px] font-semibold text-emerald-300 shrink-0">
              {state.connectedUser ? initials : <UserRound className="w-3.5 h-3.5" aria-hidden="true" />}
              <span
                className={`absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full ring-2 ring-[#0C1118] ${statusDotClass}`}
                aria-hidden="true"
              />
            </span>
            <span className="hidden sm:block text-left leading-tight max-w-[140px]">
              <span className="block text-xs font-medium text-slate-100 truncate">
                {state.connectedUser ? state.connectedUser.name : 'Account'}
              </span>
              <span className={`block text-[11px] font-medium truncate ${statusTextClass}`}>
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

          {/* Single-Layer Account Popover */}
          {profileOpen && (
            <div
              role="dialog"
              aria-label="Account profile"
              data-testid="profile-menu-popover"
              className="absolute right-0 mt-2 w-[300px] sm:w-[320px] rounded-2xl phantom-panel-glow p-4 space-y-4 z-50 phantom-view-enter"
            >
              {/* Identity */}
              <div className="flex items-center gap-3 pb-3.5 border-b border-slate-800/80">
                <div className="relative w-11 h-11 rounded-full bg-emerald-500/15 border border-emerald-500/35 flex items-center justify-center text-sm font-bold text-emerald-300 shrink-0">
                  {state.connectedUser ? initials : <UserRound className="w-5 h-5" aria-hidden="true" />}
                  <span
                    className={`absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full ring-2 ring-[#0C1118] ${statusDotClass}`}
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

              {/* Compact Stats */}
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="rounded-xl phantom-inset py-2 px-1">
                  <p className="text-sm font-semibold text-slate-100 tabular-nums">
                    {state.groups.length}
                  </p>
                  <p className="text-[11px] text-slate-400">Groups</p>
                </div>
                <div className="rounded-xl phantom-inset py-2 px-1">
                  <p className="text-sm font-semibold text-slate-100 tabular-nums">
                    {state.decryptedMedia.length}
                  </p>
                  <p className="text-[11px] text-slate-400">Vaulted</p>
                </div>
                <div className="rounded-xl phantom-inset py-2 px-1">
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
                  className="w-full min-h-[42px] inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-55 text-[#022C1D] transition-colors"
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
                  className="w-full min-h-[40px] flex items-center justify-between px-3.5 py-2 text-xs font-medium rounded-xl bg-[#111822] hover:bg-[#17212E] text-slate-200 border border-slate-800 transition-colors"
                >
                  <span className="inline-flex items-center gap-2">
                    <CloudRain className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                    Matrix Rain Backdrop
                  </span>
                  <span
                    className={`font-mono text-[11px] ${
                      rainEnabled ? 'text-emerald-400' : 'text-slate-500'
                    }`}
                  >
                    {rainEnabled ? 'ON' : 'OFF'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    onNavigateTab('account');
                    setProfileOpen(false);
                  }}
                  className="w-full min-h-[40px] flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-xl bg-[#111822] hover:bg-[#17212E] text-slate-200 border border-slate-800 transition-colors"
                >
                  <Settings className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
                  Account Settings
                </button>
              </div>

              <div className="pt-3 border-t border-slate-800/80 flex items-start gap-2 text-[11px] text-slate-400 leading-relaxed">
                <Shield className="w-3.5 h-3.5 text-emerald-500/80 shrink-0 mt-0.5" aria-hidden="true" />
                <span>
                  PHANTOM by PSYCHO · Single-account workspace. Multi-account services arrive in a future phase.
                </span>
              </div>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
