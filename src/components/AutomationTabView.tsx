import { useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  BellOff,
  Eye,
  Heart,
  History,
  Info,
  MessageSquareReply,
  Pencil,
  Plus,
  RefreshCw,
  ShieldAlert,
  Sticker,
  Trash2,
  UserPlus,
} from 'lucide-react';
import {
  type AntiDeleteConfig,
  type AntiDeleteLogEntry,
} from '../utils/antiDelete';
import {
  type AntiEditConfig,
  type AntiEditLogEntry,
} from '../utils/antiEdit';
import {
  type StatusAutomationConfig,
  type StatusAutomationLogEntry,
} from '../utils/statusAutomation';
import {
  DEFAULT_SIMILARITY_PERCENT,
  type AutoReplyConfig,
  type AutoReplyLogEntry,
  type AutoReplyMatchMode,
  type AutoReplyRule,
  type AutoReplyScope,
  clampSimilarityPercent,
  findAutoReplyRuleConflict,
  previewAutoReplyMatch,
  sanitizeAutoReplyRule,
} from '../utils/autoReply';
import { type SendStatusLogEntry } from '../utils/sendStatus';
import { type StickerLogEntry } from '../utils/stickers';
import { type TagAllLogEntry } from '../utils/tagAll';
import {
  type GreetingLogEntry,
  type GroupGreetingsConfig,
} from '../utils/groupGreetings';
import { type OfflineBackupSummary } from '../utils/offlineBackup';
import { formatShortTime } from '../types/whatsapp';

type AutomationSubTab = 'controls' | 'autoreply' | 'logs';

interface AutomationTabViewProps {
  connected: boolean;
  totalGroups: number;
  antiDeleteGroupCount: number;
  antiEditGroupCount: number;
  greetingEnabledGroupCount: number;
  antiDeleteConfig: AntiDeleteConfig;
  antiDeleteLogs: AntiDeleteLogEntry[];
  antiEditConfig: AntiEditConfig;
  antiEditLogs: AntiEditLogEntry[];
  statusAutomationConfig: StatusAutomationConfig;
  statusAutomationLogs: StatusAutomationLogEntry[];
  autoReplyConfig: AutoReplyConfig;
  autoReplyLogs: AutoReplyLogEntry[];
  groupGreetingsConfig: GroupGreetingsConfig;
  greetingLogs: GreetingLogEntry[];
  offlineBackup: OfflineBackupSummary;
  sendStatusLogs: SendStatusLogEntry[];
  stickerLogs: StickerLogEntry[];
  tagAllLogs: TagAllLogEntry[];
  onUpdateAntiDeleteDirect: (enabled: boolean) => void;
  onUpdateAntiEditDirect: (enabled: boolean) => void;
  onUpdateStatusAutomation: (patch: Partial<StatusAutomationConfig>) => void;
  onUpdateAutoReplyEnabled: (enabled: boolean) => void;
  onAddAutoReplyRule: (rule: Partial<AutoReplyRule>) => Promise<boolean>;
  onUpdateAutoReplyRule: (ruleId: string, patch: Partial<AutoReplyRule>) => Promise<boolean>;
  onDeleteAutoReplyRule: (ruleId: string) => void;
  onUpdateGreetingsMaster: (enabled: boolean) => void;
  onUpdateOfflineBackupEnabled: (enabled: boolean) => void;
  onRunOfflineBackupCatchUp: () => Promise<void>;
}

const COMMANDS = [
  { cmd: '.menu', desc: 'Commands & live status' },
  { cmd: '.send', desc: 'Reply to status → clean repost' },
  { cmd: '.sticker', desc: 'Photo/video → 512×512 + sound' },
  { cmd: '.antisticker', desc: 'Sticker → full original/MP4' },
  { cmd: '.tagall [msg]', desc: 'Silent group hidetag' },
  { cmd: 'open / .open', desc: 'Save View-Once to Vault & DM' },
];

const MODE_LABELS: Record<AutoReplyMatchMode, string> = {
  contains: 'contains',
  exact: 'exact',
  starts_with: 'starts',
  similar: 'similar',
};

