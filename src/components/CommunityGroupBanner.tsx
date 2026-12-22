import { CheckCircle2, Loader2, Users, X } from 'lucide-react';
import type { WhatsAppStateSnapshot } from '../types/whatsapp';

interface CommunityGroupBannerProps {
  connected: boolean;
  status?: WhatsAppStateSnapshot['communityGroupStatus'];
  onSkip?: () => void;
}

/**
 * Compact, transparent discussion group status banner placed directly above Pairing.
 * Never exposes any raw invite link — informs users clearly before pairing, shows a
 * live 5-second countdown when joining, and displays Joined once in the group.
 */
export function CommunityGroupBanner({
  connected,
  status,
  onSkip,
}: CommunityGroupBannerProps) {
  const mode = status?.status ?? 'idle';
  const groupLabel = status?.groupName?.trim() || 'the discussion group';
  const countdown = typeof status?.countdownSec === 'number' ? status.countdownSec : 5;

  if (!connected || mode === 'idle') {
    return (
      <div
        data-testid="community-group-banner"
        className="rounded-xl phantom-panel px-3.5 py-2.5 flex items-center justify-between gap-3 border border-[#8B5CF6]/25"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <Users className="w-4 h-4 text-[#A78BFA] shrink-0" aria-hidden="true" />
          <p className="text-xs text-zinc-300 leading-snug">
            Once you pair, your account will be automatically added to the discussion group.
          </p>
        </div>
        <span className="shrink-0 text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-md bg-[#8B5CF6]/15 border border-[#8B5CF6]/30 text-[#C4B5FD]">
          Before Pairing
        </span>
      </div>
    );
  }

  if (mode === 'checking') {
    return (
      <div
        data-testid="community-group-banner"
        className="rounded-xl phantom-panel px-3.5 py-2.5 flex items-center gap-2.5 border border-zinc-800"
      >
        <Loader2 className="w-4 h-4 text-[#A78BFA] animate-spin shrink-0" aria-hidden="true" />
        <p className="text-xs text-zinc-300">Checking discussion group status...</p>
      </div>
    );
  }

  if (mode === 'joining') {
    return (
      <div
        data-testid="community-group-banner"
        className="rounded-xl phantom-panel px-3.5 py-2.5 flex items-center justify-between gap-3 border border-amber-400/35 bg-amber-500/5"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <Loader2 className="w-4 h-4 text-amber-300 animate-spin shrink-0" aria-hidden="true" />
          <p className="text-xs text-amber-100 leading-snug">
            Your bot will automatically join <strong>{groupLabel}</strong> in{' '}
            <strong className="tabular-nums">{countdown}s</strong>.
          </p>
        </div>
        {onSkip && (
          <button
            type="button"
            data-testid="community-group-skip-btn"
            onClick={onSkip}
            className="shrink-0 inline-flex items-center gap-1 min-h-[28px] px-2.5 rounded-lg bg-zinc-800/90 hover:bg-zinc-700 border border-zinc-700 text-[11px] font-medium text-zinc-200 transition-colors cursor-pointer"
          >
            <X className="w-3 h-3" aria-hidden="true" />
            Skip
          </button>
        )}
      </div>
    );
  }

  if (mode === 'joined') {
    return (
      <div
        data-testid="community-group-banner"
        className="rounded-xl phantom-panel px-3.5 py-2.5 flex items-center justify-between gap-3 border border-emerald-500/30 bg-emerald-500/5"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
          <p className="text-xs text-emerald-100 leading-snug">
            You have already been added to {groupLabel}.
          </p>
        </div>
        <span className="shrink-0 text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-400/35 text-emerald-300">
          Joined
        </span>
      </div>
    );
  }

  if (mode === 'skipped') {
    return (
      <div
        data-testid="community-group-banner"
        className="rounded-xl phantom-panel px-3.5 py-2.5 flex items-center justify-between gap-3 border border-zinc-800"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <Users className="w-4 h-4 text-zinc-400 shrink-0" aria-hidden="true" />
          <p className="text-xs text-zinc-400">Discussion group join skipped.</p>
        </div>
        <span className="shrink-0 text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-md bg-zinc-800 text-zinc-400">
          Skipped
        </span>
      </div>
    );
  }

  return null;
}
