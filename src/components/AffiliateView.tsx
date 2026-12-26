import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Banknote,
  Bell,
  Building2,
  Check,
  CheckCircle2,
  Clock3,
  Copy,
  History,
  Link2,
  Loader2,
  RefreshCw,
  ScrollText,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Users,
  Wallet,
} from 'lucide-react';
import { AdminAffiliatesPanel } from './AdminAffiliatesPanel';
import { PageRefChip } from './PageRefChip';
import { VideoGuideChip } from './VideoGuideChip';
import {
  AffiliateApiError,
  applyAffiliate,
  buildAffiliateShareUrl,
  createAffiliateWithdrawal,
  fetchAffiliateCommissions,
  fetchAffiliateLedger,
  fetchAffiliateMe,
  fetchAffiliateReferrals,
  fetchAffiliateWithdrawals,
  formatCommissionRate,
  formatMinorAmount,
  parseMajorToMinor,
  updateAffiliatePayoutBank,
  type AffiliateCommissionItem,
  type AffiliateLedgerItem,
  type AffiliateMeResponse,
  type AffiliateReferralItem,
  type AffiliateWithdrawalItem,
  type GetIdTokenFn,
} from '../utils/affiliateClient';
import {
  ALLOWED_PAYOUT_BANKS,
  findAllowedPayoutBank,
  normalizeUppercaseNamePart,
  splitAccountNameToParts,
  validateAndFormatPayoutAccountName,
  type AllowedPayoutBank,
} from '../utils/payoutBank';

interface AffiliateViewProps {
  getIdToken: GetIdTokenFn;
  userName?: string | null;
  onNavigateNotifications?: () => void;
  onBack?: () => void;
}

type AffiliateSubTab =
  | 'overview'
  | 'referrals'
  | 'commissions'
  | 'ledger'
  | 'withdrawals'
  | 'bank';

const PAGE_SIZE = 25;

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

function formatSourceType(sourceType: AffiliateCommissionItem['sourceType']): string {
  switch (sourceType) {
    case 'opay_order':
      return 'Automatic Order';
    case 'bank_transfer':
      return 'Bank Transfer';
    case 'paid_license_key':
      return 'Paid Licence Key';
    default:
      return sourceType;
  }
}

function formatLedgerType(entryType: AffiliateLedgerItem['entryType']): string {
  switch (entryType) {
    case 'commission_earned':
      return 'Commission Earned';
    case 'withdrawal_reserved':
      return 'Withdrawal Reserved';
    case 'withdrawal_paid':
      return 'Withdrawal Paid';
    case 'withdrawal_released':
      return 'Withdrawal Released';
    default:
      return entryType;
  }
}

function getWithdrawalTone(status: AffiliateWithdrawalItem['status']): string {
  switch (status) {
    case 'paid':
      return 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300';
    case 'processing':
      return 'bg-sky-500/15 border-sky-500/35 text-sky-300';
    case 'rejected':
      return 'bg-rose-500/15 border-rose-500/35 text-rose-300';
    default:
      return 'bg-amber-500/15 border-amber-500/35 text-amber-300';
  }
}

