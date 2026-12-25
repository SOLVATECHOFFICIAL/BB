import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Bookmark,
  Building2,
  Check,
  CheckCircle2,
  Link2,
  Loader2,
  Megaphone,
  MessageSquare,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import {
  APP_DEEP_LINKS,
  BUILT_IN_ADMIN_TEMPLATES,
  TEMPLATE_CATEGORIES,
  composeMessageWithLink,
  type AdminMessageTemplate,
  type TemplateCategoryId,
  type TemplateLinkKey,
} from '../utils/adminMessageTemplates';
import {
  type CompanyGroupSummary,
  type CompanyHubSnapshot,
  type RecoveryGroupId,
  type RecoveryUserItem,
} from '../utils/companyRecovery';
import { readLocalCache, writeLocalCache } from '../utils/localSyncCache';
import { AdminMessageComposeModal } from './AdminMessageComposeModal';
import { ModalPortal } from './ModalPortal';
import { ToggleSwitch } from './ToggleSwitch';
import { PageRefChip } from './PageRefChip';

type CompanySubTab = 'recovery' | 'broadcast' | 'templates';
type AudienceSegment =
  | 'all'
  | 'active_not_connected'
  | 'expired'
  | 'revoked'
  | 'unverified'
  | 'active';
type PastFilter = 'all' | 'due' | 'waiting';

interface CompanyUserRow {
  uid: string;
  fullName: string;
  email: string;
  phoneNumberNormalized: string;
  role: string;
  accountStatus: string;
  subscriptionStatus: string;
  planName: string | null;
  isLifetime: boolean;
  expiresAt: string | null;
  emailVerified: boolean;
  botStatus: 'connected' | 'connecting' | 'offline' | 'revoked' | 'no_session';
  hasSavedSession: boolean;
  sessionRevoked: boolean;
}

interface CompanyHubViewProps {
  authFetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  onNavigatePair: () => void;
  onHubStatsChange?: (attentionCount: number, pendingQueueCount: number) => void;
  onBroadcastStarted?: () => void;
}

const HUB_CACHE_KEY = 'phantom_company_hub_cache_v1';
const USERS_CACHE_KEY = 'phantom_company_users_cache_v1';
const TEMPLATES_CACHE_KEY = 'phantom_company_templates_cache_v1';
const VERSION_CACHE_KEY = 'phantom_company_sync_version_v1';
const QUEUE_PROMPT_DISMISSED_KEY = 'phantom_company_queue_prompt_dismissed_v1';

const TONE_BADGE_MAP: Record<string, string> = {
  rose: 'bg-rose-500/15 text-rose-300 border-rose-500/35',
  amber: 'bg-amber-500/15 text-amber-300 border-amber-500/35',
  sky: 'bg-sky-500/15 text-sky-300 border-sky-500/35',
  violet: 'bg-[#8B5CF6]/18 text-[#C4B5FD] border-[#8B5CF6]/40',
  emerald: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35',
  zinc: 'bg-zinc-800 text-zinc-300 border-zinc-700',
};

function classifyRowAccess(u: CompanyUserRow, freeAccessActive = false) {
  if (freeAccessActive && u.accountStatus !== 'suspended') {
    return { isActive: true, isExpired: false };
  }
  const nowMs = Date.now();
  const expMs = u.expiresAt ? Date.parse(u.expiresAt) : NaN;
  const isExpiredByClock =
    (u.subscriptionStatus === 'active' || u.subscriptionStatus === 'trial_active') &&
    !u.isLifetime &&
    Number.isFinite(expMs) &&
    expMs <= nowMs;
  const isExpired =
    u.subscriptionStatus === 'expired' ||
    u.subscriptionStatus === 'trial_expired' ||
    isExpiredByClock;
  const isActive =
    !isExpired &&
    (u.subscriptionStatus === 'active' ||
      u.subscriptionStatus === 'trial_active' ||
      u.isLifetime);
  return { isActive, isExpired };
}

