import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  BellOff,
  CalendarClock,
  Eye,
  Heart,
  History,
  Info,
  KeyRound,
  MessageSquareReply,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Shield,
  ShieldAlert,
  Square,
  Sticker,
  Trash2,
  UserPlus,
  Zap,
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
  type PendingStatusItem,
  type PendingStatusProgress,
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
import {
  DEFAULT_UNIFIED_MODERATION_POLICY,
  type GroupSecurityConfig,
  type GroupSecurityLogEntry,
  type UnifiedModerationPolicy,
} from '../utils/groupSecurity';
import {
  MAX_SCHEDULE_WINDOW_MS,
  type ScheduledStatusItem,
  formatCountdown,
  isScheduleLocked,
  validateScheduleTimestamp,
} from '../utils/statusScheduler';
import {
  MAX_SPAM_DELAY_MS,
  MIN_SPAM_DELAY_MS,
  type LicenseConfig,
  type SpamSettings,
  type SpamStatusSnapshot,
  clampSpamDelayMs,
} from '../utils/licenseConfig';
import { formatShortTime } from '../types/whatsapp';

type AutomationSubTab = 'controls' | 'protections' | 'autoreply' | 'logs';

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
  pendingStatuses: PendingStatusItem[];
  pendingStatusProcessing: PendingStatusProgress;
  autoReplyConfig: AutoReplyConfig;
  autoReplyLogs: AutoReplyLogEntry[];
  groupGreetingsConfig: GroupGreetingsConfig;
  greetingLogs: GreetingLogEntry[];
  groupSecurityConfig: GroupSecurityConfig;
  groupSecurityLogs: GroupSecurityLogEntry[];
  scheduledStatuses: ScheduledStatusItem[];
  spamSettings: SpamSettings;
  spamStatus: SpamStatusSnapshot;
  licenseConfig: LicenseConfig;
  offlineBackup: OfflineBackupSummary;
  sendStatusLogs: SendStatusLogEntry[];
  stickerLogs: StickerLogEntry[];
  tagAllLogs: TagAllLogEntry[];
  onUpdateAntiDeleteDirect: (enabled: boolean) => void;
  onUpdateAntiEditDirect: (enabled: boolean) => void;
  onUpdateStatusAutomation: (patch: Partial<StatusAutomationConfig>) => void;
  onProcessPendingStatuses: (autoLike: boolean) => Promise<void>;
  onStopPendingStatuses: () => Promise<void>;
  onClearPendingStatuses: () => Promise<void>;
  onUpdateModerationPolicy: (patch: Partial<UnifiedModerationPolicy>) => Promise<void>;
  onUpdateAutoReplyEnabled: (enabled: boolean) => void;
  onAddAutoReplyRule: (rule: Partial<AutoReplyRule>) => Promise<boolean>;
  onUpdateAutoReplyRule: (ruleId: string, patch: Partial<AutoReplyRule>) => Promise<boolean>;
  onDeleteAutoReplyRule: (ruleId: string) => void;
  onUpdateGreetingsMaster: (enabled: boolean) => void;
  onUpdateOfflineBackupEnabled: (enabled: boolean) => void;
  onRunOfflineBackupCatchUp: () => Promise<void>;
  onUpdateSpamDelay: (delayMs: number) => Promise<void>;
  onStopSpam: () => Promise<void>;
  onUpdateLicenseConfig: (patch: Partial<LicenseConfig>) => Promise<boolean>;
  onSetScheduledStatusTime: (id: string, scheduledFor: string) => Promise<boolean>;
  onTriggerScheduledStatusNow: (id: string) => Promise<void>;
  onCancelScheduledStatus: (id: string) => Promise<void>;
  onDeleteScheduledStatus: (id: string) => Promise<void>;
}