export const AffiliateView: React.FC<AffiliateViewProps> = ({
  getIdToken,
  userName,
  onNavigateNotifications,
  onBack,
}) => {
  const [me, setMe] = useState<AffiliateMeResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<{ message: string; unavailable: boolean } | null>(null);
  const [notice, setNotice] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [subTab, setSubTab] = useState<AffiliateSubTab>('overview');
  const [showAdminConsole, setShowAdminConsole] = useState(false);

  // Application form
  const [applyDisplayName, setApplyDisplayName] = useState(userName?.trim() || '');
  const [applying, setApplying] = useState(false);

  // Copy states
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  // Withdrawal form
  const [withdrawAmountMajor, setWithdrawAmountMajor] = useState('');
  const [submittingWithdrawal, setSubmittingWithdrawal] = useState(false);

  // Bank form — strictly pre-fed banks (Moniepoint, OPay, PalmPay) + 10-digit account + UPPERCASE names
  const [selectedBankKey, setSelectedBankKey] = useState<AllowedPayoutBank['key'] | ''>('');
  const [accountNumber, setAccountNumber] = useState('');
  const [firstName, setFirstName] = useState('');
  const [secondName, setSecondName] = useState('');
  const [thirdName, setThirdName] = useState('');
  const [savingBank, setSavingBank] = useState(false);

  // Lazy-loaded lists (live-synced automatically whenever affiliate events fire)
  const [referrals, setReferrals] = useState<AffiliateReferralItem[]>([]);
  const [referralsLoaded, setReferralsLoaded] = useState(false);
  const [referralsHasMore, setReferralsHasMore] = useState(false);
  const [referralsLoading, setReferralsLoading] = useState(false);

  const [commissions, setCommissions] = useState<AffiliateCommissionItem[]>([]);
  const [commissionsLoaded, setCommissionsLoaded] = useState(false);
  const [commissionsHasMore, setCommissionsHasMore] = useState(false);
  const [commissionsLoading, setCommissionsLoading] = useState(false);

  const [ledger, setLedger] = useState<AffiliateLedgerItem[]>([]);
  const [ledgerLoaded, setLedgerLoaded] = useState(false);
  const [ledgerHasMore, setLedgerHasMore] = useState(false);
  const [ledgerLoading, setLedgerLoading] = useState(false);

  const [withdrawals, setWithdrawals] = useState<AffiliateWithdrawalItem[]>([]);
  const [withdrawalsLoaded, setWithdrawalsLoaded] = useState(false);
  const [withdrawalsHasMore, setWithdrawalsHasMore] = useState(false);
  const [withdrawalsLoading, setWithdrawalsLoading] = useState(false);

  const liveLoadedRef = useRef({
    referralsLoaded: false,
    commissionsLoaded: false,
    ledgerLoaded: false,
    withdrawalsLoaded: false,
  });
  liveLoadedRef.current = {
    referralsLoaded,
    commissionsLoaded,
    ledgerLoaded,
    withdrawalsLoaded,
  };

  const syncBankForm = useCallback((data: AffiliateMeResponse) => {
    const bank = data.profile?.payoutBank;
    if (bank) {
      const matched = findAllowedPayoutBank({
        bankName: bank.bankName,
        bankCode: bank.bankCode,
      });
      setSelectedBankKey(matched?.key ?? '');
      setAccountNumber(bank.accountNumber);
      if (bank.firstName && bank.secondName) {
        setFirstName(normalizeUppercaseNamePart(bank.firstName));
        setSecondName(normalizeUppercaseNamePart(bank.secondName));
        setThirdName(bank.thirdName ? normalizeUppercaseNamePart(bank.thirdName) : '');
      } else {
        const parts = splitAccountNameToParts(bank.accountName);
        setFirstName(parts.firstName);
        setSecondName(parts.secondName);
        setThirdName(parts.thirdName);
      }
    } else {
      setSelectedBankKey('');
      setAccountNumber('');
      setFirstName('');
      setSecondName('');
      setThirdName('');
    }
  }, []);

  const loadMe = useCallback(
    async (silent = false, forceRefreshToken = false): Promise<AffiliateMeResponse | null> => {
      if (silent) setRefreshing(true);
      else setLoading(true);
      setLoadError(null);
      try {
        const data = await fetchAffiliateMe(getIdToken, forceRefreshToken);
        setMe(data);
        syncBankForm(data);
        if (!data.profile) {
          setReferrals([]);
          setReferralsLoaded(false);
          setReferralsHasMore(false);
          setCommissions([]);
          setCommissionsLoaded(false);
          setCommissionsHasMore(false);
          setLedger([]);
          setLedgerLoaded(false);
          setLedgerHasMore(false);
          setWithdrawals([]);
          setWithdrawalsLoaded(false);
          setWithdrawalsHasMore(false);
          setWithdrawAmountMajor('');
          setSubTab('overview');
        }
        return data;
      } catch (err) {
        const apiErr = err instanceof AffiliateApiError ? err : null;
        setLoadError({
          message:
            apiErr?.message || 'Unable to load your Affiliate account right now.',
          unavailable: apiErr ? apiErr.isUnavailable : true,
        });
        return null;
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [getIdToken, syncBankForm]
  );

  useEffect(() => {
    void loadMe(false);
    return undefined;
  }, [loadMe]);

  const loadReferrals = useCallback(
    async (skip = 0) => {
      setReferralsLoading(true);
      try {
        const res = await fetchAffiliateReferrals(getIdToken, PAGE_SIZE, skip);
        setReferrals((prev) => (skip === 0 ? res.items : [...prev, ...res.items]));
        setReferralsHasMore(res.items.length === PAGE_SIZE);
        setReferralsLoaded(true);
      } catch (err) {
        setNotice({
          tone: 'error',
          text: err instanceof Error ? err.message : 'Could not load referrals.',
        });
      } finally {
        setReferralsLoading(false);
      }
    },
    [getIdToken]
  );

  const loadCommissions = useCallback(
    async (skip = 0) => {
      setCommissionsLoading(true);
      try {
        const res = await fetchAffiliateCommissions(getIdToken, PAGE_SIZE, skip);
        setCommissions((prev) => (skip === 0 ? res.items : [...prev, ...res.items]));
        setCommissionsHasMore(res.items.length === PAGE_SIZE);
        setCommissionsLoaded(true);
      } catch (err) {
        setNotice({
          tone: 'error',
          text: err instanceof Error ? err.message : 'Could not load commissions.',
        });
      } finally {
        setCommissionsLoading(false);
      }
    },
    [getIdToken]
  );

  const loadLedger = useCallback(
    async (skip = 0) => {
      setLedgerLoading(true);
      try {
        const res = await fetchAffiliateLedger(getIdToken, PAGE_SIZE, skip);
        setLedger((prev) => (skip === 0 ? res.items : [...prev, ...res.items]));
        setLedgerHasMore(res.items.length === PAGE_SIZE);
        setLedgerLoaded(true);
      } catch (err) {
        setNotice({
          tone: 'error',
          text: err instanceof Error ? err.message : 'Could not load ledger entries.',
        });
      } finally {
        setLedgerLoading(false);
      }
    },
    [getIdToken]
  );

  const loadWithdrawals = useCallback(
    async (skip = 0) => {
      setWithdrawalsLoading(true);
      try {
        const res = await fetchAffiliateWithdrawals(getIdToken, PAGE_SIZE, skip);
        setWithdrawals((prev) => (skip === 0 ? res.items : [...prev, ...res.items]));
        setWithdrawalsHasMore(res.items.length === PAGE_SIZE);
        setWithdrawalsLoaded(true);
      } catch (err) {
        setNotice({
          tone: 'error',
          text: err instanceof Error ? err.message : 'Could not load withdrawal history.',
        });
      } finally {
        setWithdrawalsLoading(false);
      }
    },
    [getIdToken]
  );

  // Real-time live sync: immediately refreshes profile, bank details, balances,
  // AND any already-loaded withdrawals/ledger/commissions/referrals when changes happen.
  useEffect(() => {
    let debounceTimer: number | null = null;
    const onLiveAffiliate = () => {
      if (debounceTimer !== null) window.clearTimeout(debounceTimer);
      debounceTimer = window.setTimeout(() => {
        void loadMe(true).then((fresh) => {
          if (fresh?.profile?.status !== 'active') return;
          const loaded = liveLoadedRef.current;
          if (loaded.withdrawalsLoaded) void loadWithdrawals(0);
          if (loaded.ledgerLoaded) void loadLedger(0);
          if (loaded.commissionsLoaded) void loadCommissions(0);
          if (loaded.referralsLoaded) void loadReferrals(0);
        });
      }, 200);
    };
    window.addEventListener('phantom:sync-affiliate', onLiveAffiliate);
    const onVisibility = () => {
      if (!document.hidden) onLiveAffiliate();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      if (debounceTimer !== null) window.clearTimeout(debounceTimer);
      window.removeEventListener('phantom:sync-affiliate', onLiveAffiliate);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [loadMe, loadWithdrawals, loadLedger, loadCommissions, loadReferrals]);

  // Lazy-fetch active sub-tab only once per mount/manual refresh
  useEffect(() => {
    if (!me?.profile || me.profile.status !== 'active') return;
    if (subTab === 'referrals' && !referralsLoaded) void loadReferrals(0);
    if (subTab === 'commissions' && !commissionsLoaded) void loadCommissions(0);
    if (subTab === 'ledger' && !ledgerLoaded) void loadLedger(0);
    if (subTab === 'withdrawals' && !withdrawalsLoaded) void loadWithdrawals(0);
  }, [
    me?.profile,
    subTab,
    referralsLoaded,
    commissionsLoaded,
    ledgerLoaded,
    withdrawalsLoaded,
    loadReferrals,
    loadCommissions,
    loadLedger,
    loadWithdrawals,
  ]);

  const handleRefreshAll = async () => {
    setNotice(null);
    const fresh = await loadMe(true);
    if (fresh?.profile?.status === 'active') {
      if (subTab === 'referrals') await loadReferrals(0);
      if (subTab === 'commissions') await loadCommissions(0);
      if (subTab === 'ledger') await loadLedger(0);
      if (subTab === 'withdrawals') await loadWithdrawals(0);
    }
  };

  const handleApply = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    const clean = applyDisplayName.trim();
    if (clean.length < 2) {
      setNotice({ tone: 'error', text: 'Enter a public display name (at least 2 characters).' });
      return;
    }
    setApplying(true);
    try {
      await applyAffiliate(getIdToken, clean);
      setNotice({
        tone: 'ok',
        text: 'Your affiliate application has been submitted for review.',
      });
      await loadMe(true);
    } catch (err) {
      setNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Unable to submit your application.',
      });
    } finally {
      setApplying(false);
    }
  };

  const handleSaveBank = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    const bank = ALLOWED_PAYOUT_BANKS.find((b) => b.key === selectedBankKey) ?? null;
    if (!bank) {
      setNotice({
        tone: 'error',
        text: 'Select a bank first (Moniepoint, OPay, or PalmPay).',
      });
      return;
    }
    const cleanAccountNumber = accountNumber.replace(/\D/g, '');
    if (!/^\d{10}$/.test(cleanAccountNumber)) {
      setNotice({
        tone: 'error',
        text: 'Enter a valid 10-digit account number.',
      });
      return;
    }
    const nameCheck = validateAndFormatPayoutAccountName({
      firstName,
      secondName,
      thirdName,
    });
    if (!nameCheck.ok) {
      setNotice({
        tone: 'error',
        text: nameCheck.error,
      });
      return;
    }
    setSavingBank(true);
    try {
      await updateAffiliatePayoutBank(getIdToken, {
        bankName: bank.bankName,
        bankCode: bank.bankCode,
        accountNumber: cleanAccountNumber,
        accountName: nameCheck.accountName,
        firstName: nameCheck.firstName,
        secondName: nameCheck.secondName,
        thirdName: nameCheck.thirdName,
      });
      setNotice({
        tone: 'ok',
        text: `Payout bank details saved: ${bank.bankName} · ${cleanAccountNumber} (${nameCheck.accountName}).`,
      });
      await loadMe(true);
    } catch (err) {
      setNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Unable to update payout bank details.',
      });
    } finally {
      setSavingBank(false);
    }
  };

  const handleRequestWithdrawal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!me?.profile) return;
    setNotice(null);

    const amountMinor = parseMajorToMinor(withdrawAmountMajor);
    if (!amountMinor) {
      setNotice({ tone: 'error', text: 'Enter a valid withdrawal amount in Naira.' });
      return;
    }
    if (amountMinor < me.settings.minWithdrawalMinor) {
      setNotice({
        tone: 'error',
        text: `Minimum withdrawal is ${formatMinorAmount(me.settings.minWithdrawalMinor)}.`,
      });
      return;
    }
    if (amountMinor > me.stats.availableBalanceMinor) {
      setNotice({
        tone: 'error',
        text: 'Requested amount exceeds your available balance.',
      });
      return;
    }
    if (!me.profile.payoutBank) {
      setNotice({
        tone: 'error',
        text: 'Add your payout bank details in the Payout Bank tab before withdrawing.',
      });
      return;
    }

    setSubmittingWithdrawal(true);
    try {
      await createAffiliateWithdrawal(getIdToken, amountMinor);
      setWithdrawAmountMajor('');
      setNotice({
        tone: 'ok',
        text: 'Withdrawal request submitted. Funds have been reserved pending review.',
      });
      await loadMe(true);
      await loadWithdrawals(0);
      setLedgerLoaded(false);
    } catch (err) {
      setNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Unable to submit withdrawal request.',
      });
    } finally {
      setSubmittingWithdrawal(false);
    }
  };

  const shareUrl = useMemo(
    () => (me?.profile?.referralCode ? buildAffiliateShareUrl(me.profile.referralCode) : ''),
    [me?.profile?.referralCode]
  );

  const handleCopy = async (value: string, kind: 'code' | 'link') => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      if (kind === 'code') {
        setCopiedCode(true);
        window.setTimeout(() => setCopiedCode(false), 2000);
      } else {
        setCopiedLink(true);
        window.setTimeout(() => setCopiedLink(false), 2000);
      }
    } catch {
      // Ignore clipboard failures
    }
  };

  const handleShareLink = async () => {
    if (!shareUrl || !me?.profile?.referralCode) return;
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: 'Join PHANTOM',
          text: `Use my PHANTOM referral code ${me.profile.referralCode} when creating your account.`,
          url: shareUrl,
        });
        return;
      } catch {
        // Fallback to copy
      }
    }
    await handleCopy(shareUrl, 'link');
  };

  if (loading) {
    return (
      <div className="space-y-4 phantom-view-enter" data-testid="affiliate-loading">
        <div className="rounded-2xl bg-[#12121A] border border-zinc-800/80 p-8 flex items-center justify-center gap-3 text-sm text-zinc-400">
          <Loader2 className="w-5 h-5 animate-spin text-[#A78BFA]" aria-hidden="true" />
          Loading Affiliate Program...
        </div>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="space-y-4 phantom-view-enter" data-testid="affiliate-error">
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-400 hover:text-white transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            Back to Account
          </button>
        )}
        <div className="rounded-2xl bg-[#12121A] border border-amber-500/35 p-6 space-y-3">
          <div className="flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
            <div className="space-y-1 min-w-0">
              <h2 className="text-sm font-semibold text-white">
                {loadError.unavailable ? 'Affiliate Service Unavailable' : 'Could Not Load Affiliate Account'}
              </h2>
              <p className="text-xs text-zinc-300 leading-relaxed">{loadError.message}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void loadMe(false, true)}
            className="inline-flex items-center gap-1.5 min-h-[38px] px-4 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-xs font-semibold text-white transition-colors"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            Retry
          </button>
        </div>
      </div>
    );
  }

  const profile = me?.profile ?? null;
  const stats = me?.stats;
  const settings = me?.settings;
  const commissionLabel = formatCommissionRate(settings?.commissionRateBps);

  return (
    <div className="space-y-5 phantom-view-enter" data-testid="affiliate-view">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              aria-label="Back to Account"
              className="mt-0.5 w-9 h-9 rounded-xl bg-[#12121A] hover:bg-[#19142B] border border-zinc-800 flex items-center justify-center text-zinc-300 hover:text-white shrink-0 transition-colors"
            >
              <ArrowLeft className="w-4 h-4" aria-hidden="true" />
            </button>
          )}
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-lg sm:text-2xl font-bold text-white tracking-tight">
                Affiliate Program
              </h1>
              <VideoGuideChip placement="affiliate" />
              <PageRefChip
                tab="affiliate"
                refTag="affiliate_page"
                label="Link"
                className="!min-h-[26px] !py-0.5 !px-2 !text-[10px]"
              />
            </div>
            <p className="text-xs sm:text-sm text-zinc-400 mt-0.5">
              Earn {commissionLabel} on eligible paid purchases from customers you refer.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          {me?.adminRole && (
            <button
              type="button"
              data-testid="affiliate-admin-console-toggle"
              onClick={() => setShowAdminConsole((prev) => !prev)}
              className={`inline-flex items-center gap-1.5 min-h-[38px] px-3 rounded-xl border text-xs font-medium transition-colors ${
                showAdminConsole
                  ? 'bg-[#7C3AED] border-[#8B5CF6] text-white'
                  : 'bg-[#12121A] hover:bg-[#19142B] border-[#7C3AED]/45 text-[#C4B5FD] hover:text-white'
              }`}
            >
              <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
              {showAdminConsole ? 'My Affiliate View' : 'Affiliate Admin'}
            </button>
          )}
          {onNavigateNotifications && (
            <button
              type="button"
              onClick={onNavigateNotifications}
              className="inline-flex items-center gap-1.5 min-h-[38px] px-3 rounded-xl bg-[#12121A] hover:bg-[#19142B] border border-zinc-800 text-xs font-medium text-zinc-300 hover:text-white transition-colors"
            >
              <Bell className="w-3.5 h-3.5 text-[#A78BFA]" aria-hidden="true" />
              Notifications
            </button>
          )}
          <button
            type="button"
            disabled={refreshing}
            onClick={() => void handleRefreshAll()}
            className="inline-flex items-center gap-1.5 min-h-[38px] px-3 rounded-xl bg-[#12121A] hover:bg-[#19142B] border border-zinc-800 text-xs font-medium text-zinc-200 disabled:opacity-60 transition-colors"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            Refresh
          </button>
        </div>
      </div>

      {showAdminConsole && me?.adminRole ? (
        <AdminAffiliatesPanel getIdToken={getIdToken} />
      ) : (
        <>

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
          <span className="leading-relaxed">{notice.text}</span>
        </div>
      )}

      {/* Not Applied Yet */}
      {!profile && settings && (
        <section
          data-testid="affiliate-apply-section"
          className="rounded-2xl bg-[#12121A] border border-zinc-800/90 p-5 sm:p-6 space-y-5"
        >
          <div className="space-y-2">
            <h2 className="text-base font-semibold text-white">Apply to Become a PHANTOM Affiliate</h2>
            <p className="text-xs sm:text-sm text-zinc-400 leading-relaxed">
              Share your unique referral link with new customers. When they confirm your referral during signup and pay for a plan, you earn <strong className="text-[#C4B5FD]">{commissionLabel}</strong> commission on the eligible paid amount.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div className="rounded-xl bg-[#0D0D14] border border-zinc-800 p-3.5">
              <p className="text-zinc-500">Commission Rate</p>
              <p className="text-lg font-bold text-[#C4B5FD] mt-0.5 tabular-nums">{commissionLabel}</p>
            </div>
            <div className="rounded-xl bg-[#0D0D14] border border-zinc-800 p-3.5">
              <p className="text-zinc-500">Minimum Withdrawal</p>
              <p className="text-lg font-bold text-white mt-0.5 tabular-nums">
                {formatMinorAmount(settings.minWithdrawalMinor)}
              </p>
            </div>
            <div className="rounded-xl bg-[#0D0D14] border border-zinc-800 p-3.5">
              <p className="text-zinc-500">Payout Schedule</p>
              <p className="text-xs font-medium text-zinc-200 mt-1 leading-snug">
                {settings.processingScheduleText || 'Reviewed by the finance team.'}
              </p>
            </div>
          </div>

          {!settings.programOpen ? (
            <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 p-4 flex items-start gap-2.5 text-xs text-amber-200 leading-relaxed">
              <Clock3 className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                New affiliate applications are currently closed. If you are already an approved affiliate, your referral link, commissions, dashboard, and withdrawals continue working normally.
              </span>
            </div>
          ) : (
            <form onSubmit={(e) => void handleApply(e)} className="space-y-3 max-w-md">
              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-zinc-300">
                  Public Display Name
                </span>
                <input
                  type="text"
                  required
                  minLength={2}
                  maxLength={80}
                  value={applyDisplayName}
                  onChange={(e) => setApplyDisplayName(e.target.value)}
                  placeholder="Shown to people who verify your referral code"
                  className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#0D0D14] border border-zinc-800 focus:border-[#8B5CF6] focus:outline-none text-sm text-white placeholder:text-zinc-500"
                />
              </label>
              <button
                type="submit"
                disabled={applying}
                className="min-h-[42px] px-5 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] disabled:opacity-60 text-xs font-semibold text-white inline-flex items-center gap-2 transition-colors"
              >
                {applying && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
                Submit Affiliate Application
              </button>
            </form>
          )}
        </section>
      )}

      {/* Pending Application */}
      {profile && profile.status === 'pending' && (
        <section
          data-testid="affiliate-pending-section"
          className="rounded-2xl bg-[#12121A] border border-amber-500/35 p-6 space-y-3"
        >
          <div className="flex items-start gap-3">
            <Clock3 className="w-5 h-5 text-amber-300 shrink-0 mt-0.5" aria-hidden="true" />
            <div className="space-y-1.5">
              <h2 className="text-base font-semibold text-white">Application Under Review</h2>
              <p className="text-xs sm:text-sm text-zinc-300 leading-relaxed">
                Your application under public name <strong className="text-white">{profile.displayName}</strong> was submitted on {formatDateTime(profile.appliedAt)}. You will see your referral code and share link here as soon as it is approved.
              </p>
              {onNavigateNotifications && (
                <button
                  type="button"
                  onClick={onNavigateNotifications}
                  className="text-xs font-medium text-[#A78BFA] hover:text-[#C4B5FD] pt-1"
                >
                  Check Notifications for updates →
                </button>
              )}
            </div>
          </div>
        </section>
      )}

      {/* Rejected Application */}
      {profile && profile.status === 'rejected' && (
        <section
          data-testid="affiliate-rejected-section"
          className="rounded-2xl bg-[#12121A] border border-rose-500/35 p-6 space-y-3"
        >
          <div className="flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
            <div className="space-y-1.5">
              <h2 className="text-base font-semibold text-white">Application Not Approved</h2>
              <p className="text-xs sm:text-sm text-zinc-300 leading-relaxed">
                Your affiliate application for <strong className="text-white">{profile.displayName}</strong> was declined
                {profile.reviewedAt ? ` on ${formatDateTime(profile.reviewedAt)}` : ''}.
                Decision details and rejection reasons are delivered to your PHANTOM Notifications inbox.
              </p>
              {onNavigateNotifications && (
                <button
                  type="button"
                  onClick={onNavigateNotifications}
                  className="inline-flex items-center gap-1.5 min-h-[36px] px-3.5 rounded-lg bg-[#8B5CF6]/20 hover:bg-[#8B5CF6]/30 border border-[#8B5CF6]/45 text-xs font-semibold text-[#C4B5FD] mt-1"
                >
                  <Bell className="w-3.5 h-3.5" aria-hidden="true" />
                  View Notifications
                </button>
              )}
            </div>
          </div>
        </section>
      )}

      {/* Active Affiliate Dashboard */}
      {profile && profile.status === 'active' && stats && settings && (
        <div className="space-y-5">
          {/* Withdrawal Suspension Warning */}
          {profile.withdrawalSuspended && (
            <div
              role="alert"
              data-testid="affiliate-withdrawal-suspended"
              className="rounded-2xl bg-rose-500/10 border border-rose-500/40 p-4 flex items-start gap-3 text-xs text-rose-100"
            >
              <ShieldAlert className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
              <div className="space-y-1 leading-relaxed">
                <p className="font-semibold text-white">Withdrawals Temporarily Suspended</p>
                <p>
                  {profile.suspensionReason
                    ? `Reason: ${profile.suspensionReason}. `
                    : 'Your withdrawal privileges are currently paused pending review. '}
                  Your referral code and commission tracking remain active.
                </p>
              </div>
            </div>
          )}

          {/* Referral Code & Share Link Card */}
          <section className="rounded-2xl bg-[#151324] border border-[#8B5CF6]/45 p-4 sm:p-5 space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="space-y-1 min-w-0">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-[#A78BFA]">
                  Your Referral Code · {profile.displayName}
                </p>
                <p
                  data-testid="affiliate-referral-code"
                  className="text-2xl font-mono font-bold text-white tracking-wider break-all select-all"
                >
                  {profile.referralCode || '—'}
                </p>
                {shareUrl && (
                  <p className="text-xs text-zinc-400 font-mono truncate">{shareUrl}</p>
                )}
              </div>

              <div className="flex flex-wrap gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleCopy(profile.referralCode || '', 'code')}
                  className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 rounded-xl bg-[#0D0D14] hover:bg-zinc-900 border border-zinc-700 text-xs font-semibold text-zinc-100 transition-colors"
                >
                  {copiedCode ? (
                    <Check className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  {copiedCode ? 'Copied Code' : 'Copy Code'}
                </button>
                <button
                  type="button"
                  onClick={() => void handleCopy(shareUrl, 'link')}
                  className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 rounded-xl bg-[#8B5CF6]/20 hover:bg-[#8B5CF6]/30 border border-[#8B5CF6]/45 text-xs font-semibold text-[#C4B5FD] transition-colors"
                >
                  {copiedLink ? (
                    <Check className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                  ) : (
                    <Link2 className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  {copiedLink ? 'Copied Link' : 'Copy Link'}
                </button>
                <button
                  type="button"
                  onClick={() => void handleShareLink()}
                  className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-xs font-semibold text-white transition-colors"
                >
                  <Share2 className="w-3.5 h-3.5" aria-hidden="true" />
                  Share
                </button>
              </div>
            </div>
          </section>

          {/* Balance & Conversion KPIs */}
          <div className="grid grid-cols-2 lg:grid-cols-6 gap-2.5 sm:gap-3">
            {[
              { label: 'Available Balance', value: formatMinorAmount(stats.availableBalanceMinor), tone: 'text-emerald-300' },
              { label: 'Pending Payouts', value: formatMinorAmount(stats.reservedBalanceMinor), tone: 'text-amber-300' },
              { label: 'Total Earned', value: formatMinorAmount(stats.totalEarnedMinor), tone: 'text-[#C4B5FD]' },
              { label: 'Total Withdrawn', value: formatMinorAmount(stats.totalWithdrawnMinor), tone: 'text-zinc-100' },
              { label: 'Referred Users', value: String(stats.referredCustomersCount), tone: 'text-white' },
              { label: 'Paid Conversions', value: String(stats.paidConversionsCount), tone: 'text-[#A78BFA]' },
            ].map((kpi) => (
              <div
                key={kpi.label}
                className="rounded-2xl bg-[#12121A] border border-zinc-800/85 p-3.5 min-w-0"
              >
                <p className="text-[11px] font-medium text-zinc-400 truncate">{kpi.label}</p>
                <p className={`text-lg sm:text-xl font-bold tabular-nums mt-1 truncate ${kpi.tone}`}>
                  {kpi.value}
                </p>
              </div>
            ))}
          </div>

          {/* Sub-Tabs */}
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1 border-b border-zinc-800/80">
            {(
              [
                { id: 'overview', label: 'Withdraw', icon: Wallet },
                { id: 'referrals', label: 'Referrals', icon: Users },
                { id: 'commissions', label: 'Commissions', icon: Banknote },
                { id: 'ledger', label: 'Ledger', icon: ScrollText },
                { id: 'withdrawals', label: 'History', icon: History },
                { id: 'bank', label: 'Payout Bank', icon: Building2 },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              const active = subTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  data-testid={`affiliate-subtab-${tab.id}`}
                  onClick={() => setSubTab(tab.id)}
                  className={`shrink-0 inline-flex items-center gap-1.5 min-h-[38px] px-3.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-[#8B5CF6]/22 text-white border border-[#8B5CF6]/55'
                      : 'text-zinc-400 hover:text-zinc-100 hover:bg-[#181824] border border-transparent'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                  {tab.label}
                </button>
              );
            })}
          </div>

          {/* Withdraw / Overview Tab */}
          {subTab === 'overview' && (
            <section className="rounded-2xl bg-[#12121A] border border-zinc-800/85 p-5 space-y-4">
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-white">Request a Withdrawal</h2>
                <p className="text-xs text-zinc-400 leading-relaxed">
                  Minimum withdrawal: <strong className="text-zinc-200">{formatMinorAmount(settings.minWithdrawalMinor)}</strong> ·{' '}
                  {settings.processingScheduleText || 'Processed manually after review.'}
                </p>
              </div>

              {!settings.withdrawalsEnabled && (
                <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 p-3.5 text-xs text-amber-200">
                  Withdrawals are temporarily paused globally by the administrator.
                </div>
              )}

              {!profile.payoutBank && (
                <div className="rounded-xl bg-[#19142B] border border-[#8B5CF6]/35 p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-200">
                  <span>Add your payout bank account before submitting a withdrawal request.</span>
                  <button
                    type="button"
                    onClick={() => setSubTab('bank')}
                    className="min-h-[34px] px-3 rounded-lg bg-[#8B5CF6] hover:bg-[#7C3AED] text-white font-semibold"
                  >
                    Set Payout Bank
                  </button>
                </div>
              )}

              {profile.payoutBank && (
                <div className="rounded-xl bg-[#0D0D14] border border-zinc-800 p-3.5 text-xs flex flex-wrap items-center justify-between gap-2">
                  <div className="space-y-0.5">
                    <p className="text-zinc-500">Current Payout Account</p>
                    <p className="text-zinc-100 font-semibold">
                      {profile.payoutBank.accountName} · {profile.payoutBank.bankName} ({profile.payoutBank.accountNumber})
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSubTab('bank')}
                    className="text-[#A78BFA] hover:text-[#C4B5FD] font-medium"
                  >
                    Edit
                  </button>
                </div>
              )}

              <form onSubmit={(e) => void handleRequestWithdrawal(e)} className="flex flex-col sm:flex-row gap-3 max-w-lg">
                <input
                  type="text"
                  inputMode="decimal"
                  value={withdrawAmountMajor}
                  onChange={(e) => setWithdrawAmountMajor(e.target.value)}
                  placeholder="Amount in Naira (e.g. 5000)"
                  disabled={!settings.withdrawalsEnabled || profile.withdrawalSuspended || !profile.payoutBank}
                  className="flex-1 min-h-[42px] px-3.5 rounded-xl bg-[#0D0D14] border border-zinc-800 focus:border-[#8B5CF6] focus:outline-none text-sm text-white tabular-nums disabled:opacity-50"
                />
                <button
                  type="submit"
                  disabled={
                    submittingWithdrawal ||
                    !settings.withdrawalsEnabled ||
                    profile.withdrawalSuspended ||
                    !profile.payoutBank
                  }
                  className="min-h-[42px] px-5 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] disabled:opacity-50 text-xs font-semibold text-white inline-flex items-center justify-center gap-2 transition-colors"
                >
                  {submittingWithdrawal && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
                  Request Withdrawal
                </button>
              </form>
            </section>
          )}

          {/* Referrals Tab */}
          {subTab === 'referrals' && (
            <section className="rounded-2xl bg-[#12121A] border border-zinc-800/85 p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-base font-semibold text-white">Referred Customers</h2>
                <button
                  type="button"
                  onClick={() => void loadReferrals(0)}
                  className="text-xs text-[#A78BFA] hover:text-[#C4B5FD]"
                >
                  Refresh
                </button>
              </div>
              {referralsLoading && referrals.length === 0 ? (
                <p className="text-xs text-zinc-400">Loading referrals...</p>
              ) : referrals.length === 0 ? (
                <p className="text-xs text-zinc-400">No referred customers yet. Share your link to start earning.</p>
              ) : (
                <div className="space-y-2">
                  {referrals.map((item) => (
                    <div
                      key={`${item.reference}-${item.attributedAt}`}
                      className="rounded-xl bg-[#181824] border border-zinc-800 p-3.5 flex items-center justify-between gap-3 text-xs"
                    >
                      <div>
                        <p className="font-mono font-semibold text-zinc-100">{item.reference}</p>
                        <p className="text-zinc-400 mt-0.5">Joined {formatDateTime(item.attributedAt)}</p>
                      </div>
                      <span
                        className={`px-2.5 py-1 rounded-md border text-[11px] font-semibold ${
                          item.converted
                            ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                            : 'bg-zinc-800 border-zinc-700 text-zinc-300'
                        }`}
                      >
                        {item.converted ? 'Converted' : 'Registered'}
                      </span>
                    </div>
                  ))}
                  {referralsHasMore && (
                    <button
                      type="button"
                      disabled={referralsLoading}
                      onClick={() => void loadReferrals(referrals.length)}
                      className="w-full min-h-[38px] rounded-xl bg-[#181824] hover:bg-zinc-800 border border-zinc-800 text-xs font-medium text-zinc-200 disabled:opacity-50"
                    >
                      {referralsLoading ? 'Loading...' : 'Load More'}
                    </button>
                  )}
                </div>
              )}
            </section>
          )}

          {/* Commissions Tab */}
          {subTab === 'commissions' && (
            <section className="rounded-2xl bg-[#12121A] border border-zinc-800/85 p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-base font-semibold text-white">Commissions</h2>
                <button
                  type="button"
                  onClick={() => void loadCommissions(0)}
                  className="text-xs text-[#A78BFA] hover:text-[#C4B5FD]"
                >
                  Refresh
                </button>
              </div>
              {commissionsLoading && commissions.length === 0 ? (
                <p className="text-xs text-zinc-400">Loading commissions...</p>
              ) : commissions.length === 0 ? (
                <p className="text-xs text-zinc-400">No commissions recorded yet.</p>
              ) : (
                <div className="space-y-2">
                  {commissions.map((item) => (
                    <div
                      key={item.id}
                      className="rounded-xl bg-[#181824] border border-zinc-800 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                    >
                      <div className="space-y-0.5 min-w-0">
                        <p className="font-semibold text-white">
                          {item.planName}{' '}
                          <span className="text-zinc-400 font-normal">· {formatSourceType(item.sourceType)}</span>
                        </p>
                        <p className="text-zinc-400 tabular-nums">
                          Eligible: {formatMinorAmount(item.eligibleAmountMinor, item.currency)} · Rate: {formatCommissionRate(item.commissionRateBps)}
                          {item.discountPercent > 0 ? ` · Discount: -${item.discountPercent}%` : ''}
                        </p>
                        <p className="text-zinc-500">{formatDateTime(item.sourceOccurredAt)}</p>
                      </div>
                      <div className="sm:text-right shrink-0 space-y-1">
                        <p className="text-sm font-bold text-emerald-300 tabular-nums">
                          +{formatMinorAmount(item.commissionAmountMinor, item.currency)}
                        </p>
                        <span
                          className={`inline-block px-2 py-0.5 rounded border text-[10px] font-semibold uppercase ${
                            item.status === 'earned'
                              ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                              : 'bg-amber-500/15 border-amber-500/35 text-amber-300'
                          }`}
                        >
                          {item.status === 'earned' ? 'Earned' : 'Manual Review'}
                        </span>
                      </div>
                    </div>
                  ))}
                  {commissionsHasMore && (
                    <button
                      type="button"
                      disabled={commissionsLoading}
                      onClick={() => void loadCommissions(commissions.length)}
                      className="w-full min-h-[38px] rounded-xl bg-[#181824] hover:bg-zinc-800 border border-zinc-800 text-xs font-medium text-zinc-200 disabled:opacity-50"
                    >
                      {commissionsLoading ? 'Loading...' : 'Load More'}
                    </button>
                  )}
                </div>
              )}
            </section>
          )}

          {/* Ledger Tab */}
          {subTab === 'ledger' && (
            <section className="rounded-2xl bg-[#12121A] border border-zinc-800/85 p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-base font-semibold text-white">Balance Ledger</h2>
                <button
                  type="button"
                  onClick={() => void loadLedger(0)}
                  className="text-xs text-[#A78BFA] hover:text-[#C4B5FD]"
                >
                  Refresh
                </button>
              </div>
              {ledgerLoading && ledger.length === 0 ? (
                <p className="text-xs text-zinc-400">Loading ledger...</p>
              ) : ledger.length === 0 ? (
                <p className="text-xs text-zinc-400">No ledger entries yet.</p>
              ) : (
                <div className="space-y-2">
                  {ledger.map((entry) => (
                    <div
                      key={entry.id}
                      className="rounded-xl bg-[#181824] border border-zinc-800 p-3.5 text-xs space-y-1"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-white">{formatLedgerType(entry.entryType)}</span>
                        <span className="text-zinc-500 tabular-nums">{formatDateTime(entry.createdAt)}</span>
                      </div>
                      <p className="text-zinc-300 tabular-nums">
                        Available delta:{' '}
                        <strong className={entry.deltaAvailableMinor >= 0 ? 'text-emerald-300' : 'text-rose-300'}>
                          {entry.deltaAvailableMinor >= 0 ? '+' : ''}
                          {formatMinorAmount(entry.deltaAvailableMinor, entry.currency)}
                        </strong>{' '}
                        · Balance after: {formatMinorAmount(entry.balanceAfterAvailableMinor, entry.currency)}
                      </p>
                      {entry.note && <p className="text-zinc-400">{entry.note}</p>}
                    </div>
                  ))}
                  {ledgerHasMore && (
                    <button
                      type="button"
                      disabled={ledgerLoading}
                      onClick={() => void loadLedger(ledger.length)}
                      className="w-full min-h-[38px] rounded-xl bg-[#181824] hover:bg-zinc-800 border border-zinc-800 text-xs font-medium text-zinc-200 disabled:opacity-50"
                    >
                      {ledgerLoading ? 'Loading...' : 'Load More'}
                    </button>
                  )}
                </div>
              )}
            </section>
          )}

          {/* Withdrawal History Tab */}
          {subTab === 'withdrawals' && (
            <section className="rounded-2xl bg-[#12121A] border border-zinc-800/85 p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-base font-semibold text-white">Withdrawal History</h2>
                <button
                  type="button"
                  onClick={() => void loadWithdrawals(0)}
                  className="text-xs text-[#A78BFA] hover:text-[#C4B5FD]"
                >
                  Refresh
                </button>
              </div>
              {withdrawalsLoading && withdrawals.length === 0 ? (
                <p className="text-xs text-zinc-400">Loading withdrawals...</p>
              ) : withdrawals.length === 0 ? (
                <p className="text-xs text-zinc-400">No withdrawal requests yet.</p>
              ) : (
                <div className="space-y-2">
                  {withdrawals.map((w) => (
                    <div
                      key={w._id}
                      className="rounded-xl bg-[#181824] border border-zinc-800 p-3.5 text-xs space-y-1.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-sm font-bold text-white tabular-nums">
                          {formatMinorAmount(w.amountMinor, w.currency)}
                        </span>
                        <span className={`px-2 py-0.5 rounded border text-[10px] font-semibold uppercase ${getWithdrawalTone(w.status)}`}>
                          {w.status}
                        </span>
                      </div>
                      <p className="text-zinc-400">
                        {w.payoutBankSnapshot.bankName} · {w.payoutBankSnapshot.accountNumber} ({w.payoutBankSnapshot.accountName})
                      </p>
                      <p className="text-zinc-500">Requested {formatDateTime(w.requestedAt)}</p>
                      {w.payoutReference && (
                        <p className="text-emerald-300 font-mono">Payout Ref: {w.payoutReference}</p>
                      )}
                      {w.adminNote && w.status === 'rejected' && (
                        <div className="rounded-lg bg-rose-500/10 border border-rose-500/35 px-3 py-2 text-rose-200 space-y-0.5">
                          <p className="font-semibold text-rose-100">
                            Rejected — funds returned to your available balance
                          </p>
                          <p>Rejection Reason: {w.adminNote}</p>
                        </div>
                      )}
                      {w.adminNote && w.status !== 'rejected' && (
                        <p className="text-zinc-300">Note: {w.adminNote}</p>
                      )}
                    </div>
                  ))}
                  {withdrawalsHasMore && (
                    <button
                      type="button"
                      disabled={withdrawalsLoading}
                      onClick={() => void loadWithdrawals(withdrawals.length)}
                      className="w-full min-h-[38px] rounded-xl bg-[#181824] hover:bg-zinc-800 border border-zinc-800 text-xs font-medium text-zinc-200 disabled:opacity-50"
                    >
                      {withdrawalsLoading ? 'Loading...' : 'Load More'}
                    </button>
                  )}
                </div>
              )}
            </section>
          )}

          {/* Payout Bank Tab */}
          {subTab === 'bank' && (
            <section className="rounded-2xl bg-[#12121A] border border-zinc-800/85 p-5 space-y-5">
              <div>
                <h2 className="text-base font-semibold text-white">Payout Bank Settings</h2>
                <p className="text-xs text-zinc-400 mt-0.5">
                  Choose your bank, enter your 10-digit account number, and enter your account name in capital letters. Updates sync live.
                </p>
              </div>
              <form onSubmit={(e) => void handleSaveBank(e)} className="space-y-5 max-w-2xl">
                {/* Step 1: Pre-fed Bank Selection */}
                <div className="space-y-2">
                  <span className="text-xs font-medium text-zinc-300 block">
                    1. Select Bank <span className="text-zinc-500">(Only accepted banks)</span>
                  </span>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    {ALLOWED_PAYOUT_BANKS.map((bank) => {
                      const active = selectedBankKey === bank.key;
                      return (
                        <button
                          key={bank.key}
                          type="button"
                          onClick={() => setSelectedBankKey(bank.key)}
                          aria-pressed={active}
                          className={`min-h-[58px] px-4 py-3 rounded-xl border text-left transition-all flex items-center justify-between gap-2 ${
                            active
                              ? 'bg-[#8B5CF6]/20 border-[#8B5CF6] text-white shadow-sm'
                              : 'bg-[#0D0D14] border-zinc-800 hover:border-zinc-600 text-zinc-200'
                          }`}
                        >
                          <div className="min-w-0">
                            <p className="text-sm font-semibold truncate">{bank.bankName}</p>
                            <p className="text-[11px] text-zinc-400 truncate">{bank.subtitle}</p>
                          </div>
                          {active && (
                            <CheckCircle2 className="w-4 h-4 text-[#C4B5FD] shrink-0" aria-hidden="true" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Step 2: Account Number */}
                <label className="space-y-1.5 block max-w-sm">
                  <span className="text-xs font-medium text-zinc-300">
                    2. Account Number (10 digits)
                  </span>
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={10}
                    required
                    value={accountNumber}
                    onChange={(e) => setAccountNumber(e.target.value.replace(/\D/g, '').slice(0, 10))}
                    placeholder="0123456789"
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#0D0D14] border border-zinc-800 focus:border-[#8B5CF6] focus:outline-none text-sm font-mono text-white tabular-nums tracking-wider"
                  />
                </label>

                {/* Step 3: Account Name (Strictly CAPITAL LETTERS) */}
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-medium text-zinc-300">
                      3. Account Name <span className="text-[#C4B5FD]">(CAPITAL LETTERS ONLY)</span>
                    </span>
                    {(firstName || secondName || thirdName) && (
                      <span className="text-[11px] font-mono font-semibold text-emerald-300">
                        {[firstName, secondName, thirdName].filter(Boolean).join(' ')}
                      </span>
                    )}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <label className="space-y-1 block">
                      <span className="text-[11px] text-zinc-400">First Name *</span>
                      <input
                        type="text"
                        required
                        value={firstName}
                        onChange={(e) => setFirstName(normalizeUppercaseNamePart(e.target.value))}
                        placeholder="FIRST NAME"
                        className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#0D0D14] border border-zinc-800 focus:border-[#8B5CF6] focus:outline-none text-sm uppercase tracking-wide text-white"
                      />
                    </label>
                    <label className="space-y-1 block">
                      <span className="text-[11px] text-zinc-400">Second Name *</span>
                      <input
                        type="text"
                        required
                        value={secondName}
                        onChange={(e) => setSecondName(normalizeUppercaseNamePart(e.target.value))}
                        placeholder="SECOND NAME"
                        className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#0D0D14] border border-zinc-800 focus:border-[#8B5CF6] focus:outline-none text-sm uppercase tracking-wide text-white"
                      />
                    </label>
                    <label className="space-y-1 block">
                      <span className="text-[11px] text-zinc-400">Third Name (Optional)</span>
                      <input
                        type="text"
                        value={thirdName}
                        onChange={(e) => setThirdName(normalizeUppercaseNamePart(e.target.value))}
                        placeholder="THIRD NAME"
                        className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#0D0D14] border border-zinc-800 focus:border-[#8B5CF6] focus:outline-none text-sm uppercase tracking-wide text-white"
                      />
                    </label>
                  </div>
                </div>

                <div>
                  <button
                    type="submit"
                    disabled={savingBank || !selectedBankKey}
                    className="min-h-[42px] px-5 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] disabled:opacity-60 text-xs font-semibold text-white inline-flex items-center gap-2 transition-colors"
                  >
                    {savingBank && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
                    {profile.payoutBank ? 'Update Bank Details' : 'Save Bank Details'}
                  </button>
                </div>
              </form>
            </section>
          )}
        </div>
      )}
        </>
      )}
    </div>
  );
};
