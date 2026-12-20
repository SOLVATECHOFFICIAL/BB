import { useMemo, useState, type FormEvent } from 'react';
import {
  ArrowUpDown,
  AtSign,
  ChevronDown,
  Crown,
  Link2,
  Lock,
  MessageSquare,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  User,
  Users,
  X,
} from 'lucide-react';
import {
  MAX_AUTO_REACT_EMOJIS,
  type AutoReactConfig,
  type AutoReactLogEntry,
  type AutoReactMode,
  type WhatsAppGroupSummary,
  parseEmojiPool,
} from '../utils/autoReact';
import { type AntiDeleteConfig } from '../utils/antiDelete';
import { type AntiEditConfig } from '../utils/antiEdit';
import {
  type GroupGreetingSettings,
  type GroupGreetingsConfig,
  createDefaultGroupGreetingSettings,
  normalizeAdminJid,
} from '../utils/groupGreetings';
import {
  DEFAULT_GROUP_SECURITY_SETTINGS,
  type GroupSecurityConfig,
  type GroupSecuritySettings,
} from '../utils/groupSecurity';
import { formatShortTime } from '../types/whatsapp';

const STARTER_EMOJIS = [
  '🔥', '😂', '❤️', '👍', '😍',
  '💯', '🙌', '👏', '✨', '🤩',
  '😎', '🥳', '💪', '🙏', '🎉',
  '⚡', '💎', '👑', '🚀', '🤝',
];

type GroupFilter = 'all' | 'admin' | 'member' | 'active';
type GroupSort = 'smart' | 'name' | 'members' | 'admin';

interface GroupsTabViewProps {
  connected: boolean;
  connectedAdminJid: string;
  config: AutoReactConfig;
  groups: WhatsAppGroupSummary[];
  groupsLoading: boolean;
  groupsLastUpdatedAt: string | null;
  logs: AutoReactLogEntry[];
  antiDeleteConfig: AntiDeleteConfig;
  antiEditConfig: AntiEditConfig;
  groupGreetingsConfig: GroupGreetingsConfig;
  groupSecurityConfig: GroupSecurityConfig;
  actionError: string | null;
  onRefreshGroups: () => void;
  onUpdateEmojis: (emojis: string[]) => void;
  onUpdateGroup: (jid: string, patch: { enabled?: boolean; mode?: AutoReactMode }) => void;
  onBulkUpdateGroups: (params: {
    jids: string[];
    enabled?: boolean;
    mode?: AutoReactMode;
  }) => void;
  onUpdateAntiDeleteGroup: (jid: string, enabled: boolean) => void;
  onBulkUpdateAntiDeleteGroups: (params: { jids: string[]; enabled: boolean }) => void;
  onUpdateAntiEditGroup: (jid: string, enabled: boolean) => void;
  onBulkUpdateAntiEditGroups: (params: { jids: string[]; enabled: boolean }) => void;
  onUpdateGroupGreeting: (jid: string, patch: Partial<GroupGreetingSettings>) => Promise<boolean>;
  onUpdateGroupSecurity: (jid: string, patch: Partial<GroupSecuritySettings>) => Promise<void>;
  onClearGroupWarnings: (jid: string, member?: string) => Promise<void>;
  onGoToPair: () => void;
}

