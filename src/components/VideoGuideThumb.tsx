import React, { useEffect, useState } from 'react';
import {
  BellRing,
  CalendarClock,
  CreditCard,
  Eye,
  Globe,
  KeyRound,
  Link2,
  Lock,
  MailCheck,
  Megaphone,
  MessageSquareReply,
  Play,
  PlaySquare,
  Radio,
  Settings,
  ShieldCheck,
  Sparkles,
  Sticker,
  Terminal,
  UserPlus,
  Users,
  Volume2,
} from 'lucide-react';
import {
  buildYouTubeThumbnailUrl,
  type VideoGuideEntry,
  type VideoGuideIconKey,
} from '../utils/videoGuides';

function GuideTopicIcon({
  icon,
  className,
}: {
  icon: VideoGuideIconKey;
  className?: string;
}) {
  switch (icon) {
    case 'user_plus':
      return <UserPlus className={className} />;
    case 'mail_check':
      return <MailCheck className={className} />;
    case 'link':
      return <Link2 className={className} />;
    case 'bell_ring':
      return <BellRing className={className} />;
    case 'credit_card':
      return <CreditCard className={className} />;
    case 'key':
      return <KeyRound className={className} />;
    case 'terminal':
      return <Terminal className={className} />;
    case 'eye':
      return <Eye className={className} />;
    case 'megaphone':
      return <Megaphone className={className} />;
    case 'sticker':
      return <Sticker className={className} />;
    case 'calendar':
      return <CalendarClock className={className} />;
    case 'sparkles':
      return <Sparkles className={className} />;
    case 'shield':
      return <ShieldCheck className={className} />;
    case 'reply':
      return <MessageSquareReply className={className} />;
    case 'globe':
      return <Globe className={className} />;
    case 'users':
      return <Users className={className} />;
    case 'radio':
      return <Radio className={className} />;
    case 'settings':
      return <Settings className={className} />;
    case 'lock':
      return <Lock className={className} />;
    case 'play_square':
      return <PlaySquare className={className} />;
    case 'volume':
    default:
      return <Volume2 className={className} />;
  }
}

interface VideoGuideThumbProps {
  guide: VideoGuideEntry;
  showPlayOverlay?: boolean;
  compact?: boolean;
  aspectClassName?: string;
  className?: string;
}

