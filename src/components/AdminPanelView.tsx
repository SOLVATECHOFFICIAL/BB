import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Ban,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  KeyRound,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import {
  EMPTY_BANK_DETAILS,
  formatPlanPrice,
  type BankPaymentDetails,
  type LicenseCodeRecord,
  type PaymentAuditEntry,
  type PaymentSubmission,
  type SubscriptionPlan,
} from '../utils/subscription';

interface AdminPanelViewProps {
  authFetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
}

type AdminSectionTab = 'payments' | 'plans' | 'licenses' | 'audit';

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

export function AdminPanelView({ authFetch }: AdminPanelViewProps) {
  const [section, setSection] = useState<AdminSectionTab>('payments');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  const [counts, setCounts] = useState<OverviewCounts>({
    pendingPayments: 0,
    activeSubscriptions: 0,
    expiredSubscriptions: 0,
    unusedLicenses: 0,
  });
  const [payments, setPayments] = useState<PaymentSubmission[]>([]);
  const [paymentFilter, setPaymentFilter] = useState<'pending' | 'all'>('pending');
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});
  const [processingPaymentId, setProcessingPaymentId] = useState<string | null>(null);

  const [plans, setPlans] = useState<SubscriptionPlan[]>([]);
  const [editingPlanId, setEditingPlanId] = useState('');
  const [planName, setPlanName] = useState('');
  const [planPrice, setPlanPrice] = useState('');
  const [planCurrency, setPlanCurrency] = useState('NGN');
  const [planDuration, setPlanDuration] = useState('30');
  const [planDescription, setPlanDescription] = useState('');
  const [planFeatures, setPlanFeatures] = useState('');
  const [planActive, setPlanActive] = useState(true);
  const [savingPlan, setSavingPlan] = useState(false);

  const [bankForm, setBankForm] = useState<BankPaymentDetails>(EMPTY_BANK_DETAILS);
  const [savingBank, setSavingBank] = useState(false);

  const [licenses, setLicenses] = useState<LicenseCodeRecord[]>([]);
  const [licensePlanId, setLicensePlanId] = useState('');
  const [licenseDurationOverride, setLicenseDurationOverride] = useState('');
  const [generatingLicense, setGeneratingLicense] = useState(false);
  const [lastGeneratedCode, setLastGeneratedCode] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);

  const [auditLogs, setAuditLogs] = useState<PaymentAuditEntry[]>([]);
  const [suspendUid, setSuspendUid] = useState('');
  const [suspendNote, setSuspendNote] = useState('');
  const [suspending, setSuspending] = useState(false);

  const loadAdminData = useCallback(
    async (silent = false) => {
      if (silent) setRefreshing(true);
      else setLoading(true);
      setError(null);

      try {
        const [overviewRes, plansRes, bankRes] = await Promise.all([
          authFetch('/api/admin/overview', { cache: 'no-store' }),
          authFetch('/api/admin/plans', { cache: 'no-store' }),
          authFetch('/api/subscriptions/payment-details', { cache: 'no-store' }),
        ]);

        if (!overviewRes.ok) {
          const errBody = await overviewRes.json().catch(() => ({}));
          throw new Error(errBody.error || 'Administrator access required.');
        }

        const overview = (await overviewRes.json()) as {
          counts: OverviewCounts;
          payments: PaymentSubmission[];
          licenses: LicenseCodeRecord[];
          auditLogs: PaymentAuditEntry[];
        };
        const plansData = plansRes.ok
          ? ((await plansRes.json()) as { plans: SubscriptionPlan[] })
          : { plans: [] };
        const bankData = bankRes.ok
          ? ((await bankRes.json()) as { details: BankPaymentDetails })
          : { details: EMPTY_BANK_DETAILS };

        setCounts(overview.counts);
        setPayments(overview.payments || []);
        setLicenses(overview.licenses || []);
        setAuditLogs(overview.auditLogs || []);
        setPlans(plansData.plans || []);
        setBankForm(bankData.details || EMPTY_BANK_DETAILS);

        if (plansData.plans?.length > 0) {
          setLicensePlanId((prev) =>
            prev && plansData.plans.some((p) => p.id === prev) ? prev : plansData.plans[0].id
          );
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load admin console.');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [authFetch]
  );

  useEffect(() => {
    void loadAdminData(false);
  }, [loadAdminData]);

  const handleReviewPayment = async (
    paymentId: string,
    decision: 'approve' | 'reject'
  ) => {
    setProcessingPaymentId(paymentId);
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
      setNotice({
        tone: 'ok',
        text:
          decision === 'approve'
            ? `Payment approved and subscription activated until ${formatDateTime(
                data.expiresAtIso
              )}.`
            : 'Payment marked as rejected.',
      });
      await loadAdminData(true);
    } catch {
      setNotice({ tone: 'error', text: 'Network error while updating payment.' });
    } finally {
      setProcessingPaymentId(null);
    }
  };

  const handleEditPlan = (plan: SubscriptionPlan) => {
    setEditingPlanId(plan.id);
    setPlanName(plan.name);
    setPlanPrice(plan.price !== null ? String(plan.price) : '');
    setPlanCurrency(plan.currency || 'NGN');
    setPlanDuration(String(plan.durationDays));
    setPlanDescription(plan.description || '');
    setPlanFeatures(plan.features.join(', '));
    setPlanActive(plan.active);
  };

  const handleSavePlan = async (event: React.FormEvent) => {
    event.preventDefault();
    setSavingPlan(true);
    setNotice(null);
    try {
      const res = await authFetch('/api/admin/plans', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: editingPlanId.trim(),
          name: planName.trim(),
          price: planPrice.trim() === '' ? null : Number(planPrice),
          currency: planCurrency.trim() || 'NGN',
          durationDays: Number(planDuration),
          description: planDescription.trim(),
          features: planFeatures,
          active: planActive,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setNotice({ tone: 'error', text: data.error || 'Could not save plan.' });
        return;
      }
      setNotice({ tone: 'ok', text: `Saved plan "${data.plan.name}".` });
      await loadAdminData(true);
    } catch {
      setNotice({ tone: 'error', text: 'Network error while saving plan.' });
    } finally {
      setSavingPlan(false);
    }
  };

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
      setNotice({ tone: 'ok', text: 'Official bank transfer details saved.' });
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
    try {
      const body: { planId: string; customDurationDays?: number } = {
        planId: licensePlanId,
      };
      if (licenseDurationOverride.trim()) {
        body.customDurationDays = Number(licenseDurationOverride);
      }
      const res = await authFetch('/api/admin/licenses', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) {
        setNotice({ tone: 'error', text: data.error || 'Could not generate licence code.' });
        return;
      }
      setLastGeneratedCode(data.plainCode as string);
      setLicenseDurationOverride('');
      setNotice({
        tone: 'ok',
        text: 'Single-use licence generated. Copy it now — only the SHA-256 hash is stored.',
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
      setNotice({ tone: 'ok', text: 'Unused licence code revoked.' });
      await loadAdminData(true);
    } catch {
      setNotice({ tone: 'error', text: 'Network error while revoking licence code.' });
    }
  };

  const handleSuspendUser = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!suspendUid.trim()) return;
    setSuspending(true);
    setNotice(null);
    try {
      const res = await authFetch(
        `/api/admin/users/${encodeURIComponent(suspendUid.trim())}/suspend`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ note: suspendNote.trim() }),
        }
      );
      const data = await res.json();
      if (!res.ok) {
        setNotice({ tone: 'error', text: data.error || 'Could not suspend account.' });
        return;
      }
      setSuspendUid('');
      setSuspendNote('');
      setNotice({
        tone: 'ok',
        text: 'Account suspended and bot socket paused (credentials preserved).',
      });
      await loadAdminData(true);
    } catch {
      setNotice({ tone: 'error', text: 'Network error while suspending account.' });
    } finally {
      setSuspending(false);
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

  const visiblePayments =
    paymentFilter === 'pending' ? payments.filter((p) => p.status === 'pending') : payments;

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

  return (
    <div className="space-y-6 phantom-view-enter" data-testid="admin-panel-view">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#8B5CF6]/15 border border-[#8B5CF6]/35 flex items-center justify-center shrink-0">
            <ShieldCheck className="w-5 h-5 text-[#A78BFA]" aria-hidden="true" />
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-bold text-white tracking-tight">
              Admin Billing Console
            </h1>
            <p className="text-xs sm:text-sm text-zinc-400 mt-0.5">
              Verify bank transfers, manage plans & bank config, issue single-use licences.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void loadAdminData(true)}
          disabled={refreshing}
          className="self-start sm:self-auto inline-flex items-center gap-2 min-h-[40px] px-4 py-2 rounded-xl bg-[#181824] hover:bg-[#202030] border border-zinc-700/80 text-xs font-medium text-zinc-200"
        >
          <RefreshCw
            className={`w-3.5 h-3.5 text-[#A78BFA] ${refreshing ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          {refreshing ? 'Refreshing...' : 'Refresh'}
        </button>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[
          { label: 'Pending Payments', value: counts.pendingPayments, tone: 'text-amber-300' },
          { label: 'Active Plans', value: counts.activeSubscriptions, tone: 'text-emerald-400' },
          { label: 'Expired Plans', value: counts.expiredSubscriptions, tone: 'text-rose-400' },
          { label: 'Unused Licences', value: counts.unusedLicenses, tone: 'text-[#C4B5FD]' },
        ].map((kpi) => (
          <div
            key={kpi.label}
            className="rounded-2xl bg-[#12121A] border border-zinc-800/85 p-4"
          >
            <p className="text-[11px] font-medium text-zinc-400">{kpi.label}</p>
            <p className={`text-2xl font-bold mt-1 tabular-nums ${kpi.tone}`}>{kpi.value}</p>
          </div>
        ))}
      </div>

      {notice && (
        <div
          className={`rounded-xl p-3.5 flex items-start gap-2.5 text-xs border ${
            notice.tone === 'ok'
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
              : 'bg-rose-500/10 border-rose-500/30 text-rose-200'
          }`}
        >
          {notice.tone === 'ok' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
          ) : (
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
          )}
          <span>{notice.text}</span>
        </div>
      )}

      {/* Segmented Section Tabs */}
      <div className="grid grid-cols-2 sm:inline-grid sm:grid-cols-4 gap-1.5 p-1 rounded-xl bg-[#0D0D14] border border-zinc-800/85">
        {(
          [
            { id: 'payments', label: 'Payments' },
            { id: 'plans', label: 'Plans & Bank' },
            { id: 'licenses', label: 'Licences' },
            { id: 'audit', label: 'Audit & Users' },
          ] as const
        ).map((tab) => {
          const active = section === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSection(tab.id)}
              className={`min-h-[38px] px-4 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                active
                  ? 'bg-[#8B5CF6] text-white'
                  : 'text-zinc-400 hover:text-white hover:bg-[#181824]'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* PAYMENTS QUEUE */}
      {section === 'payments' && (
        <section className="rounded-2xl bg-[#12121A] border border-zinc-800/85 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-white">Payment Verification Queue</h2>
            <div className="flex items-center gap-1.5">
              {(['pending', 'all'] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setPaymentFilter(f)}
                  className={`min-h-[34px] px-3 rounded-lg text-xs font-medium capitalize border transition-colors ${
                    paymentFilter === f
                      ? 'bg-[#8B5CF6]/20 border-[#8B5CF6]/50 text-[#C4B5FD]'
                      : 'bg-[#181824] border-zinc-800 text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {f}
                </button>
              ))}
            </div>
          </div>

          {visiblePayments.length === 0 ? (
            <div className="rounded-xl bg-[#181824] border border-zinc-800/70 p-6 text-center text-sm text-zinc-400">
              No {paymentFilter === 'pending' ? 'pending ' : ''}payments found.
            </div>
          ) : (
            <div className="space-y-3">
              {visiblePayments.map((payment) => {
                const isPending = payment.status === 'pending';
                const busy = processingPaymentId === payment.id;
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
                          {payment.customerEmail} · Plan: {payment.planName} ({payment.planDurationDays}d)
                        </p>
                        <p className="text-xs text-zinc-300 font-mono break-all">
                          Ref: {payment.transactionReference} · From {payment.senderAccountName} (
                          {payment.senderBank})
                        </p>
                      </div>
                      <div className="sm:text-right shrink-0">
                        <p className="text-base font-bold text-white tabular-nums">
                          {payment.currency} {payment.amountTransferred.toLocaleString('en-US')}
                        </p>
                        <p className="text-[11px] text-zinc-400 tabular-nums">
                          Expected: {payment.expectedAmount ?? '—'} · Paid {payment.paymentDate}
                        </p>
                      </div>
                    </div>

                    {isPending ? (
                      <div className="flex flex-col sm:flex-row gap-2 pt-2 border-t border-zinc-800">
                        <input
                          type="text"
                          value={reviewNotes[payment.id] ?? ''}
                          onChange={(e) =>
                            setReviewNotes((prev) => ({ ...prev, [payment.id]: e.target.value }))
                          }
                          placeholder="Internal review note (optional)"
                          maxLength={500}
                          className="flex-1 min-h-[40px] px-3 rounded-lg bg-[#0D0D14] border border-zinc-800 focus:border-[#8B5CF6] focus:outline-none text-xs text-white placeholder:text-zinc-500"
                        />
                        <div className="flex gap-2">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleReviewPayment(payment.id, 'approve')}
                            className="flex-1 sm:flex-none min-h-[40px] px-4 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                          >
                            <ClipboardCheck className="w-3.5 h-3.5" aria-hidden="true" />
                            Approve
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleReviewPayment(payment.id, 'reject')}
                            className="flex-1 sm:flex-none min-h-[40px] px-4 rounded-lg bg-rose-600/90 hover:bg-rose-500 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                          >
                            <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                            Reject
                          </button>
                        </div>
                      </div>
                    ) : (
                      payment.adminNote && (
                        <p className="text-xs text-zinc-400 pt-2 border-t border-zinc-800">
                          Review note: {payment.adminNote} ({formatDateTime(payment.reviewedAt)})
                        </p>
                      )
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* PLANS & BANK DETAILS */}
      {section === 'plans' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <section className="rounded-2xl bg-[#12121A] border border-zinc-800/85 p-5 space-y-4">
            <h2 className="text-base font-semibold text-white">Subscription Plans</h2>
            <div className="space-y-2">
              {plans.map((p) => (
                <div
                  key={p.id}
                  className="rounded-xl bg-[#181824] border border-zinc-800 p-3 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-white truncate">
                      {p.name}{' '}
                      <span className="text-xs font-normal text-zinc-400">
                        ({p.durationDays}d · {p.active ? 'active' : 'inactive'})
                      </span>
                    </p>
                    <p className="text-xs text-[#A78BFA] tabular-nums">{formatPlanPrice(p)}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleEditPlan(p)}
                    className="min-h-[34px] px-3 rounded-lg bg-[#8B5CF6]/15 hover:bg-[#8B5CF6]/25 border border-[#8B5CF6]/35 text-xs font-medium text-[#C4B5FD]"
                  >
                    Edit
                  </button>
                </div>
              ))}
            </div>

            <form onSubmit={(e) => void handleSavePlan(e)} className="space-y-3 pt-3 border-t border-zinc-800">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  value={editingPlanId}
                  onChange={(e) => setEditingPlanId(e.target.value)}
                  placeholder="Plan ID (e.g. starter_30d)"
                  required
                  className="min-h-[40px] px-3 rounded-xl bg-[#0D0D14] border border-zinc-800 text-xs text-white"
                />
                <input
                  type="text"
                  value={planName}
                  onChange={(e) => setPlanName(e.target.value)}
                  placeholder="Plan name"
                  required
                  className="min-h-[40px] px-3 rounded-xl bg-[#0D0D14] border border-zinc-800 text-xs text-white"
                />
                <input
                  type="number"
                  min="0.01"
                  step="0.01"
                  value={planPrice}
                  onChange={(e) => setPlanPrice(e.target.value)}
                  placeholder="Price (leave blank if unset)"
                  className="min-h-[40px] px-3 rounded-xl bg-[#0D0D14] border border-zinc-800 text-xs text-white tabular-nums"
                />
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={planCurrency}
                    onChange={(e) => setPlanCurrency(e.target.value.toUpperCase())}
                    placeholder="NGN"
                    maxLength={8}
                    className="min-h-[40px] px-3 rounded-xl bg-[#0D0D14] border border-zinc-800 text-xs text-white uppercase"
                  />
                  <input
                    type="number"
                    min="1"
                    max="3650"
                    value={planDuration}
                    onChange={(e) => setPlanDuration(e.target.value)}
                    placeholder="Days"
                    required
                    className="min-h-[40px] px-3 rounded-xl bg-[#0D0D14] border border-zinc-800 text-xs text-white tabular-nums"
                  />
                </div>
              </div>
              <input
                type="text"
                value={planDescription}
                onChange={(e) => setPlanDescription(e.target.value)}
                placeholder="Short description"
                className="w-full min-h-[40px] px-3 rounded-xl bg-[#0D0D14] border border-zinc-800 text-xs text-white"
              />
              <textarea
                rows={2}
                value={planFeatures}
                onChange={(e) => setPlanFeatures(e.target.value)}
                placeholder="Features separated by commas"
                className="w-full px-3 py-2 rounded-xl bg-[#0D0D14] border border-zinc-800 text-xs text-white"
              />
              <label className="inline-flex items-center gap-2 text-xs text-zinc-300">
                <input
                  type="checkbox"
                  checked={planActive}
                  onChange={(e) => setPlanActive(e.target.checked)}
                  className="accent-[#8B5CF6]"
                />
                Active (visible to customers)
              </label>
              <div>
                <button
                  type="submit"
                  disabled={savingPlan}
                  className="min-h-[42px] px-5 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] disabled:opacity-50 text-white text-xs font-semibold"
                >
                  {savingPlan ? 'Saving Plan...' : 'Save Plan'}
                </button>
              </div>
            </form>
          </section>

          <section className="rounded-2xl bg-[#12121A] border border-zinc-800/85 p-5 space-y-4 h-fit">
            <div>
              <h2 className="text-base font-semibold text-white">Bank Transfer Account</h2>
              <p className="text-xs text-zinc-400 mt-0.5">
                Displayed to customers on the subscription page. Leave blank until verified.
              </p>
            </div>
            <form onSubmit={(e) => void handleSaveBank(e)} className="space-y-3">
              <input
                type="text"
                value={bankForm.bankName}
                onChange={(e) => setBankForm((p) => ({ ...p, bankName: e.target.value }))}
                placeholder="Bank name"
                required
                className="w-full min-h-[42px] px-3 rounded-xl bg-[#0D0D14] border border-zinc-800 text-sm text-white"
              />
              <input
                type="text"
                value={bankForm.accountName}
                onChange={(e) => setBankForm((p) => ({ ...p, accountName: e.target.value }))}
                placeholder="Account name"
                required
                className="w-full min-h-[42px] px-3 rounded-xl bg-[#0D0D14] border border-zinc-800 text-sm text-white"
              />
              <input
                type="text"
                value={bankForm.accountNumber}
                onChange={(e) => setBankForm((p) => ({ ...p, accountNumber: e.target.value }))}
                placeholder="Account number"
                required
                className="w-full min-h-[42px] px-3 rounded-xl bg-[#0D0D14] border border-zinc-800 text-sm font-mono text-white tabular-nums"
              />
              <textarea
                rows={3}
                value={bankForm.instructions}
                onChange={(e) => setBankForm((p) => ({ ...p, instructions: e.target.value }))}
                placeholder="Optional transfer instructions"
                className="w-full px-3 py-2 rounded-xl bg-[#0D0D14] border border-zinc-800 text-xs text-white"
              />
              <button
                type="submit"
                disabled={savingBank}
                className="min-h-[42px] px-5 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] disabled:opacity-50 text-white text-xs font-semibold"
              >
                {savingBank ? 'Saving Details...' : 'Save Bank Details'}
              </button>
            </form>
          </section>
        </div>
      )}

      {/* LICENCES */}
      {section === 'licenses' && (
        <section className="rounded-2xl bg-[#12121A] border border-zinc-800/85 p-5 space-y-5">
          <div className="space-y-3">
            <h2 className="text-base font-semibold text-white flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-[#A78BFA]" aria-hidden="true" />
              Single-Use Licence Generator
            </h2>
            <form
              onSubmit={(e) => void handleGenerateLicense(e)}
              className="flex flex-col sm:flex-row gap-3"
            >
              <select
                value={licensePlanId}
                onChange={(e) => setLicensePlanId(e.target.value)}
                className="flex-1 min-h-[42px] px-3 rounded-xl bg-[#0D0D14] border border-zinc-800 text-sm text-white"
              >
                {plans.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.durationDays}d)
                  </option>
                ))}
              </select>
              <input
                type="number"
                min="1"
                max="3650"
                value={licenseDurationOverride}
                onChange={(e) => setLicenseDurationOverride(e.target.value)}
                placeholder="Custom days (optional)"
                className="sm:w-48 min-h-[42px] px-3 rounded-xl bg-[#0D0D14] border border-zinc-800 text-sm text-white tabular-nums"
              />
              <button
                type="submit"
                disabled={generatingLicense || !licensePlanId}
                className="min-h-[42px] px-5 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] disabled:opacity-50 text-white text-xs font-semibold"
              >
                {generatingLicense ? 'Generating...' : 'Generate Code'}
              </button>
            </form>

            {lastGeneratedCode && (
              <div className="rounded-xl bg-[#151324] border border-[#8B5CF6]/50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <p className="text-[11px] font-medium text-[#A78BFA]">
                    Shown Once — Copy & Deliver Securely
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
                    <p className="text-sm font-mono font-semibold text-zinc-100">
                      {lic.maskedCode}{' '}
                      <span
                        className={`ml-2 font-sans text-xs font-semibold capitalize ${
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
                      {lic.planName} ({lic.durationDays}d) · Created {formatDateTime(lic.createdAt)}
                      {lic.redeemedBy ? ` · Redeemed by ${lic.redeemedBy}` : ''}
                    </p>
                  </div>
                  {lic.status === 'unused' && (
                    <button
                      type="button"
                      onClick={() => void handleRevokeLicense(lic.id)}
                      className="self-start sm:self-auto min-h-[34px] px-3 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/35 text-xs font-medium text-rose-300"
                    >
                      Revoke
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        </section>
      )}

      {/* AUDIT & USER SUSPENSION */}
      {section === 'audit' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <section className="lg:col-span-2 rounded-2xl bg-[#12121A] border border-zinc-800/85 p-5 space-y-3">
            <h2 className="text-base font-semibold text-white">Payment & Licence Audit Log</h2>
            {auditLogs.length === 0 ? (
              <p className="text-xs text-zinc-400">No audit entries yet.</p>
            ) : (
              <div className="space-y-2 max-h-[500px] overflow-y-auto terminal-scroll pr-1">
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

          <section className="rounded-2xl bg-[#12121A] border border-zinc-800/85 p-5 space-y-4 h-fit">
            <div className="flex items-start gap-2.5">
              <Ban className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <h2 className="text-base font-semibold text-white">Suspend Customer</h2>
                <p className="text-xs text-zinc-400 mt-0.5">
                  Pauses bot access without deleting WhatsApp credentials.
                </p>
              </div>
            </div>
            <form onSubmit={(e) => void handleSuspendUser(e)} className="space-y-3">
              <input
                type="text"
                value={suspendUid}
                onChange={(e) => setSuspendUid(e.target.value)}
                placeholder="Customer Firebase UID"
                required
                className="w-full min-h-[42px] px-3 rounded-xl bg-[#0D0D14] border border-zinc-800 text-xs font-mono text-white"
              />
              <input
                type="text"
                value={suspendNote}
                onChange={(e) => setSuspendNote(e.target.value)}
                placeholder="Reason / audit note"
                className="w-full min-h-[42px] px-3 rounded-xl bg-[#0D0D14] border border-zinc-800 text-xs text-white"
              />
              <button
                type="submit"
                disabled={suspending}
                className="w-full min-h-[42px] px-4 rounded-xl bg-rose-600/90 hover:bg-rose-500 disabled:opacity-50 text-white text-xs font-semibold"
              >
                {suspending ? 'Suspending...' : 'Suspend Account'}
              </button>
            </form>
          </section>
        </div>
      )}
    </div>
  );
}
