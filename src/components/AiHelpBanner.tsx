import React, { useState } from 'react';
import { ArrowRight, Headset, Sparkles, X } from 'lucide-react';

const DISMISS_KEY = 'phantom_ai_help_banner_dismissed_v1';

function readDismissed(): boolean {
  try {
    return window.sessionStorage.getItem(DISMISS_KEY) === '1';
  } catch {
    return false;
  }
}

export function AiHelpBanner() {
  const [dismissed, setDismissed] = useState<boolean>(() =>
    typeof window === 'undefined' ? false : readDismissed()
  );

  if (dismissed) return null;

  const openAiChat = () => {
    window.dispatchEvent(new CustomEvent('phantom:open-ai-chat'));
  };

  const handleDismiss = () => {
    setDismissed(true);
    try {
      window.sessionStorage.setItem(DISMISS_KEY, '1');
    } catch {
      // ignore storage errors
    }
  };

  return (
    <div
      role="region"
      aria-label="PHANTOM Support AI tip"
      className="mb-4 rounded-xl bg-gradient-to-r from-[#1A162B] via-[#151424] to-[#13131F] border border-[#8B5CF6]/35 px-3.5 py-2.5 flex items-center gap-3 shadow-[0_8px_28px_rgba(124,58,237,0.14)]"
    >
      <div className="relative w-9 h-9 rounded-full bg-gradient-to-br from-[#9F7AEA] via-[#7C3AED] to-[#4C1D95] border border-white/20 flex items-center justify-center shrink-0">
        <Headset className="w-4.5 h-4.5 text-white" strokeWidth={2.2} aria-hidden="true" />
        <span
          aria-hidden="true"
          className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-emerald-400 border-2 border-[#151424]"
        />
      </div>

      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <Sparkles className="w-3.5 h-3.5 text-[#C4B5FD] shrink-0" aria-hidden="true" />
          <p className="text-xs sm:text-[13px] font-semibold text-white truncate">
            Confused about any command, switch, or linking?
          </p>
        </div>
        <p className="text-[11px] sm:text-xs text-zinc-300 mt-0.5 leading-snug">
          Chat the AI anytime — it explains commands, turns switches ON/OFF, or gets your pairing code automatically.
        </p>
      </div>

      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={openAiChat}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#7C3AED] hover:bg-[#6D28D9] text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
        >
          <span>Chat AI</span>
          <ArrowRight className="w-3.5 h-3.5 motion-safe:animate-pulse" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={handleDismiss}
          aria-label="Dismiss AI help tip"
          className="w-8 h-8 rounded-lg flex items-center justify-center text-zinc-400 hover:text-zinc-100 hover:bg-white/5 transition-colors cursor-pointer"
        >
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
