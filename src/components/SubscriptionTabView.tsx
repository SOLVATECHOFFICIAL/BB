import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Building2,
  CalendarClock,
  Check,
  CheckCircle2,
  Clock3,
  Copy,
  CreditCard,
  ExternalLink,
  History,
  Infinity as InfinityIcon,
  KeyRound,
  MessageCircle,
  RefreshCw,
  ShieldAlert,
  X,
} from 'lucide-react';
import { showErrorPopup } from '../utils/errorPopup';
import { playSound } from '../utils/soundEngine';
import { readLocalCache, writeLocalCache } from '../utils/localSyncCache';
import { SeasonalBanner } from './SeasonalOverlay';
import { PageRefChip } from './PageRefChip';
import { VideoGuideChip } from './VideoGuideChip';
import { useSeason } from '../context/SeasonContext';
import { computeSeasonalPrice } from '../config/update';
import {
  DAY_MS,
  EMPTY_BANK_DETAILS,
  LIFETIME_PLAN_ID,
  OFFICIAL_SUPPORT_WHATSAPP,
  PHANTOM_PRICING_PLANS,
  buildManualPaymentWhatsAppUrl,
  formatCountdownMMSS,
  formatDurationBreakdown,
  formatPlanPrice,
  formatRemainingTime,
  getSubscriptionStatusLabel,
  isPaymentWindowExpired,
  normalizeTransactionReference,
  sortPlansLowestFirst,
  validateLicenseCodeFormat,
  validatePaymentOrderSubmitInput,
  type ActivationHistoryEntry,
  type BankPaymentDetails,
  type CustomerSubscription,
  type PaymentOrder,
  type PaymentSubmission,
  type SubscriptionPlan,
  type SubscriptionStatus,
} from '../utils/subscription';

interface SubscriptionTabViewProps {
  authFetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  cacheKey?: string;
  isAdmin?: boolean;
  emailVerified?: boolean;
  onOpenAdminLicenses?: () => void;
  onDashboardSync?: (info: {
    isAdmin: boolean;
    status: SubscriptionStatus;
    subscription?: CustomerSubscription;
    serverOffsetMs?: number;
  }) => void;
}

