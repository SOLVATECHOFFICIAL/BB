import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Clock3, Gift, Loader2, Radio, X } from 'lucide-react';
import { AppHeader } from './components/AppHeader';
import { AuthScreen } from './components/AuthScreen';
import { BottomTabBar } from './components/BottomTabBar';
import { DesktopSidebar } from './components/DesktopSidebar';
import { DashboardView } from './components/DashboardView';
import { VerifyEmailBanner } from './components/VerifyEmailBanner';
import { PairTabView } from './components/PairTabView';
import { GroupsTabView } from './components/GroupsTabView';
import { AutomationTabView, type AutomationSubTab } from './components/AutomationTabView';
import { VaultTabView } from './components/VaultTabView';
import { BroadcastTabView } from './components/BroadcastTabView';
import { UsersTabView } from './components/UsersTabView';
import { SubscriptionTabView } from './components/SubscriptionTabView';
import { AffiliateView } from './components/AffiliateView';
import { AdminPanelView, type AdminSectionTab } from './components/AdminPanelView';
import { CompanyHubView } from './components/CompanyHubView';
import { NotificationsView } from './components/NotificationsView';
import { SettingsHubView } from './components/SettingsHubView';
import { ChannelCheckView } from './components/ChannelCheckView';
import { InstallPromptBanner } from './components/InstallPromptBanner';
import { ModalPortal } from './components/ModalPortal';
import { PhantomLogo } from './components/PhantomBrand';
import { PhantomAiFloat } from './components/PhantomAiFloat';
import {
  GlobalNewYearCountdownBar,
  SeasonalOverlay,
} from './components/SeasonalOverlay';
import {
  NewYear2027Reveal,
  type NewYearRecapProfile,
} from './components/NewYear2027Reveal';
import { NEW_YEAR_TARGET_MS } from './config/update';
import { AdminLiveConnectedBar } from './components/AdminLiveConnectedBar';
import { LiveSubscriptionBanner } from './components/LiveSubscriptionBanner';
import { VideoGuidesView } from './components/VideoGuidesView';
import { VideoGuideModal } from './components/VideoGuideModal';
import {
  applyVideoGuidesUpdate,
  initVideoGuides,
  useVideoGuides,
} from './utils/videoGuidesClient';
import type { FreeAccessPublicStatus } from './utils/freeAccess';
import { useAuth } from './contexts/AuthContext';
import { useSeason } from './context/SeasonContext';
import { type AppTabId, type WhatsAppStateSnapshot } from './types/whatsapp';
import {
  showDeviceNotification,
  subscribeForegroundPush,
  syncExistingPushToken,
} from './utils/pwa';
import { readLocalCache, writeLocalCache } from './utils/localSyncCache';
import { apiUrl, getWebSocketUrl } from './utils/apiUrl';
import {
  getPageMetaForTab,
  parsePageFromLocation,
  syncDocumentMeta,
} from './utils/pageMeta';
import {
  formatCountdownMMSS,
  type CustomerNotification,
  type CustomerSubscription,
  type SubscriptionStatus,
} from './utils/subscription';
import { type AutoReactMode } from './utils/autoReact';
import { type CustomerQueueStatus } from './utils/connectingQueue';
import {
  DEFAULT_CHANNEL_AUTO_REACT_CONFIG,
  type ChannelAutoReactConfig,
} from './utils/channelAutoReact';
import {
  DEFAULT_HIDDEN_STATUS_STATE,
  DEFAULT_PENDING_STATUS_PROGRESS,
  DEFAULT_STATUS_AUTOMATION_CONFIG,
  type StatusAutomationConfig,
} from './utils/statusAutomation';
import {
  DEFAULT_AUTO_REPLY_CONFIG,
  sanitizeAutoReplyRule,
  type AutoReplyRule,
} from './utils/autoReply';
import {
  DEFAULT_FAKE_TYPING_CONFIG,
  type FakeTypingConfig,
} from './utils/fakeTyping';
import { type NewYearWishConfig } from './utils/newYearWish';
import {
  getAutoReplyLiveCacheKey,
  LEGACY_AUTOREPLY_DRAFT_KEY,
} from './utils/autoReplyHud';
import {
  DEFAULT_GROUP_GREETINGS_CONFIG,
  type GroupGreetingSettings,
} from './utils/groupGreetings';
import { createDefaultOfflineBackupSummary } from './utils/offlineBackup';
import {
  createDefaultGroupSecurityConfig,
  normalizeWarningHistory,
  type GroupSecuritySettings,
  type UnifiedModerationPolicy,
} from './utils/groupSecurity';
import { LOCAL_CACHE_KEYS, idbGet, idbSet } from './utils/localDb';
import {
  DEFAULT_LICENSE_CONFIG,
  DEFAULT_SPAM_SETTINGS,
  type LicenseConfig,
} from './utils/licenseConfig';
import { showErrorPopup } from './utils/errorPopup';
import {
  installSoundAutoUnlock,
  isValidSoundEventId,
  playSound,
  resolveSoundForNotificationType,
} from './utils/soundEngine';
import {
  clearBrowserSessionVault,
  loadBrowserSessionVault,
  saveBrowserSessionVault,
  type BrowserSessionVaultRecord,
} from './utils/browserSessionVault';
const STORAGE_TAB_KEY = 'phantom_active_tab_v1';

const INITIAL_WHATSAPP_STATE: WhatsAppStateSnapshot = {
  status: 'disconnected',
  socketLive: false,
  qrDataUrl: null,
  pairingCode: null,
  pairingTargetPhone: null,
  pairingConfirmedByServer: false,
  connectedUser: null,
  hasSavedSession: false,
  hasEverConnected: false,
  savedSessions: [],
  sessionsDiscovering: false,
  lastSessionDiscoveryAt: null,
  lastSessionDiscoveryError: null,
  removedFromPhone: false,
  lastConnectedAt: null,
  deviceProfile: 'ubuntu',
  browserProfile: 'Chrome · PHANTOM',
  storedMessageCount: 0,
  vaultCount: 0,
  lastError: null,
  vivLogs: [],
  decryptedMedia: [],
  autoReactConfig: { emojis: [], groups: {} },
  groups: [],
  groupsLoading: false,
  groupsLastUpdatedAt: null,
  autoReactLogs: [],
  channels: [],
  channelsLoading: false,
  channelAutoReactConfig: { ...DEFAULT_CHANNEL_AUTO_REACT_CONFIG },
  channelAutoReactLogs: [],
  tagAllLogs: [],
  antiDeleteConfig: { directChatsEnabled: false, groups: {} },
  antiDeleteLogs: [],
  antiEditConfig: { directChatsEnabled: false, groups: {} },
  antiEditLogs: [],
  statusAutomationConfig: DEFAULT_STATUS_AUTOMATION_CONFIG,
  statusAutomationLogs: [],
  statusHiddenState: DEFAULT_HIDDEN_STATUS_STATE,
  pendingStatuses: [],
  pendingStatusProcessing: { ...DEFAULT_PENDING_STATUS_PROGRESS },
  autoReplyConfig: { ...DEFAULT_AUTO_REPLY_CONFIG, rules: [] },
  autoReplyLogs: [],
  fakeTypingConfig: DEFAULT_FAKE_TYPING_CONFIG,
  groupGreetingsConfig: { ...DEFAULT_GROUP_GREETINGS_CONFIG, groups: {}, claims: {} },
  greetingLogs: [],
  offlineBackup: createDefaultOfflineBackupSummary(),
  sendStatusLogs: [],
  stickerLogs: [],
  groupSecurityConfig: createDefaultGroupSecurityConfig(),
  groupSecurityLogs: [],
  scheduledStatuses: [],
  spamSettings: { ...DEFAULT_SPAM_SETTINGS },
  spamStatus: {
    running: false,
    sent: 0,
    total: 0,
    chatJid: null,
    delayMs: DEFAULT_SPAM_SETTINGS.delayMs,
  },
  licenseConfig: { ...DEFAULT_LICENSE_CONFIG },
  waVersion: null,
  botUpdating: false,
  lastBotUpdateAt: null,
  lastBotUpdateSummary: null,
};

const SEEN_PUSH_IDS_KEY = 'phantom_seen_push_notif_ids_v1';