export function AutomationTabView({
  connected,
  totalGroups,
  antiDeleteGroupCount,
  antiEditGroupCount,
  greetingEnabledGroupCount,
  antiDeleteConfig,
  antiDeleteLogs,
  antiEditConfig,
  antiEditLogs,
  statusAutomationConfig,
  statusAutomationLogs,
  autoReplyConfig,
  autoReplyLogs,
  groupGreetingsConfig,
  greetingLogs,
  offlineBackup,
  sendStatusLogs,
  stickerLogs,
  tagAllLogs,
  onUpdateAntiDeleteDirect,
  onUpdateAntiEditDirect,
  onUpdateStatusAutomation,
  onUpdateAutoReplyEnabled,
  onAddAutoReplyRule,
  onUpdateAutoReplyRule,
  onDeleteAutoReplyRule,
  onUpdateGreetingsMaster,
  onUpdateOfflineBackupEnabled,
  onRunOfflineBackupCatchUp,
}: AutomationTabViewProps) {
  const [subTab, setSubTab] = useState<AutomationSubTab>('controls');
  const [showForm, setShowForm] = useState(false);
  const [showInfo, setShowInfo] = useState(false);
  const [editingRuleId, setEditingRuleId] = useState<string | null>(null);
  const [trigger, setTrigger] = useState('');
  const [reply, setReply] = useState('');
  const [matchMode, setMatchMode] = useState<AutoReplyMatchMode>('contains');
  const [similarityPercent, setSimilarityPercent] = useState(DEFAULT_SIMILARITY_PERCENT);
  const [scope, setScope] = useState<AutoReplyScope>('all');
  const [cooldownSeconds, setCooldownSeconds] = useState(30);
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [formBusy, setFormBusy] = useState(false);
  const [testSample, setTestSample] = useState('');
  const [testScope, setTestScope] = useState<'direct' | 'groups'>('direct');

  const activeRuleCount = autoReplyConfig.rules.filter((r) => r.enabled).length;
  const totalLogsCount =
    autoReplyLogs.length +
    greetingLogs.length +
    antiDeleteLogs.length +
    antiEditLogs.length +
    statusAutomationLogs.length +
    stickerLogs.length +
    sendStatusLogs.length +
    tagAllLogs.length;

  const resetForm = () => {
    setEditingRuleId(null);
    setTrigger('');
    setReply('');
    setMatchMode('contains');
    setSimilarityPercent(DEFAULT_SIMILARITY_PERCENT);
    setScope('all');
    setCooldownSeconds(30);
    setCaseSensitive(false);
    setShowForm(false);
  };

  const openNewRuleForm = () => {
    if (showForm && !editingRuleId) {
      resetForm();
      return;
    }
    setEditingRuleId(null);
    setTrigger('');
    setReply('');
    setMatchMode('contains');
    setSimilarityPercent(DEFAULT_SIMILARITY_PERCENT);
    setScope('all');
    setCooldownSeconds(30);
    setCaseSensitive(false);
    setShowForm(true);
  };

  const openEditRule = (rule: AutoReplyRule) => {
    setEditingRuleId(rule.id);
    setTrigger(rule.trigger);
    setReply(rule.reply);
    setMatchMode(rule.matchMode);
    setSimilarityPercent(clampSimilarityPercent(rule.similarityPercent));
    setScope(rule.scope);
    setCooldownSeconds(rule.cooldownSeconds);
    setCaseSensitive(rule.caseSensitive);
    setShowForm(true);
  };

  // Live clash check prevents creating or editing a duplicate/conflicting answer
  const liveConflict = useMemo(() => {
    if (!showForm || !trigger.trim()) return null;
    const candidate = sanitizeAutoReplyRule({
      id: editingRuleId || '__draft__',
      trigger: trigger.trim(),
      reply: reply.trim() || '__placeholder__',
      matchMode,
      similarityPercent,
      scope,
      cooldownSeconds,
      caseSensitive,
      enabled: true,
    });
    if (!candidate) return null;
    return findAutoReplyRuleConflict(
      candidate,
      autoReplyConfig.rules,
      editingRuleId || undefined
    );
  }, [
    showForm,
    editingRuleId,
    trigger,
    reply,
    matchMode,
    similarityPercent,
    scope,
    cooldownSeconds,
    caseSensitive,
    autoReplyConfig.rules,
  ]);

  const liveTestMatch = useMemo(() => {
    if (!showInfo || !testSample.trim()) return null;
    return previewAutoReplyMatch(autoReplyConfig.rules, testSample, testScope);
  }, [showInfo, testSample, testScope, autoReplyConfig.rules]);

  const handleSubmitRule = async (e: FormEvent) => {
    e.preventDefault();
    if (!trigger.trim() || !reply.trim() || liveConflict) return;
    setFormBusy(true);
    try {
      const payload = {
        trigger: trigger.trim(),
        reply: reply.trim(),
        matchMode,
        similarityPercent: clampSimilarityPercent(similarityPercent),
        scope,
        cooldownSeconds,
        caseSensitive,
      };
      const ok = editingRuleId
        ? await onUpdateAutoReplyRule(editingRuleId, payload)
        : await onAddAutoReplyRule({ ...payload, enabled: true });
      if (ok) resetForm();
    } finally {
      setFormBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Compact Title + Inner Segmented Switcher */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <h1 className="text-xl font-semibold tracking-tight text-slate-100">
          Automation
        </h1>

        <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-[#111822] border border-slate-800 sm:w-auto">
          {(
            [
              { id: 'controls', label: 'Controls' },
              {
                id: 'autoreply',
                label: `Auto-Reply${activeRuleCount > 0 ? ` (${activeRuleCount})` : ''}`,
              },
              {
                id: 'logs',
                label: `Logs${totalLogsCount > 0 ? ` (${totalLogsCount})` : ''}`,
              },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              data-testid={`automation-subtab-${item.id}`}
              onClick={() => setSubTab(item.id)}
              className={`min-h-[34px] px-3 py-1 text-xs font-medium rounded-lg transition-colors whitespace-nowrap tabular-nums ${
                subTab === item.id
                  ? 'bg-emerald-500 text-[#052E16] font-semibold'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {/* Sub-Tab 1: Controls */}
      {subTab === 'controls' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Status Automation */}
            <section className="rounded-xl bg-[#111822] border border-slate-800/90 p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 min-w-0">
                  <Eye className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
                  <h2 className="text-sm font-semibold text-slate-100">Status Auto-View</h2>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateStatusAutomation({
                      autoViewEnabled: !statusAutomationConfig.autoViewEnabled,
                    })
                  }
                  aria-pressed={statusAutomationConfig.autoViewEnabled}
                  className={`min-h-[34px] px-3 py-1 text-xs font-mono font-semibold rounded-lg border transition-colors ${
                    statusAutomationConfig.autoViewEnabled
                      ? 'bg-emerald-500 text-[#052E16] border-emerald-400'
                      : 'bg-[#0A0E14] text-slate-400 border-slate-800'
                  }`}
                >
                  {statusAutomationConfig.autoViewEnabled ? 'ON' : 'OFF'}
                </button>
              </div>

              <div
                className={`rounded-lg px-3 py-2.5 flex items-center justify-between gap-3 ${
                  statusAutomationConfig.autoViewEnabled
                    ? 'bg-[#0A0E14] border border-emerald-500/20'
                    : 'bg-[#0A0E14]/50 border border-slate-800/70 opacity-55'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Heart
                    className={`w-3.5 h-3.5 shrink-0 ${
                      statusAutomationConfig.autoViewEnabled &&
                      statusAutomationConfig.autoLikeEnabled
                        ? 'text-emerald-400 fill-emerald-400'
                        : 'text-slate-500'
                    }`}
                    aria-hidden="true"
                  />
                  <span className="text-xs text-slate-200 truncate">
                    Auto-Like (💚 Like Only)
                  </span>
                </div>
                <button
                  type="button"
                  disabled={!statusAutomationConfig.autoViewEnabled}
                  onClick={() =>
                    onUpdateStatusAutomation({
                      autoLikeEnabled: !statusAutomationConfig.autoLikeEnabled,
                    })
                  }
                  aria-pressed={statusAutomationConfig.autoLikeEnabled}
                  className={`min-h-[32px] px-2.5 py-1 text-[11px] font-mono font-semibold rounded-md border disabled:cursor-not-allowed ${
                    statusAutomationConfig.autoViewEnabled &&
                    statusAutomationConfig.autoLikeEnabled
                      ? 'bg-emerald-500 text-[#052E16] border-emerald-400'
                      : 'bg-[#17212E] text-slate-400 border-slate-700'
                  }`}
                >
                  {statusAutomationConfig.autoViewEnabled &&
                  statusAutomationConfig.autoLikeEnabled
                    ? 'ON'
                    : 'OFF'}
                </button>
              </div>
            </section>

            {/* 1v1 Protection */}
            <section className="rounded-xl bg-[#111822] border border-slate-800/90 p-4 space-y-2.5">
              <div className="flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-sky-400 shrink-0" aria-hidden="true" />
                <h2 className="text-sm font-semibold text-slate-100">1v1 Protection</h2>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() =>
                    onUpdateAntiDeleteDirect(!antiDeleteConfig.directChatsEnabled)
                  }
                  aria-pressed={antiDeleteConfig.directChatsEnabled}
                  className={`rounded-lg px-3 py-2.5 flex items-center justify-between gap-2 text-xs font-medium border transition-colors ${
                    antiDeleteConfig.directChatsEnabled
                      ? 'bg-sky-400/15 border-sky-400/40 text-sky-300'
                      : 'bg-[#0A0E14] border-slate-800 text-slate-400'
                  }`}
                >
                  <span>Anti-Del</span>
                  <span className="font-mono font-bold">
                    {antiDeleteConfig.directChatsEnabled ? 'ON' : 'OFF'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    onUpdateAntiEditDirect(!antiEditConfig.directChatsEnabled)
                  }
                  aria-pressed={antiEditConfig.directChatsEnabled}
                  className={`rounded-lg px-3 py-2.5 flex items-center justify-between gap-2 text-xs font-medium border transition-colors ${
                    antiEditConfig.directChatsEnabled
                      ? 'bg-amber-400/15 border-amber-400/40 text-amber-300'
                      : 'bg-[#0A0E14] border-slate-800 text-slate-400'
                  }`}
                >
                  <span>Anti-Edit</span>
                  <span className="font-mono font-bold">
                    {antiEditConfig.directChatsEnabled ? 'ON' : 'OFF'}
                  </span>
                </button>
              </div>

              <p className="text-[11px] font-mono text-slate-500 tabular-nums">
                Groups ON: Del {antiDeleteGroupCount}/{totalGroups} · Edit {antiEditGroupCount}/{totalGroups}
              </p>
            </section>

            {/* 24-Hour Offline Backup & Catch-Up */}
            <section className="rounded-xl bg-[#111822] border border-slate-800/90 p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <History className="w-4 h-4 text-cyan-400 shrink-0" aria-hidden="true" />
                  <h2 className="text-sm font-semibold text-slate-100 truncate">
                    24h Backup &amp; Catch-Up
                  </h2>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={!connected || offlineBackup.inProgress || !offlineBackup.enabled}
                    onClick={() => void onRunOfflineBackupCatchUp()}
                    className="min-h-[32px] inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-md bg-[#17212E] hover:bg-[#1E2B3B] disabled:opacity-45 disabled:cursor-not-allowed text-cyan-300 border border-slate-700/80"
                  >
                    <RefreshCw
                      className={`w-3 h-3 ${offlineBackup.inProgress ? 'animate-spin' : ''}`}
                      aria-hidden="true"
                    />
                    {offlineBackup.inProgress ? 'Scanning' : 'Catch Up'}
                  </button>
                  <button
                    type="button"
                    onClick={() => onUpdateOfflineBackupEnabled(!offlineBackup.enabled)}
                    aria-pressed={offlineBackup.enabled}
                    className={`min-h-[32px] px-2.5 py-1 text-[11px] font-mono font-semibold rounded-md border ${
                      offlineBackup.enabled
                        ? 'bg-cyan-400 text-[#04242E] border-cyan-300'
                        : 'bg-[#0A0E14] text-slate-400 border-slate-800'
                    }`}
                  >
                    {offlineBackup.enabled ? 'ON' : 'OFF'}
                  </button>
                </div>
              </div>

              <p className="text-[11px] text-slate-400">
                {offlineBackup.enabled
                  ? 'Catches missed deletes, edits, view-once (seen or not), offline commands & group joins/leaves on reconnect.'
                  : 'Paused — turn ON to enable automatic & manual 24h catch-up.'}
              </p>

              <p className="text-[11px] font-mono text-slate-500 tabular-nums">
                Del {offlineBackup.recoveredDeletes} · Edit {offlineBackup.recoveredEdits} · VO{' '}
                {offlineBackup.recoveredViewOnce} · Cmd {offlineBackup.replayedCommands} · Greet{' '}
                {offlineBackup.missedGreetings}
                {offlineBackup.lastCatchUpAt
                  ? ` · ${formatShortTime(offlineBackup.lastCatchUpAt)}`
                  : ''}
              </p>
            </section>

            {/* Group Greetings Master */}
            <section className="rounded-xl bg-[#111822] border border-slate-800/90 p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <UserPlus className="w-4 h-4 text-violet-400 shrink-0" aria-hidden="true" />
                  <h2 className="text-sm font-semibold text-slate-100 truncate">
                    Group Greetings
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => onUpdateGreetingsMaster(!groupGreetingsConfig.masterEnabled)}
                  aria-pressed={groupGreetingsConfig.masterEnabled}
                  className={`min-h-[32px] px-2.5 py-1 text-[11px] font-mono font-semibold rounded-md border ${
                    groupGreetingsConfig.masterEnabled
                      ? 'bg-violet-400 text-[#1E1038] border-violet-300'
                      : 'bg-[#0A0E14] text-slate-400 border-slate-800'
                  }`}
                >
                  {groupGreetingsConfig.masterEnabled ? 'ON' : 'OFF'}
                </button>
              </div>
              <p className="text-[11px] text-slate-400">
                {groupGreetingsConfig.masterEnabled
                  ? 'Admin groups only. Default 10s sliding batch window — resets whenever another person joins/leaves so bulk events combine cleanly. One admin per group.'
                  : 'Master is OFF — all group W switches are frozen until you turn this ON.'}
              </p>
              <p className="text-[11px] font-mono text-slate-500 tabular-nums">
                {greetingEnabledGroupCount} admin group{greetingEnabledGroupCount === 1 ? '' : 's'} configured · Pick groups under Groups → W
              </p>
            </section>
          </div>

          {/* Compact Commands Grid */}
          <section className="rounded-xl bg-[#111822] border border-slate-800/90 p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-100">
                Commands (<span className="font-mono text-emerald-400">.menu</span>)
              </h2>
              <span className="text-[11px] font-mono text-slate-500">6 active</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {COMMANDS.map((item) => (
                <div
                  key={item.cmd}
                  className="rounded-lg bg-[#0A0E14] border border-slate-800/80 px-3 py-2 flex items-center justify-between gap-2"
                >
                  <span className="font-mono text-xs font-semibold text-emerald-400 shrink-0">
                    {item.cmd}
                  </span>
                  <span className="text-[11px] text-slate-400 truncate text-right">
                    {item.desc}
                  </span>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      {/* Sub-Tab 2: Auto-Reply */}
      {subTab === 'autoreply' && (
        <div className="space-y-3.5">
          {/* Master Bar */}
          <section className="rounded-xl bg-[#111822] border border-slate-800/90 px-4 py-3 flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-2.5 min-w-0">
              <MessageSquareReply
                className="w-4 h-4 text-emerald-400 shrink-0"
                aria-hidden="true"
              />
              <div className="min-w-0">
                <p className="text-sm font-semibold text-slate-100">Auto-Reply</p>
                <p className="text-[11px] font-mono text-slate-500 tabular-nums">
                  {activeRuleCount}/{autoReplyConfig.rules.length} active · 1 answer per trigger
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                data-testid="autoreply-info-toggle"
                onClick={() => setShowInfo((v) => !v)}
                aria-expanded={showInfo}
                className={`min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                  showInfo
                    ? 'bg-sky-500/15 text-sky-300 border-sky-500/35'
                    : 'bg-[#17212E] text-slate-300 border-slate-700/80 hover:text-slate-100'
                }`}
              >
                <Info className="w-3.5 h-3.5" aria-hidden="true" />
                More Info
              </button>
              <button
                type="button"
                onClick={openNewRuleForm}
                className="min-h-[34px] inline-flex items-center gap-1 px-3 py-1 text-xs font-semibold rounded-lg bg-[#17212E] hover:bg-[#1E2B3B] text-emerald-400 border border-slate-700/80 whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                Rule
              </button>
              <button
                type="button"
                data-testid="autoreply-master-toggle"
                onClick={() => onUpdateAutoReplyEnabled(!autoReplyConfig.enabled)}
                aria-pressed={autoReplyConfig.enabled}
                className={`min-h-[34px] px-3 py-1 text-xs font-mono font-semibold rounded-lg border transition-colors ${
                  autoReplyConfig.enabled
                    ? 'bg-emerald-500 text-[#052E16] border-emerald-400'
                    : 'bg-[#0A0E14] text-slate-400 border-slate-800'
                }`}
              >
                {autoReplyConfig.enabled ? 'ON' : 'OFF'}
              </button>
            </div>
          </section>

          {/* Compact More Info Guide + Live Tester */}
          {showInfo && (
            <section
              data-testid="autoreply-info-panel"
              className="rounded-xl bg-[#111822] border border-sky-500/25 p-4 space-y-3 text-xs"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold text-sky-300">
                  How Matching &amp; Smart Similarity Work
                </h3>
                <button
                  type="button"
                  onClick={() => setShowInfo(false)}
                  className="text-[11px] text-slate-500 hover:text-slate-300"
                >
                  Close
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                <div className="rounded-lg bg-[#0A0E14] border border-slate-800 p-2.5 space-y-0.5">
                  <p className="font-semibold text-slate-200">Contains</p>
                  <p className="text-slate-400">
                    Matches anywhere in the message. e.g. <span className="font-mono text-emerald-400">price</span> matches &ldquo;what is the price?&rdquo;
                  </p>
                </div>
                <div className="rounded-lg bg-[#0A0E14] border border-slate-800 p-2.5 space-y-0.5">
                  <p className="font-semibold text-slate-200">Exact</p>
                  <p className="text-slate-400">
                    Matches only the exact word/phrase. e.g. <span className="font-mono text-emerald-400">okay</span> matches &ldquo;okay&rdquo;, not &ldquo;okay thanks&rdquo;.
                  </p>
                </div>
                <div className="rounded-lg bg-[#0A0E14] border border-slate-800 p-2.5 space-y-0.5">
                  <p className="font-semibold text-slate-200">Starts With</p>
                  <p className="text-slate-400">
                    Matches messages beginning with your word. e.g. <span className="font-mono text-emerald-400">ok</span> catches &ldquo;ok&rdquo;, &ldquo;okay&rdquo;, &ldquo;ok bro&rdquo;.
                  </p>
                </div>
                <div className="rounded-lg bg-[#0A0E14] border border-emerald-500/20 p-2.5 space-y-0.5">
                  <p className="font-semibold text-emerald-300">Similar (1% – 100%)</p>
                  <p className="text-slate-400">
                    Smart fuzzy match for typos &amp; slang. For <span className="font-mono text-emerald-400">okay</span> → 👍: <strong>50%</strong> catches &ldquo;ok&rdquo;, &ldquo;oky&rdquo;, &ldquo;okaaay&rdquo;; <strong>80%</strong> stays strict; <strong>1%</strong> matches almost anything close.
                  </p>
                </div>
                <div className="rounded-lg bg-[#0A0E14] border border-slate-800 p-2.5 space-y-0.5">
                  <p className="font-semibold text-slate-200">Match Case (Aa)</p>
                  <p className="text-slate-400">
                    <strong>OFF (recommended):</strong> ignores capital vs small letters (<span className="font-mono">ok</span>, <span className="font-mono">Ok</span>, <span className="font-mono">OK</span> all match). <strong>ON:</strong> only matches the exact capitalization you typed.
                  </p>
                </div>
                <div className="rounded-lg bg-[#0A0E14] border border-slate-800 p-2.5 space-y-0.5">
                  <p className="font-semibold text-slate-200">Wait Time / Cooldown (default 30s)</p>
                  <p className="text-slate-400">
                    After this rule replies in a chat, it waits that many seconds before replying to the same rule in that same chat again (prevents spam). Set <strong>0</strong> to reply every time; <strong>30</strong> = max once per 30 seconds per chat. <strong>All (Everyone)</strong> applies to both old and new contacts.
                  </p>
                </div>
              </div>

              <p className="text-[11px] text-slate-400">
                <strong>No clashes allowed:</strong> If a new or edited rule overlaps an existing one (like <span className="font-mono">ok</span> vs <span className="font-mono">okay</span> in the same chat type), CipherBot asks you to delete or edit the old rule first so one command never gives two different answers.
              </p>

              {/* Mini Live Tester */}
              <div className="pt-2 border-t border-slate-800/80 space-y-2">
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={testSample}
                    onChange={(e) => setTestSample(e.target.value)}
                    placeholder="Test a message (e.g. ok, okaaay, price)..."
                    aria-label="Test auto-reply message"
                    className="flex-1 min-w-0 min-h-[36px] px-3 py-1 text-xs rounded-lg bg-[#0A0E14] border border-slate-800 text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-sky-400"
                  />
                  <select
                    value={testScope}
                    onChange={(e) => setTestScope(e.target.value as 'direct' | 'groups')}
                    aria-label="Test chat type"
                    className="min-h-[36px] px-2.5 text-[11px] rounded-lg bg-[#0A0E14] border border-slate-800 text-slate-200"
                  >
                    <option value="direct">1v1</option>
                    <option value="groups">Group</option>
                  </select>
                </div>
                {testSample.trim() && (
                  <p className="text-[11px] font-mono">
                    {liveTestMatch ? (
                      <span className="text-emerald-400">
                        Matches &ldquo;{liveTestMatch.matchedKeyword}&rdquo; (
                        {liveTestMatch.similarityPercent}%) → {liveTestMatch.rule.reply}
                      </span>
                    ) : (
                      <span className="text-slate-500">No enabled rule matches that message.</span>
                    )}
                  </p>
                )}
              </div>
            </section>
          )}

          {/* Add / Edit Rule Form */}
          {showForm && (
            <form
              onSubmit={handleSubmitRule}
              data-testid="autoreply-rule-form"
              className="rounded-xl bg-[#111822] border border-emerald-500/30 p-4 space-y-3"
            >
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-emerald-400">
                  {editingRuleId ? 'Edit Auto-Reply Rule' : 'New Auto-Reply Rule'}
                </p>
                <button
                  type="button"
                  onClick={resetForm}
                  className="text-[11px] text-slate-500 hover:text-slate-300"
                >
                  Close
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <input
                  type="text"
                  required
                  value={trigger}
                  onChange={(e) => setTrigger(e.target.value)}
                  placeholder="Keywords (e.g. okay, price, hi)"
                  aria-label="Trigger keywords"
                  className="min-h-[40px] px-3 py-2 text-xs rounded-lg bg-[#0A0E14] border border-slate-800 text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-emerald-500"
                />
                <div className="grid grid-cols-3 gap-1.5">
                  <select
                    value={matchMode}
                    onChange={(e) => setMatchMode(e.target.value as AutoReplyMatchMode)}
                    aria-label="Match mode"
                    className="min-h-[40px] px-2 py-1 text-[11px] rounded-lg bg-[#0A0E14] border border-slate-800 text-slate-200 focus:outline-none focus:border-emerald-500"
                  >
                    <option value="contains">Contains</option>
                    <option value="exact">Exact</option>
                    <option value="starts_with">Starts</option>
                    <option value="similar">Similar %</option>
                  </select>
                  <select
                    value={scope}
                    onChange={(e) => setScope(e.target.value as AutoReplyScope)}
                    aria-label="Chat scope"
                    className="min-h-[40px] px-2 py-1 text-[11px] rounded-lg bg-[#0A0E14] border border-slate-800 text-slate-200 focus:outline-none focus:border-emerald-500"
                  >
                    <option value="all">All (Everyone)</option>
                    <option value="direct">1v1 Only</option>
                    <option value="groups">Groups</option>
                  </select>
                  <div className="relative flex items-center">
                    <input
                      type="number"
                      min={0}
                      max={86400}
                      value={cooldownSeconds}
                      onChange={(e) => setCooldownSeconds(Number(e.target.value) || 0)}
                      aria-label="Wait cooldown in seconds per chat"
                      title="Wait time in seconds before this rule can reply again in the same chat (default 30s, 0 = every time)"
                      placeholder="30"
                      className="w-full min-h-[40px] pl-2 pr-6 py-1 text-[11px] font-mono rounded-lg bg-[#0A0E14] border border-slate-800 text-slate-200 focus:outline-none focus:border-emerald-500 tabular-nums"
                    />
                    <span className="pointer-events-none absolute right-2 text-[10px] font-mono text-slate-500">
                      s
                    </span>
                  </div>
                </div>
              </div>

              {/* Similarity Percent Control (shown only for Similar mode) */}
              {matchMode === 'similar' && (
                <div className="rounded-lg bg-[#0A0E14] border border-slate-800 px-3 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
                  <div className="flex items-center gap-2.5 flex-1 min-w-[180px]">
                    <span className="text-[11px] font-mono text-emerald-400 tabular-nums whitespace-nowrap">
                      Match ≥ {similarityPercent}%
                    </span>
                    <input
                      type="range"
                      min={1}
                      max={100}
                      value={similarityPercent}
                      onChange={(e) => setSimilarityPercent(Number(e.target.value))}
                      aria-label="Similarity percentage threshold"
                      className="flex-1 accent-emerald-500"
                    />
                  </div>
                  <div className="flex items-center gap-1">
                    {[1, 50, 80].map((pct) => (
                      <button
                        key={pct}
                        type="button"
                        onClick={() => setSimilarityPercent(pct)}
                        className={`px-2 py-1 text-[10px] font-mono rounded-md border ${
                          similarityPercent === pct
                            ? 'bg-emerald-500 text-[#052E16] border-emerald-400 font-bold'
                            : 'bg-[#111822] text-slate-400 border-slate-800'
                        }`}
                      >
                        {pct}%
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <textarea
                required
                rows={2}
                value={reply}
                onChange={(e) => setReply(e.target.value)}
                placeholder="Reply message (e.g. 👍 or Thanks for reaching out!)"
                aria-label="Auto-reply message"
                className="w-full px-3 py-2 text-xs rounded-lg bg-[#0A0E14] border border-slate-800 text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-emerald-500 resize-none"
              />

              {/* Live Clash Warning */}
              {liveConflict && (
                <div
                  role="alert"
                  className="rounded-lg bg-amber-500/10 border border-amber-500/35 p-3 space-y-2"
                >
                  <div className="flex items-start gap-2 text-xs text-amber-200">
                    <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
                    <div className="min-w-0 space-y-0.5">
                      <p className="font-semibold">
                        Clashes with existing rule: &ldquo;{liveConflict.existingRule.trigger}&rdquo;
                      </p>
                      <p className="text-[11px] text-amber-100/80">
                        {liveConflict.reason} (currently replies: &ldquo;
                        {liveConflict.existingRule.reply.slice(0, 60)}&rdquo;). Delete or edit the old rule first so this trigger has one answer.
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => openEditRule(liveConflict.existingRule)}
                      className="px-2.5 py-1 text-[11px] font-medium rounded-md bg-[#17212E] text-slate-100 border border-slate-700"
                    >
                      Edit Old Rule
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteAutoReplyRule(liveConflict.existingRule.id)}
                      className="px-2.5 py-1 text-[11px] font-semibold rounded-md bg-rose-500/20 text-rose-200 border border-rose-500/35 hover:bg-rose-500/30"
                    >
                      Delete Old Rule
                    </button>
                  </div>
                </div>
              )}

              <div className="flex items-center justify-between gap-2">
                <label
                  title="ON = exact capital/small letters must match (OK ≠ ok). OFF = ignores letter case."
                  className="inline-flex items-center gap-2 text-[11px] text-slate-400 cursor-pointer select-none"
                >
                  <input
                    type="checkbox"
                    checked={caseSensitive}
                    onChange={(e) => setCaseSensitive(e.target.checked)}
                    className="accent-emerald-500"
                  />
                  <span>Match case (Aa)</span>
                </label>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={resetForm}
                    className="min-h-[34px] px-3 py-1 text-xs rounded-lg text-slate-400 hover:text-slate-200"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={formBusy || Boolean(liveConflict)}
                    className="min-h-[34px] px-3.5 py-1 text-xs font-semibold rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-45 text-[#052E16]"
                  >
                    {formBusy
                      ? 'Saving...'
                      : editingRuleId
                      ? 'Save Changes'
                      : 'Save Rule'}
                  </button>
                </div>
              </div>
            </form>
          )}

          {/* Master OFF Frozen Notice */}
          {!autoReplyConfig.enabled && (
            <div
              data-testid="autoreply-frozen-banner"
              className="rounded-xl bg-amber-500/10 border border-amber-500/30 px-3.5 py-2.5 flex items-center gap-2 text-xs text-amber-200"
            >
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" aria-hidden="true" />
              <span>
                Auto-Reply master is <strong>OFF</strong> — all rules below are frozen until you turn it ON.
              </span>
            </div>
          )}

          {/* Rules List */}
          <section
            className={`rounded-xl bg-[#111822] border border-slate-800/90 overflow-hidden transition-opacity ${
              !autoReplyConfig.enabled ? 'opacity-55' : ''
            }`}
          >
            {autoReplyConfig.rules.length === 0 ? (
              <div className="px-5 py-10 text-center space-y-1.5">
                <p className="text-sm font-medium text-slate-200">No auto-reply rules yet</p>
                <p className="text-xs text-slate-500">
                  Tap <strong>+ Rule</strong> to add one, or <strong>More Info</strong> to test how matching works.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-slate-800/80">
                {autoReplyConfig.rules.map((rule) => (
                  <div
                    key={rule.id}
                    className="px-4 py-3 flex items-start justify-between gap-3 hover:bg-[#17212E]/50 transition-colors"
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-xs font-semibold text-emerald-400 truncate">
                          {rule.trigger}
                        </span>
                        <span className="text-[10px] font-mono text-slate-500 tabular-nums">
                          {MODE_LABELS[rule.matchMode]}
                          {rule.matchMode === 'similar' ? ` ≥${rule.similarityPercent}%` : ''} ·{' '}
                          {rule.scope === 'direct'
                            ? '1v1'
                            : rule.scope === 'groups'
                            ? 'groups'
                            : 'everyone'}{' '}
                          · {rule.cooldownSeconds}s
                        </span>
                      </div>
                      <p className="text-xs text-slate-300 break-words line-clamp-2">
                        {rule.reply}
                      </p>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        aria-label={`Edit rule ${rule.trigger}`}
                        onClick={() => openEditRule(rule)}
                        className="min-h-[30px] w-7 inline-flex items-center justify-center rounded-md text-slate-400 hover:text-emerald-400 hover:bg-emerald-500/10"
                      >
                        <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        disabled={!autoReplyConfig.enabled}
                        title={
                          !autoReplyConfig.enabled
                            ? 'Auto-Reply master is OFF — turn it ON to change rules'
                            : `Turn rule ${rule.enabled ? 'OFF' : 'ON'}`
                        }
                        onClick={() =>
                          onUpdateAutoReplyRule(rule.id, { enabled: !rule.enabled })
                        }
                        aria-pressed={autoReplyConfig.enabled && rule.enabled}
                        className={`min-h-[30px] px-2.5 py-1 text-[11px] font-mono font-semibold rounded-md border disabled:cursor-not-allowed ${
                          autoReplyConfig.enabled && rule.enabled
                            ? 'bg-emerald-500 text-[#052E16] border-emerald-400'
                            : 'bg-[#0A0E14] text-slate-500 border-slate-800'
                        }`}
                      >
                        {rule.enabled ? 'ON' : 'OFF'}
                      </button>
                      <button
                        type="button"
                        aria-label={`Delete rule ${rule.trigger}`}
                        onClick={() => onDeleteAutoReplyRule(rule.id)}
                        className="min-h-[30px] w-7 inline-flex items-center justify-center rounded-md text-slate-500 hover:text-rose-400 hover:bg-rose-500/10"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* Sub-Tab 3: Activity Logs */}
      {subTab === 'logs' && (
        <div className="space-y-3">
          {totalLogsCount === 0 ? (
            <div className="rounded-xl bg-[#111822] border border-slate-800/90 px-5 py-10 text-center text-xs text-slate-400">
              No automation logs yet.
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5 items-start">
              {greetingLogs.length > 0 && (
                <section className="rounded-xl bg-[#111822] border border-slate-800/90 overflow-hidden">
                  <div className="px-4 py-2.5 border-b border-slate-800 flex items-center gap-2">
                    <UserPlus className="w-3.5 h-3.5 text-violet-400" aria-hidden="true" />
                    <h3 className="text-xs font-semibold text-slate-100">Greetings</h3>
                  </div>
                  <div className="terminal-scroll max-h-48 overflow-y-auto divide-y divide-slate-800/70">
                    {greetingLogs.slice(0, 15).map((entry) => (
                      <div key={entry.id} className="px-4 py-2 text-[11px] font-mono space-y-0.5">
                        <div className="flex justify-between gap-2">
                          <span
                            className={
                              entry.status === 'error'
                                ? 'text-rose-400'
                                : entry.status === 'skipped'
                                ? 'text-amber-300'
                                : 'text-violet-300'
                            }
                          >
                            {entry.action === 'join' ? 'JOIN' : 'LEAVE'} · {entry.mode.toUpperCase()}
                            {entry.source === 'catchup_24h' ? ' · 24H' : ''} · {entry.groupName}
                          </span>
                          <span className="text-slate-500 tabular-nums shrink-0">
                            {formatShortTime(entry.timestamp)}
                          </span>
                        </div>
                        <p className="text-slate-400 truncate">{entry.messagePreview}</p>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {autoReplyLogs.length > 0 && (
                <section className="rounded-xl bg-[#111822] border border-slate-800/90 overflow-hidden">
                  <div className="px-4 py-2.5 border-b border-slate-800 flex items-center gap-2">
                    <MessageSquareReply className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                    <h3 className="text-xs font-semibold text-slate-100">Auto-Reply</h3>
                  </div>
                  <div className="terminal-scroll max-h-48 overflow-y-auto divide-y divide-slate-800/70">
                    {autoReplyLogs.slice(0, 15).map((entry) => (
                      <div key={entry.id} className="px-4 py-2 text-[11px] font-mono space-y-0.5">
                        <div className="flex justify-between gap-2">
                          <span className={entry.status === 'error' ? 'text-rose-400' : 'text-emerald-400'}>
                            {entry.matchedKeyword} · {entry.chatLabel}
                          </span>
                          <span className="text-slate-500 tabular-nums shrink-0">
                            {formatShortTime(entry.timestamp)}
                          </span>
                        </div>
                        <p className="text-slate-400 truncate">→ {entry.replyPreview}</p>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {statusAutomationLogs.length > 0 && (
                <section className="rounded-xl bg-[#111822] border border-slate-800/90 overflow-hidden">
                  <div className="px-4 py-2.5 border-b border-slate-800 flex items-center gap-2">
                    <Eye className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                    <h3 className="text-xs font-semibold text-slate-100">Status</h3>
                  </div>
                  <div className="terminal-scroll max-h-48 overflow-y-auto divide-y divide-slate-800/70">
                    {statusAutomationLogs.slice(0, 12).map((entry) => (
                      <div key={entry.id} className="px-4 py-2 flex justify-between gap-2 text-[11px] font-mono">
                        <span className="truncate text-slate-200">
                          <span className="text-emerald-400 mr-1.5">
                            {entry.liked ? '💚' : 'VIEW'}
                          </span>
                          {entry.posterName}
                        </span>
                        <span className="text-slate-500 tabular-nums shrink-0">
                          {formatShortTime(entry.timestamp)}
                        </span>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {antiDeleteLogs.length > 0 && (
                <section className="rounded-xl bg-[#111822] border border-slate-800/90 overflow-hidden">
                  <div className="px-4 py-2.5 border-b border-slate-800 flex items-center gap-2">
                    <ShieldAlert className="w-3.5 h-3.5 text-sky-400" aria-hidden="true" />
                    <h3 className="text-xs font-semibold text-slate-100">Anti-Delete</h3>
                  </div>
                  <div className="terminal-scroll max-h-48 overflow-y-auto divide-y divide-slate-800/70">
                    {antiDeleteLogs.slice(0, 12).map((entry) => (
                      <div key={entry.id} className="px-4 py-2 text-[11px] font-mono space-y-0.5">
                        <div className="flex justify-between gap-2">
                          <span className="text-sky-400 truncate">
                            {entry.senderName} · {entry.isGroup ? entry.chatLabel : '1v1'}
                          </span>
                          <span className="text-slate-500 tabular-nums shrink-0">
                            {formatShortTime(entry.timestamp)}
                          </span>
                        </div>
                        {(entry.textPreview || entry.caption) && (
                          <p className="text-slate-300 truncate">{entry.textPreview || entry.caption}</p>
                        )}
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {antiEditLogs.length > 0 && (
                <section className="rounded-xl bg-[#111822] border border-slate-800/90 overflow-hidden">
                  <div className="px-4 py-2.5 border-b border-slate-800 flex items-center gap-2">
                    <Pencil className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" />
                    <h3 className="text-xs font-semibold text-slate-100">Anti-Edit</h3>
                  </div>
                  <div className="terminal-scroll max-h-48 overflow-y-auto divide-y divide-slate-800/70">
                    {antiEditLogs.slice(0, 10).map((entry) => (
                      <div key={entry.id} className="px-4 py-2 text-[11px] font-mono space-y-0.5">
                        <div className="flex justify-between gap-2">
                          <span className="text-amber-300 truncate">{entry.senderName}</span>
                          <span className="text-slate-500 tabular-nums shrink-0">
                            {formatShortTime(entry.timestamp)}
                          </span>
                        </div>
                        <p className="text-rose-300/80 truncate">- {entry.beforeText}</p>
                        <p className="text-emerald-300 truncate">+ {entry.afterText}</p>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {stickerLogs.length > 0 && (
                <section className="rounded-xl bg-[#111822] border border-slate-800/90 overflow-hidden">
                  <div className="px-4 py-2.5 border-b border-slate-800 flex items-center gap-2">
                    <Sticker className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                    <h3 className="text-xs font-semibold text-slate-100">Stickers</h3>
                  </div>
                  <div className="terminal-scroll max-h-48 overflow-y-auto divide-y divide-slate-800/70">
                    {stickerLogs.slice(0, 10).map((entry) => (
                      <div key={entry.id} className="px-4 py-2 flex justify-between gap-2 text-[11px] font-mono">
                        <span className="truncate text-slate-300">
                          <span className={entry.status === 'error' ? 'text-rose-400 mr-1.5' : 'text-emerald-400 mr-1.5'}>
                            {entry.command}
                          </span>
                          {entry.sourceType}→{entry.outputType}
                        </span>
                        <span className="text-slate-500 tabular-nums shrink-0">
                          {formatShortTime(entry.timestamp)}
                        </span>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {(sendStatusLogs.length > 0 || tagAllLogs.length > 0) && (
                <section className="rounded-xl bg-[#111822] border border-slate-800/90 overflow-hidden">
                  <div className="px-4 py-2.5 border-b border-slate-800 flex items-center gap-2">
                    <BellOff className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                    <h3 className="text-xs font-semibold text-slate-100">.send &amp; .tagall</h3>
                  </div>
                  <div className="terminal-scroll max-h-48 overflow-y-auto divide-y divide-slate-800/70">
                    {sendStatusLogs.slice(0, 8).map((entry) => (
                      <div key={entry.id} className="px-4 py-2 flex justify-between gap-2 text-[11px] font-mono">
                        <span className="truncate text-slate-300">
                          <span className="text-emerald-400 mr-1.5">.send</span>
                          {entry.targetLabel}
                        </span>
                        <span className="text-slate-500 tabular-nums shrink-0">
                          {formatShortTime(entry.timestamp)}
                        </span>
                      </div>
                    ))}
                    {tagAllLogs.slice(0, 8).map((entry) => (
                      <div key={entry.id} className="px-4 py-2 flex justify-between gap-2 text-[11px] font-mono">
                        <span className="truncate text-slate-300">
                          <span className="text-emerald-400 mr-1.5">.tagall</span>
                          {entry.chatLabel} ({entry.taggedCount})
                        </span>
                        <span className="text-slate-500 tabular-nums shrink-0">
                          {formatShortTime(entry.timestamp)}
                        </span>
                      </div>
                    ))}
                  </div>
                </section>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
