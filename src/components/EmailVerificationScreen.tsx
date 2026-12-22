import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  LogOut,
  MailCheck,
  RefreshCw,
} from 'lucide-react';
import { PhantomLogo } from './PhantomBrand';
import { PhantomAiFloat } from './PhantomAiFloat';
import { useAuth } from '../contexts/AuthContext';
import {
  type PhantomAiAuthAction,
  type PhantomAiAuthStageContext,
} from '../utils/phantomAi';
import { showErrorPopup } from '../utils/errorPopup';

export function EmailVerificationScreen() {
  const { user, resendVerification, refreshVerification, signOutUser } = useAuth();
  const [checking, setChecking] = useState(false);
  const [resending, setResending] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lastAiError, setLastAiError] = useState<string | null>(null);

  useEffect(() => {
    if (!error) return;
    setLastAiError(error);
    showErrorPopup(error, 'Verification Error');
    setError(null);
  }, [error]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setInterval(() => {
      setCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldown]);

  const handleCheck = useCallback(async () => {
    setError(null);
    setLastAiError(null);
    setNotice(null);
    setChecking(true);
    try {
      const verified = await refreshVerification();
      if (!verified) {
        setNotice(
          'Your email is still pending verification. Click the link sent to your inbox, then try again.'
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to check verification status.');
    } finally {
      setChecking(false);
    }
  }, [refreshVerification]);

  const handleResend = useCallback(async () => {
    if (cooldown > 0) return;
    setError(null);
    setLastAiError(null);
    setNotice(null);
    setResending(true);
    try {
      await resendVerification();
      setCooldown(60);
      setNotice('A new verification email has been sent. Please check your inbox and spam folder.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not resend verification email.');
    } finally {
      setResending(false);
    }
  }, [cooldown, resendVerification]);

  const handleAiAuthAction = useCallback(
    (action: PhantomAiAuthAction) => {
      if (action === 'resend_verification') void handleResend();
      else if (action === 'check_verification') void handleCheck();
    },
    [handleCheck, handleResend]
  );

  const aiAuthContext = useMemo<PhantomAiAuthStageContext>(
    () => ({
      stage: 'verify_email',
      hasEmail: Boolean(user?.email),
      emailPreview: user?.email || undefined,
      emailVerified: Boolean(user?.emailVerified),
      verificationNotice: notice,
      lastError: lastAiError,
      resendCooldownSec: cooldown,
    }),
    [cooldown, lastAiError, notice, user?.email, user?.emailVerified]
  );

  return (
    <div className="min-h-screen w-full bg-[#0A0A0F] text-zinc-100 flex items-center justify-center px-4 py-10">
      <div className="w-full max-w-md rounded-2xl phantom-panel p-6 sm:p-8 space-y-6">
        <div className="flex items-center gap-3">
          <PhantomLogo size="md" />
          <div className="leading-tight">
            <p className="text-base font-bold tracking-[0.08em] text-white">PHANTOM</p>
            <p className="text-[11px] font-mono text-[#A78BFA]">by PSYCHO</p>
          </div>
        </div>

        <div className="space-y-2">
          <div className="w-11 h-11 rounded-xl bg-[#8B5CF6]/15 border border-[#8B5CF6]/35 flex items-center justify-center">
            <MailCheck className="w-5 h-5 text-[#A78BFA]" aria-hidden="true" />
          </div>
          <h1 className="text-xl font-semibold tracking-tight text-white">
            Verify your email
          </h1>
          <p className="text-sm text-zinc-400 leading-relaxed">
            Before opening PHANTOM, confirm the verification link sent to{' '}
            <span className="font-mono text-zinc-200 break-all">{user?.email}</span>.
          </p>
          <div className="flex items-start gap-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 px-3.5 py-2.5 text-xs text-amber-200 leading-relaxed">
            <AlertCircle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              <strong>Check your Spam / Junk folder:</strong> Gmail often places verification links inside Spam. If you find it there, tap it and mark it as Not Spam.
            </span>
          </div>
        </div>

        {notice && (
          <div
            role="status"
            className="flex items-start gap-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/25 px-3.5 py-3 text-xs text-emerald-200 leading-relaxed"
          >
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{notice}</span>
          </div>
        )}

        <div className="space-y-2.5">
          <button
            type="button"
            disabled={checking}
            onClick={handleCheck}
            className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] disabled:opacity-60 text-sm font-semibold text-white transition-colors"
          >
            {checking ? (
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
            ) : (
              <RefreshCw className="w-4 h-4" aria-hidden="true" />
            )}
            {checking ? 'Checking status...' : "I've verified — Continue"}
          </button>

          <button
            type="button"
            disabled={resending || cooldown > 0}
            onClick={handleResend}
            className="w-full min-h-[42px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-[#181824] hover:bg-[#222233] disabled:opacity-55 text-xs font-medium text-zinc-200 border border-zinc-700/80 transition-colors tabular-nums"
          >
            {resending
              ? 'Sending...'
              : cooldown > 0
              ? `Resend email in ${cooldown}s`
              : 'Resend verification email'}
          </button>

          <button
            type="button"
            onClick={() => void signOutUser()}
            className="w-full min-h-[40px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl text-xs font-medium text-zinc-400 hover:text-zinc-200 hover:bg-[#181824]/60 transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
            Sign out
          </button>
        </div>
      </div>

      {/* Verification-stage PHANTOM Customer Support */}
      <PhantomAiFloat
        mode="guest"
        activeTab="pair"
        authContext={aiAuthContext}
        statusBanner={lastAiError || 'Waiting for email verification'}
        onAuthAction={handleAiAuthAction}
      />
    </div>
  );
}
