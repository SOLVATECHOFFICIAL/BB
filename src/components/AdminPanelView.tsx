import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  Ban,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Clock3,
  Copy,
  Infinity as InfinityIcon,
  KeyRound,
  Megaphone,
  MessageCircle,
  Minus,
  Phone,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  UserCheck,
  Users,
  Wifi,
  WifiOff,
  X,
  XCircle,
} from 'lucide-react';
import { ModalPortal } from './ModalPortal';
import { AdminMessageComposeModal } from './AdminMessageComposeModal';
import { PageRefChip } from './PageRefChip';
import { ToggleSwitch } from './ToggleSwitch';
import { MongoRecycleBinCard } from './MongoRecycleBinCard';
import { ALL_COUNTRIES } from '../utils/countries';
import { normalizePhoneToE164 } from '../utils/phoneAuth';
import { showErrorPopup } from '../utils/errorPopup';
import { useSeason } from '../context/SeasonContext';
import { computeSeasonalPrice, type SeasonUpdatePublicStatus } from '../config/update';
import { type GetIdTokenFn } from '../utils/affiliateClient';
import { FreeAccessWizardModal } from './FreeAccessWizardModal';
import { FreeAccessSchedulePanel } from './FreeAccessSchedulePanel';
import type { FreeAccessAdminStatus, FreeAccessPublicStatus } from '../utils/freeAccess';
import {
  EMPTY_BANK_DETAILS,
  LIFETIME_PLAN_ID,
  LIFETIME_PLAN_NAME,
  OFFICIAL_SUPPORT_WHATSAPP,
  PHANTOM_PRICING_PLANS,
  PRICING_RULER_MAX_STEP,
  PRICING_RULER_MIN_STEP,
  applyPricingRulerToPrice,
  autoGeneratePlanDetails,
  clampPricingRulerStep,
  formatDurationBreakdown,
  formatPlanPrice,
  getPricingRulerMultiplier,
  sortPlansLowestFirst,
  type BankPaymentDetails,
  type LicenseCodeRecord,
  type PaymentAuditEntry,
  type PaymentOrder,
  type PaymentSubmission,
  type SubscriptionPlan,
  type SuspensionHistoryEntry,
} from '../utils/subscription';
import { AdminVideoGuidesPanel } from './AdminVideoGuidesPanel';
import { AdminAffiliatesPanel } from './AdminAffiliatesPanel';
import { ConnectingTabView } from './ConnectingTabView';
import { CompanyHubView } from './CompanyHubView';
import { SwapToMongoCard } from './SwapToMongoCard';

export type AdminSectionTab =
  | 'users'
  | 'connecting'
  | 'company'
  | 'orders'
  | 'licenses'
  | 'plans'
  | 'affiliates'
  | 'videos'
  | 'notify'
  | 'promo'
  | 'system'
  | 'audit';

type AdminGroupId = 'customers' | 'money' | 'content' | 'system';

const ADMIN_GROUPS: Array<{
  id: AdminGroupId;
  label: string;
  defaultTab: AdminSectionTab;
  tabs: AdminSectionTab[];
}> = [
  {
    id: 'customers',
    label: 'Customers',
    defaultTab: 'users',
    tabs: ['users', 'connecting', 'company'],
  },
  {
    id: 'money',
    label: 'Money',
    defaultTab: 'orders',
    tabs: ['orders', 'licenses', 'plans', 'affiliates'],
  },
  {
    id: 'content',
    label: 'Content & Promo',
    defaultTab: 'videos',
    tabs: ['videos', 'notify', 'promo'],
  },
  {
    id: 'system',
    label: 'System',
    defaultTab: 'system',
    tabs: ['system', 'audit'],
  },
];

function getAdminGroupForSection(section: AdminSectionTab): AdminGroupId {
  return ADMIN_GROUPS.find((g) => g.tabs.includes(section))?.id ?? 'customers';
}

interface AdminPanelViewProps {
  authFetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  getIdToken?: GetIdTokenFn;
  currentUid?: string;
  initialSection?: AdminSectionTab;
  onNavigatePair?: () => void;
  onHubStatsChange?: (attentionCount: number, pendingQueueCount: number) => void;
  onBroadcastStarted?: () => void;
  onPreviewNewYearReveal?: () => void;
}

type UserFilter =
  | 'all'
  | 'unverified'
  | 'active_not_connected'
  | 'connected'
  | 'active'
  | 'expired'
  | 'suspended';

interface GlobalBroadcastItem {
  id: string;
  title: string;
  message: string;
  severity: 'info' | 'important';
  linkTab: string | null;
  createdAt: string | null;
}

interface AdminMetricsSnapshot {
  checkedAt: string;
  uptimeSeconds: number;
  memory: { rssMb: number; heapUsedMb: number; heapTotalMb: number };
  workers: {
    activeWorkers: number;
    connectedWorkers: number;
    reconnectingWorkers: number;
    maxConcurrentWorkers: number;
    reconnectionQueue: {
      queuedCount: number;
      inFlightCount: number;
      totalFailedRecoveries: number;
    };
  };
  firestore: {
    firestoreReads: number;
    firestoreWrites: number;
    cacheHits: number;
    cacheMisses: number;
    cacheHitRatePct: number;
    skippedNoOpWrites: number;
    cachedGroups: number;
    activeWarningsTotal: number;
  };
  storage: {
    provider: string;
    configured: boolean;
    b2Configured: boolean;
    r2Configured: boolean;
    bucketName: string | null;
    error: string | null;
    metrics: {
      uploads: number;
      downloads: number;
      failures: number;
      lastSuccessAt: string | null;
      lastErrorAt: string | null;
    };
  };
  firebase: {
    adminConfigured: boolean;
    projectMatches: boolean;
    errorStage: string | null;
  };
  push: {
    fcmConfigured: boolean;
    vapidKeyConfigured: boolean;
    delivery: {
      attempted: number;
      sent: number;
      failed: number;
      removedInvalid: number;
      lastSentAt: string | null;
      lastSkippedReason: string | null;
    };
  };
  encryptionConfigured: boolean;
}

interface SafeCleanupPreview {
  provider: string;
  configured: boolean;
  duplicateVersions: { count: number; bytes: number };
  revokedBackups: { users: number; count: number; bytes: number };
  sampleDatabases: { count: number; bytes: number; names: string[]; supported: boolean };
  localCacheFiles: { count: number; bytes: number };
  totalReclaimableCount: number;
  totalReclaimableBytes: number;
  activeProtectedUsers: number;
  clusterStorageBytes: number | null;
  clusterLimitBytes: number | null;
}

interface SafeCleanupResult {
  deletedDuplicates: number;
  deletedRevokedUsers: number;
  deletedRevokedObjects: number;
  deletedSampleDatabases: string[];
  sampleDatabaseError: string | null;
  deletedTempFiles: number;
  deletedObjects: number;
  freedTotalBytes: number;
  protectedActiveUsers: number;
  ranAt: string;
}

function formatStorageSize(bytes: number): string {
  const safe = Math.max(0, Number(bytes) || 0);
  if (safe >= 1024 * 1024) return `${(safe / (1024 * 1024)).toFixed(1)} MB`;
  if (safe >= 1024) return `${Math.round(safe / 1024)} KB`;
  return `${safe} B`;
}

interface AdminUserRow {
  uid: string;
  fullName: string;
  email: string;
  phoneNumberNormalized: string;
  role: string;
  accountStatus: string;
  suspensionReason: string | null;
  subscriptionStatus: string;
  planName: string | null;
  isLifetime: boolean;
  expiresAt: string | null;
  trialExpiresAt: string | null;
  hasSavedSession: boolean;
  sessionRevoked: boolean;
  emailVerified?: boolean;
  createdAt: string | null;
  botStatus: 'connected' | 'connecting' | 'offline' | 'revoked' | 'no_session';
  socketLive: boolean;
}

interface OverviewCounts {
  pendingPayments: number;
  activeSubscriptions: number;
  expiredSubscriptions: number;
  unusedLicenses: number;
}

function formatDateTime(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function renderBotStatusLabel(status: AdminUserRow['botStatus']) {
  switch (status) {
    case 'connected':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-400">
          <Wifi className="w-3.5 h-3.5" aria-hidden="true" />
          Connected
        </span>
      );
    case 'connecting':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-300">
          <Clock3 className="w-3.5 h-3.5" aria-hidden="true" />
          Connecting
        </span>
      );
    case 'revoked':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-400">
          <WifiOff className="w-3.5 h-3.5" aria-hidden="true" />
          Revoked
        </span>
      );
    case 'offline':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-300">
          <WifiOff className="w-3.5 h-3.5 text-zinc-500" aria-hidden="true" />
          Offline
        </span>
      );
    default:
      return <span className="text-xs text-zinc-500">No Session</span>;
  }
}

interface CachedAdminSnapshot {
  version: number;
  counts: OverviewCounts;
  payments: PaymentSubmission[];
  paymentOrders: PaymentOrder[];
  suspensionHistory: SuspensionHistoryEntry[];
  users: AdminUserRow[];
  licenses: LicenseCodeRecord[];
  auditLogs: PaymentAuditEntry[];
  plans: SubscriptionPlan[];
  rulerStep?: number;
  bankDetails: BankPaymentDetails;
  codeGenStatus: {
    allowed: boolean;
    reason: string | null;
    isAdmin: boolean;
    licenseActive: boolean;
  } | null;
  broadcasts: GlobalBroadcastItem[];
  metrics: AdminMetricsSnapshot | null;
}

// Live MongoDB mode: admin views always load fresh data directly from MongoDB
// and update instantaneously via real-time WebSocket `phantom:sync-admin` events.
function readCachedAdminSnapshot(_uid: string): CachedAdminSnapshot | null {
  return null;
}

function writeCachedAdminSnapshot(_uid: string, _snap: CachedAdminSnapshot): void {
  // Intentionally uncached for MongoDB-backed admin data.
}