function loadSeenPushIds(): Set<string> {
  try {
    const raw = localStorage.getItem(SEEN_PUSH_IDS_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? new Set(parsed.filter((v): v is string => typeof v === 'string'))
      : new Set();
  } catch {
    return new Set();
  }
}

function saveSeenPushIds(ids: Set<string>): void {
  try {
    const arr = Array.from(ids);
    const bounded = arr.length > 150 ? arr.slice(arr.length - 150) : arr;
    localStorage.setItem(SEEN_PUSH_IDS_KEY, JSON.stringify(bounded));
  } catch {
    // Ignore storage issues
  }
}

function isValidTabId(value: string | null): value is AppTabId {
  return (
    value === 'groups' ||
    value === 'pair' ||
    value === 'notifications' ||
    value === 'automation' ||
    value === 'autoreply' ||
    value === 'broadcast' ||
    value === 'users' ||
    value === 'settings' ||
    value === 'security' ||
    value === 'vault' ||
    value === 'channel_check' ||
    value === 'subscription' ||
    value === 'affiliate' ||
    value === 'guides' ||
    value === 'admin' ||
    value === 'company'
  );
}

function loadInitialHudCode(): string | null {
  try {
    const parsed = parsePageFromLocation(window.location.pathname, window.location.search);
    return parsed.hudCode;
  } catch {
    return null;
  }
}

function loadSavedTab(): AppTabId {
  try {
    const parsed = parsePageFromLocation(window.location.pathname, window.location.search);
    if (parsed.hudCode) {
      return 'autoreply';
    }
    if (parsed.tab && isValidTabId(parsed.tab)) {
      return parsed.tab;
    }
    const saved = localStorage.getItem(STORAGE_TAB_KEY);
    if (isValidTabId(saved)) {
      return saved;
    }
  } catch {
    // Ignore storage or URL parsing issues
  }
  return 'pair';
}

export default function App() {
  const {
    authReady,
    user,
    profile,
    emailVerified,
    signOutUser,
    getIdToken,
    authFetch,
  } = useAuth();
  const season = useSeason();
  const { hasPublishedGuides } = useVideoGuides();
  useEffect(() => {
    initVideoGuides();
  }, []);
  const isSignedInSession = Boolean(authReady && user);
  const isVerifiedSession = Boolean(authReady && user && emailVerified);
  const authFetchRef = useRef(authFetch);
  authFetchRef.current = authFetch;
  const apiFetch = useCallback(
    (input: RequestInfo | URL, init?: RequestInit) => authFetchRef.current(input, init),
    []
  );

  const [activeTab, setActiveTab] = useState<AppTabId>(loadSavedTab);
  const [pendingHudCode, setPendingHudCode] = useState<string | null>(loadInitialHudCode);
  const [pendingLeaveTab, setPendingLeaveTab] = useState<AppTabId | null>(null);
  const [savingBeforeLeave, setSavingBeforeLeave] = useState(false);
  const autoReplyDirtyRef = useRef(false);
  const autoReplySaveFnRef = useRef<(() => Promise<boolean>) | null>(null);
  const [groupsSelectedJid, setGroupsSelectedJid] = useState<string | null>(null);
  const [controlsSubTab, setControlsSubTab] = useState<AutomationSubTab>('controls');
  const activeTabRef = useRef<AppTabId>(activeTab);
  activeTabRef.current = activeTab;
  const groupsSelectedJidRef = useRef<string | null>(groupsSelectedJid);
  groupsSelectedJidRef.current = groupsSelectedJid;
  const controlsSubTabRef = useRef<AutomationSubTab>(controlsSubTab);
  controlsSubTabRef.current = controlsSubTab;
  const settingsSubTabsRef = useRef<Set<AppTabId>>(
    new Set(['settings', 'security', 'vault', 'channel_check', 'subscription', 'affiliate', 'admin', 'dashboard'])
  );
  const settingsLastSubTabRef = useRef<AppTabId>(
    settingsSubTabsRef.current.has(activeTab) ? activeTab : 'settings'
  );
  const viewScrollYRef = useRef<Record<string, number>>({});

  const getScrollKey = useCallback(
    (tab: AppTabId, groupJid: string | null, ctrlSub: AutomationSubTab) => {
      if (tab === 'groups') return `groups:${groupJid || 'list'}`;
      if (tab === 'automation') return `automation:${ctrlSub}`;
      return tab;
    },
    []
  );

  const restoreScrollForKey = useCallback((key: string, fallback = 0) => {
    const targetY = viewScrollYRef.current[key] ?? fallback;
    requestAnimationFrame(() => {
      window.scrollTo({ top: targetY });
    });
  }, []);

  const handleSelectGroupJid = useCallback(
    (nextJid: string | null) => {
      const currentKey = getScrollKey(
        'groups',
        groupsSelectedJidRef.current,
        controlsSubTabRef.current
      );
      viewScrollYRef.current[currentKey] = window.scrollY;
      setGroupsSelectedJid(nextJid);
      const nextKey = getScrollKey('groups', nextJid, controlsSubTabRef.current);
      restoreScrollForKey(nextKey, 0);
    },
    [getScrollKey, restoreScrollForKey]
  );

  const handleOpenGroupFromAi = useCallback(
    (groupJid: string) => {
      handleSelectGroupJid(groupJid);
      setActiveTab('groups');
      requestAnimationFrame(() => {
        window.scrollTo({ top: 0 });
      });
    },
    [handleSelectGroupJid]
  );

  const handleControlsSubTabChange = useCallback(
    (nextSub: AutomationSubTab) => {
      const currentKey = getScrollKey(
        'automation',
        groupsSelectedJidRef.current,
        controlsSubTabRef.current
      );
      viewScrollYRef.current[currentKey] = window.scrollY;
      setControlsSubTab(nextSub);
      const nextKey = getScrollKey('automation', groupsSelectedJidRef.current, nextSub);
      restoreScrollForKey(nextKey, 0);
    },
    [getScrollKey, restoreScrollForKey]
  );

  const handleClearPendingHudCode = useCallback(() => {
    setPendingHudCode(null);
    try {
      const url = new URL(window.location.href);
      if (/^\/(?:h|hud)\/[a-z0-9]+/i.test(url.pathname)) {
        window.history.replaceState({}, '', `/a${url.hash}`);
      } else if (url.searchParams.has('hud')) {
        url.searchParams.delete('hud');
        window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
      }
    } catch {
      // Ignore history API issues
    }
  }, []);

  const handleAutoReplyDirtyChange = useCallback(
    (isDirty: boolean, saveNow: () => Promise<boolean>) => {
      autoReplyDirtyRef.current = isDirty;
      autoReplySaveFnRef.current = saveNow;
    },
    []
  );

  const performNavigateTab = useCallback(
    (target: AppTabId) => {
      const currentTab = activeTabRef.current;
      const currentKey = getScrollKey(
        currentTab,
        groupsSelectedJidRef.current,
        controlsSubTabRef.current
      );
      viewScrollYRef.current[currentKey] = window.scrollY;

      const settingsSet = settingsSubTabsRef.current;

      if (target === 'settings') {
        if (settingsSet.has(currentTab)) {
          settingsLastSubTabRef.current = 'settings';
          setActiveTab('settings');
          window.scrollTo({ top: 0 });
        } else {
          const restoreTab = settingsLastSubTabRef.current || 'settings';
          setActiveTab(restoreTab);
          restoreScrollForKey(
            getScrollKey(restoreTab, groupsSelectedJidRef.current, controlsSubTabRef.current),
            0
          );
        }
        return;
      }

      if (target === 'groups') {
        if (currentTab === 'groups') {
          setGroupsSelectedJid(null);
          window.scrollTo({ top: 0 });
        } else {
          setActiveTab('groups');
          restoreScrollForKey(
            getScrollKey('groups', groupsSelectedJidRef.current, controlsSubTabRef.current),
            0
          );
        }
        return;
      }

      if (target === 'automation') {
        if (currentTab === 'automation') {
          setControlsSubTab('controls');
          window.scrollTo({ top: 0 });
        } else {
          setActiveTab('automation');
          restoreScrollForKey(
            getScrollKey('automation', groupsSelectedJidRef.current, controlsSubTabRef.current),
            0
          );
        }
        return;
      }

      if (settingsSet.has(target)) {
        settingsLastSubTabRef.current = target;
      }

      if (currentTab === target) {
        window.scrollTo({ top: 0 });
      } else {
        setActiveTab(target);
        restoreScrollForKey(
          getScrollKey(target, groupsSelectedJidRef.current, controlsSubTabRef.current),
          0
        );
      }
    },
    [getScrollKey, restoreScrollForKey]
  );

  const handleNavigateTab = useCallback(
    (target: AppTabId) => {
      if (
        activeTabRef.current === 'autoreply' &&
        target !== 'autoreply' &&
        autoReplyDirtyRef.current
      ) {
        setPendingLeaveTab(target);
        return;
      }
      performNavigateTab(target);
    },
    [performNavigateTab]
  );

  const handleGoToPair = useCallback(() => {
    handleNavigateTab('pair');
  }, [handleNavigateTab]);

  const [whatsappState, setWhatsappState] =
    useState<WhatsAppStateSnapshot>(INITIAL_WHATSAPP_STATE);
  const [serverOnline, setServerOnline] = useState<boolean>(true);
  const [whatsappBusy, setWhatsappBusy] = useState(false);
  const [updatingBot, setUpdatingBot] = useState(false);
  const [updateNotice, setUpdateNotice] = useState<{
    tone: 'ok' | 'warn';
    text: string;
  } | null>(null);
  const [whatsappActionError, setWhatsappActionError] = useState<string | null>(null);
  const [refreshNonce, setRefreshNonce] = useState(0);
  const [serverIsAdmin, setServerIsAdmin] = useState(false);
  const [subscription, setSubscription] = useState<CustomerSubscription | null>(null);
  const [subscriptionStatus, setSubscriptionStatus] = useState<SubscriptionStatus>('none');
  const [serverOffsetMs, setServerOffsetMs] = useState(0);
  const [serverTickNow, setServerTickNow] = useState(() => Date.now());
  const [freeAccess, setFreeAccess] = useState<FreeAccessPublicStatus | null>(null);

  useEffect(() => {
    let cancelled = false;
    const loadFreeAccess = async () => {
      try {
        const res = await fetch(apiUrl('/api/free-access/status'), { cache: 'no-store' });
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as FreeAccessPublicStatus;
        if (typeof data?.active === 'boolean') {
          setFreeAccess(data);
        }
      } catch {
        // Non-fatal
      }
    };
    void loadFreeAccess();
    const onFreeAccessPush = (event: Event) => {
      const detail = (event as CustomEvent<FreeAccessPublicStatus>).detail;
      if (detail && typeof detail.active === 'boolean') {
        setFreeAccess(detail);
      }
    };
    window.addEventListener('phantom:free-access-update', onFreeAccessPush);
    return () => {
      cancelled = true;
      window.removeEventListener('phantom:free-access-update', onFreeAccessPush);
    };
  }, []);
  const [licenseNotice, setLicenseNotice] = useState<string | null>(null);
  const [adminStatusChecked, setAdminStatusChecked] = useState(false);
  const [accountSuspended, setAccountSuspended] = useState(false);
  const [suspensionReason, setSuspensionReason] = useState<string | null>(null);
  const [notifications, setNotifications] = useState<CustomerNotification[]>([]);
  const [unreadNotificationCount, setUnreadNotificationCount] = useState(0);
  const [dismissedBannerNotifIds, setDismissedBannerNotifIds] = useState<string[]>([]);
  const [adminInitialSection, setAdminInitialSection] = useState<AdminSectionTab>('users');
  const [adminBroadcastJob, setAdminBroadcastJob] = useState<{
    id: string;
    status: 'running' | 'done' | 'cancelled' | 'failed';
    total: number;
    sent: number;
    failed: number;
    skipped: number;
    currentRecipientName: string | null;
    messagePreview: string;
    errors: string[];
  } | null>(null);
  const [showInstallPromptManual, setShowInstallPromptManual] = useState(false);
  const [trialCongratsDismissedForUid, setTrialCongratsDismissedForUid] = useState<string | null>(
    null
  );
  const [browserVaultRecord, setBrowserVaultRecord] =
    useState<BrowserSessionVaultRecord | null>(null);
  const [restoringSessionBackup, setRestoringSessionBackup] = useState(false);
  const [customerQueueStatus, setCustomerQueueStatus] = useState<CustomerQueueStatus | null>(null);
  const [autoReconnectPaused, setAutoReconnectPaused] = useState(false);
  const [autoReconnectTick, setAutoReconnectTick] = useState(0);
  const vaultExportInFlightRef = useRef(false);
  const vaultRestoreInFlightRef = useRef(false);
  const autoReconnectInFlightRef = useRef(false);
  const autoReconnectAttemptsRef = useRef(0);
  const lastVaultExportAtRef = useRef(0);
  const lastAutoReconnectAtRef = useRef(0);

  const isAdmin = Boolean(serverIsAdmin || profile?.role === 'admin');
  const [companyAttentionCount, setCompanyAttentionCount] = useState(0);
  const activeToastNotif =
    notifications.find(
      (n) =>
        !n.read &&
        n.severity === 'important' &&
        !dismissedBannerNotifIds.includes(n.id) &&
        n.type !== 'account_suspended'
    ) || null;
  const activeToastNotifId = activeToastNotif?.id ?? null;

  useEffect(() => {
    if (!activeToastNotifId) return;
    const timer = window.setTimeout(() => {
      setDismissedBannerNotifIds((prev) =>
        prev.includes(activeToastNotifId) ? prev : [...prev, activeToastNotifId]
      );
    }, 5_000);
    return () => window.clearTimeout(timer);
  }, [activeToastNotifId]);
  const effectivelySuspended =
    !isAdmin && Boolean(accountSuspended || profile?.accountStatus === 'suspended');
  const effectiveSuspensionReason =
    suspensionReason || profile?.suspensionReason || 'Account suspended by administrator.';

  const handleSubscriptionSync = useCallback(
    (info: {
      isAdmin: boolean;
      status: SubscriptionStatus;
      subscription?: CustomerSubscription;
      serverOffsetMs?: number;
    }) => {
      setServerIsAdmin(info.isAdmin);
      setSubscriptionStatus(info.status);
      if (info.subscription) setSubscription(info.subscription);
      if (typeof info.serverOffsetMs === 'number' && Number.isFinite(info.serverOffsetMs)) {
        setServerOffsetMs(info.serverOffsetMs);
        setServerTickNow(Date.now() + info.serverOffsetMs);
      }
      if (info.status === 'active' || info.status === 'trial_active') {
        setLicenseNotice(null);
      }
      setAdminStatusChecked(true);
    },
    []
  );

  // Always surface action, toggle, update, and licence errors in a centered popup modal
  useEffect(() => {
    if (!whatsappActionError) return;
    showErrorPopup(whatsappActionError, 'Action Failed');
    setWhatsappActionError(null);
  }, [whatsappActionError]);

  useEffect(() => {
    if (updateNotice?.tone === 'warn' && updateNotice.text) {
      showErrorPopup(updateNotice.text, 'Bot Update Failed');
    }
  }, [updateNotice]);

  useEffect(() => {
    if (!licenseNotice) return;
    showErrorPopup(licenseNotice, 'Licence Required');
  }, [licenseNotice]);

  const prevUidRef = useRef<string | null>(null);

  // Clear in-memory WhatsApp state on logout AND on direct Account A -> Account B switch,
  // and immediately hydrate the newly signed-in account's own cached Auto-Reply settings.
  useEffect(() => {
    try {
      localStorage.removeItem(LEGACY_AUTOREPLY_DRAFT_KEY);
    } catch {
      // Ignore storage errors
    }

    const nextUid = user?.uid ?? null;
    if (prevUidRef.current === nextUid) return;
    prevUidRef.current = nextUid;

    setWhatsappState(() => {
      if (!nextUid) return INITIAL_WHATSAPP_STATE;
      try {
        const raw = localStorage.getItem(getAutoReplyLiveCacheKey(nextUid));
        if (raw) {
          const parsed = JSON.parse(raw) as { enabled?: unknown; rules?: unknown };
          if (typeof parsed.enabled === 'boolean' && Array.isArray(parsed.rules)) {
            const cleanRules = parsed.rules
              .map((r) => sanitizeAutoReplyRule(r))
              .filter((r): r is AutoReplyRule => Boolean(r));
            return {
              ...INITIAL_WHATSAPP_STATE,
              autoReplyConfig: { enabled: parsed.enabled, rules: cleanRules },
            };
          }
        }
      } catch {
        // Ignore corrupt cache
      }
      return INITIAL_WHATSAPP_STATE;
    });
    setWhatsappActionError(null);
    setUpdateNotice(null);
    setServerIsAdmin(false);
    setSubscription(null);
    setSubscriptionStatus('none');
    setServerOffsetMs(0);
    setLicenseNotice(null);
    setAdminStatusChecked(false);
    setAccountSuspended(false);
    setSuspensionReason(null);
    setNotifications([]);
    setUnreadNotificationCount(0);
    setDismissedBannerNotifIds([]);
    autoReplyDirtyRef.current = false;
  }, [user?.uid]);

  const lastSyncVersionsRef = useRef<{ configVersion: number; userVersion: number }>({
    configVersion: 0,
    userVersion: 0,
  });

  const subCacheKey = user?.uid ? `phantom_sub_cache_v1:${user.uid}` : null;
  const notifCacheKey = user?.uid ? `phantom_notif_cache_v1:${user.uid}` : null;

  const fetchSubscriptionSummary = useCallback(async (knownVersions?: { configVersion: number; userVersion: number }) => {
    if (!isSignedInSession) return;
    try {
      const res = await apiFetch('/api/subscriptions/me', { cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json()) as {
        isAdmin?: boolean;
        serverTime?: string;
        accountSuspended?: boolean;
        suspensionReason?: string | null;
        subscription?: CustomerSubscription;
      };
      const serverMs = data.serverTime ? Date.parse(data.serverTime) : NaN;
      const offsetMs = Number.isFinite(serverMs) ? serverMs - Date.now() : 0;
      if (Number.isFinite(serverMs)) {
        setServerOffsetMs(offsetMs);
        setServerTickNow(serverMs);
      }
      setServerIsAdmin(Boolean(data.isAdmin));
      setAccountSuspended(Boolean(data.accountSuspended));
      setSuspensionReason(data.suspensionReason ?? null);
      if (data.subscription) {
        setSubscription(data.subscription);
        setSubscriptionStatus(data.subscription.status);
        if (
          data.subscription.status === 'active' ||
          data.subscription.status === 'trial_active'
        ) {
          setLicenseNotice(null);
        }
      }
      if (knownVersions) {
        lastSyncVersionsRef.current = knownVersions;
      }
    } catch {
      // Ignore transient failures; real access security is enforced on backend
    } finally {
      setAdminStatusChecked(true);
    }
  }, [isSignedInSession, apiFetch]);

  const fetchNotifications = useCallback(async (knownVersions?: { configVersion: number; userVersion: number }) => {
    if (!isSignedInSession) return;
    try {
      const res = await apiFetch('/api/notifications', { cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json()) as {
        notifications?: CustomerNotification[];
        unreadCount?: number;
      };
      const list = Array.isArray(data.notifications) ? data.notifications : [];
      const unreadCount = typeof data.unreadCount === 'number' ? data.unreadCount : 0;
      setNotifications(list);
      setUnreadNotificationCount(unreadCount);
      if (knownVersions) {
        lastSyncVersionsRef.current = knownVersions;
      }

      // Fire a local device alert once per unseen unread notification when permitted
      if (
        typeof window !== 'undefined' &&
        'Notification' in window &&
        Notification.permission === 'granted'
      ) {
        const seen = loadSeenPushIds();
        const isFirstHydration = seen.size === 0;
        let changed = false;
        for (const item of list) {
          if (seen.has(item.id)) continue;
          seen.add(item.id);
          changed = true;
          if (!isFirstHydration && !item.read) {
            playSound(resolveSoundForNotificationType(item.type, item.severity), {
              dedupeKey: `notif:${item.id}`,
            });
            void showDeviceNotification(item.title, item.message, {
              tag: `phantom-${item.id}`,
              url: '/',
            });
          }
        }
        if (changed) saveSeenPushIds(seen);
      }
    } catch {
      // Non-fatal
    }
  }, [isSignedInSession, apiFetch]);

  const handleMarkNotificationRead = useCallback(
    async (id: string) => {
      try {
        const res = await apiFetch(`/api/notifications/${encodeURIComponent(id)}/read`, {
          method: 'POST',
        });
        if (res.ok) {
          setNotifications((prev) =>
            prev.map((n) => (n.id === id ? { ...n, read: true } : n))
          );
          setUnreadNotificationCount((c) => Math.max(0, c - 1));
        }
      } catch {
        // Ignore transient failure
      }
    },
    [apiFetch]
  );

  const handleMarkAllNotificationsRead = useCallback(async () => {
    try {
      const res = await apiFetch('/api/notifications/read-all', { method: 'POST' });
      if (res.ok) {
        setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
        setUnreadNotificationCount(0);
      }
    } catch {
      // Ignore transient failure
    }
  }, [apiFetch]);

  const handleDismissNotification = useCallback(
    async (id: string) => {
      const target = notifications.find((n) => n.id === id);
      const next = notifications.filter((n) => n.id !== id);
      const nextUnread =
        target && !target.read
          ? Math.max(0, unreadNotificationCount - 1)
          : unreadNotificationCount;
      setNotifications(next);
      setUnreadNotificationCount(nextUnread);
      try {
        await apiFetch(`/api/notifications/${encodeURIComponent(id)}/dismiss`, {
          method: 'POST',
        });
      } catch {
        // Non-fatal; will reconcile on next live sync
      }
    },
    [apiFetch, notifications, unreadNotificationCount]
  );

  // Instant uncached MongoDB live sync:
  // Always loads fresh subscription & notifications on open and updates immediately
  // whenever the server pushes a real-time WebSocket sync_event (zero stale localStorage).
  useEffect(() => {
    if (!isSignedInSession) return;

    let cancelled = false;
    void Promise.all([fetchSubscriptionSummary(), fetchNotifications()]);

    const syncIfChanged = async (forceRefresh = false) => {
      if (document.hidden && !forceRefresh) return;
      try {
        const res = await apiFetch('/api/sync-version', { cache: 'no-store' });
        if (!res.ok || cancelled) return;
        const payload = (await res.json()) as {
          configVersion?: number;
          userVersion?: number;
        };
        const remoteConfig =
          typeof payload.configVersion === 'number' ? payload.configVersion : 0;
        const remoteUser =
          typeof payload.userVersion === 'number' ? payload.userVersion : 0;
        const prev = lastSyncVersionsRef.current;
        const nextVersions = { configVersion: remoteConfig, userVersion: remoteUser };
        if (
          forceRefresh ||
          remoteUser !== prev.userVersion ||
          remoteConfig !== prev.configVersion
        ) {
          lastSyncVersionsRef.current = nextVersions;
          await Promise.all([
            fetchSubscriptionSummary(nextVersions),
            fetchNotifications(nextVersions),
          ]);
        }
      } catch {
        if (!cancelled) {
          await Promise.all([fetchSubscriptionSummary(), fetchNotifications()]);
        }
      }
    };

    const onLivePush = () => {
      void fetchSubscriptionSummary();
      void fetchNotifications();
    };
    window.addEventListener('phantom:sync-user', onLivePush);
    window.addEventListener('phantom:sync-config', onLivePush);

    // Lightweight version-check safety net for clients without an open WebSocket (e.g. expired/unverified)
    const id = window.setInterval(() => {
      void syncIfChanged(false);
    }, 15_000);
    const onVisibility = () => {
      if (!document.hidden) {
        void syncIfChanged(true);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      cancelled = true;
      window.clearInterval(id);
      window.removeEventListener('phantom:sync-user', onLivePush);
      window.removeEventListener('phantom:sync-config', onLivePush);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [isSignedInSession, apiFetch, fetchSubscriptionSummary, fetchNotifications]);

  // Admin-only RAM-backed WhatsApp broadcast progress tracker (runs across every tab)
  const fetchAdminBroadcastStatus = useCallback(async () => {
    if (!isVerifiedSession || !isAdmin) return;
    try {
      const res = await apiFetch('/api/admin/whatsapp-broadcast/active', { cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json()) as { job?: typeof adminBroadcastJob };
      setAdminBroadcastJob(data.job ?? null);
    } catch {
      // Ignore transient poll glitches
    }
  }, [isVerifiedSession, isAdmin, apiFetch]);

  useEffect(() => {
    if (!isVerifiedSession || !isAdmin) {
      setAdminBroadcastJob(null);
      return;
    }
    void fetchAdminBroadcastStatus();
    const onStarted = () => {
      void fetchAdminBroadcastStatus();
    };
    window.addEventListener('phantom:broadcast-started', onStarted);
    return () => window.removeEventListener('phantom:broadcast-started', onStarted);
  }, [isVerifiedSession, isAdmin, fetchAdminBroadcastStatus]);

  useEffect(() => {
    if (!isVerifiedSession || !isAdmin || adminBroadcastJob?.status !== 'running') return;
    const id = window.setInterval(() => {
      void fetchAdminBroadcastStatus();
    }, 1200);
    return () => window.clearInterval(id);
  }, [isVerifiedSession, isAdmin, adminBroadcastJob?.status, fetchAdminBroadcastStatus]);

  // Refresh/sync existing FCM token & listen for foreground messages ONLY when permission is already granted (never auto-prompts)
  useEffect(() => {
    if (!isVerifiedSession || !user?.uid) return;
    void syncExistingPushToken({ authFetch: apiFetch, uid: user.uid });
    let disposed = false;
    let unsubscribe: (() => void) | null = null;
    void subscribeForegroundPush((payload) => {
      if (disposed) return;
      if (payload.data?.type !== 'whatsapp_connected') {
        void fetchNotifications();
      }
      const title = payload.notification?.title || payload.data?.title;
      const body =
        payload.notification?.body || payload.data?.body || payload.data?.message;
      const url = payload.data?.url || '/n';
      if (title && body) {
        playSound(
          resolveSoundForNotificationType(payload.data?.type, payload.data?.severity),
          { dedupeKey: `fcm:${payload.data?.type || 'push'}:${title}` }
        );
        void showDeviceNotification(title, body, {
          tag: payload.data?.type || 'phantom-push',
          url,
        });
      }
    }).then((unsub) => {
      if (disposed) {
        unsub();
      } else {
        unsubscribe = unsub;
      }
    });
    return () => {
      disposed = true;
      unsubscribe?.();
    };
  }, [isVerifiedSession, user?.uid, apiFetch, fetchNotifications]);

  // Global sound auto-unlock, Web Push deep-link sound playback, & Service Worker open-tab sound relay
  const prevWaStatusRef = useRef<string | null>(null);
  const prevWaRemovedRef = useRef<boolean>(false);
  const prevFreeAccessActiveRef = useRef<boolean | null>(null);
  useEffect(() => {
    installSoundAutoUnlock();
    try {
      const params = new URLSearchParams(window.location.search);
      const pendingSound = params.get('phantom_sound');
      if (pendingSound && isValidSoundEventId(pendingSound)) {
        params.delete('phantom_sound');
        const nextQuery = params.toString();
        const nextUrl = `${window.location.pathname}${nextQuery ? `?${nextQuery}` : ''}${window.location.hash}`;
        window.history.replaceState({}, '', nextUrl);
        playSound(pendingSound, { dedupeKey: `deeplink:${pendingSound}` });
        const playOnceOnGesture = () => {
          playSound(pendingSound, { dedupeKey: `deeplink-gesture:${pendingSound}` });
          window.removeEventListener('pointerdown', playOnceOnGesture);
          window.removeEventListener('touchstart', playOnceOnGesture);
        };
        window.addEventListener('pointerdown', playOnceOnGesture, { once: true, passive: true });
        window.addEventListener('touchstart', playOnceOnGesture, { once: true, passive: true });
      }
    } catch {
      // Ignore URL parsing issues
    }
    const sw = typeof navigator !== 'undefined' ? navigator.serviceWorker : undefined;
    if (!sw) return;
    const onSwMessage = (event: MessageEvent) => {
      const msg = event.data as { type?: string; eventId?: string; notifType?: string } | null;
      if (!msg || msg.type !== 'PHANTOM_PUSH_SOUND') return;
      const targetId = isValidSoundEventId(msg.eventId)
        ? msg.eventId
        : resolveSoundForNotificationType(msg.notifType);
      playSound(targetId, { dedupeKey: `sw:${msg.notifType || targetId}` });
    };
    sw.addEventListener('message', onSwMessage);
    return () => {
      sw.removeEventListener('message', onSwMessage);
    };
  }, []);

  // Schedule a single exact expiry timeout instead of re-rendering the entire App tree every 1 second
  const trialSyncedExpiryRef = useRef<number | null>(null);
  useEffect(() => {
    if (
      !isVerifiedSession ||
      subscription?.isLifetime ||
      (subscriptionStatus !== 'trial_active' && subscriptionStatus !== 'active')
    ) {
      return;
    }
    const expiryIso =
      subscriptionStatus === 'trial_active'
        ? subscription?.trialExpiresAt || subscription?.expiresAt || null
        : subscription?.expiresAt || null;
    const expiryMs = expiryIso ? Date.parse(expiryIso) : null;
    if (expiryMs === null || !Number.isFinite(expiryMs)) return;

    const triggerExpiry = () => {
      const now = Date.now() + serverOffsetMs;
      setServerTickNow(now);
      if (trialSyncedExpiryRef.current !== expiryMs) {
        trialSyncedExpiryRef.current = expiryMs;
        const nextExpiredStatus =
          subscriptionStatus === 'trial_active' ? 'trial_expired' : 'expired';
        setSubscriptionStatus(nextExpiredStatus);
        setSubscription((prev) => (prev ? { ...prev, status: nextExpiredStatus } : prev));
        void fetchSubscriptionSummary();
      }
    };

    const delayMs = expiryMs - (Date.now() + serverOffsetMs);
    if (delayMs <= 0) {
      triggerExpiry();
      return;
    }
    // JS setTimeout caps at 2^31-1 ms (~24.8 days); chain safely for longer plans
    const MAX_TIMEOUT_MS = 2_147_483_647;
    if (delayMs > MAX_TIMEOUT_MS) {
      const id = window.setTimeout(() => {
        setServerTickNow(Date.now() + serverOffsetMs);
      }, MAX_TIMEOUT_MS);
      return () => window.clearTimeout(id);
    }
    const id = window.setTimeout(triggerExpiry, delayMs + 50);
    return () => window.clearTimeout(id);
  }, [
    isVerifiedSession,
    subscriptionStatus,
    subscription?.isLifetime,
    subscription?.trialExpiresAt,
    subscription?.expiresAt,
    serverOffsetMs,
    serverTickNow,
    fetchSubscriptionSummary,
  ]);

  // Always pull fresh live license when user navigates to Subscription tab
  useEffect(() => {
    if (isSignedInSession && activeTab === 'subscription') {
      void fetchSubscriptionSummary();
    }
  }, [isSignedInSession, activeTab, fetchSubscriptionSummary]);

  // Track restricted page access instead of silently hiding it when someone shares an admin link
  const isRestrictedPage =
    isVerifiedSession &&
    adminStatusChecked &&
    (activeTab === 'admin' || activeTab === 'company') &&
    !isAdmin;

  useEffect(() => {
    if (settingsSubTabsRef.current.has(activeTab)) {
      settingsLastSubTabRef.current = activeTab;
    }
    try {
      localStorage.setItem(STORAGE_TAB_KEY, activeTab);
    } catch {
      // Ignore storage quota issues
    }
    syncDocumentMeta(getPageMetaForTab(activeTab));
  }, [activeTab]);

  // Hydrate lightweight per-customer local caches from browser IndexedDB on login
  useEffect(() => {
    if (!user?.uid) return;
    const uid = user.uid;
    let active = true;
    void (async () => {
      const [cachedGroups, cachedPending] = await Promise.all([
        idbGet<WhatsAppStateSnapshot['groups']>(`${LOCAL_CACHE_KEYS.GROUPS_CACHE}_${uid}`),
        idbGet<WhatsAppStateSnapshot['pendingStatuses']>(
          `${LOCAL_CACHE_KEYS.PENDING_STATUSES_CACHE}_${uid}`
        ),
      ]);
      if (!active) return;
      setWhatsappState((prev) => ({
        ...prev,
        groups: prev.groups.length === 0 && Array.isArray(cachedGroups) ? cachedGroups : prev.groups,
        pendingStatuses:
          prev.pendingStatuses.length === 0 && Array.isArray(cachedPending)
            ? cachedPending
            : prev.pendingStatuses,
      }));
    })();
    return () => {
      active = false;
    };
  }, [user?.uid]);

  // Persist customer-scoped caches locally in browser IndexedDB (isolated per Firebase UID)
  useEffect(() => {
    if (!user?.uid) return;
    if (whatsappState.groups.length > 0) {
      void idbSet(`${LOCAL_CACHE_KEYS.GROUPS_CACHE}_${user.uid}`, whatsappState.groups);
    }
  }, [user?.uid, whatsappState.groups]);

  useEffect(() => {
    if (!user?.uid) return;
    void idbSet(
      `${LOCAL_CACHE_KEYS.PENDING_STATUSES_CACHE}_${user.uid}`,
      whatsappState.pendingStatuses
    );
  }, [user?.uid, whatsappState.pendingStatuses]);

  // Hydrate per-UID browser session key vault immediately on login (survives Railway downtime for days)
  useEffect(() => {
    if (!user?.uid) {
      setBrowserVaultRecord(null);
      return;
    }
    let active = true;
    void loadBrowserSessionVault(user.uid).then((rec) => {
      if (active) setBrowserVaultRecord(rec);
    });
    return () => {
      active = false;
    };
  }, [user?.uid]);

  const isConfirmedPhoneUnlink =
    whatsappState.removedFromPhone &&
    whatsappState.failureCategory === 'auth_revoked' &&
    /401|loggedOut|unlinked this device|removed from linked devices/i.test(
      `${whatsappState.disconnectReason || ''} ${whatsappState.lastError || ''}`
    );

  // Clear browser session vault ONLY on a genuine, confirmed WhatsApp 401 unlink
  useEffect(() => {
    if (!user?.uid || !isConfirmedPhoneUnlink) return;
    setBrowserVaultRecord(null);
    void clearBrowserSessionVault(user.uid);
  }, [user?.uid, isConfirmedPhoneUnlink]);

  // When server/Railway goes offline, keep polling every 6s (and on browser 'online' event)
  // so the website immediately detects recovery and hands session keys back automatically.
  useEffect(() => {
    if (!isVerifiedSession || serverOnline) return;
    let active = true;
    const probe = async () => {
      try {
        const res = await apiFetch('/api/whatsapp/status', { cache: 'no-store' });
        if (!active || !res.ok) return;
        const data = (await res.json()) as WhatsAppStateSnapshot;
        if (active && data) {
          setServerOnline(true);
          setWhatsappState(data);
          if (user?.uid && data.autoReplyConfig) {
            try {
              localStorage.setItem(
                getAutoReplyLiveCacheKey(user.uid),
                JSON.stringify({
                  enabled: Boolean(data.autoReplyConfig.enabled),
                  rules: Array.isArray(data.autoReplyConfig.rules) ? data.autoReplyConfig.rules : [],
                  updatedAt: Date.now(),
                })
              );
            } catch {
              // Ignore quota errors
            }
          }
        }
      } catch {
        // Keep waiting calmly while Railway is unavailable
      }
    };
    const timer = window.setInterval(() => {
      void probe();
    }, 6_000);
    const handleOnline = () => {
      void probe();
    };
    window.addEventListener('online', handleOnline);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener('online', handleOnline);
    };
  }, [isVerifiedSession, serverOnline, apiFetch]);

  // Tightly back up live WhatsApp auth keys to the browser vault (on connect + every 5 minutes)
  useEffect(() => {
    if (
      !isVerifiedSession ||
      !user?.uid ||
      !serverOnline ||
      whatsappState.status !== 'connected' ||
      !whatsappState.socketLive
    ) {
      return;
    }
    const uid = user.uid;
    const exportVault = async (force = false) => {
      const now = Date.now();
      if (vaultExportInFlightRef.current) return;
      if (!force && now - lastVaultExportAtRef.current < 4 * 60 * 1000) return;
      vaultExportInFlightRef.current = true;
      try {
        const res = await apiFetch('/api/whatsapp/session-vault/export', {
          cache: 'no-store',
        });
        if (!res.ok) return;
        const data = (await res.json()) as {
          ok?: boolean;
          bundle?: BrowserSessionVaultRecord['bundle'];
          connectedUser?: { jid: string; name: string } | null;
        };
        if (data?.ok && data.bundle) {
          const saved = await saveBrowserSessionVault({
            uid,
            bundle: data.bundle,
            connectedJid: data.connectedUser?.jid ?? whatsappState.connectedUser?.jid ?? null,
            connectedName: data.connectedUser?.name ?? whatsappState.connectedUser?.name ?? null,
          });
          if (saved) {
            lastVaultExportAtRef.current = Date.now();
            setBrowserVaultRecord(saved);
          }
        }
      } catch {
        // Keep existing saved vault intact on transient failure
      } finally {
        vaultExportInFlightRef.current = false;
      }
    };
    void exportVault(false);
    const interval = window.setInterval(() => {
      void exportVault(true);
    }, 5 * 60 * 1000);
    return () => {
      window.clearInterval(interval);
    };
  }, [
    isVerifiedSession,
    user?.uid,
    serverOnline,
    whatsappState.status,
    whatsappState.socketLive,
    whatsappState.connectedUser?.jid,
    whatsappState.connectedUser?.name,
    apiFetch,
  ]);

  // Automatic push-back & forced reconnect whenever server/Railway comes back online
  useEffect(() => {
    const licenseActive =
      isAdmin || subscriptionStatus === 'active' || subscriptionStatus === 'trial_active';
    if (whatsappState.socketLive && whatsappState.status === 'connected') {
      if (autoReconnectAttemptsRef.current !== 0) autoReconnectAttemptsRef.current = 0;
      if (autoReconnectPaused) setAutoReconnectPaused(false);
      return;
    }
    if (
      !isVerifiedSession ||
      !user?.uid ||
      !serverOnline ||
      effectivelySuspended ||
      !licenseActive ||
      Boolean(licenseNotice) ||
      isConfirmedPhoneUnlink ||
      autoReconnectPaused ||
      whatsappState.status === 'connecting' ||
      whatsappState.status === 'qr' ||
      whatsappState.status === 'pairing' ||
      Boolean(
        customerQueueStatus?.queueActive &&
          (customerQueueStatus.status === 'waiting' ||
            customerQueueStatus.status === 'connecting' ||
            customerQueueStatus.status === 'paused')
      )
    ) {
      return;
    }
    const uid = user.uid;
    const now = Date.now();
    // Bounded gentle backoff (10s -> 20s -> 40s -> 60s max) — never give up or force re-pairing
    // for old users unless WhatsApp genuinely unlinked the device.
    const retryDelayMs = Math.min(60_000, 10_000 * Math.pow(2, Math.min(autoReconnectAttemptsRef.current, 3)));
    const elapsedMs = now - lastAutoReconnectAtRef.current;
    if (vaultRestoreInFlightRef.current || autoReconnectInFlightRef.current) {
      return;
    }
    if (elapsedMs < retryDelayMs) {
      const waitTimer = window.setTimeout(() => {
        setAutoReconnectTick((t) => t + 1);
      }, retryDelayMs - elapsedMs);
      return () => window.clearTimeout(waitTimer);
    }

    const timedFetch = async (url: string, init: RequestInit = {}, timeoutMs = 18_000) => {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), timeoutMs);
      try {
        return await apiFetch(url, { ...init, signal: controller.signal });
      } finally {
        window.clearTimeout(timer);
      }
    };

    const recordAutoFailure = (code?: string, errText?: string) => {
      autoReconnectAttemptsRef.current += 1;
      const confirmedRevoked =
        Boolean(code && /SESSION_REVOKED/i.test(code)) &&
        Boolean(
          errText &&
            /401|loggedOut|unlinked this device|removed from linked devices/i.test(errText)
        );
      if (confirmedRevoked) {
        setAutoReconnectPaused(true);
      } else {
        setAutoReconnectTick((t) => t + 1);
      }
    };

    // Case 1: Railway came back with an empty disk, and our browser holds the keys -> give them back automatically!
    if (!whatsappState.hasSavedSession && browserVaultRecord?.bundle && browserVaultRecord.uid === uid) {
      vaultRestoreInFlightRef.current = true;
      lastAutoReconnectAtRef.current = now;
      setRestoringSessionBackup(true);
      void (async () => {
        try {
          const res = await timedFetch('/api/whatsapp/session-vault/import', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ bundle: browserVaultRecord.bundle }),
          }, 18_000);
          if (res.ok) {
            const next = (await res.json()) as WhatsAppStateSnapshot;
            autoReconnectAttemptsRef.current = 0;
            setAutoReconnectPaused(false);
            setWhatsappState(next);
          } else {
            const errData = (await res.json().catch(() => ({}))) as {
              code?: string;
              error?: string;
            };
            if (
              res.status === 409 &&
              errData.code === 'SESSION_REVOKED' &&
              /401|loggedOut|unlinked this device|removed from linked devices/i.test(
                errData.error || ''
              )
            ) {
              setBrowserVaultRecord(null);
              void clearBrowserSessionVault(uid);
            }
            recordAutoFailure(errData.code, errData.error);
          }
        } catch (err) {
          recordAutoFailure(undefined, err instanceof Error ? err.message : undefined);
        } finally {
          vaultRestoreInFlightRef.current = false;
          setRestoringSessionBackup(false);
        }
      })();
      return;
    }

    // Case 2: Server has saved creds (or previously connected session) and socket is disconnected -> auto-reconnect up to 2 times, then pause so user can pair fresh!
    if (
      (whatsappState.hasSavedSession || whatsappState.hasEverConnected) &&
      (whatsappState.status === 'disconnected' || whatsappState.status === 'error')
    ) {
      autoReconnectInFlightRef.current = true;
      lastAutoReconnectAtRef.current = now;
      void (async () => {
        try {
          const res = await timedFetch('/api/whatsapp/reconnect', { method: 'POST' }, 62_000);
          if (res.ok) {
            const next = (await res.json()) as WhatsAppStateSnapshot & {
              queued?: boolean;
              queueStatus?: CustomerQueueStatus;
            };
            if (next.queued && next.queueStatus) {
              setCustomerQueueStatus(next.queueStatus);
              return;
            }
            autoReconnectAttemptsRef.current = 0;
            setAutoReconnectPaused(false);
            setWhatsappState(next);
            return;
          }
          const errData = (await res.json().catch(() => ({}))) as {
            code?: string;
            error?: string;
          };
          // If server cloud storage is unavailable/capped, hand back the browser vault copy immediately
          if (browserVaultRecord?.bundle && browserVaultRecord.uid === uid) {
            const importRes = await timedFetch('/api/whatsapp/session-vault/import', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ bundle: browserVaultRecord.bundle }),
            }, 18_000);
            if (importRes.ok) {
              const next = (await importRes.json()) as WhatsAppStateSnapshot;
              autoReconnectAttemptsRef.current = 0;
              setAutoReconnectPaused(false);
              setWhatsappState(next);
              return;
            }
          }
          recordAutoFailure(errData.code, errData.error);
        } catch (err) {
          recordAutoFailure(undefined, err instanceof Error ? err.message : undefined);
        } finally {
          autoReconnectInFlightRef.current = false;
        }
      })();
    }
  }, [
    isVerifiedSession,
    user?.uid,
    serverOnline,
    isAdmin,
    subscriptionStatus,
    effectivelySuspended,
    licenseNotice,
    isConfirmedPhoneUnlink,
    autoReconnectPaused,
    autoReconnectTick,
    whatsappState.socketLive,
    whatsappState.status,
    whatsappState.hasSavedSession,
    whatsappState.hasEverConnected,
    customerQueueStatus?.queueActive,
    customerQueueStatus?.status,
    browserVaultRecord,
    apiFetch,
  ]);

  // Poll lightweight server queue position only while bot is disconnected
  useEffect(() => {
    if (
      !isVerifiedSession ||
      !serverOnline ||
      whatsappState.socketLive ||
      whatsappState.status === 'connected' ||
      isConfirmedPhoneUnlink
    ) {
      setCustomerQueueStatus(null);
      return;
    }
    let cancelled = false;
    const poll = async () => {
      try {
        const res = await apiFetch('/api/whatsapp/queue-status', { cache: 'no-store' });
        if (!res.ok || cancelled) return;
        const json = (await res.json()) as CustomerQueueStatus;
        if (!cancelled) {
          setCustomerQueueStatus(json);
        }
      } catch {
        // Non-fatal
      }
    };
    void poll();
    const timer = window.setInterval(() => {
      void poll();
    }, 4000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [
    isVerifiedSession,
    serverOnline,
    whatsappState.socketLive,
    whatsappState.status,
    isConfirmedPhoneUnlink,
    apiFetch,
  ]);

  // Real-time Baileys state sync via authenticated WebSocket + REST status verification
  useEffect(() => {
    if (!isVerifiedSession) return;

    let closed = false;
    let licenseBlocked = false;
    let reconnectTimeout: number | null = null;
    let pingInterval: number | null = null;
    let socket: WebSocket | null = null;

    const refreshStatus = async () => {
      try {
        const res = await apiFetch('/api/whatsapp/status', { cache: 'no-store' });
        if (!res.ok) {
          if (!closed && res.status !== 401 && res.status !== 402 && res.status !== 403) {
            setServerOnline(false);
          }
          return;
        }
        const data = (await res.json()) as WhatsAppStateSnapshot;
        if (!closed && data) {
          setServerOnline(true);
          setWhatsappState(data);
          if (user?.uid && data.autoReplyConfig) {
            try {
              localStorage.setItem(
                getAutoReplyLiveCacheKey(user.uid),
                JSON.stringify({
                  enabled: Boolean(data.autoReplyConfig.enabled),
                  rules: Array.isArray(data.autoReplyConfig.rules) ? data.autoReplyConfig.rules : [],
                  updatedAt: Date.now(),
                })
              );
            } catch {
              // Ignore quota errors
            }
          }
        }
      } catch {
        if (!closed) setServerOnline(false);
      }
    };

    void refreshStatus();

    const clearPingInterval = () => {
      if (pingInterval !== null) {
        window.clearInterval(pingInterval);
        pingInterval = null;
      }
    };

    const connectWs = () => {
      if (closed || licenseBlocked) return;
      if (
        socket &&
        (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)
      ) {
        return;
      }
      socket = new WebSocket(getWebSocketUrl('/ws/whatsapp'));
      socket.onopen = () => {
        void (async () => {
          const token = await getIdToken(false);
          if (closed || !socket || socket.readyState !== WebSocket.OPEN) return;
          if (!token) {
            socket.close();
            return;
          }
          socket.send(JSON.stringify({ type: 'auth', token }));
        })();
      };
      socket.onmessage = (event) => {
        if (!closed) setServerOnline(true);
        try {
          const parsed = JSON.parse(event.data as string) as {
            type?: string;
            code?: string;
            error?: string;
            reason?: string | null;
            payload?: WhatsAppStateSnapshot;
          };
          if (parsed.type === 'auth_ok') {
            setLicenseNotice(null);
            clearPingInterval();
            pingInterval = window.setInterval(() => {
              if (socket?.readyState === WebSocket.OPEN) {
                socket.send(JSON.stringify({ type: 'ping' }));
              }
            }, 15000);
            return;
          }
          if (parsed.type === 'account_suspended') {
            licenseBlocked = true;
            playSound('license_expired', { dedupeKey: 'ws:suspended' });
            setAccountSuspended(true);
            setSuspensionReason(parsed.error || 'Account suspended by administrator.');
            void fetchSubscriptionSummary();
            void fetchNotifications();
            return;
          }
          if (parsed.type === 'license_updated') {
            if (parsed.reason) {
              setLicenseNotice(String(parsed.reason));
            }
            const reasonText = String(parsed.reason || '').toLowerCase();
            if (/expir|revok|remov|suspend|no licence|no license/.test(reasonText)) {
              playSound('license_expired', { dedupeKey: 'ws:license_expired' });
            } else {
              playSound('success', { dedupeKey: 'ws:license_updated' });
            }
            void fetchSubscriptionSummary();
            void fetchNotifications();
            return;
          }
          if (parsed.type === 'license_required') {
            licenseBlocked = true;
            playSound('license_expired', { dedupeKey: 'ws:license_required' });
            setLicenseNotice(
              parsed.error ||
                'A valid PHANTOM licence or active free trial is required to continue.'
            );
            void fetchSubscriptionSummary();
            return;
          }
          if (parsed.type === 'auth_error') {
            if (
              parsed.code === 'INVALID_TOKEN' ||
              parsed.code === 'AUTH_REQUIRED' ||
              parsed.code === 'EMAIL_NOT_VERIFIED'
            ) {
              void (async () => {
                const refreshed = await getIdToken(true);
                if (!refreshed && !closed && parsed.code !== 'EMAIL_NOT_VERIFIED') {
                  await signOutUser(
                    parsed.error || 'Your session expired. Please sign in again.'
                  );
                }
              })();
            }
            return;
          }
          if (parsed.type === 'connecting_queue' && parsed.payload) {
            window.dispatchEvent(
              new CustomEvent('phantom:connecting-queue', { detail: parsed.payload })
            );
            return;
          }
          if (parsed.type === 'swap_progress' && parsed.payload) {
            window.dispatchEvent(
              new CustomEvent('phantom:swap-progress', { detail: parsed.payload })
            );
            return;
          }
          if (parsed.type === 'season_update' && parsed.payload) {
            window.dispatchEvent(
              new CustomEvent('phantom:season-update', { detail: parsed.payload })
            );
            return;
          }
          if (parsed.type === 'video_guides_update' && parsed.payload) {
            applyVideoGuidesUpdate(parsed.payload as Parameters<typeof applyVideoGuidesUpdate>[0]);
            return;
          }
          if (parsed.type === 'free_access_update' && parsed.payload) {
            const nextFreeActive = Boolean(
              (parsed.payload as { active?: boolean }).active
            );
            if (
              prevFreeAccessActiveRef.current !== null &&
              prevFreeAccessActiveRef.current !== nextFreeActive
            ) {
              playSound(nextFreeActive ? 'success' : 'notification', {
                dedupeKey: `ws:free:${nextFreeActive}`,
              });
            }
            prevFreeAccessActiveRef.current = nextFreeActive;
            window.dispatchEvent(
              new CustomEvent('phantom:free-access-update', { detail: parsed.payload })
            );
            void fetchSubscriptionSummary();
            return;
          }
          if (parsed.type === 'free_access_schedule_update' && parsed.payload) {
            window.dispatchEvent(
              new CustomEvent('phantom:free-access-schedule-update', { detail: parsed.payload })
            );
            return;
          }
          if (parsed.type === 'live_connected_count' && parsed.payload) {
            window.dispatchEvent(
              new CustomEvent('phantom:live-connected', { detail: parsed.payload })
            );
            return;
          }
          if (parsed.type === 'sync_event') {
            const scope = (parsed as { scope?: string }).scope;
            if (scope === 'admin') {
              window.dispatchEvent(new CustomEvent('phantom:sync-admin', { detail: parsed }));
            } else if (scope === 'config') {
              window.dispatchEvent(new CustomEvent('phantom:sync-config', { detail: parsed }));
            } else if (scope === 'user') {
              window.dispatchEvent(new CustomEvent('phantom:sync-user', { detail: parsed }));
            } else if (scope === 'affiliate') {
              window.dispatchEvent(new CustomEvent('phantom:sync-affiliate', { detail: parsed }));
            }
            return;
          }
          if (parsed.type === 'state' && parsed.payload) {
            const incoming = parsed.payload;
            const nextStatus = incoming.status;
            const nextRemoved = Boolean(incoming.removedFromPhone);
            if (prevWaStatusRef.current !== null) {
              if (nextStatus === 'connected' && prevWaStatusRef.current !== 'connected') {
                playSound('connected', { dedupeKey: 'wa:connected' });
              } else if (
                (nextStatus === 'disconnected' && prevWaStatusRef.current === 'connected') ||
                (nextRemoved && !prevWaRemovedRef.current)
              ) {
                playSound('disconnected', { dedupeKey: 'wa:disconnected' });
              } else if (
                nextStatus === 'connecting' &&
                prevWaStatusRef.current === 'disconnected'
              ) {
                playSound('connecting', { dedupeKey: 'wa:connecting' });
              }
            }
            prevWaStatusRef.current = nextStatus;
            prevWaRemovedRef.current = nextRemoved;
            setWhatsappState({
              ...incoming,
              groupSecurityConfig: incoming.groupSecurityConfig
                ? {
                    ...incoming.groupSecurityConfig,
                    warningHistory: normalizeWarningHistory(
                      incoming.groupSecurityConfig.warningHistory
                    ),
                  }
                : createDefaultGroupSecurityConfig(),
            });
          }
        } catch {
          // Ignore malformed WS message
        }
      };
      socket.onerror = () => {
        if (!closed) setServerOnline(false);
      };
      socket.onclose = (event) => {
        clearPingInterval();
        if (event.code === 4402 || event.code === 4403) {
          licenseBlocked = true;
          return;
        }
        if (!closed && !licenseBlocked) {
          reconnectTimeout = window.setTimeout(connectWs, 2500);
        }
      };
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible' && !closed) {
        void refreshStatus();
        if (
          !socket ||
          socket.readyState === WebSocket.CLOSED ||
          socket.readyState === WebSocket.CLOSING
        ) {
          connectWs();
        }
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    connectWs();

    return () => {
      closed = true;
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      clearPingInterval();
      if (reconnectTimeout !== null) window.clearTimeout(reconnectTimeout);
      socket?.close();
    };
  }, [isVerifiedSession, refreshNonce, subscriptionStatus, apiFetch, getIdToken, signOutUser, fetchSubscriptionSummary]);

  useEffect(() => {
    if (!isVerifiedSession) return;
    const activeTransition =
      whatsappState.status === 'connecting' ||
      whatsappState.status === 'qr' ||
      whatsappState.status === 'pairing';
    if (!activeTransition) return;

    let cancelled = false;
    const pollId = window.setInterval(async () => {
      try {
        const res = await apiFetch('/api/whatsapp/status', { cache: 'no-store' });
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as WhatsAppStateSnapshot;
        if (!cancelled && data) {
          setServerOnline(true);
          setWhatsappState(data);
        }
      } catch {
        // Ignore transient poll errors; WS/main handler tracks offline state
      }
    }, 2500);

    return () => {
      cancelled = true;
      window.clearInterval(pollId);
    };
  }, [isVerifiedSession, whatsappState.status, apiFetch]);

  const handleRefreshStatus = useCallback(async () => {
    setWhatsappBusy(true);
    setWhatsappActionError(null);
    try {
      const res = await apiFetch('/api/whatsapp/status', { cache: 'no-store' });
      if (!res.ok) {
        setServerOnline(false);
        setWhatsappActionError('Bot server is still waking up. Try again in a moment.');
      } else {
        const data = (await res.json()) as WhatsAppStateSnapshot;
        setServerOnline(true);
        setWhatsappState(data);
        setRefreshNonce((n) => n + 1);
      }
    } catch {
      setServerOnline(false);
      setWhatsappActionError('Unable to reach bot server. Retrying connection...');
    } finally {
      setWhatsappBusy(false);
    }
  }, []);

  const fetchWithTimeout = useCallback(
    async (url: string, init: RequestInit = {}, timeoutMs = 35_000): Promise<Response> => {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), timeoutMs);
      try {
        return await apiFetch(url, { ...init, signal: controller.signal });
      } finally {
        window.clearTimeout(timer);
      }
    },
    [apiFetch]
  );

  const handleConnectQr = useCallback(async (
    deviceProfile: 'android' | 'ubuntu',
    options?: { forceFresh?: boolean }
  ) => {
    setAutoReconnectPaused(true);
    setWhatsappBusy(true);
    setWhatsappActionError(null);
    try {
      const requestQr = async (forceFresh: boolean) => {
        const res = await fetchWithTimeout('/api/whatsapp/connect/qr', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            deviceProfile,
            ...(forceFresh ? { forceFresh: true } : {}),
          }),
        });
        const data = await res.json().catch(() => ({}));
        return { res, data };
      };

      let { res, data } = await requestQr(Boolean(options?.forceFresh));
      if (!res.ok && data?.code === 'STORAGE_TIMEOUT' && !options?.forceFresh) {
        ({ res, data } = await requestQr(true));
      }
      if (!res.ok) {
        if (data?.code === 'SESSION_ALREADY_EXISTS' && !options?.forceFresh) {
          const reconRes = await fetchWithTimeout('/api/whatsapp/reconnect', { method: 'POST' });
          const reconData = await reconRes.json().catch(() => ({}));
          if (reconRes.ok) {
            setServerOnline(true);
            setWhatsappState(reconData as WhatsAppStateSnapshot);
            return;
          }
          setWhatsappActionError(reconData.error || data.error || 'Failed to restore saved session.');
          return;
        }
        setWhatsappActionError(data.error || 'Failed to generate WhatsApp QR code.');
      } else {
        setServerOnline(true);
        setWhatsappState(data as WhatsAppStateSnapshot);
      }
    } catch (err) {
      const isTimeout = err instanceof Error && err.name === 'AbortError';
      if (!isTimeout) setServerOnline(false);
      setWhatsappActionError(
        isTimeout
          ? 'QR request timed out. Please try again in a few seconds.'
          : 'Network error while contacting WhatsApp bot server.'
      );
    } finally {
      setWhatsappBusy(false);
    }
  }, [fetchWithTimeout]);

  const handleConnectPairing = useCallback(
    async (deviceProfile: 'android' | 'ubuntu', options?: { forceFresh?: boolean }) => {
      // Immediately pause background auto-reconnect so it never fights the user's pairing code
      setAutoReconnectPaused(true);
      setWhatsappBusy(true);
      setWhatsappActionError(null);
      try {
        const requestCode = async (forceFresh: boolean) => {
          const res = await fetchWithTimeout('/api/whatsapp/connect/pairing', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              deviceProfile,
              ...(forceFresh ? { forceFresh: true } : {}),
            }),
          });
          const data = await res.json().catch(() => ({}));
          return { res, data };
        };

        let { res, data } = await requestCode(Boolean(options?.forceFresh));
        // If MongoDB timed out checking an old backup while the user explicitly asked for a pairing code,
        // skip the unreachable backup check immediately and generate the pairing code right away.
        if (!res.ok && data?.code === 'STORAGE_TIMEOUT' && !options?.forceFresh) {
          ({ res, data } = await requestCode(true));
        }
        if (!res.ok) {
          if (data?.code === 'SESSION_ALREADY_EXISTS' && !options?.forceFresh) {
            const reconRes = await fetchWithTimeout('/api/whatsapp/reconnect', { method: 'POST' });
            const reconData = await reconRes.json().catch(() => ({}));
            if (reconRes.ok) {
              setServerOnline(true);
              setWhatsappState(reconData as WhatsAppStateSnapshot);
              return;
            }
            setWhatsappActionError(reconData.error || data.error || 'Failed to restore saved session.');
            return;
          }
          setWhatsappActionError(data.error || 'Failed to request pairing code.');
        } else {
          setServerOnline(true);
          setWhatsappState(data as WhatsAppStateSnapshot);
        }
      } catch (err) {
        const isTimeout = err instanceof Error && err.name === 'AbortError';
        if (!isTimeout) setServerOnline(false);
        setWhatsappActionError(
          isTimeout
            ? 'Pairing code request timed out. Please check your connection and try again.'
            : 'Network error while requesting pairing code.'
        );
      } finally {
        setWhatsappBusy(false);
      }
    },
    [fetchWithTimeout]
  );

  const handleReconnectWhatsApp = useCallback(async () => {
    autoReconnectAttemptsRef.current = 0;
    setAutoReconnectPaused(false);
    setWhatsappBusy(true);
    setWhatsappActionError(null);
    try {
      // If we have saved keys in the browser vault and the server appears to have no saved session,
      // hand the keys back first so Railway reconnects immediately without asking to pair again.
      if (
        !whatsappState.hasSavedSession &&
        browserVaultRecord?.bundle &&
        user?.uid &&
        browserVaultRecord.uid === user.uid
      ) {
        const importRes = await fetchWithTimeout('/api/whatsapp/session-vault/import', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ bundle: browserVaultRecord.bundle }),
        });
        if (importRes.ok) {
          const imported = (await importRes.json()) as WhatsAppStateSnapshot;
          setServerOnline(true);
          setWhatsappState(imported);
          return;
        }
      }

      const res = await fetchWithTimeout(
        '/api/whatsapp/reconnect',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ manual: true }),
        },
        65_000
      );
      const data = await res.json().catch(() => ({}));
      if (data && data.queued && data.queueStatus) {
        setServerOnline(true);
        setCustomerQueueStatus(data.queueStatus as CustomerQueueStatus);
        if (data.status) {
          setWhatsappState(data as WhatsAppStateSnapshot);
        }
        return;
      }
      if (!res.ok) {
        // One fallback attempt via browser vault if reconnect reported missing session
        if (browserVaultRecord?.bundle && user?.uid && browserVaultRecord.uid === user.uid) {
          const retryImport = await fetchWithTimeout('/api/whatsapp/session-vault/import', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ bundle: browserVaultRecord.bundle }),
          }, 18_000);
          if (retryImport.ok) {
            setServerOnline(true);
            setWhatsappState((await retryImport.json()) as WhatsAppStateSnapshot);
            return;
          }
        }
        setWhatsappActionError(data.error || 'Could not reconnect just now — retrying in the background.');
        // Refresh full snapshot in case session was removed on phone
        const statusRes = await fetchWithTimeout(
          '/api/whatsapp/status',
          { cache: 'no-store' },
          15_000
        );
        if (statusRes.ok) {
          setServerOnline(true);
          setWhatsappState((await statusRes.json()) as WhatsAppStateSnapshot);
        }
      } else {
        setServerOnline(true);
        setWhatsappState(data as WhatsAppStateSnapshot);
      }
    } catch (err) {
      const isTimeout = err instanceof Error && err.name === 'AbortError';
      if (!isTimeout) setServerOnline(false);
      setWhatsappActionError(
        isTimeout
          ? 'Reconnect timed out while checking your saved backup. Your session is still safe — PHANTOM will keep retrying automatically.'
          : 'Service is temporarily unavailable. Your session is saved and will reconnect automatically once service resumes.'
      );
    } finally {
      setWhatsappBusy(false);
    }
  }, [browserVaultRecord, fetchWithTimeout, user?.uid, whatsappState.hasSavedSession]);

  const handleDiscoverSessions = useCallback(async () => {
    setWhatsappActionError(null);
    try {
      const res = await apiFetch('/api/whatsapp/sessions/discover', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) {
        setWhatsappActionError(
          data.error || 'Failed to scan saved WhatsApp connections.'
        );
      } else {
        setServerOnline(true);
        setWhatsappState(data as WhatsAppStateSnapshot);
      }
    } catch {
      setServerOnline(false);
      setWhatsappActionError('Network error while scanning saved connections.');
    }
  }, []);

  const handleRestoreSession = useCallback(async (sessionId: string) => {
    setWhatsappBusy(true);
    setWhatsappActionError(null);
    try {
      const res = await apiFetch('/api/whatsapp/sessions/restore', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId }),
      });
      const data = await res.json();
      if (!res.ok) {
        setWhatsappActionError(
          data.error || 'Failed to reconnect selected WhatsApp connection.'
        );
      } else {
        setServerOnline(true);
        setWhatsappState(data as WhatsAppStateSnapshot);
      }
    } catch {
      setServerOnline(false);
      setWhatsappActionError('Network error while reconnecting saved connection.');
    } finally {
      setWhatsappBusy(false);
    }
  }, []);

  const handleDeleteMedia = useCallback(async (mediaId: string) => {
    setWhatsappActionError(null);
    try {
      const res = await apiFetch(`/api/whatsapp/media/${encodeURIComponent(mediaId)}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (!res.ok) {
        setWhatsappActionError(data.error || 'Failed to delete saved media item.');
      } else {
        setServerOnline(true);
        setWhatsappState(data as WhatsAppStateSnapshot);
      }
    } catch {
      setServerOnline(false);
      setWhatsappActionError('Network error while deleting saved media item.');
    }
  }, []);

  const handleRefreshGroups = useCallback(async () => {
    setWhatsappActionError(null);
    try {
      const res = await apiFetch('/api/whatsapp/groups/refresh', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) {
        setWhatsappActionError(data.error || 'Failed to refresh WhatsApp groups.');
      } else {
        setServerOnline(true);
        setWhatsappState(data as WhatsAppStateSnapshot);
      }
    } catch {
      setServerOnline(false);
      setWhatsappActionError('Network error while loading WhatsApp groups.');
    }
  }, []);

  const handleFetchGroupDetails = useCallback(
    async (jid: string, forceRefresh = false) => {
      try {
        const qs = forceRefresh ? '?refresh=true' : '';
        const res = await apiFetch(
          `/api/whatsapp/groups/${encodeURIComponent(jid)}/details${qs}`,
          { cache: 'no-store' }
        );
        if (!res.ok) return null;
        return (await res.json()) as WhatsAppStateSnapshot['groups'][number];
      } catch {
        return null;
      }
    },
    []
  );

  const handleProcessPendingStatuses = useCallback(async (autoLike: boolean) => {
    setWhatsappActionError(null);
    try {
      const res = await apiFetch('/api/whatsapp/pending-statuses/process', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ autoLike }),
      });
      const data = await res.json();
      if (!res.ok) {
        setWhatsappActionError(data.error || 'Failed to process pending statuses.');
      } else {
        setServerOnline(true);
        setWhatsappState(data as WhatsAppStateSnapshot);
      }
    } catch {
      setServerOnline(false);
      setWhatsappActionError('Network error while processing pending statuses.');
    }
  }, []);

  const handleStopPendingStatuses = useCallback(async () => {
    try {
      const res = await apiFetch('/api/whatsapp/pending-statuses/stop', { method: 'POST' });
      if (res.ok) {
        setServerOnline(true);
        setWhatsappState((await res.json()) as WhatsAppStateSnapshot);
      }
    } catch {
      setServerOnline(false);
    }
  }, []);

  const handleClearPendingStatuses = useCallback(async () => {
    try {
      const res = await apiFetch('/api/whatsapp/pending-statuses/clear', { method: 'POST' });
      if (res.ok) {
        setServerOnline(true);
        setWhatsappState((await res.json()) as WhatsAppStateSnapshot);
      }
    } catch {
      setServerOnline(false);
    }
  }, []);

  const handleUpdateModerationPolicy = useCallback(
    async (patch: Partial<UnifiedModerationPolicy>) => {
      setWhatsappActionError(null);
      try {
        const res = await apiFetch('/api/whatsapp/moderation/policy', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patch),
        });
        const data = await res.json();
        if (!res.ok) {
          setWhatsappActionError(data.error || 'Failed to update moderation policy.');
        } else {
          setServerOnline(true);
          setWhatsappState(data as WhatsAppStateSnapshot);
        }
      } catch {
        setServerOnline(false);
        setWhatsappActionError('Network error while updating moderation policy.');
      }
    },
    []
  );

  const handleUpdateAutoReactGlobal = useCallback(async (enabled: boolean) => {
    setWhatsappActionError(null);
    try {
      const res = await apiFetch('/api/whatsapp/auto-react/global', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled }),
      });
      const data = await res.json();
      if (!res.ok) {
        setWhatsappActionError(data.error || 'Failed to update group auto-react setting.');
      } else {
        setServerOnline(true);
        setWhatsappState(data as WhatsAppStateSnapshot);
      }
    } catch {
      setServerOnline(false);
      setWhatsappActionError('Network error while updating group auto-react setting.');
    }
  }, []);

  const handleUpdateEmojis = useCallback(async (emojis: string[]) => {
    setWhatsappActionError(null);
    try {
      const res = await apiFetch('/api/whatsapp/auto-react/emojis', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ emojis }),
      });
      const data = await res.json();
      if (!res.ok) {
        setWhatsappActionError(data.error || 'Failed to update emoji pool.');
      } else {
        setServerOnline(true);
        setWhatsappState(data as WhatsAppStateSnapshot);
      }
    } catch {
      setServerOnline(false);
      setWhatsappActionError('Network error while updating emoji pool.');
    }
  }, []);

  const handleUpdateGroup = useCallback(
    async (jid: string, patch: { enabled?: boolean; mode?: AutoReactMode }) => {
      setWhatsappActionError(null);
      try {
        const res = await apiFetch('/api/whatsapp/auto-react/group', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jid, ...patch }),
        });
        const data = await res.json();
        if (!res.ok) {
          setWhatsappActionError(data.error || 'Failed to update group auto-react.');
        } else {
          setServerOnline(true);
          setWhatsappState(data as WhatsAppStateSnapshot);
        }
      } catch {
        setServerOnline(false);
        setWhatsappActionError('Network error while updating group settings.');
      }
    },
    []
  );

  const handleBulkUpdateGroups = useCallback(
    async (params: { jids: string[]; enabled?: boolean; mode?: AutoReactMode }) => {
      setWhatsappActionError(null);
      try {
        const res = await apiFetch('/api/whatsapp/auto-react/bulk', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(params),
        });
        const data = await res.json();
        if (!res.ok) {
          const message = data.error || 'Failed to update groups.';
          setWhatsappActionError(message);
          return {
            ok: false,
            requested: params.jids.length,
            updated: 0,
            failedJids: params.jids,
            error: message,
          };
        }
        const { bulkResult, ...snapshot } = data as WhatsAppStateSnapshot & {
          bulkResult?: {
            requested: number;
            updated: number;
            failedJids: string[];
            warning?: string;
          };
        };
        setServerOnline(true);
        setWhatsappState(snapshot as WhatsAppStateSnapshot);
        return {
          ok: true,
          requested: bulkResult?.requested ?? params.jids.length,
          updated: bulkResult?.updated ?? params.jids.length,
          failedJids: bulkResult?.failedJids ?? [],
          ...(bulkResult?.warning ? { warning: bulkResult.warning } : {}),
        };
      } catch {
        setServerOnline(false);
        const message = 'Network error while updating groups.';
        setWhatsappActionError(message);
        return {
          ok: false,
          requested: params.jids.length,
          updated: 0,
          failedJids: params.jids,
          error: message,
        };
      }
    },
    []
  );

  const handleToggleVivAutoSend = useCallback(async (enabled: boolean) => {
    setWhatsappActionError(null);
    try {
      const res = await apiFetch('/api/whatsapp/viv/auto-send', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled }),
      });
      const data = await res.json();
      if (!res.ok) {
        setWhatsappActionError(data.error || 'Failed to update Auto-Capture View-Once.');
      } else {
        setServerOnline(true);
        setWhatsappState(data as WhatsAppStateSnapshot);
      }
    } catch {
      setServerOnline(false);
      setWhatsappActionError('Network error while updating Auto-Capture View-Once.');
    }
  }, []);

  const handleSkipCommunityJoin = useCallback(async () => {
    try {
      const res = await apiFetch('/api/whatsapp/community-group/skip', {
        method: 'POST',
      });
      if (res.ok) {
        const data = await res.json();
        setWhatsappState(data as WhatsAppStateSnapshot);
      }
    } catch {
      // Non-fatal
    }
  }, [apiFetch]);

  const handleUpdateAntiDeleteDirect = useCallback(async (enabled: boolean) => {
    setWhatsappActionError(null);
    try {
      const res = await apiFetch('/api/whatsapp/anti-delete/direct', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled }),
      });
      const data = await res.json();
      if (!res.ok) {
        setWhatsappActionError(data.error || 'Failed to update 1v1 anti-delete.');
      } else {
        setServerOnline(true);
        setWhatsappState(data as WhatsAppStateSnapshot);
      }
    } catch {
      setServerOnline(false);
      setWhatsappActionError('Network error while updating 1v1 anti-delete.');
    }
  }, []);

  const handleUpdateAntiDeleteGroup = useCallback(
    async (jid: string, enabled: boolean) => {
      setWhatsappActionError(null);
      try {
        const res = await apiFetch('/api/whatsapp/anti-delete/group', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jid, enabled }),
        });
        const data = await res.json();
        if (!res.ok) {
          setWhatsappActionError(data.error || 'Failed to update group anti-delete.');
        } else {
          setServerOnline(true);
          setWhatsappState(data as WhatsAppStateSnapshot);
        }
      } catch {
        setServerOnline(false);
        setWhatsappActionError('Network error while updating group anti-delete.');
      }
    },
    []
  );

  const handleBulkUpdateAntiDeleteGroups = useCallback(
    async (params: { jids: string[]; enabled: boolean }) => {
      setWhatsappActionError(null);
      try {
        const res = await apiFetch('/api/whatsapp/anti-delete/bulk', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(params),
        });
        const data = await res.json();
        if (!res.ok) {
          const message = data.error || 'Failed to update group anti-delete.';
          setWhatsappActionError(message);
          return {
            ok: false,
            requested: params.jids.length,
            updated: 0,
            failedJids: params.jids,
            error: message,
          };
        }
        const { bulkResult, ...snapshot } = data as WhatsAppStateSnapshot & {
          bulkResult?: {
            requested: number;
            updated: number;
            failedJids: string[];
            warning?: string;
          };
        };
        setServerOnline(true);
        setWhatsappState(snapshot as WhatsAppStateSnapshot);
        return {
          ok: true,
          requested: bulkResult?.requested ?? params.jids.length,
          updated: bulkResult?.updated ?? params.jids.length,
          failedJids: bulkResult?.failedJids ?? [],
          ...(bulkResult?.warning ? { warning: bulkResult.warning } : {}),
        };
      } catch {
        setServerOnline(false);
        const message = 'Network error while updating group anti-delete.';
        setWhatsappActionError(message);
        return {
          ok: false,
          requested: params.jids.length,
          updated: 0,
          failedJids: params.jids,
          error: message,
        };
      }
    },
    []
  );

  const handleUpdateAntiEditDirect = useCallback(async (enabled: boolean) => {
    setWhatsappActionError(null);
    try {
      const res = await apiFetch('/api/whatsapp/anti-edit/direct', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled }),
      });
      const data = await res.json();
      if (!res.ok) {
        setWhatsappActionError(data.error || 'Failed to update 1v1 anti-edit.');
      } else {
        setServerOnline(true);
        setWhatsappState(data as WhatsAppStateSnapshot);
      }
    } catch {
      setServerOnline(false);
      setWhatsappActionError('Network error while updating 1v1 anti-edit.');
    }
  }, []);

  const handleUpdateAntiEditGroup = useCallback(
    async (jid: string, enabled: boolean) => {
      setWhatsappActionError(null);
      try {
        const res = await apiFetch('/api/whatsapp/anti-edit/group', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jid, enabled }),
        });
        const data = await res.json();
        if (!res.ok) {
          setWhatsappActionError(data.error || 'Failed to update group anti-edit.');
        } else {
          setServerOnline(true);
          setWhatsappState(data as WhatsAppStateSnapshot);
        }
      } catch {
        setServerOnline(false);
        setWhatsappActionError('Network error while updating group anti-edit.');
      }
    },
    []
  );

  const handleBulkUpdateAntiEditGroups = useCallback(
    async (params: { jids: string[]; enabled: boolean }) => {
      setWhatsappActionError(null);
      try {
        const res = await apiFetch('/api/whatsapp/anti-edit/bulk', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(params),
        });
        const data = await res.json();
        if (!res.ok) {
          const message = data.error || 'Failed to update group anti-edit.';
          setWhatsappActionError(message);
          return {
            ok: false,
            requested: params.jids.length,
            updated: 0,
            failedJids: params.jids,
            error: message,
          };
        }
        const { bulkResult, ...snapshot } = data as WhatsAppStateSnapshot & {
          bulkResult?: {
            requested: number;
            updated: number;
            failedJids: string[];
            warning?: string;
          };
        };
        setServerOnline(true);
        setWhatsappState(snapshot as WhatsAppStateSnapshot);
        return {
          ok: true,
          requested: bulkResult?.requested ?? params.jids.length,
          updated: bulkResult?.updated ?? params.jids.length,
          failedJids: bulkResult?.failedJids ?? [],
          ...(bulkResult?.warning ? { warning: bulkResult.warning } : {}),
        };
      } catch {
        setServerOnline(false);
        const message = 'Network error while updating group anti-edit.';
        setWhatsappActionError(message);
        return {
          ok: false,
          requested: params.jids.length,
          updated: 0,
          failedJids: params.jids,
          error: message,
        };
      }
    },
    []
  );

  const handleUpdateStatusAutomation = useCallback(
    async (patch: Partial<StatusAutomationConfig>) => {
      setWhatsappActionError(null);
      try {
        const res = await apiFetch('/api/whatsapp/status-automation', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patch),
        });
        const data = await res.json();
        if (!res.ok) {
          setWhatsappActionError(data.error || 'Failed to update status automation.');
        } else {
          setServerOnline(true);
          setWhatsappState(data as WhatsAppStateSnapshot);
        }
      } catch {
        setServerOnline(false);
        setWhatsappActionError('Network error while updating status automation.');
      }
    },
    []
  );

  const handleUpdateFakeTyping = useCallback(
    async (patch: Partial<FakeTypingConfig>) => {
      setWhatsappActionError(null);
      try {
        const res = await apiFetch('/api/whatsapp/fake-typing', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patch),
        });
        const data = await res.json();
        if (!res.ok) {
          setWhatsappActionError(data.error || 'Failed to update Fake Typing settings.');
        } else {
          setServerOnline(true);
          setWhatsappState(data as WhatsAppStateSnapshot);
        }
      } catch {
        setServerOnline(false);
        setWhatsappActionError('Network error while updating Fake Typing settings.');
      }
    },
    []
  );

  const handleUpdateNewYearWish = useCallback(
    async (patch: Partial<NewYearWishConfig>) => {
      setWhatsappActionError(null);
      try {
        const res = await apiFetch('/api/whatsapp/new-year-wish', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patch),
        });
        const data = await res.json();
        if (!res.ok) {
          setWhatsappActionError(data.error || 'Failed to update New Year Auto-Wish.');
        } else {
          setServerOnline(true);
          setWhatsappState(data as WhatsAppStateSnapshot);
        }
      } catch {
        setServerOnline(false);
        setWhatsappActionError('Network error while updating New Year Auto-Wish.');
      }
    },
    []
  );

  const handleUpdateChannelAutoReact = useCallback(
    async (patch: Partial<Pick<ChannelAutoReactConfig, 'enabled' | 'reactToAllByDefault' | 'emojis'>>) => {
      setWhatsappActionError(null);
      try {
        const res = await apiFetch('/api/whatsapp/channel-auto-react', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patch),
        });
        const data = await res.json();
        if (!res.ok) {
          setWhatsappActionError(data.error || 'Failed to update channel auto-react.');
        } else {
          setServerOnline(true);
          setWhatsappState(data as WhatsAppStateSnapshot);
        }
      } catch {
        setServerOnline(false);
        setWhatsappActionError('Network error while updating channel auto-react.');
      }
    },
    []
  );

  const handleUpdateChannelAutoReactChannel = useCallback(
    async (jid: string, enabled: boolean): Promise<string | null> => {
      setWhatsappActionError(null);
      try {
        const res = await apiFetch('/api/whatsapp/channel-auto-react/channel', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jid, enabled }),
        });
        const data = await res.json();
        if (!res.ok) {
          const message = data.error || 'Failed to update channel exemption.';
          setWhatsappActionError(message);
          return message;
        }
        setServerOnline(true);
        setWhatsappState(data as WhatsAppStateSnapshot);
        return null;
      } catch {
        setServerOnline(false);
        const message = 'Network error while updating channel exemption.';
        setWhatsappActionError(message);
        return message;
      }
    },
    []
  );

  const handleBulkUpdateChannelAutoReact = useCallback(
    async (params: { enabled: boolean; clearOverrides?: boolean }): Promise<string | null> => {
      setWhatsappActionError(null);
      try {
        const res = await apiFetch('/api/whatsapp/channel-auto-react/bulk', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(params),
        });
        const data = await res.json();
        if (!res.ok) {
          const message = data.error || 'Failed to update all channels.';
          setWhatsappActionError(message);
          return message;
        }
        setServerOnline(true);
        setWhatsappState(data as WhatsAppStateSnapshot);
        return null;
      } catch {
        setServerOnline(false);
        const message = 'Network error while updating channels.';
        setWhatsappActionError(message);
        return message;
      }
    },
    []
  );

  const handleRefreshChannels = useCallback(async () => {
    setWhatsappActionError(null);
    try {
      const res = await apiFetch('/api/whatsapp/channels/refresh', {
        method: 'POST',
      });
      const data = await res.json();
      if (!res.ok) {
        setWhatsappActionError(data.error || 'Failed to refresh followed channels.');
      } else {
        setServerOnline(true);
        setWhatsappState(data as WhatsAppStateSnapshot);
      }
    } catch {
      setServerOnline(false);
      setWhatsappActionError('Network error while refreshing followed channels.');
    }
  }, []);

  const handleRefreshHiddenStatuses = useCallback(async () => {
    setWhatsappActionError(null);
    try {
      const res = await apiFetch('/api/whatsapp/status-automation/hidden/refresh', {
        method: 'POST',
      });
      const data = await res.json();
      if (!res.ok) {
        setWhatsappActionError(data.error || 'Failed to scan hidden statuses.');
      } else {
        setServerOnline(true);
        setWhatsappState(data as WhatsAppStateSnapshot);
      }
    } catch {
      setServerOnline(false);
      setWhatsappActionError('Network error while scanning hidden statuses.');
    }
  }, []);

  const handleSetHiddenStatusExemption = useCallback(
    async (jid: string, exempted: boolean): Promise<string | null> => {
      setWhatsappActionError(null);
      try {
        const res = await apiFetch('/api/whatsapp/status-automation/hidden/exemption', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jid, exempted }),
        });
        const data = await res.json();
        if (!res.ok) {
          const msg =
            typeof data?.error === 'string' && data.error
              ? data.error
              : 'Failed to update hidden status exemption.';
          setWhatsappActionError(msg);
          return msg;
        }
        setServerOnline(true);
        setWhatsappState(data as WhatsAppStateSnapshot);
        return null;
      } catch {
        setServerOnline(false);
        const msg = 'Network error while updating hidden status exemption.';
        setWhatsappActionError(msg);
        return msg;
      }
    },
    []
  );

  const handleUpdateAutoReplyEnabled = useCallback(async (enabled: boolean) => {
    setWhatsappActionError(null);
    try {
      const res = await apiFetch('/api/whatsapp/auto-reply/enabled', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled }),
      });
      const data = await res.json();
      if (!res.ok) {
        setWhatsappActionError(data.error || 'Failed to toggle auto-reply.');
      } else {
        setServerOnline(true);
        setWhatsappState(data as WhatsAppStateSnapshot);
      }
    } catch {
      setServerOnline(false);
      setWhatsappActionError('Network error while toggling auto-reply.');
    }
  }, []);

  const handleAddAutoReplyRule = useCallback(async (rule: Partial<AutoReplyRule>) => {
    setWhatsappActionError(null);
    try {
      const res = await apiFetch('/api/whatsapp/auto-reply/rules', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(rule),
      });
      const data = await res.json();
      if (!res.ok) {
        setWhatsappActionError(data.error || 'Failed to add auto-reply rule.');
        return false;
      }
      setServerOnline(true);
      setWhatsappState(data as WhatsAppStateSnapshot);
      return true;
    } catch {
      setServerOnline(false);
      setWhatsappActionError('Network error while adding auto-reply rule.');
      return false;
    }
  }, []);

  const handleUpdateAutoReplyRule = useCallback(
    async (ruleId: string, patch: Partial<AutoReplyRule>): Promise<boolean> => {
      setWhatsappActionError(null);
      try {
        const res = await apiFetch(
          `/api/whatsapp/auto-reply/rules/${encodeURIComponent(ruleId)}`,
          {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(patch),
          }
        );
        const data = await res.json();
        if (!res.ok) {
          setWhatsappActionError(data.error || 'Failed to update auto-reply rule.');
          return false;
        }
        setServerOnline(true);
        setWhatsappState(data as WhatsAppStateSnapshot);
        return true;
      } catch {
        setServerOnline(false);
        setWhatsappActionError('Network error while updating auto-reply rule.');
        return false;
      }
    },
    []
  );

  const handleDeleteAutoReplyRule = useCallback(async (ruleId: string) => {
    setWhatsappActionError(null);
    try {
      const res = await apiFetch(
        `/api/whatsapp/auto-reply/rules/${encodeURIComponent(ruleId)}`,
        { method: 'DELETE' }
      );
      const data = await res.json();
      if (!res.ok) {
        setWhatsappActionError(data.error || 'Failed to delete auto-reply rule.');
      } else {
        setServerOnline(true);
        setWhatsappState(data as WhatsAppStateSnapshot);
      }
    } catch {
      setServerOnline(false);
      setWhatsappActionError('Network error while deleting auto-reply rule.');
    }
  }, []);

  const handleUpdateGreetingsMaster = useCallback(async (enabled: boolean) => {
    setWhatsappActionError(null);
    try {
      const res = await apiFetch('/api/whatsapp/greetings/master', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled }),
      });
      const data = await res.json();
      if (!res.ok) {
        setWhatsappActionError(data.error || 'Failed to toggle group greetings.');
      } else {
        setServerOnline(true);
        setWhatsappState(data as WhatsAppStateSnapshot);
      }
    } catch {
      setServerOnline(false);
      setWhatsappActionError('Network error while updating group greetings.');
    }
  }, []);

  const handleUpdateGroupGreeting = useCallback(
    async (jid: string, patch: Partial<GroupGreetingSettings>): Promise<boolean> => {
      setWhatsappActionError(null);
      try {
        const res = await apiFetch('/api/whatsapp/greetings/group', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jid, ...patch }),
        });
        const data = await res.json();
        if (!res.ok) {
          setWhatsappActionError(data.error || 'Failed to update group greeting settings.');
          return false;
        }
        setServerOnline(true);
        setWhatsappState(data as WhatsAppStateSnapshot);
        return true;
      } catch {
        setServerOnline(false);
        setWhatsappActionError('Network error while updating group greeting settings.');
        return false;
      }
    },
    []
  );

  const handleTestGroupGreeting = useCallback(
    async (
      jid: string,
      action: 'join' | 'leave'
    ): Promise<{ ok: boolean; error?: string }> => {
      setWhatsappActionError(null);
      try {
        const res = await apiFetch('/api/whatsapp/greetings/test', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jid, action }),
        });
        const data = await res.json();
        if (!res.ok) {
          const msg = data.error || 'Failed to send test greeting.';
          setWhatsappActionError(msg);
          return { ok: false, error: msg };
        }
        setServerOnline(true);
        if (data.state) {
          setWhatsappState(data.state as WhatsAppStateSnapshot);
        }
        return { ok: true };
      } catch {
        setServerOnline(false);
        const msg = 'Network error while sending test greeting.';
        setWhatsappActionError(msg);
        return { ok: false, error: msg };
      }
    },
    []
  );

  const handleUpdateOfflineBackupEnabled = useCallback(async (enabled: boolean) => {
    setWhatsappActionError(null);
    try {
      const res = await apiFetch('/api/whatsapp/backup/enabled', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled }),
      });
      const data = await res.json();
      if (!res.ok) {
        setWhatsappActionError(data.error || 'Failed to toggle 24h backup.');
      } else {
        setServerOnline(true);
        setWhatsappState(data as WhatsAppStateSnapshot);
      }
    } catch {
      setServerOnline(false);
      setWhatsappActionError('Network error while updating 24h backup.');
    }
  }, []);

  const handleRunOfflineBackupCatchUp = useCallback(async () => {
    setWhatsappActionError(null);
    try {
      const res = await apiFetch('/api/whatsapp/backup/catchup', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) {
        setWhatsappActionError(data.error || 'Failed to run 24h catch-up.');
      } else {
        setServerOnline(true);
        setWhatsappState(data as WhatsAppStateSnapshot);
      }
    } catch {
      setServerOnline(false);
      setWhatsappActionError('Network error while running 24h catch-up.');
    }
  }, []);

  const handleUpdateGroupSecurity = useCallback(
    async (jid: string, patch: Partial<GroupSecuritySettings>): Promise<boolean> => {
      setWhatsappActionError(null);
      try {
        const res = await apiFetch('/api/whatsapp/group-security', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jid, ...patch }),
        });
        const data = await res.json();
        if (!res.ok) {
          setWhatsappActionError(
            data.error || 'Failed to update group security settings.'
          );
          return false;
        }
        setServerOnline(true);
        setWhatsappState(data as WhatsAppStateSnapshot);
        return true;
      } catch {
        setServerOnline(false);
        setWhatsappActionError('Network error while updating group security.');
        return false;
      }
    },
    []
  );

  const handleClearGroupWarnings = useCallback(
    async (jid: string, member?: string) => {
      setWhatsappActionError(null);
      try {
        const qs = member ? `?member=${encodeURIComponent(member)}` : '';
        const res = await apiFetch(
          `/api/whatsapp/group-security/warnings/${encodeURIComponent(jid)}${qs}`,
          { method: 'DELETE' }
        );
        const data = await res.json();
        if (!res.ok) {
          setWhatsappActionError(data.error || 'Failed to clear group warnings.');
        } else {
          setServerOnline(true);
          setWhatsappState(data as WhatsAppStateSnapshot);
        }
      } catch {
        setServerOnline(false);
        setWhatsappActionError('Network error while clearing group warnings.');
      }
    },
    []
  );

  const handleUnmuteGroupMembers = useCallback(
    async (jid: string, canonicalKeys?: string[]): Promise<boolean> => {
      setWhatsappActionError(null);
      try {
        const res = await apiFetch(
          `/api/whatsapp/group-security/unmute/${encodeURIComponent(jid)}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(
              canonicalKeys && canonicalKeys.length > 0 ? { canonicalKeys } : {}
            ),
          }
        );
        const data = await res.json();
        if (!res.ok) {
          setWhatsappActionError(data.error || 'Failed to unmute member(s).');
          return false;
        }
        setServerOnline(true);
        setWhatsappState(data as WhatsAppStateSnapshot);
        return true;
      } catch {
        setServerOnline(false);
        setWhatsappActionError('Network error while unmuting member(s).');
        return false;
      }
    },
    []
  );

  const handleUpdateSpamDelay = useCallback(async (delayMs: number) => {
    setWhatsappActionError(null);
    try {
      const res = await apiFetch('/api/whatsapp/spam/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ delayMs }),
      });
      const data = await res.json();
      if (!res.ok) {
        setWhatsappActionError(data.error || 'Failed to update burst spam speed.');
      } else {
        setServerOnline(true);
        setWhatsappState(data as WhatsAppStateSnapshot);
      }
    } catch {
      setServerOnline(false);
      setWhatsappActionError('Network error while updating burst spam speed.');
    }
  }, []);

  const handleStopSpam = useCallback(async () => {
    setWhatsappActionError(null);
    try {
      const res = await apiFetch('/api/whatsapp/spam/stop', { method: 'POST' });
      const data = await res.json();
      if (res.ok) {
        setServerOnline(true);
        setWhatsappState(data as WhatsAppStateSnapshot);
      }
    } catch {
      setServerOnline(false);
      setWhatsappActionError('Network error while stopping burst spam.');
    }
  }, []);

  const handleUpdateLicenseConfig = useCallback(
    async (patch: Partial<LicenseConfig>): Promise<boolean> => {
      setWhatsappActionError(null);
      try {
        const res = await apiFetch('/api/whatsapp/license', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patch),
        });
        const data = await res.json();
        if (!res.ok) {
          setWhatsappActionError(data.error || 'Failed to update license settings.');
          return false;
        }
        setServerOnline(true);
        setWhatsappState(data as WhatsAppStateSnapshot);
        return true;
      } catch {
        setServerOnline(false);
        setWhatsappActionError('Network error while updating license settings.');
        return false;
      }
    },
    []
  );

  const handleSetScheduledStatusTime = useCallback(
    async (id: string, scheduledFor: string): Promise<boolean> => {
      setWhatsappActionError(null);
      try {
        const res = await apiFetch(
          `/api/whatsapp/schedules/${encodeURIComponent(id)}/time`,
          {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ scheduledFor }),
          }
        );
        const data = await res.json();
        if (!res.ok) {
          setWhatsappActionError(
            data.error || 'Failed to save scheduled status time.'
          );
          return false;
        }
        setServerOnline(true);
        setWhatsappState(data as WhatsAppStateSnapshot);
        return true;
      } catch {
        setServerOnline(false);
        setWhatsappActionError('Network error while setting scheduled status time.');
        return false;
      }
    },
    []
  );

  const handleTriggerScheduledStatusNow = useCallback(async (id: string) => {
    setWhatsappActionError(null);
    try {
      const res = await apiFetch(
        `/api/whatsapp/schedules/${encodeURIComponent(id)}/post-now`,
        { method: 'POST' }
      );
      const data = await res.json();
      if (!res.ok) {
        setWhatsappActionError(data.error || 'Failed to post scheduled status.');
      } else {
        setServerOnline(true);
        setWhatsappState(data as WhatsAppStateSnapshot);
      }
    } catch {
      setServerOnline(false);
      setWhatsappActionError('Network error while posting scheduled status.');
    }
  }, []);

  const handleCancelScheduledStatus = useCallback(async (id: string) => {
    setWhatsappActionError(null);
    try {
      const res = await apiFetch(
        `/api/whatsapp/schedules/${encodeURIComponent(id)}/cancel`,
        { method: 'POST' }
      );
      const data = await res.json();
      if (!res.ok) {
        setWhatsappActionError(data.error || 'Failed to cancel scheduled status.');
      } else {
        setServerOnline(true);
        setWhatsappState(data as WhatsAppStateSnapshot);
      }
    } catch {
      setServerOnline(false);
      setWhatsappActionError('Network error while cancelling scheduled status.');
    }
  }, []);

  const handleDeleteScheduledStatus = useCallback(async (id: string) => {
    setWhatsappActionError(null);
    try {
      const res = await apiFetch(
        `/api/whatsapp/schedules/${encodeURIComponent(id)}`,
        { method: 'DELETE' }
      );
      const data = await res.json();
      if (!res.ok) {
        setWhatsappActionError(data.error || 'Failed to delete scheduled status.');
      } else {
        setServerOnline(true);
        setWhatsappState(data as WhatsAppStateSnapshot);
      }
    } catch {
      setServerOnline(false);
      setWhatsappActionError('Network error while deleting scheduled status.');
    }
  }, []);

  const handleUpdateBot = useCallback(async () => {
    setUpdatingBot(true);
    setWhatsappActionError(null);
    setUpdateNotice(null);
    try {
      const res = await apiFetch('/api/whatsapp/update', {
        method: 'POST',
      });
      const data = await res.json();
      if (!res.ok) {
        setWhatsappActionError(data.error || 'Failed to update bot.');
        return;
      }
      setServerOnline(true);
      if (data?.state) {
        setWhatsappState(data.state as WhatsAppStateSnapshot);
      }
      if (data?.report?.summary) {
        setUpdateNotice({
          tone: data.report.diskCodeNewer ? 'warn' : 'ok',
          text: data.report.summary,
        });
      }
    } catch {
      setServerOnline(false);
      setWhatsappActionError('Network error while applying live bot update.');
    } finally {
      setUpdatingBot(false);
    }
  }, []);

  const isReallyConnected =
    serverOnline &&
    whatsappState.status === 'connected' &&
    whatsappState.socketLive;

  const [newYearRevealOpen, setNewYearRevealOpen] = useState(false);
  const [newYearRevealPreview, setNewYearRevealPreview] = useState(false);

  const handlePreviewNewYearReveal = useCallback(() => {
    setNewYearRevealPreview(true);
    setNewYearRevealOpen(true);
  }, []);

  const handleFinishNewYearReveal = useCallback(() => {
    setNewYearRevealOpen(false);
    if (!newYearRevealPreview && user?.uid) {
      try {
        window.localStorage.setItem(`phantom:ny2027:reveal:seen:${user.uid}`, '1');
      } catch {
        // Ignore storage write errors (e.g. private browsing)
      }
    }
  }, [newYearRevealPreview, user?.uid]);

  useEffect(() => {
    if (!user?.uid || !season.enabled || season.activeUpdate.style !== 'newyear') {
      return;
    }
    const seenKey = `phantom:ny2027:reveal:seen:${user.uid}`;
    let alreadySeen = false;
    try {
      alreadySeen = window.localStorage.getItem(seenKey) === '1';
    } catch {
      alreadySeen = false;
    }
    if (alreadySeen) return;

    const triggerReveal = () => {
      setNewYearRevealPreview(false);
      setNewYearRevealOpen(true);
    };

    const remainingMs = NEW_YEAR_TARGET_MS - Date.now();
    if (remainingMs <= 0) {
      triggerReveal();
      return;
    }
    // If user is already on the site within 24h of Lagos midnight, launch right at 12:00:00 AM WAT
    if (remainingMs <= 24 * 60 * 60 * 1000) {
      const timerId = window.setTimeout(triggerReveal, Math.min(remainingMs, 2_147_483_647));
      return () => window.clearTimeout(timerId);
    }
  }, [user?.uid, season.enabled, season.activeUpdate.style]);

  const realRecapProfile = useMemo<NewYearRecapProfile>(() => {
    const rawName = (profile?.fullName || user?.displayName || '').trim();
    const firstName = rawName.split(/\s+/)[0] || 'Friend';

    const parseYear = (val: unknown): number | null => {
      if (!val) return null;
      if (typeof val === 'string' || typeof val === 'number') {
        const d = new Date(val);
        return Number.isFinite(d.getTime()) ? d.getFullYear() : null;
      }
      if (val instanceof Date && Number.isFinite(val.getTime())) {
        return val.getFullYear();
      }
      if (typeof val === 'object') {
        const obj = val as { toDate?: () => Date; seconds?: number };
        if (typeof obj.toDate === 'function') {
          const d = obj.toDate();
          return d && Number.isFinite(d.getTime()) ? d.getFullYear() : null;
        }
        if (typeof obj.seconds === 'number') {
          const d = new Date(obj.seconds * 1000);
          return Number.isFinite(d.getTime()) ? d.getFullYear() : null;
        }
      }
      return null;
    };

    const memberSinceYear =
      parseYear(profile?.createdAt) ?? parseYear(user?.metadata?.creationTime);

    return {
      firstName,
      memberSinceYear,
      groupsCount: whatsappState.groups.length,
      channelsCount: whatsappState.channels.length,
      vaultItemsCount: whatsappState.decryptedMedia.length,
      antiDeleteCount: whatsappState.antiDeleteLogs.length,
      autoReactCount:
        whatsappState.autoReactLogs.length + whatsappState.channelAutoReactLogs.length,
      autoReplyCount: whatsappState.autoReplyLogs.length,
      statusLogsCount:
        whatsappState.statusAutomationLogs.length + whatsappState.sendStatusLogs.length,
      isPaidOrActive:
        isAdmin || subscriptionStatus === 'active' || subscriptionStatus === 'trial_active',
      botConnected: isReallyConnected,
    };
  }, [
    profile?.fullName,
    profile?.createdAt,
    user?.displayName,
    user?.metadata?.creationTime,
    whatsappState.groups.length,
    whatsappState.channels.length,
    whatsappState.decryptedMedia.length,
    whatsappState.antiDeleteLogs.length,
    whatsappState.autoReactLogs.length,
    whatsappState.channelAutoReactLogs.length,
    whatsappState.autoReplyLogs.length,
    whatsappState.statusAutomationLogs.length,
    whatsappState.sendStatusLogs.length,
    isAdmin,
    subscriptionStatus,
    isReallyConnected,
  ]);

  // Automatically fetch groups when entering Groups tab while connected if none are loaded yet
  useEffect(() => {
    if (
      isVerifiedSession &&
      activeTab === 'groups' &&
      isReallyConnected &&
      whatsappState.groups.length === 0 &&
      !whatsappState.groupsLoading
    ) {
      void handleRefreshGroups();
    }
  }, [
    isVerifiedSession,
    activeTab,
    isReallyConnected,
    whatsappState.groups.length,
    whatsappState.groupsLoading,
    handleRefreshGroups,
  ]);

  const antiDeleteGroupCount = whatsappState.groups.filter((g) =>
    Boolean(whatsappState.antiDeleteConfig.groups[g.jid])
  ).length;
  const antiEditGroupCount = whatsappState.groups.filter((g) =>
    Boolean(whatsappState.antiEditConfig.groups[g.jid])
  ).length;

  // --- Auth Readiness & Protection Gates ---
  if (!authReady) {
    return (
      <div className="min-h-screen w-full bg-[#0A0A0F] text-zinc-100 flex flex-col items-center justify-center gap-4 px-4">
        <PhantomLogo size="lg" />
        <div className="text-center space-y-1">
          <p className="text-sm font-bold tracking-[0.12em] text-white">PHANTOM</p>
          <p className="text-xs text-zinc-400">Checking your session...</p>
        </div>
        <div className="w-28 h-1 rounded-full bg-zinc-800 overflow-hidden">
          <div className="w-1/2 h-full bg-[#8B5CF6] rounded-full animate-pulse" />
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <>
        <AuthScreen />
        <VideoGuideModal />
      </>
    );
  }

  return (
    <div
      data-testid="app-shell"
      className="relative w-full max-w-full min-h-screen flex overflow-x-clip bg-[#0A0A0F] text-zinc-100"
    >
      <SeasonalOverlay enabled={season.enabled} config={season.activeUpdate} />
      {isAdmin && (
        <AdminLiveConnectedBar
          isAdmin={isAdmin}
          authFetch={apiFetch}
          onClick={() => handleNavigateTab('admin')}
        />
      )}
      {/* Desktop Navigation Sidebar */}
      <DesktopSidebar
        activeTab={activeTab}
        onChangeTab={handleNavigateTab}
        connected={isReallyConnected}
        groupsCount={whatsappState.groups.length}
        vaultCount={whatsappState.decryptedMedia.length}
        pendingCount={whatsappState.pendingStatuses.length}
        unreadNotificationCount={unreadNotificationCount}
        isAdmin={isAdmin}
        hasPublishedGuides={hasPublishedGuides}
        companyAttentionCount={companyAttentionCount}
      />

      {/* Right Column: Pinned Top Header + Live License Bar + Main Viewport */}
      <div
        className="relative z-10 flex-1 min-w-0 flex flex-col min-h-screen"
        style={
          !isAdmin
            ? ({
                '--phantom-sticky-top': '94px',
                '--phantom-sticky-top-lg': '104px',
              } as React.CSSProperties)
            : ({
                '--phantom-sticky-top': '56px',
                '--phantom-sticky-top-lg': '64px',
              } as React.CSSProperties)
        }
      >
        <div className="sticky top-0 z-30 w-full">
          <AppHeader
            activeTab={activeTab}
            state={whatsappState}
            serverOnline={serverOnline}
            customerProfile={profile}
            customerEmail={user.email}
            emailVerified={emailVerified}
            isAdmin={isAdmin}
            hasPublishedGuides={hasPublishedGuides}
            unreadNotificationCount={unreadNotificationCount}
            subscription={subscription}
            subscriptionStatus={subscriptionStatus}
            serverNowMs={serverTickNow}
            serverOffsetMs={serverOffsetMs}
            onSignOut={() => void signOutUser()}
            onNavigateTab={handleNavigateTab}
            onOpenProfileMenu={() => void fetchSubscriptionSummary()}
          />
          <LiveSubscriptionBanner
            subscription={subscription}
            status={subscriptionStatus}
            accountSuspended={effectivelySuspended}
            suspensionReason={suspensionReason}
            serverNowMs={serverTickNow}
            serverOffsetMs={serverOffsetMs}
            isAdmin={isAdmin}
            freeAccess={freeAccess}
            onOpenSubscription={() => handleNavigateTab('subscription')}
          />
        </div>

        <main className="flex-1 w-full max-w-[1600px] min-w-0 mx-auto px-3 sm:px-6 lg:px-8 xl:px-10 pt-3.5 sm:pt-5 pb-24 lg:pb-10 overflow-x-clip">
          <GlobalNewYearCountdownBar
            enabled={season.enabled}
            config={season.activeUpdate}
            prominent={activeTab === 'pair' || activeTab === 'dashboard'}
            onAction={() => handleNavigateTab('subscription')}
            onPreviewReveal={handlePreviewNewYearReveal}
          />
          {!emailVerified && <VerifyEmailBanner variant="banner" />}

          {isAdmin && adminBroadcastJob && (
            <div
              role="status"
              data-testid="global-admin-broadcast-banner"
              className={`mb-4 rounded-2xl border px-4 py-3 space-y-2 ${
                adminBroadcastJob.status === 'running'
                  ? 'bg-[#19142B] border-[#8B5CF6]/50 text-zinc-100'
                  : adminBroadcastJob.status === 'done'
                  ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-100'
                  : adminBroadcastJob.status === 'cancelled'
                  ? 'bg-amber-500/10 border-amber-500/40 text-amber-100'
                  : 'bg-rose-500/10 border-rose-500/40 text-rose-100'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2.5 text-xs sm:text-sm">
                <div className="flex items-center gap-2 min-w-0">
                  <Radio
                    className={`w-4 h-4 shrink-0 ${
                      adminBroadcastJob.status === 'running'
                        ? 'text-[#A78BFA] animate-pulse'
                        : adminBroadcastJob.status === 'done'
                        ? 'text-emerald-400'
                        : adminBroadcastJob.status === 'cancelled'
                        ? 'text-amber-300'
                        : 'text-rose-400'
                    }`}
                    aria-hidden="true"
                  />
                  <span className="font-semibold truncate">
                    {adminBroadcastJob.status === 'running'
                      ? `Sending WhatsApp broadcast: ${adminBroadcastJob.sent} / ${adminBroadcastJob.total} sent`
                      : adminBroadcastJob.status === 'done'
                      ? `Broadcast finished: ${adminBroadcastJob.sent} / ${adminBroadcastJob.total} sent`
                      : adminBroadcastJob.status === 'cancelled'
                      ? `Broadcast stopped: ${adminBroadcastJob.sent} / ${adminBroadcastJob.total} sent`
                      : `Broadcast failed: ${adminBroadcastJob.sent} / ${adminBroadcastJob.total} sent`}
                  </span>
                  {adminBroadcastJob.failed > 0 && (
                    <span className="text-[11px] font-medium text-rose-300 shrink-0">
                      ({adminBroadcastJob.failed} failed)
                    </span>
                  )}
                  {adminBroadcastJob.status === 'running' &&
                    adminBroadcastJob.currentRecipientName && (
                      <span className="hidden sm:inline text-xs text-zinc-400 truncate">
                        · Sending to {adminBroadcastJob.currentRecipientName}
                      </span>
                    )}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {adminBroadcastJob.status === 'running' ? (
                    <button
                      type="button"
                      onClick={() => {
                        void apiFetch(
                          `/api/admin/whatsapp-broadcast/${encodeURIComponent(adminBroadcastJob.id)}/cancel`,
                          { method: 'POST' }
                        ).then(() => void fetchAdminBroadcastStatus());
                      }}
                      className="min-h-[30px] px-2.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-xs font-semibold text-rose-200"
                    >
                      Cancel
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        const jobId = adminBroadcastJob.id;
                        setAdminBroadcastJob(null);
                        void apiFetch(
                          `/api/admin/whatsapp-broadcast/${encodeURIComponent(jobId)}`,
                          { method: 'DELETE' }
                        );
                      }}
                      aria-label="Dismiss broadcast banner"
                      className="min-h-[30px] px-2 rounded-lg bg-zinc-800/80 hover:bg-zinc-700 text-xs font-semibold text-zinc-200 inline-flex items-center gap-1"
                    >
                      <X className="w-3.5 h-3.5" aria-hidden="true" />
                      Dismiss
                    </button>
                  )}
                </div>
              </div>
              <div className="h-1.5 w-full rounded-full bg-zinc-800/90 overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${
                    adminBroadcastJob.status === 'done'
                      ? 'bg-emerald-400'
                      : adminBroadcastJob.status === 'failed'
                      ? 'bg-rose-400'
                      : adminBroadcastJob.status === 'cancelled'
                      ? 'bg-amber-400'
                      : 'bg-[#8B5CF6]'
                  }`}
                  style={{
                    width: `${Math.min(
                      100,
                      Math.round(
                        ((adminBroadcastJob.sent + adminBroadcastJob.failed) /
                          Math.max(1, adminBroadcastJob.total)) *
                          100
                      )
                    )}%`,
                  }}
                />
              </div>
              {adminBroadcastJob.status !== 'running' && adminBroadcastJob.errors.length > 0 && (
                <p className="text-[11px] text-rose-200/90 truncate">
                  {adminBroadcastJob.errors[0]}
                </p>
              )}
            </div>
          )}

          {effectivelySuspended && (
            <div
              role="alert"
              data-testid="global-account-suspended-banner"
              className="mb-4 rounded-2xl bg-rose-500/15 border border-rose-500/45 px-4 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div className="flex items-start gap-3 text-xs sm:text-sm text-rose-100 min-w-0">
                <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
                <div className="space-y-0.5 min-w-0 flex-1 break-words">
                  <p className="font-bold text-rose-200">Account Suspended</p>
                  <p className="text-rose-100/90 leading-relaxed">
                    {effectiveSuspensionReason}
                  </p>
                  <p className="text-[11px] text-rose-200/75">
                    Your records, payment history, and encrypted WhatsApp credentials are preserved.
                    Your licence time continues counting down on server time during suspension.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab('subscription')}
                className="self-start sm:self-center min-h-[36px] px-3.5 py-1.5 rounded-lg bg-rose-600/80 hover:bg-rose-500 text-xs font-semibold text-white shrink-0"
              >
                View Support & History
              </button>
            </div>
          )}

          {activeToastNotif && (
            <div
              role="status"
              data-testid="floating-notification-toast"
              className="fixed top-28 right-3 sm:right-6 z-50 w-[min(360px,calc(100vw-1.5rem))] rounded-xl bg-[#19142B]/95 backdrop-blur-md border border-[#8B5CF6]/65 px-3.5 py-2.5 flex items-center justify-between gap-2.5 text-xs text-zinc-100 shadow-[0_12px_36px_rgba(0,0,0,0.55)]"
            >
              <div className="min-w-0 flex-1">
                <p className="font-bold text-white truncate">{activeToastNotif.title}</p>
                <p className="text-[11px] text-zinc-300 truncate mt-0.5">{activeToastNotif.message}</p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {activeToastNotif.linkTab && (
                  <button
                    type="button"
                    onClick={() => {
                      void handleMarkNotificationRead(activeToastNotif.id);
                      setDismissedBannerNotifIds((prev) =>
                        prev.includes(activeToastNotif.id) ? prev : [...prev, activeToastNotif.id]
                      );
                      setActiveTab(activeToastNotif.linkTab! as AppTabId);
                    }}
                    className="min-h-[28px] px-2.5 rounded-lg bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-[11px] font-semibold cursor-pointer"
                  >
                    Open
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setDismissedBannerNotifIds((prev) =>
                      prev.includes(activeToastNotif.id) ? prev : [...prev, activeToastNotif.id]
                    );
                    void handleMarkNotificationRead(activeToastNotif.id);
                  }}
                  className="min-h-[28px] px-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-[11px] cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
            </div>
          )}

          {activeTab !== 'subscription' &&
            activeTab !== 'admin' &&
            !isAdmin &&
            (subscriptionStatus === 'trial_expired' ||
              subscriptionStatus === 'expired' ||
              Boolean(licenseNotice)) && (
              <div
                role="alert"
                data-testid="global-licence-expired-banner"
                className="mb-4 rounded-xl bg-rose-500/10 border border-rose-500/30 px-4 py-3 flex flex-wrap items-center justify-between gap-3"
              >
                <div className="flex items-center gap-2.5 text-xs sm:text-sm text-rose-200 min-w-0">
                  <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" aria-hidden="true" />
                  <span>
                    {licenseNotice ||
                      (subscriptionStatus === 'trial_expired'
                        ? 'Your 30-minute free trial has expired. A PHANTOM licence is required to continue.'
                        : 'Your PHANTOM licence has expired. Renew to resume bot access.')}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTab('subscription')}
                  className="min-h-[36px] px-3.5 py-1.5 rounded-lg bg-[#8B5CF6] hover:bg-[#7C3AED] text-xs font-semibold text-white transition-colors shrink-0"
                >
                  View Plans
                </button>
              </div>
            )}

          {!serverOnline && activeTab !== 'pair' && (
            <div
              role="status"
              data-testid="global-server-paused-banner"
              className="mb-4 rounded-xl bg-amber-500/10 border border-amber-500/30 px-4 py-3 flex flex-wrap items-center justify-between gap-3"
            >
              <div className="flex items-center gap-2.5 text-xs sm:text-sm text-amber-100 min-w-0">
                <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0" aria-hidden="true" />
                <span>
                  {browserVaultRecord || whatsappState.hasSavedSession || whatsappState.hasEverConnected
                    ? 'Service is temporarily unavailable — your session and settings are saved and will reconnect automatically once service resumes.'
                    : 'Service is temporarily unavailable — waiting to reconnect automatically.'}
                </span>
              </div>
              {isAdmin || subscriptionStatus === 'active' || subscriptionStatus === 'trial_active' ? (
                <button
                  type="button"
                  onClick={() => void handleReconnectWhatsApp()}
                  className="min-h-[34px] px-3 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-xs font-semibold text-[#1F1402] transition-colors shrink-0"
                >
                  Reconnect
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => handleNavigateTab('subscription')}
                  className="min-h-[34px] px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-xs font-semibold text-[#1F1402] transition-colors shrink-0"
                >
                  Renew / Get Licence
                </button>
              )}
            </div>
          )}

          {serverOnline &&
            !whatsappState.socketLive &&
            activeTab !== 'admin' &&
            customerQueueStatus?.queueActive &&
            (customerQueueStatus.status === 'waiting' ||
              customerQueueStatus.status === 'connecting' ||
              customerQueueStatus.status === 'paused') && (
              <div
                role="status"
                data-testid="global-reconnect-queue-banner"
                className="mb-4 rounded-xl bg-[#8B5CF6]/10 border border-[#8B5CF6]/30 px-4 py-3 flex flex-wrap items-center justify-between gap-3"
              >
                <div className="flex items-center gap-2.5 text-xs sm:text-sm text-[#DDD6FE] min-w-0">
                  <Loader2 className="w-4 h-4 text-[#A78BFA] animate-spin shrink-0" aria-hidden="true" />
                  <span>
                    {customerQueueStatus.status === 'connecting'
                      ? 'Connecting your bot now… please wait a moment.'
                      : customerQueueStatus.status === 'paused'
                        ? `Waiting briefly before retrying your bot (Pass ${customerQueueStatus.passNumber || 1} of ${customerQueueStatus.maxPasses || 3})…`
                        : customerQueueStatus.priority
                          ? `You're prioritized (#${customerQueueStatus.position ?? 1} in line) — connecting your bot next.`
                          : `Server just restarted — we're reconnecting bots automatically. You're #${customerQueueStatus.position ?? '?'} in line.`}
                  </span>
                </div>
                {customerQueueStatus.status !== 'connecting' && !customerQueueStatus.priority && (
                  <button
                    type="button"
                    disabled={whatsappBusy}
                    onClick={() => void handleReconnectWhatsApp()}
                    className="min-h-[34px] px-3 py-1.5 rounded-lg bg-[#8B5CF6] hover:bg-[#7C3AED] disabled:opacity-60 text-xs font-semibold text-white transition-colors shrink-0 cursor-pointer"
                  >
                    Reconnect now
                  </button>
                )}
              </div>
            )}

          {serverOnline &&
            !whatsappState.socketLive &&
            activeTab !== 'admin' &&
            activeTab !== 'pair' &&
            (customerQueueStatus?.status === 'needs_attention' ||
              customerQueueStatus?.status === 'logged_out') && (
              <div
                role="alert"
                data-testid="global-reconnect-stopped-banner"
                className="mb-4 rounded-xl bg-amber-500/10 border border-amber-500/35 px-4 py-3 flex flex-wrap items-center justify-between gap-3"
              >
                <div className="flex items-center gap-2.5 text-xs sm:text-sm text-amber-100 min-w-0">
                  <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0" aria-hidden="true" />
                  <div className="space-y-0.5 min-w-0">
                    <p>
                      {customerQueueStatus.status === 'logged_out'
                        ? 'WhatsApp unlinked this device from your phone. Open Pair to link a new code.'
                        : customerQueueStatus.lastError &&
                            /180s|restoring saved session|timeout/i.test(customerQueueStatus.lastError)
                          ? 'Your saved backup took too long to restore after 3 tries. Try Reconnect for a quick retry, or re-link WhatsApp for the fastest fix.'
                          : customerQueueStatus.lastError
                            ? `We couldn't reconnect your bot automatically: ${customerQueueStatus.lastError}`
                            : "We couldn't reconnect your bot automatically. Try Reconnect or re-link WhatsApp."}
                    </p>
                    {customerQueueStatus.status === 'needs_attention' &&
                      customerQueueStatus.delayedRetryAt &&
                      Date.parse(customerQueueStatus.delayedRetryAt) > Date.now() && (
                        <p className="text-[11px] text-amber-200/80">
                          One quiet automatic retry is scheduled around{' '}
                          {new Date(customerQueueStatus.delayedRetryAt).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                          . You can still reconnect or re-link right now.
                        </p>
                      )}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {customerQueueStatus.status === 'needs_attention' && (
                    <button
                      type="button"
                      disabled={whatsappBusy}
                      onClick={() => void handleReconnectWhatsApp()}
                      className="min-h-[34px] px-3 py-1.5 rounded-lg border border-amber-400/50 bg-amber-500/15 hover:bg-amber-500/25 disabled:opacity-60 text-xs font-semibold text-amber-100 transition-colors cursor-pointer"
                    >
                      Try Reconnect Again
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleNavigateTab('pair')}
                    className="min-h-[34px] px-3 py-1.5 rounded-lg bg-[#8B5CF6] hover:bg-[#7C3AED] text-xs font-semibold text-white transition-colors cursor-pointer"
                  >
                    {customerQueueStatus.status === 'needs_attention'
                      ? 'Re-link WhatsApp'
                      : 'Pair New Code'}
                  </button>
                </div>
              </div>
            )}

          <fieldset
            disabled={effectivelySuspended && activeTab !== 'admin' && activeTab !== 'affiliate'}
            aria-disabled={
              effectivelySuspended && activeTab !== 'admin' && activeTab !== 'affiliate'
                ? true
                : undefined
            }
            className={`min-w-0 w-full border-0 p-0 m-0 ${
              effectivelySuspended && activeTab !== 'admin' && activeTab !== 'affiliate'
                ? 'pointer-events-none opacity-45 grayscale-[45%] select-none'
                : ''
            }`}
          >
          {isRestrictedPage ? (
            <div
              data-testid="page-not-available"
              className="max-w-md mx-auto mt-12 rounded-2xl bg-[#12121A] border border-white/[0.08] p-6 sm:p-7 text-center space-y-3"
            >
              <div className="w-12 h-12 rounded-2xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center mx-auto">
                <AlertTriangle className="w-6 h-6 text-rose-300" aria-hidden="true" />
              </div>
              <h1 className="text-lg font-semibold text-white">This page is not available</h1>
              <p className="text-xs sm:text-sm text-zinc-400 leading-relaxed">
                You don&apos;t have permission to open this page, or the link you followed is restricted.
              </p>
              <button
                type="button"
                onClick={() => handleNavigateTab('dashboard')}
                className="min-h-[42px] inline-flex items-center justify-center px-5 py-2 text-xs sm:text-sm font-semibold rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white transition-colors cursor-pointer"
              >
                Go to Dashboard
              </button>
            </div>
          ) : (
          <>
          {activeTab === 'dashboard' && (
            <DashboardView
              state={whatsappState}
              serverOnline={serverOnline}
              updatingBot={updatingBot}
              updateNotice={updateNotice}
              onRefreshStatus={handleRefreshStatus}
              onUpdateBot={handleUpdateBot}
              onNavigateTab={handleNavigateTab}
              onToggleVivAutoSend={handleToggleVivAutoSend}
              onSkipCommunityJoin={handleSkipCommunityJoin}
            />
          )}

          {activeTab === 'pair' &&
            (!emailVerified ? (
              <VerifyEmailBanner variant="card" featureLabel="WhatsApp Linking" />
            ) : (
            <PairTabView
              state={whatsappState}
              serverOnline={serverOnline}
              busyAction={whatsappBusy}
              updatingBot={updatingBot}
              updateNotice={updateNotice}
              actionError={whatsappActionError}
              registeredPhone={profile?.phoneNumberNormalized || profile?.phoneNumber || null}
              accountSuspended={effectivelySuspended}
              hasLocalSessionBackup={Boolean(browserVaultRecord)}
              localVaultSavedAt={browserVaultRecord?.savedAt ?? null}
              restoringSessionBackup={restoringSessionBackup}
              autoReconnectPaused={autoReconnectPaused}
              licenceActive={
                isAdmin || subscriptionStatus === 'active' || subscriptionStatus === 'trial_active'
              }
              onConnectQr={handleConnectQr}
              onConnectPairing={handleConnectPairing}
              onReconnect={handleReconnectWhatsApp}
              onDiscoverSessions={handleDiscoverSessions}
              onRestoreSession={handleRestoreSession}
              onRefreshStatus={handleRefreshStatus}
              onUpdateBot={handleUpdateBot}
              onNavigateTab={handleNavigateTab}
              onToggleVivAutoSend={handleToggleVivAutoSend}
              onSkipCommunityJoin={handleSkipCommunityJoin}
            />
            ))}

          {activeTab === 'groups' &&
            (!emailVerified ? (
              <VerifyEmailBanner variant="card" featureLabel="Groups & Moderation" />
            ) : (
            <GroupsTabView
              connected={isReallyConnected}
              connectedAdminJid={whatsappState.connectedUser?.jid ?? ''}
              config={whatsappState.autoReactConfig}
              groups={whatsappState.groups}
              groupsLoading={whatsappState.groupsLoading}
              groupsLastUpdatedAt={whatsappState.groupsLastUpdatedAt}
              logs={whatsappState.autoReactLogs}
              antiDeleteConfig={whatsappState.antiDeleteConfig}
              antiEditConfig={whatsappState.antiEditConfig}
              groupGreetingsConfig={whatsappState.groupGreetingsConfig}
              groupSecurityConfig={whatsappState.groupSecurityConfig}
              groupMutedMembers={whatsappState.groupMutedMembers}
              autoReplyEnabled={whatsappState.autoReplyConfig.enabled}
              autoReplyRuleCount={whatsappState.autoReplyConfig.rules.filter((r) => r.enabled).length}
              actionError={whatsappActionError}
              onRefreshGroups={handleRefreshGroups}
              onFetchGroupDetails={handleFetchGroupDetails}
              onUpdateEmojis={handleUpdateEmojis}
              onUpdateGroup={handleUpdateGroup}
              onBulkUpdateGroups={handleBulkUpdateGroups}
              onUpdateAntiDeleteGroup={handleUpdateAntiDeleteGroup}
              onBulkUpdateAntiDeleteGroups={handleBulkUpdateAntiDeleteGroups}
              onUpdateAntiEditGroup={handleUpdateAntiEditGroup}
              onBulkUpdateAntiEditGroups={handleBulkUpdateAntiEditGroups}
              greetingLogs={whatsappState.greetingLogs}
              onUpdateGroupGreeting={handleUpdateGroupGreeting}
              onTestGroupGreeting={handleTestGroupGreeting}
              onUpdateGroupSecurity={handleUpdateGroupSecurity}
              onUpdateModerationPolicy={handleUpdateModerationPolicy}
              onClearGroupWarnings={handleClearGroupWarnings}
              onUnmuteGroupMembers={handleUnmuteGroupMembers}
              onGoToPair={handleGoToPair}
              selectedJid={groupsSelectedJid}
              onSelectJid={handleSelectGroupJid}
            />
            ))}

          {emailVerified &&
            (activeTab === 'automation' ||
              activeTab === 'autoreply' ||
              activeTab === 'broadcast' ||
              activeTab === 'users' ||
              activeTab === 'security' ||
              activeTab === 'vault') && (
              <div
                role="tablist"
                aria-label="Bot tools"
                data-testid="bot-hub-tabs"
                className="mb-3 grid grid-cols-4 gap-1.5 rounded-xl border border-zinc-800/85 bg-[#101018] p-1"
              >
                {(
                  [
                    {
                      id: 'status',
                      label: 'Status & Auto',
                      active:
                        activeTab === 'automation' ||
                        activeTab === 'security' ||
                        activeTab === 'vault',
                      activeClass: 'bg-[#8B5CF6] text-white shadow-[0_0_16px_-4px_rgba(139,92,246,0.65)]',
                      inactiveClass: 'text-violet-300/80 hover:text-violet-200 hover:bg-violet-500/10',
                      dotClass: 'bg-violet-400',
                      onClick: () => {
                        handleControlsSubTabChange('controls');
                        handleNavigateTab('automation');
                      },
                    },
                    {
                      id: 'autoreply',
                      label: 'Auto-Reply',
                      active: activeTab === 'autoreply',
                      activeClass: 'bg-sky-500 text-zinc-950 shadow-[0_0_16px_-4px_rgba(14,165,233,0.65)]',
                      inactiveClass: 'text-sky-300/80 hover:text-sky-200 hover:bg-sky-500/10',
                      dotClass: 'bg-sky-400',
                      onClick: () => handleNavigateTab('autoreply'),
                    },
                    {
                      id: 'broadcast',
                      label: 'Broadcast',
                      active: activeTab === 'broadcast',
                      activeClass: 'bg-amber-500 text-zinc-950 shadow-[0_0_16px_-4px_rgba(245,158,11,0.65)]',
                      inactiveClass: 'text-amber-300/80 hover:text-amber-200 hover:bg-amber-500/10',
                      dotClass: 'bg-amber-400',
                      onClick: () => handleNavigateTab('broadcast'),
                    },
                    {
                      id: 'users',
                      label: 'Users',
                      active: activeTab === 'users',
                      activeClass: 'bg-emerald-500 text-zinc-950 shadow-[0_0_16px_-4px_rgba(16,185,129,0.65)]',
                      inactiveClass: 'text-emerald-300/80 hover:text-emerald-200 hover:bg-emerald-500/10',
                      dotClass: 'bg-emerald-400',
                      onClick: () => handleNavigateTab('users'),
                    },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={item.active}
                    data-testid={`bot-hub-tab-${item.id}`}
                    onClick={item.onClick}
                    className={`min-h-[38px] min-w-0 px-2 py-1.5 rounded-lg text-[11px] sm:text-xs font-semibold transition-all whitespace-nowrap truncate flex items-center justify-center gap-1.5 cursor-pointer ${
                      item.active ? item.activeClass : item.inactiveClass
                    }`}
                  >
                    {!item.active && (
                      <span
                        aria-hidden="true"
                        className={`hidden sm:inline-block w-1.5 h-1.5 rounded-full shrink-0 ${item.dotClass}`}
                      />
                    )}
                    <span className="truncate">{item.label}</span>
                  </button>
                ))}
              </div>
            )}

          {(activeTab === 'automation' ||
            activeTab === 'security' ||
            activeTab === 'autoreply') &&
            (!emailVerified ? (
              <VerifyEmailBanner
                variant="card"
                featureLabel={
                  activeTab === 'security'
                    ? 'Security Controls'
                    : activeTab === 'autoreply'
                    ? 'Auto-Reply Rules'
                    : 'Automation Controls'
                }
              />
            ) : (
            <AutomationTabView
              key={`${activeTab}:${user.uid}`}
              uid={user.uid}
              section={
                activeTab === 'security'
                  ? 'security'
                  : activeTab === 'autoreply'
                  ? 'autoreply'
                  : 'automation'
              }
              activeSubTab={activeTab === 'automation' ? controlsSubTab : undefined}
              onSubTabChange={activeTab === 'automation' ? handleControlsSubTabChange : undefined}
              connected={isReallyConnected}
              totalGroups={whatsappState.groups.length}
              allGroupJids={whatsappState.groups.map((g) => g.jid)}
              antiDeleteGroupCount={antiDeleteGroupCount}
              antiEditGroupCount={antiEditGroupCount}
              greetingEnabledGroupCount={
                whatsappState.groups.filter(
                  (g) =>
                    g.isAdmin &&
                    Boolean(whatsappState.groupGreetingsConfig.groups[g.jid]?.enabled)
                ).length
              }
              antiDeleteConfig={whatsappState.antiDeleteConfig}
              antiDeleteLogs={whatsappState.antiDeleteLogs}
              antiEditConfig={whatsappState.antiEditConfig}
              antiEditLogs={whatsappState.antiEditLogs}
              statusAutomationConfig={whatsappState.statusAutomationConfig}
              fakeTypingConfig={whatsappState.fakeTypingConfig ?? DEFAULT_FAKE_TYPING_CONFIG}
              statusAutomationLogs={whatsappState.statusAutomationLogs}
              statusHiddenState={whatsappState.statusHiddenState ?? DEFAULT_HIDDEN_STATUS_STATE}
              channels={whatsappState.channels ?? []}
              channelsLoading={Boolean(whatsappState.channelsLoading)}
              channelsLastError={whatsappState.channelsLastError ?? null}
              channelsLastUpdatedAt={whatsappState.channelsLastUpdatedAt ?? null}
              vivAutoSendToDm={whatsappState.vivAutoSendToDm !== false}
              autoReactConfig={whatsappState.autoReactConfig}
              channelAutoReactConfig={
                whatsappState.channelAutoReactConfig ?? DEFAULT_CHANNEL_AUTO_REACT_CONFIG
              }
              channelAutoReactLogs={whatsappState.channelAutoReactLogs ?? []}
              pendingStatuses={whatsappState.pendingStatuses}
              pendingStatusProcessing={whatsappState.pendingStatusProcessing}
              autoReplyConfig={whatsappState.autoReplyConfig}
              autoReplyLogs={whatsappState.autoReplyLogs}
              groupGreetingsConfig={whatsappState.groupGreetingsConfig}
              greetingLogs={whatsappState.greetingLogs}
              groupSecurityConfig={whatsappState.groupSecurityConfig}
              groupSecurityLogs={whatsappState.groupSecurityLogs}
              scheduledStatuses={whatsappState.scheduledStatuses}
              spamSettings={whatsappState.spamSettings}
              spamStatus={whatsappState.spamStatus}
              licenseConfig={whatsappState.licenseConfig}
              offlineBackup={whatsappState.offlineBackup}
              sendStatusLogs={whatsappState.sendStatusLogs}
              stickerLogs={whatsappState.stickerLogs}
              tagAllLogs={whatsappState.tagAllLogs}
              onToggleVivAutoSend={handleToggleVivAutoSend}
              onUpdateAntiDeleteDirect={handleUpdateAntiDeleteDirect}
              onUpdateAntiEditDirect={handleUpdateAntiEditDirect}
              onUpdateStatusAutomation={handleUpdateStatusAutomation}
              onUpdateFakeTyping={handleUpdateFakeTyping}
              newYearWishConfig={whatsappState.newYearWishConfig}
              onUpdateNewYearWish={handleUpdateNewYearWish}
              onRefreshHiddenStatuses={handleRefreshHiddenStatuses}
              onSetHiddenStatusExemption={handleSetHiddenStatusExemption}
              onUpdateAutoReactGlobal={handleUpdateAutoReactGlobal}
              onUpdateAutoReactEmojis={handleUpdateEmojis}
              onBulkUpdateGroups={handleBulkUpdateGroups}
              onBulkUpdateAntiDeleteGroups={handleBulkUpdateAntiDeleteGroups}
              onBulkUpdateAntiEditGroups={handleBulkUpdateAntiEditGroups}
              onUpdateChannelAutoReact={handleUpdateChannelAutoReact}
              onUpdateChannelAutoReactChannel={handleUpdateChannelAutoReactChannel}
              onBulkUpdateChannelAutoReact={handleBulkUpdateChannelAutoReact}
              onRefreshChannels={handleRefreshChannels}
              onProcessPendingStatuses={handleProcessPendingStatuses}
              onStopPendingStatuses={handleStopPendingStatuses}
              onClearPendingStatuses={handleClearPendingStatuses}
              onUpdateModerationPolicy={handleUpdateModerationPolicy}
              onUpdateAutoReplyEnabled={handleUpdateAutoReplyEnabled}
              onAddAutoReplyRule={handleAddAutoReplyRule}
              onUpdateAutoReplyRule={handleUpdateAutoReplyRule}
              onDeleteAutoReplyRule={handleDeleteAutoReplyRule}
              onUpdateGreetingsMaster={handleUpdateGreetingsMaster}
              onUpdateOfflineBackupEnabled={handleUpdateOfflineBackupEnabled}
              onRunOfflineBackupCatchUp={handleRunOfflineBackupCatchUp}
              onUpdateSpamDelay={handleUpdateSpamDelay}
              onStopSpam={handleStopSpam}
              onUpdateLicenseConfig={handleUpdateLicenseConfig}
              onSetScheduledStatusTime={handleSetScheduledStatusTime}
              onTriggerScheduledStatusNow={handleTriggerScheduledStatusNow}
              onCancelScheduledStatus={handleCancelScheduledStatus}
              onDeleteScheduledStatus={handleDeleteScheduledStatus}
              onOpenAutoReplyTab={() => handleNavigateTab('autoreply')}
              vaultCount={whatsappState.decryptedMedia.length}
              onOpenVaultTab={() => handleNavigateTab('vault')}
              apiFetch={apiFetch}
              pendingHudCode={pendingHudCode}
              onClearPendingHudCode={handleClearPendingHudCode}
              onAutoReplyDirtyChange={handleAutoReplyDirtyChange}
              onApplyAutoReplySnapshot={(nextState) => {
                if (nextState && typeof nextState === 'object') {
                  const partial = nextState as Partial<WhatsAppStateSnapshot>;
                  setWhatsappState((prev) => ({
                    ...prev,
                    ...partial,
                  }));
                  if (user?.uid && partial.autoReplyConfig) {
                    try {
                      localStorage.setItem(
                        getAutoReplyLiveCacheKey(user.uid),
                        JSON.stringify({
                          enabled: Boolean(partial.autoReplyConfig.enabled),
                          rules: Array.isArray(partial.autoReplyConfig.rules)
                            ? partial.autoReplyConfig.rules
                            : [],
                          updatedAt: Date.now(),
                        })
                      );
                    } catch {
                      // Ignore quota errors
                    }
                  }
                }
              }}
            />
            ))}

          {activeTab === 'vault' &&
            (!emailVerified ? (
              <VerifyEmailBanner variant="card" featureLabel="View-Once Vault" />
            ) : (
            <div className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-2 pb-2 border-b border-white/[0.06]">
                <div className="min-w-0">
                  <h1 className="text-xl font-semibold tracking-tight text-zinc-100">
                    Vault
                  </h1>
                  <p className="text-xs text-zinc-400 mt-0.5">
                    Saved View-Once media and decryption logs inside Status &amp; Auto.
                  </p>
                </div>
                <div className="grid grid-cols-4 gap-1 p-1 rounded-xl bg-[#12121A] border border-white/[0.08] sm:w-auto">
                  <button
                    type="button"
                    data-testid="automation-subtab-controls"
                    onClick={() => {
                      handleControlsSubTabChange('controls');
                      handleNavigateTab('automation');
                    }}
                    className="min-h-[34px] min-w-0 px-1.5 sm:px-3 py-1 text-[11px] sm:text-xs font-medium rounded-lg text-zinc-400 hover:text-zinc-200 transition-colors truncate cursor-pointer"
                  >
                    Controls
                  </button>
                  <button
                    type="button"
                    data-testid="automation-subtab-protections"
                    onClick={() => {
                      handleControlsSubTabChange('protections');
                      handleNavigateTab('automation');
                    }}
                    className="min-h-[34px] min-w-0 px-1.5 sm:px-3 py-1 text-[11px] sm:text-xs font-medium rounded-lg text-zinc-400 hover:text-zinc-200 transition-colors truncate cursor-pointer"
                  >
                    Security
                  </button>
                  <button
                    type="button"
                    data-testid="automation-subtab-vault"
                    className="min-h-[34px] min-w-0 px-1.5 sm:px-3 py-1 text-[11px] sm:text-xs font-semibold rounded-lg bg-[#8B5CF6] text-white transition-colors truncate tabular-nums cursor-pointer"
                  >
                    {whatsappState.decryptedMedia.length > 0
                      ? `Vault (${whatsappState.decryptedMedia.length})`
                      : 'Vault'}
                  </button>
                  <button
                    type="button"
                    data-testid="automation-subtab-logs"
                    onClick={() => {
                      handleControlsSubTabChange('logs');
                      handleNavigateTab('automation');
                    }}
                    className="min-h-[34px] min-w-0 px-1.5 sm:px-3 py-1 text-[11px] sm:text-xs font-medium rounded-lg text-zinc-400 hover:text-zinc-200 transition-colors truncate cursor-pointer"
                  >
                    Logs
                  </button>
                </div>
              </div>
              <VaultTabView
                connected={isReallyConnected}
                decryptedMedia={whatsappState.decryptedMedia}
                vivLogs={whatsappState.vivLogs}
                onDeleteMedia={handleDeleteMedia}
                authFetch={apiFetch}
              />
            </div>
            ))}

          {activeTab === 'broadcast' &&
            (!emailVerified ? (
              <VerifyEmailBanner variant="card" featureLabel="Broadcast Scheduler" />
            ) : (
            <BroadcastTabView
              connected={isReallyConnected}
              groups={whatsappState.groups}
              groupsLoading={whatsappState.groupsLoading}
              onRefreshGroups={handleRefreshGroups}
              authFetch={apiFetch}
              onGoToPair={handleGoToPair}
            />
            ))}

          {activeTab === 'users' &&
            (!emailVerified ? (
              <VerifyEmailBanner variant="card" featureLabel="Users Directory" />
            ) : (
            <UsersTabView
              connected={isReallyConnected}
              authFetch={apiFetch}
            />
            ))}

          {activeTab === 'notifications' && (
            <NotificationsView
              uid={user.uid}
              isAdmin={isAdmin}
              notifications={notifications}
              unreadCount={unreadNotificationCount}
              authFetch={apiFetch}
              onMarkRead={(id) => void handleMarkNotificationRead(id)}
              onMarkAllRead={() => void handleMarkAllNotificationsRead()}
              onDismiss={(id) => void handleDismissNotification(id)}
              onNavigateTab={handleNavigateTab}
            />
          )}

          {activeTab === 'settings' &&
            (!emailVerified ? (
              <VerifyEmailBanner variant="card" featureLabel="Account Settings" />
            ) : (
            <SettingsHubView
              userName={profile?.fullName || user.displayName}
              userEmail={profile?.email || user.email}
              emailVerified={emailVerified}
              permanentPhone={profile?.phoneNumberNormalized || profile?.phoneNumber || null}
              isAdmin={isAdmin}
              subscription={subscription}
              unreadNotificationCount={unreadNotificationCount}
              onNavigateTab={handleNavigateTab}
              onOpenInstallPrompt={() => setShowInstallPromptManual(true)}
              onOpenAdminLicenses={() => {
                setAdminInitialSection('licenses');
                handleNavigateTab('admin');
              }}
              onSignOut={() => void signOutUser()}
              authFetch={apiFetch}
            />
            ))}

          {activeTab === 'channel_check' && (
            <ChannelCheckView
              authFetch={apiFetch}
              whatsappConnected={whatsappState.status === 'connected'}
              onBack={() => handleNavigateTab('settings')}
            />
          )}

          {activeTab === 'subscription' && (
            <SubscriptionTabView
              authFetch={apiFetch}
              cacheKey={user.uid}
              isAdmin={isAdmin}
              emailVerified={emailVerified}
              onOpenAdminLicenses={() => {
                setAdminInitialSection('licenses');
                handleNavigateTab('admin');
              }}
              onDashboardSync={handleSubscriptionSync}
            />
          )}

          {activeTab === 'affiliate' && (
            <AffiliateView
              getIdToken={getIdToken}
              userName={profile?.fullName || user.displayName}
              onNavigateNotifications={() => handleNavigateTab('notifications')}
              onBack={() => handleNavigateTab('settings')}
            />
          )}
          </>
          )}
          </fieldset>

          {activeTab === 'guides' && <VideoGuidesView />}

          {activeTab === 'admin' && isAdmin && (
            <AdminPanelView
              authFetch={apiFetch}
              getIdToken={getIdToken}
              currentUid={user.uid}
              initialSection={adminInitialSection}
              onNavigatePair={() => handleNavigateTab('pair')}
              onHubStatsChange={(attention) => setCompanyAttentionCount(attention)}
              onBroadcastStarted={() => void fetchAdminBroadcastStatus()}
              onPreviewNewYearReveal={handlePreviewNewYearReveal}
            />
          )}

          {activeTab === 'company' && isAdmin && (
            <CompanyHubView
              authFetch={apiFetch}
              onNavigatePair={() => handleNavigateTab('pair')}
              onHubStatsChange={(attention) => setCompanyAttentionCount(attention)}
              onBroadcastStarted={() => void fetchAdminBroadcastStatus()}
            />
          )}
        </main>
      </div>

      {/* 30-Minute Free Trial Congratulations Modal */}
      {(() => {
        if (!isVerifiedSession || isAdmin || effectivelySuspended || subscriptionStatus !== 'trial_active') {
          return null;
        }
        const storageKey = `phantom_trial_congrats_seen_${user.uid}`;
        const alreadySeen = (() => {
          try {
            return window.localStorage.getItem(storageKey) === '1';
          } catch {
            return false;
          }
        })();
        if (alreadySeen || trialCongratsDismissedForUid === user.uid) {
          return null;
        }
        const dismissTrialModal = (goToTab?: AppTabId) => {
          try {
            window.localStorage.setItem(storageKey, '1');
          } catch {
            // Ignore storage restriction
          }
          setTrialCongratsDismissedForUid(user.uid);
          if (goToTab) setActiveTab(goToTab);
        };
        const remaining = formatCountdownMMSS(
          subscription?.trialExpiresAt || subscription?.expiresAt || null,
          serverTickNow
        );
        return (
          <ModalPortal>
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="trial-congrats-title"
              data-testid="trial-congrats-modal"
              onClick={(e) => {
                if (e.target === e.currentTarget) dismissTrialModal();
              }}
              className="fixed inset-0 z-[70] flex items-center justify-center bg-black/75 backdrop-blur-sm p-4 overscroll-contain touch-none"
            >
              <div className="relative w-full max-w-md max-h-[90dvh] overflow-y-auto touch-auto rounded-2xl bg-[#12121A] border border-[#8B5CF6]/55 p-6 shadow-2xl space-y-5">
                <button
                  type="button"
                  aria-label="Close"
                  onClick={() => dismissTrialModal()}
                  className="absolute right-3.5 top-3.5 w-8 h-8 rounded-lg flex items-center justify-center text-zinc-400 hover:text-white hover:bg-zinc-800/80 transition-colors"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>

                <div className="flex flex-col items-center text-center space-y-3 pt-1">
                  <div className="w-14 h-14 rounded-2xl bg-[#8B5CF6]/20 border border-[#8B5CF6]/45 flex items-center justify-center">
                    <Gift className="w-7 h-7 text-[#C4B5FD]" aria-hidden="true" />
                  </div>
                  <div className="space-y-1.5">
                    <h2 id="trial-congrats-title" className="text-xl font-bold text-white tracking-tight">
                      Congratulations! You got 30 Minutes Free
                    </h2>
                    <p className="text-sm text-zinc-300 leading-relaxed">
                      You have gained <strong className="text-white">30 minutes of free access</strong> to test the website, pair your WhatsApp bot, and try every feature before choosing a plan.
                    </p>
                  </div>

                  <div className="w-full rounded-xl bg-[#0D0D14] border border-[#8B5CF6]/35 px-4 py-3 flex items-center justify-center gap-2.5">
                    <Clock3 className="w-4 h-4 text-[#A78BFA] shrink-0" aria-hidden="true" />
                    <span className="text-xs text-zinc-400">Time remaining:</span>
                    <span className="font-mono text-lg font-bold text-[#C4B5FD] tabular-nums">
                      {remaining}
                    </span>
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row gap-2.5">
                  <button
                    type="button"
                    onClick={() => dismissTrialModal('pair')}
                    className="flex-1 min-h-[44px] px-4 py-2.5 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-sm font-semibold text-white transition-colors"
                  >
                    Start Testing Now
                  </button>
                  <button
                    type="button"
                    onClick={() => dismissTrialModal('subscription')}
                    className="flex-1 min-h-[44px] px-4 py-2.5 rounded-xl bg-[#181824] hover:bg-[#222233] border border-zinc-700 text-sm font-medium text-zinc-200 transition-colors"
                  >
                    View Plans to Buy
                  </button>
                </div>
              </div>
            </div>
          </ModalPortal>
        );
      })()}

      {/* Swipeable PWA Install Prompt Banner */}
      <InstallPromptBanner
        forceVisible={showInstallPromptManual}
        onForceClose={() => setShowInstallPromptManual(false)}
      />

      {/* Draggable Chrome-Persistent PHANTOM Customer Support & Account Control */}
      <PhantomAiFloat
        mode="authenticated"
        activeTab={activeTab}
        statusBanner={
          effectivelySuspended
            ? 'Your account is suspended — ask Support to reach the admin.'
            : subscriptionStatus === 'trial_expired'
            ? 'Your free trial has expired — tap Subscription to pick a plan.'
            : subscriptionStatus === 'expired'
            ? 'Your licence has expired — renew anytime to keep your bot running.'
            : whatsappState.failureCategory === 'auth_revoked'
            ? 'WhatsApp disconnected (device logged out) — reconnect when ready.'
            : null
        }
        apiFetch={apiFetch}
        onNavigateTab={handleNavigateTab}
        onOpenGroup={handleOpenGroupFromAi}
        onRefreshWhatsappState={handleRefreshStatus}
        onRefreshSubscription={fetchSubscriptionSummary}
      />

      {/* Unsaved Auto-Reply Draft Guard Modal */}
      {pendingLeaveTab && (
        <ModalPortal>
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Unsaved Auto-Reply Changes"
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm"
          >
            <div className="w-full max-w-sm rounded-2xl bg-[#12121A] border border-white/[0.12] p-5 space-y-4 shadow-2xl">
              <div className="space-y-1">
                <h2 className="text-sm font-semibold text-white">Save Auto-Reply changes first?</h2>
                <p className="text-xs text-zinc-400 leading-relaxed">
                  You have unsaved Auto-Reply edits. Save now to update your bot and generate your new HUD code before leaving.
                </p>
              </div>
              <div className="flex flex-col gap-2">
                <button
                  type="button"
                  disabled={savingBeforeLeave}
                  onClick={() => {
                    const target = pendingLeaveTab;
                    setSavingBeforeLeave(true);
                    const saveFn = autoReplySaveFnRef.current;
                    void (saveFn ? saveFn() : Promise.resolve(true))
                      .then((ok) => {
                        if (ok) {
                          autoReplyDirtyRef.current = false;
                          setPendingLeaveTab(null);
                          performNavigateTab(target);
                        }
                      })
                      .finally(() => setSavingBeforeLeave(false));
                  }}
                  className="w-full min-h-[42px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-xs font-semibold"
                >
                  {savingBeforeLeave ? 'Saving...' : 'Save & Leave'}
                </button>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={savingBeforeLeave}
                    onClick={() => {
                      const target = pendingLeaveTab;
                      autoReplyDirtyRef.current = false;
                      setPendingLeaveTab(null);
                      performNavigateTab(target);
                    }}
                    className="min-h-[38px] px-3 rounded-xl bg-[#181824] hover:bg-[#232334] border border-white/[0.08] text-rose-300 text-xs font-medium"
                  >
                    Leave Without Saving
                  </button>
                  <button
                    type="button"
                    disabled={savingBeforeLeave}
                    onClick={() => setPendingLeaveTab(null)}
                    className="min-h-[38px] px-3 rounded-xl bg-[#181824] hover:bg-[#232334] border border-white/[0.08] text-zinc-200 text-xs font-medium"
                  >
                    Stay Here
                  </button>
                </div>
              </div>
            </div>
          </div>
        </ModalPortal>
      )}

      {/* Fixed 5-Tab Bottom Navigation Bar (Mobile & Tablet) */}
      <BottomTabBar
        activeTab={activeTab}
        onChangeTab={handleNavigateTab}
        connected={isReallyConnected}
        groupsCount={whatsappState.groups.length}
        unreadNotificationCount={unreadNotificationCount}
        isAdmin={isAdmin}
        companyAttentionCount={companyAttentionCount}
      />
      <NewYear2027Reveal
        open={newYearRevealOpen}
        isPreview={newYearRevealPreview}
        allowSampleSwitch={isAdmin}
        realProfile={realRecapProfile}
        onFinish={handleFinishNewYearReveal}
      />
      <VideoGuideModal />
    </div>
  );
}
