import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Mail,
  Phone,
  ShieldCheck,
  UserRound,
} from 'lucide-react';
import { PhantomLogo } from './PhantomBrand';
import { PhantomAiFloat } from './PhantomAiFloat';
import { SeasonalBanner, SeasonalOverlay } from './SeasonalOverlay';
import { VideoGuideChip } from './VideoGuideChip';
import { useAuth } from '../contexts/AuthContext';
import { useSeason } from '../context/SeasonContext';
import { ALL_COUNTRIES } from '../utils/countries';
import {
  normalizePhoneToE164,
  validateEmail,
  validatePassword,
  validateRegistrationInput,
} from '../utils/phoneAuth';
import {
  type PhantomAiAuthAction,
  type PhantomAiAuthStageContext,
} from '../utils/phantomAi';
import { showErrorPopup } from '../utils/errorPopup';

type AuthMode = 'login' | 'register' | 'forgot';

export function AuthScreen() {
  const { signIn, register, sendPasswordReset, sessionNotice, clearSessionNotice, authHealth } =
    useAuth();

  const [mode, setMode] = useState<AuthMode>('login');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [countryIso, setCountryIso] = useState('NG');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastAiError, setLastAiError] = useState<string | null>(null);
  const [resetSent, setResetSent] = useState(false);

  useEffect(() => {
    if (!error) return;
    setLastAiError(error);
    showErrorPopup(
      error,
      mode === 'register'
        ? 'Sign Up Error'
        : mode === 'forgot'
        ? 'Reset Password Error'
        : 'Sign In Error'
    );
    setError(null);
  }, [error, mode]);

  useEffect(() => {
    if (!sessionNotice) return;
    setLastAiError(sessionNotice);
    showErrorPopup(sessionNotice, 'Session Notice');
    clearSessionNotice();
  }, [sessionNotice, clearSessionNotice]);

  const selectedCountry = useMemo(
    () => ALL_COUNTRIES.find((c) => c.iso === countryIso) || ALL_COUNTRIES[0],
    [countryIso]
  );

  const phonePreview = useMemo(() => {
    if (!phoneNumber.trim()) return null;
    return normalizePhoneToE164(phoneNumber, selectedCountry.dialCode);
  }, [phoneNumber, selectedCountry.dialCode]);

  const switchMode = useCallback(
    (next: AuthMode) => {
      setMode(next);
      setError(null);
      setLastAiError(null);
      setResetSent(false);
      clearSessionNotice();
    },
    [clearSessionNotice]
  );

  const handleAiAuthAction = useCallback(
    (action: PhantomAiAuthAction) => {
      if (action === 'switch_login') switchMode('login');
      else if (action === 'switch_register') switchMode('register');
      else if (action === 'switch_forgot') switchMode('forgot');
    },
    [switchMode]
  );

  // Strictly password-free live form snapshot so AI Support can guide users step by step.
  const aiAuthContext = useMemo<PhantomAiAuthStageContext>(() => {
    const trimmedName = fullName.trim();
    const trimmedEmail = email.trim().toLowerCase();
    const emailErr = trimmedEmail ? validateEmail(trimmedEmail) : null;
    const passwordErr = password ? validatePassword(password) : null;
    const maskedEmail = trimmedEmail
      ? trimmedEmail.length > 64
        ? trimmedEmail.slice(0, 64)
        : trimmedEmail
      : undefined;

    return {
      stage: mode,
      hasFullName: trimmedName.length > 0,
      fullNameLength: trimmedName.length,
      hasEmail: trimmedEmail.length > 0,
      emailPreview: maskedEmail,
      emailValid: trimmedEmail.length > 0 ? emailErr === null : false,
      emailError: emailErr,
      countryIso: selectedCountry.iso,
      countryDialCode: selectedCountry.dialCode,
      hasPhone: phoneNumber.trim().length > 0,
      phoneValid: phonePreview?.valid === true,
      phoneError: phonePreview && !phonePreview.valid ? phonePreview.error : null,
      hasPassword: password.length > 0,
      passwordLength: password.length,
      passwordStrong: password.length > 0 && passwordErr === null,
      hasConfirmPassword: confirmPassword.length > 0,
      passwordsMatch:
        password.length > 0 && confirmPassword.length > 0 ? password === confirmPassword : false,
      submitting,
      resetSent,
      lastError: lastAiError,
      adminConfigured: authHealth ? authHealth.adminConfigured : undefined,
    };
  }, [
    authHealth,
    confirmPassword,
    email,
    fullName,
    lastAiError,
    mode,
    password,
    phoneNumber,
    phonePreview,
    resetSent,
    selectedCountry.dialCode,
    selectedCountry.iso,
    submitting,
  ]);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setLastAiError(null);
    setResetSent(false);
    clearSessionNotice();

    if (mode === 'forgot') {
      const emailErr = validateEmail(email);
      if (emailErr) {
        setError(emailErr);
        return;
      }
      setSubmitting(true);
      try {
        await sendPasswordReset(email);
        setResetSent(true);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to send reset email.');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (mode === 'login') {
      const emailErr = validateEmail(email);
      if (emailErr) {
        setError(emailErr);
        return;
      }
      if (!password) {
        setError('Enter your password.');
        return;
      }
      setSubmitting(true);
      try {
        await signIn(email, password);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to sign in.');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    // Registration mode
    const validated = validateRegistrationInput({
      fullName,
      email,
      countryDialCode: selectedCountry.dialCode,
      phoneNumber,
      password,
      confirmPassword,
    });
    if (!validated.valid) {
      setError(validated.error);
      return;
    }

    setSubmitting(true);
    try {
      await register({
        fullName,
        email,
        countryDialCode: selectedCountry.dialCode,
        phoneNumber,
        password,
        confirmPassword,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create account.');
    } finally {
      setSubmitting(false);
    }
  };

  const heading =
    mode === 'login'
      ? 'Sign in to PHANTOM'
      : mode === 'register'
      ? 'Create your account'
      : 'Reset your password';

  const subtitle =
    mode === 'login'
      ? 'Access your WhatsApp automation, groups, security shields, and Vault.'
      : mode === 'register'
      ? 'Register with a verified email and unique phone number.'
      : 'Enter your registered email address and we will send a password reset link.';

  const season = useSeason();

  return (
    <div className="relative min-h-screen w-full bg-[#0A0A0F] text-zinc-100 flex items-center justify-center px-4 py-8 sm:px-6 lg:px-10">
      <SeasonalOverlay enabled={season.enabled} config={season.activeUpdate} />
      <div className="relative z-10 w-full max-w-5xl grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-stretch">
        {/* Desktop Brand Column */}
        <section className="hidden lg:flex lg:col-span-5 flex-col justify-between py-6">
          <div className="space-y-6">
            <div className="flex items-center gap-3.5">
              <PhantomLogo size="lg" />
              <div className="leading-tight">
                <p className="text-xl font-bold tracking-[0.08em] text-white">PHANTOM</p>
                <p className="text-xs font-mono text-[#A78BFA] mt-0.5">by PSYCHO</p>
              </div>
            </div>

            <div className="space-y-3 pt-2">
              <h1 className="text-3xl font-semibold tracking-tight text-white phantom-text-balance leading-snug">
                Private WhatsApp automation, protected by verified access.
              </h1>
              <p className="text-sm text-zinc-400 leading-relaxed max-w-md">
                Manage QR and phone pairing, group protections, status automation, auto-reply rules, and View-Once media inside a single dark workspace.
              </p>
            </div>
          </div>

          <div className="space-y-4 pt-8 border-t border-zinc-800/80 text-xs text-zinc-400">
            <div className="flex items-start gap-2.5">
              <ShieldCheck className="w-4 h-4 text-[#A78BFA] shrink-0 mt-0.5" aria-hidden="true" />
              <p className="leading-relaxed">
                Every session, API request, and live update stream is verified against your authenticated account.
              </p>
            </div>
            <p className="font-mono text-[11px] text-zinc-500">
              PHANTOM · Secure Workspace
            </p>
          </div>
        </section>

        {/* Auth Form Panel */}
        <section className="lg:col-span-7 flex flex-col justify-center">
          <div className="w-full max-w-lg mx-auto rounded-2xl phantom-panel p-6 sm:p-8 space-y-6">
            {/* Mobile Brand Mark */}
            <div className="flex lg:hidden items-center gap-3">
              <PhantomLogo size="md" />
              <div className="leading-tight">
                <p className="text-base font-bold tracking-[0.08em] text-white">PHANTOM</p>
                <p className="text-[11px] font-mono text-[#A78BFA]">by PSYCHO</p>
              </div>
            </div>

            <SeasonalBanner enabled={season.enabled} config={season.activeUpdate} compact />
            {/* Segmented Mode Switcher (Login / Register) */}
            {mode !== 'forgot' && (
              <div
                role="tablist"
                aria-label="Authentication mode"
                className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[#0E0E15] border border-zinc-800"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'login'}
                  data-testid="auth-tab-login"
                  onClick={() => switchMode('login')}
                  className={`min-h-[42px] rounded-lg text-xs font-semibold transition-colors ${
                    mode === 'login'
                      ? 'bg-[#8B5CF6] text-white'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'register'}
                  data-testid="auth-tab-register"
                  onClick={() => switchMode('register')}
                  className={`min-h-[42px] rounded-lg text-xs font-semibold transition-colors ${
                    mode === 'register'
                      ? 'bg-[#8B5CF6] text-white'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  Create Account
                </button>
              </div>
            )}

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <h2 className="text-xl font-semibold tracking-tight text-white">
                  {heading}
                </h2>
                <VideoGuideChip placement="auth" />
              </div>
              <p className="text-xs sm:text-sm text-zinc-400 leading-relaxed">
                {subtitle}
              </p>
            </div>

            {mode === 'register' && authHealth && !authHealth.adminConfigured && (
              <div
                role="status"
                className="flex items-start gap-2.5 rounded-xl bg-amber-500/10 border border-amber-500/25 px-3.5 py-3 text-xs text-amber-200 leading-relaxed"
              >
                <AlertCircle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" aria-hidden="true" />
                <span>
                  New account registrations are temporarily paused. Please try again shortly.
                </span>
              </div>
            )}

            {resetSent && (
              <div
                role="status"
                className="flex items-start gap-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/25 px-3.5 py-3 text-xs text-emerald-200 leading-relaxed"
              >
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
                <span>
                  If an account matches <span className="font-mono">{email.trim().toLowerCase()}</span>, a password reset link has been sent. <strong>Please check your Spam / Junk folder</strong> if you do not see it in your inbox.
                </span>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4" noValidate>
              {mode === 'register' && (
                <div className="space-y-1.5">
                  <label htmlFor="auth-full-name" className="block text-xs font-medium text-zinc-300">
                    Full name
                  </label>
                  <div className="relative">
                    <UserRound
                      className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                      aria-hidden="true"
                    />
                    <input
                      id="auth-full-name"
                      type="text"
                      autoComplete="name"
                      required
                      maxLength={120}
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Enter your full name"
                      className="w-full min-h-[44px] pl-10 pr-3.5 py-2.5 text-sm rounded-xl bg-[#0E0E15] border border-zinc-800 text-zinc-100 placeholder:text-zinc-500 focus:border-[#8B5CF6] focus:outline-none"
                    />
                  </div>
                </div>
              )}

              <div className="space-y-1.5">
                <label htmlFor="auth-email" className="block text-xs font-medium text-zinc-300">
                  Email address
                </label>
                <div className="relative">
                  <Mail
                    className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    id="auth-email"
                    type="email"
                    autoComplete="email"
                    required
                    maxLength={254}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="w-full min-h-[44px] pl-10 pr-3.5 py-2.5 text-sm rounded-xl bg-[#0E0E15] border border-zinc-800 text-zinc-100 placeholder:text-zinc-500 focus:border-[#8B5CF6] focus:outline-none"
                  />
                </div>
              </div>

              {mode === 'register' && (
                <div className="space-y-1.5">
                  <label htmlFor="auth-phone" className="block text-xs font-medium text-zinc-300">
                    Phone number
                  </label>
                  <div className="grid grid-cols-12 gap-2">
                    <select
                      aria-label="Country calling code"
                      value={countryIso}
                      onChange={(e) => setCountryIso(e.target.value)}
                      className="col-span-5 min-h-[44px] px-2.5 py-2 text-xs sm:text-sm rounded-xl bg-[#0E0E15] border border-zinc-800 text-zinc-100 focus:border-[#8B5CF6] focus:outline-none"
                    >
                      {ALL_COUNTRIES.map((country) => (
                        <option key={country.iso} value={country.iso}>
                          {country.iso} (+{country.dialCode})
                        </option>
                      ))}
                    </select>
                    <div className="relative col-span-7">
                      <Phone
                        className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                        aria-hidden="true"
                      />
                      <input
                        id="auth-phone"
                        type="tel"
                        autoComplete="tel-national"
                        required
                        maxLength={24}
                        value={phoneNumber}
                        onChange={(e) => setPhoneNumber(e.target.value)}
                        placeholder="803 123 4567"
                        className="w-full min-h-[44px] pl-9 pr-3 py-2.5 text-sm font-mono tabular-nums rounded-xl bg-[#0E0E15] border border-zinc-800 text-zinc-100 placeholder:text-zinc-500 focus:border-[#8B5CF6] focus:outline-none"
                      />
                    </div>
                  </div>
                  {phonePreview && (
                    <p
                      className={`text-[11px] font-mono tabular-nums ${
                        phonePreview.valid ? 'text-[#A78BFA]' : 'text-zinc-500'
                      }`}
                    >
                      {phonePreview.valid
                        ? `Normalized E.164: ${phonePreview.e164}`
                        : phonePreview.error}
                    </p>
                  )}
                  <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 px-3 py-2 text-[11px] text-amber-200 leading-relaxed">
                    <strong>Note:</strong> This WhatsApp number you enter is the exact number that will be used for <strong>pairing your bot</strong> and <strong>when you want to pay</strong>. Double-check it carefully — <span className="font-mono">090</span>, <span className="font-mono">90</span>, and <span className="font-mono">+234 90</span> are automatically treated as the same number.
                  </div>
                  <p className="text-[11px] text-zinc-500 leading-snug">
                    After signing up, please check your Gmail <strong>Spam / Junk</strong> folder for the verification link. No phone OTP required.
                  </p>
                </div>
              )}

              {mode !== 'forgot' && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="auth-password" className="block text-xs font-medium text-zinc-300">
                      Password
                    </label>
                    {mode === 'login' && (
                      <button
                        type="button"
                        onClick={() => switchMode('forgot')}
                        className="text-xs text-[#A78BFA] hover:text-[#C4B5FD] transition-colors"
                      >
                        Forgot password?
                      </button>
                    )}
                  </div>
                  <div className="relative">
                    <Lock
                      className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                      aria-hidden="true"
                    />
                    <input
                      id="auth-password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                      required
                      maxLength={128}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={mode === 'register' ? 'At least 8 chars, letters & numbers' : 'Enter password'}
                      className="w-full min-h-[44px] pl-10 pr-11 py-2.5 text-sm rounded-xl bg-[#0E0E15] border border-zinc-800 text-zinc-100 placeholder:text-zinc-500 focus:border-[#8B5CF6] focus:outline-none"
                    />
                    <button
                      type="button"
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      onClick={() => setShowPassword((prev) => !prev)}
                      className="w-10 h-10 flex items-center justify-center absolute right-1 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-200 rounded-lg"
                    >
                      {showPassword ? (
                        <EyeOff className="w-4 h-4" aria-hidden="true" />
                      ) : (
                        <Eye className="w-4 h-4" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                </div>
              )}

              {mode === 'register' && (
                <div className="space-y-1.5">
                  <label htmlFor="auth-confirm-password" className="block text-xs font-medium text-zinc-300">
                    Confirm password
                  </label>
                  <div className="relative">
                    <Lock
                      className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                      aria-hidden="true"
                    />
                    <input
                      id="auth-confirm-password"
                      type={showConfirmPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      required
                      maxLength={128}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Re-enter password"
                      className="w-full min-h-[44px] pl-10 pr-11 py-2.5 text-sm rounded-xl bg-[#0E0E15] border border-zinc-800 text-zinc-100 placeholder:text-zinc-500 focus:border-[#8B5CF6] focus:outline-none"
                    />
                    <button
                      type="button"
                      aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                      onClick={() => setShowConfirmPassword((prev) => !prev)}
                      className="w-10 h-10 flex items-center justify-center absolute right-1 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-200 rounded-lg"
                    >
                      {showConfirmPassword ? (
                        <EyeOff className="w-4 h-4" aria-hidden="true" />
                      ) : (
                        <Eye className="w-4 h-4" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                data-testid="auth-submit"
                className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] disabled:opacity-60 text-sm font-semibold text-white transition-colors"
              >
                {submitting && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
                {mode === 'login'
                  ? submitting
                    ? 'Signing in...'
                    : 'Sign In'
                  : mode === 'register'
                  ? submitting
                    ? 'Creating account...'
                    : 'Create Account'
                  : submitting
                  ? 'Sending reset link...'
                  : 'Send Reset Link'}
              </button>
            </form>

            {mode === 'forgot' && (
              <div className="text-center pt-1">
                <button
                  type="button"
                  onClick={() => switchMode('login')}
                  className="text-xs font-medium text-[#A78BFA] hover:text-[#C4B5FD] transition-colors"
                >
                  Back to Sign In
                </button>
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Pre-login PHANTOM Customer Support */}
      <PhantomAiFloat
        mode="guest"
        activeTab="pair"
        authContext={aiAuthContext}
        statusBanner={
          lastAiError
            ? lastAiError
            : mode === 'register' && authHealth && !authHealth.adminConfigured
            ? 'New registrations are temporarily paused.'
            : null
        }
        onAuthAction={handleAiAuthAction}
      />
    </div>
  );
}
