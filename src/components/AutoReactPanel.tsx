import { useMemo, useState, type FormEvent } from 'react';
import {
  AtSign,
  BellOff,
  BookOpen,
  Crown,
  Download,
  Eye,
  Heart,
  MessageSquare,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  Sparkles,
  Sticker,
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
import { type TagAllLogEntry } from '../utils/tagAll';
import {
  type AntiDeleteConfig,
  type AntiDeleteLogEntry,
} from '../utils/antiDelete';
import { type SendStatusLogEntry } from '../utils/sendStatus';
import {
  type AntiEditConfig,
  type AntiEditLogEntry,
} from '../utils/antiEdit';
import {
  type StatusAutomationConfig,
  type StatusAutomationLogEntry,
} from '../utils/statusAutomation';
import { type StickerLogEntry } from '../utils/stickers';

const STARTER_EMOJIS = [
  '🔥', '😂', '❤️', '👍', '😍',
  '💯', '🙌', '👏', '✨', '🤩',
  '😎', '🥳', '💪', '🙏', '🎉',
  '⚡', '💎', '👑', '🚀', '🤝',
];

type GroupFilter = 'all' | 'admin' | 'member' | 'enabled';

interface AutoReactPanelProps {
  connected: boolean;
  config: AutoReactConfig;
  groups: WhatsAppGroupSummary[];
  groupsLoading: boolean;
  groupsLastUpdatedAt: string | null;
  logs: AutoReactLogEntry[];
  tagAllLogs: TagAllLogEntry[];
  antiDeleteConfig: AntiDeleteConfig;
  antiDeleteLogs: AntiDeleteLogEntry[];
  antiEditConfig: AntiEditConfig;
  antiEditLogs: AntiEditLogEntry[];
  statusAutomationConfig: StatusAutomationConfig;
  statusAutomationLogs: StatusAutomationLogEntry[];
  sendStatusLogs: SendStatusLogEntry[];
  stickerLogs: StickerLogEntry[];
  onRefreshGroups: () => void;
  onUpdateEmojis: (emojis: string[]) => void;
  onUpdateGroup: (jid: string, patch: { enabled?: boolean; mode?: AutoReactMode }) => void;
  onBulkUpdateGroups: (params: {
    jids: string[];
    enabled?: boolean;
    mode?: AutoReactMode;
  }) => void;
  onUpdateAntiDeleteDirect: (enabled: boolean) => void;
  onUpdateAntiDeleteGroup: (jid: string, enabled: boolean) => void;
  onBulkUpdateAntiDeleteGroups: (params: { jids: string[]; enabled: boolean }) => void;
  onUpdateAntiEditDirect: (enabled: boolean) => void;
  onUpdateAntiEditGroup: (jid: string, enabled: boolean) => void;
  onBulkUpdateAntiEditGroups: (params: { jids: string[]; enabled: boolean }) => void;
  onUpdateStatusAutomation: (patch: Partial<StatusAutomationConfig>) => void;
}

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], { hour12: false });
  } catch {
    return iso;
  }
}

