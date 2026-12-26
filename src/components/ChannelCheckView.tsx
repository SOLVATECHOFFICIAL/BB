import React, { useState } from 'react';
import {
  ArrowLeft,
  BadgeCheck,
  CalendarClock,
  Check,
  Copy,
  ExternalLink,
  Info,
  Loader2,
  Radio,
  Search,
  Shield,
  UserRound,
  Users,
} from 'lucide-react';
import {
  formatFollowerCount,
  parseChannelInviteCode,
  type ChannelCheckResult,
} from '../utils/channelCheck';
import { PageRefChip } from './PageRefChip';
import { VideoGuideChip } from './VideoGuideChip';

interface ChannelCheckViewProps {
  authFetch: (path: string, init?: RequestInit) => Promise<Response>;
  whatsappConnected: boolean;
  onBack: () => void;
}

export const ChannelCheckView: React.FC<ChannelCheckViewProps> = ({
  authFetch,
  whatsappConnected,
  onBack,
}) => {
  const [linkInput, setLinkInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ChannelCheckResult | null>(null);
  const [copied, setCopied] = useState(false);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    const code = parseChannelInviteCode(linkInput);
    if (!code) {
      setError('Paste a valid WhatsApp Channel link (e.g. https://whatsapp.com/channel/0029Va...).');
      return;
    }

    setLoading(true);
    try {
      const res = await authFetch('/api/whatsapp/channel-check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: linkInput.trim() }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        channel?: ChannelCheckResult;
        error?: string;
      };
      if (!res.ok || !data.channel) {
        setResult(null);
        setError(data.error || 'Could not fetch info for that WhatsApp Channel link.');
        return;
      }
      setResult(data.channel);
    } catch {
      setResult(null);
      setError('Network error while checking the channel. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleCopyLink = async () => {
    if (!result?.inviteUrl) return;
    try {
      await navigator.clipboard.writeText(result.inviteUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard unavailable
    }
  };

  const formattedCreated = (() => {
    if (!result?.createdAt) return null;
    try {
      return new Date(result.createdAt).toLocaleDateString(undefined, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      });
    } catch {
      return null;
    }
  })();

  const roleLabel = (() => {
    switch (result?.viewerRole) {
      case 'OWNER':
        return 'Owner';
      case 'ADMIN':
        return 'Admin';
      case 'SUBSCRIBER':
        return 'Follower (Member)';
      case 'GUEST':
        return 'Not following';
      default:
        return result?.source === 'whatsapp_session' ? 'Unknown' : 'Unavailable (public preview)';
    }
  })();

  return (
    <div className="max-w-[920px] w-full min-w-0 mx-auto py-1 sm:py-2 space-y-5">
      <div className="sticky top-[var(--phantom-sticky-top,56px)] lg:top-[var(--phantom-sticky-top-lg,64px)] z-20 w-full max-w-full min-w-0 pt-2 pb-2 bg-[#09090F]/95 backdrop-blur-md border-b border-white/[0.06] flex items-start justify-between gap-2.5">
        <div className="space-y-1 min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 text-[12px] font-medium text-zinc-400 hover:text-[#C4B5FD] transition cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to Settings
          </button>
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="text-[20px] sm:text-[24px] font-semibold tracking-tight text-zinc-100 flex items-center gap-2">
              <Radio className="w-5 h-5 text-[#A78BFA]" />
              Channel Check
            </h2>
            <PageRefChip tab="channel_check" refTag="channel_check_page" label="Link" className="!min-h-[26px] !py-0.5 !px-2 !text-[10px]" />
            <VideoGuideChip placement="channel_check" />
          </div>
          <p className="text-xs sm:text-[13px] text-zinc-400">
            Paste any WhatsApp Channel link to inspect its live info, follower count, verification,
            creator, and admin availability.
          </p>
        </div>
      </div>

      {/* Input Form */}
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="rounded-2xl border border-zinc-800 bg-[#11111A] p-4 sm:p-5 space-y-3"
      >
        <label htmlFor="channel-check-input" className="block text-[12.5px] font-medium text-zinc-300">
          WhatsApp Channel link or invite code
        </label>
        <div className="flex flex-col sm:flex-row gap-2.5">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              id="channel-check-input"
              type="text"
              value={linkInput}
              onChange={(e) => setLinkInput(e.target.value)}
              placeholder="https://whatsapp.com/channel/0029Va..."
              autoComplete="off"
              spellCheck={false}
              className="w-full rounded-xl border border-zinc-800 bg-[#0A0A0F] focus:border-[#8B5CF6] focus:outline-none text-[13.5px] text-zinc-100 placeholder:text-zinc-600 pl-10 pr-3.5 py-2.5 transition"
            />
          </div>
          <button
            type="submit"
            disabled={loading || !linkInput.trim()}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] disabled:opacity-50 disabled:cursor-not-allowed text-white text-[13.5px] font-semibold px-5 py-2.5 transition cursor-pointer shrink-0"
          >
            {loading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Checking...
              </>
            ) : (
              'Check Channel'
            )}
          </button>
        </div>

        <p className="text-[11.5px] text-zinc-500">
          {whatsappConnected
            ? 'Connected — fetches live channel details directly through your WhatsApp session.'
            : 'WhatsApp is disconnected — showing public channel preview details until you reconnect.'}
        </p>

        {error && (
          <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-[12.5px] text-rose-300">
            {error}
          </div>
        )}
      </form>

      {/* Result */}
      {result && (
        <div className="rounded-2xl border border-zinc-800 bg-[#11111A] overflow-hidden">
          {result.source === 'public_web' && result.sessionWarning && (
            <div
              role="status"
              className="px-4 sm:px-6 py-3 bg-amber-500/10 border-b border-amber-500/30 text-[12px] text-amber-200 flex items-start gap-2"
            >
              <Info className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
              <span>
                Live WhatsApp lookup could not complete — showing limited public preview (your role
                and creation date are unavailable here).{' '}
                <span className="text-amber-100/90 font-mono text-[11px]">
                  {result.sessionWarning}
                </span>
              </span>
            </div>
          )}
          <div className="p-4 sm:p-6 flex flex-col sm:flex-row sm:items-start gap-4 border-b border-zinc-800/80">
            {result.pictureUrl ? (
              <img
                src={result.pictureUrl}
                alt={result.name || 'WhatsApp Channel'}
                className="w-16 h-16 sm:w-20 sm:h-20 rounded-2xl object-cover border border-zinc-700/70 shrink-0 bg-zinc-900"
              />
            ) : (
              <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-2xl bg-[#8B5CF6]/15 border border-[#8B5CF6]/30 flex items-center justify-center shrink-0">
                <Radio className="w-7 h-7 text-[#A78BFA]" />
              </div>
            )}

            <div className="flex-1 min-w-0 space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-[18px] sm:text-[20px] font-semibold text-zinc-100 leading-tight break-words">
                  {result.name || 'Unnamed Channel'}
                </h3>
                {result.verification === 'VERIFIED' && (
                  <BadgeCheck className="w-5 h-5 text-sky-400 shrink-0" aria-label="Verified channel" />
                )}
              </div>

              {result.handle && (
                <p className="text-[12.5px] text-[#C4B5FD] font-mono">@{result.handle}</p>
              )}

              {result.description ? (
                <p className="text-[13px] text-zinc-300 leading-relaxed whitespace-pre-wrap break-words">
                  {result.description}
                </p>
              ) : (
                <p className="text-[12.5px] text-zinc-500">No public description provided.</p>
              )}

              <div className="flex flex-wrap items-center gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => void handleCopyLink()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700/80 bg-[#0A0A0F] hover:border-[#8B5CF6]/50 text-zinc-200 text-[12px] font-medium px-3 py-1.5 transition cursor-pointer"
                >
                  {copied ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      Copy Link
                    </>
                  )}
                </button>
                <a
                  href={result.inviteUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700/80 bg-[#0A0A0F] hover:border-[#8B5CF6]/50 text-zinc-200 text-[12px] font-medium px-3 py-1.5 transition"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  Open on WhatsApp
                </a>
              </div>
            </div>
          </div>

          {/* Core Stats */}
          <div className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-zinc-800/80 border-b border-zinc-800/80">
            <div className="p-4">
              <p className="text-[11px] uppercase tracking-wider text-zinc-500 inline-flex items-center gap-1">
                <Users className="w-3 h-3" />
                Followers
              </p>
              <p className="text-[16px] font-semibold text-zinc-100 mt-1 tabular-nums">
                {formatFollowerCount(result.subscribersCount)}
              </p>
            </div>
            <div className="p-4">
              <p className="text-[11px] uppercase tracking-wider text-zinc-500 inline-flex items-center gap-1">
                <BadgeCheck className="w-3 h-3" />
                Verification
              </p>
              <p className="text-[14px] font-semibold text-zinc-100 mt-1">
                {result.verification === 'VERIFIED'
                  ? 'Verified'
                  : result.verification === 'UNVERIFIED'
                  ? 'Not verified'
                  : 'Unavailable'}
              </p>
            </div>
            <div className="p-4">
              <p className="text-[11px] uppercase tracking-wider text-zinc-500 inline-flex items-center gap-1">
                <CalendarClock className="w-3 h-3" />
                Created
              </p>
              <p className="text-[14px] font-semibold text-zinc-100 mt-1">
                {formattedCreated || 'Unavailable'}
              </p>
            </div>
            <div className="p-4">
              <p className="text-[11px] uppercase tracking-wider text-zinc-500 inline-flex items-center gap-1">
                <Shield className="w-3 h-3" />
                Your Role
              </p>
              <p className="text-[14px] font-semibold text-[#C4B5FD] mt-1">
                {roleLabel}
              </p>
            </div>
          </div>

          {/* Creator / Owner & Admins */}
          <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-zinc-800/80">
            <div className="p-4 sm:p-5 space-y-2">
              <div className="flex items-center gap-2 text-[13px] font-semibold text-zinc-200">
                <UserRound className="w-4 h-4 text-[#A78BFA]" />
                Channel Creator / Owner
              </div>
              {result.owner.available ? (
                <div className="space-y-1">
                  <p className="text-[14px] font-semibold text-zinc-100">
                    {result.owner.name || 'Hidden name'}
                  </p>
                  <p className="text-[13px] font-mono text-[#C4B5FD] break-all">
                    {result.owner.phone || 'Phone number protected by WhatsApp'}
                  </p>
                </div>
              ) : (
                <p className="text-[13px] font-medium text-amber-300/90">
                  Hidden by WhatsApp privacy
                </p>
              )}
              <p className="text-[12px] text-zinc-400 leading-relaxed flex items-start gap-1.5">
                <Info className="w-3.5 h-3.5 text-zinc-500 shrink-0 mt-0.5" />
                <span>{result.owner.note}</span>
              </p>
            </div>

            <div className="p-4 sm:p-5 space-y-2">
              <div className="flex items-center gap-2 text-[13px] font-semibold text-zinc-200">
                <Shield className="w-4 h-4 text-sky-400" />
                Channel Admins
              </div>
              {result.admins.count !== null ? (
                <p className="text-[14px] font-semibold text-zinc-100 tabular-nums">
                  {result.admins.count} admin{result.admins.count === 1 ? '' : 's'}
                </p>
              ) : result.viewerRole === 'ADMIN' ? (
                <p className="text-[14px] font-semibold text-emerald-300">
                  You are an admin
                </p>
              ) : (
                <p className="text-[13px] font-medium text-amber-300/90">
                  Hidden by WhatsApp privacy
                </p>
              )}
              <p className="text-[12px] text-zinc-400 leading-relaxed flex items-start gap-1.5">
                <Info className="w-3.5 h-3.5 text-zinc-500 shrink-0 mt-0.5" />
                <span>{result.admins.note}</span>
              </p>
            </div>
          </div>

          <div className="px-4 sm:px-6 py-2.5 bg-[#0A0A0F]/60 border-t border-zinc-800/80 flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-500">
            <span>
              Source:{' '}
              {result.source === 'whatsapp_session'
                ? 'Live WhatsApp session'
                : 'Public WhatsApp web preview'}
            </span>
            {result.state && <span>Status: {result.state}</span>}
          </div>
        </div>
      )}
    </div>
  );
};