const COMMANDS = [
  { cmd: '.menu / .help', desc: 'Full command directory' },
  { cmd: '.ping / .uptime', desc: 'Latency & linked uptime' },
  { cmd: '.ai [prompt]', desc: 'Gemini AI text & image Q&A' },
  { cmd: '.read', desc: 'Extract text (OCR) via Gemini' },
  { cmd: 'schedule / .schedule', desc: 'Queue post → set time on site' },
  { cmd: '.schedules', desc: 'List queued & timed status' },
  { cmd: '.cancelstatus <id>', desc: 'Cancel queued (>10s left)' },
  { cmd: '.send', desc: 'Reply to status → clean repost' },
  { cmd: '.open / .vv', desc: 'Reveal View-Once to Vault & DM' },
  { cmd: '.sticker / .antisticker', desc: 'Convert media ↔ stickers' },
  { cmd: '.spam [msg] [count]', desc: 'Fast burst (1–100 ms)' },
  { cmd: '.stop', desc: 'Stop active burst immediately' },
  { cmd: '.antilink / .antispam', desc: 'Group link & spam shields' },
  { cmd: '.antibot / .antistatus', desc: 'Bot & status mention shields' },
  { cmd: '.antidelete / .antiedit', desc: 'Private silent recovery toggles' },
  { cmd: '.warn / .warns / .warnlimit', desc: 'Shared warning counter & limit' },
  { cmd: '.profile', desc: 'Own or member profile card' },
  { cmd: '.kick / .add / .lock', desc: 'Group admin actions' },
  { cmd: '.promote / .demote', desc: 'Admin role controls' },
  { cmd: '.pin / .del / .admins', desc: 'Pin, bulk delete & tag admins' },
  { cmd: '.link / .groupinfo', desc: 'Admin invite link & group audit' },
  { cmd: '.plans / .expire', desc: 'License plans & validity' },
  { cmd: '.owner / .share', desc: 'Owner info & bot share card' },
  { cmd: '.tagall [msg]', desc: 'Silent group hidetag' },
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
  pendingStatuses,
  pendingStatusProcessing,
  autoReplyConfig,
  autoReplyLogs,
  groupGreetingsConfig,
  greetingLogs,
  groupSecurityConfig,
  groupSecurityLogs,
  scheduledStatuses,
  spamSettings,
  spamStatus,
  licenseConfig,
  offlineBackup,
  sendStatusLogs,
  stickerLogs,
  tagAllLogs,
  onUpdateAntiDeleteDirect,
  onUpdateAntiEditDirect,
  onUpdateStatusAutomation,
  onProcessPendingStatuses,
  onStopPendingStatuses,
  onClearPendingStatuses,
  onUpdateModerationPolicy,
  onUpdateAutoReplyEnabled,
  onAddAutoReplyRule,
  onUpdateAutoReplyRule,
  onDeleteAutoReplyRule,
  onUpdateGreetingsMaster,
  onUpdateOfflineBackupEnabled,
  onRunOfflineBackupCatchUp,
  onUpdateSpamDelay,
  onStopSpam,
  onUpdateLicenseConfig,
  onSetScheduledStatusTime,
  onTriggerScheduledStatusNow,
  onCancelScheduledStatus,
  onDeleteScheduledStatus,
}: AutomationTabViewProps) {
  const [subTab, setSubTab] = useState<AutomationSubTab>('controls');
  const [pendingModalOpen, setPendingModalOpen] = useState(false);
  const [pendingSessionAutoLike, setPendingSessionAutoLike] = useState(false);
  const policy = groupSecurityConfig.policy ?? DEFAULT_UNIFIED_MODERATION_POLICY;
  const [policyDraft, setPolicyDraft] = useState<UnifiedModerationPolicy>(policy);
  const [policySaving, setPolicySaving] = useState(false);
  const [policySavedNotice, setPolicySavedNotice] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [showInfo, setShowInfo] = useState(false);
  const [editingRuleId, setEditingRuleId] = useState<string | null>(null);
  const [trigger, setTrigger] = useState('');
  const [reply, setReply] = useState('');
  const [matchMode, setMatchMode] = useState<AutoReplyMatchMode>('contains');
  const [similarityPercent, setSimilarityPercent] = useState(DEFAULT_SIMILARITY_PERCENT);
  const [scope, setScope] = useState<AutoReplyScope>('all');
  const [groupOnlyWhenTagged, setGroupOnlyWhenTagged] = useState(false);
  const [groupOnlyWhenReplied, setGroupOnlyWhenReplied] = useState(false);
  const [cooldownSeconds, setCooldownSeconds] = useState(30);
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [formBusy, setFormBusy] = useState(false);
  const [testSample, setTestSample] = useState('');
  const [testScope, setTestScope] = useState<'direct' | 'groups'>('direct');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [spamDelayDraft, setSpamDelayDraft] = useState(() =>
    clampSpamDelayMs(spamSettings.delayMs)
  );
  const [spamSaving, setSpamSaving] = useState(false);
  const [licenseOpen, setLicenseOpen] = useState(false);
  const [licenseDraft, setLicenseDraft] = useState<LicenseConfig>(licenseConfig);
  const [licenseSaving, setLicenseSaving] = useState(false);
  const [licenseSavedNotice, setLicenseSavedNotice] = useState(false);

  useEffect(() => {
    setPolicyDraft(policy);
  }, [policy.maxWarnings]);

  useEffect(() => {
    setSpamDelayDraft(clampSpamDelayMs(spamSettings.delayMs));
  }, [spamSettings.delayMs]);

  useEffect(() => {
    setLicenseDraft(licenseConfig);
  }, [licenseConfig]);

  useEffect(() => {
    const hasActive = scheduledStatuses.some(
      (s) => s.status === 'pending' || s.status === 'awaiting_time'
    );
    if (!hasActive) return;
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [scheduledStatuses]);

  const activeRuleCount = autoReplyConfig.rules.filter((r) => r.enabled).length;
  const pendingSchedulesCount = scheduledStatuses.filter(
    (s) => s.status === 'awaiting_time' || s.status === 'pending'
  ).length;
  const totalLogsCount =
    autoReplyLogs.length +
    greetingLogs.length +
    groupSecurityLogs.length +
    antiDeleteLogs.length +
    antiEditLogs.length +
    statusAutomationLogs.length +
    stickerLogs.length +
    sendStatusLogs.length +
    tagAllLogs.length;

  const toDateTimeLocal = (iso: string | null) => {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
      d.getHours()
    )}:${pad(d.getMinutes())}`;
  };

  const handleSaveSpamDelay = async (nextVal: number) => {
    const clamped = clampSpamDelayMs(nextVal);
    setSpamDelayDraft(clamped);
    setSpamSaving(true);
    try {
      await onUpdateSpamDelay(clamped);
    } finally {
      setSpamSaving(false);
    }
  };

  const handleSaveLicense = async (e: FormEvent) => {
    e.preventDefault();
    setLicenseSaving(true);
    setLicenseSavedNotice(false);
    try {
      const ok = await onUpdateLicenseConfig(licenseDraft);
      if (ok) {
        setLicenseSavedNotice(true);
        window.setTimeout(() => setLicenseSavedNotice(false), 2000);
      }
    } finally {
      setLicenseSaving(false);
    }
  };

  const resetForm = () => {
    setEditingRuleId(null);
    setTrigger('');
    setReply('');
    setMatchMode('contains');
    setSimilarityPercent(DEFAULT_SIMILARITY_PERCENT);
    setScope('all');
    setGroupOnlyWhenTagged(false);
    setGroupOnlyWhenReplied(false);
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
    setGroupOnlyWhenTagged(false);
    setGroupOnlyWhenReplied(false);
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
    setGroupOnlyWhenTagged(Boolean(rule.groupOnlyWhenTagged));
    setGroupOnlyWhenReplied(Boolean(rule.groupOnlyWhenReplied));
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
        groupOnlyWhenTagged: scope === 'direct' ? false : groupOnlyWhenTagged,
        groupOnlyWhenReplied: scope === 'direct' ? false : groupOnlyWhenReplied,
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
    <div className="space-y-4 phantom-view-enter">
      {/* Compact Title + Inner Segmented Switcher */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <h1 className="text-xl font-semibold tracking-tight text-slate-100">
          Automation
        </h1>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-1 p-1 rounded-xl bg-[#0C1118]/92 backdrop-blur-md border border-slate-800 sm:w-auto">
          {(
            [
              { id: 'controls', label: 'Controls' },
              { id: 'protections', label: 'Anti Protection' },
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
                  ? 'bg-emerald-500 text-[#022C1D] font-semibold'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {/* Pending Status Modal */}
      {pendingModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Pending Status Queue"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
        >
          <div className="w-full max-w-md rounded-2xl bg-[#0C1118]/92 backdrop-blur-md border border-slate-700 p-5 space-y-4 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-slate-100">Pending Statuses</h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Previously received statuses saved while Auto View was OFF.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPendingModalOpen(false)}
                className="px-2.5 py-1 text-xs rounded-lg bg-[#121A24] text-slate-300 hover:text-white"
              >
                Close
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded-xl bg-[#06090D] border border-slate-800 p-2.5">
                <p className="text-[10px] font-mono text-slate-500 uppercase">Queued</p>
                <p className="text-lg font-semibold text-slate-100 tabular-nums">
                  {pendingStatuses.length}
                </p>
              </div>
              <div className="rounded-xl bg-[#06090D] border border-slate-800 p-2.5">
                <p className="text-[10px] font-mono text-slate-500 uppercase">Viewed</p>
                <p className="text-lg font-semibold text-emerald-400 tabular-nums">
                  {pendingStatusProcessing.viewed}
                </p>
              </div>
              <div className="rounded-xl bg-[#06090D] border border-slate-800 p-2.5">
                <p className="text-[10px] font-mono text-slate-500 uppercase">Remaining</p>
                <p className="text-lg font-semibold text-amber-300 tabular-nums">
                  {pendingStatusProcessing.running
                    ? pendingStatusProcessing.remaining
                    : pendingStatuses.length}
                </p>
              </div>
            </div>

            {(statusAutomationConfig.autoViewEnabled ||
              statusAutomationConfig.autoLikeEnabled) && (
              <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 px-3.5 py-2.5 text-xs text-amber-200 space-y-2">
                <p>
                  Switch OFF both <strong>Auto View</strong> and <strong>Auto Like</strong> before processing Pending Statuses.
                </p>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateStatusAutomation({
                      autoViewEnabled: false,
                      autoLikeEnabled: false,
                    })
                  }
                  className="px-3 py-1.5 text-[11px] font-semibold rounded-lg bg-amber-400 text-[#1F1402]"
                >
                  Turn Both OFF
                </button>
              </div>
            )}

            <label className="rounded-xl bg-[#06090D] border border-slate-800 px-3.5 py-2.5 flex items-center justify-between gap-3 cursor-pointer">
              <div>
                <p className="text-xs font-medium text-slate-200">
                  Auto Like for this session (💚)
                </p>
                <p className="text-[11px] text-slate-500">
                  Applies only while processing these pending statuses.
                </p>
              </div>
              <input
                type="checkbox"
                checked={pendingSessionAutoLike}
                onChange={(e) => setPendingSessionAutoLike(e.target.checked)}
                disabled={pendingStatusProcessing.running}
                className="accent-emerald-500 w-4 h-4"
              />
            </label>

            {pendingStatusProcessing.total > 0 && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px] font-mono text-slate-400 tabular-nums">
                  <span>
                    {pendingStatusProcessing.running
                      ? `Viewing ${pendingStatusProcessing.currentPosterName || '...'}`
                      : 'Last session'}
                  </span>
                  <span>
                    {pendingStatusProcessing.processed}/{pendingStatusProcessing.total}
                  </span>
                </div>
                <div className="h-2 rounded-full bg-[#06090D] overflow-hidden border border-slate-800">
                  <div
                    className="h-full bg-emerald-500 transition-all"
                    style={{
                      width: `${Math.min(
                        100,
                        Math.round(
                          (pendingStatusProcessing.processed /
                            Math.max(1, pendingStatusProcessing.total)) *
                            100
                        )
                      )}%`,
                    }}
                  />
                </div>
                <p className="text-[10px] font-mono text-slate-500 tabular-nums">
                  Liked: {pendingStatusProcessing.liked} · Expired: {pendingStatusProcessing.expired} · Failed: {pendingStatusProcessing.failed}
                </p>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              {pendingStatusProcessing.running ? (
                <button
                  type="button"
                  onClick={() => void onStopPendingStatuses()}
                  className="flex-1 min-h-[40px] inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-xl bg-rose-500 hover:bg-rose-400 text-white"
                >
                  <Square className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
                  Stop Processing
                </button>
              ) : (
                <button
                  type="button"
                  disabled={
                    !connected ||
                    pendingStatuses.length === 0 ||
                    statusAutomationConfig.autoViewEnabled ||
                    statusAutomationConfig.autoLikeEnabled
                  }
                  onClick={() => void onProcessPendingStatuses(pendingSessionAutoLike)}
                  className="flex-1 min-h-[40px] inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-45 disabled:cursor-not-allowed text-[#022C1D]"
                >
                  <Play className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
                  Start Auto View ({pendingStatuses.length})
                </button>
              )}

              {pendingStatuses.length > 0 && !pendingStatusProcessing.running && (
                <button
                  type="button"
                  onClick={() => void onClearPendingStatuses()}
                  className="min-h-[40px] px-3 py-2 text-xs font-medium rounded-xl bg-[#121A24] hover:bg-[#192431] text-slate-300 border border-slate-700"
                >
                  Clear
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Sub-Tab: Anti Protection & Unified Moderation */}
      {subTab === 'protections' && (
        <div className="space-y-4">
          <section className="rounded-2xl bg-[#0C1118]/92 backdrop-blur-md border border-slate-800/75 hover:border-emerald-500/20 transition-colors p-4 space-y-2.5">
            <div className="flex items-center gap-2">
              <Shield className="w-4 h-4 text-rose-400" aria-hidden="true" />
              <div>
                <h2 className="text-sm font-semibold text-slate-100">
                  Per-Group Max Warnings &amp; Fixed Anti-Spam
                </h2>
                <p className="text-[11px] text-slate-400">
                  Each group has its own Max Warnings limit (default 3) shared across Anti-Link, Anti-Spam, Anti-Bot, Anti-Status, and manual <span className="font-mono text-emerald-400">.warn</span>. Set it inside <strong className="text-slate-200">Groups → Group Details</strong> and tap <strong className="text-slate-200">Save</strong> (or send <span className="font-mono text-emerald-400">.warnlimit &lt;1-20&gt;</span> inside that group). Only group admins can change it.
                </p>
              </div>
            </div>

            <p className="text-[11px] text-slate-400 rounded-xl bg-[#06090D] border border-slate-800/80 px-3 py-2.5">
              Anti-Spam is locked with fixed rules for everyone: detects repeated messages (3x) or rapid bursts (5x) within 10 seconds, deletes spam, and adds 1 warning to that user&apos;s counter in that group. Members are removed when their warnings reach that group&apos;s max limit or if they keep spamming while the bot is deleting their spam.
            </p>
          </section>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {[
              {
                name: 'Anti-Link',
                desc: 'Deletes prohibited links without reposting them and adds 1 shared warning. Honors allowed domains.',
                count: Object.values(groupSecurityConfig.groups).filter((g) => g.antiLinkEnabled).length,
                kind: 'Moderation (Admin)',
              },
              {
                name: 'Anti-Spam',
                desc: 'Fixed 10s rule (ON/OFF only). Deletes repeated or rapid spam and adds 1 shared warning. Removes immediately if spam continues during cleanup.',
                count: Object.values(groupSecurityConfig.groups).filter((g) => g.antiSpamEnabled).length,
                kind: 'Moderation (Admin)',
              },
              {
                name: 'Anti-Bot',
                desc: 'Removes suspected automated bot messages in groups and adds 1 shared warning.',
                count: Object.values(groupSecurityConfig.groups).filter((g) => g.antiBotEnabled).length,
                kind: 'Moderation (Admin)',
              },
              {
                name: 'Anti-Status',
                desc: 'Detects members mentioning the group in WhatsApp statuses without reproducing the status.',
                count: Object.values(groupSecurityConfig.groups).filter((g) => g.antiStatusEnabled).length,
                kind: 'Moderation (Admin)',
              },
              {
                name: 'Anti-Delete',
                desc: 'Silently saves deleted messages privately for the owner. Never warns or reposts publicly.',
                count: antiDeleteGroupCount,
                kind: 'Silent Recovery',
              },
              {
                name: 'Anti-Edit',
                desc: 'Silently keeps original message text before edits for owner inspection. Never warns or reposts.',
                count: antiEditGroupCount,
                kind: 'Silent Recovery',
              },
            ].map((card) => (
              <div
                key={card.name}
                className="rounded-xl bg-[#0C1118]/92 backdrop-blur-md border border-slate-800/75 hover:border-emerald-500/20 transition-colors p-4 space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-slate-100">{card.name}</h3>
                  <span className="text-[10px] font-mono text-emerald-400 tabular-nums">
                    {card.count}/{totalGroups} groups
                  </span>
                </div>
                <p className="text-[11px] text-slate-400 leading-snug">{card.desc}</p>
                <p className="text-[10px] font-mono text-slate-500 pt-1">{card.kind}</p>
              </div>
            ))}
          </div>

          <section className="rounded-2xl bg-[#0C1118]/92 backdrop-blur-md border border-slate-800/75 hover:border-emerald-500/20 transition-colors p-4 space-y-2.5">
            <h2 className="text-sm font-semibold text-slate-100">
              Shared Warning History ({(groupSecurityConfig.warningHistory ?? []).length})
            </h2>
            {(groupSecurityConfig.warningHistory ?? []).length === 0 ? (
              <p className="text-xs text-slate-500">
                No moderation warnings recorded yet. Configure per-group toggles inside Groups → Group Details.
              </p>
            ) : (
              <div className="max-h-72 overflow-y-auto divide-y divide-slate-800/80 rounded-xl bg-[#06090D] border border-slate-800/80">
                {(groupSecurityConfig.warningHistory ?? []).slice(0, 40).map((entry) => (
                  <div
                    key={entry.id}
                    className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="text-slate-200 truncate">
                        <span className="font-mono text-[10px] text-amber-300 uppercase mr-1.5">
                          {entry.source}
                        </span>
                        <strong>{entry.memberName || entry.memberJid.split('@')[0]}</strong>{' '}
                        <span className="text-slate-400">in {entry.groupName}</span>
                      </p>
                      <p className="text-[11px] text-slate-500 truncate">
                        {entry.totalWarnings}/{entry.maxWarnings} · {entry.reason} · by {entry.actorLabel}
                      </p>
                    </div>
                    <span className="text-[10px] font-mono text-slate-500 shrink-0">
                      {formatShortTime(entry.timestamp)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* Sub-Tab 1: Controls */}
      {subTab === 'controls' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Status Automation */}
            <section className="rounded-xl bg-[#0C1118]/92 backdrop-blur-md border border-slate-800/75 hover:border-emerald-500/20 transition-colors p-4 space-y-2.5">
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
                      ? 'bg-emerald-500 text-[#022C1D] border-emerald-400'
                      : 'bg-[#06090D] text-slate-400 border-slate-800'
                  }`}
                >
                  {statusAutomationConfig.autoViewEnabled ? 'ON' : 'OFF'}
                </button>
              </div>

              <div className="rounded-lg px-3 py-2.5 flex items-center justify-between gap-3 bg-[#06090D] border border-slate-800/80">
                <div className="flex items-center gap-2 min-w-0">
                  <Heart
                    className={`w-3.5 h-3.5 shrink-0 ${
                      statusAutomationConfig.autoLikeEnabled
                        ? 'text-emerald-400 fill-emerald-400'
                        : 'text-slate-500'
                    }`}
                    aria-hidden="true"
                  />
                  <span className="text-xs text-slate-200 truncate">
                    Auto-Like (💚 independent)
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateStatusAutomation({
                      autoLikeEnabled: !statusAutomationConfig.autoLikeEnabled,
                    })
                  }
                  aria-pressed={statusAutomationConfig.autoLikeEnabled}
                  className={`min-h-[32px] px-2.5 py-1 text-[11px] font-mono font-semibold rounded-md border ${
                    statusAutomationConfig.autoLikeEnabled
                      ? 'bg-emerald-500 text-[#022C1D] border-emerald-400'
                      : 'bg-[#121A24] text-slate-400 border-slate-700'
                  }`}
                >
                  {statusAutomationConfig.autoLikeEnabled ? 'ON' : 'OFF'}
                </button>
              </div>

              <button
                type="button"
                onClick={() => setPendingModalOpen(true)}
                className="w-full rounded-lg px-3 py-2.5 flex items-center justify-between gap-3 bg-[#06090D] hover:bg-[#121A24] border border-slate-800/80 transition-colors text-left"
              >
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-200">
                    Pending Statuses
                  </p>
                  <p className="text-[11px] text-slate-500">
                    {pendingStatusProcessing.running
                      ? `Processing ${pendingStatusProcessing.processed}/${pendingStatusProcessing.total}`
                      : 'Tap to process unviewed statuses sequentially'}
                  </p>
                </div>
                <span className="px-2.5 py-1 rounded-md text-xs font-mono font-semibold bg-amber-500/15 text-amber-300 border border-amber-500/30 tabular-nums shrink-0">
                  {pendingStatuses.length}
                </span>
              </button>
            </section>

            {/* 1v1 Protection */}
            <section className="rounded-xl bg-[#0C1118]/92 backdrop-blur-md border border-slate-800/75 hover:border-emerald-500/20 transition-colors p-4 space-y-2.5">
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
                      : 'bg-[#06090D] border-slate-800 text-slate-400'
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
                      : 'bg-[#06090D] border-slate-800 text-slate-400'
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
            <section className="rounded-xl bg-[#0C1118]/92 backdrop-blur-md border border-slate-800/75 hover:border-emerald-500/20 transition-colors p-4 space-y-2.5">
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
                    className="min-h-[32px] inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-md bg-[#121A24] hover:bg-[#192431] disabled:opacity-45 disabled:cursor-not-allowed text-cyan-300 border border-slate-700/80"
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
                        : 'bg-[#06090D] text-slate-400 border-slate-800'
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
            <section className="rounded-xl bg-[#0C1118]/92 backdrop-blur-md border border-slate-800/75 hover:border-emerald-500/20 transition-colors p-4 space-y-2.5">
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
                      : 'bg-[#06090D] text-slate-400 border-slate-800'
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

          {/* Scheduled Statuses (Queue-first — time set exclusively on website, max 7 days, locked ≤10s) */}
          <section className="rounded-xl bg-[#0C1118]/92 backdrop-blur-md border border-slate-800/75 hover:border-emerald-500/20 transition-colors p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <CalendarClock
                  className="w-4 h-4 text-emerald-400 shrink-0"
                  aria-hidden="true"
                />
                <div className="min-w-0">
                  <h2 className="text-sm font-semibold text-slate-100">
                    Scheduled Statuses
                  </h2>
                  <p className="text-[11px] text-slate-400">
                    Reply <span className="font-mono text-emerald-400">schedule</span> in WhatsApp to queue any video/photo/text (zero media saved on site). Set or edit exact date, year &amp; time here (max 7 days · locked at 10s left).
                  </p>
                </div>
              </div>
              <span className="text-[11px] font-mono text-slate-400 tabular-nums shrink-0">
                {pendingSchedulesCount} active
              </span>
            </div>

            {scheduledStatuses.length === 0 ? (
              <div className="rounded-lg bg-[#06090D] border border-slate-800/80 px-3.5 py-4 text-xs text-slate-500">
                Queue is empty. In any WhatsApp chat, send a video, photo, audio, or text (with caption), reply{' '}
                <span className="font-mono text-slate-300">schedule</span>, and it will appear here ready for you to roll &amp; set the exact time.
              </div>
            ) : (
              <div className="divide-y divide-slate-800/80 rounded-lg bg-[#06090D] border border-slate-800/80 overflow-hidden">
                {[...scheduledStatuses]
                  .sort((a, b) => {
                    const rank = (s: ScheduledStatusItem['status']) =>
                      s === 'awaiting_time'
                        ? 0
                        : s === 'pending' || s === 'posting'
                        ? 1
                        : s === 'failed'
                        ? 2
                        : 3;
                    return rank(a.status) - rank(b.status);
                  })
                  .map((item) => (
                    <ScheduledStatusRow
                      key={item.id}
                      item={item}
                      nowMs={nowMs}
                      connected={connected}
                      onSetTime={onSetScheduledStatusTime}
                      onPostNow={onTriggerScheduledStatusNow}
                      onCancel={onCancelScheduledStatus}
                      onDelete={onDeleteScheduledStatus}
                    />
                  ))}
              </div>
            )}
          </section>

          {/* Burst Spam Speed + License Controls */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Fast Burst Spam Control (1ms - 100ms) */}
            <section className="rounded-xl bg-[#0C1118]/92 backdrop-blur-md border border-slate-800/75 hover:border-emerald-500/20 transition-colors p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Zap className="w-4 h-4 text-amber-400 shrink-0" aria-hidden="true" />
                  <h2 className="text-sm font-semibold text-slate-100">
                    Burst Spam Speed
                  </h2>
                </div>
                <span className="text-[11px] font-mono text-amber-300 tabular-nums">
                  {MIN_SPAM_DELAY_MS}–{MAX_SPAM_DELAY_MS} ms
                </span>
              </div>

              <div className="space-y-2">
                <div className="flex items-center gap-2.5">
                  <input
                    type="range"
                    min={MIN_SPAM_DELAY_MS}
                    max={MAX_SPAM_DELAY_MS}
                    value={spamDelayDraft}
                    onChange={(e) => setSpamDelayDraft(clampSpamDelayMs(Number(e.target.value)))}
                    onMouseUp={() => void handleSaveSpamDelay(spamDelayDraft)}
                    onTouchEnd={() => void handleSaveSpamDelay(spamDelayDraft)}
                    aria-label="Burst spam delay in milliseconds"
                    className="flex-1 accent-amber-400"
                  />
                  <div className="relative flex items-center w-20 shrink-0">
                    <input
                      type="number"
                      min={MIN_SPAM_DELAY_MS}
                      max={MAX_SPAM_DELAY_MS}
                      value={spamDelayDraft}
                      onChange={(e) =>
                        setSpamDelayDraft(clampSpamDelayMs(Number(e.target.value)))
                      }
                      aria-label="Delay in milliseconds"
                      className="w-full min-h-[34px] pl-2.5 pr-7 py-1 text-xs font-mono rounded-lg bg-[#06090D] border border-slate-800 text-slate-100 tabular-nums focus:outline-none focus:border-amber-400"
                    />
                    <span className="pointer-events-none absolute right-2 text-[10px] font-mono text-slate-500">
                      ms
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={spamSaving}
                    onClick={() => void handleSaveSpamDelay(spamDelayDraft)}
                    className="min-h-[34px] px-3 py-1 text-xs font-semibold rounded-lg bg-amber-400 hover:bg-amber-300 disabled:opacity-50 text-[#1F1402] shrink-0"
                  >
                    {spamSaving ? '...' : 'Save'}
                  </button>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
                  <span className="text-slate-400 tabular-nums">
                    {spamStatus.running
                      ? `Running: ${spamStatus.sent}/${spamStatus.total} sent (${spamStatus.delayMs} ms)`
                      : `Idle · .spam [msg] [count] · ${spamSettings.delayMs} ms`}
                  </span>
                  {spamStatus.running && (
                    <button
                      type="button"
                      onClick={() => void onStopSpam()}
                      className="min-h-[28px] inline-flex items-center gap-1 px-2.5 py-0.5 text-[11px] font-semibold rounded-md bg-rose-500 hover:bg-rose-400 text-white"
                    >
                      <Square className="w-2.5 h-2.5 fill-current" aria-hidden="true" />
                      Stop
                    </button>
                  )}
                </div>
              </div>
            </section>

            {/* License & Plans (Firebase-ready) */}
            <section className="rounded-xl bg-[#0C1118]/92 backdrop-blur-md border border-slate-800/75 hover:border-emerald-500/20 transition-colors p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <KeyRound className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
                  <h2 className="text-sm font-semibold text-slate-100 truncate">
                    License &amp; Plans
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => setLicenseOpen((v) => !v)}
                  className="min-h-[30px] px-2.5 py-1 text-[11px] font-medium rounded-md bg-[#121A24] hover:bg-[#192431] text-emerald-400 border border-slate-700/80 shrink-0"
                >
                  {licenseOpen ? 'Close' : 'Configure'}
                </button>
              </div>

              <div className="text-[11px] space-y-1">
                <p className="font-mono text-slate-300">
                  {licenseConfig.active ? 'ACTIVE' : 'PAUSED'} · {licenseConfig.planName} ·{' '}
                  <span className="text-slate-400">
                    {licenseConfig.source === 'firebase' ? 'Firebase Cloud' : 'Local (Firebase-ready)'}
                  </span>
                </p>
                <p className="text-slate-400">
                  {licenseConfig.expiresAt
                    ? `Expires ${new Date(licenseConfig.expiresAt).toLocaleString()}`
                    : 'No expiry set'}
                  {licenseConfig.ownerName ? ` · Owner: ${licenseConfig.ownerName}` : ''}
                </p>
                {licenseConfig.plans.length > 0 && (
                  <div className="pt-1.5 flex flex-wrap gap-1.5">
                    {licenseConfig.plans.map((plan) => (
                      <span
                        key={plan.id}
                        className="px-2 py-0.5 rounded-md bg-[#06090D] border border-slate-800 text-[10px] font-mono text-slate-300"
                      >
                        {plan.name}: {plan.priceLabel}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {licenseOpen && (
                <form
                  onSubmit={handleSaveLicense}
                  className="pt-2 border-t border-slate-800/80 space-y-2.5 text-xs"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={licenseDraft.planName}
                      onChange={(e) =>
                        setLicenseDraft((p) => ({ ...p, planName: e.target.value }))
                      }
                      placeholder="Plan name"
                      aria-label="License plan name"
                      className="min-h-[34px] px-2.5 py-1 rounded-lg bg-[#06090D] border border-slate-800 text-slate-100"
                    />
                    <input
                      type="datetime-local"
                      value={toDateTimeLocal(licenseDraft.expiresAt)}
                      onChange={(e) =>
                        setLicenseDraft((p) => ({
                          ...p,
                          expiresAt: e.target.value
                            ? new Date(e.target.value).toISOString()
                            : null,
                        }))
                      }
                      aria-label="License expiry date"
                      className="min-h-[34px] px-2.5 py-1 rounded-lg bg-[#06090D] border border-slate-800 text-slate-100"
                    />
                    <input
                      type="text"
                      value={licenseDraft.ownerName}
                      onChange={(e) =>
                        setLicenseDraft((p) => ({ ...p, ownerName: e.target.value }))
                      }
                      placeholder="Owner name"
                      aria-label="Owner name"
                      className="min-h-[34px] px-2.5 py-1 rounded-lg bg-[#06090D] border border-slate-800 text-slate-100"
                    />
                    <input
                      type="text"
                      value={licenseDraft.ownerContact}
                      onChange={(e) =>
                        setLicenseDraft((p) => ({ ...p, ownerContact: e.target.value }))
                      }
                      placeholder="Owner contact / WhatsApp"
                      aria-label="Owner contact"
                      className="min-h-[34px] px-2.5 py-1 rounded-lg bg-[#06090D] border border-slate-800 text-slate-100"
                    />
                  </div>
                  <input
                    type="text"
                    value={licenseDraft.ownerWebsite}
                    onChange={(e) =>
                      setLicenseDraft((p) => ({ ...p, ownerWebsite: e.target.value }))
                    }
                    placeholder="Website URL (shown in .owner & .share)"
                    aria-label="Owner website"
                    className="w-full min-h-[34px] px-2.5 py-1 rounded-lg bg-[#06090D] border border-slate-800 text-slate-100"
                  />
                  <input
                    type="text"
                    value={licenseDraft.paymentNote}
                    onChange={(e) =>
                      setLicenseDraft((p) => ({ ...p, paymentNote: e.target.value }))
                    }
                    placeholder="Payment instructions (shown in .plans)"
                    aria-label="Payment note"
                    className="w-full min-h-[34px] px-2.5 py-1 rounded-lg bg-[#06090D] border border-slate-800 text-slate-100"
                  />
                  <div className="flex items-center justify-between gap-2">
                    <label className="inline-flex items-center gap-2 text-[11px] text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={licenseDraft.active}
                        onChange={(e) =>
                          setLicenseDraft((p) => ({ ...p, active: e.target.checked }))
                        }
                        className="accent-emerald-500"
                      />
                      <span>License Active</span>
                    </label>
                    <button
                      type="submit"
                      disabled={licenseSaving}
                      className="min-h-[32px] px-3 py-1 text-xs font-semibold rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-[#022C1D]"
                    >
                      {licenseSaving
                        ? 'Saving...'
                        : licenseSavedNotice
                        ? 'Saved'
                        : 'Save License'}
                    </button>
                  </div>
                </form>
              )}
            </section>
          </div>

          {/* Compact Commands Grid */}
          <section className="rounded-xl bg-[#0C1118]/92 backdrop-blur-md border border-slate-800/75 hover:border-emerald-500/20 transition-colors p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-100">
                Commands (<span className="font-mono text-emerald-400">.menu</span>)
              </h2>
              <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                {COMMANDS.length} groups
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {COMMANDS.map((item) => (
                <div
                  key={item.cmd}
                  className="rounded-lg bg-[#06090D] border border-slate-800/80 px-3 py-2 flex items-center justify-between gap-2"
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
          <section className="rounded-xl bg-[#0C1118]/92 backdrop-blur-md border border-slate-800/75 hover:border-emerald-500/20 transition-colors px-4 py-3 flex flex-wrap items-center justify-between gap-2.5">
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
                    : 'bg-[#121A24] text-slate-300 border-slate-700/80 hover:text-slate-100'
                }`}
              >
                <Info className="w-3.5 h-3.5" aria-hidden="true" />
                More Info
              </button>
              <button
                type="button"
                onClick={openNewRuleForm}
                className="min-h-[34px] inline-flex items-center gap-1 px-3 py-1 text-xs font-semibold rounded-lg bg-[#121A24] hover:bg-[#192431] text-emerald-400 border border-slate-700/80 whitespace-nowrap"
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
                    ? 'bg-emerald-500 text-[#022C1D] border-emerald-400'
                    : 'bg-[#06090D] text-slate-400 border-slate-800'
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
              className="rounded-xl bg-[#0C1118]/92 backdrop-blur-md border border-sky-500/25 p-4 space-y-3 text-xs"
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
                <div className="rounded-lg bg-[#06090D] border border-slate-800 p-2.5 space-y-0.5">
                  <p className="font-semibold text-slate-200">Contains</p>
                  <p className="text-slate-400">
                    Matches anywhere in the message. e.g. <span className="font-mono text-emerald-400">price</span> matches &ldquo;what is the price?&rdquo;
                  </p>
                </div>
                <div className="rounded-lg bg-[#06090D] border border-slate-800 p-2.5 space-y-0.5">
                  <p className="font-semibold text-slate-200">Exact</p>
                  <p className="text-slate-400">
                    Matches only the exact word/phrase. e.g. <span className="font-mono text-emerald-400">okay</span> matches &ldquo;okay&rdquo;, not &ldquo;okay thanks&rdquo;.
                  </p>
                </div>
                <div className="rounded-lg bg-[#06090D] border border-slate-800 p-2.5 space-y-0.5">
                  <p className="font-semibold text-slate-200">Starts With</p>
                  <p className="text-slate-400">
                    Matches messages beginning with your word. e.g. <span className="font-mono text-emerald-400">ok</span> catches &ldquo;ok&rdquo;, &ldquo;okay&rdquo;, &ldquo;ok bro&rdquo;.
                  </p>
                </div>
                <div className="rounded-lg bg-[#06090D] border border-emerald-500/20 p-2.5 space-y-0.5">
                  <p className="font-semibold text-emerald-300">Similar (1% – 100%)</p>
                  <p className="text-slate-400">
                    Smart fuzzy match for typos &amp; slang. For <span className="font-mono text-emerald-400">okay</span> → 👍: <strong>50%</strong> catches &ldquo;ok&rdquo;, &ldquo;oky&rdquo;, &ldquo;okaaay&rdquo;; <strong>80%</strong> stays strict; <strong>1%</strong> matches almost anything close.
                  </p>
                </div>
                <div className="rounded-lg bg-[#06090D] border border-slate-800 p-2.5 space-y-0.5">
                  <p className="font-semibold text-slate-200">Match Case (Aa)</p>
                  <p className="text-slate-400">
                    <strong>OFF (recommended):</strong> ignores capital vs small letters (<span className="font-mono">ok</span>, <span className="font-mono">Ok</span>, <span className="font-mono">OK</span> all match). <strong>ON:</strong> only matches the exact capitalization you typed.
                  </p>
                </div>
                <div className="rounded-lg bg-[#06090D] border border-slate-800 p-2.5 space-y-0.5">
                  <p className="font-semibold text-slate-200">Wait Time / Cooldown (default 30s)</p>
                  <p className="text-slate-400">
                    After this rule replies in a chat, it waits that many seconds before replying to the same rule in that same chat again (prevents spam). Set <strong>0</strong> to reply every time; <strong>30</strong> = max once per 30 seconds per chat. <strong>All (Everyone)</strong> applies to both old and new contacts.
                  </p>
                </div>
              </div>

              <p className="text-[11px] text-slate-400">
                <strong>No clashes allowed:</strong> If a new or edited rule overlaps an existing one (like <span className="font-mono">ok</span> vs <span className="font-mono">okay</span> in the same chat type), PHANTOM asks you to delete or edit the old rule first so one command never gives two different answers.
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
                    className="flex-1 min-w-0 min-h-[36px] px-3 py-1 text-xs rounded-lg bg-[#06090D] border border-slate-800 text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-sky-400"
                  />
                  <select
                    value={testScope}
                    onChange={(e) => setTestScope(e.target.value as 'direct' | 'groups')}
                    aria-label="Test chat type"
                    className="min-h-[36px] px-2.5 text-[11px] rounded-lg bg-[#06090D] border border-slate-800 text-slate-200"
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
              className="rounded-xl bg-[#0C1118]/92 backdrop-blur-md border border-emerald-500/30 p-4 space-y-3"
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
                  className="min-h-[40px] px-3 py-2 text-xs rounded-lg bg-[#06090D] border border-slate-800 text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-emerald-500"
                />
                <div className="grid grid-cols-3 gap-1.5">
                  <select
                    value={matchMode}
                    onChange={(e) => setMatchMode(e.target.value as AutoReplyMatchMode)}
                    aria-label="Match mode"
                    className="min-h-[40px] px-2 py-1 text-[11px] rounded-lg bg-[#06090D] border border-slate-800 text-slate-200 focus:outline-none focus:border-emerald-500"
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
                    className="min-h-[40px] px-2 py-1 text-[11px] rounded-lg bg-[#06090D] border border-slate-800 text-slate-200 focus:outline-none focus:border-emerald-500"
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
                      className="w-full min-h-[40px] pl-2 pr-6 py-1 text-[11px] font-mono rounded-lg bg-[#06090D] border border-slate-800 text-slate-200 focus:outline-none focus:border-emerald-500 tabular-nums"
                    />
                    <span className="pointer-events-none absolute right-2 text-[10px] font-mono text-slate-500">
                      s
                    </span>
                  </div>
                </div>
              </div>

              {/* Group Reply Trigger Options (shown for Everyone or Groups scope) */}
              {(scope === 'all' || scope === 'groups') && (
                <div className="rounded-lg bg-[#06090D] border border-slate-800 px-3 py-2.5 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-medium text-slate-300">
                      In groups, reply when:
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        aria-pressed={!groupOnlyWhenTagged && !groupOnlyWhenReplied}
                        onClick={() => {
                          setGroupOnlyWhenTagged(false);
                          setGroupOnlyWhenReplied(false);
                        }}
                        className={`min-h-[30px] px-2.5 py-1 text-[11px] font-medium rounded-md border transition-colors ${
                          !groupOnlyWhenTagged && !groupOnlyWhenReplied
                            ? 'bg-emerald-500 text-[#022C1D] border-emerald-400 font-semibold'
                            : 'bg-[#0C1118]/92 backdrop-blur-md text-slate-400 border-slate-800 hover:text-slate-200'
                        }`}
                      >
                        All
                      </button>
                      <button
                        type="button"
                        aria-pressed={groupOnlyWhenTagged}
                        onClick={() => setGroupOnlyWhenTagged((v) => !v)}
                        className={`min-h-[30px] px-2.5 py-1 text-[11px] font-medium rounded-md border transition-colors ${
                          groupOnlyWhenTagged
                            ? 'bg-emerald-500 text-[#022C1D] border-emerald-400 font-semibold'
                            : 'bg-[#0C1118]/92 backdrop-blur-md text-slate-400 border-slate-800 hover:text-slate-200'
                        }`}
                      >
                        Only Tagged
                      </button>
                      <button
                        type="button"
                        aria-pressed={groupOnlyWhenReplied}
                        onClick={() => setGroupOnlyWhenReplied((v) => !v)}
                        className={`min-h-[30px] px-2.5 py-1 text-[11px] font-medium rounded-md border transition-colors ${
                          groupOnlyWhenReplied
                            ? 'bg-emerald-500 text-[#022C1D] border-emerald-400 font-semibold'
                            : 'bg-[#0C1118]/92 backdrop-blur-md text-slate-400 border-slate-800 hover:text-slate-200'
                        }`}
                      >
                        Only Reply to Me
                      </button>
                    </div>
                  </div>
                  <p className="text-[10px] text-slate-500">
                    {!groupOnlyWhenTagged && !groupOnlyWhenReplied
                      ? 'Replies to anyone in the group who sends this trigger.'
                      : groupOnlyWhenTagged && groupOnlyWhenReplied
                      ? 'Replies in groups only when someone @tags you or replies to your message.'
                      : groupOnlyWhenTagged
                      ? 'Replies in groups only when someone @tags you.'
                      : 'Replies in groups only when someone replies to your message.'}
                    {scope === 'all' ? ' Private 1v1 chats still reply normally.' : ''}
                  </p>
                </div>
              )}

              {/* Similarity Percent Control (shown only for Similar mode) */}
              {matchMode === 'similar' && (
                <div className="rounded-lg bg-[#06090D] border border-slate-800 px-3 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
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
                            ? 'bg-emerald-500 text-[#022C1D] border-emerald-400 font-bold'
                            : 'bg-[#0C1118]/92 backdrop-blur-md text-slate-400 border-slate-800'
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
                className="w-full px-3 py-2 text-xs rounded-lg bg-[#06090D] border border-slate-800 text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-emerald-500 resize-none"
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
                      className="px-2.5 py-1 text-[11px] font-medium rounded-md bg-[#121A24] text-slate-100 border border-slate-700"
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
                    className="min-h-[34px] px-3.5 py-1 text-xs font-semibold rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-45 text-[#022C1D]"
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
            className={`rounded-xl bg-[#0C1118]/92 backdrop-blur-md border border-slate-800/75 hover:border-emerald-500/20 transition-colors overflow-hidden transition-opacity ${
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
                    className="px-4 py-3 flex items-start justify-between gap-3 hover:bg-[#121A24]/50 transition-colors"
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
                            : 'everyone'}
                          {rule.scope !== 'direct' &&
                            (rule.groupOnlyWhenTagged || rule.groupOnlyWhenReplied) && (
                              <>
                                {' '}
                                ({rule.groupOnlyWhenTagged && rule.groupOnlyWhenReplied
                                  ? 'tagged/reply'
                                  : rule.groupOnlyWhenTagged
                                  ? 'tagged only'
                                  : 'reply only'})
                              </>
                            )}{' '}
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
                            ? 'bg-emerald-500 text-[#022C1D] border-emerald-400'
                            : 'bg-[#06090D] text-slate-500 border-slate-800'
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
            <div className="rounded-xl bg-[#0C1118]/92 backdrop-blur-md border border-slate-800/75 hover:border-emerald-500/20 transition-colors px-5 py-10 text-center text-xs text-slate-400">
              No automation logs yet.
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5 items-start">
              {groupSecurityLogs.length > 0 && (
                <section className="rounded-xl bg-[#0C1118]/92 backdrop-blur-md border border-slate-800/75 hover:border-emerald-500/20 transition-colors overflow-hidden">
                  <div className="px-4 py-2.5 border-b border-slate-800 flex items-center gap-2">
                    <Shield className="w-3.5 h-3.5 text-rose-400" aria-hidden="true" />
                    <h3 className="text-xs font-semibold text-slate-100">Group Security</h3>
                  </div>
                  <div className="terminal-scroll max-h-48 overflow-y-auto divide-y divide-slate-800/70">
                    {groupSecurityLogs.slice(0, 20).map((entry) => (
                      <div key={entry.id} className="px-4 py-2 text-[11px] font-mono space-y-0.5">
                        <div className="flex justify-between gap-2">
                          <span className="text-rose-300 truncate">
                            {entry.action.toUpperCase()} · {entry.groupName}
                          </span>
                          <span className="text-slate-500 tabular-nums shrink-0">
                            {formatShortTime(entry.timestamp)}
                          </span>
                        </div>
                        <p className="text-slate-400 truncate">{entry.detail}</p>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {greetingLogs.length > 0 && (
                <section className="rounded-xl bg-[#0C1118]/92 backdrop-blur-md border border-slate-800/75 hover:border-emerald-500/20 transition-colors overflow-hidden">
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
                <section className="rounded-xl bg-[#0C1118]/92 backdrop-blur-md border border-slate-800/75 hover:border-emerald-500/20 transition-colors overflow-hidden">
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
                <section className="rounded-xl bg-[#0C1118]/92 backdrop-blur-md border border-slate-800/75 hover:border-emerald-500/20 transition-colors overflow-hidden">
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
                <section className="rounded-xl bg-[#0C1118]/92 backdrop-blur-md border border-slate-800/75 hover:border-emerald-500/20 transition-colors overflow-hidden">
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
                <section className="rounded-xl bg-[#0C1118]/92 backdrop-blur-md border border-slate-800/75 hover:border-emerald-500/20 transition-colors overflow-hidden">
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
                <section className="rounded-xl bg-[#0C1118]/92 backdrop-blur-md border border-slate-800/75 hover:border-emerald-500/20 transition-colors overflow-hidden">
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
                <section className="rounded-xl bg-[#0C1118]/92 backdrop-blur-md border border-slate-800/75 hover:border-emerald-500/20 transition-colors overflow-hidden">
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

const QUICK_SCHEDULE_PRESETS: { label: string; offsetMs: number }[] = [
  { label: '+30s', offsetMs: 30_000 },
  { label: '+1m', offsetMs: 60_000 },
  { label: '+5m', offsetMs: 5 * 60_000 },
  { label: '+15m', offsetMs: 15 * 60_000 },
  { label: '+1h', offsetMs: 60 * 60_000 },
  { label: '+1d', offsetMs: 24 * 60 * 60_000 },
  { label: '+7d', offsetMs: MAX_SCHEDULE_WINDOW_MS },
];

function toDateTimeLocalWithSeconds(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function ScheduledStatusRow({
  item,
  nowMs,
  connected,
  onSetTime,
  onPostNow,
  onCancel,
  onDelete,
}: {
  item: ScheduledStatusItem;
  nowMs: number;
  connected: boolean;
  onSetTime: (id: string, scheduledFor: string) => Promise<boolean>;
  onPostNow: (id: string) => Promise<void>;
  onCancel: (id: string) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}) {
  const locked = isScheduleLocked(item, nowMs);
  const canEditTime =
    item.status === 'awaiting_time' ||
    item.status === 'pending' ||
    item.status === 'failed' ||
    item.status === 'cancelled';

  const [editing, setEditing] = useState(item.status === 'awaiting_time');
  const [draftValue, setDraftValue] = useState(() =>
    item.scheduledFor
      ? toDateTimeLocalWithSeconds(Date.parse(item.scheduledFor))
      : toDateTimeLocalWithSeconds(Date.now() + 60_000)
  );
  const [saving, setSaving] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (item.scheduledFor && !editing) {
      setDraftValue(toDateTimeLocalWithSeconds(Date.parse(item.scheduledFor)));
    }
  }, [item.scheduledFor, editing]);

  useEffect(() => {
    if (locked && editing) {
      setEditing(false);
    }
  }, [locked, editing]);

  const statusTone =
    item.status === 'posted'
      ? 'text-emerald-400'
      : item.status === 'failed'
      ? 'text-rose-400'
      : item.status === 'cancelled'
      ? 'text-slate-500'
      : item.status === 'posting'
      ? 'text-amber-300'
      : item.status === 'awaiting_time'
      ? 'text-amber-300'
      : 'text-sky-300';

  const statusLabel =
    item.status === 'awaiting_time'
      ? 'NEEDS TIME'
      : item.status.toUpperCase();

  const applyTime = async (targetMs: number) => {
    setLocalError(null);
    const check = validateScheduleTimestamp(targetMs);
    if (!check.ok) {
      setLocalError(check.error);
      return;
    }
    setSaving(true);
    try {
      const ok = await onSetTime(item.id, new Date(targetMs).toISOString());
      if (ok) {
        setEditing(false);
      }
    } finally {
      setSaving(false);
    }
  };

  const minAttr = toDateTimeLocalWithSeconds(nowMs + 1000);
  const maxAttr = toDateTimeLocalWithSeconds(nowMs + MAX_SCHEDULE_WINDOW_MS);

  return (
    <div className="px-3.5 py-3 space-y-2.5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="min-w-0 space-y-0.5">
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
            <span className="uppercase font-semibold text-emerald-400">
              {item.mediaType}
            </span>
            <span className={`uppercase font-semibold ${statusTone}`}>
              {statusLabel}
            </span>
            <span className="text-slate-500">#{item.id}</span>
            {item.scheduledFor && (
              <span className="text-slate-400 tabular-nums">
                {new Date(item.scheduledFor).toLocaleString()}
              </span>
            )}
          </div>
          <p className="text-xs text-slate-200 truncate">
            {item.captionPreview || '(no caption)'}
          </p>
          {item.error && (
            <p className="text-[11px] font-mono text-rose-400 truncate">
              {item.error}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          {item.status === 'pending' && item.scheduledFor && (
            <span
              className={`px-2 py-1 rounded-md border font-mono text-xs font-semibold tabular-nums ${
                locked
                  ? 'bg-rose-500/15 border-rose-500/35 text-rose-300'
                  : 'bg-[#0C1118]/92 backdrop-blur-md border-emerald-500/30 text-emerald-300'
              }`}
            >
              {locked ? `Locked · ${formatCountdown(item.scheduledFor, nowMs)}` : formatCountdown(item.scheduledFor, nowMs)}
            </span>
          )}
          {canEditTime && !locked && (
            <button
              type="button"
              onClick={() => {
                setLocalError(null);
                setDraftValue(
                  item.scheduledFor
                    ? toDateTimeLocalWithSeconds(Date.parse(item.scheduledFor))
                    : toDateTimeLocalWithSeconds(Date.now() + 60_000)
                );
                setEditing((v) => !v);
              }}
              className="min-h-[30px] inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-md bg-[#121A24] hover:bg-[#192431] text-amber-300 border border-slate-700/80"
            >
              <Pencil className="w-3 h-3" aria-hidden="true" />
              {item.status === 'awaiting_time' ? 'Set Time' : editing ? 'Close' : 'Edit Time'}
            </button>
          )}
          {(item.status === 'awaiting_time' ||
            item.status === 'pending' ||
            item.status === 'failed') && (
            <button
              type="button"
              disabled={!connected}
              onClick={() => void onPostNow(item.id)}
              className="min-h-[30px] inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-md bg-emerald-500 hover:bg-emerald-400 disabled:opacity-45 text-[#022C1D]"
            >
              <Play className="w-3 h-3" aria-hidden="true" />
              Post Now
            </button>
          )}
          {(item.status === 'pending' || item.status === 'awaiting_time') && (
            <button
              type="button"
              disabled={locked}
              title={locked ? 'Disabled when 10 seconds or less remain' : 'Cancel schedule'}
              onClick={() => void onCancel(item.id)}
              className="min-h-[30px] px-2 py-1 text-[11px] font-medium rounded-md bg-[#121A24] hover:bg-[#192431] disabled:opacity-40 disabled:cursor-not-allowed text-slate-300 border border-slate-700/80"
            >
              Cancel
            </button>
          )}
          <button
            type="button"
            disabled={locked}
            aria-label="Delete scheduled status"
            title={locked ? 'Disabled when 10 seconds or less remain' : 'Remove schedule'}
            onClick={() => void onDelete(item.id)}
            className="min-h-[30px] w-7 inline-flex items-center justify-center rounded-md text-slate-500 hover:text-rose-400 hover:bg-rose-500/10 disabled:opacity-35 disabled:cursor-not-allowed"
          >
            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Rolling Exact Date, Time (with seconds) & Year Editor */}
      {editing && !locked && (
        <div className="rounded-lg bg-[#0C1118]/92 backdrop-blur-md border border-amber-500/25 p-2.5 space-y-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {QUICK_SCHEDULE_PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                disabled={saving}
                onClick={() => {
                  const target = Date.now() + preset.offsetMs;
                  setDraftValue(toDateTimeLocalWithSeconds(target));
                  setLocalError(null);
                }}
                className="px-2 py-1 text-[11px] font-mono rounded-md bg-[#06090D] hover:bg-emerald-500/15 text-emerald-300 border border-slate-800 hover:border-emerald-500/40"
              >
                {preset.label}
              </button>
            ))}
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center gap-2">
            <input
              type="datetime-local"
              step={1}
              min={minAttr}
              max={maxAttr}
              value={draftValue}
              onChange={(e) => {
                setDraftValue(e.target.value);
                setLocalError(null);
              }}
              aria-label="Exact schedule date, time, and year"
              className="flex-1 min-h-[36px] px-2.5 py-1 text-xs font-mono rounded-lg bg-[#06090D] border border-slate-800 text-slate-100 focus:outline-none focus:border-emerald-500"
            />
            <button
              type="button"
              disabled={saving}
              onClick={() => void applyTime(new Date(draftValue).getTime())}
              className="min-h-[36px] px-3.5 py-1 text-xs font-semibold rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-[#022C1D] shrink-0"
            >
              {saving ? 'Saving...' : 'Save Schedule'}
            </button>
          </div>

          {localError && (
            <p className="text-[11px] font-mono text-rose-400">{localError}</p>
          )}
          <p className="text-[10px] font-mono text-slate-500">
            Roll exact year, date, hour, minute &amp; second · Max 7 days · Locks at 10s left
          </p>
        </div>
      )}
    </div>
  );
}
