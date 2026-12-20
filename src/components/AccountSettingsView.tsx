import {
  CloudRain,
  Database,
  Lock,
  Settings,
  ShieldCheck,
  UserRound,
} from 'lucide-react';
import {
  type AppTabId,
  type WhatsAppStateSnapshot,
  formatReadablePhone,
  getConnectionSummary,
  getUserInitials,
} from '../types/whatsapp';

interface AccountSettingsViewProps {
  state: WhatsAppStateSnapshot;
  serverOnline: boolean;
  rainEnabled: boolean;
  onToggleRain: () => void;
  onNavigateTab: (tab: AppTabId) => void;
}

export function AccountSettingsView({
  state,
  serverOnline,
  rainEnabled,
  onToggleRain,
  onNavigateTab,
}: AccountSettingsViewProps) {
  const connection = getConnectionSummary(state, serverOnline);
  const initials = getUserInitials(state.connectedUser?.name);

  return (
    <div className="max-w-3xl space-y-5 phantom-view-enter">
      <div className="space-y-1">
        <h1 className="text-xl font-semibold tracking-tight text-slate-100">
          Account Settings
        </h1>
        <p className="text-xs text-slate-400">
          Local interface preferences and current linked WhatsApp profile.
        </p>
      </div>

      {/* Connected Profile */}
      <section className="rounded-2xl phantom-panel-glow p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5 min-w-0">
          <div className="w-12 h-12 rounded-2xl bg-emerald-500/15 border border-emerald-500/35 flex items-center justify-center text-base font-bold text-emerald-300 shrink-0">
            {state.connectedUser ? (
              initials
            ) : (
              <UserRound className="w-5 h-5" aria-hidden="true" />
            )}
          </div>
          <div className="min-w-0 space-y-0.5">
            <h2 className="text-base font-semibold text-slate-100 truncate">
              {state.connectedUser?.name || 'Single Operator Mode'}
            </h2>
            <p className="text-xs font-mono text-slate-400 tabular-nums truncate">
              {formatReadablePhone(state.connectedUser?.jid)} · {connection.label}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => onNavigateTab('pair')}
          className="min-h-[40px] px-4 py-2 text-xs font-semibold rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#022C1D] transition-colors whitespace-nowrap shrink-0"
        >
          Manage Pairing
        </button>
      </section>

      {/* Local Preferences */}
      <section className="rounded-2xl phantom-panel p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Settings className="w-4 h-4 text-emerald-400" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-slate-100">Display Preferences</h2>
        </div>

        <div className="rounded-xl phantom-inset p-4 flex items-center justify-between gap-4">
          <div className="flex items-start gap-3 min-w-0">
            <CloudRain className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
            <div className="min-w-0">
              <p className="text-sm font-medium text-slate-100">
                Matrix Code Rain Backdrop
              </p>
              <p className="text-xs text-slate-400 mt-0.5">
                Show the animated falling glyph canvas behind glass panels. Customize physics in Rain Studio.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onToggleRain}
            aria-pressed={rainEnabled}
            className={`min-h-[38px] px-4 py-1.5 text-xs font-mono font-semibold rounded-xl border transition-colors whitespace-nowrap shrink-0 ${
              rainEnabled
                ? 'bg-emerald-500 text-[#022C1D] border-emerald-400'
                : 'bg-[#10161E] text-slate-300 border-slate-700 hover:text-white'
            }`}
          >
            {rainEnabled ? 'ON' : 'OFF'}
          </button>
        </div>

        <div className="rounded-xl phantom-inset p-4 flex items-start gap-3">
          <Database className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="space-y-0.5">
            <p className="text-sm font-medium text-slate-100">
              Local-First Browser Storage
            </p>
            <p className="text-xs text-slate-400 leading-relaxed">
              Groups cache, pending statuses, Rain Studio settings, and custom terminal macros are stored locally in your browser using IndexedDB and localStorage.
            </p>
          </div>
        </div>
      </section>

      {/* Future Auth & Admin Restriction Notice */}
      <section className="rounded-2xl phantom-panel p-5 space-y-3">
        <div className="flex items-start gap-3">
          <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="space-y-1">
            <h2 className="text-sm font-semibold text-slate-100">
              Multi-Account Login (Coming Soon)
            </h2>
            <p className="text-xs text-slate-400 leading-relaxed">
              Full account sign-in, profile management, and cloud preferences are not enabled yet. PHANTOM currently operates in single-account mode.
            </p>
          </div>
        </div>

        <div className="rounded-xl phantom-inset p-3.5 flex items-start gap-2.5 text-xs text-slate-400">
          <Lock className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" aria-hidden="true" />
          <span>
            The Admin Console is hidden and restricted to authorized administrators only.
          </span>
        </div>
      </section>
    </div>
  );
}