export function AutoReactPanel({
  connected,
  config,
  groups,
  groupsLoading,
  groupsLastUpdatedAt,
  logs,
  tagAllLogs,
  antiDeleteConfig,
  antiDeleteLogs,
  antiEditConfig,
  antiEditLogs,
  statusAutomationConfig,
  statusAutomationLogs,
  sendStatusLogs,
  stickerLogs,
  onRefreshGroups,
  onUpdateEmojis,
  onUpdateGroup,
  onBulkUpdateGroups,
  onUpdateAntiDeleteDirect,
  onUpdateAntiDeleteGroup,
  onBulkUpdateAntiDeleteGroups,
  onUpdateAntiEditDirect,
  onUpdateAntiEditGroup,
  onBulkUpdateAntiEditGroups,
  onUpdateStatusAutomation,
}: AutoReactPanelProps) {
  const [emojiInput, setEmojiInput] = useState('');
  const [emojiNotice, setEmojiNotice] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [groupFilter, setGroupFilter] = useState<GroupFilter>('all');

  const stats = useMemo(() => {
    const adminCount = groups.filter((g) => g.isAdmin).length;
    const memberCount = groups.length - adminCount;
    const enabledCount = groups.filter((g) => config.groups[g.jid]?.enabled).length;
    const antiDeleteGroupCount = groups.filter((g) =>
      Boolean(antiDeleteConfig.groups[g.jid])
    ).length;
    const antiEditGroupCount = groups.filter((g) =>
      Boolean(antiEditConfig.groups[g.jid])
    ).length;
    return {
      adminCount,
      memberCount,
      enabledCount,
      antiDeleteGroupCount,
      antiEditGroupCount,
    };
  }, [groups, config.groups, antiDeleteConfig.groups, antiEditConfig.groups]);

  const filteredGroups = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return groups.filter((g) => {
      if (groupFilter === 'admin' && !g.isAdmin) return false;
      if (groupFilter === 'member' && g.isAdmin) return false;
      if (groupFilter === 'enabled' && !config.groups[g.jid]?.enabled) return false;
      if (query && !g.subject.toLowerCase().includes(query) && !g.jid.includes(query)) {
        return false;
      }
      return true;
    });
  }, [groups, groupFilter, searchQuery, config.groups]);

  const handleAddEmojis = (e: FormEvent) => {
    e.preventDefault();
    const incoming = parseEmojiPool(emojiInput, MAX_AUTO_REACT_EMOJIS);
    if (incoming.length === 0) {
      setEmojiNotice('Paste one or more emojis (e.g. 🔥 😂 ❤️ 👍).');
      return;
    }
    const merged = parseEmojiPool([...config.emojis, ...incoming], MAX_AUTO_REACT_EMOJIS);
    const addedCount = merged.length - config.emojis.length;
    if (addedCount === 0) {
      setEmojiNotice(
        config.emojis.length >= MAX_AUTO_REACT_EMOJIS
          ? `Limit reached (${MAX_AUTO_REACT_EMOJIS} emojis max). Remove one first.`
          : 'Those emojis are already in your pool.'
      );
      return;
    }
    onUpdateEmojis(merged);
    setEmojiInput('');
    setEmojiNotice(
      merged.length >= MAX_AUTO_REACT_EMOJIS
        ? `Added ${addedCount}. Pool is full at ${MAX_AUTO_REACT_EMOJIS} emojis.`
        : null
    );
  };

  const handleRemoveEmoji = (target: string) => {
    setEmojiNotice(null);
    onUpdateEmojis(config.emojis.filter((item) => item !== target));
  };

  const handleUsePreset = () => {
    setEmojiNotice(null);
    onUpdateEmojis(STARTER_EMOJIS.slice(0, MAX_AUTO_REACT_EMOJIS));
  };

  const handleClearEmojis = () => {
    setEmojiNotice(null);
    onUpdateEmojis([]);
  };

  const shownJids = filteredGroups.map((g) => g.jid);

  return (
    <section
      aria-label="Universal Auto-React Manager"
      className="rounded-xl bg-[#050b06]/88 backdrop-blur-md border border-emerald-500/25 overflow-hidden"
    >
      {/* Header */}
      <div className="px-5 py-4 border-b border-emerald-500/20 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
            <h2 className="text-base font-semibold text-emerald-50">
              Auto-React, Anti-Delete &amp; Anti-Edit
            </h2>
          </div>
          <p className="text-xs text-emerald-300/75">
            Universal random {MAX_AUTO_REACT_EMOJIS}-emoji Auto-React pool, per-group toggles, unified 1v1 Anti-Delete / Anti-Edit, Status Auto-View &amp; Auto-Like, and sticker commands.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <span className="text-xs font-mono text-emerald-300 tabular-nums whitespace-nowrap">
            {config.emojis.length}/{MAX_AUTO_REACT_EMOJIS} emojis · {stats.enabledCount}/{groups.length} active
          </span>
          <button
            type="button"
            disabled={!connected || groupsLoading}
            onClick={onRefreshGroups}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-[#031207] transition-colors whitespace-nowrap"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${groupsLoading ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            {groupsLoading ? 'Loading Groups...' : 'Refresh Groups'}
          </button>
        </div>
      </div>

      {/* Universal Random 20-Emoji Pool */}
      <div className="px-5 py-4 border-b border-emerald-500/20 bg-[#030704]/60 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-emerald-300">
              Universal Emoji Pool ({config.emojis.length} / {MAX_AUTO_REACT_EMOJIS})
            </h3>
            <p className="text-[11px] text-emerald-200/70 mt-0.5">
              Every enabled group picks a random emoji from this list for each reaction.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleUsePreset}
              className="px-2.5 py-1 text-[11px] font-medium rounded-md bg-emerald-950/70 hover:bg-emerald-900/70 text-emerald-200 border border-emerald-500/25 transition-colors whitespace-nowrap"
            >
              Fill 20 Preset
            </button>
            {config.emojis.length > 0 && (
              <button
                type="button"
                onClick={handleClearEmojis}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-md bg-rose-950/40 hover:bg-rose-900/50 text-rose-200 border border-rose-500/25 transition-colors whitespace-nowrap"
              >
                <Trash2 className="w-3 h-3" aria-hidden="true" />
                Clear
              </button>
            )}
          </div>
        </div>

        <form onSubmit={handleAddEmojis} className="flex flex-col sm:flex-row gap-2">
          <input
            type="text"
            value={emojiInput}
            onChange={(e) => setEmojiInput(e.target.value)}
            placeholder="Paste or type up to 20 emojis (e.g. 🔥 😂 ❤️ 👍 😍)"
            aria-label="Add emojis to universal pool"
            className="flex-1 min-w-0 px-3 py-2 text-sm rounded-lg bg-[#030704]/90 border border-emerald-500/25 text-emerald-50 placeholder:text-emerald-500/45 focus:outline-none focus:border-emerald-400"
          />
          <button
            type="submit"
            disabled={config.emojis.length >= MAX_AUTO_REACT_EMOJIS}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-[#031207] transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            Add Emojis
          </button>
        </form>

        {emojiNotice && (
          <p className="text-[11px] font-mono text-amber-300">{emojiNotice}</p>
        )}

        {config.emojis.length === 0 ? (
          <p className="text-xs text-amber-200/85 bg-amber-950/30 border border-amber-500/25 rounded-lg px-3 py-2">
            No emojis added yet. Paste up to 20 emojis above or tap <strong>Fill 20 Preset</strong> so auto-react can start reacting.
          </p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {config.emojis.map((emoji) => (
              <span
                key={emoji}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#050b06] border border-emerald-500/30 text-lg leading-none"
              >
                <span>{emoji}</span>
                <button
                  type="button"
                  onClick={() => handleRemoveEmoji(emoji)}
                  aria-label={`Remove ${emoji}`}
                  className="text-emerald-400/70 hover:text-rose-300 transition-colors"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Groups List (Both Admin & Non-Admin) */}
      <div className="p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          {/* Filter Pills */}
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'all', label: `All (${groups.length})` },
                { id: 'admin', label: `Admin (${stats.adminCount})` },
                { id: 'member', label: `Member (${stats.memberCount})` },
                { id: 'enabled', label: `Active (${stats.enabledCount})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setGroupFilter(tab.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                  groupFilter === tab.id
                    ? 'bg-emerald-500 text-[#031207] border-emerald-400 font-semibold'
                    : 'bg-[#030704]/80 text-emerald-200/80 border-emerald-500/20 hover:text-emerald-50'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Search & Bulk Actions */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 sm:flex-initial">
              <Search
                className="w-3.5 h-3.5 text-emerald-400/75 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search groups..."
                aria-label="Search WhatsApp groups"
                className="w-full sm:w-48 pl-8 pr-3 py-1.5 text-xs rounded-lg bg-[#030704]/90 border border-emerald-500/25 text-emerald-50 placeholder:text-emerald-500/45 focus:outline-none focus:border-emerald-400"
              />
            </div>

            {shownJids.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={() => onBulkUpdateGroups({ jids: shownJids, enabled: true })}
                  className="px-2.5 py-1.5 text-[11px] font-medium rounded-md bg-emerald-950/70 hover:bg-emerald-900/70 text-emerald-200 border border-emerald-500/25 transition-colors whitespace-nowrap"
                >
                  React ON
                </button>
                <button
                  type="button"
                  onClick={() => onBulkUpdateGroups({ jids: shownJids, enabled: false })}
                  className="px-2.5 py-1.5 text-[11px] font-medium rounded-md bg-emerald-950/40 hover:bg-emerald-950/70 text-emerald-200/80 border border-emerald-500/20 transition-colors whitespace-nowrap"
                >
                  React OFF
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onBulkUpdateAntiDeleteGroups({ jids: shownJids, enabled: true })
                  }
                  className="px-2.5 py-1.5 text-[11px] font-medium rounded-md bg-cyan-950/60 hover:bg-cyan-900/60 text-cyan-200 border border-cyan-500/30 transition-colors whitespace-nowrap"
                >
                  Anti-Del ON
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onBulkUpdateAntiDeleteGroups({ jids: shownJids, enabled: false })
                  }
                  className="px-2.5 py-1.5 text-[11px] font-medium rounded-md bg-cyan-950/30 hover:bg-cyan-950/60 text-cyan-200/75 border border-cyan-500/20 transition-colors whitespace-nowrap"
                >
                  Anti-Del OFF
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onBulkUpdateAntiEditGroups({ jids: shownJids, enabled: true })
                  }
                  className="px-2.5 py-1.5 text-[11px] font-medium rounded-md bg-amber-950/60 hover:bg-amber-900/60 text-amber-200 border border-amber-500/30 transition-colors whitespace-nowrap"
                >
                  Edit ON
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onBulkUpdateAntiEditGroups({ jids: shownJids, enabled: false })
                  }
                  className="px-2.5 py-1.5 text-[11px] font-medium rounded-md bg-amber-950/30 hover:bg-amber-950/60 text-amber-200/75 border border-amber-500/20 transition-colors whitespace-nowrap"
                >
                  Edit OFF
                </button>
              </>
            )}
          </div>
        </div>

        {groupsLastUpdatedAt && (
          <p className="text-[11px] font-mono text-emerald-400/70">
            Last synced at {formatTime(groupsLastUpdatedAt)}
          </p>
        )}

        {groups.length === 0 ? (
          <div className="rounded-lg bg-[#030704]/70 border border-emerald-500/20 px-5 py-10 text-center space-y-2">
            <Users className="w-6 h-6 text-emerald-400/70 mx-auto" aria-hidden="true" />
            <p className="text-sm font-medium text-emerald-100">
              {!connected
                ? 'Connect WhatsApp to load all your groups'
                : groupsLoading
                ? 'Loading all your WhatsApp groups (Admin & Member)...'
                : 'No groups loaded yet'}
            </p>
            <p className="text-xs text-emerald-300/70 max-w-md mx-auto">
              Once connected, CipherBot automatically loads every group you belong to — whether you are an Admin or a regular Member.
            </p>
          </div>
        ) : filteredGroups.length === 0 ? (
          <p className="text-xs text-emerald-300/75 py-6 text-center">
            No groups match your current filter or search.
          </p>
        ) : (
          <div className="terminal-scroll max-h-[420px] overflow-y-auto divide-y divide-emerald-500/15 rounded-lg border border-emerald-500/20 bg-[#030704]/75">
            {filteredGroups.map((group) => {
              const gConfig = config.groups[group.jid] ?? {
                enabled: false,
                mode: 'all' as AutoReactMode,
              };
              return (
                <div
                  key={group.jid}
                  className="px-4 py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3 hover:bg-emerald-950/25 transition-colors"
                >
                  {/* Left: Group Name, Role Badge & Count */}
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-medium text-emerald-50 truncate">
                        {group.subject}
                      </span>
                      {group.isAdmin ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-mono font-semibold uppercase tracking-wide rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/35 whitespace-nowrap">
                          <Crown className="w-3 h-3" aria-hidden="true" />
                          {group.isSuperAdmin ? 'Owner / Admin' : 'Admin'}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-mono font-medium uppercase tracking-wide rounded bg-slate-800/70 text-emerald-100/70 border border-emerald-500/15 whitespace-nowrap">
                          <User className="w-3 h-3" aria-hidden="true" />
                          Member
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] font-mono text-emerald-400/70 truncate">
                      {group.participantCount} members · {group.jid}
                    </p>
                  </div>

                  {/* Right: Mode Selector + Toggle */}
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <div className="inline-flex rounded-md p-0.5 bg-[#050b06] border border-emerald-500/25">
                      <button
                        type="button"
                        onClick={() => onUpdateGroup(group.jid, { mode: 'all' })}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                          gConfig.mode === 'all'
                            ? 'bg-emerald-500/25 text-emerald-200 border border-emerald-400/40'
                            : 'text-emerald-200/65 hover:text-emerald-100 border border-transparent'
                        }`}
                      >
                        <MessageSquare className="w-3 h-3" aria-hidden="true" />
                        All Messages
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateGroup(group.jid, { mode: 'reply_or_mention' })
                        }
                        className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                          gConfig.mode === 'reply_or_mention'
                            ? 'bg-emerald-500/25 text-emerald-200 border border-emerald-400/40'
                            : 'text-emerald-200/65 hover:text-emerald-100 border border-transparent'
                        }`}
                      >
                        <AtSign className="w-3 h-3" aria-hidden="true" />
                        Reply / @Tag
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        onUpdateGroup(group.jid, { enabled: !gConfig.enabled })
                      }
                      aria-pressed={gConfig.enabled}
                      className={`px-3 py-1.5 text-xs font-mono font-semibold rounded-md border transition-colors whitespace-nowrap min-w-[92px] ${
                        gConfig.enabled
                          ? 'bg-emerald-500 text-[#031207] border-emerald-400 hover:bg-emerald-400'
                          : 'bg-[#050b06] text-emerald-300/75 border-emerald-500/25 hover:border-emerald-400/50 hover:text-emerald-100'
                      }`}
                    >
                      {gConfig.enabled ? 'React: ON' : 'React: OFF'}
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        onUpdateAntiDeleteGroup(
                          group.jid,
                          !Boolean(antiDeleteConfig.groups[group.jid])
                        )
                      }
                      aria-pressed={Boolean(antiDeleteConfig.groups[group.jid])}
                      className={`px-3 py-1.5 text-xs font-mono font-semibold rounded-md border transition-colors whitespace-nowrap min-w-[104px] ${
                        antiDeleteConfig.groups[group.jid]
                          ? 'bg-cyan-400 text-[#031215] border-cyan-300 hover:bg-cyan-300'
                          : 'bg-[#050b06] text-cyan-200/70 border-cyan-500/25 hover:border-cyan-400/50 hover:text-cyan-100'
                      }`}
                    >
                      {antiDeleteConfig.groups[group.jid]
                        ? 'Anti-Del: ON'
                        : 'Anti-Del: OFF'}
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        onUpdateAntiEditGroup(
                          group.jid,
                          !Boolean(antiEditConfig.groups[group.jid])
                        )
                      }
                      aria-pressed={Boolean(antiEditConfig.groups[group.jid])}
                      className={`px-3 py-1.5 text-xs font-mono font-semibold rounded-md border transition-colors whitespace-nowrap min-w-[90px] ${
                        antiEditConfig.groups[group.jid]
                          ? 'bg-amber-400 text-[#191103] border-amber-300 hover:bg-amber-300'
                          : 'bg-[#050b06] text-amber-200/70 border-amber-500/25 hover:border-amber-400/50 hover:text-amber-100'
                      }`}
                    >
                      {antiEditConfig.groups[group.jid] ? 'Edit: ON' : 'Edit: OFF'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Live Auto-React Activity Strip */}
      {logs.length > 0 && (
        <div className="px-5 py-3.5 border-t border-emerald-500/20 bg-[#030704]/60 space-y-2">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-emerald-200">Recent Auto-Reactions</span>
            <span className="font-mono text-[11px] text-emerald-400/75 tabular-nums">
              {logs.length} recent
            </span>
          </div>
          <div className="terminal-scroll max-h-40 overflow-y-auto space-y-1.5">
            {logs.slice(0, 12).map((entry) => (
              <div
                key={entry.id}
                className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono px-2.5 py-1.5 rounded bg-[#050b06]/90 border border-emerald-500/15"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-sm leading-none">{entry.emoji}</span>
                  <span className="text-emerald-100 truncate">{entry.chatLabel}</span>
                  <span
                    className={
                      entry.status === 'error' ? 'text-rose-400' : 'text-emerald-400/85'
                    }
                  >
                    {entry.status === 'error'
                      ? `Failed: ${entry.error || 'error'}`
                      : entry.reason === 'reply'
                      ? '· reply'
                      : entry.reason === 'mention'
                      ? '· @tag'
                      : '· all'}
                  </span>
                </div>
                <span className="text-emerald-400/70 tabular-nums shrink-0">
                  {formatTime(entry.timestamp)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Anti-Delete & Anti-Edit (Groups + All 1v1 Chats → Self DM) */}
      <div className="px-5 py-4 border-t border-emerald-500/20 bg-[#030704]/70 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5 max-w-2xl">
            <div className="flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-cyan-300 shrink-0" aria-hidden="true" />
              <h3 className="text-sm font-semibold text-emerald-50">
                Anti-Delete &amp; Anti-Edit (Groups &amp; 1v1 → Self DM)
              </h3>
            </div>
            <p className="text-xs text-emerald-300/75">
              Catches deleted messages (text, photo, video, voice note, sticker, document) and edited messages (Before vs. After) and sends them to your Self DM with the sender&rsquo;s real display name, chat/group, and timestamps. Never forwards deleted or edited statuses.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() =>
                onUpdateAntiDeleteDirect(!antiDeleteConfig.directChatsEnabled)
              }
              aria-pressed={antiDeleteConfig.directChatsEnabled}
              className={`px-3 py-2 text-xs font-mono font-semibold rounded-lg border transition-colors whitespace-nowrap ${
                antiDeleteConfig.directChatsEnabled
                  ? 'bg-cyan-400 text-[#031215] border-cyan-300 hover:bg-cyan-300'
                  : 'bg-[#050b06] text-cyan-200 border-cyan-500/35 hover:border-cyan-300'
              }`}
            >
              {antiDeleteConfig.directChatsEnabled
                ? '1v1 Anti-Del: ON'
                : '1v1 Anti-Del: OFF'}
            </button>

            <button
              type="button"
              onClick={() =>
                onUpdateAntiEditDirect(!antiEditConfig.directChatsEnabled)
              }
              aria-pressed={antiEditConfig.directChatsEnabled}
              className={`px-3 py-2 text-xs font-mono font-semibold rounded-lg border transition-colors whitespace-nowrap ${
                antiEditConfig.directChatsEnabled
                  ? 'bg-amber-400 text-[#191103] border-amber-300 hover:bg-amber-300'
                  : 'bg-[#050b06] text-amber-200 border-amber-500/35 hover:border-amber-300'
              }`}
            >
              {antiEditConfig.directChatsEnabled
                ? '1v1 Anti-Edit: ON'
                : '1v1 Anti-Edit: OFF'}
            </button>
          </div>
        </div>

        <p className="text-[11px] font-mono text-emerald-400/70">
          Groups ON: Anti-Del {stats.antiDeleteGroupCount}/{groups.length} · Anti-Edit {stats.antiEditGroupCount}/{groups.length}. Each 1v1 switch covers all private chats together (archived or unarchived) and excludes statuses.
        </p>

        {antiDeleteLogs.length > 0 && (
          <div className="terminal-scroll max-h-56 overflow-y-auto space-y-2 pt-1">
            {antiDeleteLogs.slice(0, 15).map((entry) => (
              <div
                key={entry.id}
                className="px-3 py-2 rounded-lg bg-[#050b06]/90 border border-cyan-500/20 space-y-1.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <span
                      className={
                        entry.status === 'recovered'
                          ? 'text-cyan-300 font-semibold'
                          : entry.status === 'missing'
                          ? 'text-amber-300 font-semibold'
                          : 'text-rose-400 font-semibold'
                      }
                    >
                      {entry.status === 'recovered'
                        ? 'RECOVERED'
                        : entry.status === 'missing'
                        ? 'NOT CACHED'
                        : 'ERROR'}
                    </span>
                    <span className="text-emerald-50 font-semibold">
                      {entry.senderName}
                    </span>
                    {entry.senderPhone && !entry.senderName.includes(entry.senderPhone) && (
                      <span className="text-emerald-400/70">{entry.senderPhone}</span>
                    )}
                    <span className="text-cyan-200/80">
                      · {entry.isGroup ? `Group: ${entry.chatLabel}` : '1v1 Private Chat'}
                    </span>
                    <span className="text-emerald-300/75 uppercase">
                      · {entry.messageType}
                    </span>
                  </div>
                  <span className="text-emerald-400/70 tabular-nums shrink-0">
                    {formatTime(entry.timestamp)}
                  </span>
                </div>

                {(entry.textPreview || entry.caption) && (
                  <p className="text-xs text-emerald-100/90 break-words">
                    {entry.textPreview || entry.caption}
                  </p>
                )}

                {entry.error && (
                  <p className="text-[11px] font-mono text-amber-300/90">{entry.error}</p>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
                  <span
                    className={
                      entry.dmStatus === 'sent'
                        ? 'text-emerald-400/85'
                        : entry.dmStatus === 'failed'
                        ? 'text-rose-400'
                        : 'text-emerald-400/60'
                    }
                  >
                    {entry.dmStatus === 'sent'
                      ? 'Sent to Self DM'
                      : entry.dmStatus === 'failed'
                      ? `DM failed: ${entry.dmError || 'error'}`
                      : 'DM skipped'}
                  </span>

                  {entry.mediaUrl && (
                    <a
                      href={entry.mediaUrl}
                      download={entry.filename || undefined}
                      className="inline-flex items-center gap-1 text-cyan-300 hover:text-cyan-200 underline underline-offset-2"
                    >
                      <Download className="w-3 h-3" aria-hidden="true" />
                      Download recovered {entry.messageType}
                    </a>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      {/* Anti-Edit Logs */}
        {antiEditLogs.length > 0 && (
          <div className="space-y-1.5 pt-1">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-200">
              <Pencil className="w-3.5 h-3.5 text-amber-300" aria-hidden="true" />
              Caught Edited Messages
            </div>
            <div className="terminal-scroll max-h-48 overflow-y-auto space-y-2">
              {antiEditLogs.slice(0, 12).map((entry) => (
                <div
                  key={entry.id}
                  className="px-3 py-2 rounded-lg bg-[#050b06]/90 border border-amber-500/20 space-y-1 text-[11px] font-mono"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <span className="text-amber-300 font-semibold">EDITED</span>
                      <span className="text-emerald-50 font-semibold">{entry.senderName}</span>
                      <span className="text-amber-200/80">
                        · {entry.isGroup ? `Group: ${entry.chatLabel}` : '1v1 Private Chat'}
                      </span>
                    </div>
                    <span className="text-emerald-400/70 tabular-nums shrink-0">
                      {formatTime(entry.timestamp)}
                    </span>
                  </div>
                  <p className="text-rose-200/85 break-words">Before: {entry.beforeText}</p>
                  <p className="text-emerald-200 break-words">After: {entry.afterText}</p>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Dedicated Status Automation (Separate from Auto-React) */}
      <div className="px-5 py-4 border-t border-emerald-500/20 bg-[#030704]/72 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5 max-w-2xl">
            <div className="flex items-center gap-2">
              <Eye className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
              <h3 className="text-sm font-semibold text-emerald-50">
                Status Automation (Auto-View &amp; Auto-Like)
              </h3>
            </div>
            <p className="text-xs text-emerald-300/75">
              Automatically mark contacts&rsquo; statuses as viewed. Turn on Auto-View first to unlock Auto-Like Status directly underneath (separate from group Auto-React). Deleted statuses are never sent to your Self DM.
            </p>
          </div>

          <button
            type="button"
            onClick={() =>
              onUpdateStatusAutomation({
                autoViewEnabled: !statusAutomationConfig.autoViewEnabled,
              })
            }
            aria-pressed={statusAutomationConfig.autoViewEnabled}
            className={`px-3.5 py-2 text-xs font-mono font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
              statusAutomationConfig.autoViewEnabled
                ? 'bg-emerald-500 text-[#031207] border-emerald-400 hover:bg-emerald-400'
                : 'bg-[#050b06] text-emerald-200 border-emerald-500/35 hover:border-emerald-300'
            }`}
          >
            {statusAutomationConfig.autoViewEnabled
              ? 'Auto-View Status: ON'
              : 'Auto-View Status: OFF'}
          </button>
        </div>

        {/* Nested Auto-Like Status (Strictly Under Auto-View — Green Heart Like Only, NOT Emoji Reaction) */}
        <div
          className={`ml-0 sm:ml-5 pl-3.5 border-l-2 py-2 flex flex-wrap items-center justify-between gap-3 transition-opacity ${
            statusAutomationConfig.autoViewEnabled
              ? 'border-emerald-400/50 opacity-100'
              : 'border-emerald-500/15 opacity-55'
          }`}
        >
          <div className="flex flex-wrap items-center gap-2.5 max-w-xl">
            <Heart
              className={`w-4 h-4 shrink-0 ${
                statusAutomationConfig.autoViewEnabled && statusAutomationConfig.autoLikeEnabled
                  ? 'text-emerald-400 fill-emerald-400'
                  : 'text-emerald-400/70'
              }`}
              aria-hidden="true"
            />
            <div className="text-xs">
              <p className="font-semibold text-emerald-100">
                Auto-Like Status (💚 Heart Like Only — Not Emoji React)
              </p>
              <p className="text-[11px] text-emerald-300/70">
                {statusAutomationConfig.autoViewEnabled
                  ? 'Taps the green heart Like only after each status is viewed. No thumbs-up or emoji reactions.'
                  : 'Turn on Auto-View Status above to enable Auto-Like.'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-[#050b06] border border-emerald-500/30 text-[11px] font-mono text-emerald-300 whitespace-nowrap">
              <span aria-hidden="true">💚</span>
              <span>Like Only</span>
            </span>

            <button
              type="button"
              disabled={!statusAutomationConfig.autoViewEnabled}
              onClick={() =>
                onUpdateStatusAutomation({
                  autoLikeEnabled: !statusAutomationConfig.autoLikeEnabled,
                })
              }
              aria-pressed={statusAutomationConfig.autoLikeEnabled}
              className={`px-3 py-1.5 text-xs font-mono font-semibold rounded-md border transition-colors whitespace-nowrap disabled:cursor-not-allowed ${
                statusAutomationConfig.autoViewEnabled &&
                statusAutomationConfig.autoLikeEnabled
                  ? 'bg-emerald-500 text-[#031207] border-emerald-300 hover:bg-emerald-400'
                  : 'bg-[#050b06] text-emerald-200/75 border-emerald-500/25'
              }`}
            >
              {statusAutomationConfig.autoViewEnabled &&
              statusAutomationConfig.autoLikeEnabled
                ? 'Auto-Like: ON (💚)'
                : 'Auto-Like: OFF'}
            </button>
          </div>
        </div>

        {statusAutomationLogs.length > 0 && (
          <div className="terminal-scroll max-h-32 overflow-y-auto space-y-1.5 pt-1">
            {statusAutomationLogs.slice(0, 10).map((entry) => (
              <div
                key={entry.id}
                className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono px-2.5 py-1.5 rounded bg-[#050b06]/90 border border-emerald-500/15"
              >
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <span className="text-emerald-300 font-semibold">
                    {entry.liked ? 'LIKED 💚' : entry.viewed ? 'VIEWED' : 'ERR'}
                  </span>
                  <span className="text-emerald-100 truncate">{entry.posterName}</span>
                  <span className="text-emerald-400/75 uppercase">· {entry.statusType}</span>
                  {entry.error && (
                    <span className="text-rose-300/90">· {entry.error}</span>
                  )}
                </div>
                <span className="text-emerald-400/70 tabular-nums shrink-0">
                  {formatTime(entry.timestamp)}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Bot Commands (.menu) & Command Logs */}
      <div className="px-5 py-4 border-t border-emerald-500/20 bg-[#030704]/75 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
            <h3 className="text-sm font-semibold text-emerald-50">
              Bot Commands (<span className="font-mono text-emerald-300">.menu</span>)
            </h3>
          </div>
          <span className="text-[11px] font-mono text-emerald-300 bg-emerald-500/15 border border-emerald-500/30 rounded px-2.5 py-1 whitespace-nowrap">
            6 Active Commands · 3 Live Modules
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
          <div className="rounded-lg bg-[#050b06]/90 border border-emerald-500/20 p-3 space-y-1">
            <p className="font-mono font-semibold text-emerald-300">.menu</p>
            <p className="text-emerald-200/75 text-[11px] leading-relaxed">
              Shows all available commands and live Auto-React / Anti-Delete / Anti-Edit / Status settings right in WhatsApp.
            </p>
          </div>
          <div className="rounded-lg bg-[#050b06]/90 border border-emerald-500/20 p-3 space-y-1">
            <p className="font-mono font-semibold text-emerald-300">.send</p>
            <p className="text-emerald-200/75 text-[11px] leading-relaxed">
              Reply to any status (photo, video, text, or audio) to send it cleanly to that chat with no extra text. Deletes .send instantly.
            </p>
          </div>
          <div className="rounded-lg bg-[#050b06]/90 border border-emerald-500/20 p-3 space-y-1">
            <p className="font-mono font-semibold text-emerald-300">.sticker</p>
            <p className="text-emerald-200/75 text-[11px] leading-relaxed">
              Reply to a photo or video — makes a full square 512×512 sticker (no side bars, up to 10s animation + 30s sound) while keeping the full original file saved privately.
            </p>
          </div>
          <div className="rounded-lg bg-[#050b06]/90 border border-emerald-500/20 p-3 space-y-1">
            <p className="font-mono font-semibold text-emerald-300">.antisticker</p>
            <p className="text-emerald-200/75 text-[11px] leading-relaxed">
              Reply to a sticker (never photos/videos) — if it was made with .sticker, restores the FULL uncropped original photo/video &amp; sound (even after forwarding). Otherwise converts cleanly.
            </p>
          </div>
          <div className="rounded-lg bg-[#050b06]/90 border border-emerald-500/20 p-3 space-y-1">
            <p className="font-mono font-semibold text-emerald-300">.tagall [message]</p>
            <p className="text-emerald-200/75 text-[11px] leading-relaxed">
              Silent hidden mention (hidetag) for all group members. Admin or member; deletes command instantly.
            </p>
          </div>
          <div className="rounded-lg bg-[#050b06]/90 border border-emerald-500/20 p-3 space-y-1">
            <p className="font-mono font-semibold text-emerald-300">open / .open</p>
            <p className="text-emerald-200/75 text-[11px] leading-relaxed">
              Reply to a View-Once photo, video, or voice note to save on website and forward to Self DM.
            </p>
          </div>
        </div>

        {stickerLogs.length > 0 && (
          <div className="space-y-1.5 pt-1">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-emerald-200">
              <Sticker className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
              Recent .sticker / .antisticker Runs
            </div>
            <div className="terminal-scroll max-h-36 overflow-y-auto space-y-1.5">
              {stickerLogs.slice(0, 12).map((entry) => (
                <div
                  key={entry.id}
                  className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono px-2.5 py-1.5 rounded bg-[#050b06]/90 border border-emerald-500/15"
                >
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <span
                      className={
                        entry.status === 'error'
                          ? 'text-rose-400 font-semibold'
                          : 'text-emerald-300 font-semibold'
                      }
                    >
                      {entry.command}
                    </span>
                    <span className="text-emerald-100 truncate">{entry.chatLabel}</span>
                    <span className="text-emerald-400/80">
                      {entry.status === 'error'
                        ? `· ${entry.error || 'failed'}`
                        : `· ${entry.sourceType} → ${entry.outputType}`}
                    </span>
                    {entry.note && (
                      <span className="text-amber-300/90">· {entry.note}</span>
                    )}
                  </div>
                  <span className="text-emerald-400/70 tabular-nums shrink-0">
                    {formatTime(entry.timestamp)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {sendStatusLogs.length > 0 && (
          <div className="space-y-1.5 pt-1">
            <div className="text-[11px] font-semibold text-emerald-200">
              Recent .send Status Runs
            </div>
            <div className="terminal-scroll max-h-36 overflow-y-auto space-y-1.5">
              {sendStatusLogs.slice(0, 12).map((entry) => (
                <div
                  key={entry.id}
                  className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono px-2.5 py-1.5 rounded bg-[#050b06]/90 border border-emerald-500/15"
                >
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <span
                      className={
                        entry.status === 'error'
                          ? 'text-rose-400 font-semibold'
                          : 'text-emerald-300 font-semibold'
                      }
                    >
                      {entry.status === 'error' ? 'ERR' : 'SENT'}
                    </span>
                    <span className="text-emerald-100 truncate">{entry.targetLabel}</span>
                    <span className="text-emerald-400/85 uppercase">
                      · {entry.contentType}
                    </span>
                    {entry.status === 'error' && entry.error && (
                      <span className="text-rose-300/90">· {entry.error}</span>
                    )}
                    <span
                      className={
                        entry.triggerDeleted ? 'text-emerald-400/70' : 'text-amber-300/80'
                      }
                    >
                      {entry.triggerDeleted ? '· cmd deleted' : '· cmd kept'}
                    </span>
                  </div>
                  <span className="text-emerald-400/70 tabular-nums shrink-0">
                    {formatTime(entry.timestamp)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {tagAllLogs.length > 0 && (
          <div className="space-y-1.5 pt-1">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-emerald-200">
              <BellOff className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
              Recent Silent .tagall Runs
            </div>
            <div className="terminal-scroll max-h-40 overflow-y-auto space-y-1.5">
              {tagAllLogs.slice(0, 12).map((entry) => (
                <div
                  key={entry.id}
                  className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono px-2.5 py-1.5 rounded bg-[#050b06]/90 border border-emerald-500/15"
                >
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <span
                      className={
                        entry.status === 'error'
                          ? 'text-rose-400 font-semibold'
                          : 'text-emerald-300 font-semibold'
                      }
                    >
                      {entry.status === 'error' ? 'ERR' : 'TAGGED'}
                    </span>
                    <span className="text-emerald-100 truncate">{entry.chatLabel}</span>
                    <span className="text-emerald-400/85">
                      {entry.status === 'error'
                        ? `· ${entry.error || 'failed'}`
                        : `· ${entry.taggedCount} members · ${entry.mode}`}
                    </span>
                    <span
                      className={
                        entry.triggerDeleted ? 'text-emerald-400/70' : 'text-amber-300/80'
                      }
                    >
                      {entry.triggerDeleted ? '· cmd deleted' : '· cmd kept'}
                    </span>
                    {entry.preview && (
                      <span className="text-emerald-200/60 truncate max-w-[220px]">
                        &ldquo;{entry.preview}&rdquo;
                      </span>
                    )}
                  </div>
                  <span className="text-emerald-400/70 tabular-nums shrink-0">
                    {formatTime(entry.timestamp)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
