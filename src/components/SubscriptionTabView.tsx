import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Building2,
  CalendarClock,
  Check,
  CheckCircle2,
  Clock3,
  Copy,
  CreditCard,
  History,
  KeyRound,
  RefreshCw,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import {
  DAY_MS,
  EMPTY_BANK_DETAILS,
  formatCountdownMMSS,
  formatPlanPrice,
  formatRemainingTime,
  getSubscriptionStatusLabel,
  normalizeTransactionReference,
  validateLicenseCodeFormat,
  validatePaymentSubmissionInput,
  type ActivationHistoryEntry,
  type BankPaymentDetails,
  type CustomerSubscription,
  type PaymentSubmission,
  type SubscriptionPlan,
  type SubscriptionStatus,
} from '../utils/subscription';

interface SubscriptionTabViewProps {
  authFetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  onDashboardSync?: (info: {
    isAdmin: boolean;
    status: SubscriptionStatus;
    subscription?: CustomerSubscription;
    serverOffsetMs?: number;
  }) => void;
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

function todayDateInput(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function SubscriptionTabView({
  authFetch,
  onDashboardSync,
}: SubscriptionTabViewProps) {
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [adminConfigured, setAdminConfigured] = useState(true);
  const [serverOffsetMs, setServerOffsetMs] = useState(0);
  const [tickNow, setTickNow] = useState(() => Date.now());

  const [subscription, setSubscription] = useState<CustomerSubscription | null>(null);
  const [plans, setPlans] = useState<SubscriptionPlan[]>([]);
  const [bankDetails, setBankDetails] = useState<BankPaymentDetails>(EMPTY_BANK_DETAILS);
  const [payments, setPayments] = useState<PaymentSubmission[]>([]);
  const [activationHistory, setActivationHistory] = useState<ActivationHistoryEntry[]>([]);

  const [selectedPlanId, setSelectedPlanId] = useState('');
  const [senderAccountName, setSenderAccountName] = useState('');
  const [senderBank, setSenderBank] = useState('');
  const [amountTransferred, setAmountTransferred] = useState('');
  const [transactionReference, setTransactionReference] = useState('');
  const [paymentDate, setPaymentDate] = useState(todayDateInput);

  const [submittingPayment, setSubmittingPayment] = useState(false);
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [submittedReceipt, setSubmittedReceipt] = useState<PaymentSubmission | null>(null);

  const [licenseInput, setLicenseInput] = useState('');
  const [redeemingLicense, setRedeemingLicense] = useState(false);
  const [licenseMessage, setLicenseMessage] = useState<{
    tone: 'ok' | 'error';
    text: string;
  } | null>(null);

  const [copiedAccount, setCopiedAccount] = useState(false);
  const paymentFormRef = useRef<HTMLDivElement | null>(null);

  const loadData = useCallback(
    async (silent = false) => {
      if (silent) setRefreshing(true);
      else setLoading(true);
      setLoadError(null);

      try {
        const [meRes, plansRes, bankRes] = await Promise.all([
          authFetch('/api/subscriptions/me', { cache: 'no-store' }),
          authFetch('/api/subscriptions/plans', { cache: 'no-store' }),
          authFetch('/api/subscriptions/payment-details', { cache: 'no-store' }),
        ]);

        if (!meRes.ok || !plansRes.ok || !bankRes.ok) {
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
        const bankData = (await bankRes.json()) as {
          details: BankPaymentDetails;
          adminConfigured: boolean;
        };

        const serverMs = Date.parse(meData.serverTime);
        let computedOffsetMs = 0;
        if (Number.isFinite(serverMs)) {
          computedOffsetMs = serverMs - Date.now();
          setServerOffsetMs(computedOffsetMs);
          setTickNow(serverMs);
        }

        setAdminConfigured(Boolean(meData.adminConfigured));
        setSubscription(meData.subscription);
        setPayments(Array.isArray(meData.payments) ? meData.payments : []);
        setActivationHistory(
          Array.isArray(meData.activationHistory) ? meData.activationHistory : []
        );
        setPlans(Array.isArray(plansData.plans) ? plansData.plans : []);
        setBankDetails(bankData.details || EMPTY_BANK_DETAILS);

        if (Array.isArray(plansData.plans) && plansData.plans.length > 0) {
          setSelectedPlanId((prev) =>
            prev && plansData.plans.some((p) => p.id === prev) ? prev : plansData.plans[0].id
          );
        }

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
    [authFetch, onDashboardSync]
  );

  useEffect(() => {
    void loadData(false);
  }, [loadData]);

  const activeTrialExpiryMs =
    subscription?.status === 'trial_active' && (subscription.trialExpiresAt || subscription.expiresAt)
      ? Date.parse((subscription.trialExpiresAt || subscription.expiresAt)!)
      : null;

  useEffect(() => {
    const intervalMs = subscription?.status === 'trial_active' ? 1_000 : 30_000;
    const id = window.setInterval(() => {
      setTickNow(Date.now() + serverOffsetMs);
    }, intervalMs);
    return () => window.clearInterval(id);
  }, [serverOffsetMs, subscription?.status]);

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

  const selectedPlan = useMemo(
    () => plans.find((p) => p.id === selectedPlanId) ?? null,
    [plans, selectedPlanId]
  );

  useEffect(() => {
    if (selectedPlan && typeof selectedPlan.price === 'number' && selectedPlan.price > 0) {
      setAmountTransferred(String(selectedPlan.price));
    }
  }, [selectedPlan]);

  const status: SubscriptionStatus = subscription?.status ?? 'none';
  const statusLabel = getSubscriptionStatusLabel(status);
  const canSubmitTransfer =
    adminConfigured &&
    bankDetails.configured &&
    Boolean(selectedPlan && selectedPlan.active && selectedPlan.price !== null && selectedPlan.price > 0) &&
    status !== 'suspended';

  const statusAccentClass =
    status === 'active'
      ? 'text-emerald-400'
      : status === 'trial_active'
      ? 'text-[#C4B5FD]'
      : status === 'pending_payment'
      ? 'text-amber-300'
      : status === 'trial_expired' || status === 'expired' || status === 'suspended'
      ? 'text-rose-400'
      : 'text-zinc-300';

  const handleSelectPlan = (planId: string) => {
    setSelectedPlanId(planId);
    setSubmittedReceipt(null);
    setPaymentError(null);
    paymentFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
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

  const handleSubmitPayment = async (event: React.FormEvent) => {
    event.preventDefault();
    setPaymentError(null);

    const validated = validatePaymentSubmissionInput({
      planId: selectedPlanId,
      senderAccountName,
      senderBank,
      amountTransferred,
      transactionReference,
      paymentDate,
    });
    if (!validated.valid) {
      setPaymentError(validated.error);
      return;
    }

    setSubmittingPayment(true);
    try {
      const res = await authFetch('/api/subscriptions/payments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(validated.data),
      });
      const data = await res.json();
      if (!res.ok) {
        setPaymentError(data.error || 'Could not submit payment details.');
        return;
      }

      setSubmittedReceipt(data.payment as PaymentSubmission);
      setSenderAccountName('');
      setSenderBank('');
      setTransactionReference('');
      await loadData(true);
    } catch {
      setPaymentError('Network error while submitting payment details.');
    } finally {
      setSubmittingPayment(false);
    }
  };

  const handleRedeemLicense = async (event: React.FormEvent) => {
    event.preventDefault();
    setLicenseMessage(null);

    const err = validateLicenseCodeFormat(licenseInput);
    if (err) {
      setLicenseMessage({ tone: 'error', text: err });
      return;
    }

    setRedeemingLicense(true);
    try {
      const res = await authFetch('/api/subscriptions/redeem-license', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: licenseInput }),
      });
      const data = await res.json();
      if (!res.ok) {
        setLicenseMessage({
          tone: 'error',
          text: data.error || 'Licence code could not be redeemed.',
        });
        return;
      }
      setLicenseInput('');
      setLicenseMessage({
        tone: 'ok',
        text: `${data.planName} (+${data.durationDays} days) applied on top of any remaining time${
          data.expiresAt ? ` — expires ${formatDateTime(data.expiresAt)}` : ''
        }${data.reconnected ? ' and WhatsApp reconnection started.' : '.'}`,
      });
      await loadData(true);
    } catch {
      setLicenseMessage({
        tone: 'error',
        text: 'Network error while redeeming licence code.',
      });
    } finally {
      setRedeemingLicense(false);
    }
  };

  if (loading) {
    return (
      <div className="space-y-4 phantom-view-enter" data-testid="subscription-loading">
        <div className="rounded-2xl bg-[#12121A] border border-zinc-800/80 p-6 animate-pulse space-y-3">
          <div className="h-5 w-44 rounded bg-zinc-800" />
          <div className="h-4 w-72 rounded bg-zinc-800/70" />
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="h-16 rounded-xl bg-[#181824]" />
            ))}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6 phantom-view-enter" data-testid="subscription-view">
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-white tracking-tight">
            Subscription & Billing
          </h1>
          <p className="text-sm text-zinc-400 mt-0.5">
            Manage your PHANTOM plan, submit manual bank transfers, or redeem a licence code.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadData(true)}
          disabled={refreshing}
          className="self-start sm:self-auto inline-flex items-center gap-2 min-h-[40px] px-4 py-2 rounded-xl bg-[#181824] hover:bg-[#202030] border border-zinc-700/80 text-xs font-medium text-zinc-200 transition-colors disabled:opacity-60"
        >
          <RefreshCw
            className={`w-3.5 h-3.5 text-[#A78BFA] ${refreshing ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          {refreshing ? 'Refreshing...' : 'Refresh'}
        </button>
      </div>

      {loadError && (
        <div className="rounded-2xl bg-rose-500/10 border border-rose-500/30 p-4 flex items-start gap-3">
          <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
          <p className="text-sm text-rose-200">{loadError}</p>
        </div>
      )}

      {!adminConfigured && (
        <div className="rounded-2xl bg-amber-500/10 border border-amber-500/30 p-4 flex items-start gap-3">
          <ShieldAlert className="w-5 h-5 text-amber-300 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="space-y-1 text-sm">
            <p className="font-semibold text-amber-200">
              Live Billing Storage Not Configured Yet
            </p>
            <p className="text-amber-100/85 text-xs leading-relaxed">
              Server Firebase Admin credentials (
              <span className="font-mono">FIREBASE_SERVICE_ACCOUNT_JSON</span> or{' '}
              <span className="font-mono">GOOGLE_APPLICATION_CREDENTIALS</span>) are not set in
              this environment. Plan templates are shown below without invented prices or bank
              details; payment submission and licence redemption will unlock once connected.
            </p>
          </div>
        </div>
      )}

      {/* Current Subscription Summary Card */}
      <section className="rounded-2xl bg-[#12121A] border border-[#8B5CF6]/30 p-5 sm:p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="w-11 h-11 rounded-xl bg-[#8B5CF6]/15 border border-[#8B5CF6]/35 flex items-center justify-center shrink-0">
              <CreditCard className="w-5 h-5 text-[#A78BFA]" aria-hidden="true" />
            </div>
            <div>
              <p className="text-xs font-medium text-zinc-400">Current Subscription</p>
              <h2 className="text-lg font-bold text-white mt-0.5">
                {subscription?.planName || 'No active plan'}
              </h2>
              <p className={`text-xs font-semibold mt-1 ${statusAccentClass}`}>
                Status: {statusLabel}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() =>
              paymentFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
            }
            disabled={status === 'suspended'}
            className="min-h-[42px] px-5 py-2.5 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors"
          >
            <Sparkles className="w-4 h-4" aria-hidden="true" />
            {status === 'active' || status === 'trial_active'
              ? 'Add Licence (Stack Time)'
              : 'Activate or Renew Plan'}
          </button>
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
                  timer. Any licence you activate adds directly on top of remaining trial time.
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
                  ? 'Your 30-minute free trial has expired. A PHANTOM licence is required to continue.'
                  : 'Your PHANTOM licence has expired. Renew below to resume bot access.'}
              </p>
              <p className="text-rose-200/80 leading-relaxed">
                Your bot connection has been paused safely and your encrypted WhatsApp session
                backup is preserved for seamless reconnection after activation.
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
              {formatDateTime(subscription?.expiresAt ?? null)}
            </p>
          </div>
          <div className="rounded-xl bg-[#181824] border border-zinc-800/80 p-3.5">
            <p className="text-[11px] text-zinc-400 flex items-center gap-1.5">
              <CalendarClock className="w-3.5 h-3.5 text-[#A78BFA]" aria-hidden="true" />
              Remaining Time
            </p>
            <p className="text-sm font-semibold text-white mt-1 tabular-nums">
              {status === 'trial_active'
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

      {/* Plans Grid */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-white">Available Plans</h2>
          <span className="text-xs text-zinc-500">
            Pricing is controlled by the administrator
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {plans.map((plan) => {
            const isSelected = plan.id === selectedPlanId;
            const priceLabel = formatPlanPrice(plan);
            const hasPrice = typeof plan.price === 'number' && plan.price > 0;
            return (
              <article
                key={plan.id}
                className={`rounded-2xl p-5 flex flex-col justify-between gap-4 border transition-colors ${
                  isSelected
                    ? 'bg-[#151324] border-[#8B5CF6]/70'
                    : 'bg-[#12121A] border-zinc-800/85 hover:border-zinc-700'
                }`}
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-base font-bold text-white">{plan.name}</h3>
                      <p className="text-xs text-[#A78BFA] font-medium mt-0.5 tabular-nums">
                        {plan.durationDays} days
                      </p>
                    </div>
                  </div>

                  <p
                    className={`text-lg font-bold tabular-nums ${
                      hasPrice ? 'text-white' : 'text-zinc-400 text-sm font-medium'
                    }`}
                  >
                    {priceLabel}
                  </p>

                  {plan.description && (
                    <p className="text-xs text-zinc-400 leading-relaxed">{plan.description}</p>
                  )}

                  {plan.features.length > 0 && (
                    <ul className="space-y-1.5 pt-1">
                      {plan.features.map((feat) => (
                        <li
                          key={feat}
                          className="text-xs text-zinc-300 flex items-start gap-2 leading-snug"
                        >
                          <Check className="w-3.5 h-3.5 text-[#A78BFA] shrink-0 mt-0.5" aria-hidden="true" />
                          <span>{feat}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => handleSelectPlan(plan.id)}
                  className={`w-full min-h-[42px] rounded-xl text-xs font-semibold transition-colors ${
                    isSelected
                      ? 'bg-[#8B5CF6] text-white'
                      : 'bg-[#181824] hover:bg-[#222233] text-zinc-200 border border-zinc-700/80'
                  }`}
                >
                  {isSelected ? 'Selected Plan' : 'Select Plan'}
                </button>
              </article>
            );
          })}
        </div>
      </section>

      {/* Bank Transfer Submission & Licence Redemption */}
      <div
        ref={paymentFormRef}
        className="grid grid-cols-1 lg:grid-cols-3 gap-5 scroll-mt-20"
      >
        {/* Left 2 Columns: Bank Transfer */}
        <section className="lg:col-span-2 rounded-2xl bg-[#12121A] border border-zinc-800/85 p-5 sm:p-6 space-y-5">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-xl bg-[#8B5CF6]/15 border border-[#8B5CF6]/30 flex items-center justify-center shrink-0">
              <Building2 className="w-4 h-4 text-[#A78BFA]" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-white">Bank Transfer Payment</h2>
              <p className="text-xs text-zinc-400 mt-0.5">
                Transfer to the official account below and submit your transaction reference for
                manual verification. No receipt upload is required.
              </p>
            </div>
          </div>

          {/* Bank Details Box */}
          {bankDetails.configured ? (
            <div className="rounded-xl bg-[#181824] border border-[#8B5CF6]/25 p-4 space-y-2.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
                <div>
                  <p className="text-[11px] text-zinc-400">Bank Name</p>
                  <p className="font-semibold text-white mt-0.5">{bankDetails.bankName}</p>
                </div>
                <div>
                  <p className="text-[11px] text-zinc-400">Account Name</p>
                  <p className="font-semibold text-white mt-0.5">{bankDetails.accountName}</p>
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-zinc-800">
                <div>
                  <p className="text-[11px] text-zinc-400">Account Number</p>
                  <p className="text-base font-mono font-bold text-[#C4B5FD] tabular-nums tracking-wider mt-0.5">
                    {bankDetails.accountNumber}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void handleCopyAccountNumber()}
                  className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-1.5 rounded-lg bg-[#8B5CF6]/15 hover:bg-[#8B5CF6]/25 border border-[#8B5CF6]/35 text-xs font-medium text-[#C4B5FD] transition-colors"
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
                <p className="text-xs text-zinc-400 pt-1 leading-relaxed">
                  {bankDetails.instructions}
                </p>
              )}
            </div>
          ) : (
            <div className="rounded-xl bg-[#181824] border border-zinc-800 p-4 text-xs text-zinc-400 leading-relaxed">
              Bank transfer account details have not been configured by the administrator yet.
              Please check back later or redeem a valid licence code on the right.
            </div>
          )}

          {/* Post-Submission Pending Verification Screen */}
          {submittedReceipt ? (
            <div
              className="rounded-2xl bg-[#151324] border border-[#8B5CF6]/45 p-5 space-y-4"
              data-testid="payment-pending-confirmation"
            >
              <div className="flex items-start gap-3">
                <Clock3 className="w-6 h-6 text-amber-300 shrink-0 mt-0.5" aria-hidden="true" />
                <div className="space-y-1">
                  <h3 className="text-base font-bold text-white">Payment Pending Verification</h3>
                  <p className="text-xs text-zinc-300 leading-relaxed">
                    Your transfer details have been logged securely. An administrator will verify
                    your payment and activate your subscription shortly.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div className="rounded-xl bg-[#12121A] p-3 border border-zinc-800">
                  <p className="text-zinc-400">Plan</p>
                  <p className="font-semibold text-white mt-0.5">{submittedReceipt.planName}</p>
                </div>
                <div className="rounded-xl bg-[#12121A] p-3 border border-zinc-800">
                  <p className="text-zinc-400">Amount</p>
                  <p className="font-semibold text-white mt-0.5 tabular-nums">
                    {submittedReceipt.currency}{' '}
                    {submittedReceipt.amountTransferred.toLocaleString('en-US')}
                  </p>
                </div>
                <div className="rounded-xl bg-[#12121A] p-3 border border-zinc-800 col-span-2">
                  <p className="text-zinc-400">Reference</p>
                  <p className="font-mono font-semibold text-[#C4B5FD] mt-0.5 break-all">
                    {submittedReceipt.transactionReference}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setSubmittedReceipt(null)}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-[#181824] hover:bg-[#222233] border border-zinc-700 text-xs font-medium text-zinc-200 transition-colors"
              >
                Submit Another Transfer
              </button>
            </div>
          ) : (
            <form onSubmit={(e) => void handleSubmitPayment(e)} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="space-y-1.5 block">
                  <span className="text-xs font-medium text-zinc-300">Selected Plan</span>
                  <select
                    value={selectedPlanId}
                    onChange={(e) => setSelectedPlanId(e.target.value)}
                    className="w-full min-h-[42px] px-3 rounded-xl bg-[#0D0D14] border border-zinc-800 focus:border-[#8B5CF6] focus:outline-none text-sm text-white"
                  >
                    {plans.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} — {formatPlanPrice(p)} ({p.durationDays}d)
                      </option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1.5 block">
                  <span className="text-xs font-medium text-zinc-300">Payment Date</span>
                  <input
                    type="date"
                    value={paymentDate}
                    onChange={(e) => setPaymentDate(e.target.value)}
                    required
                    className="w-full min-h-[42px] px-3 rounded-xl bg-[#0D0D14] border border-zinc-800 focus:border-[#8B5CF6] focus:outline-none text-sm text-white tabular-nums"
                  />
                </label>

                <label className="space-y-1.5 block">
                  <span className="text-xs font-medium text-zinc-300">
                    Sender Account Name
                  </span>
                  <input
                    type="text"
                    value={senderAccountName}
                    onChange={(e) => setSenderAccountName(e.target.value)}
                    placeholder="Name on sending bank account"
                    required
                    maxLength={120}
                    className="w-full min-h-[42px] px-3 rounded-xl bg-[#0D0D14] border border-zinc-800 focus:border-[#8B5CF6] focus:outline-none text-sm text-white placeholder:text-zinc-500"
                  />
                </label>

                <label className="space-y-1.5 block">
                  <span className="text-xs font-medium text-zinc-300">Sender Bank</span>
                  <input
                    type="text"
                    value={senderBank}
                    onChange={(e) => setSenderBank(e.target.value)}
                    placeholder="e.g. GTBank, OPay, Access Bank"
                    required
                    maxLength={100}
                    className="w-full min-h-[42px] px-3 rounded-xl bg-[#0D0D14] border border-zinc-800 focus:border-[#8B5CF6] focus:outline-none text-sm text-white placeholder:text-zinc-500"
                  />
                </label>

                <label className="space-y-1.5 block">
                  <span className="text-xs font-medium text-zinc-300">
                    Amount Transferred ({selectedPlan?.currency || 'NGN'})
                  </span>
                  <input
                    type="number"
                    min="0.01"
                    step="0.01"
                    value={amountTransferred}
                    onChange={(e) => setAmountTransferred(e.target.value)}
                    placeholder="Exact amount sent"
                    required
                    className="w-full min-h-[42px] px-3 rounded-xl bg-[#0D0D14] border border-zinc-800 focus:border-[#8B5CF6] focus:outline-none text-sm text-white tabular-nums placeholder:text-zinc-500"
                  />
                </label>

                <label className="space-y-1.5 block">
                  <span className="text-xs font-medium text-zinc-300">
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
                    placeholder="Unique bank reference / session ID"
                    required
                    maxLength={80}
                    className="w-full min-h-[42px] px-3 rounded-xl bg-[#0D0D14] border border-zinc-800 focus:border-[#8B5CF6] focus:outline-none text-sm font-mono text-white placeholder:font-sans placeholder:text-zinc-500"
                  />
                </label>
              </div>

              {paymentError && (
                <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 p-3 flex items-start gap-2 text-xs text-rose-200">
                  <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{paymentError}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={submittingPayment || !canSubmitTransfer}
                className="w-full sm:w-auto min-h-[44px] px-6 py-2.5 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] disabled:opacity-50 text-white text-sm font-semibold transition-colors"
              >
                {submittingPayment
                  ? 'Submitting Payment...'
                  : 'Submit Payment for Verification'}
              </button>

              {!canSubmitTransfer && status !== 'suspended' && (
                <p className="text-xs text-zinc-500">
                  {!adminConfigured
                    ? 'Waiting for server Firebase Admin configuration.'
                    : !bankDetails.configured
                    ? 'Waiting for administrator to configure bank account details.'
                    : 'Waiting for administrator to set a price for the selected plan.'}
                </p>
              )}
            </form>
          )}
        </section>

        {/* Right Column: Licence Code Redemption */}
        <section className="rounded-2xl bg-[#12121A] border border-zinc-800/85 p-5 sm:p-6 space-y-4 h-fit">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-xl bg-[#6D28D9]/25 border border-[#8B5CF6]/35 flex items-center justify-center shrink-0">
              <KeyRound className="w-4 h-4 text-[#A78BFA]" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-white">Redeem Licence Code</h2>
              <p className="text-xs text-zinc-400 mt-0.5">
                Have a single-use PHANTOM licence code? Activate instantly below.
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
                    : 'bg-rose-500/10 border-rose-500/30 text-rose-200'
                }`}
              >
                {licenseMessage.tone === 'ok' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
                ) : (
                  <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
                )}
                <span>{licenseMessage.text}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={redeemingLicense || !adminConfigured || status === 'suspended'}
              className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] disabled:opacity-50 text-white text-sm font-semibold transition-colors"
            >
              {redeemingLicense ? 'Validating Code...' : 'Redeem Licence'}
            </button>
          </form>
        </section>
      </div>

      {/* Payment History */}
      <section className="rounded-2xl bg-[#12121A] border border-zinc-800/85 p-5 sm:p-6 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-white">Payment History</h2>
          <span className="text-xs text-zinc-500 tabular-nums">
            {payments.length} record{payments.length === 1 ? '' : 's'}
          </span>
        </div>

        {payments.length === 0 ? (
          <div className="rounded-xl bg-[#181824] border border-zinc-800/70 p-6 text-center text-sm text-zinc-400">
            No payment submissions yet.
          </div>
        ) : (
          <div className="space-y-2.5">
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
                      <span className="text-sm font-semibold text-white">
                        {payment.planName}
                      </span>
                      <span className={`text-xs font-semibold capitalize ${toneClass}`}>
                        {payment.status}
                      </span>
                    </div>
                    <p className="text-xs text-zinc-400 font-mono break-all">
                      Ref: {payment.transactionReference} · {payment.senderBank}
                    </p>
                    {payment.adminNote && (
                      <p className="text-xs text-zinc-300 pt-0.5">
                        Note: {payment.adminNote}
                      </p>
                    )}
                  </div>
                  <div className="sm:text-right shrink-0 space-y-0.5">
                    <p className="text-sm font-bold text-white tabular-nums">
                      {payment.currency} {payment.amountTransferred.toLocaleString('en-US')}
                    </p>
                    <p className="text-[11px] text-zinc-400 tabular-nums">
                      Paid {payment.paymentDate}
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
              const durationLabel =
                entry.durationMs >= DAY_MS
                  ? `+${Math.round(entry.durationMs / DAY_MS)}d`
                  : `+${Math.max(1, Math.round(entry.durationMs / 60_000))}m`;
              const typeLabel =
                entry.type === 'trial'
                  ? 'Free Trial'
                  : entry.type === 'license'
                  ? 'Licence Code'
                  : 'Bank Transfer';
              return (
                <article
                  key={entry.id}
                  className="rounded-xl bg-[#181824] border border-zinc-800/80 p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                      <span className="text-sm font-semibold text-white">
                        {entry.planName}
                      </span>
                      <span className="text-xs font-medium text-[#C4B5FD]">
                        {typeLabel}
                      </span>
                      <span className="text-xs font-mono font-semibold text-emerald-400 tabular-nums">
                        {durationLabel}
                      </span>
                    </div>
                    <p className="text-[11px] text-zinc-400 tabular-nums">
                      {entry.previousExpiresAt
                        ? `Stacked from ${formatDateTime(entry.previousExpiresAt)} → `
                        : 'Activated until '}
                      <span className="text-zinc-200">{formatDateTime(entry.newExpiresAt)}</span>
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
}