export const VideoGuideThumb: React.FC<VideoGuideThumbProps> = ({
  guide,
  showPlayOverlay = true,
  compact = false,
  aspectClassName = 'aspect-video',
  className = '',
}) => {
  const [customImgFailed, setCustomImgFailed] = useState(false);
  const [ytImgFailed, setYtImgFailed] = useState(false);
  const customThumb = guide.customThumbnailUrl ? guide.customThumbnailUrl.trim() : null;
  const ytThumb = guide.youtubeId ? buildYouTubeThumbnailUrl(guide.youtubeId) : null;

  useEffect(() => {
    setCustomImgFailed(false);
  }, [customThumb]);

  useEffect(() => {
    setYtImgFailed(false);
  }, [ytThumb]);

  const activeThumb =
    customThumb && !customImgFailed
      ? { src: customThumb, isCustom: true }
      : ytThumb && !ytImgFailed
      ? { src: ytThumb, isCustom: false }
      : null;

  return (
    <div
      className={`relative ${aspectClassName} w-full overflow-hidden bg-[#0D0D16] ${className}`}
    >
      {activeThumb ? (
        <img
          src={activeThumb.src}
          alt={guide.title}
          loading="lazy"
          onError={() => {
            if (activeThumb.isCustom) setCustomImgFailed(true);
            else setYtImgFailed(true);
          }}
          className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
        />
      ) : (
        <div
          className="relative h-full w-full flex flex-col items-center justify-center p-4 text-center overflow-hidden"
          style={{
            background: `linear-gradient(135deg, ${guide.accentFrom}2e 0%, #0F0F1A 52%, ${guide.accentTo}2b 100%)`,
          }}
        >
          {/* Subtle decorative grid */}
          <svg
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 h-full w-full opacity-[0.14]"
            xmlns="http://www.w3.org/2000/svg"
          >
            <defs>
              <pattern
                id={`vg-grid-${guide.id}`}
                width="24"
                height="24"
                patternUnits="userSpaceOnUse"
              >
                <path
                  d="M 24 0 L 0 0 0 24"
                  fill="none"
                  stroke="white"
                  strokeWidth="0.6"
                />
              </pattern>
            </defs>
            <rect width="100%" height="100%" fill={`url(#vg-grid-${guide.id})`} />
          </svg>

          {/* Soft glow orbs */}
          <span
            aria-hidden="true"
            className="pointer-events-none absolute -top-8 -left-8 h-28 w-28 rounded-full blur-2xl opacity-45"
            style={{ backgroundColor: guide.accentFrom }}
          />
          <span
            aria-hidden="true"
            className="pointer-events-none absolute -bottom-8 -right-8 h-28 w-28 rounded-full blur-2xl opacity-40"
            style={{ backgroundColor: guide.accentTo }}
          />

          <div
            className={`relative z-10 flex items-center justify-center rounded-2xl border border-white/15 bg-black/35 backdrop-blur-sm shadow-lg ${
              compact ? 'w-10 h-10 mb-1.5' : 'w-14 h-14 mb-2.5'
            }`}
          >
            <GuideTopicIcon
              icon={guide.icon}
              className={compact ? 'w-5 h-5 text-white' : 'w-7 h-7 text-white'}
            />
          </div>

          {!compact && (
            <p className="relative z-10 text-xs font-semibold text-zinc-100/95 line-clamp-2 max-w-[85%] leading-snug">
              {guide.shortTitle}
            </p>
          )}
        </div>
      )}

      {/* Subtle dark vignette for crisp badges */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/65 via-transparent to-black/25"
      />

      {/* Top-left slot number */}
      <div className="absolute top-2 left-2 flex items-center gap-1">
        <span className="rounded-md bg-black/65 border border-white/10 px-1.5 py-0.5 text-[10px] font-mono font-semibold text-zinc-200 backdrop-blur-sm">
          #{String(guide.order).padStart(2, '0')}
        </span>
        {guide.isCustom && (
          <span className="rounded-md bg-[#06B6D4]/25 border border-[#22D3EE]/40 px-1.5 py-0.5 text-[9px] font-mono font-semibold uppercase text-cyan-100 backdrop-blur-sm">
            Custom
          </span>
        )}
      </div>

      {/* Top-right status badge */}
      {!guide.youtubeId ? (
        <span className="absolute top-2 right-2 rounded-md bg-amber-500/20 border border-amber-400/35 px-2 py-0.5 text-[10px] font-semibold text-amber-200 backdrop-blur-sm">
          No video yet
        </span>
      ) : guide.isShort ? (
        <span className="absolute top-2 right-2 rounded-md bg-[#8B5CF6]/30 border border-[#A78BFA]/45 px-1.5 py-0.5 text-[10px] font-mono font-semibold text-violet-100 backdrop-blur-sm">
          9:16 Short
        </span>
      ) : null}

      {/* Duration badge */}
      {guide.durationHint && (
        <span className="absolute bottom-2 right-2 rounded-md bg-black/75 border border-white/10 px-1.5 py-0.5 text-[10px] font-mono font-semibold text-zinc-100 tabular-nums">
          ~{guide.durationHint}
        </span>
      )}

      {/* Center play icon for linked videos */}
      {showPlayOverlay && guide.youtubeId && (
        <span
          aria-hidden="true"
          className="absolute inset-0 flex items-center justify-center"
        >
          <span className="flex h-12 w-12 items-center justify-center rounded-full bg-[#8B5CF6]/90 text-white shadow-[0_0_24px_rgba(139,92,246,0.65)] ring-2 ring-white/20 transition-transform duration-200 group-hover:scale-110">
            <Play className="h-5 w-5 fill-current translate-x-[1px]" />
          </span>
        </span>
      )}
    </div>
  );
};
