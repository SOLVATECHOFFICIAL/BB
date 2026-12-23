import { useState } from 'react';
import { Check, Link2 } from 'lucide-react';
import type { AppTabId } from '../types/whatsapp';

interface PageRefChipProps {
  tab: AppTabId;
  refTag?: string;
  label?: string;
  className?: string;
}

/**
 * Compact shareable page deep-link button (`/?tab=<tab>&ref=<refTag>`).
 * Tapping copies the direct link so users or admins can jump straight to this screen.
 */
export function PageRefChip({
  tab,
  refTag = 'page_link',
  label = 'Copy Link',
  className = '',
}: PageRefChipProps) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      const origin = typeof window !== 'undefined' ? window.location.origin : '';
      const url = `${origin}/?tab=${encodeURIComponent(tab)}&ref=${encodeURIComponent(refTag)}`;
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
      } else {
        const el = document.createElement('textarea');
        el.value = url;
        document.body.appendChild(el);
        el.select();
        document.execCommand('copy');
        el.remove();
      }
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  return (
    <button
      type="button"
      onClick={() => void handleCopy()}
      title={`Copy direct link to ${tab}`}
      className={`inline-flex items-center gap-1.5 min-h-[30px] px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors shrink-0 ${
        copied
          ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
          : 'bg-[#12121A] hover:bg-[#181824] border-white/[0.08] text-zinc-400 hover:text-zinc-100'
      } ${className}`}
    >
      {copied ? (
        <>
          <Check className="w-3 h-3" aria-hidden="true" />
          Copied
        </>
      ) : (
        <>
          <Link2 className="w-3 h-3" aria-hidden="true" />
          {label}
        </>
      )}
    </button>
  );
}
