import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  Loader2,
  RefreshCw,
  Settings2,
  ShieldCheck,
  Trash2,
  UserCheck,
  Wallet,
  X,
} from 'lucide-react';
import {
  AffiliateApiError,
  approveAdminAffiliate,
  deleteAdminAffiliate,
  fetchAdminAffiliateAdmins,
  fetchAdminAffiliateDetail,
  fetchAdminAffiliateOverview,
  fetchAdminAffiliates,
  fetchAdminCommissions,
  fetchAdminLedgerAudit,
  fetchAdminWithdrawals,
  formatCommissionRate,
  formatMinorAmount,
  markAdminWithdrawalPaid,
  markAdminWithdrawalProcessing,
  parseMajorToMinor,
  rejectAdminAffiliate,
  rejectAdminWithdrawal,
  removeAdminAffiliateAdmin,
  resolveAdminManualCommission,
  setAdminAffiliateSuspension,
  updateAdminAffiliateSettings,
  upsertAdminAffiliateAdmin,
  type AdminAffiliateDetailResponse,
  type AdminAffiliateListItem,
  type AdminCommissionDoc,
  type AdminOverviewResponse,
  type AffiliateAdminRole,
  type AffiliateAdminUser,
  type AffiliateWithdrawalItem,
  type GetIdTokenFn,
  type LedgerAuditReport,
} from '../utils/affiliateClient';

interface AdminAffiliatesPanelProps {
  getIdToken: GetIdTokenFn;
}

type AdminAffiliateSubTab = 'overview' | 'affiliates' | 'withdrawals' | 'commissions' | 'settings';