export const AdminPanelView = memo(function AdminPanelView({
  authFetch,
  getIdToken,
  currentUid,
  initialSection = 'users',
  onNavigatePair,
  onHubStatsChange,
  onBroadcastStarted,
  onPreviewNewYearReveal,
}: AdminPanelViewProps) {
  const [initialCache] = useState<CachedAdminSnapshot | null>(() =>
    readCachedAdminSnapshot(currentUid || 'default')
  );
  const [section, setSection] = useState<AdminSectionTab>(initialSection);

  useEffect(() => {
    setSection(initialSection);
  }, [initialSection]);
  const [loading, setLoading] = useState(!initialCache);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [checkingStorageHealth, setCheckingStorageHealth] = useState(false);
  const [reconnectingSaved, setReconnectingSaved] = useState(false);
  const [reconnectNowNotice, setReconnectNowNotice] = useState<string | null>(null);
  const [storageHealth, setStorageHealth] = useState<{
    ok: boolean;
    provider: string;
    configured: boolean;
    bucketName: string;
    latencyMs: number | null;
    canRead: boolean;
    canWrite: boolean;
    sessionDocsCount: number | null;
    errorCode: string | null;
    errorMessage: string | null;
    diagnosis: string;
    checkedAt: string;
  } | null>(null);

  useEffect(() => {
    if (!error) return;
    showErrorPopup(error, 'Admin Console Error');
  }, [error]);

  useEffect(() => {
    if (notice?.tone !== 'error') return;
    showErrorPopup(notice.text, 'Admin Action Failed');
    setNotice(null);
  }, [notice]);

  const [counts, setCounts] = useState<OverviewCounts>(() =>
    initialCache?.counts ?? {
      pendingPayments: 0,
      activeSubscriptions: 0,
      expiredSubscriptions: 0,
      unusedLicenses: 0,
    }
  );

  // Users tab state
  const [users, setUsers] = useState<AdminUserRow[]>(() => initialCache?.users || []);
  const [userSearch, setUserSearch] = useState('');
  const [userFilter, setUserFilter] = useState<UserFilter>('all');
  const [busyUserUid, setBusyUserUid] = useState<string | null>(null);
  const [customTimeUid, setCustomTimeUid] = useState<string | null>(null);
  const [customDaysInput, setCustomDaysInput] = useState('14');
  const [customNoteInput, setCustomNoteInput] = useState('');
  const [suspendTargetUid, setSuspendTargetUid] = useState<string | null>(null);
  const [suspendReasonInput, setSuspendReasonInput] = useState('');
  const [editPhoneUid, setEditPhoneUid] = useState<string | null>(null);
  const [editPhoneCountryIso, setEditPhoneCountryIso] = useState('NG');
  const [editPhoneInput, setEditPhoneInput] = useState('');
  const [revokeLicenseUid, setRevokeLicenseUid] = useState<string | null>(null);
  const [deleteUserUid, setDeleteUserUid] = useState<string | null>(null);
  const [selectedUserUids, setSelectedUserUids] = useState<Set<string>>(() => new Set());
  const [composeRecipients, setComposeRecipients] = useState<AdminUserRow[] | null>(null);
  const [composeMessage, setComposeMessage] = useState('');
  const [composeError, setComposeError] = useState<string | null>(null);
  const [sendingWaBroadcast, setSendingWaBroadcast] = useState(false);
  const [adminBotConnected, setAdminBotConnected] = useState<boolean | null>(null);

  const season = useSeason();
  const [togglingSeason, setTogglingSeason] = useState(false);

  const [freeAccess, setFreeAccess] = useState<FreeAccessAdminStatus | null>(null);
  const [freeAccessWizardOpen, setFreeAccessWizardOpen] = useState(false);
  const [confirmDeactivateFreeAccessOpen, setConfirmDeactivateFreeAccessOpen] = useState(false);
  const [deactivatingFreeAccess, setDeactivatingFreeAccess] = useState(false);

  const loadFreeAccessState = useCallback(async () => {
    try {
      const res = await authFetch('/api/admin/free-access');
      if (!res.ok) return;
      const data = (await res.json()) as FreeAccessAdminStatus & { adminBotConnected?: boolean };
      setFreeAccess(data);
      if (typeof data.adminBotConnected === 'boolean') {
        setAdminBotConnected(data.adminBotConnected);
      }
    } catch {
      // Ignore transient fetch failure
    }
  }, [authFetch]);

  useEffect(() => {
    void loadFreeAccessState();
    const onFreeAccessPush = (event: Event) => {
      const detail = (event as CustomEvent<FreeAccessPublicStatus>).detail;
      if (detail && typeof detail.active === 'boolean') {
        setFreeAccess((prev) =>
          prev
            ? { ...prev, ...detail }
            : null
        );
        void loadFreeAccessState();
      }
    };
    const onSchedulePush = () => {
      void loadFreeAccessState();
    };
    window.addEventListener('phantom:free-access-update', onFreeAccessPush);
    window.addEventListener('phantom:free-access-schedule-update', onSchedulePush);
    return () => {
      window.removeEventListener('phantom:free-access-update', onFreeAccessPush);
      window.removeEventListener('phantom:free-access-schedule-update', onSchedulePush);
    };
  }, [loadFreeAccessState]);

  const handleConfirmDeactivateFreeAccess = useCallback(async () => {
    setDeactivatingFreeAccess(true);
    try {
      const res = await authFetch('/api/admin/free-access/deactivate', {
        method: 'POST',
      });
      const data = (await res.json()) as {
        ok?: boolean;
        status?: FreeAccessPublicStatus;
        adminStatus?: FreeAccessAdminStatus;
        error?: string;
      };
      if (!res.ok || !data.status) {
        setNotice({
          tone: 'error',
          text: data.error || 'Could not turn off Global Free Access.',
        });
        return;
      }
      if (data.adminStatus) {
        setFreeAccess((prev) => ({
          ...data.adminStatus!,
          adminBotConnected: prev?.adminBotConnected,
        }));
      } else {
        void loadFreeAccessState();
      }
      setConfirmDeactivateFreeAccessOpen(false);
      window.dispatchEvent(
        new CustomEvent('phantom:free-access-update', { detail: data.status })
      );
      setNotice({
        tone: 'ok',
        text: 'Global Free Access turned OFF. Any upcoming scheduled OFF turned grey ("button is off now — only a scheduled ON will trigger it back on"), users without an active plan are being dropped, and paused plans resumed to the exact second.',
      });
    } catch {
      setNotice({ tone: 'error', text: 'Network error while turning off Global Free Access.' });
    } finally {
      setDeactivatingFreeAccess(false);
    }
  }, [authFetch, loadFreeAccessState]);

  const handleToggleSeason = useCallback(
    async (nextEnabled: boolean) => {
      setTogglingSeason(true);
      try {
        const res = await authFetch('/api/admin/season-update', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ enabled: nextEnabled }),
        });
        const data = (await res.json()) as SeasonUpdatePublicStatus & { error?: string };
        if (!res.ok) {
          setNotice({ tone: 'error', text: data.error || 'Could not update season switch.' });
          return;
        }
        season.applyServerState(data);
        setNotice({
          tone: 'ok',
          text: nextEnabled
            ? `${data.activeUpdate.name} is now LIVE across the site${
                data.activeUpdate.discountPercent > 0
                  ? ` (${data.activeUpdate.discountPercent}% off active).`
                  : '.'
              }`
            : 'Seasonal update turned OFF — normal theme and prices restored.',
        });
      } catch {
        setNotice({ tone: 'error', text: 'Network error while toggling season switch.' });
      } finally {
        setTogglingSeason(false);
      }
    },
    [authFetch, season]
  );

  // Orders & legacy payments state
  const [paymentOrders, setPaymentOrders] = useState<PaymentOrder[]>(
    () => initialCache?.paymentOrders || []
  );
  const [payments, setPayments] = useState<PaymentSubmission[]>(
    () => initialCache?.payments || []
  );
  const [orderFilter, setOrderFilter] = useState<'pending' | 'all'>('pending');
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});
  const [processingId, setProcessingId] = useState<string | null>(null);

  // Plans & Bank state (ultra-simple Naira amount + days with auto naming & description)
  const [plans, setPlans] = useState<SubscriptionPlan[]>(() =>
    sortPlansLowestFirst(
      Array.isArray(initialCache?.plans) && initialCache.plans.length > 0
        ? initialCache.plans
        : PHANTOM_PRICING_PLANS
    )
  );
  const [editingPlanId, setEditingPlanId] = useState('');
  const [planPrice, setPlanPrice] = useState('');
  const [planDuration, setPlanDuration] = useState('');
  const [planActive, setPlanActive] = useState(true);
  const [savingPlan, setSavingPlan] = useState(false);
  const [showResetDefaults, setShowResetDefaults] = useState(false);
  const [resettingPlans, setResettingPlans] = useState(false);
  const [rulerStep, setRulerStep] = useState(() =>
    typeof initialCache?.rulerStep === 'number'
      ? clampPricingRulerStep(initialCache.rulerStep)
      : 0
  );
  const [rulerSyncState, setRulerSyncState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [rulerError, setRulerError] = useState<string | null>(null);
  const rulerSyncTimerRef = useRef<number | null>(null);
  const rulerSavedFadeRef = useRef<number | null>(null);

  const [bankForm, setBankForm] = useState<BankPaymentDetails>(() => ({
    ...EMPTY_BANK_DETAILS,
    ...(initialCache?.bankDetails || {}),
    whatsappSupportNumber:
      initialCache?.bankDetails?.whatsappSupportNumber?.trim() || OFFICIAL_SUPPORT_WHATSAPP,
  }));
  const [savingBank, setSavingBank] = useState(false);

  // Licences state (includes admin-only Unlimited / Lifetime option)
  const [licenses, setLicenses] = useState<LicenseCodeRecord[]>(
    () => initialCache?.licenses || []
  );
  const [licensePlanId, setLicensePlanId] = useState(() => {
    const resolved = sortPlansLowestFirst(
      Array.isArray(initialCache?.plans) && initialCache.plans.length > 0
        ? initialCache.plans
        : PHANTOM_PRICING_PLANS
    );
    return resolved[0]?.id || 'plan_1d';
  });
  const [licenseSaleType, setLicenseSaleType] = useState<'paid' | 'free'>('free');
  const [licenseDurationOverride, setLicenseDurationOverride] = useState('');
  const [generatingLicense, setGeneratingLicense] = useState(false);
  const [lastGeneratedCode, setLastGeneratedCode] = useState<string | null>(null);
  const [lastGeneratedLabel, setLastGeneratedLabel] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const [codeGenStatus, setCodeGenStatus] = useState<{
    allowed: boolean;
    reason: string | null;
    isAdmin: boolean;
    licenseActive: boolean;
  } | null>(() => initialCache?.codeGenStatus ?? null);

  // Audit & Suspension history state
  const [auditLogs, setAuditLogs] = useState<PaymentAuditEntry[]>(
    () => initialCache?.auditLogs || []
  );
  const [suspensionHistory, setSuspensionHistory] = useState<SuspensionHistoryEntry[]>(
    () => initialCache?.suspensionHistory || []
  );

  // Global notification broadcast state
  const [broadcasts, setBroadcasts] = useState<GlobalBroadcastItem[]>(
    () => (Array.isArray(initialCache?.broadcasts) ? initialCache.broadcasts : [])
  );
  const [broadcastTitle, setBroadcastTitle] = useState('');
  const [broadcastMessage, setBroadcastMessage] = useState('');
  const [broadcastSeverity, setBroadcastSeverity] = useState<'info' | 'important'>('important');
  const [broadcastLinkTab, setBroadcastLinkTab] = useState('');
  const [sendingBroadcast, setSendingBroadcast] = useState(false);
  const [metrics, setMetrics] = useState<AdminMetricsSnapshot | null>(
    () => initialCache?.metrics ?? null
  );
  const [cleanupPreview, setCleanupPreview] = useState<SafeCleanupPreview | null>(null);
  const [cleanupResult, setCleanupResult] = useState<SafeCleanupResult | null>(null);
  const [flushingStorage, setFlushingStorage] = useState(false);

  const applyCachedSnapshot = useCallback((snap: CachedAdminSnapshot) => {
    const resolvedPlans = sortPlansLowestFirst(
      Array.isArray(snap.plans) && snap.plans.length > 0 ? snap.plans : PHANTOM_PRICING_PLANS
    );
    setCounts(snap.counts);
    setPayments(snap.payments || []);
    setPaymentOrders(snap.paymentOrders || []);
    setSuspensionHistory(snap.suspensionHistory || []);
    setUsers(snap.users || []);
    setLicenses(snap.licenses || []);
    setAuditLogs(snap.auditLogs || []);
    setPlans(resolvedPlans);
    if (typeof snap.rulerStep === 'number') {
      setRulerStep(clampPricingRulerStep(snap.rulerStep));
    }
    setBankForm({
      ...EMPTY_BANK_DETAILS,
      ...(snap.bankDetails || {}),
      whatsappSupportNumber:
        snap.bankDetails?.whatsappSupportNumber?.trim() || OFFICIAL_SUPPORT_WHATSAPP,
    });
    if (snap.codeGenStatus) setCodeGenStatus(snap.codeGenStatus);
    if (Array.isArray(snap.broadcasts)) setBroadcasts(snap.broadcasts);
    if (snap.metrics) setMetrics(snap.metrics);
    setLicensePlanId((prev) => {
      if (prev === LIFETIME_PLAN_ID) return prev;
      if (prev && resolvedPlans.some((p) => p.id === prev)) return prev;
      return resolvedPlans[0]?.id || 'plan_1d';
    });
  }, []);

  const loadAdminData = useCallback(
    async (silent = false, options?: { onlyIfChanged?: boolean }) => {
      const cacheKey = currentUid || 'default';
      const cached = readCachedAdminSnapshot(cacheKey);
      if (cached && !silent) {
        applyCachedSnapshot(cached);
        setLoading(false);
      }

      if (options?.onlyIfChanged && cached) {
        try {
          const verRes = await authFetch('/api/admin/sync-version', { cache: 'no-store' });
          if (verRes.ok) {
            const verBody = (await verRes.json()) as { version?: number };
            if (typeof verBody.version === 'number' && verBody.version === cached.version) {
              return;
            }
          }
        } catch {
          // Keep showing cached data if version check fails
          return;
        }
      }

      if (silent || cached) setRefreshing(true);
      else setLoading(true);
      setError(null);

      try {
        const [
          verRes,
          overviewRes,
          plansRes,
          bankRes,
          codeGenRes,
          ordersRes,
          usersRes,
          broadcastsRes,
          metricsRes,
        ] = await Promise.all([
          authFetch('/api/admin/sync-version', { cache: 'no-store' }).catch(() => null),
          authFetch(silent ? '/api/admin/overview?force=1' : '/api/admin/overview', {
            cache: 'no-store',
          }),
          authFetch('/api/admin/plans', { cache: 'no-store' }).catch(() => null),
          authFetch('/api/subscriptions/payment-details', { cache: 'no-store' }).catch(() => null),
          authFetch('/api/licenses/can-generate', { cache: 'no-store' }).catch(() => null),
          authFetch(silent ? '/api/admin/payment-orders?force=1' : '/api/admin/payment-orders', {
            cache: 'no-store',
          }).catch(() => null),
          authFetch(silent ? '/api/admin/users?force=1' : '/api/admin/users', {
            cache: 'no-store',
          }).catch(() => null),
          authFetch('/api/admin/notifications/broadcasts', { cache: 'no-store' }).catch(() => null),
          authFetch('/api/admin/metrics', { cache: 'no-store' }).catch(() => null),
        ]);

        if (!overviewRes.ok) {
          const errBody = await overviewRes.json().catch(() => ({}));
          throw new Error(errBody.error || 'Administrator access required.');
        }

        const versionBody =
          verRes && verRes.ok ? ((await verRes.json()) as { version?: number }) : {};
        const overview = (await overviewRes.json()) as {
          counts: OverviewCounts;
          payments: PaymentSubmission[];
          licenses: LicenseCodeRecord[];
          auditLogs: PaymentAuditEntry[];
        };
        const plansData =
          plansRes && plansRes.ok
            ? ((await plansRes.json()) as { plans: SubscriptionPlan[]; rulerStep?: number })
            : { plans: cached?.plans ?? [] };
        const bankData =
          bankRes && bankRes.ok
            ? ((await bankRes.json()) as { details: BankPaymentDetails })
            : { details: cached?.bankDetails ?? EMPTY_BANK_DETAILS };
        const ordersData =
          ordersRes && ordersRes.ok
            ? ((await ordersRes.json()) as {
                paymentOrders?: PaymentOrder[];
                suspensionHistory?: SuspensionHistoryEntry[];
              })
            : {};
        const usersData =
          usersRes && usersRes.ok ? ((await usersRes.json()) as { users?: AdminUserRow[] }) : {};

        let nextCodeGenStatus = cached?.codeGenStatus ?? null;
        if (codeGenRes && codeGenRes.ok) {
          nextCodeGenStatus = (await codeGenRes.json()) as {
            allowed: boolean;
            reason: string | null;
            isAdmin: boolean;
            licenseActive: boolean;
          };
        }
        let nextBroadcasts = cached?.broadcasts ?? [];
        if (broadcastsRes && broadcastsRes.ok) {
          const bData = (await broadcastsRes.json()) as { broadcasts?: GlobalBroadcastItem[] };
          nextBroadcasts = Array.isArray(bData.broadcasts) ? bData.broadcasts : [];
        }
        let nextMetrics = cached?.metrics ?? null;
        if (metricsRes && metricsRes.ok) {
          nextMetrics = (await metricsRes.json()) as AdminMetricsSnapshot;
        }

        const snapshot: CachedAdminSnapshot = {
          version: typeof versionBody.version === 'number' ? versionBody.version : (cached?.version ?? 1),
          counts: overview.counts,
          payments: overview.payments || [],
          paymentOrders: ordersData.paymentOrders || [],
          suspensionHistory: ordersData.suspensionHistory || [],
          users: usersData.users || [],
          licenses: overview.licenses || [],
          auditLogs: overview.auditLogs || [],
          plans:
            Array.isArray(plansData.plans) && plansData.plans.length > 0
              ? plansData.plans
              : PHANTOM_PRICING_PLANS,
          rulerStep: typeof plansData.rulerStep === 'number' ? plansData.rulerStep : undefined,
          bankDetails: bankData.details || EMPTY_BANK_DETAILS,
          codeGenStatus: nextCodeGenStatus,
          broadcasts: nextBroadcasts,
          metrics: nextMetrics,
        };

        writeCachedAdminSnapshot(cacheKey, snapshot);
        applyCachedSnapshot(snapshot);
      } catch (err) {
        if (!cached) {
          setError(err instanceof Error ? err.message : 'Unable to load admin console.');
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [applyCachedSnapshot, authFetch, currentUid]
  );

  useEffect(() => {
    void loadAdminData(false);
    let debounceTimer: number | null = null;
    const triggerLiveRefresh = () => {
      if (debounceTimer !== null) window.clearTimeout(debounceTimer);
      debounceTimer = window.setTimeout(() => {
        void loadAdminData(true);
      }, 250);
    };
    const onLiveQueue = (event: Event) => {
      const payload = (
        event as CustomEvent<{
          users?: Array<{ uid: string; status: string }>;
        }>
      ).detail;
      if (!payload || !Array.isArray(payload.users) || payload.users.length === 0) return;
      const byUid = new Map<string, string>();
      for (const qUser of payload.users) {
        if (qUser && typeof qUser.uid === 'string' && typeof qUser.status === 'string') {
          byUid.set(qUser.uid, qUser.status);
        }
      }
      if (byUid.size === 0) return;
      setUsers((prev) => {
        let changed = false;
        const next = prev.map((u) => {
          const qStatus = byUid.get(u.uid);
          if (!qStatus) return u;
          let nextBotStatus: AdminUserRow['botStatus'] = u.botStatus;
          let nextSocketLive = u.socketLive;
          if (qStatus === 'connected') {
            nextBotStatus = 'connected';
            nextSocketLive = true;
          } else if (qStatus === 'connecting') {
            nextBotStatus = 'connecting';
            nextSocketLive = false;
          } else if (qStatus === 'logged_out') {
            nextBotStatus = 'revoked';
            nextSocketLive = false;
          } else if (qStatus === 'eliminated_never_linked') {
            nextBotStatus = 'no_session';
            nextSocketLive = false;
          } else if (
            qStatus === 'waiting' ||
            qStatus === 'paused' ||
            qStatus === 'needs_attention' ||
            qStatus === 'eliminated_no_license' ||
            qStatus === 'eliminated_suspended'
          ) {
            nextSocketLive = false;
            nextBotStatus = u.hasSavedSession
              ? 'offline'
              : u.botStatus === 'connected' || u.botStatus === 'connecting'
              ? 'offline'
              : u.botStatus;
          }
          if (nextBotStatus === u.botStatus && nextSocketLive === u.socketLive) return u;
          changed = true;
          return { ...u, botStatus: nextBotStatus, socketLive: nextSocketLive };
        });
        return changed ? next : prev;
      });
    };
    window.addEventListener('phantom:sync-admin', triggerLiveRefresh);
    window.addEventListener('phantom:sync-config', triggerLiveRefresh);
    window.addEventListener('phantom:connecting-queue', onLiveQueue);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        triggerLiveRefresh();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      if (debounceTimer !== null) window.clearTimeout(debounceTimer);
      window.removeEventListener('phantom:sync-admin', triggerLiveRefresh);
      window.removeEventListener('phantom:sync-config', triggerLiveRefresh);
      window.removeEventListener('phantom:connecting-queue', onLiveQueue);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [loadAdminData]);

  // Live preview of auto-generated Naira plan name, week/day breakdown, and description
  const autoPlanPreview = useMemo(() => {
    const numPrice = Number(planPrice);
    const numDays = Number(planDuration);
    if (
      !planPrice.trim() ||
      !planDuration.trim() ||
      !Number.isFinite(numPrice) ||
      numPrice <= 0 ||
      !Number.isInteger(numDays) ||
      numDays < 1 ||
      numDays > 3650
    ) {
      return null;
    }
    return autoGeneratePlanDetails(numPrice, numDays);
  }, [planDuration, planPrice]);

  // Always sync Code Generator strictly from the live Plans list (sorted lowest price first)
  // Private ∞ Unlimited (Lifetime) stays admin-only right in the selector.
  const licensePlanOptions = useMemo(() => {
    const source = plans.length > 0 ? plans : PHANTOM_PRICING_PLANS;
    return sortPlansLowestFirst(source.filter((p) => p.id !== LIFETIME_PLAN_ID));
  }, [plans]);

  const pendingOrdersCount = useMemo(
    () =>
      paymentOrders.filter((o) => o.status === 'pending').length +
      payments.filter((p) => p.status === 'pending').length,
    [paymentOrders, payments]
  );

  const connectedBotCount = useMemo(
    () => users.filter((u) => u.botStatus === 'connected').length,
    [users]
  );

  const isUserUnverified = (u: AdminUserRow): boolean =>
    u.emailVerified === false || (u.emailVerified === undefined && u.accountStatus === 'pending_verification');

  const getEffectiveSubStatus = (u: AdminUserRow): AdminUserRow['subscriptionStatus'] => {
    if (u.role === 'admin' || (Boolean(currentUid) && u.uid === currentUid)) return 'active';
    if (u.accountStatus === 'suspended' || u.subscriptionStatus === 'suspended') {
      return 'suspended';
    }
    if (u.isLifetime && u.subscriptionStatus === 'active') return 'active';
    if (
      !freeAccess?.active &&
      (u.subscriptionStatus === 'active' || u.subscriptionStatus === 'trial_active')
    ) {
      const expiryIso =
        u.subscriptionStatus === 'trial_active'
          ? u.trialExpiresAt || u.expiresAt
          : u.expiresAt;
      const expiryMs = expiryIso ? Date.parse(expiryIso) : NaN;
      if (Number.isFinite(expiryMs) && expiryMs <= Date.now()) {
        return u.subscriptionStatus === 'trial_active' ? 'trial_expired' : 'expired';
      }
    }
    return u.subscriptionStatus;
  };

  const isUserExpired = (u: AdminUserRow): boolean => {
    if (freeAccess?.active && u.accountStatus !== 'suspended') return false;
    const eff = getEffectiveSubStatus(u);
    return eff === 'expired' || eff === 'trial_expired';
  };

  const isUserActiveSub = (u: AdminUserRow): boolean => {
    if (u.accountStatus === 'suspended') return false;
    if (freeAccess?.active) return true;
    const eff = getEffectiveSubStatus(u);
    return eff === 'active' || eff === 'trial_active';
  };

  const isUserActiveNotConnected = (u: AdminUserRow): boolean =>
    isUserActiveSub(u) && u.botStatus !== 'connected';

  const userFilterCounts = useMemo(() => {
    let unverified = 0;
    let activeNotConnected = 0;
    let connected = 0;
    let active = 0;
    let expired = 0;
    let suspended = 0;
    for (const u of users) {
      if (isUserUnverified(u)) unverified += 1;
      if (isUserActiveNotConnected(u)) activeNotConnected += 1;
      if (u.botStatus === 'connected') connected += 1;
      if (isUserActiveSub(u)) active += 1;
      if (isUserExpired(u)) expired += 1;
      if (u.accountStatus === 'suspended') suspended += 1;
    }
    return {
      all: users.length,
      unverified,
      activeNotConnected,
      connected,
      active,
      expired,
      suspended,
    };
  }, [users, freeAccess?.active]);

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    return users.filter((u) => {
      if (userFilter === 'unverified' && !isUserUnverified(u)) return false;
      if (userFilter === 'active_not_connected' && !isUserActiveNotConnected(u)) return false;
      if (userFilter === 'connected' && u.botStatus !== 'connected') return false;
      if (userFilter === 'suspended' && u.accountStatus !== 'suspended') return false;
      if (userFilter === 'active' && !isUserActiveSub(u)) return false;
      if (userFilter === 'expired' && !isUserExpired(u)) return false;
      if (!q) return true;
      return (
        u.fullName.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.phoneNumberNormalized.toLowerCase().includes(q) ||
        u.uid.toLowerCase().includes(q)
      );
    });
  }, [users, userSearch, userFilter, freeAccess?.active]);

  const selectableUsersMap = useMemo(() => {
    const map = new Map<string, AdminUserRow>();
    for (const u of users) {
      if (u.phoneNumberNormalized && u.phoneNumberNormalized.replace(/\D/g, '').length >= 7) {
        map.set(u.uid, u);
      }
    }
    return map;
  }, [users]);

  const selectedUsersList = useMemo(() => {
    const list: AdminUserRow[] = [];
    for (const uid of selectedUserUids) {
      const row = selectableUsersMap.get(uid);
      if (row) list.push(row);
    }
    return list;
  }, [selectedUserUids, selectableUsersMap]);

  const toggleSelectUser = (u: AdminUserRow) => {
    if (!selectableUsersMap.has(u.uid)) return;
    setSelectedUserUids((prev) => {
      const next = new Set(prev);
      if (next.has(u.uid)) next.delete(u.uid);
      else next.add(u.uid);
      return next;
    });
  };

  const selectUsersByPredicate = (predicate: (u: AdminUserRow) => boolean, source = users) => {
    const next = new Set<string>();
    for (const u of source) {
      if (selectableUsersMap.has(u.uid) && predicate(u)) {
        next.add(u.uid);
      }
    }
    setSelectedUserUids(next);
  };

  const openComposeModal = useCallback(
    async (recipients: AdminUserRow[], defaultTemplate?: string) => {
      const valid = recipients.filter(
        (u) => u.phoneNumberNormalized && u.phoneNumberNormalized.replace(/\D/g, '').length >= 7
      );
      if (valid.length === 0) {
        setNotice({
          tone: 'error',
          text: 'Selected user(s) do not have a valid phone number saved.',
        });
        return;
      }
      setComposeError(null);
      setComposeRecipients(valid);
      if (defaultTemplate !== undefined) setComposeMessage(defaultTemplate);
      try {
        const res = await authFetch('/api/admin/whatsapp-broadcast/active', { cache: 'no-store' });
        if (res.ok) {
          const data = (await res.json()) as { adminBotConnected?: boolean };
          setAdminBotConnected(Boolean(data.adminBotConnected));
        }
      } catch {
        setAdminBotConnected(null);
      }
    },
    [authFetch]
  );

  const handleSendWhatsappBroadcast = async () => {
    if (!composeRecipients || composeRecipients.length === 0) return;
    const cleanMsg = composeMessage.trim();
    if (!cleanMsg) {
      setComposeError('Please type a message before sending.');
      return;
    }
    setSendingWaBroadcast(true);
    setComposeError(null);
    try {
      const res = await authFetch('/api/admin/whatsapp-broadcast', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: cleanMsg,
          recipients: composeRecipients.map((u) => ({
            uid: u.uid,
            name: u.fullName,
            email: u.email,
            phone: u.phoneNumberNormalized,
          })),
        }),
      });
      const data = (await res.json()) as { error?: string; job?: { total: number } };
      if (!res.ok) {
        setComposeError(data.error || 'Could not start WhatsApp broadcast.');
        return;
      }
      setComposeRecipients(null);
      setComposeMessage('');
      setSelectedUserUids(new Set());
      window.dispatchEvent(new Event('phantom:broadcast-started'));
      setNotice({
        tone: 'ok',
        text: `Sending WhatsApp message to ${data.job?.total ?? composeRecipients.length} user(s) in the background. Live progress is shown at the top of the screen.`,
      });
    } catch {
      setComposeError('Network error while starting WhatsApp broadcast.');
    } finally {
      setSendingWaBroadcast(false);
    }
  };

  const handleGrantTime = async (
    uid: string,
    opts: { days?: number; lifetime?: boolean; note?: string }
  ) => {
    setBusyUserUid(uid);
    setNotice(null);
    try {
      const res = await authFetch(`/api/admin/users/${encodeURIComponent(uid)}/add-time`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(opts),
      });
      const data = await res.json();
      if (!res.ok) {
        setNotice({ tone: 'error', text: data.error || 'Could not update user licence time.' });
        return;
      }
      setCustomTimeUid(null);
      setCustomNoteInput('');
      setUsers((prev) =>
        prev.map((u) =>
          u.uid === uid
            ? {
                ...u,
                subscriptionStatus: data.status || 'active',
                isLifetime: Boolean(data.isLifetime ?? opts.lifetime),
                expiresAt: data.expiresAtIso ?? u.expiresAt,
                planName: data.planName ?? u.planName,
              }
            : u
        )
      );
      setNotice({
        tone: 'ok',
        text: opts.lifetime
          ? '∞ Lifetime access granted and synced immediately.'
          : `+${opts.days} day${opts.days === 1 ? '' : 's'} added — expires ${formatDateTime(
              data.expiresAtIso ?? null
            )}.`,
      });
      void loadAdminData(true);
    } catch {
      setNotice({ tone: 'error', text: 'Network error while updating user licence.' });
    } finally {
      setBusyUserUid(null);
    }
  };

  const handleSuspendUser = async (uid: string) => {
    setBusyUserUid(uid);
    setNotice(null);
    try {
      const reason = suspendReasonInput.trim();
      const res = await authFetch(`/api/admin/users/${encodeURIComponent(uid)}/suspend`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ note: reason, reason }),
      });
      const data = await res.json();
      if (!res.ok) {
        setNotice({ tone: 'error', text: data.error || 'Could not suspend account.' });
        return;
      }
      setSuspendTargetUid(null);
      setSuspendReasonInput('');
      setUsers((prev) =>
        prev.map((u) =>
          u.uid === uid
            ? {
                ...u,
                accountStatus: 'suspended',
                suspensionReason: reason || u.suspensionReason,
                botStatus: u.botStatus === 'connected' ? 'offline' : u.botStatus,
              }
            : u
        )
      );
      setNotice({
        tone: 'ok',
        text: 'Account suspended and bot socket paused (credentials preserved).',
      });
      void loadAdminData(true);
    } catch {
      setNotice({ tone: 'error', text: 'Network error while suspending account.' });
    } finally {
      setBusyUserUid(null);
    }
  };

  const handleReinstateUser = async (uid: string) => {
    setBusyUserUid(uid);
    setNotice(null);
    try {
      const res = await authFetch(`/api/admin/users/${encodeURIComponent(uid)}/reinstate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ note: 'Reinstated by admin' }),
      });
      const data = await res.json();
      if (!res.ok) {
        setNotice({ tone: 'error', text: data.error || 'Could not reinstate account.' });
        return;
      }
      setUsers((prev) =>
        prev.map((u) =>
          u.uid === uid
            ? {
                ...u,
                accountStatus: 'active',
                suspensionReason: null,
                subscriptionStatus: data.restoredStatus || u.subscriptionStatus,
              }
            : u
        )
      );
      setNotice({ tone: 'ok', text: 'Account reinstated successfully.' });
      void loadAdminData(true);
    } catch {
      setNotice({ tone: 'error', text: 'Network error while reinstating account.' });
    } finally {
      setBusyUserUid(null);
    }
  };

  const handleChangeUserPhone = async (uid: string) => {
    const country = ALL_COUNTRIES.find((c) => c.iso === editPhoneCountryIso) || ALL_COUNTRIES[0];
    const preview = normalizePhoneToE164(editPhoneInput, country.dialCode);
    if (!preview.valid) {
      setNotice({ tone: 'error', text: preview.error });
      return;
    }
    setBusyUserUid(uid);
    setNotice(null);
    try {
      const res = await authFetch(`/api/admin/users/${encodeURIComponent(uid)}/phone`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phoneNumber: editPhoneInput,
          countryDialCode: country.dialCode,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setNotice({
          tone: 'error',
          text: data.error || 'Could not update customer phone number.',
        });
        return;
      }
      setEditPhoneUid(null);
      setEditPhoneInput('');
      setUsers((prev) =>
        prev.map((u) =>
          u.uid === uid
            ? { ...u, phoneNumberNormalized: data.phoneNumberNormalized || u.phoneNumberNormalized }
            : u
        )
      );
      setNotice({
        tone: 'ok',
        text: `Phone number updated to ${data.phoneNumberNormalized}.`,
      });
      void loadAdminData(true);
    } catch {
      setNotice({ tone: 'error', text: 'Network error while updating phone number.' });
    } finally {
      setBusyUserUid(null);
    }
  };

  const handleRevokeUserLicenses = async (uid: string) => {
    setBusyUserUid(uid);
    setNotice(null);
    try {
      const res = await authFetch(
        `/api/admin/users/${encodeURIComponent(uid)}/revoke-licenses`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ note: 'All licences removed by admin' }),
        }
      );
      const data = await res.json();
      if (!res.ok) {
        setNotice({ tone: 'error', text: data.error || 'Could not remove licences.' });
        return;
      }
      setRevokeLicenseUid(null);
      setUsers((prev) =>
        prev.map((u) =>
          u.uid === uid
            ? {
                ...u,
                subscriptionStatus: 'none',
                planName: null,
                isLifetime: false,
                expiresAt: null,
                trialExpiresAt: null,
                botStatus: u.botStatus === 'connected' ? 'offline' : u.botStatus,
              }
            : u
        )
      );
      setNotice({
        tone: 'ok',
        text: `All licences removed (reset to zero). Codes revoked: ${data.revokedCodes ?? 0}.`,
      });
      void loadAdminData(true);
    } catch {
      setNotice({ tone: 'error', text: 'Network error while removing licences.' });
    } finally {
      setBusyUserUid(null);
    }
  };

  const handleDeleteUser = async (uid: string) => {
    setBusyUserUid(uid);
    setNotice(null);
    try {
      const res = await authFetch(`/api/admin/users/${encodeURIComponent(uid)}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirm: 'DELETE_USER' }),
      });
      const data = await res.json();
      if (!res.ok) {
        setNotice({ tone: 'error', text: data.error || 'Could not delete account.' });
        return;
      }
      setDeleteUserUid(null);
      setUsers((prev) => prev.filter((u) => u.uid !== uid));
      if (data.authDeleteWarning) {
        setNotice({ tone: 'error', text: data.authDeleteWarning });
      } else {
        setNotice({
          tone: 'ok',
          text: `Deleted profile, released phone (${data.releasedPhone || 'none'}), removed ${data.deletedLicenses ?? 0} licence(s), and erased all affiliate data/withdrawals${data.authDeleted ? ' (including account login)' : ''}.`,
        });
      }
      void loadAdminData(true);
    } catch {
      setNotice({ tone: 'error', text: 'Network error while deleting account.' });
    } finally {
      setBusyUserUid(null);
    }
  };

  const handleReviewOrder = async (orderId: string, decision: 'approve' | 'reject') => {
    setProcessingId(`order:${orderId}`);
    setNotice(null);
    try {
      const note = reviewNotes[orderId] || '';
      const res = await authFetch(
        `/api/admin/payment-orders/${encodeURIComponent(orderId)}/${decision}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(decision === 'reject' ? { rejectionReason: note, note } : { note }),
        }
      );
      const data = await res.json();
      if (!res.ok) {
        setNotice({ tone: 'error', text: data.error || `Failed to ${decision} order.` });
        return;
      }
      setPaymentOrders((prev) =>
        prev.map((o) =>
          o.id === orderId ? { ...o, status: decision === 'approve' ? 'approved' : 'rejected' } : o
        )
      );
      setNotice({
        tone: 'ok',
        text:
          decision === 'approve'
            ? data.isLifetime
              ? 'Order approved (existing ∞ Lifetime access preserved).'
              : `Order approved — licence active until ${formatDateTime(data.expiresAtIso)}.`
            : 'Order marked as rejected.',
      });
      void loadAdminData(true);
    } catch {
      setNotice({ tone: 'error', text: 'Network error while reviewing order.' });
    } finally {
      setProcessingId(null);
    }
  };

  const handleReviewLegacyPayment = async (
    paymentId: string,
    decision: 'approve' | 'reject'
  ) => {
    setProcessingId(`pay:${paymentId}`);
    setNotice(null);
    try {
      const res = await authFetch(
        `/api/admin/payments/${encodeURIComponent(paymentId)}/${decision}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ note: reviewNotes[paymentId] || '' }),
        }
      );
      const data = await res.json();
      if (!res.ok) {
        setNotice({ tone: 'error', text: data.error || `Failed to ${decision} payment.` });
        return;
      }
      setPayments((prev) =>
        prev.map((p) =>
          p.id === paymentId ? { ...p, status: decision === 'approve' ? 'approved' : 'rejected' } : p
        )
      );
      setNotice({
        tone: 'ok',
        text:
          decision === 'approve'
            ? `Payment approved — active until ${formatDateTime(data.expiresAtIso)}.`
            : 'Payment marked as rejected.',
      });
      void loadAdminData(true);
    } catch {
      setNotice({ tone: 'error', text: 'Network error while updating payment.' });
    } finally {
      setProcessingId(null);
    }
  };

  const handleEditPlan = (plan: SubscriptionPlan) => {
    setEditingPlanId(plan.id);
    setPlanPrice(plan.price !== null ? String(Math.round(plan.price)) : '');
    setPlanDuration(String(plan.durationDays));
    setPlanActive(plan.active);
  };

  const handleResetPlanForm = () => {
    setEditingPlanId('');
    setPlanPrice('');
    setPlanDuration('');
    setPlanActive(true);
  };

  const handleSavePlan = async (event: React.FormEvent) => {
    event.preventDefault();
    const numericPrice = Number(planPrice.trim());
    const numericDays = Number(planDuration.trim());
    if (!Number.isFinite(numericPrice) || numericPrice <= 0) {
      setNotice({ tone: 'error', text: 'Enter the amount in Naira using numbers only.' });
      return;
    }
    if (!Number.isInteger(numericDays) || numericDays < 1 || numericDays > 3650) {
      setNotice({ tone: 'error', text: 'Enter days as a whole number between 1 and 3650.' });
      return;
    }
    const auto = autoGeneratePlanDetails(numericPrice, numericDays);

    setSavingPlan(true);
    setNotice(null);
    try {
      const payload: Record<string, unknown> = {
        price: Math.round(numericPrice),
        currency: 'NGN',
        durationDays: numericDays,
        name: auto.name,
        description: auto.description,
        features: auto.features,
        active: planActive,
        sortOrder: Math.round(numericPrice),
      };
      if (editingPlanId.trim()) {
        payload.id = editingPlanId.trim();
      }
      const res = await authFetch('/api/admin/plans', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        setNotice({ tone: 'error', text: data.error || 'Could not save plan.' });
        return;
      }
      setNotice({
        tone: 'ok',
        text: `Saved ${data.plan.name} — ₦${Number(data.plan.price).toLocaleString('en-US')} for ${formatDurationBreakdown(data.plan.durationDays)}.`,
      });
      handleResetPlanForm();
      await loadAdminData(true);
    } catch {
      setNotice({ tone: 'error', text: 'Network error while saving plan.' });
    } finally {
      setSavingPlan(false);
    }
  };

  const handleResetPlansToDefault = async () => {
    setResettingPlans(true);
    setNotice(null);
    try {
      const res = await authFetch('/api/admin/plans/reset', {
        method: 'POST',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotice({ tone: 'error', text: data.error || 'Could not reset prices to default.' });
        return;
      }
      setShowResetDefaults(false);
      handleResetPlanForm();
      setRulerStep(0);
      setRulerSyncState('idle');
      setRulerError(null);
      if (Array.isArray(data.plans) && data.plans.length > 0) {
        setPlans(sortPlansLowestFirst(data.plans));
      }
      setNotice({
        tone: 'ok',
        text: `All prices have been reset to the ${PHANTOM_PRICING_PLANS.length} default PHANTOM tiers (ruler back to 0 / ×1.0) and published to customers.`,
      });
      await loadAdminData(true);
    } catch {
      setNotice({ tone: 'error', text: 'Network error while resetting prices.' });
    } finally {
      setResettingPlans(false);
    }
  };

  useEffect(() => {
    return () => {
      if (rulerSyncTimerRef.current !== null) window.clearTimeout(rulerSyncTimerRef.current);
      if (rulerSavedFadeRef.current !== null) window.clearTimeout(rulerSavedFadeRef.current);
    };
  }, []);

  const syncRulerToServer = useCallback(
    async (stepValue: number) => {
      setRulerSyncState('saving');
      setRulerError(null);
      try {
        const res = await authFetch('/api/admin/plans/ruler', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ step: stepValue }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setRulerSyncState('error');
          setRulerError(data.error || 'Could not sync price ruler.');
          return;
        }
        if (Array.isArray(data.plans)) {
          setPlans(sortPlansLowestFirst(data.plans));
        }
        setRulerStep(clampPricingRulerStep(Number(data.step ?? stepValue)));
        setRulerSyncState('saved');
        if (rulerSavedFadeRef.current !== null) window.clearTimeout(rulerSavedFadeRef.current);
        rulerSavedFadeRef.current = window.setTimeout(() => {
          setRulerSyncState((curr) => (curr === 'saved' ? 'idle' : curr));
        }, 2600);
      } catch {
        setRulerSyncState('error');
        setRulerError('Network error while syncing ruler.');
      }
    },
    [authFetch]
  );

  const handleRulerStepChange = useCallback(
    (rawNext: number, immediate = false) => {
      const nextStep = clampPricingRulerStep(rawNext);
      setRulerStep(nextStep);
      setRulerSyncState('saving');
      setRulerError(null);
      // Instant live preview computed cleanly from each plan's basePrice (zero compounding drift)
      setPlans((prev) =>
        sortPlansLowestFirst(
          prev.map((p) => {
            const base =
              typeof p.basePrice === 'number' && p.basePrice > 0
                ? p.basePrice
                : typeof p.price === 'number' && p.price > 0
                ? p.price
                : 0;
            if (base <= 0) return p;
            const scaled = applyPricingRulerToPrice(base, nextStep);
            const auto = autoGeneratePlanDetails(scaled, p.durationDays);
            return {
              ...p,
              basePrice: base,
              price: scaled,
              sortOrder: scaled,
              description: auto.description,
            };
          })
        )
      );
      if (rulerSyncTimerRef.current !== null) {
        window.clearTimeout(rulerSyncTimerRef.current);
        rulerSyncTimerRef.current = null;
      }
      if (immediate) {
        void syncRulerToServer(nextStep);
      } else {
        rulerSyncTimerRef.current = window.setTimeout(() => {
          rulerSyncTimerRef.current = null;
          void syncRulerToServer(nextStep);
        }, 380);
      }
    },
    [syncRulerToServer]
  );

  const rulerMultiplier = getPricingRulerMultiplier(rulerStep);

  const handleSaveBank = async (event: React.FormEvent) => {
    event.preventDefault();
    setSavingBank(true);
    setNotice(null);
    try {
      const res = await authFetch('/api/admin/payment-details', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(bankForm),
      });
      const data = await res.json();
      if (!res.ok) {
        setNotice({ tone: 'error', text: data.error || 'Could not save bank details.' });
        return;
      }
      setBankForm(data.details as BankPaymentDetails);
      setNotice({ tone: 'ok', text: 'Official receiving account & WhatsApp number saved.' });
    } catch {
      setNotice({ tone: 'error', text: 'Network error while saving bank details.' });
    } finally {
      setSavingBank(false);
    }
  };

  const handleGenerateLicense = async (event: React.FormEvent) => {
    event.preventDefault();
    setGeneratingLicense(true);
    setNotice(null);
    setLastGeneratedCode(null);
    setLastGeneratedLabel(null);
    try {
      const isPaidSale = licenseSaleType === 'paid';
      const isLifetime = !isPaidSale && licensePlanId === LIFETIME_PLAN_ID;
      const body: {
        planId: string;
        customDurationDays?: number;
        isLifetime?: boolean;
        saleType: 'paid' | 'free';
      } = {
        planId: licensePlanId,
        isLifetime,
        saleType: isPaidSale ? 'paid' : 'free',
      };
      if (!isPaidSale && !isLifetime && licenseDurationOverride.trim()) {
        body.customDurationDays = Number(licenseDurationOverride);
      }
      const res = await authFetch('/api/admin/licenses', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) {
        if (res.status === 403) {
          setCodeGenStatus((prev) => ({
            allowed: false,
            reason: data.error || 'Code generation is currently unavailable.',
            isAdmin: prev?.isAdmin ?? false,
            licenseActive: false,
          }));
        }
        setNotice({ tone: 'error', text: data.error || 'Could not generate licence code.' });
        return;
      }
      setLastGeneratedCode(data.plainCode as string);
      setLastGeneratedLabel(
        isLifetime
          ? '∞ Unlimited (Lifetime) · FREE'
          : `${
              data.record?.planName ||
              licensePlanOptions.find((p) => p.id === licensePlanId)?.name ||
              licensePlanId
            } · ${isPaidSale ? 'PAID' : 'FREE'}`
      );
      setLicenseDurationOverride('');
      setNotice({
        tone: 'ok',
        text: isLifetime
          ? '∞ Unlimited (Lifetime) FREE code generated. Copy it now — shown once.'
          : isPaidSale
          ? 'Single-use PAID licence generated (PHM-). Copy it now — only the SHA-256 hash is stored.'
          : 'Single-use FREE licence generated (FREE-). Copy it now — only the SHA-256 hash is stored.',
      });
      await loadAdminData(true);
    } catch {
      setNotice({ tone: 'error', text: 'Network error while generating licence code.' });
    } finally {
      setGeneratingLicense(false);
    }
  };

  const handleRevokeLicense = async (codeHash: string) => {
    setNotice(null);
    try {
      const res = await authFetch(
        `/api/admin/licenses/${encodeURIComponent(codeHash)}/revoke`,
        { method: 'POST' }
      );
      const data = await res.json();
      if (!res.ok) {
        setNotice({ tone: 'error', text: data.error || 'Could not revoke licence code.' });
        return;
      }
      setLicenses((prev) =>
        prev.map((l) => (l.id === codeHash ? { ...l, status: 'revoked' } : l))
      );
      setNotice({
        tone: 'ok',
        text: data.resetSubscription
          ? 'Licence revoked and user access reset.'
          : 'Licence code revoked.',
      });
      void loadAdminData(true);
    } catch {
      setNotice({ tone: 'error', text: 'Network error while revoking licence code.' });
    }
  };

  const handleDeleteLicense = async (codeHash: string) => {
    setNotice(null);
    try {
      const res = await authFetch(
        `/api/admin/licenses/${encodeURIComponent(codeHash)}`,
        { method: 'DELETE' }
      );
      const data = await res.json();
      if (!res.ok) {
        setNotice({ tone: 'error', text: data.error || 'Could not delete licence code.' });
        return;
      }
      setLicenses((prev) => prev.filter((l) => l.id !== codeHash));
      setNotice({ tone: 'ok', text: 'Licence record deleted.' });
      void loadAdminData(true);
    } catch {
      setNotice({ tone: 'error', text: 'Network error while deleting licence code.' });
    }
  };

  const handleCopyLicense = async () => {
    if (!lastGeneratedCode) return;
    try {
      await navigator.clipboard.writeText(lastGeneratedCode);
      setCopiedCode(true);
      window.setTimeout(() => setCopiedCode(false), 2000);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleSendBroadcast = async (event: React.FormEvent) => {
    event.preventDefault();
    if (broadcastTitle.trim().length < 2 || broadcastMessage.trim().length < 2) {
      setNotice({ tone: 'error', text: 'Enter both a title and message for the broadcast.' });
      return;
    }
    setSendingBroadcast(true);
    setNotice(null);
    try {
      const res = await authFetch('/api/admin/notifications/broadcast', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: broadcastTitle.trim(),
          message: broadcastMessage.trim(),
          severity: broadcastSeverity,
          linkTab: broadcastLinkTab || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setNotice({ tone: 'error', text: data.error || 'Could not send global notification.' });
        return;
      }
      setBroadcastTitle('');
      setBroadcastMessage('');
      setBroadcastLinkTab('');
      setNotice({
        tone: 'ok',
        text: 'Global notification sent to every user.',
      });
      await loadAdminData(true);
    } catch {
      setNotice({ tone: 'error', text: 'Network error while sending global notification.' });
    } finally {
      setSendingBroadcast(false);
    }
  };

  const visibleOrders =
    orderFilter === 'pending' ? paymentOrders.filter((o) => o.status === 'pending') : paymentOrders;
  const visibleLegacyPayments =
    orderFilter === 'pending' ? payments.filter((p) => p.status === 'pending') : payments;

  if (loading) {
    return (
      <div className="rounded-2xl bg-[#12121A] border border-zinc-800/80 p-6 animate-pulse space-y-4">
        <div className="h-5 w-48 rounded bg-zinc-800" />
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-20 rounded-xl bg-[#181824]" />
          ))}
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-2xl bg-rose-500/10 border border-rose-500/30 p-6 flex items-start gap-3">
        <AlertCircle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
        <div className="space-y-1">
          <h2 className="text-sm font-bold text-rose-200">Admin Console Unavailable</h2>
          <p className="text-xs text-rose-100/85 leading-relaxed">{error}</p>
        </div>
      </div>
    );
  }

  const isLifetimeSelected = licenseSaleType === 'free' && licensePlanId === LIFETIME_PLAN_ID;
  const selectedLicensePlan =
    licensePlanOptions.find((p) => p.id === licensePlanId) || licensePlanOptions[0] || null;
  const selectedLicensePricing = selectedLicensePlan
    ? computeSeasonalPrice(
        typeof selectedLicensePlan.price === 'number' ? selectedLicensePlan.price : 0,
        season.enabled,
        season.activeUpdate
      )
    : null;

  return (
    <div className="space-y-6 phantom-view-enter" data-testid="admin-panel-view">
      {/* Header */}
      <div className="sticky top-14 lg:top-16 z-20 w-full max-w-full min-w-0 pt-2 pb-2 bg-[#09090F]/95 backdrop-blur-md border-b border-white/[0.06] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-[#8B5CF6]/15 border border-[#8B5CF6]/35 flex items-center justify-center shrink-0">
            <ShieldCheck className="w-5 h-5 text-[#A78BFA]" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-lg sm:text-2xl font-bold text-white tracking-tight">
                Admin Hub
              </h1>
              <PageRefChip tab="admin" refTag="admin_page" label="Link" className="!min-h-[26px] !py-0.5 !px-2 !text-[10px]" />
            </div>
            <p className="text-xs text-zinc-400 mt-0.5 leading-snug">
              Customers, money, video guides, promos, and system health — all in one place.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void loadAdminData(true)}
          disabled={refreshing}
          className="self-start sm:self-auto inline-flex items-center gap-2 min-h-[38px] px-3.5 py-1.5 rounded-xl bg-[#181824] hover:bg-[#202030] border border-zinc-700/80 text-xs font-medium text-zinc-200 shrink-0"
        >
          <RefreshCw
            className={`w-3.5 h-3.5 text-[#A78BFA] ${refreshing ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          {refreshing ? 'Refreshing...' : 'Refresh'}
        </button>
      </div>

      {/* Clickable KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {(
          [
            {
              label: 'Registered Users',
              value: users.length,
              tone: 'text-white',
              target: 'users' as AdminSectionTab,
            },
            {
              label: 'Connected Bots',
              value: connectedBotCount,
              tone: 'text-emerald-400',
              target: 'connecting' as AdminSectionTab,
            },
            {
              label: 'Pending Orders',
              value: pendingOrdersCount,
              tone: 'text-amber-300',
              target: 'orders' as AdminSectionTab,
            },
            {
              label: 'Unused Licences',
              value: counts.unusedLicenses,
              tone: 'text-[#C4B5FD]',
              target: 'licenses' as AdminSectionTab,
            },
          ] as const
        ).map((kpi) => (
          <button
            key={kpi.label}
            type="button"
            onClick={() => setSection(kpi.target)}
            className={`text-left rounded-2xl bg-[#12121A] hover:bg-[#19142B] border p-3 sm:p-4 min-w-0 transition-colors cursor-pointer ${
              section === kpi.target
                ? 'border-[#8B5CF6]/55'
                : 'border-zinc-800/85 hover:border-[#8B5CF6]/35'
            }`}
          >
            <p className="text-[11px] font-medium text-zinc-400 truncate">{kpi.label}</p>
            <p className={`text-xl sm:text-2xl font-bold mt-1 tabular-nums ${kpi.tone}`}>
              {kpi.value}
            </p>
          </button>
        ))}
      </div>

      {notice && notice.tone === 'ok' && (
        <div className="rounded-xl p-3.5 flex items-start gap-2.5 text-xs border bg-emerald-500/10 border-emerald-500/30 text-emerald-200">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{notice.text}</span>
        </div>
      )}

      {/* 4 Clear Admin Hub Groups + Sub-Tabs */}
      <div className="space-y-2 rounded-2xl bg-[#0D0D14]/95 border border-zinc-800/85 p-2">
        <div
          role="tablist"
          aria-label="Admin sections"
          className="grid grid-cols-2 sm:grid-cols-4 gap-1.5"
        >
          {ADMIN_GROUPS.map((group) => {
            const activeGroup = getAdminGroupForSection(section) === group.id;
            const showPendingDot = group.id === 'money' && pendingOrdersCount > 0;
            return (
              <button
                key={group.id}
                type="button"
                role="tab"
                aria-selected={activeGroup}
                data-testid={`admin-group-${group.id}`}
                onClick={() => setSection(group.defaultTab)}
                className={`min-h-[40px] px-3 py-1.5 rounded-xl text-xs sm:text-[13px] font-semibold transition-colors flex items-center justify-center gap-2 cursor-pointer ${
                  activeGroup
                    ? 'bg-[#8B5CF6] text-white'
                    : 'bg-[#141420] text-zinc-300 hover:text-white hover:bg-[#1C1C2B]'
                }`}
              >
                <span className="truncate">{group.label}</span>
                {showPendingDot && (
                  <span
                    className={`min-w-[18px] h-[18px] px-1 rounded-full text-[10px] font-bold flex items-center justify-center tabular-nums ${
                      activeGroup
                        ? 'bg-white text-[#6D28D9]'
                        : 'bg-amber-500 text-zinc-950'
                    }`}
                  >
                    {pendingOrdersCount}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pt-1 border-t border-zinc-800/75">
          {ADMIN_GROUPS.find((g) => g.id === getAdminGroupForSection(section))?.tabs.map(
            (tabId) => {
              const labelMap: Record<AdminSectionTab, string> = {
                users: `Users (${users.length})`,
                connecting: 'Live Queue',
                company: 'Recovery Hub',
                orders: `Orders (${pendingOrdersCount})`,
                licenses: 'Licences',
                plans: 'Plans & Bank',
                affiliates: 'Affiliates',
                videos: 'Video Guides',
                notify: 'Broadcast',
                promo: 'Promo & Season',
                system: 'Health & Storage',
                audit: 'Audit Log',
              };
              const active = section === tabId;
              return (
                <button
                  key={tabId}
                  type="button"
                  data-testid={`admin-subtab-${tabId}`}
                  onClick={() => setSection(tabId)}
                  className={`shrink-0 min-h-[36px] px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                    active
                      ? 'bg-[#8B5CF6]/22 text-white border border-[#8B5CF6]/55'
                      : 'text-zinc-400 hover:text-zinc-100 hover:bg-[#181824] border border-transparent'
                  }`}
                >
                  {labelMap[tabId]}
                </button>
              );
            }
          )}
        </div>
      </div>

      {/* PROMO & SEASON TAB */}
      {section === 'promo' && (
      <div className="space-y-4">
      {/* Central Seasonal Update Toggle */}
      <section
        data-testid="admin-season-update-card"
        className="rounded-2xl bg-[#12121A] border border-[#8B5CF6]/35 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
      >
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-[#8B5CF6]/15 border border-[#8B5CF6]/35 flex items-center justify-center shrink-0">
            <Sparkles className="w-5 h-5 text-[#A78BFA]" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm sm:text-base font-semibold text-white">
                Seasonal Update: {season.activeUpdate.name}
              </h2>
              <span
                className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-md border ${
                  season.enabled
                    ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-300'
                    : 'bg-zinc-800 border-zinc-700 text-zinc-400'
                }`}
              >
                {season.enabled ? 'Live' : 'Off'}
              </span>
            </div>
            <p className="text-xs text-zinc-400 mt-0.5 leading-relaxed">
              {season.enabled
                ? `Active theme and ${season.activeUpdate.discountPercent}% seasonal promo are live everywhere. Your saved base plan prices stay untouched.`
                : 'Turn ON to apply the active seasonal theme, festive effects, and promo discount across the site.'}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2.5 shrink-0 flex-wrap justify-end">
          {onPreviewNewYearReveal && season.activeUpdate.style === 'newyear' && (
            <button
              type="button"
              data-testid="admin-test-newyear-reveal-btn"
              onClick={onPreviewNewYearReveal}
              className="min-h-[36px] px-3.5 rounded-xl bg-amber-400/15 hover:bg-amber-400/25 border border-amber-300/40 text-amber-200 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap inline-flex items-center gap-1.5"
            >
              <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
              Test 2027 Animation
            </button>
          )}
          <ToggleSwitch
            checked={season.enabled}
            disabled={togglingSeason}
            label="Seasonal Update"
            testId="admin-season-update-toggle"
            onChange={(next) => void handleToggleSeason(next)}
          />
        </div>
      </section>

      {/* Global Free Access Switch (with 3-step AI wizard & exact licence pause) */}
      <section
        data-testid="admin-free-access-card"
        className={`rounded-2xl bg-[#12121A] border p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
          freeAccess?.active ? 'border-emerald-400/50' : 'border-zinc-800/90'
        }`}
      >
        <div className="flex items-start gap-3 min-w-0">
          <div
            className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${
              freeAccess?.active
                ? 'bg-emerald-500/20 border-emerald-400/45'
                : 'bg-zinc-800/80 border-zinc-700/80'
            }`}
          >
            <Sparkles
              className={`w-5 h-5 ${freeAccess?.active ? 'text-emerald-300' : 'text-zinc-400'}`}
              aria-hidden="true"
            />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm sm:text-base font-semibold text-white">
                Global Free Access
              </h2>
              <span
                className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-md border ${
                  freeAccess?.active
                    ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-300'
                    : 'bg-zinc-800 border-zinc-700 text-zinc-400'
                }`}
              >
                {freeAccess?.active ? 'LIVE FOR EVERYONE' : 'Off'}
              </span>
            </div>
            <p className="text-xs text-zinc-400 mt-0.5 leading-relaxed">
              {freeAccess?.active
                ? `${freeAccess.title || 'Free Access'}: "${freeAccess.message || ''}" — Active paid & trial licences are paused to the exact second until you switch this OFF.`
                : 'Give every non-suspended user free access for any celebration. Turning ON opens the 3-step AI wizard and freezes active/new/renewed plans until you turn it OFF.'}
            </p>
          </div>
        </div>
        <ToggleSwitch
          checked={Boolean(freeAccess?.active)}
          disabled={deactivatingFreeAccess}
          label="Global Free Access"
          testId="admin-free-access-toggle"
          onChange={(next) => {
            if (next) {
              setFreeAccessWizardOpen(true);
            } else {
              setConfirmDeactivateFreeAccessOpen(true);
            }
          }}
        />
      </section>

      {/* Auto Schedule Timeline (Africa/Lagos · WAT) */}
      <FreeAccessSchedulePanel
        freeAccess={freeAccess}
        authFetch={authFetch}
        onUpdated={(adminStatus) =>
          setFreeAccess((prev) => ({
            ...adminStatus,
            adminBotConnected: prev?.adminBotConnected,
          }))
        }
        onNotice={setNotice}
      />
      </div>
      )}

      <FreeAccessWizardModal
        open={freeAccessWizardOpen}
        adminBotConnected={Boolean(adminBotConnected)}
        authFetch={authFetch}
        onClose={() => setFreeAccessWizardOpen(false)}
        onSchedulesSaved={(adminStatus, addedCount) => {
          setFreeAccess((prev) => ({
            ...adminStatus,
            adminBotConnected: prev?.adminBotConnected,
          }));
          setNotice({
            tone: 'ok',
            text: `Saved ${addedCount} AI-drafted schedule${addedCount === 1 ? '' : 's'} in Nigeria / Lagos time (in-app + push only, no WhatsApp).`,
          });
        }}
        onActivated={(payload) => {
          if (payload.adminStatus) {
            setFreeAccess((prev) => ({
              ...payload.adminStatus!,
              adminBotConnected: prev?.adminBotConnected,
            }));
          } else {
            void loadFreeAccessState();
          }
          setFreeAccessWizardOpen(false);
          window.dispatchEvent(
            new CustomEvent('phantom:free-access-update', { detail: payload.status })
          );
          const extras: string[] = [];
          if (payload.inAppNotificationSent) extras.push('app notification sent');
          if (payload.whatsappJobId) extras.push('WhatsApp broadcast started');
          extras.push(
            payload.queuedReconnects > 0
              ? `queue started (${payload.queuedReconnects} saved bot(s) packing & reconnecting)`
              : 'reconnect queue started'
          );
          if (payload.whatsappError) extras.push(payload.whatsappError);
          if (payload.inAppNotificationError) extras.push(payload.inAppNotificationError);
          setNotice({
            tone: payload.whatsappError || payload.inAppNotificationError ? 'error' : 'ok',
            text: `Global Free Access is now LIVE${extras.length ? ` (${extras.join(' · ')})` : ''}.`,
          });
        }}
      />

      {confirmDeactivateFreeAccessOpen && (
        <ModalPortal>
          <div
            className="fixed inset-0 z-[90] flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
            role="dialog"
            aria-modal="true"
            aria-label="Turn off Global Free Access"
          >
            <div className="w-full max-w-md rounded-2xl bg-[#12121A] border border-zinc-800 p-5 space-y-4 shadow-2xl">
              <div className="space-y-1">
                <h3 className="text-base font-bold text-white">Turn OFF Global Free Access?</h3>
                <p className="text-xs text-zinc-400 leading-relaxed">
                  Everyone&apos;s paused plan (active, new signup, or renewed during the event)
                  will immediately resume from the exact second it stopped. Expired and no-licence
                  users will return to normal paused status. Your AI setup chat will also be
                  cleared fresh for next time.
                </p>
              </div>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmDeactivateFreeAccessOpen(false)}
                  disabled={deactivatingFreeAccess}
                  className="px-3.5 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-semibold cursor-pointer"
                >
                  Keep ON
                </button>
                <button
                  type="button"
                  onClick={() => void handleConfirmDeactivateFreeAccess()}
                  disabled={deactivatingFreeAccess}
                  data-testid="confirm-deactivate-free-access-btn"
                  className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
                >
                  {deactivatingFreeAccess ? 'Turning OFF...' : 'Turn OFF Now'}
                </button>
              </div>
            </div>
          </div>
        </ModalPortal>
      )}

      {/* SYSTEM: HEALTH & STORAGE TAB */}
      {section === 'system' && (
      <div className="space-y-4">
      <SwapToMongoCard authFetch={authFetch} />

      {/* MongoDB Atlas Storage & Manual Recycle Bin Cleaner */}
      <MongoRecycleBinCard authFetch={authFetch} />

      {/* System & Health Metrics (Real Server Telemetry) */}
      {metrics && (
        <section
          className="rounded-2xl bg-[#12121A] border border-zinc-800/85 p-4 space-y-3"
          data-testid="admin-system-metrics"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Activity className="w-4 h-4 text-[#A78BFA]" aria-hidden="true" />
              <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-200">
                System &amp; Health Metrics
              </h2>
            </div>
            <span className="text-[11px] font-mono text-zinc-400 tabular-nums">
              Uptime {Math.floor(metrics.uptimeSeconds / 60)}m · RSS {metrics.memory.rssMb}MB · Heap{' '}
              {metrics.memory.heapUsedMb}/{metrics.memory.heapTotalMb}MB
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-[11px]">
            <div className="rounded-xl bg-[#0D0D14] border border-zinc-800/80 p-3 space-y-1">
              <p className="text-zinc-400 font-medium">WhatsApp Workers</p>
              <p className="font-mono text-zinc-100 tabular-nums">
                {metrics.workers.connectedWorkers} live / {metrics.workers.activeWorkers} active (max{' '}
                {metrics.workers.maxConcurrentWorkers})
              </p>
              <p className="font-mono text-zinc-400 tabular-nums">
                Reconnecting: <span className="text-amber-300">{metrics.workers.reconnectingWorkers}</span> · Queued:{' '}
                {metrics.workers.reconnectionQueue.queuedCount} · Failed:{' '}
                <span className={metrics.workers.reconnectionQueue.totalFailedRecoveries > 0 ? 'text-rose-300' : 'text-zinc-300'}>
                  {metrics.workers.reconnectionQueue.totalFailedRecoveries}
                </span>
              </p>
            </div>

            <div className="rounded-xl bg-[#0D0D14] border border-zinc-800/80 p-3 space-y-1">
              <p className="text-zinc-400 font-medium">Activity &amp; Cache</p>
              <p className="font-mono text-zinc-100 tabular-nums">
                Reads {metrics.firestore.firestoreReads} · Writes {metrics.firestore.firestoreWrites}
              </p>
              <p className="font-mono text-zinc-400 tabular-nums">
                Hit rate {metrics.firestore.cacheHitRatePct}% · Skipped {metrics.firestore.skippedNoOpWrites} · Warns{' '}
                <span className="text-amber-300">{metrics.firestore.activeWarningsTotal}</span>
              </p>
            </div>

            <div className="rounded-xl bg-[#0D0D14] border border-zinc-800/80 p-3 space-y-1">
              <p className="text-zinc-400 font-medium">Session Backup</p>
              <p className="font-mono text-zinc-100">
                Status:{' '}
                <span className={metrics.storage.configured ? 'text-emerald-400' : 'text-rose-400'}>
                  {metrics.storage.configured ? 'Ready' : 'Offline'}
                </span>
              </p>
              <p className="font-mono text-zinc-400 tabular-nums">
                Up {metrics.storage.metrics.uploads} · Down {metrics.storage.metrics.downloads} · Err{' '}
                {metrics.storage.metrics.failures}
              </p>
            </div>

            <div className="rounded-xl bg-[#0D0D14] border border-zinc-800/80 p-3 space-y-1">
              <p className="text-zinc-400 font-medium">Services &amp; Alerts</p>
              <p className="font-mono text-zinc-100">
                Core:{' '}
                <span className={metrics.firebase.adminConfigured ? 'text-emerald-400' : 'text-rose-400'}>
                  {metrics.firebase.adminConfigured ? 'OK' : 'Off'}
                </span>{' '}
                · Enc:{' '}
                <span className={metrics.encryptionConfigured ? 'text-emerald-400' : 'text-rose-400'}>
                  {metrics.encryptionConfigured ? 'OK' : 'Off'}
                </span>
              </p>
              <p className="font-mono text-zinc-400 tabular-nums">
                Push: {metrics.push.delivery.sent}/{metrics.push.delivery.attempted} sent ·{' '}
                {metrics.push.delivery.failed} fail
                {metrics.push.delivery.lastSkippedReason
                  ? ` (${metrics.push.delivery.lastSkippedReason})`
                  : ''}
              </p>
            </div>
          </div>
        </section>
      )}

      {/* Live MongoDB / Session Storage Connection Test */}
      <section
        className="rounded-2xl bg-[#12121A] border border-zinc-800/85 p-4 space-y-3"
        data-testid="admin-storage-health"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2">
              {storageHealth ? (
                storageHealth.ok ? (
                  <Wifi className="w-4 h-4 text-emerald-400" aria-hidden="true" />
                ) : (
                  <WifiOff className="w-4 h-4 text-rose-400" aria-hidden="true" />
                )
              ) : (
                <Activity className="w-4 h-4 text-[#A78BFA]" aria-hidden="true" />
              )}
              <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-200">
                Session Storage Connection Check
              </h2>
            </div>
            <p className="text-[11px] text-zinc-400">
              Live check to confirm the database is reachable, existing user sessions are preserved, and new pairing codes save for automatic reconnect.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              data-testid="reconnect-saved-now-button"
              disabled={reconnectingSaved}
              onClick={async () => {
                setReconnectingSaved(true);
                setReconnectNowNotice(null);
                try {
                  const res = await authFetch('/api/admin/sessions/reconnect-now', {
                    method: 'POST',
                  });
                  const body = (await res.json().catch(() => ({}))) as {
                    discovered?: number;
                    checked?: number;
                    reconnected?: number;
                    skipped?: number;
                    error?: string;
                  };
                  if (!res.ok) {
                    setReconnectNowNotice(body.error || 'Could not trigger reconnect sweep.');
                    return;
                  }
                  setReconnectNowNotice(
                    `Checked ${body.checked ?? 0} saved user(s) (${body.discovered ?? 0} found in storage) — reconnected ${body.reconnected ?? 0}, skipped ${body.skipped ?? 0}.`
                  );
                } catch (err) {
                  setReconnectNowNotice(
                    err instanceof Error ? err.message : 'Network error triggering reconnect.'
                  );
                } finally {
                  setReconnectingSaved(false);
                }
              }}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold bg-emerald-500/15 border border-emerald-500/40 text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-50 transition shrink-0"
            >
              <Wifi
                className={`w-3.5 h-3.5 ${reconnectingSaved ? 'animate-pulse' : ''}`}
                aria-hidden="true"
              />
              {reconnectingSaved ? 'Reconnecting...' : 'Reconnect Saved Now'}
            </button>

            <button
              type="button"
              data-testid="test-storage-connection-button"
              disabled={checkingStorageHealth}
              onClick={async () => {
                setCheckingStorageHealth(true);
                try {
                  const res = await authFetch('/api/admin/storage-health', { cache: 'no-store' });
                  const body = await res.json().catch(() => ({}));
                  if (!res.ok) {
                    setStorageHealth({
                      ok: false,
                      provider: 'unknown',
                      configured: false,
                      bucketName: '',
                      latencyMs: null,
                      canRead: false,
                      canWrite: false,
                      sessionDocsCount: null,
                      errorCode: String(body.code || `HTTP_${res.status}`),
                      errorMessage: String(body.error || 'Could not run storage health check.'),
                      diagnosis: String(body.error || 'Could not reach the storage health endpoint.'),
                      checkedAt: new Date().toISOString(),
                    });
                    return;
                  }
                  setStorageHealth(body);
                } catch (err) {
                  setStorageHealth({
                    ok: false,
                    provider: 'unknown',
                    configured: false,
                    bucketName: '',
                    latencyMs: null,
                    canRead: false,
                    canWrite: false,
                    sessionDocsCount: null,
                    errorCode: 'NETWORK_ERROR',
                    errorMessage: err instanceof Error ? err.message : 'Network error',
                    diagnosis: 'Could not reach the backend server to test the database connection.',
                    checkedAt: new Date().toISOString(),
                  });
                } finally {
                  setCheckingStorageHealth(false);
                }
              }}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold bg-[#8B5CF6]/15 border border-[#8B5CF6]/40 text-[#DDD6FE] hover:bg-[#8B5CF6]/25 disabled:opacity-50 transition shrink-0"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${checkingStorageHealth ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              {checkingStorageHealth ? 'Testing...' : 'Test Connection'}
            </button>
          </div>
        </div>

        {reconnectNowNotice && (
          <p className="rounded-xl bg-emerald-500/10 border border-emerald-500/25 px-3 py-2 text-[11px] text-emerald-100">
            {reconnectNowNotice}
          </p>
        )}

        {storageHealth && (
          <div
            className={`rounded-xl border p-3.5 space-y-2 text-[11px] ${
              storageHealth.ok
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-100'
                : 'bg-rose-500/10 border-rose-500/30 text-rose-100'
            }`}
          >
            <p className="font-semibold">
              {storageHealth.ok
                ? `Connected (${storageHealth.provider.toUpperCase()})`
                : `Not Reachable (${storageHealth.errorCode || 'ERROR'})`}
              {storageHealth.latencyMs !== null ? ` · ${storageHealth.latencyMs}ms` : ''}
            </p>
            <p className="leading-relaxed opacity-95">{storageHealth.diagnosis}</p>
            <div className="flex flex-wrap gap-x-4 gap-y-1 font-mono text-[10px] opacity-85">
              <span>Read: {storageHealth.canRead ? 'OK' : 'FAIL'}</span>
              <span>Write: {storageHealth.canWrite ? 'OK' : 'FAIL'}</span>
              {storageHealth.sessionDocsCount !== null && (
                <span>Saved session files: {storageHealth.sessionDocsCount}</span>
              )}
              {storageHealth.bucketName && <span>Target: {storageHealth.bucketName}</span>}
            </div>
            {!storageHealth.ok && storageHealth.errorMessage && (
              <p className="font-mono text-[10px] opacity-80 break-words">
                Detail: {storageHealth.errorMessage}
              </p>
            )}
          </div>
        )}
      </section>

      {/* One-Tap Safe Storage Cleanup */}
      {cleanupPreview && (
        <section
          className="rounded-2xl bg-[#12121A] border border-zinc-800/85 p-4 space-y-3"
          data-testid="admin-safe-cleanup"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-emerald-400" aria-hidden="true" />
                <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-200">
                  Safe Storage Cleanup
                </h2>
              </div>
              <p className="text-[11px] text-zinc-400">
                Removes only unneeded sample data, old duplicate copies, logged-out leftovers, and temp cache.{' '}
                <span className="text-emerald-300 font-medium">
                  {cleanupPreview.activeProtectedUsers}{' '}
                  {cleanupPreview.activeProtectedUsers === 1 ? 'active user is' : 'active users are'} protected
                </span>{' '}
                and will stay connected.
              </p>
            </div>

            <button
              type="button"
              disabled={flushingStorage}
              onClick={async () => {
                setFlushingStorage(true);
                setNotice(null);
                setCleanupResult(null);
                try {
                  const res = await authFetch('/api/admin/storage-cleanup/run', {
                    method: 'POST',
                  });
                  const body = (await res.json().catch(() => ({}))) as SafeCleanupResult & {
                    error?: string;
                  };
                  if (!res.ok) {
                    throw new Error(body.error || 'Could not clean unused storage.');
                  }
                  setCleanupResult(body);
                  const previewRes = await authFetch('/api/admin/storage-cleanup/preview', {
                    cache: 'no-store',
                  }).catch(() => null);
                  if (previewRes && previewRes.ok) {
                    setCleanupPreview((await previewRes.json()) as SafeCleanupPreview);
                  }
                  setNotice({
                    tone: 'ok',
                    text:
                      body.freedTotalBytes > 0
                        ? `Cleaned ${formatStorageSize(body.freedTotalBytes)} of unused storage. All ${body.protectedActiveUsers} active users remain protected.`
                        : 'Storage is already clean. Nothing unneeded was found.',
                  });
                } catch (err) {
                  const msg = err instanceof Error ? err.message : 'Could not clean unused storage.';
                  setNotice({ tone: 'error', text: msg });
                  showErrorPopup(msg, 'Cleanup Failed');
                } finally {
                  setFlushingStorage(false);
                }
              }}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold bg-emerald-500/15 border border-emerald-500/40 text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-50 disabled:cursor-not-allowed transition shrink-0"
            >
              <Sparkles className={`w-3.5 h-3.5 ${flushingStorage ? 'animate-spin' : ''}`} aria-hidden="true" />
              {flushingStorage
                ? 'Cleaning...'
                : cleanupPreview.totalReclaimableCount > 0
                  ? `Flush Unused (${formatStorageSize(cleanupPreview.totalReclaimableBytes)})`
                  : 'Flush Unused Storage'}
            </button>
          </div>

          {cleanupPreview.clusterLimitBytes && cleanupPreview.clusterStorageBytes !== null && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-zinc-400">
                <span>Cluster space used</span>
                <span className="font-mono text-zinc-200 tabular-nums">
                  {formatStorageSize(cleanupPreview.clusterStorageBytes)} /{' '}
                  {formatStorageSize(cleanupPreview.clusterLimitBytes)}
                </span>
              </div>
              <div className="h-2 rounded-full bg-zinc-900 overflow-hidden border border-zinc-800/80">
                <div
                  className={`h-full rounded-full transition-all ${
                    cleanupPreview.clusterStorageBytes / cleanupPreview.clusterLimitBytes > 0.7
                      ? 'bg-amber-400'
                      : 'bg-emerald-400'
                  }`}
                  style={{
                    width: `${Math.min(
                      100,
                      Math.max(
                        1,
                        Math.round(
                          (cleanupPreview.clusterStorageBytes / cleanupPreview.clusterLimitBytes) *
                            100
                        )
                      )
                    )}%`,
                  }}
                />
              </div>
            </div>
          )}

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 text-[11px]">
            <div className="rounded-xl bg-[#0D0D14] border border-zinc-800/80 p-2.5">
              <p className="text-zinc-400">Sample Data</p>
              <p className="font-mono text-zinc-100 mt-0.5 tabular-nums">
                {cleanupPreview.sampleDatabases.count} ({formatStorageSize(cleanupPreview.sampleDatabases.bytes)})
              </p>
            </div>
            <div className="rounded-xl bg-[#0D0D14] border border-zinc-800/80 p-2.5">
              <p className="text-zinc-400">Old Duplicate Copies</p>
              <p className="font-mono text-zinc-100 mt-0.5 tabular-nums">
                {cleanupPreview.duplicateVersions.count} ({formatStorageSize(cleanupPreview.duplicateVersions.bytes)})
              </p>
            </div>
            <div className="rounded-xl bg-[#0D0D14] border border-zinc-800/80 p-2.5">
              <p className="text-zinc-400">Logged-Out Leftovers</p>
              <p className="font-mono text-zinc-100 mt-0.5 tabular-nums">
                {cleanupPreview.revokedBackups.count} ({formatStorageSize(cleanupPreview.revokedBackups.bytes)})
              </p>
            </div>
            <div className="rounded-xl bg-[#0D0D14] border border-zinc-800/80 p-2.5">
              <p className="text-zinc-400">Temp Cache</p>
              <p className="font-mono text-zinc-100 mt-0.5 tabular-nums">
                {cleanupPreview.localCacheFiles.count} ({formatStorageSize(cleanupPreview.localCacheFiles.bytes)})
              </p>
            </div>
          </div>

          {cleanupResult?.sampleDatabaseError && (
            <p className="text-[11px] text-amber-200 bg-amber-500/10 border border-amber-500/30 rounded-xl px-3 py-2">
              {cleanupResult.sampleDatabaseError}
            </p>
          )}
        </section>
      )}
      </div>
      )}

      {/* LIVE QUEUE (CONNECTING) TAB */}
      {section === 'connecting' && <ConnectingTabView authFetch={authFetch} />}

      {/* RECOVERY HUB (COMPANY) TAB */}
      {section === 'company' && (
        <CompanyHubView
          authFetch={authFetch}
          onNavigatePair={onNavigatePair || (() => setSection('users'))}
          onHubStatsChange={onHubStatsChange}
          onBroadcastStarted={onBroadcastStarted}
        />
      )}

      {/* USERS TAB */}
      {section === 'users' && (
        <section className="rounded-2xl bg-[#12121A] border border-zinc-800/85 p-5 space-y-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <h2 className="text-base font-semibold text-white flex items-center gap-2">
              <Users className="w-4 h-4 text-[#A78BFA]" aria-hidden="true" />
              All Registered Customers
            </h2>
            <div className="relative w-full md:w-72">
              <Search
                className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2"
                aria-hidden="true"
              />
              <input
                type="text"
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                placeholder="Search name, email, phone, UID"
                className="w-full min-h-[38px] pl-9 pr-3 rounded-xl bg-[#0D0D14] border border-zinc-800 focus:border-[#8B5CF6] focus:outline-none text-xs text-white placeholder:text-zinc-500"
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {(
              [
                { id: 'all', label: `All (${userFilterCounts.all})` },
                { id: 'unverified', label: `Unverified (${userFilterCounts.unverified})` },
                {
                  id: 'active_not_connected',
                  label: `Active · Not Connected (${userFilterCounts.activeNotConnected})`,
                },
                { id: 'connected', label: `Connected (${userFilterCounts.connected})` },
                { id: 'active', label: `Active (${userFilterCounts.active})` },
                { id: 'expired', label: `Expired (${userFilterCounts.expired})` },
                { id: 'suspended', label: `Suspended (${userFilterCounts.suspended})` },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setUserFilter(f.id)}
                className={`min-h-[32px] px-3 rounded-lg text-xs font-medium border transition-colors ${
                  userFilter === f.id
                    ? f.id === 'unverified'
                      ? 'bg-amber-500/20 border-amber-500/50 text-amber-200'
                      : f.id === 'active_not_connected'
                      ? 'bg-sky-500/20 border-sky-500/50 text-sky-200'
                      : 'bg-[#8B5CF6]/20 border-[#8B5CF6]/50 text-[#C4B5FD]'
                    : 'bg-[#181824] border-zinc-800 text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          {/* One-tap category selection chips for WhatsApp messaging */}
          <div className="rounded-xl bg-[#0D0D14] border border-zinc-800/80 p-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-zinc-400 flex items-center gap-1.5">
                <MessageCircle className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                Select Users to Message on WhatsApp (No DB Storage)
              </p>
              {selectedUsersList.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedUserUids(new Set())}
                  className="text-[11px] font-semibold text-zinc-400 hover:text-white"
                >
                  Clear ({selectedUsersList.length})
                </button>
              )}
            </div>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => selectUsersByPredicate(() => true, filteredUsers)}
                className="min-h-[30px] px-2.5 rounded-lg bg-[#181824] hover:bg-zinc-800 border border-zinc-700 text-[11px] font-medium text-zinc-200"
              >
                All Visible
              </button>
              <button
                type="button"
                onClick={() => selectUsersByPredicate((u) => isUserUnverified(u))}
                className="min-h-[30px] px-2.5 rounded-lg bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/35 text-[11px] font-medium text-amber-200"
              >
                Unverified Email
              </button>
              <button
                type="button"
                onClick={() => selectUsersByPredicate((u) => isUserExpired(u))}
                className="min-h-[30px] px-2.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/35 text-[11px] font-medium text-rose-200"
              >
                Expired Licence
              </button>
              <button
                type="button"
                onClick={() => selectUsersByPredicate((u) => isUserActiveNotConnected(u))}
                className="min-h-[30px] px-2.5 rounded-lg bg-sky-500/10 hover:bg-sky-500/20 border border-sky-500/35 text-[11px] font-medium text-sky-200"
              >
                Active · Not Connected
              </button>
              <button
                type="button"
                onClick={() => selectUsersByPredicate((u) => isUserActiveSub(u))}
                className="min-h-[30px] px-2.5 rounded-lg bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/35 text-[11px] font-medium text-emerald-200"
              >
                Active Licence
              </button>
              <button
                type="button"
                onClick={() => selectUsersByPredicate((u) => u.botStatus === 'connected')}
                className="min-h-[30px] px-2.5 rounded-lg bg-[#8B5CF6]/10 hover:bg-[#8B5CF6]/20 border border-[#8B5CF6]/35 text-[11px] font-medium text-[#C4B5FD]"
              >
                Connected Bot
              </button>
              <button
                type="button"
                onClick={() => selectUsersByPredicate((u) => u.accountStatus === 'suspended')}
                className="min-h-[30px] px-2.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-[11px] font-medium text-zinc-200"
              >
                Suspended
              </button>
            </div>
            {selectedUsersList.length > 0 && (
              <div className="pt-2 border-t border-zinc-800/80 flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-white">
                  {selectedUsersList.length} user{selectedUsersList.length === 1 ? '' : 's'} selected
                </span>
                <button
                  type="button"
                  onClick={() => void openComposeModal(selectedUsersList)}
                  className="min-h-[36px] px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white inline-flex items-center gap-1.5"
                >
                  <Send className="w-3.5 h-3.5" aria-hidden="true" />
                  Send WhatsApp Message
                </button>
              </div>
            )}
          </div>

          {filteredUsers.length === 0 ? (
            <div className="rounded-xl bg-[#181824] border border-zinc-800/70 p-6 text-center text-sm text-zinc-400">
              No matching users found.
            </div>
          ) : (
            <div className="space-y-3">
              {filteredUsers.map((u) => {
                const isProtectedAdmin = u.role === 'admin' || (Boolean(currentUid) && u.uid === currentUid);
                const isSuspended = !isProtectedAdmin && u.accountStatus === 'suspended';
                const busy = busyUserUid === u.uid;
                const freeLabel = freeAccess?.active ? freeAccess.title || 'Free Access' : null;
                const effSubStatus = getEffectiveSubStatus(u);
                const licenceSummary = isProtectedAdmin
                  ? '∞ Admin Unlimited'
                  : isSuspended
                  ? 'Paused (Suspended)'
                  : u.isLifetime && effSubStatus === 'active'
                  ? '∞ Lifetime'
                  : freeLabel
                  ? effSubStatus === 'active' || effSubStatus === 'trial_active'
                    ? `Free Access (${freeLabel}) · Plan paused`
                    : `Free Access (${freeLabel}) · Active now`
                  : effSubStatus === 'active'
                  ? `${u.planName || 'Active'} · exp ${formatDateTime(u.expiresAt)}`
                  : effSubStatus === 'trial_active'
                  ? `Trial · exp ${formatDateTime(u.trialExpiresAt || u.expiresAt)}`
                  : effSubStatus === 'trial_expired'
                  ? 'Trial Expired'
                  : effSubStatus === 'expired'
                  ? 'Expired'
                  : effSubStatus === 'suspended'
                  ? 'Paused (Suspended)'
                  : 'No Licence';

                const isUnverified = isUserUnverified(u);
                const hasValidPhone = selectableUsersMap.has(u.uid);
                const isSelected = selectedUserUids.has(u.uid);

                return (
                  <article
                    key={u.uid}
                    data-testid={`admin-user-row-${u.uid}`}
                    className={`rounded-xl bg-[#181824] border p-4 space-y-3 transition-colors ${
                      isSelected ? 'border-emerald-500/55 bg-emerald-500/[0.04]' : 'border-zinc-800'
                    }`}
                  >
                    <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                      <div className="flex items-start gap-3 min-w-0">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          disabled={!hasValidPhone}
                          onChange={() => toggleSelectUser(u)}
                          aria-label={`Select ${u.fullName || u.email || u.uid} for WhatsApp message`}
                          className="mt-1 h-4 w-4 rounded border-zinc-600 bg-[#0D0D14] text-emerald-500 focus:ring-emerald-500 disabled:opacity-30 shrink-0 cursor-pointer"
                        />
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                            <span className="text-sm font-bold text-white truncate">
                              {u.fullName || 'Unnamed User'}
                            </span>
                            {u.role === 'admin' && (
                              <span className="text-[10px] font-semibold uppercase tracking-wide text-[#C4B5FD] bg-[#8B5CF6]/15 border border-[#8B5CF6]/35 px-2 py-0.5 rounded-md">
                                Admin
                              </span>
                            )}
                            {isUnverified && (
                              <span className="text-[10px] font-semibold uppercase tracking-wide text-amber-200 bg-amber-500/15 border border-amber-500/40 px-2 py-0.5 rounded-md">
                                Unverified email
                              </span>
                            )}
                            <span
                              className={`text-xs font-semibold ${
                                isSuspended ? 'text-rose-400' : 'text-emerald-400'
                              }`}
                            >
                              {isSuspended ? 'Suspended' : 'Account Active'}
                            </span>
                            <span className="text-zinc-700">·</span>
                            {renderBotStatusLabel(u.botStatus)}
                          </div>

                        <p className="text-xs text-zinc-300 break-all">
                          {u.email || '—'}{' '}
                          <span className="text-zinc-600 mx-1">·</span>
                          <span className="font-mono text-zinc-400">
                            {u.phoneNumberNormalized || 'No phone'}
                          </span>
                        </p>

                        <p className="text-xs text-zinc-400">
                          Licence:{' '}
                          <span
                            className={
                              u.isLifetime && effSubStatus === 'active'
                                ? 'font-semibold text-[#C4B5FD]'
                                : effSubStatus === 'active' ||
                                  effSubStatus === 'trial_active'
                                ? 'text-emerald-300 font-medium'
                                : effSubStatus === 'expired' ||
                                  effSubStatus === 'trial_expired'
                                ? 'text-rose-300 font-medium'
                                : 'text-zinc-300'
                            }
                          >
                            {licenceSummary}
                          </span>
                          {isSuspended && u.suspensionReason ? (
                            <span className="text-rose-300"> · {u.suspensionReason}</span>
                          ) : null}
                        </p>
                        </div>
                      </div>

                      {/* Quick Row Controls — Admin / Self accounts are protected */}
                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        {hasValidPhone && (
                          <button
                            type="button"
                            onClick={() => void openComposeModal([u])}
                            className="min-h-[34px] px-2.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-500/45 text-xs font-semibold text-emerald-200 inline-flex items-center gap-1"
                          >
                            <MessageCircle className="w-3.5 h-3.5" aria-hidden="true" />
                            Message
                          </button>
                        )}
                        {isProtectedAdmin ? (
                          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#8B5CF6]/10 border border-[#8B5CF6]/30 text-[11px] font-semibold text-[#C4B5FD]">
                            <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                            Protected · ∞ Unlimited
                          </span>
                        ) : (
                          <>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                void handleGrantTime(u.uid, { days: 7, note: 'Quick +7d' })
                              }
                              className="min-h-[34px] px-2.5 rounded-lg bg-[#0D0D14] hover:bg-[#8B5CF6]/20 border border-zinc-700 hover:border-[#8B5CF6]/50 text-xs font-semibold text-zinc-200 disabled:opacity-50"
                            >
                              +7d
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                void handleGrantTime(u.uid, { days: 30, note: 'Quick +30d' })
                              }
                              className="min-h-[34px] px-2.5 rounded-lg bg-[#0D0D14] hover:bg-[#8B5CF6]/20 border border-zinc-700 hover:border-[#8B5CF6]/50 text-xs font-semibold text-zinc-200 disabled:opacity-50"
                            >
                              +30d
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                setCustomTimeUid((prev) => (prev === u.uid ? null : u.uid))
                              }
                              className="min-h-[34px] px-2.5 rounded-lg bg-[#8B5CF6]/15 hover:bg-[#8B5CF6]/25 border border-[#8B5CF6]/35 text-xs font-semibold text-[#C4B5FD] inline-flex items-center gap-1 disabled:opacity-50"
                            >
                              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                              Custom / ∞
                            </button>

                            {isSuspended ? (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleReinstateUser(u.uid)}
                                className="min-h-[34px] px-3 rounded-lg bg-emerald-600/90 hover:bg-emerald-500 text-white text-xs font-semibold inline-flex items-center gap-1 disabled:opacity-50"
                              >
                                <UserCheck className="w-3.5 h-3.5" aria-hidden="true" />
                                Unsuspend
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() =>
                                  setSuspendTargetUid((prev) => (prev === u.uid ? null : u.uid))
                                }
                                className="min-h-[34px] px-3 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/35 text-rose-300 text-xs font-semibold inline-flex items-center gap-1 disabled:opacity-50"
                              >
                                <Ban className="w-3.5 h-3.5" aria-hidden="true" />
                                Suspend
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => {
                                setEditPhoneUid((prev) => (prev === u.uid ? null : u.uid));
                                setEditPhoneInput(u.phoneNumberNormalized || '');
                                setRevokeLicenseUid(null);
                                setDeleteUserUid(null);
                              }}
                              className="min-h-[34px] px-2.5 rounded-lg bg-[#0D0D14] hover:bg-zinc-800 border border-zinc-700 text-xs font-medium text-zinc-200 inline-flex items-center gap-1 disabled:opacity-50"
                            >
                              <Phone className="w-3.5 h-3.5 text-[#A78BFA]" aria-hidden="true" />
                              Edit Phone
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => {
                                setRevokeLicenseUid((prev) => (prev === u.uid ? null : u.uid));
                                setEditPhoneUid(null);
                                setDeleteUserUid(null);
                              }}
                              className="min-h-[34px] px-2.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/35 text-amber-200 text-xs font-semibold inline-flex items-center gap-1 disabled:opacity-50"
                            >
                              <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                              Remove Licences
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => {
                                setDeleteUserUid((prev) => (prev === u.uid ? null : u.uid));
                                setEditPhoneUid(null);
                                setRevokeLicenseUid(null);
                              }}
                              className="min-h-[34px] px-2.5 rounded-lg bg-rose-600/20 hover:bg-rose-600/35 border border-rose-500/45 text-rose-200 text-xs font-semibold inline-flex items-center gap-1 disabled:opacity-50"
                            >
                              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                              Delete
                            </button>
                          </>
                        )}
                      </div>
                    </div>

                    {/* Inline Custom Days / Lifetime Grant Panel */}
                    {customTimeUid === u.uid && (
                      <div className="pt-3 border-t border-zinc-800 flex flex-col sm:flex-row sm:items-center gap-2">
                        <input
                          type="number"
                          min="1"
                          max="3650"
                          value={customDaysInput}
                          onChange={(e) => setCustomDaysInput(e.target.value)}
                          placeholder="Days"
                          className="sm:w-28 min-h-[36px] px-3 rounded-lg bg-[#0D0D14] border border-zinc-700 text-xs text-white tabular-nums"
                        />
                        <input
                          type="text"
                          value={customNoteInput}
                          onChange={(e) => setCustomNoteInput(e.target.value)}
                          placeholder="Optional audit note"
                          className="flex-1 min-h-[36px] px-3 rounded-lg bg-[#0D0D14] border border-zinc-700 text-xs text-white"
                        />
                        <button
                          type="button"
                          disabled={busy || !Number(customDaysInput)}
                          onClick={() =>
                            void handleGrantTime(u.uid, {
                              days: Number(customDaysInput),
                              note: customNoteInput.trim() || undefined,
                            })
                          }
                          className="min-h-[36px] px-3.5 rounded-lg bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-xs font-semibold disabled:opacity-50"
                        >
                          Add Days
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void handleGrantTime(u.uid, {
                              lifetime: true,
                              note: customNoteInput.trim() || 'Granted ∞ Lifetime by admin',
                            })
                          }
                          className="min-h-[36px] px-3.5 rounded-lg bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-semibold inline-flex items-center justify-center gap-1 disabled:opacity-50"
                        >
                          <InfinityIcon className="w-3.5 h-3.5" aria-hidden="true" />
                          Grant Lifetime
                        </button>
                      </div>
                    )}

                    {/* Inline Suspend Confirmation */}
                    {suspendTargetUid === u.uid && !isSuspended && (
                      <div className="pt-3 border-t border-zinc-800 flex flex-col sm:flex-row gap-2">
                        <input
                          type="text"
                          value={suspendReasonInput}
                          onChange={(e) => setSuspendReasonInput(e.target.value)}
                          placeholder="Reason for suspension (optional)"
                          className="flex-1 min-h-[36px] px-3 rounded-lg bg-[#0D0D14] border border-rose-500/40 text-xs text-white"
                        />
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleSuspendUser(u.uid)}
                          className="min-h-[36px] px-4 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold disabled:opacity-50"
                        >
                          Confirm Suspend
                        </button>
                        <button
                          type="button"
                          onClick={() => setSuspendTargetUid(null)}
                          className="min-h-[36px] px-3 rounded-lg bg-[#0D0D14] border border-zinc-700 text-xs text-zinc-300"
                        >
                          Cancel
                        </button>
                      </div>
                    )}

                    {/* Inline Edit Phone Panel */}
                    {editPhoneUid === u.uid && !isProtectedAdmin && (() => {
                      const selectedCountry =
                        ALL_COUNTRIES.find((c) => c.iso === editPhoneCountryIso) || ALL_COUNTRIES[0];
                      const preview = editPhoneInput.trim()
                        ? normalizePhoneToE164(editPhoneInput, selectedCountry.dialCode)
                        : null;
                      return (
                        <div className="pt-3 border-t border-zinc-800 space-y-2">
                          <div className="flex flex-col sm:flex-row gap-2">
                            <select
                              aria-label="Country calling code"
                              value={editPhoneCountryIso}
                              onChange={(e) => setEditPhoneCountryIso(e.target.value)}
                              className="sm:w-36 min-h-[36px] px-2.5 rounded-lg bg-[#0D0D14] border border-zinc-700 text-xs text-white"
                            >
                              {ALL_COUNTRIES.map((country) => (
                                <option key={country.iso} value={country.iso}>
                                  {country.iso} (+{country.dialCode})
                                </option>
                              ))}
                            </select>
                            <input
                              type="tel"
                              value={editPhoneInput}
                              onChange={(e) => setEditPhoneInput(e.target.value)}
                              placeholder="09012345678 or +2349012345678"
                              className="flex-1 min-h-[36px] px-3 rounded-lg bg-[#0D0D14] border border-[#8B5CF6]/45 text-xs font-mono text-white"
                            />
                            <button
                              type="button"
                              disabled={busy || !preview?.valid}
                              onClick={() => void handleChangeUserPhone(u.uid)}
                              className="min-h-[36px] px-4 rounded-lg bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-xs font-semibold disabled:opacity-50"
                            >
                              Save Number
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditPhoneUid(null)}
                              className="min-h-[36px] px-3 rounded-lg bg-[#0D0D14] border border-zinc-700 text-xs text-zinc-300"
                            >
                              Cancel
                            </button>
                          </div>
                          {preview && (
                            <p
                              className={`text-[11px] font-mono ${
                                preview.valid ? 'text-[#A78BFA]' : 'text-rose-300'
                              }`}
                            >
                              {preview.valid
                                ? `Normalized number: ${preview.e164} (blocks duplicates across 090 / 90 / +234 90)`
                                : preview.error}
                            </p>
                          )}
                        </div>
                      );
                    })()}

                    {/* Inline Remove All Licences Confirmation */}
                    {revokeLicenseUid === u.uid && !isProtectedAdmin && (
                      <div className="pt-3 border-t border-amber-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                        <p className="text-xs text-amber-200 leading-relaxed">
                          Remove <strong>ALL licences</strong> (including Unlimited / Lifetime and redeemed codes) and reset this user to <strong>0</strong> active licences?
                        </p>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleRevokeUserLicenses(u.uid)}
                            className="min-h-[36px] px-3.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-[#1F1402] text-xs font-semibold disabled:opacity-50"
                          >
                            Confirm Remove All
                          </button>
                          <button
                            type="button"
                            onClick={() => setRevokeLicenseUid(null)}
                            className="min-h-[36px] px-3 rounded-lg bg-[#0D0D14] border border-zinc-700 text-xs text-zinc-300"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Inline Delete Account Confirmation */}
                    {deleteUserUid === u.uid && !isProtectedAdmin && (
                      <div className="pt-3 border-t border-rose-500/40 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                        <p className="text-xs text-rose-200 leading-relaxed">
                          Permanently delete <strong>{u.fullName || u.email}</strong>, release their phone number, remove <strong>all licences, affiliate records, code, balance &amp; withdrawals</strong>, wipe their WhatsApp session, and delete their account login?
                        </p>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleDeleteUser(u.uid)}
                            className="min-h-[36px] px-3.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold disabled:opacity-50"
                          >
                            Confirm Delete
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteUserUid(null)}
                            className="min-h-[36px] px-3 rounded-lg bg-[#0D0D14] border border-zinc-700 text-xs text-zinc-300"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* ORDERS & PAYMENTS TAB */}
      {section === 'orders' && (
        <section className="rounded-2xl bg-[#12121A] border border-zinc-800/85 p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-white">5-Minute OPay Orders</h2>
            <div className="flex items-center gap-1.5">
              {(['pending', 'all'] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setOrderFilter(f)}
                  className={`min-h-[34px] px-3 rounded-lg text-xs font-medium capitalize border transition-colors ${
                    orderFilter === f
                      ? 'bg-[#8B5CF6]/20 border-[#8B5CF6]/50 text-[#C4B5FD]'
                      : 'bg-[#181824] border-zinc-800 text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {f}
                </button>
              ))}
            </div>
          </div>

          {visibleOrders.length === 0 ? (
            <div className="rounded-xl bg-[#181824] border border-zinc-800/70 p-6 text-center text-sm text-zinc-400">
              No {orderFilter === 'pending' ? 'pending ' : ''}OPay orders found.
            </div>
          ) : (
            <div className="space-y-3">
              {visibleOrders.map((order) => {
                const isPending = order.status === 'pending';
                const busy = processingId === `order:${order.id}`;
                return (
                  <article
                    key={order.id}
                    className="rounded-xl bg-[#181824] border border-zinc-800 p-4 space-y-3"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2">
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                          <span className="text-sm font-bold text-white">
                            {order.customerName || order.customerEmail || order.uid}
                          </span>
                          <span
                            className={`text-xs font-semibold capitalize ${
                              order.status === 'approved'
                                ? 'text-emerald-400'
                                : order.status === 'rejected' || order.status === 'window_expired'
                                ? 'text-rose-400'
                                : 'text-amber-300'
                            }`}
                          >
                            {order.status.replace('_', ' ')}
                          </span>
                        </div>
                        <p className="text-xs text-zinc-400">
                          {order.customerEmail} · Plan: {order.planName} ({order.planDurationDays}d)
                        </p>
                        <p className="text-xs text-zinc-300 font-mono break-all">
                          Sender: {order.senderAccountName || '—'} · Bank:{' '}
                          {order.senderBank || '—'} · Ref: {order.transactionReference || '—'}
                        </p>
                      </div>
                      <div className="sm:text-right shrink-0">
                        <p className="text-base font-bold text-white tabular-nums">
                          {formatPlanPrice({
                            price: order.expectedAmount,
                            currency: order.currency,
                          })}
                        </p>
                        <p className="text-[11px] text-zinc-500 tabular-nums">
                          {formatDateTime(order.createdAt)}
                        </p>
                      </div>
                    </div>

                    {isPending ? (
                      <div className="flex flex-col sm:flex-row gap-2 pt-2 border-t border-zinc-800">
                        <input
                          type="text"
                          value={reviewNotes[order.id] ?? ''}
                          onChange={(e) =>
                            setReviewNotes((prev) => ({ ...prev, [order.id]: e.target.value }))
                          }
                          placeholder="Review note / rejection reason (optional)"
                          maxLength={500}
                          className="flex-1 min-h-[40px] px-3 rounded-lg bg-[#0D0D14] border border-zinc-800 focus:border-[#8B5CF6] focus:outline-none text-xs text-white placeholder:text-zinc-500"
                        />
                        <div className="flex gap-2">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleReviewOrder(order.id, 'approve')}
                            className="flex-1 sm:flex-none min-h-[40px] px-4 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                          >
                            <ClipboardCheck className="w-3.5 h-3.5" aria-hidden="true" />
                            Approve
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleReviewOrder(order.id, 'reject')}
                            className="flex-1 sm:flex-none min-h-[40px] px-4 rounded-lg bg-rose-600/90 hover:bg-rose-500 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                          >
                            <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                            Reject
                          </button>
                        </div>
                      </div>
                    ) : (
                      (order.rejectionReason || order.adminNote) && (
                        <p className="text-xs text-zinc-400 pt-2 border-t border-zinc-800">
                          Note: {order.rejectionReason || order.adminNote} (
                          {formatDateTime(order.reviewedAt)})
                        </p>
                      )
                    )}
                  </article>
                );
              })}
            </div>
          )}

          {/* Legacy Bank Transfer Submissions (kept for full history) */}
          {visibleLegacyPayments.length > 0 && (
            <div className="space-y-3 pt-4 border-t border-zinc-800">
              <h3 className="text-sm font-semibold text-zinc-300">Legacy Bank Transfers</h3>
              {visibleLegacyPayments.map((payment) => {
                const isPending = payment.status === 'pending';
                const busy = processingId === `pay:${payment.id}`;
                return (
                  <article
                    key={payment.id}
                    className="rounded-xl bg-[#181824] border border-zinc-800 p-4 space-y-3"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2">
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                          <span className="text-sm font-bold text-white">
                            {payment.customerName || payment.customerEmail || payment.uid}
                          </span>
                          <span
                            className={`text-xs font-semibold capitalize ${
                              payment.status === 'approved'
                                ? 'text-emerald-400'
                                : payment.status === 'rejected'
                                ? 'text-rose-400'
                                : 'text-amber-300'
                            }`}
                          >
                            {payment.status}
                          </span>
                        </div>
                        <p className="text-xs text-zinc-400">
                          {payment.customerEmail} · {payment.planName} ({payment.planDurationDays}d)
                        </p>
                        <p className="text-xs text-zinc-300 font-mono break-all">
                          Ref: {payment.transactionReference} · {payment.senderAccountName} (
                          {payment.senderBank})
                        </p>
                      </div>
                      <p className="text-sm font-bold text-white tabular-nums shrink-0">
                        {payment.currency} {payment.amountTransferred.toLocaleString('en-US')}
                      </p>
                    </div>
                    {isPending && (
                      <div className="flex flex-col sm:flex-row gap-2 pt-2 border-t border-zinc-800">
                        <input
                          type="text"
                          value={reviewNotes[payment.id] ?? ''}
                          onChange={(e) =>
                            setReviewNotes((prev) => ({ ...prev, [payment.id]: e.target.value }))
                          }
                          placeholder="Internal review note (optional)"
                          className="flex-1 min-h-[38px] px-3 rounded-lg bg-[#0D0D14] border border-zinc-800 text-xs text-white"
                        />
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleReviewLegacyPayment(payment.id, 'approve')}
                          className="min-h-[38px] px-4 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold disabled:opacity-50"
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleReviewLegacyPayment(payment.id, 'reject')}
                          className="min-h-[38px] px-4 rounded-lg bg-rose-600/90 hover:bg-rose-500 text-white text-xs font-semibold disabled:opacity-50"
                        >
                          Reject
                        </button>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* LICENCES TAB (includes private admin-only Unlimited / Lifetime generator) */}
      {section === 'licenses' && (
        <section className="rounded-2xl bg-[#12121A] border border-zinc-800/85 p-5 space-y-5">
          <div className="space-y-3">
            <div>
              <h2 className="text-base font-semibold text-white flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-[#A78BFA]" aria-hidden="true" />
                Single-Use Licence Generator
              </h2>
              <p className="text-xs text-zinc-400 mt-0.5">
                Choose <strong className="text-zinc-200">PAID</strong> for sold preset plans (PHM- prefix, affiliate-eligible at backend pricing) or <strong className="text-zinc-200">FREE</strong> for giveaways, custom durations, and private ∞ Lifetime codes (FREE- prefix).
              </p>
            </div>

            {/* Clear PAID / FREE Segmented Selector */}
            <div
              role="radiogroup"
              aria-label="Licence sale type"
              className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[#0D0D14] border border-zinc-800 max-w-sm"
            >
              <button
                type="button"
                role="radio"
                aria-checked={licenseSaleType === 'paid'}
                data-testid="license-type-paid"
                onClick={() => {
                  setLicenseSaleType('paid');
                  setLicenseDurationOverride('');
                  if (licensePlanId === LIFETIME_PLAN_ID) {
                    setLicensePlanId(licensePlanOptions[0]?.id || 'plan_1d');
                  }
                }}
                className={`min-h-[38px] rounded-lg text-xs font-semibold transition-colors ${
                  licenseSaleType === 'paid'
                    ? 'bg-[#8B5CF6] text-white'
                    : 'text-zinc-400 hover:text-zinc-100'
                }`}
              >
                PAID (PHM-)
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={licenseSaleType === 'free'}
                data-testid="license-type-free"
                onClick={() => setLicenseSaleType('free')}
                className={`min-h-[38px] rounded-lg text-xs font-semibold transition-colors ${
                  licenseSaleType === 'free'
                    ? 'bg-emerald-600 text-white'
                    : 'text-zinc-400 hover:text-zinc-100'
                }`}
              >
                FREE / Giveaway (FREE-)
              </button>
            </div>

            {licenseSaleType === 'paid' && selectedLicensePlan && selectedLicensePricing && (
              <div
                data-testid="license-paid-pricing-summary"
                className="rounded-xl bg-[#151324] border border-[#8B5CF6]/40 px-4 py-3 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2"
              >
                <div className="space-y-0.5">
                  <p className="text-zinc-200 font-medium">
                    Authoritative Preset Pricing · <strong className="text-white">{selectedLicensePlan.name}</strong> ({selectedLicensePlan.durationDays}d)
                  </p>
                  <p className="text-[11px] text-zinc-400">
                    Custom durations and Lifetime are disabled for PAID keys. Final price &amp; eligible commission amount are locked server-side at redemption.
                  </p>
                </div>
                <div className="sm:text-right shrink-0">
                  {selectedLicensePricing.hasDiscount ? (
                    <div className="space-y-0.5">
                      <div className="flex sm:justify-end items-center gap-1.5">
                        <span className="text-zinc-500 line-through tabular-nums">
                          {formatPlanPrice(selectedLicensePlan)}
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-amber-400/15 border border-amber-300/35 text-[10px] font-bold text-amber-200 tabular-nums">
                          -{selectedLicensePricing.discountPercent}% {season.activeUpdate.badgeText}
                        </span>
                      </div>
                      <p className="text-base font-bold text-[#C4B5FD] tabular-nums">
                        {formatPlanPrice({
                          ...selectedLicensePlan,
                          price: selectedLicensePricing.finalPrice,
                        })}
                      </p>
                    </div>
                  ) : (
                    <p className="text-base font-bold text-[#C4B5FD] tabular-nums">
                      {formatPlanPrice(selectedLicensePlan)}
                    </p>
                  )}
                </div>
              </div>
            )}

            {codeGenStatus && !codeGenStatus.allowed && (
              <div
                role="alert"
                className="rounded-xl bg-rose-500/10 border border-rose-500/35 px-4 py-3 text-xs text-rose-200 leading-relaxed"
              >
                <p className="font-semibold">Code generation unavailable</p>
                <p className="text-rose-100/85 mt-0.5">
                  {codeGenStatus.reason ||
                    'An active, non-expired PHANTOM license is required to generate license codes.'}
                </p>
              </div>
            )}

            <form
              onSubmit={(e) => void handleGenerateLicense(e)}
              className="flex flex-col sm:flex-row gap-3"
            >
              <select
                value={licensePlanId}
                onChange={(e) => {
                  setLicensePlanId(e.target.value);
                  if (e.target.value === LIFETIME_PLAN_ID) setLicenseDurationOverride('');
                }}
                disabled={codeGenStatus?.allowed === false}
                className="flex-1 min-h-[42px] px-3 rounded-xl bg-[#0D0D14] border border-zinc-800 text-sm text-white disabled:opacity-50"
              >
                {licensePlanOptions.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} — {formatPlanPrice(p)} ({p.durationDays}d)
                  </option>
                ))}
                {licenseSaleType === 'free' && (
                  <option value={LIFETIME_PLAN_ID}>∞ {LIFETIME_PLAN_NAME} — Admin Only</option>
                )}
              </select>

              {licenseSaleType === 'free' && !isLifetimeSelected && (
                <input
                  type="number"
                  min="1"
                  max="3650"
                  value={licenseDurationOverride}
                  onChange={(e) => setLicenseDurationOverride(e.target.value)}
                  disabled={codeGenStatus?.allowed === false}
                  placeholder="Custom days (optional)"
                  className="sm:w-48 min-h-[42px] px-3 rounded-xl bg-[#0D0D14] border border-zinc-800 text-sm text-white tabular-nums disabled:opacity-50"
                />
              )}

              <button
                type="submit"
                disabled={generatingLicense || !licensePlanId || codeGenStatus?.allowed === false}
                className="min-h-[42px] px-5 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] disabled:opacity-50 text-white text-xs font-semibold"
              >
                {generatingLicense
                  ? 'Generating...'
                  : isLifetimeSelected
                  ? 'Generate ∞ Lifetime Code'
                  : licenseSaleType === 'paid'
                  ? 'Generate PAID Code'
                  : 'Generate FREE Code'}
              </button>
            </form>

            {lastGeneratedCode && (
              <div className="rounded-xl bg-[#151324] border border-[#8B5CF6]/50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <p className="text-[11px] font-medium text-[#A78BFA]">
                    Shown Once — {lastGeneratedLabel || 'Copy & Deliver Securely'}
                  </p>
                  <p className="text-lg font-mono font-bold text-white tracking-widest mt-0.5">
                    {lastGeneratedCode}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void handleCopyLicense()}
                  className="inline-flex items-center justify-center gap-1.5 min-h-[38px] px-4 rounded-lg bg-[#8B5CF6] text-white text-xs font-semibold"
                >
                  {copiedCode ? (
                    <>
                      <Check className="w-3.5 h-3.5" aria-hidden="true" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                      Copy Code
                    </>
                  )}
                </button>
              </div>
            )}
          </div>

          <div className="space-y-2 pt-3 border-t border-zinc-800">
            <h3 className="text-sm font-semibold text-white">Issued Codes (Hashed Storage)</h3>
            {licenses.length === 0 ? (
              <p className="text-xs text-zinc-400">No licence codes issued yet.</p>
            ) : (
              licenses.map((lic) => (
                <div
                  key={lic.id}
                  className="rounded-xl bg-[#181824] border border-zinc-800 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                >
                  <div>
                    <p className="text-sm font-mono font-semibold text-zinc-100 flex flex-wrap items-center gap-2">
                      <span>{lic.maskedCode}</span>
                      {(lic.saleType || lic.licenseCodePrefix) && (
                        <span
                          className={`font-sans text-[10px] font-bold uppercase px-1.5 py-0.5 rounded border ${
                            lic.saleType === 'paid' || lic.licenseCodePrefix === 'PHM'
                              ? 'bg-[#8B5CF6]/15 border-[#8B5CF6]/40 text-[#C4B5FD]'
                              : 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                          }`}
                        >
                          {lic.saleType === 'paid' || lic.licenseCodePrefix === 'PHM'
                            ? 'PAID'
                            : 'FREE'}
                        </span>
                      )}
                      <span
                        className={`font-sans text-xs font-semibold capitalize ${
                          lic.status === 'unused'
                            ? 'text-[#C4B5FD]'
                            : lic.status === 'redeemed'
                            ? 'text-emerald-400'
                            : 'text-rose-400'
                        }`}
                      >
                        {lic.status}
                      </span>
                    </p>
                    <p className="text-xs text-zinc-400 mt-0.5">
                      {lic.isLifetime ? (
                        <span className="text-[#C4B5FD] font-semibold">∞ {LIFETIME_PLAN_NAME}</span>
                      ) : (
                        <>
                          {lic.planName} ({lic.durationDays}d)
                        </>
                      )}{' '}
                      · Created {formatDateTime(lic.createdAt)}
                      {lic.redeemedBy ? ` · Redeemed by ${lic.redeemedBy}` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 self-start sm:self-auto">
                    {lic.status !== 'revoked' && (
                      <button
                        type="button"
                        onClick={() => void handleRevokeLicense(lic.id)}
                        className="min-h-[34px] px-3 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/35 text-xs font-medium text-amber-200"
                      >
                        {lic.status === 'redeemed' ? 'Revoke & Clear' : 'Revoke'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleDeleteLicense(lic.id)}
                      className="min-h-[34px] px-3 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/35 text-xs font-medium text-rose-300"
                    >
                      Delete
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </section>
      )}

      {/* GLOBAL BROADCAST NOTIFICATIONS TAB */}
      {section === 'notify' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <section className="rounded-2xl bg-[#12121A] border border-zinc-800/85 p-5 space-y-4 h-fit">
            <div>
              <h2 className="text-base font-semibold text-white flex items-center gap-2">
                <Megaphone className="w-4 h-4 text-[#A78BFA]" aria-hidden="true" />
                Send Global Notification
              </h2>
              <p className="text-xs text-zinc-400 mt-0.5 leading-relaxed">
                Reaches every user&apos;s Notifications feed just like a normal notification. Users
                can read, open, or swipe it away individually.
              </p>
            </div>

            <form onSubmit={(e) => void handleSendBroadcast(e)} className="space-y-3">
              <label className="block space-y-1">
                <span className="text-[11px] text-zinc-400">Title</span>
                <input
                  type="text"
                  value={broadcastTitle}
                  onChange={(e) => setBroadcastTitle(e.target.value)}
                  placeholder="e.g. Scheduled update tonight"
                  maxLength={120}
                  required
                  className="w-full min-h-[42px] px-3 rounded-xl bg-[#0D0D14] border border-zinc-800 focus:border-[#8B5CF6] focus:outline-none text-sm text-white placeholder:text-zinc-500"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-[11px] text-zinc-400">Message</span>
                <textarea
                  rows={4}
                  value={broadcastMessage}
                  onChange={(e) => setBroadcastMessage(e.target.value)}
                  placeholder="Write the message everyone should receive..."
                  maxLength={500}
                  required
                  className="w-full px-3 py-2.5 rounded-xl bg-[#0D0D14] border border-zinc-800 focus:border-[#8B5CF6] focus:outline-none text-sm text-white placeholder:text-zinc-500"
                />
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="text-[11px] text-zinc-400">Priority</span>
                  <select
                    value={broadcastSeverity}
                    onChange={(e) =>
                      setBroadcastSeverity(e.target.value === 'important' ? 'important' : 'info')
                    }
                    className="w-full min-h-[40px] px-3 rounded-xl bg-[#0D0D14] border border-zinc-800 text-xs text-white"
                  >
                    <option value="important">Important</option>
                    <option value="info">Standard</option>
                  </select>
                </label>

                <label className="block space-y-1">
                  <span className="text-[11px] text-zinc-400">Open Tab on Tap (Optional)</span>
                  <select
                    value={broadcastLinkTab}
                    onChange={(e) => setBroadcastLinkTab(e.target.value)}
                    className="w-full min-h-[40px] px-3 rounded-xl bg-[#0D0D14] border border-zinc-800 text-xs text-white"
                  >
                    <option value="">None</option>
                    <option value="groups">Groups</option>
                    <option value="pair">Connect</option>
                    <option value="subscription">Subscription</option>
                    <option value="settings">Settings</option>
                    <option value="automation">Automation</option>
                    <option value="security">Security</option>
                    <option value="vault">Vault</option>
                  </select>
                </label>
              </div>

              <button
                type="submit"
                disabled={sendingBroadcast}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 min-h-[42px] px-5 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] disabled:opacity-50 text-white text-xs font-semibold transition-colors cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" aria-hidden="true" />
                {sendingBroadcast ? 'Sending...' : 'Send to Everyone'}
              </button>
            </form>
          </section>

          <section className="rounded-2xl bg-[#12121A] border border-zinc-800/85 p-5 space-y-3">
            <h2 className="text-base font-semibold text-white">Recent Broadcasts</h2>
            {broadcasts.length === 0 ? (
              <p className="text-xs text-zinc-400 py-4">No global notifications sent yet.</p>
            ) : (
              <div className="space-y-2.5 max-h-[460px] overflow-y-auto terminal-scroll pr-1">
                {broadcasts.map((b) => (
                  <div
                    key={b.id}
                    className="rounded-xl bg-[#181824] border border-zinc-800 p-3.5 space-y-1"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-sm font-semibold text-white">{b.title}</p>
                      <span
                        className={`text-[10px] font-semibold uppercase shrink-0 ${
                          b.severity === 'important' ? 'text-amber-300' : 'text-zinc-400'
                        }`}
                      >
                        {b.severity}
                      </span>
                    </div>
                    <p className="text-xs text-zinc-300 leading-relaxed">{b.message}</p>
                    <p className="text-[11px] text-zinc-500 tabular-nums">
                      {formatDateTime(b.createdAt)}
                      {b.linkTab ? ` · opens ${b.linkTab}` : ''}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* PLANS & BANK DETAILS TAB */}
      {section === 'plans' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <section className="rounded-2xl bg-[#12121A] border border-zinc-800/85 p-5 space-y-4">
            <div>
              <h2 className="text-base font-semibold text-white">Customer Plans (Lowest First)</h2>
              <p className="text-xs text-zinc-400 mt-0.5">
                All plans are in Naira (₦), auto-named uniquely, sorted lowest-first, and synced
                straight to your Code Generator & customer screens.
              </p>
            </div>

            {/* 0–90 Price Multiplier Ruler with +1 / −1 buttons & automatic Firestore sync */}
            <div
              data-testid="price-ruler-card"
              className="rounded-xl bg-[#161522] border border-[#8B5CF6]/35 p-3.5 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-semibold text-white">
                    Price Ruler{' '}
                    <span className="text-[#C4B5FD] tabular-nums">
                      Step {rulerStep} · ×{rulerMultiplier.toFixed(1)}
                    </span>
                  </p>
                  <p className="text-[11px] text-zinc-400 tabular-nums">
                    {rulerStep === 0
                      ? 'Base prices (+0%)'
                      : rulerStep === 10
                      ? 'Double base prices (+100%)'
                      : rulerStep === 90
                      ? 'Maximum 10× base prices (+900%)'
                      : `+${rulerStep * 10}% above base prices`}
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  {rulerSyncState === 'saving' && (
                    <span className="text-[10px] font-medium text-amber-300">Syncing...</span>
                  )}
                  {rulerSyncState === 'saved' && (
                    <span className="text-[10px] font-medium text-emerald-300 inline-flex items-center gap-1">
                      <Check className="w-3 h-3" aria-hidden="true" />
                      Synced
                    </span>
                  )}
                  {rulerSyncState === 'error' && (
                    <span className="text-[10px] font-medium text-rose-300">Sync failed</span>
                  )}
                  {rulerStep > 0 && (
                    <button
                      type="button"
                      onClick={() => handleRulerStepChange(0, true)}
                      className="text-[10px] font-medium text-zinc-400 hover:text-white underline underline-offset-2 cursor-pointer"
                    >
                      Back to 0
                    </button>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  data-testid="ruler-minus-1-btn"
                  aria-label="Decrease price ruler by 1"
                  disabled={rulerStep <= PRICING_RULER_MIN_STEP}
                  onClick={() => handleRulerStepChange(rulerStep - 1, true)}
                  className="shrink-0 min-h-[38px] min-w-[44px] px-2.5 rounded-lg bg-[#0D0D14] hover:bg-zinc-800 border border-zinc-700 disabled:opacity-40 text-white text-xs font-semibold inline-flex items-center justify-center gap-0.5 cursor-pointer"
                >
                  <Minus className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>1</span>
                </button>

                <div className="flex-1 min-w-0 space-y-1">
                  <input
                    type="range"
                    data-testid="price-ruler-slider"
                    aria-label="Price multiplier ruler from 0 to 90"
                    min={PRICING_RULER_MIN_STEP}
                    max={PRICING_RULER_MAX_STEP}
                    step={1}
                    value={rulerStep}
                    onChange={(e) => handleRulerStepChange(Number(e.target.value), false)}
                    onPointerUp={(e) =>
                      handleRulerStepChange(Number((e.target as HTMLInputElement).value), true)
                    }
                    className="w-full accent-[#8B5CF6] cursor-pointer h-2 rounded-lg"
                  />
                  <div className="flex items-center justify-between text-[9px] text-zinc-500 font-mono tabular-nums select-none">
                    <span>0·×1</span>
                    <span>10·×2</span>
                    <span>20·×3</span>
                    <span>40·×5</span>
                    <span>60·×7</span>
                    <span>90·×10</span>
                  </div>
                </div>

                <button
                  type="button"
                  data-testid="ruler-plus-1-btn"
                  aria-label="Increase price ruler by 1"
                  disabled={rulerStep >= PRICING_RULER_MAX_STEP}
                  onClick={() => handleRulerStepChange(rulerStep + 1, true)}
                  className="shrink-0 min-h-[38px] min-w-[44px] px-2.5 rounded-lg bg-[#8B5CF6] hover:bg-[#7C3AED] disabled:opacity-40 text-white text-xs font-semibold inline-flex items-center justify-center gap-0.5 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>1</span>
                </button>
              </div>

              {rulerError && (
                <p className="text-[11px] text-rose-300">{rulerError}</p>
              )}
            </div>

            <div className="space-y-2 max-h-[380px] overflow-y-auto terminal-scroll pr-1">
              {sortPlansLowestFirst(plans).map((p) => (
                <div
                  key={p.id}
                  className="rounded-xl bg-[#181824] border border-zinc-800 p-3 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0 space-y-0.5">
                    <p className="text-sm font-semibold text-white truncate">
                      {p.name}{' '}
                      <span className="text-xs font-normal text-zinc-400">
                        · {formatDurationBreakdown(p.durationDays)}
                        {p.durationDays >= 7 ? ` (${p.durationDays}d)` : ''}
                        {!p.active ? ' · hidden' : ''}
                      </span>
                    </p>
                    <p className="text-xs font-semibold text-[#A78BFA] tabular-nums">
                      {formatPlanPrice(p)}
                    </p>
                    {p.description && (
                      <p className="text-[11px] text-zinc-500 line-clamp-2">{p.description}</p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => handleEditPlan(p)}
                    className="shrink-0 min-h-[34px] px-3 rounded-lg bg-[#8B5CF6]/15 hover:bg-[#8B5CF6]/25 border border-[#8B5CF6]/35 text-xs font-medium text-[#C4B5FD] cursor-pointer"
                  >
                    Edit
                  </button>
                </div>
              ))}
            </div>

            <form
              onSubmit={(e) => void handleSavePlan(e)}
              className="space-y-3 pt-4 border-t border-zinc-800"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-white">
                  {editingPlanId ? 'Update Licence Fee' : 'Add Licence Fee'}
                </h3>
                {editingPlanId && (
                  <button
                    type="button"
                    onClick={handleResetPlanForm}
                    className="text-xs text-zinc-400 hover:text-white cursor-pointer"
                  >
                    + Add New Instead
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="text-[11px] text-zinc-400">Amount (₦ Naira — numbers only)</span>
                  <input
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    value={planPrice}
                    onChange={(e) => setPlanPrice(e.target.value.replace(/\D+/g, ''))}
                    placeholder="e.g. 200"
                    required
                    className="w-full min-h-[42px] px-3 rounded-xl bg-[#0D0D14] border border-zinc-800 text-sm text-white tabular-nums"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-[11px] text-zinc-400">Days (numbers only)</span>
                  <input
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    value={planDuration}
                    onChange={(e) => setPlanDuration(e.target.value.replace(/\D+/g, ''))}
                    placeholder="e.g. 1, 7, 8, 30"
                    required
                    className="w-full min-h-[42px] px-3 rounded-xl bg-[#0D0D14] border border-zinc-800 text-sm text-white tabular-nums"
                  />
                </label>
              </div>

              {autoPlanPreview && (
                <div className="rounded-xl bg-[#8B5CF6]/10 border border-[#8B5CF6]/30 p-3 space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-white">
                      {autoPlanPreview.name}
                    </span>
                    <span className="text-[11px] font-medium text-[#C4B5FD] tabular-nums">
                      ₦{Number(planPrice).toLocaleString('en-US')} · {autoPlanPreview.durationLabel}
                    </span>
                  </div>
                  <p className="text-[11px] text-zinc-300 leading-relaxed">
                    {autoPlanPreview.description}
                  </p>
                </div>
              )}

              <label className="inline-flex items-center gap-2 text-xs text-zinc-300">
                <input
                  type="checkbox"
                  checked={planActive}
                  onChange={(e) => setPlanActive(e.target.checked)}
                  className="accent-[#8B5CF6]"
                />
                Visible to customers
              </label>

              <div>
                <button
                  type="submit"
                  disabled={savingPlan}
                  className="min-h-[42px] px-5 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                >
                  {savingPlan ? 'Saving...' : editingPlanId ? 'Update Licence' : 'Save Licence'}
                </button>
              </div>
            </form>

            {/* Discreet tucked-away default price reset utility */}
            <div className="pt-3 border-t border-zinc-800/70">
              {!showResetDefaults ? (
                <div className="flex items-center justify-end">
                  <button
                    type="button"
                    data-testid="toggle-reset-prices-btn"
                    onClick={() => setShowResetDefaults(true)}
                    className="text-[11px] text-zinc-500 hover:text-zinc-300 underline decoration-zinc-700 underline-offset-2 transition-colors cursor-pointer"
                  >
                    Reset price
                  </button>
                </div>
              ) : (
                <div className="rounded-xl bg-[#181824] border border-zinc-700/80 p-3 space-y-2.5">
                  <p className="text-[11px] text-zinc-300 leading-relaxed">
                    Restore all prices back to the {PHANTOM_PRICING_PLANS.length} saved default
                    PHANTOM tiers (1 Day ₦200 up to 1 Year ₦22,000), reset the ruler to 0, and
                    distribute them to all users? You can still edit or add custom licences anytime
                    after.
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      data-testid="confirm-reset-prices-btn"
                      disabled={resettingPlans}
                      onClick={() => void handleResetPlansToDefault()}
                      className="min-h-[34px] px-3.5 rounded-lg bg-amber-600/90 hover:bg-amber-500 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                    >
                      {resettingPlans ? 'Resetting...' : 'Confirm Reset to Default'}
                    </button>
                    <button
                      type="button"
                      disabled={resettingPlans}
                      onClick={() => setShowResetDefaults(false)}
                      className="min-h-[34px] px-3 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-medium cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>
          </section>

          <section className="rounded-2xl bg-[#12121A] border border-zinc-800/85 p-5 space-y-4 h-fit">
            <div>
              <h2 className="text-base font-semibold text-white">Receiving Account & WhatsApp</h2>
              <p className="text-xs text-zinc-400 mt-0.5">
                Shown to customers only AFTER they tap a plan box and start the 5-minute timer.
              </p>
            </div>
            <form onSubmit={(e) => void handleSaveBank(e)} className="space-y-3">
              <label className="block space-y-1">
                <span className="text-[11px] text-zinc-400">Bank / OPay Label</span>
                <input
                  type="text"
                  value={bankForm.bankName}
                  onChange={(e) => setBankForm((p) => ({ ...p, bankName: e.target.value }))}
                  placeholder="e.g. OPay"
                  required
                  className="w-full min-h-[42px] px-3 rounded-xl bg-[#0D0D14] border border-zinc-800 text-sm text-white"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-[11px] text-zinc-400">Account Name</span>
                <input
                  type="text"
                  value={bankForm.accountName}
                  onChange={(e) => setBankForm((p) => ({ ...p, accountName: e.target.value }))}
                  placeholder="Account holder name"
                  required
                  className="w-full min-h-[42px] px-3 rounded-xl bg-[#0D0D14] border border-zinc-800 text-sm text-white"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-[11px] text-zinc-400">Account Number</span>
                <input
                  type="text"
                  value={bankForm.accountNumber}
                  onChange={(e) => setBankForm((p) => ({ ...p, accountNumber: e.target.value }))}
                  placeholder="OPay / bank account number"
                  required
                  className="w-full min-h-[42px] px-3 rounded-xl bg-[#0D0D14] border border-zinc-800 text-sm font-mono text-white tabular-nums"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-[11px] text-zinc-400">
                  Internal WhatsApp Link Number (never shown on website)
                </span>
                <input
                  type="text"
                  value={bankForm.whatsappSupportNumber || OFFICIAL_SUPPORT_WHATSAPP}
                  onChange={(e) =>
                    setBankForm((p) => ({ ...p, whatsappSupportNumber: e.target.value }))
                  }
                  placeholder="WhatsApp destination for Manual Transfer button"
                  className="w-full min-h-[42px] px-3 rounded-xl bg-[#0D0D14] border border-zinc-800 text-sm font-mono text-white tabular-nums"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-[11px] text-zinc-400">Transfer Instructions (Optional)</span>
                <textarea
                  rows={2}
                  value={bankForm.instructions}
                  onChange={(e) => setBankForm((p) => ({ ...p, instructions: e.target.value }))}
                  placeholder="Optional instructions shown with the 5-minute account"
                  className="w-full px-3 py-2 rounded-xl bg-[#0D0D14] border border-zinc-800 text-xs text-white"
                />
              </label>
              <button
                type="submit"
                disabled={savingBank}
                className="min-h-[42px] px-5 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] disabled:opacity-50 text-white text-xs font-semibold"
              >
                {savingBank ? 'Saving Details...' : 'Save Account Details'}
              </button>
            </form>
          </section>
        </div>
      )}

      {/* VIDEO GUIDES TAB */}
      {section === 'videos' && <AdminVideoGuidesPanel authFetch={authFetch} />}

      {/* AUDIT TAB */}
      {section === 'audit' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <section className="rounded-2xl bg-[#12121A] border border-zinc-800/85 p-5 space-y-3">
            <h2 className="text-base font-semibold text-white">Payment & Licence Audit Log</h2>
            {auditLogs.length === 0 ? (
              <p className="text-xs text-zinc-400">No audit entries yet.</p>
            ) : (
              <div className="space-y-2 max-h-[520px] overflow-y-auto terminal-scroll pr-1">
                {auditLogs.map((entry) => (
                  <div
                    key={entry.id}
                    className="rounded-xl bg-[#181824] border border-zinc-800/80 p-3 text-xs space-y-1"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono font-semibold text-[#C4B5FD] uppercase">
                        {entry.action}
                      </span>
                      <span className="text-zinc-500 tabular-nums">
                        {formatDateTime(entry.createdAt)}
                      </span>
                    </div>
                    {entry.note && <p className="text-zinc-300">{entry.note}</p>}
                    <p className="text-zinc-500 font-mono truncate">
                      Actor: {entry.actorUid || '—'} · Target: {entry.uid || '—'}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="rounded-2xl bg-[#12121A] border border-zinc-800/85 p-5 space-y-3">
            <h2 className="text-base font-semibold text-white">Suspension History</h2>
            {suspensionHistory.length === 0 ? (
              <p className="text-xs text-zinc-400">No suspension events recorded.</p>
            ) : (
              <div className="space-y-2 max-h-[520px] overflow-y-auto terminal-scroll pr-1">
                {suspensionHistory.map((item) => (
                  <div
                    key={item.id}
                    className="rounded-xl bg-[#181824] border border-zinc-800/80 p-3 text-xs space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`font-semibold uppercase ${
                          item.action === 'suspended' ? 'text-rose-400' : 'text-emerald-400'
                        }`}
                      >
                        {item.action}
                      </span>
                      <span className="text-zinc-500 tabular-nums">
                        {formatDateTime(item.createdAt)}
                      </span>
                    </div>
                    {item.reason && <p className="text-zinc-300">{item.reason}</p>}
                    <p className="text-zinc-500 font-mono truncate">Target: {item.uid}</p>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* AFFILIATES TAB (Independent Affiliate API — RBAC enforced by backend) */}
      {section === 'affiliates' && (
        <AdminAffiliatesPanel getIdToken={getIdToken ?? (async () => null)} />
      )}

      {/* WhatsApp Direct Message / Broadcast Compose Modal with 48+ templates, auto-links & AI generator */}
      {composeRecipients && (
        <AdminMessageComposeModal
          recipients={composeRecipients}
          message={composeMessage}
          onMessageChange={setComposeMessage}
          adminBotConnected={adminBotConnected}
          sending={sendingWaBroadcast}
          error={composeError}
          onClose={() => setComposeRecipients(null)}
          onSend={() => void handleSendWhatsappBroadcast()}
          authFetch={authFetch}
          currentUid={currentUid}
        />
      )}
    </div>
  );
});