export function GroupsTabView({
  connected,
  connectedAdminJid,
  config,
  groups,
  groupsLoading,
  groupsLastUpdatedAt,
  antiDeleteConfig,
  antiEditConfig,
  groupGreetingsConfig,
  groupSecurityConfig,
  actionError,
  onRefreshGroups,
  onUpdateEmojis,
  onUpdateGroup,
  onBulkUpdateGroups,
  onUpdateAntiDeleteGroup,
  onBulkUpdateAntiDeleteGroups,
  onUpdateAntiEditGroup,
  onBulkUpdateAntiEditGroups,
  onUpdateGroupGreeting,
  onUpdateGroupSecurity,
  onClearGroupWarnings,
  onGoToPair,
}: GroupsTabViewProps) {
  const [poolOpen, setPoolOpen] = useState(false);
  const [emojiInput, setEmojiInput] = useState('');
  const [emojiNotice, setEmojiNotice] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [groupFilter, setGroupFilter] = useState<GroupFilter>('all');
  const [groupSort, setGroupSort] = useState<GroupSort>('smart');
  const [expandedJid, setExpandedJid] = useState<string | null>(null);
  const [showBulk, setShowBulk] = useState(false);

  const isGroupActive = (jid: string) =>
    Boolean(config.groups[jid]?.enabled) ||
    Boolean(antiDeleteConfig.groups[jid]) ||
    Boolean(antiEditConfig.groups[jid]) ||
    Boolean(groupGreetingsConfig.groups[jid]?.enabled);

  const stats = useMemo(() => {
    const adminCount = groups.filter((g) => g.isAdmin).length;
    const memberCount = groups.length - adminCount;
    const activeCount = groups.filter(
      (g) =>
        Boolean(config.groups[g.jid]?.enabled) ||
        Boolean(antiDeleteConfig.groups[g.jid]) ||
        Boolean(antiEditConfig.groups[g.jid]) ||
        Boolean(groupGreetingsConfig.groups[g.jid]?.enabled)
    ).length;
    return { adminCount, memberCount, activeCount };
  }, [
    groups,
    config.groups,
    antiDeleteConfig.groups,
    antiEditConfig.groups,
    groupGreetingsConfig.groups,
  ]);

  const sortedFilteredGroups = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    const list = groups.filter((g) => {
      if (groupFilter === 'admin' && !g.isAdmin) return false;
      if (groupFilter === 'member' && g.isAdmin) return false;
      if (groupFilter === 'active' && !isGroupActive(g.jid)) return false;
      if (query && !g.subject.toLowerCase().includes(query)) return false;
      return true;
    });

    const roleRank = (g: WhatsAppGroupSummary) => (g.isSuperAdmin ? 2 : g.isAdmin ? 1 : 0);

    return [...list].sort((a, b) => {
      if (groupSort === 'name') {
        return a.subject.localeCompare(b.subject);
      }
      if (groupSort === 'members') {
        return b.participantCount - a.participantCount || a.subject.localeCompare(b.subject);
      }
      if (groupSort === 'admin') {
        return roleRank(b) - roleRank(a) || a.subject.localeCompare(b.subject);
      }
      // Smart sort: Any active toggle first -> Owner/Admin before Member -> Alphabetical
      const activeDiff = Number(isGroupActive(b.jid)) - Number(isGroupActive(a.jid));
      if (activeDiff !== 0) return activeDiff;
      const roleDiff = roleRank(b) - roleRank(a);
      if (roleDiff !== 0) return roleDiff;
      return a.subject.localeCompare(b.subject);
    });
  }, [
    groups,
    groupFilter,
    groupSort,
    searchQuery,
    config.groups,
    antiDeleteConfig.groups,
    antiEditConfig.groups,
    groupGreetingsConfig.groups,
  ]);

  const handleAddEmojis = (e: FormEvent) => {
    e.preventDefault();
    const incoming = parseEmojiPool(emojiInput, MAX_AUTO_REACT_EMOJIS);
    if (incoming.length === 0) {
      setEmojiNotice('Paste emojis first (e.g. 🔥 😂 ❤️).');
      return;
    }
    const merged = parseEmojiPool([...config.emojis, ...incoming], MAX_AUTO_REACT_EMOJIS);
    if (merged.length === config.emojis.length) {
      setEmojiNotice(
        config.emojis.length >= MAX_AUTO_REACT_EMOJIS
          ? `Max ${MAX_AUTO_REACT_EMOJIS} emojis.`
          : 'Already in pool.'
      );
      return;
    }
    onUpdateEmojis(merged);
    setEmojiInput('');
    setEmojiNotice(null);
  };

  const shownJids = sortedFilteredGroups.map((g) => g.jid);

  return (
    <div className="space-y-3.5">
      {/* Compact Header Row */}
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold tracking-tight text-slate-100">
            Groups
          </h1>
          <p className="text-xs font-mono text-slate-400 tabular-nums truncate">
            {groups.length} total · {stats.activeCount} active
            {groupsLastUpdatedAt ? ` · ${formatShortTime(groupsLastUpdatedAt)}` : ''}
          </p>
        </div>

        <button
          type="button"
          disabled={!connected || groupsLoading}
          onClick={onRefreshGroups}
          className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-[#052E16] transition-colors whitespace-nowrap shrink-0"
        >
          <RefreshCw
            className={`w-3.5 h-3.5 ${groupsLoading ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          {groupsLoading ? 'Syncing' : 'Sync'}
        </button>
      </div>

      {actionError && (
        <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-3 py-2 text-xs text-rose-200">
          {actionError}
        </div>
      )}

      {/* Collapsible Compact Emoji Pool Strip */}
      <section className="rounded-xl bg-[#111822] border border-slate-800/90 overflow-hidden">
        <button
          type="button"
          onClick={() => setPoolOpen((v) => !v)}
          className="w-full px-3.5 py-2.5 flex items-center justify-between gap-3 hover:bg-[#17212E]/60 transition-colors text-left"
        >
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-xs font-semibold text-slate-200 whitespace-nowrap tabular-nums">
              React Pool ({config.emojis.length}/{MAX_AUTO_REACT_EMOJIS})
            </span>
            <span className="text-sm leading-none truncate">
              {config.emojis.length > 0 ? config.emojis.slice(0, 8).join(' ') : 'Empty'}
            </span>
          </div>
          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-400 shrink-0">
            {poolOpen ? 'Done' : 'Edit'}
            <ChevronDown
              className={`w-3.5 h-3.5 transition-transform ${poolOpen ? 'rotate-180' : ''}`}
              aria-hidden="true"
            />
          </span>
        </button>

        {poolOpen && (
          <div className="px-3.5 pb-3.5 pt-1 space-y-2.5 border-t border-slate-800/80">
            <form onSubmit={handleAddEmojis} className="flex gap-2">
              <input
                type="text"
                value={emojiInput}
                onChange={(e) => setEmojiInput(e.target.value)}
                placeholder="Paste emojis..."
                aria-label="Add emojis"
                className="flex-1 min-w-0 min-h-[38px] px-3 py-1.5 text-sm rounded-lg bg-[#0A0E14] border border-slate-800 text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-emerald-500"
              />
              <button
                type="submit"
                disabled={config.emojis.length >= MAX_AUTO_REACT_EMOJIS}
                className="min-h-[38px] inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#17212E] hover:bg-[#1E2B3B] disabled:opacity-50 text-emerald-400 border border-slate-700/80 whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                Add
              </button>
              <button
                type="button"
                onClick={() => {
                  setEmojiNotice(null);
                  onUpdateEmojis(STARTER_EMOJIS.slice(0, MAX_AUTO_REACT_EMOJIS));
                }}
                className="min-h-[38px] px-2.5 py-1.5 text-xs font-medium rounded-lg bg-[#17212E] hover:bg-[#1E2B3B] text-slate-300 border border-slate-700/80 whitespace-nowrap"
              >
                Preset
              </button>
              {config.emojis.length > 0 && (
                <button
                  type="button"
                  aria-label="Clear emoji pool"
                  onClick={() => {
                    setEmojiNotice(null);
                    onUpdateEmojis([]);
                  }}
                  className="min-h-[38px] px-2.5 py-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 border border-rose-500/25"
                >
                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              )}
            </form>

            {emojiNotice && <p className="text-[11px] font-mono text-amber-300">{emojiNotice}</p>}

            {config.emojis.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {config.emojis.map((emoji) => (
                  <span
                    key={emoji}
                    className="inline-flex items-center gap-0.5 pl-2 pr-1 py-0.5 rounded-md bg-[#0A0E14] border border-slate-800 text-sm"
                  >
                    <span>{emoji}</span>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateEmojis(config.emojis.filter((item) => item !== emoji))
                      }
                      aria-label={`Remove ${emoji}`}
                      className="p-0.5 text-slate-500 hover:text-rose-400"
                    >
                      <X className="w-3 h-3" aria-hidden="true" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Compact Toolbar: Search + Sort + Filter */}
      <div className="space-y-2">
        <div className="flex items-center gap-2">
          <div className="relative flex-1 min-w-0">
            <Search
              className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search groups..."
              aria-label="Search WhatsApp groups"
              className="w-full min-h-[38px] pl-8 pr-3 py-1.5 text-xs rounded-xl bg-[#111822] border border-slate-800 text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-emerald-500"
            />
          </div>

          <div className="relative shrink-0">
            <ArrowUpDown
              className="w-3 h-3 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <select
              value={groupSort}
              onChange={(e) => setGroupSort(e.target.value as GroupSort)}
              aria-label="Sort groups"
              className="min-h-[38px] pl-7 pr-6 py-1.5 text-xs font-medium rounded-xl bg-[#111822] border border-slate-800 text-slate-200 focus:outline-none focus:border-emerald-500 appearance-none"
            >
              <option value="smart">Smart</option>
              <option value="name">A–Z</option>
              <option value="members">Size</option>
              <option value="admin">Admin</option>
            </select>
          </div>
        </div>

        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1 overflow-x-auto">
            {(
              [
                { id: 'all', label: `All ${groups.length}` },
                { id: 'active', label: `Active ${stats.activeCount}` },
                { id: 'admin', label: `Admin ${stats.adminCount}` },
                { id: 'member', label: `Member ${stats.memberCount}` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setGroupFilter(tab.id)}
                className={`min-h-[32px] px-2.5 py-1 text-[11px] font-medium rounded-lg transition-colors whitespace-nowrap tabular-nums ${
                  groupFilter === tab.id
                    ? 'bg-emerald-500 text-[#052E16] font-semibold'
                    : 'bg-[#111822] text-slate-400 border border-slate-800 hover:text-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {shownJids.length > 0 && (
            <button
              type="button"
              onClick={() => setShowBulk((v) => !v)}
              className="min-h-[32px] px-2.5 py-1 text-[11px] font-medium rounded-lg bg-[#111822] text-slate-300 border border-slate-800 hover:border-slate-600 whitespace-nowrap shrink-0"
            >
              {showBulk ? 'Hide Bulk' : 'Bulk'}
            </button>
          )}
        </div>

        {showBulk && shownJids.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 rounded-xl bg-[#111822] border border-slate-800/90 p-2">
            <span className="text-[10px] font-mono text-slate-500 px-1">
              {shownJids.length} shown:
            </span>
            <button
              type="button"
              onClick={() => onBulkUpdateGroups({ jids: shownJids, enabled: true })}
              className="px-2 py-1 text-[11px] font-medium rounded-md bg-emerald-500/15 text-emerald-300"
            >
              React ON
            </button>
            <button
              type="button"
              onClick={() => onBulkUpdateGroups({ jids: shownJids, enabled: false })}
              className="px-2 py-1 text-[11px] font-medium rounded-md bg-[#17212E] text-slate-400"
            >
              React OFF
            </button>
            <button
              type="button"
              onClick={() => onBulkUpdateAntiDeleteGroups({ jids: shownJids, enabled: true })}
              className="px-2 py-1 text-[11px] font-medium rounded-md bg-sky-500/15 text-sky-300"
            >
              Del ON
            </button>
            <button
              type="button"
              onClick={() => onBulkUpdateAntiDeleteGroups({ jids: shownJids, enabled: false })}
              className="px-2 py-1 text-[11px] font-medium rounded-md bg-[#17212E] text-slate-400"
            >
              Del OFF
            </button>
            <button
              type="button"
              onClick={() => onBulkUpdateAntiEditGroups({ jids: shownJids, enabled: true })}
              className="px-2 py-1 text-[11px] font-medium rounded-md bg-amber-500/15 text-amber-300"
            >
              Edit ON
            </button>
            <button
              type="button"
              onClick={() => onBulkUpdateAntiEditGroups({ jids: shownJids, enabled: false })}
              className="px-2 py-1 text-[11px] font-medium rounded-md bg-[#17212E] text-slate-400"
            >
              Edit OFF
            </button>
          </div>
        )}
      </div>

      {/* Tight Sorted Group List */}
      <section className="rounded-xl bg-[#111822] border border-slate-800/90 overflow-hidden">
        {groups.length > 0 && (
          <div className="px-3 py-2 bg-[#0A0E14]/70 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[10px] font-mono text-slate-400">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="inline-flex items-center gap-1">
                <span className="w-4 h-4 rounded bg-emerald-500/20 text-emerald-400 font-bold inline-flex items-center justify-center">
                  R
                </span>
                Auto-React
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-4 h-4 rounded bg-sky-500/20 text-sky-400 font-bold inline-flex items-center justify-center">
                  D
                </span>
                Anti-Delete
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-4 h-4 rounded bg-amber-500/20 text-amber-300 font-bold inline-flex items-center justify-center">
                  E
                </span>
                Anti-Edit
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-4 h-4 rounded bg-violet-500/20 text-violet-300 font-bold inline-flex items-center justify-center">
                  W
                </span>
                Welcome/Bye (Admin)
                {!groupGreetingsConfig.masterEnabled && (
                  <span className="ml-1 px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30 text-[9px] font-semibold">
                    Master OFF
                  </span>
                )}
              </span>
            </div>
            <span className="text-slate-500">Tap row for options</span>
          </div>
        )}

        {groups.length === 0 ? (
          <div className="px-5 py-12 text-center space-y-3">
            <Users className="w-7 h-7 text-slate-500 mx-auto" aria-hidden="true" />
            <p className="text-sm font-medium text-slate-200">
              {!connected
                ? 'Pair WhatsApp to load groups'
                : groupsLoading
                ? 'Loading groups...'
                : 'No groups yet'}
            </p>
            {!connected && (
              <button
                type="button"
                onClick={onGoToPair}
                className="min-h-[38px] inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#052E16]"
              >
                <Link2 className="w-3.5 h-3.5" aria-hidden="true" />
                Open Pair
              </button>
            )}
          </div>
        ) : sortedFilteredGroups.length === 0 ? (
          <p className="text-xs text-slate-400 py-8 text-center">No matching groups.</p>
        ) : (
          <div className="divide-y divide-slate-800/80">
            {sortedFilteredGroups.map((group) => {
              const gConfig = config.groups[group.jid] ?? {
                enabled: false,
                mode: 'all' as AutoReactMode,
              };
              const reactOn = gConfig.enabled;
              const delOn = Boolean(antiDeleteConfig.groups[group.jid]);
              const editOn = Boolean(antiEditConfig.groups[group.jid]);
              const greetingSettings =
                groupGreetingsConfig.groups[group.jid] ?? createDefaultGroupGreetingSettings();
              const claim = groupGreetingsConfig.claims[group.jid];
              const claimedByOther = Boolean(
                claim &&
                  connectedAdminJid &&
                  normalizeAdminJid(claim.adminJid) !== normalizeAdminJid(connectedAdminJid)
              );
              const welcomeOn = Boolean(group.isAdmin && !claimedByOther && greetingSettings.enabled);
              const isExpanded = expandedJid === group.jid;

              return (
                <div key={group.jid} className="transition-colors">
                  {/* Single Compact Row */}
                  <div className="px-3 py-2 flex items-center justify-between gap-2 hover:bg-[#17212E]/60">
                    <button
                      type="button"
                      onClick={() => setExpandedJid(isExpanded ? null : group.jid)}
                      className="flex-1 min-w-0 flex items-center gap-2 text-left py-0.5"
                    >
                      <span
                        className={`w-6 h-6 rounded-md flex items-center justify-center shrink-0 ${
                          group.isAdmin
                            ? 'bg-emerald-500/15 text-emerald-400'
                            : 'bg-[#17212E] text-slate-500'
                        }`}
                      >
                        {group.isAdmin ? (
                          <Crown className="w-3 h-3" aria-hidden="true" />
                        ) : (
                          <User className="w-3 h-3" aria-hidden="true" />
                        )}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="text-[13px] font-medium text-slate-100 truncate leading-tight">
                          {group.subject}
                        </p>
                        <p className="text-[10px] font-mono text-slate-500 tabular-nums leading-tight mt-0.5">
                          {group.participantCount} ·{' '}
                          {group.isSuperAdmin
                            ? 'Owner'
                            : group.isAdmin
                            ? 'Admin'
                            : 'Member'}
                          {reactOn ? ` · ${gConfig.mode === 'all' ? 'All' : 'Reply/@'}` : ''}
                          {claimedByOther && claim ? ` · W: ${claim.adminName}` : ''}
                        </p>
                      </div>
                    </button>

                    {/* Tight Direct Toggles (R / D / E / W) */}
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        title={`Auto-React ${reactOn ? 'ON' : 'OFF'}`}
                        aria-label={`Auto-React for ${group.subject}`}
                        aria-pressed={reactOn}
                        onClick={() => onUpdateGroup(group.jid, { enabled: !reactOn })}
                        className={`w-7 h-7 text-[11px] font-mono font-bold rounded-md transition-colors ${
                          reactOn
                            ? 'bg-emerald-500 text-[#052E16]'
                            : 'bg-[#0A0E14] text-slate-500 border border-slate-800 hover:text-slate-300'
                        }`}
                      >
                        R
                      </button>
                      <button
                        type="button"
                        title={`Anti-Delete ${delOn ? 'ON' : 'OFF'}`}
                        aria-label={`Anti-Delete for ${group.subject}`}
                        aria-pressed={delOn}
                        onClick={() => onUpdateAntiDeleteGroup(group.jid, !delOn)}
                        className={`w-7 h-7 text-[11px] font-mono font-bold rounded-md transition-colors ${
                          delOn
                            ? 'bg-sky-400 text-[#062133]'
                            : 'bg-[#0A0E14] text-slate-500 border border-slate-800 hover:text-slate-300'
                        }`}
                      >
                        D
                      </button>
                      <button
                        type="button"
                        title={`Anti-Edit ${editOn ? 'ON' : 'OFF'}`}
                        aria-label={`Anti-Edit for ${group.subject}`}
                        aria-pressed={editOn}
                        onClick={() => onUpdateAntiEditGroup(group.jid, !editOn)}
                        className={`w-7 h-7 text-[11px] font-mono font-bold rounded-md transition-colors ${
                          editOn
                            ? 'bg-amber-400 text-[#1F1402]'
                            : 'bg-[#0A0E14] text-slate-500 border border-slate-800 hover:text-slate-300'
                        }`}
                      >
                        E
                      </button>
                      <button
                        type="button"
                        disabled={!group.isAdmin || claimedByOther || !groupGreetingsConfig.masterEnabled}
                        title={
                          !group.isAdmin
                            ? 'Admin only — members cannot turn on Welcome/Goodbye'
                            : !groupGreetingsConfig.masterEnabled
                            ? 'Group Greetings master is OFF — turn it ON in Automation → Controls'
                            : claimedByOther && claim
                            ? `Already turned ON by admin ${claim.adminName}`
                            : `Welcome/Goodbye ${welcomeOn ? 'ON' : 'OFF'}`
                        }
                        aria-label={`Welcome and Goodbye for ${group.subject}`}
                        aria-pressed={groupGreetingsConfig.masterEnabled && welcomeOn}
                        onClick={() =>
                          void onUpdateGroupGreeting(group.jid, { enabled: !welcomeOn })
                        }
                        className={`w-7 h-7 text-[11px] font-mono font-bold rounded-md transition-colors inline-flex items-center justify-center ${
                          !group.isAdmin || claimedByOther || !groupGreetingsConfig.masterEnabled
                            ? 'bg-[#0A0E14]/50 text-slate-600 border border-slate-800/60 opacity-50 cursor-not-allowed'
                            : welcomeOn
                            ? 'bg-violet-400 text-[#1E1038]'
                            : 'bg-[#0A0E14] text-slate-500 border border-slate-800 hover:text-violet-300'
                        }`}
                      >
                        {!group.isAdmin || claimedByOther ? (
                          <Lock className="w-3 h-3" aria-hidden="true" />
                        ) : (
                          'W'
                        )}
                      </button>
                      <button
                        type="button"
                        aria-label={`More options for ${group.subject}`}
                        onClick={() => setExpandedJid(isExpanded ? null : group.jid)}
                        className="w-5 h-7 flex items-center justify-center text-slate-500 hover:text-slate-300"
                      >
                        <ChevronDown
                          className={`w-3.5 h-3.5 transition-transform ${
                            isExpanded ? 'rotate-180' : ''
                          }`}
                          aria-hidden="true"
                        />
                      </button>
                    </div>
                  </div>

                  {/* Expanded Inline Controls */}
                  {isExpanded && (
                    <div className="px-3 pb-3 pt-2 bg-[#0A0E14]/70 border-t border-slate-800/60 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="inline-flex rounded-lg p-0.5 bg-[#111822] border border-slate-800">
                          <button
                            type="button"
                            onClick={() => onUpdateGroup(group.jid, { mode: 'all' })}
                            className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-md ${
                              gConfig.mode === 'all'
                                ? 'bg-[#17212E] text-emerald-400'
                                : 'text-slate-500'
                            }`}
                          >
                            <MessageSquare className="w-3 h-3" aria-hidden="true" />
                            All
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              onUpdateGroup(group.jid, { mode: 'reply_or_mention' })
                            }
                            className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-md ${
                              gConfig.mode === 'reply_or_mention'
                                ? 'bg-[#17212E] text-emerald-400'
                                : 'text-slate-500'
                            }`}
                          >
                            <AtSign className="w-3 h-3" aria-hidden="true" />
                            Reply/@
                          </button>
                        </div>

                        <div className="text-[10px] font-mono text-slate-400">
                          {group.isAdmin ? (
                            claimedByOther && claim ? (
                              <span className="text-amber-300">
                                Handled by admin {claim.adminName}
                              </span>
                            ) : !groupGreetingsConfig.masterEnabled ? (
                              <span className="text-amber-300">
                                Master OFF — W frozen until enabled in Automation
                              </span>
                            ) : welcomeOn ? (
                              <span className="text-violet-300">
                                Claimed by you · batch {greetingSettings.batchWindowSeconds}s
                              </span>
                            ) : (
                              <span>Admin group · W available</span>
                            )
                          ) : (
                            <span className="text-slate-500">
                              Member only · W locked (Admin only)
                            </span>
                          )}
                        </div>
                      </div>

                      {group.isAdmin && !claimedByOther && (
                        <GroupGreetingInlineEditor
                          settings={greetingSettings}
                          masterEnabled={groupGreetingsConfig.masterEnabled}
                          onSave={(patch) => onUpdateGroupGreeting(group.jid, patch)}
                        />
                      )}

                      {(() => {
                        const sec =
                          groupSecurityConfig.groups[group.jid] ??
                          DEFAULT_GROUP_SECURITY_SETTINGS;
                        const warnMap = groupSecurityConfig.warnings[group.jid] ?? {};
                        const warnEntries = Object.entries(warnMap);
                        return (
                          <div className="rounded-lg bg-[#111822] border border-slate-800/90 p-2.5 space-y-2 text-[11px]">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-semibold text-slate-200">
                                Group Security
                              </span>
                              <label className="inline-flex items-center gap-1.5 text-[10px] font-mono text-slate-400">
                                <span>Warn Limit</span>
                                <input
                                  type="number"
                                  min={1}
                                  max={20}
                                  value={sec.warnLimit}
                                  onChange={(e) => {
                                    const n = Math.max(
                                      1,
                                      Math.min(20, Math.floor(Number(e.target.value) || 3))
                                    );
                                    void onUpdateGroupSecurity(group.jid, { warnLimit: n });
                                  }}
                                  aria-label={`Warn limit for ${group.subject}`}
                                  className="w-12 px-1.5 py-0.5 rounded bg-[#0A0E14] border border-slate-800 text-slate-200 tabular-nums"
                                />
                              </label>
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() =>
                                  void onUpdateGroupSecurity(group.jid, {
                                    antiLinkEnabled: !sec.antiLinkEnabled,
                                  })
                                }
                                aria-pressed={sec.antiLinkEnabled}
                                className={`px-2 py-1 rounded-md font-medium border ${
                                  sec.antiLinkEnabled
                                    ? 'bg-rose-500/20 text-rose-200 border-rose-500/40'
                                    : 'bg-[#0A0E14] text-slate-500 border-slate-800'
                                }`}
                              >
                                Anti-Link {sec.antiLinkEnabled ? 'ON' : 'OFF'}
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  void onUpdateGroupSecurity(group.jid, {
                                    antiBotEnabled: !sec.antiBotEnabled,
                                  })
                                }
                                aria-pressed={sec.antiBotEnabled}
                                className={`px-2 py-1 rounded-md font-medium border ${
                                  sec.antiBotEnabled
                                    ? 'bg-rose-500/20 text-rose-200 border-rose-500/40'
                                    : 'bg-[#0A0E14] text-slate-500 border-slate-800'
                                }`}
                              >
                                Anti-Bot {sec.antiBotEnabled ? 'ON' : 'OFF'}
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  void onUpdateGroupSecurity(group.jid, {
                                    antiStatusEnabled: !sec.antiStatusEnabled,
                                  })
                                }
                                aria-pressed={sec.antiStatusEnabled}
                                className={`px-2 py-1 rounded-md font-medium border ${
                                  sec.antiStatusEnabled
                                    ? 'bg-rose-500/20 text-rose-200 border-rose-500/40'
                                    : 'bg-[#0A0E14] text-slate-500 border-slate-800'
                                }`}
                              >
                                Anti-Status {sec.antiStatusEnabled ? 'ON' : 'OFF'}
                              </button>

                              {warnEntries.length > 0 && (
                                <button
                                  type="button"
                                  onClick={() => void onClearGroupWarnings(group.jid)}
                                  className="ml-auto px-2 py-1 rounded-md font-mono text-[10px] bg-amber-500/15 text-amber-300 border border-amber-500/35 hover:bg-amber-500/25"
                                >
                                  Reset Warns ({warnEntries.length})
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })()}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}

function GroupGreetingInlineEditor({
  settings,
  masterEnabled,
  onSave,
}: {
  settings: GroupGreetingSettings;
  masterEnabled: boolean;
  onSave: (patch: Partial<GroupGreetingSettings>) => Promise<boolean>;
}) {
  const [welcomeEnabled, setWelcomeEnabled] = useState(settings.welcomeEnabled);
  const [goodbyeEnabled, setGoodbyeEnabled] = useState(settings.goodbyeEnabled);
  const [batchWindowSeconds, setBatchWindowSeconds] = useState(settings.batchWindowSeconds);
  const [welcomeTemplate, setWelcomeTemplate] = useState(settings.welcomeTemplate);
  const [goodbyeTemplate, setGoodbyeTemplate] = useState(settings.goodbyeTemplate);
  const [saving, setSaving] = useState(false);

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSave({
        welcomeEnabled,
        goodbyeEnabled,
        batchWindowSeconds,
        welcomeTemplate,
        goodbyeTemplate,
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <fieldset
      disabled={!masterEnabled}
      className={`rounded-lg bg-[#111822] border border-violet-500/25 p-2.5 space-y-2 text-[11px] ${
        !masterEnabled ? 'opacity-50' : ''
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setWelcomeEnabled((v) => !v)}
            className={`px-2 py-1 rounded-md font-medium border disabled:cursor-not-allowed ${
              welcomeEnabled
                ? 'bg-violet-500/20 text-violet-200 border-violet-500/40'
                : 'bg-[#0A0E14] text-slate-500 border-slate-800'
            }`}
          >
            Welcome {welcomeEnabled ? 'ON' : 'OFF'}
          </button>
          <button
            type="button"
            onClick={() => setGoodbyeEnabled((v) => !v)}
            className={`px-2 py-1 rounded-md font-medium border disabled:cursor-not-allowed ${
              goodbyeEnabled
                ? 'bg-violet-500/20 text-violet-200 border-violet-500/40'
                : 'bg-[#0A0E14] text-slate-500 border-slate-800'
            }`}
          >
            Goodbye {goodbyeEnabled ? 'ON' : 'OFF'}
          </button>
        </div>

        <label className="inline-flex items-center gap-1.5 text-[10px] font-mono text-slate-400">
          <span>Batch</span>
          <input
            type="number"
            min={5}
            max={600}
            value={batchWindowSeconds}
            onChange={(e) => setBatchWindowSeconds(Number(e.target.value) || 10)}
            aria-label="Bulk batch window in seconds"
            title="Default 10s sliding wait — resets whenever another person joins or leaves"
            className="w-14 px-1.5 py-0.5 rounded bg-[#0A0E14] border border-slate-800 text-slate-200 tabular-nums disabled:cursor-not-allowed"
          />
          <span>s</span>
        </label>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
        <input
          type="text"
          value={welcomeTemplate}
          onChange={(e) => setWelcomeTemplate(e.target.value)}
          placeholder="Welcome {mentions} to *{group}*! 👋"
          aria-label="Welcome message template"
          className="px-2.5 py-1.5 text-[11px] rounded-md bg-[#0A0E14] border border-slate-800 text-slate-200 focus:outline-none focus:border-violet-400 disabled:cursor-not-allowed"
        />
        <input
          type="text"
          value={goodbyeTemplate}
          onChange={(e) => setGoodbyeTemplate(e.target.value)}
          placeholder="Goodbye {mentions}, take care! 👋"
          aria-label="Goodbye message template"
          className="px-2.5 py-1.5 text-[11px] rounded-md bg-[#0A0E14] border border-slate-800 text-slate-200 focus:outline-none focus:border-violet-400 disabled:cursor-not-allowed"
        />
      </div>

      <div className="flex items-center justify-between gap-2">
        <span className="text-[10px] text-slate-500">
          {masterEnabled ? (
            <>
              Tags: <span className="font-mono text-slate-400">{'{mentions}'}</span>,{' '}
              <span className="font-mono text-slate-400">{'{group}'}</span> · Default 10s sliding batch
            </>
          ) : (
            'Frozen because Group Greetings master is OFF'
          )}
        </span>
        <button
          type="button"
          disabled={saving || !masterEnabled}
          onClick={() => void handleSave()}
          className="px-2.5 py-1 text-[11px] font-semibold rounded-md bg-violet-400 hover:bg-violet-300 disabled:opacity-50 disabled:cursor-not-allowed text-[#1E1038]"
        >
          {saving ? 'Saving...' : 'Save W'}
        </button>
      </div>
    </fieldset>
  );
}
