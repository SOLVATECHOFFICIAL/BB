import { CalendarClock, CreditCard, ShieldCheck } from 'lucide-react';
import { type LicenseConfig } from '../utils/licenseConfig';

interface SubscriptionPreviewViewProps {
  licenseConfig: LicenseConfig;
  onGoToAutomation: () => void;
}

export function SubscriptionPreviewView({
  licenseConfig,
  onGoToAutomation,
}: SubscriptionPreviewViewProps) {
  return (
    <div className="max-w-3xl space-y-5 phantom-view-enter">
      <div className="space-y-1">
        <h1 className="text-xl font-semibold tracking-tight text-slate-100">
          Subscription
        </h1>
        <p className="text-xs text-slate-400">
          Billing and automated plan management are scheduled for a future release.
        </p>
      </div>

      <section className="rounded-2xl phantom-panel-glow p-5 sm:p-6 space-y-4">
        <div className="flex items-start gap-3.5">
          <span className="w-11 h-11 rounded-xl bg-emerald-500/12 border border-emerald-500/30 flex items-center justify-center text-emerald-400 shrink-0">
            <CreditCard className="w-5 h-5" aria-hidden="true" />
          </span>
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-slate-100">
              Coming in a Future Phase
            </h2>
            <p className="text-sm text-slate-400 leading-relaxed">
              Checkout, payment processing, and customer subscription tiers are not active yet. This navigation slot is prepared so future billing features can plug in without changing the workspace layout.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
          <div className="rounded-xl phantom-inset p-4 space-y-1">
            <p className="text-xs text-slate-500">Current Workspace Plan</p>
            <p className="text-sm font-semibold text-slate-100">
              {licenseConfig.planName || 'Single Operator'}
            </p>
          </div>
          <div className="rounded-xl phantom-inset p-4 space-y-1">
            <p className="text-xs text-slate-500">Expiry Information</p>
            <p className="text-sm font-semibold text-slate-100 font-mono tabular-nums">
              {licenseConfig.expiresAt || 'Not configured'}
            </p>
          </div>
        </div>
      </section>

      <section className="rounded-2xl phantom-panel p-5 space-y-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
          <CalendarClock className="w-4 h-4 text-emerald-400" aria-hidden="true" />
          Planned Capabilities
        </div>
        <ul className="space-y-2 text-xs text-slate-300 leading-relaxed">
          <li className="flex items-start gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-400/80 shrink-0 mt-0.5" aria-hidden="true" />
            <span>Self-serve plan selection and verified license activation.</span>
          </li>
          <li className="flex items-start gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-400/80 shrink-0 mt-0.5" aria-hidden="true" />
            <span>Automated renewal reminders and expiry tracking.</span>
          </li>
          <li className="flex items-start gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-400/80 shrink-0 mt-0.5" aria-hidden="true" />
            <span>Administrator-only billing controls separated from standard user accounts.</span>
          </li>
        </ul>

        <div className="pt-2">
          <button
            type="button"
            onClick={onGoToAutomation}
            className="min-h-[40px] inline-flex items-center justify-center px-4 py-2 text-xs font-medium rounded-xl bg-[#10161E] hover:bg-[#18222F] text-slate-200 border border-slate-700/80 transition-colors"
          >
            View Bot License Settings in Automation
          </button>
        </div>
      </section>
    </div>
  );
}
