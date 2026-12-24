import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  Lock,
  MailCheck,
  RefreshCw,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { VideoGuideChip } from './VideoGuideChip';

interface VerifyEmailBannerProps {
  variant?: 'banner' | 'card';
  featureLabel?: string;
}

export function VerifyEmailBanner({
  variant = 'banner',
  featureLabel,
}: VerifyEmailBannerProps) {
  const { user, resendVerification, refreshVerification } = useAuth();
  const [checking, setChecking] = useState(false);
  const [resending, setResending] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [notice, setNotice] = useState<{ tone: 'info' | 'ok' | 'error'; text: string } | null>(
    null
  );

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setInterval(() => {
      setCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldown]);

  const handleCheck = useCallback(async () => {
    setNotice(null);
    setChecking(true);
    try {
      const verified = await refreshVerification();
      if (verified) {
        setNotice({ tone: 'ok', text: 'Email verified! Unlocking all features...' });
      } else {
        setNotice({
          tone: 'info',
          text: 'Still waiting for confirmation. Open the link in your inbox (or Spam / Junk), then tap Check Now again.',
        });
      }
    } catch (err) {
      setNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Unable to check verification status.',
      });
    } finally {
      setChecking(false);
    }
  }, [refreshVerification]);

  const handleResend = useCallback(async () => {
    if (cooldown > 0) return;
    setNotice(null);
    setResending(true);
    try {
      await resendVerification();
      setCooldown(60);
      setNotice({
        tone: 'ok',
        text: 'Verification email sent! Please check your inbox and Spam / Junk folder.',
      });
    } catch (err) {
      setNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Could not resend verification email.',
      });
    } finally {
      setResending(false);
    }
  }, [cooldown, resendVerification]);

  if (variant === 'card') {
    return (
      <section
        data-testid="verify-email-locked-card"
        className="max-w-xl mx-auto rounded-2xl bg-[#12121A] border border-amber-500/35 p-6 sm:p-8 text-center space-y-5"
      >
        <div className="w-12 h-12 rounded-2xl bg-amber-500/15 border border-amber-500/35 flex items-center justify-center mx-auto">
          <Lock className="w-6 h-6 text-amber-300" aria-hidden="true" />
        </div>
        <div className="space-y-2">
          <h2 className="text-lg sm:text-xl font-bold text-white">
            Verify your email to unlock {featureLabel || 'this feature'}
          </h2>
          <div className="flex justify-center pt-0.5">
            <VideoGuideChip placement="verify_email" />
          </div>
          <p className="text-xs sm:text-sm text-zinc-400 leading-relaxed">
            You can browse the dashboard, check plans &amp; prices, read notifications, and chat
            with Support AI right now. Confirm the link sent to{' '}
            <span className="font-mono text-zinc-200 break-all">{user?.email}</span> to unlock
            WhatsApp linking, bot controls, payments, licence redemption, and your 30-minute free
            trial.
          </p>
          <p className="text-[11px] text-amber-200/90">
            Tip: Check your <strong>Spam / Junk</strong> folder if you don&apos;t see the email.
          </p>
        </div>

        {notice && (
          <div
            className={`rounded-xl px-3.5 py-2.5 text-xs flex items-start gap-2 text-left border ${
              notice.tone === 'ok'
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
                : notice.tone === 'error'
                ? 'bg-rose-500/10 border-rose-500/30 text-rose-200'
                : 'bg-[#8B5CF6]/10 border-[#8B5CF6]/30 text-zinc-200'
            }`}
          >
            {notice.tone === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            )}
            <span>{notice.text}</span>
          </div>
        )}

        <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5">
          <button
            type="button"
            disabled={checking}
            onClick={() => void handleCheck()}
            className="w-full sm:w-auto min-h-[40px] px-4 py-2 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-xs font-semibold text-white inline-flex items-center justify-center gap-2 disabled:opacity-60"
          >
            {checking ? (
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
            ) : (
              <MailCheck className="w-4 h-4" aria-hidden="true" />
            )}
            I&apos;ve Verified — Check Now
          </button>
          <button
            type="button"
            disabled={resending || cooldown > 0}
            onClick={() => void handleResend()}
            className="w-full sm:w-auto min-h-[40px] px-4 py-2 rounded-xl bg-[#181824] hover:bg-zinc-800 border border-zinc-700 text-xs font-semibold text-zinc-200 inline-flex items-center justify-center gap-2 disabled:opacity-60"
          >
            {resending ? (
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
            ) : (
              <RefreshCw className="w-4 h-4" aria-hidden="true" />
            )}
            {cooldown > 0 ? `Resend in ${cooldown}s` : 'Resend Email'}
          </button>
        </div>
      </section>
    );
  }

  return (
    <div
      role="status"
      data-testid="global-verify-email-banner"
      className="mb-4 rounded-2xl bg-amber-500/10 border border-amber-500/40 px-4 py-3.5 space-y-2.5"
    >
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-start gap-2.5 text-xs sm:text-sm text-amber-100 min-w-0">
          <span className="relative flex h-3 w-3 shrink-0 mt-1" aria-hidden="true">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-300 opacity-85" />
            <span className="relative inline-flex rounded-full h-3 w-3 bg-amber-400" />
          </span>
          <div className="space-y-0.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <p className="font-bold text-amber-200">
                Email not verified — verify now to unlock WhatsApp linking, payments &amp; your 30-min trial
              </p>
              <span className="license-blink-soft inline-flex items-center rounded bg-amber-400/20 border border-amber-400/50 px-1.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-amber-200">
                Action needed
              </span>
            </div>
            <p className="text-[11px] sm:text-xs text-amber-100/85 break-all">
              Sent to <span className="font-mono text-white">{user?.email}</span> — check your{' '}
              <strong>Spam / Junk</strong> folder too.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={resending || cooldown > 0}
            onClick={() => void handleResend()}
            className="min-h-[34px] px-3 rounded-lg bg-[#181824] hover:bg-zinc-800 border border-amber-500/35 text-xs font-semibold text-amber-100 inline-flex items-center gap-1.5 disabled:opacity-60"
          >
            {resending ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            {cooldown > 0 ? `Resend (${cooldown}s)` : 'Resend Email'}
          </button>
          <button
            type="button"
            disabled={checking}
            onClick={() => void handleCheck()}
            className="min-h-[34px] px-3.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-xs font-semibold text-[#1F1402] inline-flex items-center gap-1.5 disabled:opacity-60"
          >
            {checking ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            I&apos;ve Verified — Check Now
          </button>
        </div>
      </div>

      {notice && (
        <p
          className={`text-[11px] rounded-lg px-3 py-1.5 border ${
            notice.tone === 'ok'
              ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-200'
              : notice.tone === 'error'
              ? 'bg-rose-500/15 border-rose-500/30 text-rose-200'
              : 'bg-[#0D0D14]/60 border-amber-500/25 text-amber-100'
          }`}
        >
          {notice.text}
        </p>
      )}
    </div>
  );
}