interface BillingLocalCache {
  configVersion: number;
  userVersion: number;
  adminConfigured: boolean;
  isAdmin: boolean;
  serverOffsetMs: number;
  subscription: CustomerSubscription | null;
  payments: PaymentSubmission[];
  activationHistory: ActivationHistoryEntry[];
  orders: PaymentOrder[];
  plans: SubscriptionPlan[];
  bankDetails: BankPaymentDetails;
  cachedAt: string;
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

function formatOrderStatusLabel(status: PaymentOrder['status']): string {
  switch (status) {
    case 'awaiting_transfer':
      return 'Awaiting Transfer';
    case 'pending':
      return 'Pending Review';
    case 'approved':
      return 'Approved';
    case 'rejected':
      return 'Rejected';
    case 'window_expired':
      return 'Timer Expired';
    default:
      return status;
  }
}

export const SubscriptionTabView = memo(function SubscriptionTabView({
  authFetch,
  cacheKey = 'default',
  isAdmin = false,
  emailVerified = true,
  onOpenAdminLicenses,
  onDashboardSync,
}: SubscriptionTabViewProps) {
  const storageKey = `phantom_billing_cache_v1:${cacheKey}`;
  const initialCache = useMemo(
    () => readLocalCache<BillingLocalCache>(storageKey),
    [storageKey]
  );
  const versionRef = useRef<{ configVersion: number; userVersion: number }>({
    configVersion: initialCache?.configVersion ?? 0,
    userVersion: initialCache?.userVersion ?? 0,
  });

  const season = useSeason();
  const [loading, setLoading] = useState(() => !initialCache?.plans?.length);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [adminConfigured, setAdminConfigured] = useState(() => initialCache?.adminConfigured ?? true);
  const [serverOffsetMs, setServerOffsetMs] = useState(() => initialCache?.serverOffsetMs ?? 0);
  const [tickNow, setTickNow] = useState(() => Date.now() + (initialCache?.serverOffsetMs ?? 0));

  const [subscription, setSubscription] = useState<CustomerSubscription | null>(
    () => initialCache?.subscription ?? null
  );
  const [plans, setPlans] = useState<SubscriptionPlan[]>(() => initialCache?.plans ?? []);
  const [bankDetails, setBankDetails] = useState<BankPaymentDetails>(
    () => initialCache?.bankDetails ?? EMPTY_BANK_DETAILS
  );
  const [orders, setOrders] = useState<PaymentOrder[]>(() => initialCache?.orders ?? []);
  const [payments, setPayments] = useState<PaymentSubmission[]>(() => initialCache?.payments ?? []);
  const [activationHistory, setActivationHistory] = useState<ActivationHistoryEntry[]>(
    () => initialCache?.activationHistory ?? []
  );

  // Active automatic transfer order — only created & shown AFTER customer taps a plan box
  const [activeOrder, setActiveOrder] = useState<PaymentOrder | null>(null);
  const [creatingOrderPlanId, setCreatingOrderPlanId] = useState<string | null>(null);
  const [orderError, setOrderError] = useState<string | null>(null);
  const [submittedOrder, setSubmittedOrder] = useState<PaymentOrder | null>(null);

  // Strictly 3 fields for automatic OPay transfer submission
  const [senderAccountName, setSenderAccountName] = useState('');
  const [senderBank, setSenderBank] = useState('');
  const [transactionReference, setTransactionReference] = useState('');
  const [submittingOrder, setSubmittingOrder] = useState(false);

  const [licenseInput, setLicenseInput] = useState('');
  const [redeemingLicense, setRedeemingLicense] = useState(false);
  const [confirmLifetimeRedeem, setConfirmLifetimeRedeem] = useState(false);
  const [licenseMessage, setLicenseMessage] = useState<{
    tone: 'ok' | 'error';
    text: string;
  } | null>(null);

  useEffect(() => {
    if (!loadError) return;
    showErrorPopup(loadError, 'Billing Load Failed');
  }, [loadError]);

  useEffect(() => {
    if (!orderError) return;
    showErrorPopup(orderError, 'Payment Error');
    setOrderError(null);
  }, [orderError]);

  useEffect(() => {
    if (licenseMessage?.tone !== 'error') return;
    showErrorPopup(licenseMessage.text, 'Licence Error');
    setLicenseMessage(null);
  }, [licenseMessage]);

  const [copiedAccount, setCopiedAccount] = useState(false);
  const [copiedPaymentId, setCopiedPaymentId] = useState(false);
  const orderPanelRef = useRef<HTMLDivElement | null>(null);
  const plansSectionRef = useRef<HTMLElement | null>(null);

  const loadData = useCallback(
    async (silent = false, knownVersions?: { configVersion: number; userVersion: number }) => {
      const hasCached = plans.length > 0 || Boolean(readLocalCache<BillingLocalCache>(storageKey));
      if (silent || hasCached) setRefreshing(true);
      else setLoading(true);
      setLoadError(null);

      try {
        const [meRes, plansRes, bankRes, ordersRes] = await Promise.all([
          authFetch('/api/subscriptions/me', { cache: 'no-store' }),
          authFetch('/api/subscriptions/plans', { cache: 'no-store' }),
          emailVerified
            ? authFetch('/api/subscriptions/payment-details', { cache: 'no-store' })
            : Promise.resolve(null),
          emailVerified
            ? authFetch('/api/subscriptions/payment-orders', { cache: 'no-store' }).catch(() => null)
            : Promise.resolve(null),
        ]);

        if (!meRes.ok || !plansRes.ok || (emailVerified && bankRes && !bankRes.ok)) {
          throw new Error('Unable to load subscription details from server.');
        }

        const meData = (await meRes.json()) as {
          adminConfigured: boolean;
          isAdmin: boolean;
          serverTime: string;
          subscription: CustomerSubscription;
          payments: PaymentSubmission[];
          activationHistory?: ActivationHistoryEntry[];
        };
        const plansData = (await plansRes.json()) as {
          plans: SubscriptionPlan[];
          adminConfigured: boolean;
        };
        const bankData =
          bankRes && bankRes.ok
            ? ((await bankRes.json()) as {
                details: BankPaymentDetails;
                adminConfigured: boolean;
              })
            : { details: EMPTY_BANK_DETAILS, adminConfigured: true };
        const ordersData =
          ordersRes && ordersRes.ok
            ? ((await ordersRes.json()) as { orders?: PaymentOrder[] })
            : { orders: [] };

        const serverMs = Date.parse(meData.serverTime);
        let computedOffsetMs = 0;
        if (Number.isFinite(serverMs)) {
          computedOffsetMs = serverMs - Date.now();
          setServerOffsetMs(computedOffsetMs);
          setTickNow(serverMs);
        }

        // Defensively guarantee Unlimited/Lifetime is NEVER rendered on the customer page
        // Always sorted lowest price first
        const customerPlans = sortPlansLowestFirst(
          (Array.isArray(plansData.plans) && plansData.plans.length > 0
            ? plansData.plans
            : PHANTOM_PRICING_PLANS
          ).filter((p) => p.active && p.id !== LIFETIME_PLAN_ID)
        );

        const nextPayments = Array.isArray(meData.payments) ? meData.payments : [];
        const nextOrders = Array.isArray(ordersData.orders) ? ordersData.orders : [];
        const nextHistory = Array.isArray(meData.activationHistory)
          ? meData.activationHistory
          : [];
        const nextBankDetails: BankPaymentDetails = {
          ...EMPTY_BANK_DETAILS,
          ...(bankData.details || {}),
          whatsappSupportNumber:
            bankData.details?.whatsappSupportNumber?.trim() || OFFICIAL_SUPPORT_WHATSAPP,
        };

        setAdminConfigured(Boolean(meData.adminConfigured));
        setSubscription(meData.subscription);
        setPayments(nextPayments);
        setOrders(nextOrders);
        setActivationHistory(nextHistory);
        setPlans(customerPlans);
        setBankDetails(nextBankDetails);

        const nextVersions = knownVersions ?? versionRef.current;
        versionRef.current = nextVersions;
        writeLocalCache<BillingLocalCache>(storageKey, {
          configVersion: nextVersions.configVersion,
          userVersion: nextVersions.userVersion,
          adminConfigured: Boolean(meData.adminConfigured),
          isAdmin: Boolean(meData.isAdmin),
          serverOffsetMs: computedOffsetMs,
          subscription: meData.subscription,
          payments: nextPayments,
          activationHistory: nextHistory,
          orders: nextOrders,
          plans: customerPlans,
          bankDetails: nextBankDetails,
          cachedAt: new Date().toISOString(),
        });

        onDashboardSync?.({
          isAdmin: Boolean(meData.isAdmin),
          status: meData.subscription?.status ?? 'none',
          subscription: meData.subscription,
          serverOffsetMs: computedOffsetMs,
        });
      } catch (err) {
        setLoadError(
          err instanceof Error ? err.message : 'Unable to load subscription details.'
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [authFetch, emailVerified, onDashboardSync, plans.length, storageKey]
  );

  // Instant cached view + zero-DB-read real-time version check (polls only while visible)
  useEffect(() => {
    let cancelled = false;
    const syncIfChanged = async () => {
      if (document.hidden) return;
      try {
        const res = await authFetch('/api/sync-version', { cache: 'no-store' });
        if (!res.ok || cancelled) return;
        const payload = (await res.json()) as {
          configVersion?: number;
          userVersion?: number;
        };
        const remoteConfig =
          typeof payload.configVersion === 'number' ? payload.configVersion : 0;
        const remoteUser =
          typeof payload.userVersion === 'number' ? payload.userVersion : 0;
        const cached = readLocalCache<BillingLocalCache>(storageKey);
        const changed =
          !cached ||
          !cached.plans?.length ||
          remoteConfig !== versionRef.current.configVersion ||
          remoteUser !== versionRef.current.userVersion;
        if (changed && !cancelled) {
          await loadData(Boolean(cached?.plans?.length), {
            configVersion: remoteConfig,
            userVersion: remoteUser,
          });
        }
      } catch {
        if (!readLocalCache<BillingLocalCache>(storageKey) && !cancelled) {
          await loadData(false);
        }
      }
    };
    void syncIfChanged();
    const id = window.setInterval(() => {
      void syncIfChanged();
    }, 20_000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [authFetch, loadData, storageKey]);

  const activeTrialExpiryMs =
    subscription?.status === 'trial_active' &&
    (subscription.trialExpiresAt || subscription.expiresAt)
      ? Date.parse((subscription.trialExpiresAt || subscription.expiresAt)!)
      : null;

  const hasLiveCountdown =
    subscription?.status === 'trial_active' || activeOrder?.status === 'awaiting_transfer';

  useEffect(() => {
    const intervalMs = hasLiveCountdown ? 1_000 : 30_000;
    const id = window.setInterval(() => {
      setTickNow(Date.now() + serverOffsetMs);
    }, intervalMs);
    return () => window.clearInterval(id);
  }, [serverOffsetMs, hasLiveCountdown]);

  // Re-sync with server once the active 30-minute trial countdown hits 00:00
  const trialExpirySyncedRef = useRef<number | null>(null);
  useEffect(() => {
    if (
      subscription?.status === 'trial_active' &&
      activeTrialExpiryMs !== null &&
      tickNow >= activeTrialExpiryMs &&
      trialExpirySyncedRef.current !== activeTrialExpiryMs
    ) {
      trialExpirySyncedRef.current = activeTrialExpiryMs;
      void loadData(true);
    }
  }, [subscription?.status, activeTrialExpiryMs, tickNow, loadData]);

  const status: SubscriptionStatus = subscription?.status ?? 'none';
  const isLifetimeActive = Boolean(subscription?.isLifetime) && status === 'active';
  const statusLabel = isLifetimeActive ? '∞ Lifetime Licence' : getSubscriptionStatusLabel(status);

  const supportNumberDisplay =
    bankDetails.whatsappSupportNumber?.trim() || OFFICIAL_SUPPORT_WHATSAPP;

  const manualWhatsAppUrl = useMemo(
    () =>
      buildManualPaymentWhatsAppUrl({
        supportNumber: supportNumberDisplay,
        planName: activeOrder?.planName || null,
        amountLabel: activeOrder
          ? formatPlanPrice({ price: activeOrder.expectedAmount, currency: activeOrder.currency })
          : null,
        orderId: activeOrder?.id || null,
      }),
    [supportNumberDisplay, activeOrder]
  );

  const activeOrderExpired = activeOrder
    ? activeOrder.status === 'window_expired' ||
      isPaymentWindowExpired(activeOrder.windowExpiresAt, tickNow)
    : false;

  const statusAccentClass =
    status === 'active'
      ? isLifetimeActive
        ? 'text-[#C4B5FD]'
        : 'text-emerald-400'
      : status === 'trial_active'
      ? 'text-[#C4B5FD]'
      : status === 'pending_payment'
      ? 'text-amber-300'
      : status === 'trial_expired' || status === 'expired' || status === 'suspended'
      ? 'text-rose-400'
      : 'text-zinc-300';

  const handleTapPlan = async (plan: SubscriptionPlan) => {
    if (!emailVerified) {
      setOrderError(
        'Please verify your email address in the top banner first before starting a payment order.'
      );
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    if (status === 'suspended') {
      setOrderError('Your account is suspended. Contact customer care for assistance.');
      return;
    }
    setOrderError(null);
    setSubmittedOrder(null);
    setCreatingOrderPlanId(plan.id);
    try {
      const res = await authFetch('/api/subscriptions/payment-orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ planId: plan.id }),
      });
      const data = await res.json();
      if (!res.ok) {
        setActiveOrder(null);
        setOrderError(
          data.error ||
            'Automatic transfer is unavailable right now. Use the Manual Transfer button below or try again shortly.'
        );
        orderPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        return;
      }

      const serverMs = Date.parse(data.serverTime || '');
      if (Number.isFinite(serverMs)) {
        setServerOffsetMs(serverMs - Date.now());
        setTickNow(serverMs);
      }

      setActiveOrder(data.order as PaymentOrder);
      setSenderAccountName('');
      setSenderBank('');
      setTransactionReference('');
      window.setTimeout(() => {
        orderPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 60);
    } catch {
      setOrderError('Network error while starting your 5-minute payment window.');
    } finally {
      setCreatingOrderPlanId(null);
    }
  };

  const handleCopyAccountNumber = async () => {
    if (!bankDetails.accountNumber) return;
    try {
      await navigator.clipboard.writeText(bankDetails.accountNumber);
      setCopiedAccount(true);
      window.setTimeout(() => setCopiedAccount(false), 2000);
    } catch {
      // Ignore clipboard failures
    }
  };

  const handleCopyPaymentIdentifier = async (value: string) => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopiedPaymentId(true);
      window.setTimeout(() => setCopiedPaymentId(false), 2000);
    } catch {
      // Ignore clipboard failures
    }
  };

  const handleSubmitOrder = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!activeOrder) return;
    setOrderError(null);

    if (activeOrderExpired) {
      setOrderError('Your 5-minute payment window has expired. Tap the plan box to start a fresh timer.');
      return;
    }

    const cleanBank = senderBank.trim();
    if (cleanBank.length < 2) {
      setOrderError("Enter the bank you sent the transfer from (e.g. OPay, GTBank, Access).");
      return;
    }

    const cleanRef = transactionReference.trim();
    if (!cleanRef) {
      setOrderError('Enter the transaction reference from your transfer receipt.');
      return;
    }
    const refCheck = normalizeTransactionReference(cleanRef);
    if (!refCheck.valid) {
      setOrderError(refCheck.error);
      return;
    }

    const validated = validatePaymentOrderSubmitInput({
      senderAccountName,
      senderBank: cleanBank,
      transactionReference: refCheck.normalized,
    });
    if (!validated.valid) {
      setOrderError(validated.error);
      return;
    }

    setSubmittingOrder(true);
    try {
      const res = await authFetch(
        `/api/subscriptions/payment-orders/${encodeURIComponent(activeOrder.id)}/submit`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            senderAccountName: validated.data.senderAccountName,
            senderBank: validated.data.senderBank,
            transactionReference: validated.data.transactionReference,
          }),
        }
      );
      const data = await res.json();
      if (!res.ok) {
        playSound('error');
        setOrderError(data.error || 'Could not submit transfer details.');
        return;
      }

      playSound('success');
      setSubmittedOrder(data.order as PaymentOrder);
      setActiveOrder(null);
      setSenderAccountName('');
      setSenderBank('');
      setTransactionReference('');
      await loadData(true);
    } catch {
      playSound('error');
      setOrderError('Network error while submitting your transfer details.');
    } finally {
      setSubmittingOrder(false);
    }
  };

  const handleRedeemLicense = async (event: React.FormEvent) => {
    event.preventDefault();
    setLicenseMessage(null);
    if (!emailVerified) {
      setLicenseMessage({
        tone: 'error',
        text: 'Please verify your email address in the top banner first before redeeming a licence code.',
      });
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    const err = validateLicenseCodeFormat(licenseInput);
    if (err) {
      setLicenseMessage({ tone: 'error', text: err });
      return;
    }

    if (subscription?.isLifetime && !confirmLifetimeRedeem) {
      setConfirmLifetimeRedeem(true);
      setLicenseMessage({
        tone: 'error',
        text: 'Your account already has Unlimited (Lifetime) access. Redeeming another code will consume the code while keeping your Unlimited access intact — tap Redeem again if you are sure.',
      });
      return;
    }
    setConfirmLifetimeRedeem(false);

    setRedeemingLicense(true);
    try {
      const res = await authFetch('/api/subscriptions/redeem-license', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: licenseInput }),
      });
      const data = await res.json();
      if (!res.ok) {
        playSound('error');
        setLicenseMessage({
          tone: 'error',
          text: data.error || 'Licence code could not be redeemed.',
        });
        return;
      }
      playSound('success');
      setLicenseInput('');
      setLicenseMessage({
        tone: 'ok',
        text: data.isLifetime
          ? `∞ Lifetime licence activated — never expires${
              data.reconnected ? ' and WhatsApp reconnection started.' : '.'
            }`
          : `${data.planName} (+${data.durationDays} days) applied on top of any remaining time${
              data.expiresAtIso || data.expiresAt
                ? ` — expires ${formatDateTime(data.expiresAtIso || data.expiresAt)}`
                : ''
            }${data.reconnected ? ' and WhatsApp reconnection started.' : '.'}`,
      });
      await loadData(true);
    } catch {
      playSound('error');
      setLicenseMessage({
        tone: 'error',
        text: 'Network error while redeeming licence code.',
      });
    } finally {
      setRedeemingLicense(false);
    }
  };

  const handleCancelActiveOrder = () => {
    setActiveOrder(null);
    setOrderError(null);
    setSenderAccountName('');
    setSenderBank('');
    setTransactionReference('');
  };

  if (loading) {
    return (
      <div className="space-y-4 phantom-view-enter" data-testid="subscription-loading">
        <div className="rounded-2xl bg-[#12121A] border border-zinc-800/80 p-6 animate-pulse space-y-3">
          <div className="h-5 w-44 rounded bg-zinc-800" />
          <div className="h-4 w-72 rounded bg-zinc-800/70" />
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-2">
            {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
              <div key={i} className="h-20 rounded-xl bg-[#181824]" />
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (isAdmin) {
    return (
      <div className="max-w-2xl mx-auto space-y-5 phantom-view-enter" data-testid="admin-unlimited-subscription-card">
        <div className="rounded-2xl bg-[#12121A] border border-[#8B5CF6]/40 p-6 sm:p-8 space-y-5">
          <div className="flex items-start gap-4">
            <div className="w-12 h-12 rounded-xl bg-[#8B5CF6]/20 border border-[#8B5CF6]/40 flex items-center justify-center shrink-0">
              <InfinityIcon className="w-6 h-6 text-[#C4B5FD]" aria-hidden="true" />
            </div>
            <div className="space-y-1">
              <p className="text-xs font-semibold uppercase tracking-wider text-[#A78BFA]">
                Administrator Access
              </p>
              <h1 className="text-xl sm:text-2xl font-bold text-white">
                ∞ Admin Unlimited
              </h1>
              <p className="text-sm text-zinc-400 leading-relaxed">
                Administrators automatically have unlimited access and never need to buy or
                redeem a licence code. Use the Admin Console to generate codes for customers.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            {onOpenAdminLicenses && (
              <button
                type="button"
                onClick={onOpenAdminLicenses}
                className="inline-flex items-center gap-2 min-h-[42px] px-5 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-sm font-semibold transition-colors cursor-pointer"
              >
                <KeyRound className="w-4 h-4" aria-hidden="true" />
                Generate Licence Codes
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6 phantom-view-enter" data-testid="subscription-view">
      {/* Header Row */}
      <div className="sticky top-[var(--phantom-sticky-top,56px)] lg:top-[var(--phantom-sticky-top-lg,64px)] z-20 w-full max-w-full min-w-0 pt-2 pb-2 bg-[#09090F]/95 backdrop-blur-md border-b border-white/[0.06] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="text-xl sm:text-2xl font-bold text-white tracking-tight">
              Subscription & Billing
            </h1>
            <PageRefChip tab="subscription" refTag="subscription_page" label="Link" className="!min-h-[26px] !py-0.5 !px-2 !text-[10px]" />
            <VideoGuideChip placement="subscription" />
          </div>
          <p className="text-xs sm:text-sm text-zinc-400 mt-0.5">
            Tap a plan to start a 5-minute transfer window, message customer care, or redeem a code.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadData(true)}
          disabled={refreshing}
          className="self-start sm:self-auto inline-flex items-center gap-2 min-h-[38px] px-3.5 py-1.5 rounded-xl bg-[#181824] hover:bg-[#202030] border border-zinc-700/80 text-xs font-medium text-zinc-200 transition-colors disabled:opacity-60 shrink-0"
        >
          <RefreshCw
            className={`w-3.5 h-3.5 text-[#A78BFA] ${refreshing ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          {refreshing ? 'Refreshing...' : 'Refresh'}
        </button>
      </div>

      {loadError && (
        <div className="rounded-2xl bg-rose-500/10 border border-rose-500/30 p-4 flex items-center justify-between gap-3">
          <p className="text-sm text-rose-200">Unable to load billing data.</p>
          <button
            type="button"
            onClick={() => showErrorPopup(loadError, 'Billing Load Failed')}
            className="text-xs font-semibold text-rose-300 hover:text-white underline shrink-0"
          >
            View Error
          </button>
        </div>
      )}

      {!adminConfigured && (
        <div className="rounded-2xl bg-amber-500/10 border border-amber-500/30 p-4 flex items-start gap-3">
          <ShieldAlert className="w-5 h-5 text-amber-300 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="space-y-1 text-sm">
            <p className="font-semibold text-amber-200">
              Billing Temporarily Unavailable
            </p>
            <p className="text-amber-100/85 text-xs leading-relaxed">
              Automated orders and licence activation will be available again shortly.
            </p>
          </div>
        </div>
      )}

      <SeasonalBanner enabled={season.enabled} config={season.activeUpdate} />

      {/* Current Subscription Summary Card */}
      <section className="rounded-2xl bg-[#12121A] border border-[#8B5CF6]/30 p-5 sm:p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="w-11 h-11 rounded-xl bg-[#8B5CF6]/15 border border-[#8B5CF6]/35 flex items-center justify-center shrink-0">
              {isLifetimeActive ? (
                <InfinityIcon className="w-5 h-5 text-[#C4B5FD]" aria-hidden="true" />
              ) : (
                <CreditCard className="w-5 h-5 text-[#A78BFA]" aria-hidden="true" />
              )}
            </div>
            <div>
              <p className="text-xs font-medium text-zinc-400">Current Subscription</p>
              <h2 className="text-lg font-bold text-white mt-0.5 flex items-center gap-2">
                {isLifetimeActive ? (
                  <>
                    <span className="text-[#C4B5FD]">∞</span>
                    <span>Lifetime</span>
                  </>
                ) : (
                  subscription?.planName || 'No active plan'
                )}
              </h2>
              <p className={`text-xs font-semibold mt-1 ${statusAccentClass}`}>
                Status: {statusLabel}
              </p>
            </div>
          </div>

          {!isLifetimeActive && (
            <button
              type="button"
              onClick={() =>
                plansSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
              }
              disabled={status === 'suspended'}
              className="min-h-[40px] px-5 py-2 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] disabled:opacity-50 text-white text-xs font-semibold transition-colors"
            >
              {status === 'active' || status === 'trial_active'
                ? 'Extend Plan'
                : 'Choose a Plan'}
            </button>
          )}
        </div>

        {/* One-Time 30-Minute Free Trial Countdown */}
        {status === 'trial_active' && (
          <div
            data-testid="trial-countdown-card"
            className="rounded-xl bg-[#19142B] border border-[#8B5CF6]/45 p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
          >
            <div className="flex items-start gap-3">
              <Clock3 className="w-5 h-5 text-[#A78BFA] shrink-0 mt-0.5" aria-hidden="true" />
              <div className="space-y-0.5">
                <p className="text-sm font-semibold text-white">One-Time 30-Minute Free Trial</p>
                <p className="text-xs text-zinc-300 leading-relaxed">
                  Tracked securely on the server — refreshing or signing out will not reset this
                  timer. Any licence you activate stacks on top of remaining trial time.
                </p>
              </div>
            </div>
            <div className="sm:text-right shrink-0">
              <p
                data-testid="trial-countdown-value"
                className="text-2xl font-mono font-bold text-[#C4B5FD] tabular-nums tracking-wider"
              >
                {formatCountdownMMSS(
                  subscription?.trialExpiresAt || subscription?.expiresAt || null,
                  tickNow
                )}
              </p>
              <p className="text-[11px] text-zinc-400">MM:SS left</p>
            </div>
          </div>
        )}

        {/* Suspended Notice */}
        {status === 'suspended' && (
          <div className="rounded-xl bg-rose-500/10 border border-rose-500/35 p-4 flex items-start gap-3">
            <ShieldAlert className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
            <div className="space-y-0.5 text-xs">
              <p className="font-semibold text-rose-200">Account Suspended</p>
              <p className="text-rose-200/85 leading-relaxed">
                {subscription?.suspendedReason ||
                  'Your account is currently suspended. Contact customer care for reinstatement.'}
              </p>
            </div>
          </div>
        )}

        {/* Expired / Trial Expired Notice */}
        {(status === 'trial_expired' || status === 'expired') && (
          <div
            data-testid="licence-required-banner"
            className="rounded-xl bg-rose-500/10 border border-rose-500/30 p-4 flex items-start gap-3"
          >
            <ShieldAlert className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
            <div className="space-y-0.5 text-xs">
              <p className="font-semibold text-rose-200">
                {status === 'trial_expired'
                  ? 'Your 30-minute free trial has expired. Choose a plan below to continue.'
                  : 'Your PHANTOM licence has expired. Renew below to resume bot access.'}
              </p>
              <p className="text-rose-200/80 leading-relaxed">
                Your encrypted WhatsApp session backup is safely preserved for quick reconnection.
              </p>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="rounded-xl bg-[#181824] border border-zinc-800/80 p-3.5">
            <p className="text-[11px] text-zinc-400">Activation Date</p>
            <p className="text-sm font-medium text-zinc-100 mt-1 tabular-nums">
              {formatDateTime(subscription?.activatedAt ?? null)}
            </p>
          </div>
          <div className="rounded-xl bg-[#181824] border border-zinc-800/80 p-3.5">
            <p className="text-[11px] text-zinc-400">Expiration Date</p>
            <p className="text-sm font-medium text-zinc-100 mt-1 tabular-nums">
              {isLifetimeActive ? '∞ Never' : formatDateTime(subscription?.expiresAt ?? null)}
            </p>
          </div>
          <div className="rounded-xl bg-[#181824] border border-zinc-800/80 p-3.5">
            <p className="text-[11px] text-zinc-400 flex items-center gap-1.5">
              <CalendarClock className="w-3.5 h-3.5 text-[#A78BFA]" aria-hidden="true" />
              Remaining Time
            </p>
            <p className="text-sm font-semibold text-white mt-1 tabular-nums">
              {isLifetimeActive
                ? '∞ Lifetime'
                : status === 'trial_active'
                ? `${formatCountdownMMSS(
                    subscription?.trialExpiresAt || subscription?.expiresAt || null,
                    tickNow
                  )} remaining`
                : status === 'active'
                ? formatRemainingTime(subscription?.expiresAt ?? null, tickNow)
                : status === 'trial_expired'
                ? 'Trial Expired'
                : status === 'expired'
                ? 'Expired'
                : '—'}
            </p>
          </div>
        </div>
      </section>

      {/* Compact 8-Plan Boxes — No Unlimited/Lifetime ever displayed here */}
      <section ref={plansSectionRef} className="space-y-3 scroll-mt-20">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-semibold text-white">Choose a Plan</h2>
            {season.enabled && season.activeUpdate.discountPercent > 0 && (
              <span className="inline-flex items-center rounded-md bg-amber-400/15 border border-amber-300/35 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-amber-200 tabular-nums">
                {season.activeUpdate.badgeText}
              </span>
            )}
          </div>
          <span className="text-xs text-zinc-400">
            The longer you buy, the cheaper per day · tap any box to pay
          </span>
        </div>

        <div
          className="grid grid-cols-2 sm:grid-cols-4 gap-2.5"
          data-testid="compact-plans-grid"
        >
          {plans.map((plan) => {
            const isActiveBox = activeOrder?.planId === plan.id;
            const isCreating = creatingOrderPlanId === plan.id;
            const pricing = computeSeasonalPrice(
              typeof plan.price === 'number' ? plan.price : 0,
              season.enabled,
              season.activeUpdate
            );
            const finalPriceLabel = pricing.hasDiscount
              ? formatPlanPrice({ ...plan, price: pricing.finalPrice })
              : formatPlanPrice(plan);
            const basePriceLabel = formatPlanPrice(plan);
            return (
              <button
                key={plan.id}
                type="button"
                disabled={Boolean(creatingOrderPlanId) || status === 'suspended'}
                onClick={() => void handleTapPlan(plan)}
                className={`group min-w-0 text-left rounded-xl p-3 sm:p-3.5 border transition-all disabled:opacity-60 ${
                  isActiveBox
                    ? 'bg-[#19142B] border-[#8B5CF6] ring-1 ring-[#8B5CF6]/50'
                    : 'bg-[#12121A] border-zinc-800/90 hover:border-[#8B5CF6]/60 hover:bg-[#171526]'
                }`}
              >
                <div className="flex items-start justify-between gap-1">
                  <span className="text-xs font-semibold text-zinc-200 group-hover:text-white truncate">
                    {plan.name}
                  </span>
                  <span className="text-[10px] font-mono text-zinc-400 shrink-0 tabular-nums">
                    {plan.durationDays}d
                  </span>
                </div>
                <p className="text-[10px] text-zinc-400 truncate mt-0.5">
                  {formatDurationBreakdown(plan.durationDays)}
                </p>
                {pricing.hasDiscount && !isCreating ? (
                  <div className="mt-1.5 space-y-0.5">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[11px] font-medium text-zinc-500 line-through tabular-nums">
                        {basePriceLabel}
                      </span>
                      <span className="text-[9px] font-bold uppercase tracking-wide text-amber-300 tabular-nums">
                        -{pricing.discountPercent}%
                      </span>
                    </div>
                    <p className="text-base sm:text-lg font-bold text-[#C4B5FD] tabular-nums leading-tight break-words">
                      {finalPriceLabel}
                    </p>
                  </div>
                ) : (
                  <p className="text-base sm:text-lg font-bold text-[#C4B5FD] tabular-nums mt-1.5 leading-tight break-words">
                    {isCreating ? 'Opening...' : finalPriceLabel}
                  </p>
                )}
                {!isCreating && typeof plan.price === 'number' && plan.price > 0 && plan.durationDays > 1 && (
                  <p className="text-[10px] text-emerald-300/80 tabular-nums mt-0.5">
                    ~₦{Math.round((pricing.hasDiscount ? pricing.finalPrice : plan.price) / plan.durationDays).toLocaleString('en-US')}/day
                  </p>
                )}
              </button>
            );
          })}
        </div>
      </section>

      {/* Active Automatic 5-Minute Transfer Panel (ONLY shown after user taps a plan box) */}
      <div ref={orderPanelRef} className="scroll-mt-20 space-y-4">
        {orderError && !activeOrder && (
          <div className="rounded-2xl bg-rose-500/10 border border-rose-500/35 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5 text-xs text-rose-200">
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
              <p className="leading-relaxed">{orderError}</p>
            </div>
            {manualWhatsAppUrl && (
              <a
                href={manualWhatsAppUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="shrink-0 inline-flex items-center justify-center gap-1.5 min-h-[38px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold transition-colors"
              >
                <MessageCircle className="w-3.5 h-3.5" aria-hidden="true" />
                Manual Transfer
              </a>
            )}
          </div>
        )}

        {submittedOrder && (
          <div
            data-testid="payment-pending-confirmation"
            className="rounded-2xl bg-[#151324] border border-emerald-500/40 p-5 space-y-3"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
                <div className="space-y-1">
                  <h3 className="text-sm font-bold text-white">Transfer Submitted — Pending Review</h3>
                  <p className="text-xs text-zinc-300 leading-relaxed">
                    Your payment for <span className="text-white font-semibold">{submittedOrder.planName}</span> (
                    {formatPlanPrice({
                      price: submittedOrder.expectedAmount,
                      currency: submittedOrder.currency,
                    })}
                    ) is queued for admin approval. Your licence will activate automatically once verified.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSubmittedOrder(null)}
                aria-label="Dismiss confirmation"
                className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800/80"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs pt-1">
              {submittedOrder.paymentIdentifier && (
                <div className="rounded-lg bg-[#12121A] border border-[#8B5CF6]/35 p-2.5">
                  <p className="text-zinc-500">Payment ID</p>
                  <p className="text-[#C4B5FD] font-mono font-bold tracking-wider mt-0.5">
                    {submittedOrder.paymentIdentifier}
                  </p>
                </div>
              )}
              <div className="rounded-lg bg-[#12121A] border border-zinc-800 p-2.5">
                <p className="text-zinc-500">Sender Account Name</p>
                <p className="text-zinc-100 font-medium mt-0.5 truncate">
                  {submittedOrder.senderAccountName || '—'}
                </p>
              </div>
              <div className="rounded-lg bg-[#12121A] border border-zinc-800 p-2.5">
                <p className="text-zinc-500">Sender Bank</p>
                <p className="text-zinc-100 font-medium mt-0.5 truncate">
                  {submittedOrder.senderBank || '—'}
                </p>
              </div>
              <div className="rounded-lg bg-[#12121A] border border-zinc-800 p-2.5">
                <p className="text-zinc-500">Bank Reference</p>
                <p className="text-[#C4B5FD] font-mono font-medium mt-0.5 break-all">
                  {submittedOrder.transactionReference || '—'}
                </p>
              </div>
            </div>
          </div>
        )}

        {activeOrder && (
          <section
            data-testid="active-payment-order-panel"
            className="rounded-2xl bg-[#151324] border border-[#8B5CF6]/55 p-5 sm:p-6 space-y-5"
          >
            {/* Top Bar: Plan + 5-Minute Countdown */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-zinc-800/90">
              <div className="flex items-start gap-3">
                <div className="w-9 h-9 rounded-xl bg-[#8B5CF6]/20 border border-[#8B5CF6]/40 flex items-center justify-center shrink-0">
                  <Building2 className="w-4 h-4 text-[#C4B5FD]" aria-hidden="true" />
                </div>
                <div>
                  <h2 className="text-base font-bold text-white">
                    Pay {formatPlanPrice({ price: activeOrder.expectedAmount, currency: activeOrder.currency })} for{' '}
                    {activeOrder.planName}
                  </h2>
                  <p className="text-xs text-zinc-400 mt-0.5">
                    Transfer the exact amount before the timer runs out, then submit the 3 fields below.
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-3 self-start sm:self-auto">
                <div
                  className={`rounded-xl px-3.5 py-2 border text-right ${
                    activeOrderExpired
                      ? 'bg-rose-500/10 border-rose-500/40'
                      : 'bg-[#0D0D14] border-[#8B5CF6]/40'
                  }`}
                >
                  <p className="text-[10px] uppercase tracking-wider text-zinc-400">Time Left</p>
                  <p
                    data-testid="payment-order-countdown"
                    className={`text-lg font-mono font-bold tabular-nums leading-tight ${
                      activeOrderExpired ? 'text-rose-400' : 'text-[#C4B5FD]'
                    }`}
                  >
                    {activeOrderExpired
                      ? '00:00'
                      : formatCountdownMMSS(activeOrder.windowExpiresAt, tickNow)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleCancelActiveOrder}
                  className="p-2 rounded-xl bg-[#0D0D14] hover:bg-zinc-800 border border-zinc-800 text-zinc-400 hover:text-white transition-colors"
                  aria-label="Cancel and choose another plan"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Receiving Account Box — ONLY visible inside an active tapped order */}
            {bankDetails.configured && (
              <div className="rounded-xl bg-[#0D0D14] border border-zinc-800 p-4 space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
                  <div>
                    <p className="text-[11px] text-zinc-500">Bank / OPay</p>
                    <p className="font-semibold text-white mt-0.5">{bankDetails.bankName}</p>
                  </div>
                  <div>
                    <p className="text-[11px] text-zinc-500">Account Name</p>
                    <p className="font-semibold text-white mt-0.5">{bankDetails.accountName}</p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-zinc-800/80">
                  <div>
                    <p className="text-[11px] text-zinc-500">Account Number</p>
                    <p className="text-lg font-mono font-bold text-[#C4B5FD] tracking-wider tabular-nums mt-0.5">
                      {bankDetails.accountNumber}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleCopyAccountNumber()}
                    className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 rounded-lg bg-[#8B5CF6]/15 hover:bg-[#8B5CF6]/25 border border-[#8B5CF6]/35 text-xs font-medium text-[#C4B5FD] transition-colors"
                  >
                    {copiedAccount ? (
                      <>
                        <Check className="w-3.5 h-3.5" aria-hidden="true" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                        Copy Number
                      </>
                    )}
                  </button>
                </div>
                {bankDetails.instructions && (
                  <p className="text-xs text-zinc-400 leading-relaxed pt-1">
                    {bankDetails.instructions}
                  </p>
                )}
              </div>
            )}

            {/* Backend-generated unique 10-character payment identifier (never generated client-side) */}
            {activeOrder.paymentIdentifier && (
              <div
                data-testid="active-payment-identifier-card"
                className="rounded-xl bg-[#8B5CF6]/10 border border-[#8B5CF6]/45 p-4 space-y-2.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <div className="min-w-0">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-[#A78BFA]">
                      Unique Payment ID (Remark / Narration)
                    </p>
                    <p
                      data-testid="active-payment-identifier-value"
                      className="text-xl font-mono font-bold text-white tracking-[0.14em] tabular-nums mt-0.5 select-all"
                    >
                      {activeOrder.paymentIdentifier}
                    </p>
                  </div>
                  <button
                    type="button"
                    data-testid="copy-payment-identifier-btn"
                    onClick={() => void handleCopyPaymentIdentifier(activeOrder.paymentIdentifier || '')}
                    className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 rounded-lg bg-[#8B5CF6] hover:bg-[#7C3AED] text-xs font-semibold text-white transition-colors"
                  >
                    {copiedPaymentId ? (
                      <>
                        <Check className="w-3.5 h-3.5" aria-hidden="true" />
                        Copied ID
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                        Copy Payment ID
                      </>
                    )}
                  </button>
                </div>
                <p className="text-xs text-zinc-300 leading-relaxed">
                  Paste this 10-character code in your bank app&apos;s <strong className="text-white">transfer remark / narration / description</strong> so we can match your payment accurately. It is <strong className="text-white">not</strong> your bank transaction reference — enter the bank receipt&apos;s reference/session ID in the <em>Transaction Reference</em> field below.
                </p>
              </div>
            )}

            {activeOrderExpired ? (
              <div className="rounded-xl bg-rose-500/10 border border-rose-500/35 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <p className="text-xs text-rose-200 leading-relaxed">
                  The 5-minute transfer window expired. Start a fresh timer before sending money.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    const matched = plans.find((p) => p.id === activeOrder.planId);
                    if (matched) void handleTapPlan(matched);
                  }}
                  className="shrink-0 min-h-[38px] px-4 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-xs font-semibold"
                >
                  Start Fresh 5-Min Order
                </button>
              </div>
            ) : (
              /* Strictly 3 Input Fields: Sender Account Name, Sender Bank, Transaction Reference */
              <form onSubmit={(e) => void handleSubmitOrder(e)} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                  <label className="space-y-1.5 block">
                    <span className="text-xs font-medium text-zinc-200">
                      Sender Account Name
                    </span>
                    <input
                      type="text"
                      value={senderAccountName}
                      onChange={(e) => setSenderAccountName(e.target.value)}
                      placeholder="Full name on sender account"
                      required
                      maxLength={120}
                      className="w-full min-h-[42px] px-3 rounded-xl bg-[#0D0D14] border border-zinc-800 focus:border-[#8B5CF6] focus:outline-none text-sm text-white placeholder:text-zinc-500"
                    />
                  </label>

                  <label className="space-y-1.5 block">
                    <span className="text-xs font-medium text-zinc-200">Sender Bank</span>
                    <input
                      type="text"
                      value={senderBank}
                      onChange={(e) => setSenderBank(e.target.value)}
                      placeholder="e.g. OPay, GTBank, Kuda"
                      required
                      maxLength={100}
                      className="w-full min-h-[42px] px-3 rounded-xl bg-[#0D0D14] border border-zinc-800 focus:border-[#8B5CF6] focus:outline-none text-sm text-white placeholder:text-zinc-500"
                    />
                  </label>

                  <label className="space-y-1.5 block">
                    <span className="text-xs font-medium text-zinc-200">
                      Transaction Reference
                    </span>
                    <input
                      type="text"
                      value={transactionReference}
                      onChange={(e) => setTransactionReference(e.target.value.toUpperCase())}
                      onBlur={() => {
                        const check = normalizeTransactionReference(transactionReference);
                        if (check.valid) setTransactionReference(check.normalized);
                      }}
                      placeholder="Transfer reference / session ID"
                      required
                      maxLength={80}
                      className="w-full min-h-[42px] px-3 rounded-xl bg-[#0D0D14] border border-zinc-800 focus:border-[#8B5CF6] focus:outline-none text-sm font-mono text-white placeholder:font-sans placeholder:text-zinc-500"
                    />
                  </label>
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="submit"
                    disabled={submittingOrder}
                    className="min-h-[42px] px-6 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] disabled:opacity-50 text-white text-sm font-semibold transition-colors"
                  >
                    {submittingOrder ? 'Submitting...' : 'I Have Sent the Payment'}
                  </button>
                  <button
                    type="button"
                    onClick={handleCancelActiveOrder}
                    className="min-h-[42px] px-4 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs font-medium text-zinc-300"
                  >
                    Change Plan
                  </button>
                </div>
              </form>
            )}
          </section>
        )}
      </div>

      {/* Two-Column Secondary Actions: Manual WhatsApp Contact & Redeem Licence Code */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Manual Transfer Button (routes directly to WhatsApp without displaying phone number) */}
        <section className="rounded-2xl bg-[#12121A] border border-zinc-800/85 p-5 sm:p-6 flex flex-col justify-between gap-4">
          <div className="space-y-2.5">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center shrink-0">
                <MessageCircle className="w-4 h-4 text-emerald-400" aria-hidden="true" />
              </div>
              <div>
                <h2 className="text-base font-semibold text-white">Manual Transfer</h2>
                <p className="text-xs text-zinc-400 mt-0.5 leading-relaxed">
                  Prefer direct activation? Tap below to continue on WhatsApp and receive your
                  licence code once confirmed.
                </p>
              </div>
            </div>
            {bankDetails.manualPaymentInstructions && (
              <p className="text-xs text-zinc-400 leading-relaxed">
                {bankDetails.manualPaymentInstructions}
              </p>
            )}
          </div>

          {manualWhatsAppUrl ? (
            <a
              href={manualWhatsAppUrl}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="manual-whatsapp-button"
              className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors"
            >
              <MessageCircle className="w-4 h-4" aria-hidden="true" />
              Manual Transfer
              <ExternalLink className="w-3.5 h-3.5 opacity-80" aria-hidden="true" />
            </a>
          ) : null}
        </section>

        {/* Redeem Licence Code */}
        <section className="rounded-2xl bg-[#12121A] border border-zinc-800/85 p-5 sm:p-6 space-y-4">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-xl bg-[#6D28D9]/25 border border-[#8B5CF6]/35 flex items-center justify-center shrink-0">
              <KeyRound className="w-4 h-4 text-[#A78BFA]" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-white">Redeem Licence Code</h2>
              <p className="text-xs text-zinc-400 mt-0.5 leading-relaxed">
                Have a code from admin? Enter it below for instant activation.
              </p>
            </div>
          </div>

          <form onSubmit={(e) => void handleRedeemLicense(e)} className="space-y-3">
            <label className="space-y-1.5 block">
              <span className="text-xs font-medium text-zinc-300">Licence Code</span>
              <input
                type="text"
                value={licenseInput}
                onChange={(e) => setLicenseInput(e.target.value.toUpperCase())}
                placeholder="PHM-XXXX-XXXX-XXXX"
                maxLength={24}
                className="w-full min-h-[44px] px-3 rounded-xl bg-[#0D0D14] border border-zinc-800 focus:border-[#8B5CF6] focus:outline-none text-sm font-mono tracking-wider text-white placeholder:text-zinc-500"
              />
            </label>

            {licenseMessage && (
              <div
                className={`rounded-xl p-3 flex items-start gap-2 text-xs border ${
                  licenseMessage.tone === 'ok'
                    ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
                    : confirmLifetimeRedeem
                    ? 'bg-amber-500/12 border-amber-500/40 text-amber-100'
                    : 'bg-rose-500/10 border-rose-500/30 text-rose-200'
                }`}
              >
                {licenseMessage.tone === 'ok' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
                ) : (
                  <AlertCircle
                    className={`w-4 h-4 shrink-0 mt-0.5 ${
                      confirmLifetimeRedeem ? 'text-amber-300' : 'text-rose-300'
                    }`}
                    aria-hidden="true"
                  />
                )}
                <span>{licenseMessage.text}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={redeemingLicense || !adminConfigured || status === 'suspended'}
              className={`w-full min-h-[44px] px-4 py-2.5 rounded-xl disabled:opacity-50 text-white text-sm font-semibold transition-colors ${
                confirmLifetimeRedeem
                  ? 'bg-amber-600 hover:bg-amber-500'
                  : 'bg-[#6D28D9] hover:bg-[#5B21B6]'
              }`}
            >
              {redeemingLicense
                ? 'Validating Code...'
                : confirmLifetimeRedeem
                ? 'Yes, Redeem Anyway (Keep Unlimited)'
                : 'Redeem Licence'}
            </button>
          </form>
        </section>
      </div>

      {/* Payment Orders & Legacy Transfer History */}
      <section className="rounded-2xl bg-[#12121A] border border-zinc-800/85 p-5 sm:p-6 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-white">Payment History</h2>
          <span className="text-xs text-zinc-500 tabular-nums">
            {orders.length + payments.length} record{orders.length + payments.length === 1 ? '' : 's'}
          </span>
        </div>

        {orders.length === 0 && payments.length === 0 ? (
          <div className="rounded-xl bg-[#181824] border border-zinc-800/70 p-6 text-center text-sm text-zinc-400">
            No payment orders yet.
          </div>
        ) : (
          <div className="space-y-2.5">
            {orders.map((order) => {
              const toneClass =
                order.status === 'approved'
                  ? 'text-emerald-400'
                  : order.status === 'rejected' || order.status === 'window_expired'
                  ? 'text-rose-400'
                  : 'text-amber-300';
              return (
                <article
                  key={order.id}
                  className="rounded-xl bg-[#181824] border border-zinc-800/80 p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                      <span className="text-sm font-semibold text-white">{order.planName}</span>
                      <span className={`text-xs font-semibold ${toneClass}`}>
                        {formatOrderStatusLabel(order.status)}
                      </span>
                    </div>
                    {(order.paymentIdentifier || order.transactionReference || order.senderBank || order.senderAccountName) && (
                      <p className="text-xs text-zinc-400 font-mono break-all">
                        {[
                          order.paymentIdentifier ? `Payment ID: ${order.paymentIdentifier}` : null,
                          order.transactionReference ? `Bank Ref: ${order.transactionReference}` : null,
                          order.senderBank || null,
                          order.senderAccountName || null,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    )}
                    {(order.rejectionReason || order.adminNote) && (
                      <p className="text-xs text-zinc-300 pt-0.5">
                        Note: {order.rejectionReason || order.adminNote}
                      </p>
                    )}
                  </div>
                  <div className="sm:text-right shrink-0 space-y-0.5">
                    <p className="text-sm font-bold text-white tabular-nums">
                      {formatPlanPrice({ price: order.expectedAmount, currency: order.currency })}
                    </p>
                    <p className="text-[11px] text-zinc-500 tabular-nums">
                      {formatDateTime(order.createdAt)}
                    </p>
                  </div>
                </article>
              );
            })}

            {payments.map((payment) => {
              const toneClass =
                payment.status === 'approved'
                  ? 'text-emerald-400'
                  : payment.status === 'rejected'
                  ? 'text-rose-400'
                  : 'text-amber-300';
              return (
                <article
                  key={payment.id}
                  className="rounded-xl bg-[#181824] border border-zinc-800/80 p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                      <span className="text-sm font-semibold text-white">{payment.planName}</span>
                      <span className={`text-xs font-semibold capitalize ${toneClass}`}>
                        {payment.status}
                      </span>
                    </div>
                    <p className="text-xs text-zinc-400 font-mono break-all">
                      Ref: {payment.transactionReference} · {payment.senderBank}
                    </p>
                    {payment.adminNote && (
                      <p className="text-xs text-zinc-300 pt-0.5">Note: {payment.adminNote}</p>
                    )}
                  </div>
                  <div className="sm:text-right shrink-0 space-y-0.5">
                    <p className="text-sm font-bold text-white tabular-nums">
                      {payment.currency} {payment.amountTransferred.toLocaleString('en-US')}
                    </p>
                    <p className="text-[11px] text-zinc-500 tabular-nums">
                      {formatDateTime(payment.createdAt)}
                    </p>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Permanent Activation & Licence History */}
      <section
        className="rounded-2xl bg-[#12121A] border border-zinc-800/85 p-5 sm:p-6 space-y-4"
        data-testid="activation-history-section"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-white flex items-center gap-2">
            <History className="w-4 h-4 text-[#A78BFA]" aria-hidden="true" />
            Activation History
          </h2>
          <span className="text-xs text-zinc-500 tabular-nums">
            {activationHistory.length} event{activationHistory.length === 1 ? '' : 's'}
          </span>
        </div>

        {activationHistory.length === 0 ? (
          <div className="rounded-xl bg-[#181824] border border-zinc-800/70 p-6 text-center text-sm text-zinc-400">
            No activations recorded yet.
          </div>
        ) : (
          <div className="space-y-2.5">
            {activationHistory.map((entry) => {
              const isLifetimeEntry = entry.durationMs === 0;
              const durationLabel = isLifetimeEntry
                ? '∞ Lifetime'
                : entry.durationMs >= DAY_MS
                ? `+${Math.round(entry.durationMs / DAY_MS)}d`
                : `+${Math.max(1, Math.round(entry.durationMs / 60_000))}m`;
              const typeLabel =
                entry.type === 'trial'
                  ? 'Free Trial'
                  : entry.type === 'license'
                  ? 'Licence Code'
                  : 'Transfer';
              return (
                <article
                  key={entry.id}
                  className="rounded-xl bg-[#181824] border border-zinc-800/80 p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                      <span className="text-sm font-semibold text-white">{entry.planName}</span>
                      <span className="text-xs font-medium text-[#C4B5FD]">{typeLabel}</span>
                      <span className="text-xs font-mono font-semibold text-emerald-400 tabular-nums">
                        {durationLabel}
                      </span>
                    </div>
                    <p className="text-[11px] text-zinc-400 tabular-nums">
                      {isLifetimeEntry ? (
                        <span className="text-[#C4B5FD]">Active forever (no expiration)</span>
                      ) : (
                        <>
                          {entry.previousExpiresAt
                            ? `Stacked from ${formatDateTime(entry.previousExpiresAt)} → `
                            : 'Activated until '}
                          <span className="text-zinc-200">
                            {formatDateTime(entry.newExpiresAt)}
                          </span>
                        </>
                      )}
                    </p>
                  </div>
                  <div className="sm:text-right shrink-0 space-y-0.5">
                    <p className="text-[11px] text-zinc-500 tabular-nums">
                      {formatDateTime(entry.createdAt)}
                    </p>
                    <p className="text-[10px] font-mono text-zinc-600 break-all">
                      {entry.sourceRef}
                    </p>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
});