export const CompanyHubView = memo(function CompanyHubView({
  authFetch,
  onNavigatePair,
  onHubStatsChange,
  onBroadcastStarted,
}: CompanyHubViewProps) {
  const [subTab, setSubTab] = useState<CompanySubTab>('recovery');
  const [hub, setHub] = useState<CompanyHubSnapshot | null>(() =>
    readLocalCache<CompanyHubSnapshot>(HUB_CACHE_KEY)
  );
  const [users, setUsers] = useState<CompanyUserRow[]>(
    () => readLocalCache<CompanyUserRow[]>(USERS_CACHE_KEY) ?? []
  );
  const [customTemplates, setCustomTemplates] = useState<AdminMessageTemplate[]>(
    () => readLocalCache<AdminMessageTemplate[]>(TEMPLATES_CACHE_KEY) ?? []
  );
  const [loading, setLoading] = useState(!hub);
  const [refreshing, setRefreshing] = useState(false);
  const [syncingAuth, setSyncingAuth] = useState(false);
  const [banner, setBanner] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);
  const [syncVersion, setSyncVersion] = useState<number>(
    () => readLocalCache<number>(VERSION_CACHE_KEY) ?? 0
  );

  // Recovery tab state
  const [selectedGroupId, setSelectedGroupId] = useState<RecoveryGroupId>('license_expired');
  const [bucketTab, setBucketTab] = useState<'new' | 'past'>('new');
  const [pastFilter, setPastFilter] = useState<PastFilter>('all');
  const [recoverySearch, setRecoverySearch] = useState('');
  const [showQueueDrawer, setShowQueueDrawer] = useState(false);
  const [showRuleEditor, setShowRuleEditor] = useState(false);
  const [ruleDraft, setRuleDraft] = useState({
    cooldownHours: 24,
    maxReminders: 2,
    linkKey: 'subscription' as TemplateLinkKey,
    message: '',
    followUpMessage: '',
  });
  const [sendingBulk, setSendingBulk] = useState(false);
  const [savingRule, setSavingRule] = useState(false);
  const [selectedRecoveryUids, setSelectedRecoveryUids] = useState<Set<string>>(new Set());
  const [confirmRemindModal, setConfirmRemindModal] = useState<{
    uids: string[];
    waitingCount: number;
    cooldownHours: number;
  } | null>(null);
  const prevBotConnectedRef = useRef<boolean | null>(null);
  const [showConnectedQueuePrompt, setShowConnectedQueuePrompt] = useState(false);

  // Unified Broadcast + User Picker state
  const [broadcastSegment, setBroadcastSegment] = useState<AudienceSegment>('all');
  const [userSearch, setUserSearch] = useState('');
  const [selectedUserUids, setSelectedUserUids] = useState<Set<string>>(new Set());
  const [broadcastMessage, setBroadcastMessage] = useState('');
  const [broadcastLinkKey, setBroadcastLinkKey] = useState<TemplateLinkKey>('pair');
  const [broadcastSending, setBroadcastSending] = useState(false);

  // Quick single-user compose modal
  const [composeRecipients, setComposeRecipients] = useState<
    Array<{ uid: string; fullName: string; email: string; phoneNumberNormalized: string }> | null
  >(null);
  const [composeMessage, setComposeMessage] = useState('');
  const [composeSending, setComposeSending] = useState(false);
  const [composeError, setComposeError] = useState<string | null>(null);

  // Templates tab state
  const [tplCategory, setTplCategory] = useState<'all' | 'saved' | TemplateCategoryId>('all');
  const [tplSearch, setTplSearch] = useState('');
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiGenerating, setAiGenerating] = useState(false);
  const [aiDrafts, setAiDrafts] = useState<AdminMessageTemplate[]>([]);

  const showToast = useCallback((type: 'ok' | 'error', text: string) => {
    setBanner({ type, text });
    window.setTimeout(() => {
      setBanner((prev) => (prev?.text === text ? null : prev));
    }, 5000);
  }, []);

  const hasHubRef = useRef<boolean>(Boolean(hub));
  useEffect(() => {
    hasHubRef.current = Boolean(hub);
  }, [hub]);

  const fetchHub = useCallback(
    async (force = false) => {
      if (force) setRefreshing(true);
      try {
        const res = await authFetch(`/api/admin/company/hub${force ? '?force=1' : ''}`, {
          cache: 'no-store',
        });
        if (!res.ok) throw new Error('Could not load Company hub.');
        const data = (await res.json()) as CompanyHubSnapshot;
        setHub(data);
        writeLocalCache(HUB_CACHE_KEY, data);
        onHubStatsChange?.(data.stats.totalAttention, data.stats.pendingQueueCount);

        const queueSig = Array.isArray(data.pendingQueue)
          ? data.pendingQueue.map((q) => q.id).sort().join(',')
          : String(data.stats.pendingQueueCount);
        const dismissedSig = (() => {
          try {
            return window.sessionStorage.getItem(QUEUE_PROMPT_DISMISSED_KEY) || '';
          } catch {
            return '';
          }
        })();

        if (
          data.adminBotConnected &&
          data.stats.pendingQueueCount > 0 &&
          (prevBotConnectedRef.current === false ||
            (prevBotConnectedRef.current === null && dismissedSig !== queueSig))
        ) {
          setShowConnectedQueuePrompt(true);
        } else if (data.stats.pendingQueueCount === 0) {
          setShowConnectedQueuePrompt(false);
        }
        prevBotConnectedRef.current = data.adminBotConnected;
      } catch (err) {
        if (!hasHubRef.current) {
          showToast('error', err instanceof Error ? err.message : 'Failed to load hub.');
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [authFetch, onHubStatsChange, showToast]
  );

  const fetchUsers = useCallback(
    async (force = false) => {
      try {
        const res = await authFetch(`/api/admin/users${force ? '?force=1' : ''}`, {
          cache: 'no-store',
        });
        if (!res.ok) return;
        const data = (await res.json()) as { users?: CompanyUserRow[] };
        if (Array.isArray(data.users)) {
          setUsers(data.users);
          writeLocalCache(USERS_CACHE_KEY, data.users);
        }
      } catch {
        // Keep cached users
      }
    },
    [authFetch]
  );

  const fetchTemplates = useCallback(async () => {
    try {
      const res = await authFetch('/api/admin/message-templates', { cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json()) as { customTemplates?: AdminMessageTemplate[] };
      if (Array.isArray(data.customTemplates)) {
        setCustomTemplates(data.customTemplates);
        writeLocalCache(TEMPLATES_CACHE_KEY, data.customTemplates);
      }
    } catch {
      // Keep cached templates
    }
  }, [authFetch]);

  useEffect(() => {
    void fetchHub(false);
    void fetchUsers(false);
    void fetchTemplates();
    const onFreeAccessChange = () => {
      void fetchHub(true);
      void fetchUsers(true);
    };
    window.addEventListener('phantom:free-access-update', onFreeAccessChange);
    return () => window.removeEventListener('phantom:free-access-update', onFreeAccessChange);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Lightweight version poll for instant cache freshness
  useEffect(() => {
    const timer = window.setInterval(async () => {
      try {
        const res = await authFetch('/api/admin/sync-version', { cache: 'no-store' });
        if (!res.ok) return;
        const data = (await res.json()) as { version?: number };
        if (typeof data.version === 'number' && data.version !== syncVersion) {
          setSyncVersion(data.version);
          writeLocalCache(VERSION_CACHE_KEY, data.version);
          void fetchHub(false);
          void fetchUsers(false);
        }
      } catch {
        // Ignore transient poll error
      }
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [authFetch, fetchHub, fetchUsers, syncVersion]);

  const activeGroup: CompanyGroupSummary | undefined = useMemo(
    () => hub?.groups.find((g) => g.meta.id === selectedGroupId) ?? hub?.groups[0],
    [hub, selectedGroupId]
  );

  useEffect(() => {
    if (!activeGroup) return;
    setRuleDraft({
      cooldownHours: activeGroup.rule.cooldownHours,
      maxReminders: activeGroup.rule.maxReminders,
      linkKey: activeGroup.rule.linkKey,
      message: activeGroup.rule.message,
      followUpMessage: activeGroup.rule.followUpMessage,
    });
    setSelectedRecoveryUids(new Set());
  }, [activeGroup?.meta.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const openRuleEditor = () => {
    if (!activeGroup) return;
    setRuleDraft({
      cooldownHours: activeGroup.rule.cooldownHours,
      maxReminders: activeGroup.rule.maxReminders,
      linkKey: activeGroup.rule.linkKey,
      message: activeGroup.rule.message,
      followUpMessage: activeGroup.rule.followUpMessage,
    });
    setShowRuleEditor(true);
  };

  const handleSyncAuthAndCleanup = async () => {
    setSyncingAuth(true);
    try {
      const res = await authFetch('/api/admin/company/sync-auth', { method: 'POST' });
      const data = (await res.json()) as {
        checked?: number;
        newlyVerified?: number;
        ghostsRemoved?: number;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || 'Could not sync accounts.');
      showToast(
        'ok',
        `Checked ${data.checked ?? 0} accounts · ${data.newlyVerified ?? 0} newly verified · ${data.ghostsRemoved ?? 0} deleted accounts cleaned up.`
      );
      await Promise.all([fetchHub(true), fetchUsers(true)]);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Auth sync failed.');
    } finally {
      setSyncingAuth(false);
    }
  };

  const handleToggleAutoSend = async (groupId: RecoveryGroupId, enabled: boolean) => {
    try {
      const res = await authFetch(`/api/admin/company/rules/${groupId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ autoSend: enabled }),
      });
      if (!res.ok) throw new Error('Could not update auto-send rule.');
      showToast(
        'ok',
        enabled
          ? 'Auto-Send turned ON — live members will be sent automatically.'
          : 'Auto-Send paused for this group.'
      );
      await fetchHub(false);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Update failed.');
    }
  };

  const handleSaveRule = async () => {
    if (!activeGroup) return;
    setSavingRule(true);
    try {
      const res = await authFetch(`/api/admin/company/rules/${activeGroup.meta.id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(ruleDraft),
      });
      if (!res.ok) throw new Error('Could not save group rule.');
      setShowRuleEditor(false);
      showToast(
        'ok',
        `Saved rule for ${activeGroup.meta.label} (every ${ruleDraft.cooldownHours}h). Active timers keep their remaining time.`
      );
      await fetchHub(false);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Failed to save rule.');
    } finally {
      setSavingRule(false);
    }
  };

  const handleSendRecoveryUids = async (
    uids: string[],
    customMsg?: string,
    linkKey?: string
  ) => {
    if (uids.length === 0) return;
    const groupId = activeGroup?.meta.id;
    const groupLabel = activeGroup?.meta.shortLabel || 'group';
    const cooldownHours = activeGroup?.rule.cooldownHours ?? 24;
    setSendingBulk(true);
    try {
      const res = await authFetch('/api/admin/company/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          uids,
          expectedGroupId: groupId,
          customMessage: customMsg,
          linkKey,
          queueIfOffline: true,
        }),
      });
      const data = (await res.json()) as {
        sent?: number;
        queued?: number;
        skipped?: number;
        failed?: number;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || 'Could not send messages.');
      const parts: string[] = [];
      if (data.sent) {
        parts.push(
          bucketTab === 'past'
            ? `${data.sent} reminded (${groupLabel}) — timer reset to ${cooldownHours}h`
            : `${data.sent} sent (${groupLabel})`
        );
      }
      if (data.queued) parts.push(`${data.queued} added to waiting queue`);
      if (data.skipped) parts.push(`${data.skipped} skipped`);
      if (data.failed) parts.push(`${data.failed} failed`);
      showToast('ok', parts.join(' · ') || 'Done.');
      setSelectedRecoveryUids(new Set());
      setConfirmRemindModal(null);
      await fetchHub(false);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Send failed.');
    } finally {
      setSendingBulk(false);
    }
  };

  const requestBulkRecoverySend = (uids: string[]) => {
    if (!activeGroup || uids.length === 0) return;
    if (bucketTab === 'past') {
      const uidSet = new Set(uids);
      const waitingCount = activeGroup.pastItems.filter(
        (item) => uidSet.has(item.uid) && !item.dueForReminder && Boolean(item.nextReminderInHours)
      ).length;
      if (waitingCount > 0) {
        setConfirmRemindModal({
          uids,
          waitingCount,
          cooldownHours: activeGroup.rule.cooldownHours,
        });
        return;
      }
    }
    void handleSendRecoveryUids(uids);
  };

  const handleSendPendingQueue = async () => {
    setSendingBulk(true);
    try {
      const res = await authFetch('/api/admin/company/queue/send', { method: 'POST' });
      const data = (await res.json()) as {
        sent?: number;
        skipped?: number;
        skippedCooldown?: number;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || 'Could not send waiting queue.');
      const cooldownNote = data.skippedCooldown
        ? `, ${data.skippedCooldown} already messaged recently`
        : '';
      showToast(
        'ok',
        `Queue processed: ${data.sent ?? 0} sent, ${data.skipped ?? 0} skipped${cooldownNote}.`
      );
      setShowConnectedQueuePrompt(false);
      await fetchHub(false);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Queue send failed.');
    } finally {
      setSendingBulk(false);
    }
  };

  const handleClearQueue = async (itemId?: string) => {
    try {
      await authFetch(`/api/admin/company/queue${itemId ? `?id=${encodeURIComponent(itemId)}` : ''}`, {
        method: 'DELETE',
      });
      if (!itemId) setShowConnectedQueuePrompt(false);
      await fetchHub(false);
      showToast('ok', itemId ? 'Removed from queue.' : 'Waiting queue cleared.');
    } catch {
      showToast('error', 'Could not clear waiting queue.');
    }
  };

  const visibleRecoveryItems = useMemo(() => {
    if (!activeGroup) return [];
    const base = bucketTab === 'new' ? activeGroup.newItems : activeGroup.pastItems;
    const q = recoverySearch.trim().toLowerCase();
    return base.filter((item) => {
      if (bucketTab === 'past') {
        if (pastFilter === 'due' && !item.dueForReminder) return false;
        if (pastFilter === 'waiting' && item.dueForReminder) return false;
      }
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.email.toLowerCase().includes(q) ||
        item.phone.toLowerCase().includes(q)
      );
    });
  }, [activeGroup, bucketTab, pastFilter, recoverySearch]);

  const allVisibleRecoverySelected =
    visibleRecoveryItems.length > 0 &&
    visibleRecoveryItems.every((item) => selectedRecoveryUids.has(item.uid));

  const toggleSelectAllRecovery = () => {
    if (allVisibleRecoverySelected) {
      setSelectedRecoveryUids(new Set());
    } else {
      setSelectedRecoveryUids(new Set(visibleRecoveryItems.map((i) => i.uid)));
    }
  };

  const filteredBroadcastUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    const freeActive = Boolean(hub?.freeAccessActive);
    return users.filter((u) => {
      if (u.role === 'admin' || u.role === 'super_admin') return false;
      const { isActive, isExpired } = classifyRowAccess(u, freeActive);
      if (broadcastSegment === 'active_not_connected' && !(isActive && u.botStatus !== 'connected')) {
        return false;
      }
      if (broadcastSegment === 'expired' && !isExpired) return false;
      if (broadcastSegment === 'revoked' && u.botStatus !== 'revoked' && !u.sessionRevoked) {
        return false;
      }
      if (broadcastSegment === 'unverified' && u.emailVerified) return false;
      if (broadcastSegment === 'active' && !isActive) return false;
      if (!q) return true;
      return (
        u.fullName.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.phoneNumberNormalized.toLowerCase().includes(q)
      );
    });
  }, [users, broadcastSegment, userSearch, hub?.freeAccessActive]);

  const effectiveBroadcastTargets = useMemo(() => {
    const base =
      selectedUserUids.size > 0
        ? users.filter((u) => selectedUserUids.has(u.uid))
        : filteredBroadcastUsers;
    return base.filter(
      (u) => u.role !== 'admin' && u.role !== 'super_admin' && u.phoneNumberNormalized
    );
  }, [filteredBroadcastUsers, selectedUserUids, users]);

  const handleStartBroadcast = async () => {
    const clean = broadcastMessage.trim();
    if (!clean) {
      showToast('error', 'Type or pick a template message first.');
      return;
    }
    if (effectiveBroadcastTargets.length === 0) {
      showToast('error', 'No users with phone numbers selected.');
      return;
    }
    const finalMsg = composeMessageWithLink(clean, broadcastLinkKey, window.location.origin);
    setBroadcastSending(true);
    try {
      const res = await authFetch('/api/admin/whatsapp-broadcast', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: finalMsg,
          recipients: effectiveBroadcastTargets.map((u) => ({
            uid: u.uid,
            name: u.fullName || u.email || 'there',
            email: u.email,
            phone: u.phoneNumberNormalized,
          })),
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || 'Could not start broadcast.');
      showToast('ok', `Broadcast started to ${effectiveBroadcastTargets.length} user(s)!`);
      setBroadcastMessage('');
      setSelectedUserUids(new Set());
      onBroadcastStarted?.();
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Broadcast failed.');
    } finally {
      setBroadcastSending(false);
    }
  };

  const handleSendComposeModal = async () => {
    if (!composeRecipients || composeRecipients.length === 0) return;
    if (!composeMessage.trim()) {
      setComposeError('Please type a message first.');
      return;
    }
    setComposeSending(true);
    setComposeError(null);
    try {
      const res = await authFetch('/api/admin/whatsapp-broadcast', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: composeMessage.trim(),
          recipients: composeRecipients.map((u) => ({
            uid: u.uid,
            name: u.fullName || u.email || 'there',
            email: u.email,
            phone: u.phoneNumberNormalized,
          })),
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setComposeError(data.error || 'Could not send message.');
        return;
      }
      setComposeRecipients(null);
      setComposeMessage('');
      showToast('ok', `Sending message to ${composeRecipients.length} user(s).`);
      onBroadcastStarted?.();
    } catch {
      setComposeError('Network error while starting broadcast.');
    } finally {
      setComposeSending(false);
    }
  };

  const allTemplates = useMemo(
    () => [...customTemplates, ...BUILT_IN_ADMIN_TEMPLATES],
    [customTemplates]
  );

  const visibleTemplates = useMemo(() => {
    const q = tplSearch.trim().toLowerCase();
    return allTemplates.filter((t) => {
      if (tplCategory === 'saved' && !t.isCustom) return false;
      if (tplCategory !== 'all' && tplCategory !== 'saved' && t.category !== tplCategory) {
        return false;
      }
      if (!q) return true;
      return t.title.toLowerCase().includes(q) || t.body.toLowerCase().includes(q);
    });
  }, [allTemplates, tplCategory, tplSearch]);

  const handleGenerateAiTemplates = async () => {
    if (!aiPrompt.trim()) return;
    setAiGenerating(true);
    try {
      const res = await authFetch('/api/admin/message-templates/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: aiPrompt.trim(), count: 3 }),
      });
      const data = (await res.json()) as { templates?: AdminMessageTemplate[]; error?: string };
      if (!res.ok) throw new Error(data.error || 'AI generation failed.');
      setAiDrafts(Array.isArray(data.templates) ? data.templates : []);
      showToast('ok', 'AI generated template drafts below!');
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'AI generation failed.');
    } finally {
      setAiGenerating(false);
    }
  };

  const handleSaveTemplate = async (tpl: AdminMessageTemplate) => {
    try {
      const res = await authFetch('/api/admin/message-templates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: tpl.title,
          category: tpl.category,
          tone: tpl.tone,
          linkKey: tpl.linkKey,
          body: tpl.body,
          linkReason: tpl.linkReason,
        }),
      });
      if (!res.ok) throw new Error('Could not save template.');
      setAiDrafts((prev) => prev.filter((d) => d.id !== tpl.id));
      await fetchTemplates();
      showToast('ok', `Saved "${tpl.title}" to My Templates.`);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Save failed.');
    }
  };

  const handleDeleteTemplate = async (id: string) => {
    try {
      const res = await authFetch(`/api/admin/message-templates/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      if (!res.ok) throw new Error('Delete failed.');
      await fetchTemplates();
      showToast('ok', 'Template deleted.');
    } catch {
      showToast('error', 'Could not delete template.');
    }
  };

  const renderRecoveryRow = (item: RecoveryUserItem) => {
    const isChecked = selectedRecoveryUids.has(item.uid);
    const hasPhone = item.phone.replace(/\D/g, '').length >= 7;
    const ruleHours = activeGroup?.rule.cooldownHours ?? 24;
    return (
      <div
        key={item.uid}
        className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 px-3.5 py-3 rounded-xl bg-[#0D0D14] border border-zinc-800/85 hover:border-zinc-700 transition-colors"
      >
        <div className="flex items-start gap-3 min-w-0">
          <input
            type="checkbox"
            checked={isChecked}
            onChange={(e) => {
              setSelectedRecoveryUids((prev) => {
                const next = new Set(prev);
                if (e.target.checked) next.add(item.uid);
                else next.delete(item.uid);
                return next;
              });
            }}
            className="mt-1 accent-[#8B5CF6] w-4 h-4 shrink-0"
          />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium text-white text-sm truncate">{item.name}</span>
              <span className="text-[11px] font-mono text-zinc-400">{item.timeAgoLabel}</span>
              {item.inPendingQueue && (
                <span className="px-1.5 py-0.5 rounded-md text-[10px] font-semibold bg-amber-500/15 text-amber-300 border border-amber-500/30">
                  Queued
                </span>
              )}
              {item.bucket === 'past' && (
                <span className="px-1.5 py-0.5 rounded-md text-[10px] font-semibold bg-[#8B5CF6]/15 text-[#C4B5FD] border border-[#8B5CF6]/30">
                  Sent {item.reminderCount}x · {item.lastSentLabel}
                </span>
              )}
              {item.bucket === 'past' && item.dueForReminder && (
                <span className="px-1.5 py-0.5 rounded-md text-[10px] font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                  Due Now
                </span>
              )}
            </div>
            <p className="text-xs text-zinc-400 mt-0.5 truncate">
              {item.phone || 'No phone number'} · {item.reasonDetail}
            </p>
            {item.bucket === 'past' && (
              <p className="text-[11px] text-zinc-500 mt-0.5">
                {item.dueForReminder
                  ? `Ready to remind · Resets to ${ruleHours}h`
                  : item.nextReminderInHours
                    ? `Next auto in ~${item.nextReminderInHours}h · Resets to ${ruleHours}h`
                    : `Resets to ${ruleHours}h when reminded`}
              </p>
            )}
          </div>
        </div>

        <button
          type="button"
          disabled={!hasPhone || sendingBulk}
          onClick={() => void handleSendRecoveryUids([item.uid])}
          className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-[#8B5CF6] hover:bg-[#7C3AED] disabled:opacity-40 text-white transition-colors shrink-0 self-end sm:self-center"
        >
          <Send className="w-3.5 h-3.5" />
          {item.bucket === 'past' ? 'Remind' : hub?.adminBotConnected ? 'Send' : 'Queue'}
        </button>
      </div>
    );
  };

  return (
    <section className="space-y-3.5 pb-8">
      {/* Single Slim Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 bg-[#12121C] border border-zinc-800/85 rounded-2xl px-3.5 sm:px-4 py-2.5 min-w-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-[#8B5CF6]/18 border border-[#8B5CF6]/40 flex items-center justify-center text-[#A78BFA] shrink-0">
            <Building2 className="w-4 h-4" />
          </div>
          <div className="flex items-center gap-2 flex-wrap min-w-0">
            <h1 className="text-base sm:text-lg font-bold text-white tracking-tight">Company</h1>
            <PageRefChip
              tab="company"
              refTag="company_page"
              label="Link"
              className="!min-h-[22px] !py-0.5 !px-2 !text-[10px]"
            />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border ${
              hub?.adminBotConnected
                ? 'bg-emerald-500/12 text-emerald-300 border-emerald-500/30'
                : 'bg-amber-500/12 text-amber-300 border-amber-500/30'
            }`}
          >
            {hub?.adminBotConnected ? (
              <>
                <Wifi className="w-3.5 h-3.5" /> Sender Online
              </>
            ) : (
              <>
                <WifiOff className="w-3.5 h-3.5" /> Sender Offline
              </>
            )}
          </span>
          <button
            type="button"
            onClick={() => void handleSyncAuthAndCleanup()}
            disabled={syncingAuth}
            title="Refresh unverified emails and remove users deleted from Firebase Auth"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 disabled:opacity-50 text-xs font-medium text-zinc-200 transition-colors"
          >
            {syncingAuth ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
            )}
            Sync Auth &amp; Cleanup
          </button>
          <button
            type="button"
            onClick={() => {
              void fetchHub(true);
              void fetchUsers(true);
            }}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-xs font-medium text-zinc-200 transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            Sync
          </button>
        </div>
      </div>

      {/* Live Global Free Access banner */}
      {hub?.freeAccessActive && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-4 py-2.5 rounded-xl border border-emerald-400/40 bg-emerald-500/10 text-xs text-emerald-100">
          <span>
            <strong className="font-semibold text-emerald-300">
              Free Access Active ({hub.freeAccessTitle || 'Live'}):
            </strong>{' '}
            Every non-suspended user is currently treated as <strong>license active</strong> — unpaired users appear under Active · Not Connected so you can message them anytime.
          </span>
          <button
            type="button"
            onClick={() => {
              const title = hub.freeAccessTitle || 'Free Access';
              setSubTab('broadcast');
              setBroadcastSegment('active_not_connected');
              setSelectedUserUids(new Set());
              setBroadcastLinkKey('pair');
              setBroadcastMessage(
                `Hi {name}, you currently have an active free license (${title}), but your WhatsApp bot is not paired yet. Link your number below so your bot starts working for you right away!`
              );
            }}
            className="shrink-0 px-3 py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/40 text-emerald-200 font-medium transition-colors"
          >
            Draft Unpaired Message
          </button>
        </div>
      )}

      {/* Inline Toast */}
      {banner && (
        <div
          className={`flex items-center justify-between gap-2 px-4 py-2.5 rounded-xl border text-xs font-medium ${
            banner.type === 'ok'
              ? 'bg-emerald-500/12 border-emerald-500/35 text-emerald-200'
              : 'bg-rose-500/12 border-rose-500/35 text-rose-200'
          }`}
        >
          <span>{banner.text}</span>
          <button type="button" onClick={() => setBanner(null)}>
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Offline Sender Warning + Waiting Queue */}
      {hub && !hub.adminBotConnected && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/35">
          <div className="flex items-start gap-2.5">
            <AlertCircle className="w-4.5 h-4.5 text-amber-300 shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-semibold text-amber-100">
                Your WhatsApp is not connected
                {hub.stats.pendingQueueCount > 0
                  ? ` — ${hub.stats.pendingQueueCount} message(s) waiting`
                  : ''}
              </p>
              <p className="text-xs text-amber-200/80 mt-0.5">
                Triggered or auto-sent messages stay in the Waiting Queue until you link your WhatsApp number.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {hub.stats.pendingQueueCount > 0 && (
              <button
                type="button"
                onClick={() => setShowQueueDrawer((v) => !v)}
                className="px-3 py-1.5 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 text-xs font-semibold text-amber-100 border border-amber-400/30"
              >
                View Queue ({hub.stats.pendingQueueCount})
              </button>
            )}
            <button
              type="button"
              onClick={onNavigatePair}
              className="px-3 py-1.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-xs font-semibold text-zinc-950"
            >
              Connect WhatsApp
            </button>
          </div>
        </div>
      )}

      {/* Just-Connected Queue Prompt */}
      {hub && hub.adminBotConnected && hub.stats.pendingQueueCount > 0 && showConnectedQueuePrompt && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-2xl bg-emerald-500/12 border border-emerald-500/35">
          <div className="flex items-start gap-2.5">
            <CheckCircle2 className="w-4.5 h-4.5 text-emerald-300 shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-semibold text-emerald-100">
                WhatsApp linked — {hub.stats.pendingQueueCount} waiting message(s) ready
              </p>
              <p className="text-xs text-emerald-200/80 mt-0.5">
                Each user is re-checked live before sending so anyone who recovered or changed is skipped.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={sendingBulk}
              onClick={() => void handleSendPendingQueue()}
              className="px-3 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-xs font-semibold text-zinc-950 disabled:opacity-50"
            >
              {sendingBulk ? 'Sending...' : 'Send All Now'}
            </button>
            <button
              type="button"
              onClick={() => setShowQueueDrawer(true)}
              className="px-3 py-1.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-xs font-medium text-white"
            >
              Review
            </button>
            <button
              type="button"
              onClick={() => void handleClearQueue()}
              className="px-3 py-1.5 rounded-xl bg-zinc-900 hover:bg-rose-500/20 text-xs font-medium text-zinc-300 hover:text-rose-200"
            >
              Clear
            </button>
            <button
              type="button"
              aria-label="Dismiss queue prompt"
              onClick={() => {
                try {
                  const sig = hub.pendingQueue.map((q) => q.id).sort().join(',');
                  window.sessionStorage.setItem(QUEUE_PROMPT_DISMISSED_KEY, sig);
                } catch {
                  // Ignore storage errors
                }
                setShowConnectedQueuePrompt(false);
              }}
              className="p-1.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-zinc-400 hover:text-white"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Pending Queue Panel */}
      {showQueueDrawer && hub && (
        <div className="bg-[#12121C] border border-amber-500/30 rounded-2xl p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-white">
              Waiting Queue ({hub.pendingQueue.length})
            </h2>
            <div className="flex items-center gap-2">
              {hub.adminBotConnected && hub.pendingQueue.length > 0 && (
                <button
                  type="button"
                  disabled={sendingBulk}
                  onClick={() => void handleSendPendingQueue()}
                  className="px-3 py-1 rounded-lg bg-emerald-500 text-zinc-950 text-xs font-semibold"
                >
                  Send All
                </button>
              )}
              {hub.pendingQueue.length > 0 && (
                <button
                  type="button"
                  onClick={() => void handleClearQueue()}
                  className="px-3 py-1 rounded-lg bg-rose-500/15 text-rose-300 text-xs font-medium"
                >
                  Clear All
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowQueueDrawer(false)}
                className="p-1 text-zinc-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
          {hub.pendingQueue.length === 0 ? (
            <p className="text-xs text-zinc-400">No waiting messages right now.</p>
          ) : (
            <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
              {hub.pendingQueue.map((q) => (
                <div
                  key={q.id}
                  className="flex items-center justify-between gap-3 p-3 rounded-xl bg-[#0D0D14] border border-zinc-800"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-white truncate">
                      {q.name} · <span className="text-zinc-400 font-normal">{q.phone}</span>
                    </p>
                    <p className="text-[11px] text-zinc-400 truncate">{q.reasonDetail}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleClearQueue(q.id)}
                    className="p-1.5 rounded-lg text-zinc-400 hover:text-rose-300 hover:bg-rose-500/15"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 3 Clean Sub-Navigation Tabs (non-sticky so nothing stacks!) */}
      <div className="grid grid-cols-3 gap-2 bg-[#12121C] border border-zinc-800/85 rounded-2xl p-1.5">
        {[
          {
            id: 'recovery' as const,
            label: 'Recovery',
            icon: AlertCircle,
            count: hub?.stats.totalAttention,
          },
          {
            id: 'broadcast' as const,
            label: 'Broadcast',
            icon: Megaphone,
            count: users.length || undefined,
          },
          {
            id: 'templates' as const,
            label: 'Templates',
            icon: MessageSquare,
            count: allTemplates.length,
          },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = subTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id)}
              className={`flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl text-xs sm:text-sm font-medium transition-all ${
                active
                  ? 'bg-[#8B5CF6]/20 text-white border border-[#8B5CF6]/45'
                  : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800/50 border border-transparent'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span>{tab.label}</span>
              {typeof tab.count === 'number' && tab.count > 0 && (
                <span className="font-mono text-[10px] px-1.5 py-0.5 rounded-full bg-zinc-800 text-zinc-300">
                  {tab.count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* === TAB 1: RECOVERY === */}
      {subTab === 'recovery' && (
        <div className="space-y-3.5">
          {loading && !hub ? (
            <div className="flex items-center justify-center py-12 text-zinc-400 gap-2 text-sm">
              <Loader2 className="w-4 h-4 animate-spin" /> Loading recovery groups...
            </div>
          ) : hub ? (
            <>
              {/* Compact Stats Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                {[
                  { label: 'Needs Action', value: hub.stats.totalAttention, tone: 'text-white' },
                  { label: 'Live', value: hub.stats.newCount, tone: 'text-[#C4B5FD]' },
                  { label: 'Due Now', value: hub.stats.dueRemindersCount, tone: 'text-emerald-300' },
                  { label: 'Queue', value: hub.stats.pendingQueueCount, tone: 'text-amber-300' },
                  { label: 'Recovered', value: hub.stats.recoveredCount, tone: 'text-sky-300' },
                ].map((s) => (
                  <div
                    key={s.label}
                    className="flex items-center justify-between bg-[#12121C] border border-zinc-800/85 rounded-xl px-3 py-2"
                  >
                    <span className="text-[11px] text-zinc-400">{s.label}</span>
                    <span className={`text-base font-bold tabular-nums ${s.tone}`}>{s.value}</span>
                  </div>
                ))}
              </div>

              {/* Clean Group Pills */}
              <div className="flex flex-wrap gap-2">
                {hub.groups.map((g) => {
                  const active = selectedGroupId === g.meta.id;
                  return (
                    <button
                      key={g.meta.id}
                      type="button"
                      onClick={() => {
                        setSelectedGroupId(g.meta.id);
                        setBucketTab('new');
                        setPastFilter('all');
                        setRecoverySearch('');
                        setSelectedRecoveryUids(new Set());
                      }}
                      className={`inline-flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-medium border transition-all ${
                        active
                          ? 'bg-[#8B5CF6]/20 text-white border-[#8B5CF6]/55'
                          : 'bg-[#12121C] text-zinc-300 border-zinc-800 hover:border-zinc-700'
                      }`}
                    >
                      <span>{g.meta.shortLabel}</span>
                      <span
                        className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono border ${
                          TONE_BADGE_MAP[g.meta.badgeTone] || TONE_BADGE_MAP.zinc
                        }`}
                      >
                        {g.newCount} live
                      </span>
                      {g.pastCount > 0 && (
                        <span className="text-[10px] font-mono text-zinc-400">
                          {g.pastCount} sent
                        </span>
                      )}
                      {g.rule.autoSend && (
                        <span className="px-1.5 py-0.5 rounded-md text-[9px] font-bold uppercase tracking-wide bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
                          AUTO
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              {/* Selected Group Panel */}
              {activeGroup && (
                <div className="bg-[#12121C] border border-zinc-800/85 rounded-2xl p-4 sm:p-5 space-y-4">
                  {/* Group Toolbar */}
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-zinc-800/80">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <h2 className="text-base font-semibold text-white">
                          {activeGroup.meta.label}
                        </h2>
                        <span className="text-[11px] font-mono text-zinc-400">
                          Every {activeGroup.rule.cooldownHours}h · Max {activeGroup.rule.maxReminders}x
                        </span>
                      </div>
                      <p className="text-xs text-zinc-400 mt-0.5">
                        {activeGroup.meta.description}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                      <div className="flex items-center gap-2 bg-[#0D0D14] px-3 py-1.5 rounded-xl border border-zinc-800">
                        <span className="text-xs text-zinc-300">Auto-Send</span>
                        <ToggleSwitch
                          checked={activeGroup.rule.autoSend}
                          onChange={(checked) =>
                            void handleToggleAutoSend(activeGroup.meta.id, checked)
                          }
                          label={`Auto-send for ${activeGroup.meta.label}`}
                        />
                      </div>
                      <button
                        type="button"
                        onClick={openRuleEditor}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-xs font-medium text-zinc-200 transition-colors"
                      >
                        <SlidersHorizontal className="w-3.5 h-3.5" />
                        Edit Rule
                      </button>
                    </div>
                  </div>

                  {/* Live vs Sent/Remind Switch + Search + Past Filters */}
                  <div className="flex flex-col gap-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                      <div className="inline-flex rounded-xl bg-[#0D0D14] p-1 border border-zinc-800 w-fit">
                        <button
                          type="button"
                          onClick={() => {
                            setBucketTab('new');
                            setPastFilter('all');
                            setSelectedRecoveryUids(new Set());
                          }}
                          className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                            bucketTab === 'new'
                              ? 'bg-[#8B5CF6] text-white'
                              : 'text-zinc-400 hover:text-zinc-200'
                          }`}
                        >
                          Live ({activeGroup.newCount})
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setBucketTab('past');
                            setSelectedRecoveryUids(new Set());
                          }}
                          className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                            bucketTab === 'past'
                              ? 'bg-[#8B5CF6] text-white'
                              : 'text-zinc-400 hover:text-zinc-200'
                          }`}
                        >
                          Sent / Remind ({activeGroup.pastCount})
                        </button>
                      </div>

                      <div className="relative flex-1 sm:max-w-xs">
                        <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={recoverySearch}
                          onChange={(e) => setRecoverySearch(e.target.value)}
                          placeholder="Search name, email, or phone..."
                          className="w-full pl-9 pr-3 py-1.5 rounded-xl bg-[#0D0D14] border border-zinc-800 text-xs text-white focus:outline-none focus:border-[#8B5CF6]"
                        />
                      </div>
                    </div>

                    {/* Selection & Bulk Action Row */}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {visibleRecoveryItems.length > 0 && (
                          <button
                            type="button"
                            onClick={toggleSelectAllRecovery}
                            className="px-2.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-[11px] font-medium text-zinc-200"
                          >
                            {allVisibleRecoverySelected
                              ? 'Deselect All'
                              : `Select All (${visibleRecoveryItems.length})`}
                          </button>
                        )}
                        {selectedRecoveryUids.size > 0 && (
                          <button
                            type="button"
                            onClick={() => setSelectedRecoveryUids(new Set())}
                            className="px-2 py-1.5 rounded-lg text-[11px] text-zinc-400 hover:text-white"
                          >
                            Clear
                          </button>
                        )}
                        {bucketTab === 'past' && (
                          <div className="inline-flex items-center gap-1 ml-1">
                            {(
                              [
                                ['all', 'All'],
                                ['due', 'Due Now'],
                                ['waiting', 'Waiting'],
                              ] as const
                            ).map(([key, label]) => (
                              <button
                                key={key}
                                type="button"
                                onClick={() => {
                                  setPastFilter(key);
                                  setSelectedRecoveryUids(new Set());
                                }}
                                className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors ${
                                  pastFilter === key
                                    ? 'bg-[#8B5CF6]/20 text-white border-[#8B5CF6]/45'
                                    : 'bg-[#0D0D14] text-zinc-400 border-zinc-800 hover:text-zinc-200'
                                }`}
                              >
                                {label}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {selectedRecoveryUids.size > 0 && (
                          <button
                            type="button"
                            disabled={sendingBulk}
                            onClick={() =>
                              requestBulkRecoverySend(Array.from(selectedRecoveryUids))
                            }
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] disabled:opacity-50 text-white text-xs font-semibold"
                          >
                            <Send className="w-3.5 h-3.5" />
                            {bucketTab === 'past'
                              ? `Remind Selected (${selectedRecoveryUids.size})`
                              : hub.adminBotConnected
                                ? `Send Selected (${selectedRecoveryUids.size})`
                                : `Queue Selected (${selectedRecoveryUids.size})`}
                          </button>
                        )}
                        {bucketTab === 'new' && activeGroup.newCount > 0 && (
                          <button
                            type="button"
                            disabled={sendingBulk}
                            onClick={() =>
                              void handleSendRecoveryUids(activeGroup.newItems.map((i) => i.uid))
                            }
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-200 border border-emerald-500/30 text-xs font-semibold"
                          >
                            <Send className="w-3.5 h-3.5" />
                            {hub.adminBotConnected
                              ? `Send All Live (${activeGroup.newCount})`
                              : `Queue All Live (${activeGroup.newCount})`}
                          </button>
                        )}
                        {bucketTab === 'past' && activeGroup.dueRemindersCount > 0 && (
                          <button
                            type="button"
                            disabled={sendingBulk}
                            onClick={() =>
                              void handleSendRecoveryUids(
                                activeGroup.pastItems
                                  .filter((i) => i.dueForReminder)
                                  .map((i) => i.uid)
                              )
                            }
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-200 border border-emerald-500/30 text-xs font-semibold"
                          >
                            <Send className="w-3.5 h-3.5" />
                            Remind All Due ({activeGroup.dueRemindersCount})
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* List */}
                  {visibleRecoveryItems.length === 0 ? (
                    <div className="text-center py-8 text-xs text-zinc-400 bg-[#0D0D14] rounded-xl border border-dashed border-zinc-800">
                      {recoverySearch.trim()
                        ? 'No users match your search.'
                        : bucketTab === 'new'
                          ? activeGroup.rule.autoSend && hub.adminBotConnected
                            ? `All caught up — Auto-Send is ON for ${activeGroup.meta.label}.`
                            : `Nobody live in ${activeGroup.meta.label} right now.`
                          : pastFilter !== 'all'
                            ? `No ${pastFilter === 'due' ? 'due' : 'waiting'} users in ${activeGroup.meta.label}.`
                            : `No sent reminders in ${activeGroup.meta.label} yet.`}
                    </div>
                  ) : (
                    <div className="space-y-2">{visibleRecoveryItems.map(renderRecoveryRow)}</div>
                  )}
                </div>
              )}
            </>
          ) : null}
        </div>
      )}

      {/* === TAB 2: BROADCAST (Merged User Picker + Broadcast Composer) === */}
      {subTab === 'broadcast' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Left: Audience & Picker */}
          <div className="lg:col-span-7 bg-[#12121C] border border-zinc-800/85 rounded-2xl p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-white">1. Pick Recipients</h2>
              <span className="text-[11px] text-zinc-400">
                {selectedUserUids.size > 0
                  ? `${selectedUserUids.size} selected`
                  : `${effectiveBroadcastTargets.length} matching with phone`}
              </span>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  ['all', 'All Users'],
                  ['active_not_connected', 'Active · Not Connected'],
                  ['expired', 'Expired'],
                  ['revoked', 'Unlinked'],
                  ['unverified', 'Unverified'],
                  ['active', 'Active Only'],
                ] as const
              ).map(([seg, label]) => (
                <button
                  key={seg}
                  type="button"
                  onClick={() => {
                    setBroadcastSegment(seg);
                    setSelectedUserUids(new Set());
                  }}
                  className={`px-2.5 py-1.5 rounded-lg text-[11px] font-medium border transition-colors ${
                    broadcastSegment === seg
                      ? 'bg-[#8B5CF6]/20 text-white border-[#8B5CF6]/45'
                      : 'bg-[#0D0D14] text-zinc-400 border-zinc-800 hover:text-zinc-200'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="flex flex-col sm:flex-row gap-2">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={userSearch}
                  onChange={(e) => setUserSearch(e.target.value)}
                  placeholder="Search name, email, or phone..."
                  className="w-full pl-9 pr-3 py-2 rounded-xl bg-[#0D0D14] border border-zinc-800 text-xs text-white focus:outline-none focus:border-[#8B5CF6]"
                />
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() =>
                    setSelectedUserUids(
                      new Set(filteredBroadcastUsers.slice(0, 10).map((u) => u.uid))
                    )
                  }
                  className="px-2.5 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-[11px] font-medium text-zinc-200"
                >
                  First 10
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setSelectedUserUids(new Set(filteredBroadcastUsers.map((u) => u.uid)))
                  }
                  className="px-2.5 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-[11px] font-medium text-zinc-200"
                >
                  Select All ({filteredBroadcastUsers.length})
                </button>
                {selectedUserUids.size > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedUserUids(new Set())}
                    className="px-2 py-2 rounded-xl text-[11px] text-zinc-400 hover:text-white"
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>

            <div className="space-y-1.5 max-h-[430px] overflow-y-auto pr-1">
              {filteredBroadcastUsers.map((u) => {
                const checked = selectedUserUids.has(u.uid);
                return (
                  <div
                    key={u.uid}
                    className="flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl bg-[#0D0D14] border border-zinc-800/85"
                  >
                    <label className="flex items-center gap-3 min-w-0 cursor-pointer flex-1">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => {
                          setSelectedUserUids((prev) => {
                            const next = new Set(prev);
                            if (e.target.checked) next.add(u.uid);
                            else next.delete(u.uid);
                            return next;
                          });
                        }}
                        className="accent-[#8B5CF6] w-4 h-4 shrink-0"
                      />
                      <div className="min-w-0">
                        <p className="text-xs sm:text-sm font-medium text-white truncate">
                          {u.fullName || u.email}
                        </p>
                        <p className="text-[11px] text-zinc-400 truncate">
                          {u.phoneNumberNormalized || 'No phone'} ·{' '}
                          {hub?.freeAccessActive && u.accountStatus !== 'suspended'
                            ? `active (${hub.freeAccessTitle || 'Free Access'})`
                            : u.subscriptionStatus}{' '}
                          · Bot: {u.botStatus}
                        </p>
                      </div>
                    </label>
                    <button
                      type="button"
                      onClick={() => setComposeRecipients([u])}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-[#8B5CF6] text-[11px] font-medium text-zinc-200 hover:text-white transition-colors shrink-0"
                    >
                      <Send className="w-3 h-3" /> Send
                    </button>
                  </div>
                );
              })}
              {filteredBroadcastUsers.length === 0 && (
                <p className="text-center text-xs text-zinc-400 py-8">No matching users.</p>
              )}
            </div>
          </div>

          {/* Right: Composer */}
          <div className="lg:col-span-5 bg-[#12121C] border border-zinc-800/85 rounded-2xl p-4 space-y-3 h-fit">
            <div>
              <h2 className="text-sm font-semibold text-white">2. Write &amp; Send Message</h2>
              <p className="text-xs text-zinc-400 mt-0.5">
                {selectedUserUids.size > 0
                  ? `Sending only to the ${effectiveBroadcastTargets.length} checked user(s) with phone numbers.`
                  : `Sending to all ${effectiveBroadcastTargets.length} user(s) in this filter with phone numbers.`}
              </p>
            </div>

            <div className="grid grid-cols-1 gap-2.5">
              {hub?.freeAccessActive && (
                <button
                  type="button"
                  onClick={() => {
                    const title = hub.freeAccessTitle || 'Free Access';
                    setBroadcastSegment('active_not_connected');
                    setBroadcastLinkKey('pair');
                    setBroadcastMessage(
                      `Hi {name}, you currently have an active free license (${title}), but your WhatsApp bot is not paired yet. Link your number below so your bot starts working for you right away!`
                    );
                  }}
                  className="w-full text-left rounded-xl bg-emerald-500/10 hover:bg-emerald-500/18 border border-emerald-400/35 px-3 py-2 text-[11.5px] font-medium text-emerald-200 transition-colors"
                >
                  Use Free Access ({hub.freeAccessTitle || 'Live'}) unpaired reminder
                </button>
              )}
              <label className="space-y-1">
                <span className="text-[11px] text-zinc-400">Quick Pick Template</span>
                <select
                  defaultValue=""
                  onChange={(e) => {
                    const found = allTemplates.find((t) => t.id === e.target.value);
                    if (found) {
                      setBroadcastMessage(found.body);
                      setBroadcastLinkKey(found.linkKey);
                    }
                  }}
                  className="w-full rounded-xl bg-[#0D0D14] border border-zinc-800 px-3 py-2 text-xs text-white"
                >
                  <option value="">Choose a template...</option>
                  {allTemplates.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.isCustom ? '★ ' : ''}
                      {t.title}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-zinc-400">Auto-Add Deep Link</span>
                <select
                  value={broadcastLinkKey}
                  onChange={(e) => setBroadcastLinkKey(e.target.value as TemplateLinkKey)}
                  className="w-full rounded-xl bg-[#0D0D14] border border-zinc-800 px-3 py-2 text-xs text-white"
                >
                  {Object.values(APP_DEEP_LINKS).map((lk) => (
                    <option key={lk.key} value={lk.key}>
                      {lk.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <textarea
              rows={7}
              value={broadcastMessage}
              onChange={(e) => setBroadcastMessage(e.target.value)}
              placeholder="Write your message here (supports {name} and {email})..."
              className="w-full rounded-xl bg-[#0D0D14] border border-zinc-800 px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#8B5CF6]"
            />

            <button
              type="button"
              disabled={
                broadcastSending || !hub?.adminBotConnected || effectiveBroadcastTargets.length === 0
              }
              onClick={() => void handleStartBroadcast()}
              className="w-full inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] disabled:opacity-40 text-xs font-semibold text-white transition-colors"
            >
              <Megaphone className="w-4 h-4" />
              {broadcastSending
                ? 'Starting...'
                : selectedUserUids.size > 0
                  ? `Send to Selected (${effectiveBroadcastTargets.length})`
                  : `Send to All Matching (${effectiveBroadcastTargets.length})`}
            </button>
          </div>
        </div>
      )}

      {/* === TAB 3: TEMPLATES === */}
      {subTab === 'templates' && (
        <div className="space-y-4">
          {/* AI Generator */}
          <div className="bg-[#12121C] border border-[#8B5CF6]/35 rounded-2xl p-4 space-y-3">
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <Sparkles className="w-4 h-4 text-[#A78BFA]" />
              Template Generator
            </div>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={aiPrompt}
                onChange={(e) => setAiPrompt(e.target.value)}
                placeholder='e.g. "Easter update for active users who are disconnected"'
                className="flex-1 rounded-xl bg-[#0D0D14] border border-zinc-800 px-3.5 py-2 text-xs text-white focus:outline-none focus:border-[#8B5CF6]"
              />
              <button
                type="button"
                disabled={aiGenerating || !aiPrompt.trim()}
                onClick={() => void handleGenerateAiTemplates()}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] disabled:opacity-50 text-xs font-semibold text-white shrink-0"
              >
                {aiGenerating ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5" />
                )}
                Generate
              </button>
            </div>
            {aiDrafts.length > 0 && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 pt-1">
                {aiDrafts.map((d) => (
                  <div
                    key={d.id}
                    className="p-3 rounded-xl bg-[#0D0D14] border border-[#8B5CF6]/30 flex flex-col justify-between gap-2"
                  >
                    <div>
                      <p className="text-xs font-semibold text-white">{d.title}</p>
                      <p className="text-[11px] text-zinc-400 mt-1 line-clamp-4">{d.body}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleSaveTemplate(d)}
                      className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#8B5CF6]/20 hover:bg-[#8B5CF6]/35 text-[11px] font-semibold text-[#C4B5FD]"
                    >
                      <Bookmark className="w-3 h-3" /> Save Template
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Search & Filter */}
          <div className="bg-[#12121C] border border-zinc-800/85 rounded-2xl p-4 space-y-3">
            <div className="flex flex-col sm:flex-row gap-2">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={tplSearch}
                  onChange={(e) => setTplSearch(e.target.value)}
                  placeholder="Search templates..."
                  className="w-full pl-9 pr-3 py-2 rounded-xl bg-[#0D0D14] border border-zinc-800 text-xs text-white"
                />
              </div>
              <select
                value={tplCategory}
                onChange={(e) => setTplCategory(e.target.value as typeof tplCategory)}
                className="rounded-xl bg-[#0D0D14] border border-zinc-800 px-3 py-2 text-xs text-white"
              >
                <option value="all">All ({allTemplates.length})</option>
                <option value="saved">My Saved ({customTemplates.length})</option>
                {TEMPLATE_CATEGORIES.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 max-h-[520px] overflow-y-auto pr-1">
              {visibleTemplates.map((t) => (
                <div
                  key={t.id}
                  className="p-3.5 rounded-xl bg-[#0D0D14] border border-zinc-800/85 flex flex-col justify-between gap-2.5"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-xs font-semibold text-white">
                        {t.isCustom ? '★ ' : ''}
                        {t.title}
                      </p>
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-zinc-800 text-[10px] text-zinc-300 shrink-0">
                        <Link2 className="w-2.5 h-2.5" /> {t.linkKey}
                      </span>
                    </div>
                    <p className="text-[11px] text-zinc-400 mt-1.5 whitespace-pre-line line-clamp-4">
                      {t.body}
                    </p>
                  </div>
                  <div className="flex items-center justify-between gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        setBroadcastMessage(t.body);
                        setBroadcastLinkKey(t.linkKey);
                        setSubTab('broadcast');
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#8B5CF6]/20 hover:bg-[#8B5CF6]/35 text-[11px] font-medium text-[#C4B5FD]"
                    >
                      <Check className="w-3 h-3" /> Use in Broadcast
                    </button>
                    {t.isCustom && (
                      <button
                        type="button"
                        onClick={() => void handleDeleteTemplate(t.id)}
                        className="p-1 rounded-lg text-zinc-500 hover:text-rose-300 hover:bg-rose-500/15"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Centered Edit Rule Popup Modal */}
      {showRuleEditor && activeGroup && (
        <ModalPortal>
          <div
            className="fixed inset-0 z-[120] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
            onClick={() => setShowRuleEditor(false)}
          >
            <div
              className="w-full max-w-xl max-h-[90vh] overflow-y-auto rounded-2xl bg-[#12121C] border border-zinc-700/80 shadow-2xl p-5 space-y-4"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-3 pb-3 border-b border-zinc-800">
                <div>
                  <h3 className="text-base font-bold text-white">
                    Edit Rule — {activeGroup.meta.label}
                  </h3>
                  <p className="text-xs text-zinc-400 mt-0.5">
                    Existing waiting timers stay locked; the new gap applies to new members and future resets.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowRuleEditor(false)}
                  className="p-1.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-300"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="space-y-1">
                  <span className="text-[11px] text-zinc-400">Reminder Gap (hours)</span>
                  <input
                    type="number"
                    min={1}
                    max={168}
                    value={ruleDraft.cooldownHours}
                    onChange={(e) =>
                      setRuleDraft((d) => ({
                        ...d,
                        cooldownHours: Math.max(1, Math.min(168, Number(e.target.value) || 24)),
                      }))
                    }
                    className="w-full rounded-xl bg-[#0D0D14] border border-zinc-700 px-3 py-2 text-xs text-white"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] text-zinc-400">Max Reminders</span>
                  <input
                    type="number"
                    min={1}
                    max={10}
                    value={ruleDraft.maxReminders}
                    onChange={(e) =>
                      setRuleDraft((d) => ({
                        ...d,
                        maxReminders: Math.max(1, Math.min(10, Number(e.target.value) || 2)),
                      }))
                    }
                    className="w-full rounded-xl bg-[#0D0D14] border border-zinc-700 px-3 py-2 text-xs text-white"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] text-zinc-400">Auto-Add Link</span>
                  <select
                    value={ruleDraft.linkKey}
                    onChange={(e) =>
                      setRuleDraft((d) => ({
                        ...d,
                        linkKey: e.target.value as TemplateLinkKey,
                      }))
                    }
                    className="w-full rounded-xl bg-[#0D0D14] border border-zinc-700 px-3 py-2 text-xs text-white"
                  >
                    {Object.values(APP_DEEP_LINKS).map((lk) => (
                      <option key={lk.key} value={lk.key}>
                        {lk.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <label className="block space-y-1">
                <span className="text-[11px] text-zinc-400">
                  First Message (supports {'{name}'}, {'{timeAgo}'}, {'{plan}'})
                </span>
                <textarea
                  rows={4}
                  value={ruleDraft.message}
                  onChange={(e) => setRuleDraft((d) => ({ ...d, message: e.target.value }))}
                  className="w-full rounded-xl bg-[#0D0D14] border border-zinc-700 px-3 py-2 text-xs text-white focus:outline-none focus:border-[#8B5CF6]"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-[11px] text-zinc-400">
                  Follow-Up Reminder (every {ruleDraft.cooldownHours}h)
                </span>
                <textarea
                  rows={3}
                  value={ruleDraft.followUpMessage}
                  onChange={(e) =>
                    setRuleDraft((d) => ({ ...d, followUpMessage: e.target.value }))
                  }
                  className="w-full rounded-xl bg-[#0D0D14] border border-zinc-700 px-3 py-2 text-xs text-white focus:outline-none focus:border-[#8B5CF6]"
                />
              </label>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-zinc-800">
                <button
                  type="button"
                  onClick={() => setShowRuleEditor(false)}
                  className="px-4 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-xs font-medium text-zinc-200"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={savingRule}
                  onClick={() => void handleSaveRule()}
                  className="px-4 py-2 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-xs font-semibold text-white disabled:opacity-50"
                >
                  {savingRule ? 'Saving...' : 'Save Rule'}
                </button>
              </div>
            </div>
          </div>
        </ModalPortal>
      )}

      {/* Bulk Remind Confirmation Modal (for waiting users) */}
      {confirmRemindModal && (
        <ModalPortal>
          <div
            className="fixed inset-0 z-[125] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
            onClick={() => setConfirmRemindModal(null)}
          >
            <div
              className="w-full max-w-md rounded-2xl bg-[#12121C] border border-amber-500/40 shadow-2xl p-5 space-y-4"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start gap-3">
                <AlertCircle className="w-5 h-5 text-amber-300 shrink-0 mt-0.5" />
                <div>
                  <h3 className="text-sm font-bold text-white">Send early reminder now?</h3>
                  <p className="text-xs text-zinc-300 mt-1.5 leading-relaxed">
                    {confirmRemindModal.waitingCount} of the {confirmRemindModal.uids.length}{' '}
                    selected user(s) are still waiting on their current countdown. Sending now
                    will message them immediately and reset only their timers to{' '}
                    <strong className="text-white">{confirmRemindModal.cooldownHours}h</strong>.
                  </p>
                </div>
              </div>
              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setConfirmRemindModal(null)}
                  className="px-4 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-xs font-medium text-zinc-200"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={sendingBulk}
                  onClick={() => void handleSendRecoveryUids(confirmRemindModal.uids)}
                  className="px-4 py-2 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-xs font-semibold text-white disabled:opacity-50"
                >
                  {sendingBulk ? 'Sending...' : 'Remind Now'}
                </button>
              </div>
            </div>
          </div>
        </ModalPortal>
      )}

      {/* Quick Single-User Compose Modal (from Broadcast picker) */}
      {composeRecipients && (
        <AdminMessageComposeModal
          recipients={composeRecipients}
          message={composeMessage}
          onMessageChange={setComposeMessage}
          sending={composeSending}
          error={composeError}
          adminBotConnected={Boolean(hub?.adminBotConnected)}
          authFetch={authFetch}
          onClose={() => {
            setComposeRecipients(null);
            setComposeError(null);
          }}
          onSend={() => void handleSendComposeModal()}
        />
      )}
    </section>
  );
});