function formatDateTime(value: string | null | undefined): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const AdminAffiliatesPanel: React.FC<AdminAffiliatesPanelProps> = ({ getIdToken }) => {
  const [subTab, setSubTab] = useState<AdminAffiliateSubTab>('overview');
  const [overview, setOverview] = useState<AdminOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ message: string; unavailable: boolean; status: number } | null>(null);
  const [notice, setNotice] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  // Ledger audit
  const [auditing, setAuditing] = useState(false);
  const [auditReport, setAuditReport] = useState<LedgerAuditReport | null>(null);

  // Affiliates list & detail inspection
  const [affFilter, setAffFilter] = useState<string>('');
  const [affiliates, setAffiliates] = useState<AdminAffiliateListItem[]>([]);
  const [affLoading, setAffLoading] = useState(false);
  const [selectedDetail, setSelectedDetail] = useState<AdminAffiliateDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [actionTargetUid, setActionTargetUid] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [suspendReason, setSuspendReason] = useState('');
  const [deleteReason, setDeleteReason] = useState('');
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // Withdrawals
  const [wdFilter, setWdFilter] = useState<string>('pending');
  const [withdrawals, setWithdrawals] = useState<AffiliateWithdrawalItem[]>([]);
  const [wdLoading, setWdLoading] = useState(false);
  const [wdActionId, setWdActionId] = useState<string | null>(null);
  const [wdPayoutRef, setWdPayoutRef] = useState('');
  const [wdNote, setWdNote] = useState('');
  const [wdRejectReason, setWdRejectReason] = useState('');

  // Commissions
  const [commFilter, setCommFilter] = useState<string>('needs_manual_review');
  const [commissions, setCommissions] = useState<AdminCommissionDoc[]>([]);
  const [commLoading, setCommLoading] = useState(false);
  const [resolveId, setResolveId] = useState<string | null>(null);
  const [resolveAmountMajor, setResolveAmountMajor] = useState('');
  const [resolveNote, setResolveNote] = useState('');

  // Settings & RBAC
  const [minWithdrawMajor, setMinWithdrawMajor] = useState('');
  const [withdrawalsEnabled, setWithdrawalsEnabled] = useState(true);
  const [programOpen, setProgramOpen] = useState(false);
  const [processingScheduleText, setProcessingScheduleText] = useState('');
  const [savingSettings, setSavingSettings] = useState(false);

  const [admins, setAdmins] = useState<AffiliateAdminUser[]>([]);
  const [primarySuperAdminEmail, setPrimarySuperAdminEmail] = useState<string>('');
  const [adminsError, setAdminsError] = useState<string | null>(null);
  const [isSuperAdmin, setIsSuperAdmin] = useState<boolean>(false);
  const [togglingProgram, setTogglingProgram] = useState(false);
  const [newAdminEmail, setNewAdminEmail] = useState('');
  const [newAdminRole, setNewAdminRole] = useState<AffiliateAdminRole>('affiliate_manager');
  const [newAdminActive, setNewAdminActive] = useState(true);
  const [savingAdmin, setSavingAdmin] = useState(false);
  const [confirmRemoveAdminId, setConfirmRemoveAdminId] = useState<string | null>(null);
  const [removingAdminId, setRemovingAdminId] = useState<string | null>(null);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchAdminAffiliateOverview(getIdToken);
      setOverview(data);
      if (data.settings) {
        setMinWithdrawMajor(String(Math.round(data.settings.minWithdrawalMinor / 100)));
        setWithdrawalsEnabled(data.settings.withdrawalsEnabled);
        setProgramOpen(data.settings.programOpen);
        setProcessingScheduleText(data.settings.processingScheduleText || '');
      }
    } catch (err) {
      const apiErr = err instanceof AffiliateApiError ? err : null;
      setError({
        message: apiErr?.message || 'Unable to load Affiliate Admin overview.',
        unavailable: apiErr ? apiErr.isUnavailable : true,
        status: apiErr?.status ?? 500,
      });
    } finally {
      setLoading(false);
    }
  }, [getIdToken]);

  const loadAffiliates = useCallback(
    async (status = affFilter) => {
      setAffLoading(true);
      try {
        const res = await fetchAdminAffiliates(getIdToken, {
          status: status || undefined,
          limit: 50,
        });
        setAffiliates(res.items);
      } catch (err) {
        setNotice({
          tone: 'error',
          text: err instanceof Error ? err.message : 'Failed to load affiliates.',
        });
      } finally {
        setAffLoading(false);
      }
    },
    [affFilter, getIdToken]
  );

  const loadWithdrawals = useCallback(
    async (status = wdFilter) => {
      setWdLoading(true);
      try {
        const res = await fetchAdminWithdrawals(getIdToken, {
          status: status || undefined,
          limit: 50,
        });
        setWithdrawals(res.items);
      } catch (err) {
        setNotice({
          tone: 'error',
          text: err instanceof Error ? err.message : 'Failed to load withdrawals.',
        });
      } finally {
        setWdLoading(false);
      }
    },
    [wdFilter, getIdToken]
  );

  const loadCommissions = useCallback(
    async (status = commFilter) => {
      setCommLoading(true);
      try {
        const res = await fetchAdminCommissions(getIdToken, {
          status: status || undefined,
          limit: 50,
        });
        setCommissions(res.items);
      } catch (err) {
        setNotice({
          tone: 'error',
          text: err instanceof Error ? err.message : 'Failed to load commissions.',
        });
      } finally {
        setCommLoading(false);
      }
    },
    [commFilter, getIdToken]
  );

  const loadAdmins = useCallback(async () => {
    setAdminsError(null);
    try {
      const res = await fetchAdminAffiliateAdmins(getIdToken);
      setAdmins(res.items);
      if (res.primarySuperAdminEmail) {
        setPrimarySuperAdminEmail(res.primarySuperAdminEmail.trim().toLowerCase());
      }
      setIsSuperAdmin(true);
    } catch (err) {
      setIsSuperAdmin(false);
      setAdminsError(err instanceof Error ? err.message : 'Unable to load affiliate admins.');
    }
  }, [getIdToken]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const overviewReady = overview !== null;
  const knownRole = overview?.currentAdminRole;

  useEffect(() => {
    if (!overviewReady) return;
    if (knownRole && knownRole !== 'super_admin') {
      setIsSuperAdmin(false);
      setAdminsError(null);
      return;
    }
    void loadAdmins();
  }, [overviewReady, knownRole, loadAdmins]);

  useEffect(() => {
    if (!overviewReady) return;
    if (subTab === 'affiliates') void loadAffiliates(affFilter);
    if (subTab === 'withdrawals') void loadWithdrawals(wdFilter);
    if (subTab === 'commissions') void loadCommissions(commFilter);
    if (subTab === 'settings' && (!knownRole || knownRole === 'super_admin')) void loadAdmins();
  }, [overviewReady, knownRole, subTab, affFilter, wdFilter, commFilter, loadAffiliates, loadWithdrawals, loadCommissions, loadAdmins]);

  useEffect(() => {
    let debounceTimer: number | null = null;
    const triggerLiveRefresh = () => {
      if (debounceTimer !== null) window.clearTimeout(debounceTimer);
      debounceTimer = window.setTimeout(() => {
        void loadOverview();
        if (subTab === 'affiliates') void loadAffiliates(affFilter);
        if (subTab === 'withdrawals') void loadWithdrawals(wdFilter);
        if (subTab === 'commissions') void loadCommissions(commFilter);
        if (subTab === 'settings' && (!knownRole || knownRole === 'super_admin')) void loadAdmins();
      }, 250);
    };
    window.addEventListener('phantom:sync-affiliate', triggerLiveRefresh);
    const onVisibility = () => {
      if (!document.hidden) triggerLiveRefresh();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      if (debounceTimer !== null) window.clearTimeout(debounceTimer);
      window.removeEventListener('phantom:sync-affiliate', triggerLiveRefresh);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [loadOverview, loadAffiliates, loadWithdrawals, loadCommissions, loadAdmins, subTab, affFilter, wdFilter, commFilter, knownRole]);

  const handleRunAudit = async () => {
    setAuditing(true);
    setNotice(null);
    try {
      const report = await fetchAdminLedgerAudit(getIdToken);
      setAuditReport(report);
      setNotice({
        tone: report.allValid ? 'ok' : 'error',
        text: report.allValid
          ? `Ledger audit passed for ${report.checkedAffiliates} affiliate account(s).`
          : `Ledger audit found ${report.mismatches.length} mismatch(es).`,
      });
    } catch (err) {
      setNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Ledger audit failed.',
      });
    } finally {
      setAuditing(false);
    }
  };

  const handleInspectAffiliate = async (uid: string) => {
    setDetailLoading(true);
    setNotice(null);
    try {
      const detail = await fetchAdminAffiliateDetail(getIdToken, uid);
      setSelectedDetail(detail);
    } catch (err) {
      setNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Could not inspect affiliate details.',
      });
    } finally {
      setDetailLoading(false);
    }
  };

  const handleApproveAffiliate = async (uid: string, wasRejected = false) => {
    setBusyKey(`approve:${uid}`);
    setNotice(null);
    try {
      const res = await approveAdminAffiliate(getIdToken, uid);
      setAffiliates((prev) =>
        prev
          .map((item) =>
            item._id === uid
              ? { ...item, status: 'active' as const, referralCode: res.profile.referralCode }
              : item
          )
          .filter((item) => !affFilter || item.status === affFilter)
      );
      setNotice({
        tone: 'ok',
        text: wasRejected
          ? 'Affiliate accepted back and reactivated.'
          : 'Affiliate approved and referral code issued.',
      });
      void Promise.all([loadOverview(), loadAffiliates(affFilter)]);
    } catch (err) {
      setNotice({ tone: 'error', text: err instanceof Error ? err.message : 'Approve failed.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleRejectAffiliate = async (uid: string) => {
    if (rejectReason.trim().length < 3) {
      setNotice({ tone: 'error', text: 'Enter a rejection reason (at least 3 characters).' });
      return;
    }
    setBusyKey(`reject:${uid}`);
    setNotice(null);
    try {
      await rejectAdminAffiliate(getIdToken, uid, rejectReason.trim());
      setAffiliates((prev) =>
        prev
          .map((item) => (item._id === uid ? { ...item, status: 'rejected' as const } : item))
          .filter((item) => !affFilter || item.status === affFilter)
      );
      setRejectReason('');
      setActionTargetUid(null);
      setNotice({ tone: 'ok', text: 'Affiliate application rejected.' });
      void Promise.all([loadOverview(), loadAffiliates(affFilter)]);
    } catch (err) {
      setNotice({ tone: 'error', text: err instanceof Error ? err.message : 'Reject failed.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleSuspension = async (uid: string, suspended: boolean) => {
    setBusyKey(`suspend:${uid}`);
    setNotice(null);
    try {
      await setAdminAffiliateSuspension(getIdToken, uid, {
        suspended,
        reason: suspendReason.trim() || undefined,
      });
      setSuspendReason('');
      setActionTargetUid(null);
      setNotice({
        tone: 'ok',
        text: suspended
          ? 'Withdrawal privileges suspended.'
          : 'Withdrawal privileges reinstated.',
      });
      await Promise.all([loadOverview(), loadAffiliates(affFilter)]);
      if (selectedDetail?.profile._id === uid) {
        await handleInspectAffiliate(uid);
      }
    } catch (err) {
      setNotice({ tone: 'error', text: err instanceof Error ? err.message : 'Update failed.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeleteAffiliate = async (uid: string, displayName?: string | null) => {
    setBusyKey(`delete:${uid}`);
    setNotice(null);
    try {
      const res = await deleteAdminAffiliate(getIdToken, uid, deleteReason.trim() || undefined);
      setAffiliates((prev) => prev.filter((item) => item._id !== uid));
      if (selectedDetail?.profile._id === uid) {
        setSelectedDetail(null);
      }
      setDeleteReason('');
      setActionTargetUid(null);
      setNotice({
        tone: 'ok',
        text: `Deleted affiliate data for ${displayName || res.deletedDisplayName || uid}${res.deletedCode ? ` (code ${res.deletedCode} invalidated)` : ''}. Removed ${res.deletedCounts.withdrawals} withdrawal(s), ${res.deletedCounts.commissions} commission(s), and ${res.deletedCounts.ledger} ledger record(s). Their PHANTOM bot account was not touched.`,
      });
      await Promise.all([
        loadOverview(),
        loadAffiliates(affFilter),
        loadWithdrawals(wdFilter),
        loadCommissions(commFilter),
      ]);
    } catch (err) {
      setNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Failed to delete affiliate record.',
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleMarkProcessing = async (id: string) => {
    setBusyKey(`wd-proc:${id}`);
    setNotice(null);
    try {
      await markAdminWithdrawalProcessing(getIdToken, id, wdNote.trim() || undefined);
      setWdNote('');
      setWdActionId(null);
      setNotice({ tone: 'ok', text: 'Withdrawal marked as processing.' });
      await Promise.all([loadOverview(), loadWithdrawals(wdFilter)]);
    } catch (err) {
      setNotice({ tone: 'error', text: err instanceof Error ? err.message : 'Action failed.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleMarkPaid = async (id: string) => {
    if (wdPayoutRef.trim().length < 2) {
      setNotice({ tone: 'error', text: 'Enter the payout bank reference before marking paid.' });
      return;
    }
    setBusyKey(`wd-paid:${id}`);
    setNotice(null);
    try {
      await markAdminWithdrawalPaid(getIdToken, id, {
        payoutReference: wdPayoutRef.trim(),
        note: wdNote.trim() || undefined,
      });
      setWdPayoutRef('');
      setWdNote('');
      setWdActionId(null);
      setNotice({ tone: 'ok', text: 'Withdrawal marked as paid and recorded in the ledger.' });
      await Promise.all([loadOverview(), loadWithdrawals(wdFilter)]);
    } catch (err) {
      setNotice({ tone: 'error', text: err instanceof Error ? err.message : 'Mark paid failed.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleRejectWithdrawal = async (id: string) => {
    if (wdRejectReason.trim().length < 3) {
      setNotice({ tone: 'error', text: 'Enter a rejection reason (at least 3 characters).' });
      return;
    }
    setBusyKey(`wd-rej:${id}`);
    setNotice(null);
    try {
      await rejectAdminWithdrawal(getIdToken, id, wdRejectReason.trim());
      setWdRejectReason('');
      setWdActionId(null);
      setNotice({ tone: 'ok', text: 'Withdrawal rejected and reserved funds released.' });
      await Promise.all([loadOverview(), loadWithdrawals(wdFilter)]);
    } catch (err) {
      setNotice({ tone: 'error', text: err instanceof Error ? err.message : 'Reject failed.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleResolveCommission = async (id: string) => {
    const eligibleAmountMinor = parseMajorToMinor(resolveAmountMajor);
    if (!eligibleAmountMinor) {
      setNotice({ tone: 'error', text: 'Enter a valid eligible amount in Naira.' });
      return;
    }
    if (resolveNote.trim().length < 3) {
      setNotice({ tone: 'error', text: 'Enter an audit note explaining this resolution.' });
      return;
    }
    setBusyKey(`comm:${id}`);
    setNotice(null);
    try {
      await resolveAdminManualCommission(getIdToken, id, {
        eligibleAmountMinor,
        note: resolveNote.trim(),
      });
      setResolveId(null);
      setResolveAmountMajor('');
      setResolveNote('');
      setNotice({ tone: 'ok', text: 'Commission resolved and credited to ledger.' });
      await Promise.all([loadOverview(), loadCommissions(commFilter)]);
    } catch (err) {
      setNotice({ tone: 'error', text: err instanceof Error ? err.message : 'Resolve failed.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    const minWithdrawalMinor = parseMajorToMinor(minWithdrawMajor);
    if (!minWithdrawalMinor) {
      setNotice({ tone: 'error', text: 'Enter a valid minimum withdrawal amount in Naira.' });
      return;
    }
    setSavingSettings(true);
    setNotice(null);
    try {
      await updateAdminAffiliateSettings(getIdToken, {
        minWithdrawalMinor,
        withdrawalsEnabled,
        programOpen,
        processingScheduleText: processingScheduleText.trim(),
      });
      setNotice({ tone: 'ok', text: 'Affiliate global settings saved.' });
      await loadOverview();
    } catch (err) {
      setNotice({ tone: 'error', text: err instanceof Error ? err.message : 'Save failed.' });
    } finally {
      setSavingSettings(false);
    }
  };

  const handleToggleProgramOpen = async () => {
    if (!isSuperAdmin || !overview?.settings) return;
    const nextOpen = !overview.settings.programOpen;
    setTogglingProgram(true);
    setNotice(null);
    try {
      await updateAdminAffiliateSettings(getIdToken, { programOpen: nextOpen });
      setProgramOpen(nextOpen);
      setNotice({
        tone: 'ok',
        text: nextOpen
          ? 'Allow New Affiliate Applications turned ON — new users can now apply.'
          : 'Allow New Affiliate Applications turned OFF — new applications are blocked. Existing affiliates, referral links, commissions, and withdrawals continue normally.',
      });
      await loadOverview();
    } catch (err) {
      setNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Could not update affiliate programme status.',
      });
    } finally {
      setTogglingProgram(false);
    }
  };

  const handleUpsertAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAdminEmail.trim()) return;
    setSavingAdmin(true);
    setNotice(null);
    try {
      await upsertAdminAffiliateAdmin(getIdToken, {
        email: newAdminEmail.trim().toLowerCase(),
        role: newAdminRole,
        active: newAdminActive,
      });
      setNewAdminEmail('');
      setNotice({ tone: 'ok', text: 'Affiliate administrator permissions updated.' });
      await loadAdmins();
    } catch (err) {
      setNotice({ tone: 'error', text: err instanceof Error ? err.message : 'Update failed.' });
    } finally {
      setSavingAdmin(false);
    }
  };

  const handleRemoveAdmin = async (admin: AffiliateAdminUser) => {
    setRemovingAdminId(admin._id);
    setNotice(null);
    try {
      await removeAdminAffiliateAdmin(getIdToken, admin._id);
      setConfirmRemoveAdminId(null);
      setNotice({
        tone: 'ok',
        text: `Removed ${admin.email} (${admin.role}) from affiliate administrators immediately.`,
      });
      await loadAdmins();
    } catch (err) {
      setNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Could not remove administrator.',
      });
    } finally {
      setRemovingAdminId(null);
    }
  };

  if (loading) {
    return (
      <div className="rounded-2xl bg-[#12121A] border border-zinc-800/85 p-8 flex items-center justify-center gap-3 text-sm text-zinc-400">
        <Loader2 className="w-5 h-5 animate-spin text-[#A78BFA]" aria-hidden="true" />
        Loading Affiliate Admin...
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-2xl bg-[#12121A] border border-rose-500/35 p-6 space-y-3" data-testid="admin-affiliates-error">
        <div className="flex items-start gap-3">
          <AlertCircle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="space-y-1">
            <h2 className="text-sm font-bold text-white">
              {error.status === 403
                ? 'Affiliate Admin Access Denied'
                : error.unavailable
                ? 'Affiliate Service Unavailable'
                : 'Could Not Load Affiliate Admin'}
            </h2>
            <p className="text-xs text-zinc-300 leading-relaxed">{error.message}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void loadOverview()}
          className="inline-flex items-center gap-1.5 min-h-[38px] px-4 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-xs font-semibold text-white"
        >
          <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
          Retry
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-4" data-testid="admin-affiliates-panel">
      {/* Notice */}
      {notice && (
        <div
          role={notice.tone === 'error' ? 'alert' : 'status'}
          className={`rounded-xl p-3.5 flex items-start gap-2.5 text-xs border ${
            notice.tone === 'ok'
              ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-200'
              : 'bg-rose-500/10 border-rose-500/35 text-rose-200'
          }`}
        >
          {notice.tone === 'ok' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
          ) : (
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
          )}
          <span className="flex-1">{notice.text}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            aria-label="Dismiss notice"
            className="text-zinc-400 hover:text-white"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Sub-navigation */}
      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
        {(
          [
            { id: 'overview', label: 'Overview', icon: ShieldCheck },
            { id: 'affiliates', label: `Affiliates (${overview?.affiliates.total ?? 0})`, icon: UserCheck },
            {
              id: 'withdrawals',
              label: `Withdrawals (${(overview?.withdrawals.pending ?? 0) + (overview?.withdrawals.processing ?? 0)})`,
              icon: Wallet,
            },
            {
              id: 'commissions',
              label: `Commissions (${overview?.manualReviewCommissions ?? 0})`,
              icon: Eye,
            },
            { id: 'settings', label: 'Settings & RBAC', icon: Settings2 },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = subTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              data-testid={`admin-aff-subtab-${tab.id}`}
              onClick={() => setSubTab(tab.id)}
              className={`shrink-0 inline-flex items-center gap-1.5 min-h-[36px] px-3.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
                active
                  ? 'bg-[#8B5CF6]/25 text-white border border-[#8B5CF6]/55'
                  : 'bg-[#12121A] text-zinc-400 hover:text-white border border-zinc-800'
              }`}
            >
              <Icon className="w-3.5 h-3.5" aria-hidden="true" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Overview */}
      {subTab === 'overview' && overview && (
        <section className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-3">
            {[
              { label: 'Active Affiliates', value: String(overview.affiliates.active), tone: 'text-emerald-300' },
              { label: 'Pending Applications', value: String(overview.affiliates.pending), tone: 'text-amber-300' },
              { label: 'Suspended Withdrawals', value: String(overview.affiliates.withdrawalSuspended), tone: overview.affiliates.withdrawalSuspended > 0 ? 'text-rose-300' : 'text-zinc-300' },
              { label: 'Outstanding Liability', value: formatMinorAmount(overview.liability.outstandingMinor), tone: 'text-[#C4B5FD]' },
              { label: 'Manual Review Comm.', value: String(overview.manualReviewCommissions), tone: 'text-rose-300' },
              { label: 'Total Earned', value: formatMinorAmount(overview.liability.totalEarnedMinor), tone: 'text-white' },
              { label: 'Available Balances', value: formatMinorAmount(overview.liability.totalAvailableMinor), tone: 'text-emerald-300' },
              { label: 'Reserved Payouts', value: formatMinorAmount(overview.liability.totalReservedMinor), tone: 'text-amber-300' },
              { label: 'Total Withdrawn', value: formatMinorAmount(overview.liability.totalWithdrawnMinor), tone: 'text-zinc-200' },
            ].map((kpi) => (
              <div key={kpi.label} className="rounded-2xl bg-[#12121A] border border-zinc-800/85 p-4 min-w-0">
                <p className="text-[11px] font-medium text-zinc-400 truncate">{kpi.label}</p>
                <p className={`text-xl font-bold tabular-nums mt-1 truncate ${kpi.tone}`}>{kpi.value}</p>
              </div>
            ))}
          </div>

          <div className="rounded-2xl bg-[#12121A] border border-zinc-800/85 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-semibold text-white">Allow New Affiliate Applications</h3>
                <span
                  data-testid="admin-aff-program-status"
                  className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                    overview.settings?.programOpen
                      ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                      : 'bg-zinc-800 text-zinc-300 border border-zinc-700'
                  }`}
                >
                  {overview.settings?.programOpen ? 'ON' : 'OFF'}
                </span>
              </div>
              <p className="text-xs text-zinc-400">
                {overview.settings?.programOpen
                  ? 'New users can submit affiliate applications. All existing affiliate features continue normally.'
                  : 'Only new affiliate applications are paused. Existing affiliates, referral links, attributions, commissions, dashboards, and withdrawals continue working normally.'}
              </p>
            </div>
            {isSuperAdmin ? (
              <button
                type="button"
                data-testid="admin-aff-program-toggle"
                disabled={togglingProgram}
                onClick={() => void handleToggleProgramOpen()}
                className={`shrink-0 inline-flex items-center justify-center gap-2 min-h-[40px] px-4 rounded-xl text-xs font-semibold text-white disabled:opacity-60 transition-colors ${
                  overview.settings?.programOpen
                    ? 'bg-rose-600 hover:bg-rose-500'
                    : 'bg-emerald-600 hover:bg-emerald-500'
                }`}
              >
                {togglingProgram && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
                {overview.settings?.programOpen ? 'Pause New Applications' : 'Allow New Applications'}
              </button>
            ) : (
              <span className="shrink-0 text-[11px] font-medium text-zinc-400">
                Super admin only
              </span>
            )}
          </div>

          <div className="rounded-2xl bg-[#12121A] border border-zinc-800/85 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-1">
              <h3 className="text-sm font-semibold text-white">Financial Ledger Conservation Audit</h3>
              <p className="text-xs text-zinc-400">
                Verifies every affiliate&apos;s balance counters against the immutable ledger entries in PHANTOM&apos;s database.
              </p>
            </div>
            <button
              type="button"
              disabled={auditing}
              onClick={() => void handleRunAudit()}
              className="shrink-0 inline-flex items-center justify-center gap-2 min-h-[40px] px-4 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] disabled:opacity-60 text-xs font-semibold text-white"
            >
              {auditing && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
              Run Ledger Audit
            </button>
          </div>

          {auditReport && (
            <div
              className={`rounded-2xl border p-4 text-xs space-y-2 ${
                auditReport.allValid
                  ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-100'
                  : 'bg-rose-500/10 border-rose-500/35 text-rose-100'
              }`}
            >
              <p className="font-semibold">
                {auditReport.allValid
                  ? `All ${auditReport.checkedAffiliates} affiliates balanced cleanly (conservation delta: ${formatMinorAmount(auditReport.totals.conservationDeltaMinor)}).`
                  : `${auditReport.mismatches.length} mismatch(es) detected out of ${auditReport.checkedAffiliates} affiliates.`}
              </p>
              <p className="text-[11px] opacity-80">Audited {formatDateTime(auditReport.auditedAt)}</p>
            </div>
          )}
        </section>
      )}

      {/* Affiliates List & Detail */}
      {subTab === 'affiliates' && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            {(['', 'pending', 'active', 'rejected'] as const).map((st) => (
              <button
                key={st || 'all'}
                type="button"
                onClick={() => setAffFilter(st)}
                className={`min-h-[34px] px-3 rounded-lg text-xs font-medium capitalize border ${
                  affFilter === st
                    ? 'bg-[#8B5CF6]/20 border-[#8B5CF6]/55 text-white'
                    : 'bg-[#12121A] border-zinc-800 text-zinc-400 hover:text-white'
                }`}
              >
                {st || 'All'}
              </button>
            ))}
          </div>

          {affLoading ? (
            <p className="text-xs text-zinc-400">Loading affiliates...</p>
          ) : affiliates.length === 0 ? (
            <p className="text-xs text-zinc-400">No affiliates match this filter.</p>
          ) : (
            <div className="space-y-2.5">
              {affiliates.map((aff) => (
                <div
                  key={aff._id}
                  className="rounded-2xl bg-[#12121A] border border-zinc-800/85 p-4 space-y-3"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="space-y-0.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-white">{aff.displayName}</span>
                        <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-zinc-800 text-zinc-300">
                          {aff.status}
                        </span>
                        {aff.withdrawalSuspended && (
                          <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-rose-500/20 text-rose-300 border border-rose-500/35">
                            Withdrawals Suspended
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-zinc-400 truncate">
                        {aff.email} {aff.referralCode ? `· Code: ${aff.referralCode}` : ''}
                      </p>
                      {aff.stats && (
                        <p className="text-xs text-zinc-300 tabular-nums">
                          Avail: {formatMinorAmount(aff.stats.availableBalanceMinor)} · Reserved:{' '}
                          {formatMinorAmount(aff.stats.reservedBalanceMinor)} · Refs: {aff.stats.referredCustomersCount} · Conv:{' '}
                          {aff.stats.paidConversionsCount}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleInspectAffiliate(aff._id)}
                        className="min-h-[34px] px-3 rounded-lg bg-[#181824] hover:bg-zinc-800 border border-zinc-700 text-xs font-medium text-zinc-200"
                      >
                        Inspect
                      </button>
                      {aff.status === 'pending' && (
                        <>
                          <button
                            type="button"
                            disabled={busyKey === `approve:${aff._id}`}
                            onClick={() => void handleApproveAffiliate(aff._id, false)}
                            className="min-h-[34px] px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white disabled:opacity-50"
                          >
                            Approve
                          </button>
                          <button
                            type="button"
                            onClick={() => setActionTargetUid(actionTargetUid === `rej:${aff._id}` ? null : `rej:${aff._id}`)}
                            className="min-h-[34px] px-3 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/35 text-xs font-medium text-rose-300"
                          >
                            Reject
                          </button>
                        </>
                      )}
                      {aff.status === 'rejected' && (
                        <button
                          type="button"
                          disabled={busyKey === `approve:${aff._id}`}
                          onClick={() => void handleApproveAffiliate(aff._id, true)}
                          className="min-h-[34px] px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white disabled:opacity-50"
                        >
                          Accept Back
                        </button>
                      )}
                      {aff.status === 'active' && (
                        <button
                          type="button"
                          onClick={() => setActionTargetUid(actionTargetUid === `sus:${aff._id}` ? null : `sus:${aff._id}`)}
                          className={`min-h-[34px] px-3 rounded-lg text-xs font-medium border ${
                            aff.withdrawalSuspended
                              ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                              : 'bg-amber-500/15 border-amber-500/35 text-amber-200'
                          }`}
                        >
                          {aff.withdrawalSuspended ? 'Reinstate Withdrawals' : 'Suspend Withdrawals'}
                        </button>
                      )}
                      <button
                        type="button"
                        data-testid={`admin-aff-delete-btn-${aff._id}`}
                        onClick={() => {
                          setDeleteReason('');
                          setActionTargetUid(actionTargetUid === `del:${aff._id}` ? null : `del:${aff._id}`);
                        }}
                        className="inline-flex items-center gap-1 min-h-[34px] px-3 rounded-lg bg-rose-500/12 hover:bg-rose-500/22 border border-rose-500/35 text-xs font-medium text-rose-300"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        Delete Affiliate
                      </button>
                    </div>
                  </div>

                  {actionTargetUid === `rej:${aff._id}` && (
                    <div className="flex flex-col sm:flex-row gap-2 pt-2 border-t border-zinc-800">
                      <input
                        type="text"
                        value={rejectReason}
                        onChange={(e) => setRejectReason(e.target.value)}
                        placeholder="Rejection reason (required)"
                        className="flex-1 min-h-[36px] px-3 rounded-lg bg-[#0D0D14] border border-zinc-700 text-xs text-white"
                      />
                      <button
                        type="button"
                        disabled={busyKey === `reject:${aff._id}`}
                        onClick={() => void handleRejectAffiliate(aff._id)}
                        className="min-h-[36px] px-4 rounded-lg bg-rose-600 hover:bg-rose-500 text-xs font-semibold text-white disabled:opacity-50"
                      >
                        Confirm Reject
                      </button>
                    </div>
                  )}

                  {actionTargetUid === `sus:${aff._id}` && (
                    <div className="flex flex-col sm:flex-row gap-2 pt-2 border-t border-zinc-800">
                      <input
                        type="text"
                        value={suspendReason}
                        onChange={(e) => setSuspendReason(e.target.value)}
                        placeholder={aff.withdrawalSuspended ? 'Reinstatement note (optional)' : 'Suspension reason'}
                        className="flex-1 min-h-[36px] px-3 rounded-lg bg-[#0D0D14] border border-zinc-700 text-xs text-white"
                      />
                      <button
                        type="button"
                        disabled={busyKey === `suspend:${aff._id}`}
                        onClick={() => void handleToggleSuspension(aff._id, !aff.withdrawalSuspended)}
                        className="min-h-[36px] px-4 rounded-lg bg-[#8B5CF6] hover:bg-[#7C3AED] text-xs font-semibold text-white disabled:opacity-50"
                      >
                        {aff.withdrawalSuspended ? 'Confirm Reinstate' : 'Confirm Suspend'}
                      </button>
                    </div>
                  )}

                  {actionTargetUid === `del:${aff._id}` && (
                    <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 space-y-2.5">
                      <p className="text-xs text-rose-100 leading-relaxed">
                        Permanently delete <strong>{aff.displayName}</strong>&apos;s affiliate profile, referral code{aff.referralCode ? ` (${aff.referralCode})` : ''}, all balances, <strong>all withdrawals (including pending/processing)</strong>, commissions, referrals, and ledger history? They will have to re-apply and get a brand-new code. Their PHANTOM bot account and WhatsApp session stay untouched.
                      </p>
                      <div className="flex flex-col sm:flex-row gap-2">
                        <input
                          type="text"
                          value={deleteReason}
                          onChange={(e) => setDeleteReason(e.target.value)}
                          placeholder="Reason (optional)"
                          className="flex-1 min-h-[36px] px-3 rounded-lg bg-[#0D0D14] border border-zinc-700 text-xs text-white"
                        />
                        <button
                          type="button"
                          data-testid={`admin-aff-confirm-delete-${aff._id}`}
                          disabled={busyKey === `delete:${aff._id}`}
                          onClick={() => void handleDeleteAffiliate(aff._id, aff.displayName)}
                          className="inline-flex items-center justify-center gap-1.5 min-h-[36px] px-4 rounded-lg bg-rose-600 hover:bg-rose-500 text-xs font-semibold text-white disabled:opacity-50"
                        >
                          {busyKey === `delete:${aff._id}` && (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                          )}
                          Confirm Delete Affiliate
                        </button>
                        <button
                          type="button"
                          onClick={() => setActionTargetUid(null)}
                          className="min-h-[36px] px-3 rounded-lg bg-[#0D0D14] border border-zinc-700 text-xs text-zinc-300"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* Inspected Affiliate Profile, Commissions, Ledger & Withdrawals */}
          {(detailLoading || selectedDetail) && (
            <div className="rounded-2xl bg-[#151324] border border-[#8B5CF6]/45 p-5 space-y-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-bold text-white">
                      {detailLoading
                        ? 'Loading affiliate detail...'
                        : `${selectedDetail?.profile.displayName} (${selectedDetail?.profile.email})`}
                    </h3>
                    {selectedDetail?.profile.withdrawalSuspended && (
                      <span
                        data-testid="admin-aff-detail-suspended-badge"
                        className="text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-rose-500/20 text-rose-300 border border-rose-500/35"
                      >
                        Withdrawals Suspended
                      </span>
                    )}
                  </div>
                  {selectedDetail && (
                    <p className="text-xs text-zinc-400 mt-0.5 font-mono">
                      UID: {selectedDetail.profile._id} · Code: {selectedDetail.profile.referralCode || '—'}
                    </p>
                  )}
                  {selectedDetail?.profile.withdrawalSuspended && (
                    <p className="text-xs text-rose-200 mt-1">
                      {selectedDetail.profile.suspensionReason
                        ? `Suspension reason: ${selectedDetail.profile.suspensionReason} · `
                        : ''}
                      New withdrawal requests are blocked; referrals, commissions, balances, and existing pending payouts continue normally.
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {selectedDetail && (
                    <button
                      type="button"
                      onClick={() => {
                        setDeleteReason('');
                        setActionTargetUid(
                          actionTargetUid === `del-detail:${selectedDetail.profile._id}`
                            ? null
                            : `del-detail:${selectedDetail.profile._id}`
                        );
                      }}
                      className="inline-flex items-center gap-1 min-h-[32px] px-2.5 rounded-lg bg-rose-500/12 hover:bg-rose-500/22 border border-rose-500/35 text-[11px] font-medium text-rose-300"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      Delete Affiliate
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setSelectedDetail(null)}
                    className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {selectedDetail && actionTargetUid === `del-detail:${selectedDetail.profile._id}` && (
                <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 space-y-2.5">
                  <p className="text-xs text-rose-100 leading-relaxed">
                    Permanently erase all affiliate records for <strong>{selectedDetail.profile.displayName}</strong> — referral code{selectedDetail.profile.referralCode ? ` (${selectedDetail.profile.referralCode})` : ''}, balances, ALL withdrawals (including pending/processing), commissions, and history. Their PHANTOM bot account is NOT deleted.
                  </p>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      value={deleteReason}
                      onChange={(e) => setDeleteReason(e.target.value)}
                      placeholder="Reason (optional)"
                      className="flex-1 min-h-[36px] px-3 rounded-lg bg-[#0D0D14] border border-zinc-700 text-xs text-white"
                    />
                    <button
                      type="button"
                      disabled={busyKey === `delete:${selectedDetail.profile._id}`}
                      onClick={() =>
                        void handleDeleteAffiliate(
                          selectedDetail.profile._id,
                          selectedDetail.profile.displayName
                        )
                      }
                      className="inline-flex items-center justify-center gap-1.5 min-h-[36px] px-4 rounded-lg bg-rose-600 hover:bg-rose-500 text-xs font-semibold text-white disabled:opacity-50"
                    >
                      {busyKey === `delete:${selectedDetail.profile._id}` && (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                      )}
                      Confirm Delete Affiliate
                    </button>
                    <button
                      type="button"
                      onClick={() => setActionTargetUid(null)}
                      className="min-h-[36px] px-3 rounded-lg bg-[#0D0D14] border border-zinc-700 text-xs text-zinc-300"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {selectedDetail && (
                <div className="space-y-4 text-xs">
                  {selectedDetail.stats && (
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                      <div className="rounded-xl bg-[#0D0D14] border border-zinc-800 p-3">
                        <p className="text-zinc-500">Available</p>
                        <p className="font-bold text-emerald-300 tabular-nums mt-0.5">
                          {formatMinorAmount(selectedDetail.stats.availableBalanceMinor)}
                        </p>
                      </div>
                      <div className="rounded-xl bg-[#0D0D14] border border-zinc-800 p-3">
                        <p className="text-zinc-500">Reserved</p>
                        <p className="font-bold text-amber-300 tabular-nums mt-0.5">
                          {formatMinorAmount(selectedDetail.stats.reservedBalanceMinor)}
                        </p>
                      </div>
                      <div className="rounded-xl bg-[#0D0D14] border border-zinc-800 p-3">
                        <p className="text-zinc-500">Total Earned</p>
                        <p className="font-bold text-[#C4B5FD] tabular-nums mt-0.5">
                          {formatMinorAmount(selectedDetail.stats.totalEarnedMinor)}
                        </p>
                      </div>
                      <div className="rounded-xl bg-[#0D0D14] border border-zinc-800 p-3">
                        <p className="text-zinc-500">Referred / Paid</p>
                        <p className="font-bold text-white tabular-nums mt-0.5">
                          {selectedDetail.stats.referredCustomersCount} / {selectedDetail.stats.paidConversionsCount}
                        </p>
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <h4 className="font-semibold text-zinc-200">
                        Commissions ({selectedDetail.commissions.length})
                      </h4>
                      <div className="max-h-56 overflow-y-auto space-y-1.5 pr-1">
                        {selectedDetail.commissions.length === 0 ? (
                          <p className="text-zinc-500">No commissions yet.</p>
                        ) : (
                          selectedDetail.commissions.map((c) => (
                            <div key={c._id} className="rounded-lg bg-[#0D0D14] border border-zinc-800 p-2.5">
                              <div className="flex justify-between gap-2">
                                <span className="font-medium text-white">{c.planName}</span>
                                <span className="text-emerald-300 tabular-nums font-bold">
                                  {formatMinorAmount(c.commissionAmountMinor, c.currency)}
                                </span>
                              </div>
                              <p className="text-zinc-500 mt-0.5">
                                {c.sourceType} · {c.status} · {formatDateTime(c.sourceOccurredAt)}
                              </p>
                            </div>
                          ))
                        )}
                      </div>
                    </div>

                    <div className="space-y-2">
                      <h4 className="font-semibold text-zinc-200">
                        Ledger ({selectedDetail.ledger.length})
                      </h4>
                      <div className="max-h-56 overflow-y-auto space-y-1.5 pr-1">
                        {selectedDetail.ledger.length === 0 ? (
                          <p className="text-zinc-500">No ledger entries yet.</p>
                        ) : (
                          selectedDetail.ledger.map((l) => (
                            <div key={l._id} className="rounded-lg bg-[#0D0D14] border border-zinc-800 p-2.5">
                              <div className="flex justify-between gap-2">
                                <span className="font-medium text-white">{l.entryType}</span>
                                <span className="text-zinc-300 tabular-nums">
                                  {l.deltaAvailableMinor >= 0 ? '+' : ''}
                                  {formatMinorAmount(l.deltaAvailableMinor, l.currency)}
                                </span>
                              </div>
                              <p className="text-zinc-500 mt-0.5 truncate">
                                {l.note || '—'} · {formatDateTime(l.createdAt)}
                              </p>
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* Withdrawals Management */}
      {subTab === 'withdrawals' && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            {(['pending', 'processing', 'paid', 'rejected', ''] as const).map((st) => (
              <button
                key={st || 'all'}
                type="button"
                onClick={() => setWdFilter(st)}
                className={`min-h-[34px] px-3 rounded-lg text-xs font-medium capitalize border ${
                  wdFilter === st
                    ? 'bg-[#8B5CF6]/20 border-[#8B5CF6]/55 text-white'
                    : 'bg-[#12121A] border-zinc-800 text-zinc-400 hover:text-white'
                }`}
              >
                {st || 'All'}
              </button>
            ))}
          </div>

          {wdLoading ? (
            <p className="text-xs text-zinc-400">Loading withdrawals...</p>
          ) : withdrawals.length === 0 ? (
            <p className="text-xs text-zinc-400">No withdrawal requests match this filter.</p>
          ) : (
            <div className="space-y-2.5">
              {withdrawals.map((w) => (
                <div key={w._id} className="rounded-2xl bg-[#12121A] border border-zinc-800/85 p-4 space-y-3 text-xs">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="space-y-0.5">
                      <p className="text-sm font-bold text-white tabular-nums">
                        {formatMinorAmount(w.amountMinor, w.currency)}{' '}
                        <span className="ml-2 text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-zinc-800 text-zinc-300">
                          {w.status}
                        </span>
                      </p>
                      <p className="text-zinc-300">
                        {w.payoutBankSnapshot.accountName} · {w.payoutBankSnapshot.bankName} ({w.payoutBankSnapshot.bankCode}) · {w.payoutBankSnapshot.accountNumber}
                      </p>
                      <p className="text-zinc-500 font-mono">
                        Affiliate UID: {w.affiliateUid} · Requested {formatDateTime(w.requestedAt)}
                      </p>
                      {w.payoutReference && (
                        <p className="text-emerald-300 font-mono">Payout Ref: {w.payoutReference}</p>
                      )}
                      {w.adminNote && (
                        <p className={w.status === 'rejected' ? 'text-rose-200 font-medium' : 'text-zinc-300'}>
                          {w.status === 'rejected' ? 'Rejection Reason: ' : 'Note: '}
                          {w.adminNote}
                        </p>
                      )}
                    </div>

                    {(w.status === 'pending' || w.status === 'processing') && (
                      <div className="flex flex-wrap gap-2 shrink-0">
                        {w.status === 'pending' && (
                          <button
                            type="button"
                            disabled={busyKey === `wd-proc:${w._id}`}
                            onClick={() => void handleMarkProcessing(w._id)}
                            className="min-h-[34px] px-3 rounded-lg bg-sky-600/20 hover:bg-sky-600/30 border border-sky-500/40 text-sky-200 font-medium disabled:opacity-50"
                          >
                            Mark Processing
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setWdActionId(wdActionId === `paid:${w._id}` ? null : `paid:${w._id}`)}
                          className="min-h-[34px] px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold"
                        >
                          Mark Paid
                        </button>
                        <button
                          type="button"
                          onClick={() => setWdActionId(wdActionId === `rej:${w._id}` ? null : `rej:${w._id}`)}
                          className="min-h-[34px] px-3 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/35 text-rose-300 font-medium"
                        >
                          Reject
                        </button>
                      </div>
                    )}
                  </div>

                  {wdActionId === `paid:${w._id}` && (
                    <div className="space-y-1.5 pt-2 border-t border-zinc-800">
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <input
                          type="text"
                          value={wdPayoutRef}
                          onChange={(e) => setWdPayoutRef(e.target.value)}
                          placeholder="Bank payout reference (required)"
                          className="min-h-[36px] px-3 rounded-lg bg-[#0D0D14] border border-zinc-700 text-white font-mono"
                        />
                        <input
                          type="text"
                          value={wdNote}
                          onChange={(e) => setWdNote(e.target.value)}
                          placeholder="Optional note"
                          className="min-h-[36px] px-3 rounded-lg bg-[#0D0D14] border border-zinc-700 text-white"
                        />
                        <button
                          type="button"
                          disabled={busyKey === `wd-paid:${w._id}`}
                          onClick={() => void handleMarkPaid(w._id)}
                          className="min-h-[36px] px-4 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold disabled:opacity-50"
                        >
                          Confirm Paid
                        </button>
                      </div>
                      <p className="text-[11px] text-emerald-300/80">
                        Amount was already deducted from available balance while pending; confirming paid finalizes it without deducting again.
                      </p>
                    </div>
                  )}

                  {wdActionId === `rej:${w._id}` && (
                    <div className="space-y-1.5 pt-2 border-t border-zinc-800">
                      <div className="flex flex-col sm:flex-row gap-2">
                        <input
                          type="text"
                          value={wdRejectReason}
                          onChange={(e) => setWdRejectReason(e.target.value)}
                          placeholder="Rejection reason (required — shown to affiliate)"
                          className="flex-1 min-h-[36px] px-3 rounded-lg bg-[#0D0D14] border border-zinc-700 text-white"
                        />
                        <button
                          type="button"
                          disabled={busyKey === `wd-rej:${w._id}`}
                          onClick={() => void handleRejectWithdrawal(w._id)}
                          className="min-h-[36px] px-4 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-semibold disabled:opacity-50"
                        >
                          Confirm Reject
                        </button>
                      </div>
                      <p className="text-[11px] text-rose-300/80">
                        Rejecting immediately returns the reserved funds back to the affiliate&apos;s available balance with this reason.
                      </p>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Commissions Management */}
      {subTab === 'commissions' && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            {(['needs_manual_review', 'earned', ''] as const).map((st) => (
              <button
                key={st || 'all'}
                type="button"
                onClick={() => setCommFilter(st)}
                className={`min-h-[34px] px-3 rounded-lg text-xs font-medium border ${
                  commFilter === st
                    ? 'bg-[#8B5CF6]/20 border-[#8B5CF6]/55 text-white'
                    : 'bg-[#12121A] border-zinc-800 text-zinc-400 hover:text-white'
                }`}
              >
                {st === 'needs_manual_review' ? 'Needs Manual Review' : st === 'earned' ? 'Earned' : 'All'}
              </button>
            ))}
          </div>

          {commLoading ? (
            <p className="text-xs text-zinc-400">Loading commissions...</p>
          ) : commissions.length === 0 ? (
            <p className="text-xs text-zinc-400">No commissions match this filter.</p>
          ) : (
            <div className="space-y-2.5">
              {commissions.map((c) => (
                <div key={c._id} className="rounded-2xl bg-[#12121A] border border-zinc-800/85 p-4 space-y-3 text-xs">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="space-y-0.5">
                      <p className="font-semibold text-white">
                        {c.planName} · <span className="text-zinc-400 font-normal">{c.sourceType}</span>
                        <span className="ml-2 text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-zinc-800 text-zinc-300">
                          {c.status}
                        </span>
                      </p>
                      <p className="text-zinc-400 tabular-nums">
                        Eligible: {formatMinorAmount(c.eligibleAmountMinor, c.currency)} · Commission:{' '}
                        {formatMinorAmount(c.commissionAmountMinor, c.currency)} ({formatCommissionRate(c.commissionRateBps)})
                      </p>
                      <p className="text-zinc-500 font-mono">
                        Affiliate: {c.affiliateUid} · Customer: {c.customerUid}
                        {c.orderPaymentIdentifier ? ` · Payment ID: ${c.orderPaymentIdentifier}` : ''}
                      </p>
                    </div>
                    {c.status === 'needs_manual_review' && (
                      <button
                        type="button"
                        onClick={() => setResolveId(resolveId === c._id ? null : c._id)}
                        className="min-h-[34px] px-3 rounded-lg bg-[#8B5CF6] hover:bg-[#7C3AED] text-white font-semibold shrink-0"
                      >
                        Resolve
                      </button>
                    )}
                  </div>

                  {resolveId === c._id && (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2 border-t border-zinc-800">
                      <input
                        type="text"
                        inputMode="decimal"
                        value={resolveAmountMajor}
                        onChange={(e) => setResolveAmountMajor(e.target.value)}
                        placeholder="Eligible amount (Naira)"
                        className="min-h-[36px] px-3 rounded-lg bg-[#0D0D14] border border-zinc-700 text-white tabular-nums"
                      />
                      <input
                        type="text"
                        value={resolveNote}
                        onChange={(e) => setResolveNote(e.target.value)}
                        placeholder="Audit note (required)"
                        className="min-h-[36px] px-3 rounded-lg bg-[#0D0D14] border border-zinc-700 text-white"
                      />
                      <button
                        type="button"
                        disabled={busyKey === `comm:${c._id}`}
                        onClick={() => void handleResolveCommission(c._id)}
                        className="min-h-[36px] px-4 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold disabled:opacity-50"
                      >
                        Credit Commission
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Settings & RBAC */}
      {subTab === 'settings' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <section className="rounded-2xl bg-[#12121A] border border-zinc-800/85 p-5 space-y-4">
            <h3 className="text-sm font-semibold text-white">Affiliate Program Settings</h3>
            <form onSubmit={(e) => void handleSaveSettings(e)} className="space-y-3 text-xs">
              <label className="flex items-start justify-between gap-3 rounded-xl bg-[#0D0D14] border border-zinc-800 p-3 cursor-pointer">
                <div className="space-y-0.5">
                  <span className="block text-zinc-200 font-medium">Allow New Affiliate Applications</span>
                  <span className="block text-[11px] text-zinc-400">
                    Controls only whether new users can apply. Existing affiliates, links, commissions, and withdrawals are never disabled.
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={programOpen}
                  onChange={(e) => setProgramOpen(e.target.checked)}
                  className="w-4 h-4 mt-0.5 shrink-0 accent-[#8B5CF6]"
                />
              </label>
              <label className="flex items-center justify-between gap-3 rounded-xl bg-[#0D0D14] border border-zinc-800 p-3 cursor-pointer">
                <span className="text-zinc-200 font-medium">Withdrawals Enabled</span>
                <input
                  type="checkbox"
                  checked={withdrawalsEnabled}
                  onChange={(e) => setWithdrawalsEnabled(e.target.checked)}
                  className="w-4 h-4 accent-[#8B5CF6]"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-zinc-300 font-medium">Minimum Withdrawal (Naira)</span>
                <input
                  type="text"
                  inputMode="decimal"
                  value={minWithdrawMajor}
                  onChange={(e) => setMinWithdrawMajor(e.target.value)}
                  className="w-full min-h-[40px] px-3 rounded-xl bg-[#0D0D14] border border-zinc-800 text-white tabular-nums"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-zinc-300 font-medium">Payout Processing Schedule Text</span>
                <input
                  type="text"
                  value={processingScheduleText}
                  onChange={(e) => setProcessingScheduleText(e.target.value)}
                  placeholder="e.g. Payouts are processed within 24–48 business hours."
                  className="w-full min-h-[40px] px-3 rounded-xl bg-[#0D0D14] border border-zinc-800 text-white"
                />
              </label>
              <p className="text-[11px] text-zinc-500">
                Commission rate is enforced server-side ({formatCommissionRate(overview?.settings?.commissionRateBps)}).
              </p>
              <button
                type="submit"
                disabled={savingSettings}
                className="min-h-[40px] px-4 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] disabled:opacity-60 text-white font-semibold"
              >
                {savingSettings ? 'Saving...' : 'Save Settings'}
              </button>
            </form>
          </section>

          <section className="rounded-2xl bg-[#12121A] border border-zinc-800/85 p-5 space-y-4">
            <div>
              <h3 className="text-sm font-semibold text-white">Affiliate Admin Permissions (RBAC)</h3>
              <p className="text-[11px] text-zinc-400 mt-0.5">
                Enforced strictly by PHANTOM&apos;s backend (super_admin required to modify).
              </p>
            </div>

            {adminsError ? (
              <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 p-3 text-xs text-amber-200">
                {adminsError}
              </div>
            ) : (
              <div className="space-y-2 max-h-60 overflow-y-auto pr-1 text-xs">
                {admins.map((adm) => {
                  const isPrimaryOwner =
                    primarySuperAdminEmail !== '' &&
                    adm.email.trim().toLowerCase() === primarySuperAdminEmail;
                  const roleLabel =
                    adm.role === 'super_admin'
                      ? 'Super Admin'
                      : adm.role === 'affiliate_manager'
                        ? 'Manager'
                        : 'Read-Only (Auditor)';
                  const isConfirming = confirmRemoveAdminId === adm._id;
                  const isRemoving = removingAdminId === adm._id;
                  return (
                    <div
                      key={adm._id}
                      className="rounded-xl bg-[#0D0D14] border border-zinc-800 p-3 flex flex-wrap items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <p className="font-medium text-white truncate">{adm.email}</p>
                          {isPrimaryOwner && (
                            <span className="px-1.5 py-0.5 rounded text-[9px] font-bold uppercase bg-violet-500/20 text-violet-300 border border-violet-500/30 shrink-0">
                              Owner
                            </span>
                          )}
                        </div>
                        <p className="text-zinc-500 text-[11px]">
                          {roleLabel} <span className="font-mono text-zinc-600">({adm.role})</span>
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                            adm.active ? 'bg-emerald-500/15 text-emerald-300' : 'bg-zinc-800 text-zinc-400'
                          }`}
                        >
                          {adm.active ? 'Active' : 'Inactive'}
                        </span>
                        {!isPrimaryOwner && (
                          isConfirming ? (
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={isRemoving}
                                onClick={() => void handleRemoveAdmin(adm)}
                                className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-60 text-[11px] font-semibold text-white"
                              >
                                {isRemoving ? 'Removing...' : 'Confirm'}
                              </button>
                              <button
                                type="button"
                                disabled={isRemoving}
                                onClick={() => setConfirmRemoveAdminId(null)}
                                className="px-2 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-[11px] text-zinc-300"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmRemoveAdminId(adm._id)}
                              title={`Remove ${adm.email}`}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-[11px] font-medium text-rose-300"
                            >
                              <Trash2 className="w-3 h-3" aria-hidden="true" />
                              Remove
                            </button>
                          )
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            <form onSubmit={(e) => void handleUpsertAdmin(e)} className="space-y-2.5 pt-3 border-t border-zinc-800 text-xs">
              <input
                type="email"
                required
                value={newAdminEmail}
                onChange={(e) => setNewAdminEmail(e.target.value)}
                placeholder="admin@example.com"
                className="w-full min-h-[38px] px-3 rounded-xl bg-[#0D0D14] border border-zinc-800 text-white"
              />
              <div className="flex flex-wrap gap-2">
                <select
                  value={newAdminRole}
                  onChange={(e) => setNewAdminRole(e.target.value as AffiliateAdminRole)}
                  className="flex-1 min-h-[38px] px-3 rounded-xl bg-[#0D0D14] border border-zinc-800 text-white"
                >
                  <option value="affiliate_manager">affiliate_manager</option>
                  <option value="affiliate_auditor">affiliate_auditor</option>
                  <option value="super_admin">super_admin</option>
                </select>
                <label className="inline-flex items-center gap-2 px-3 rounded-xl bg-[#0D0D14] border border-zinc-800 text-zinc-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={newAdminActive}
                    onChange={(e) => setNewAdminActive(e.target.checked)}
                    className="accent-[#8B5CF6]"
                  />
                  Active
                </label>
              </div>
              <button
                type="submit"
                disabled={savingAdmin}
                className="min-h-[38px] px-4 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] disabled:opacity-60 text-white font-semibold"
              >
                {savingAdmin ? 'Saving...' : 'Add / Update Admin'}
              </button>
            </form>
          </section>
        </div>
      )}
    </div>
  );
};
