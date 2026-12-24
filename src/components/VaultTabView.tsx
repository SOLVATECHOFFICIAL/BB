import { useEffect, useState } from 'react';
import {
  ChevronDown,
  Download,
  FolderLock,
  Image as ImageIcon,
  Trash2,
  Video,
  Volume2,
} from 'lucide-react';
import { type VivMediaType } from '../utils/vivParser';
import {
  type DecryptedMediaRecord,
  type VivLogEntry,
  formatShortTime,
} from '../types/whatsapp';
import { PageRefChip } from './PageRefChip';
import { VideoGuideChip } from './VideoGuideChip';

interface VaultTabViewProps {
  connected: boolean;
  decryptedMedia: DecryptedMediaRecord[];
  vivLogs: VivLogEntry[];
  onDeleteMedia: (mediaId: string) => void;
  authFetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
}

function formatSizeKb(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  return `${(bytes / 1024).toFixed(0)} KB`;
}

/**
 * Fetches protected /api/whatsapp/media/:id assets with Authorization Bearer header
 * into a temporary revocable blob URL so tokens never appear in DOM URLs or logs.
 */
function useProtectedMediaUrl(
  mediaUrl: string,
  authFetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>
): { src: string | null; failed: boolean } {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;
    setFailed(false);
    setSrc(null);

    void (async () => {
      try {
        const res = await authFetch(mediaUrl, { cache: 'no-store' });
        if (!res.ok) throw new Error('Unable to load media');
        const blob = await res.blob();
        if (!active) return;
        objectUrl = URL.createObjectURL(blob);
        setSrc(objectUrl);
      } catch {
        if (active) setFailed(true);
      }
    })();

    return () => {
      active = false;
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [mediaUrl, authFetch]);

  return { src, failed };
}

function VaultMediaCard({
  item,
  authFetch,
  onDeleteMedia,
}: {
  item: DecryptedMediaRecord;
  authFetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  onDeleteMedia: (mediaId: string) => void;
}) {
  const { src, failed } = useProtectedMediaUrl(item.mediaUrl, authFetch);
  const [imgError, setImgError] = useState(false);

  const renderPreview = (mediaType?: VivMediaType) => {
    if (failed || imgError) {
      return (
        <div className="w-full h-44 rounded-xl bg-[#0E0E15] border border-zinc-800 flex flex-col items-center justify-center gap-1.5 px-4 text-center">
          <ImageIcon className="w-6 h-6 text-[#A78BFA]/70" aria-hidden="true" />
          <span className="text-xs text-zinc-400 truncate max-w-full">
            {item.caption || item.filename || 'Media preview unavailable'}
          </span>
        </div>
      );
    }

    if (!src) {
      return (
        <div className="w-full h-44 rounded-xl bg-[#0E0E15] border border-zinc-800 animate-pulse" />
      );
    }

    if (mediaType === 'image') {
      return (
        <a
          href={src}
          target="_blank"
          rel="noreferrer"
          className="block rounded-xl overflow-hidden bg-[#0A0A0F] border border-zinc-800 hover:border-[#8B5CF6]/45 transition-colors"
        >
          <img
            src={src}
            alt={item.caption || item.filename || 'View-Once image'}
            referrerPolicy="no-referrer"
            onError={() => setImgError(true)}
            className="w-full h-44 object-cover bg-[#0A0A0F]"
          />
        </a>
      );
    }

    if (mediaType === 'video') {
      return (
        <video
          src={src}
          controls
          playsInline
          preload="metadata"
          className="w-full h-44 rounded-xl bg-black object-cover border border-zinc-800"
        />
      );
    }

    return <audio src={src} controls preload="metadata" className="w-full h-10" />;
  };

  return (
    <article className="rounded-2xl phantom-panel hover:border-[#8B5CF6]/40 p-3.5 space-y-3 transition-colors">
      <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
        <span className="inline-flex items-center gap-1.5 font-semibold text-[#A78BFA] capitalize">
          {item.mediaType === 'image' ? (
            <ImageIcon className="w-3.5 h-3.5" aria-hidden="true" />
          ) : item.mediaType === 'video' ? (
            <Video className="w-3.5 h-3.5" aria-hidden="true" />
          ) : (
            <Volume2 className="w-3.5 h-3.5" aria-hidden="true" />
          )}
          {item.mediaType}
        </span>
        <span className="text-zinc-500 tabular-nums">
          {formatShortTime(item.timestamp)} · {formatSizeKb(item.sizeBytes)}
        </span>
      </div>

      {renderPreview(item.mediaType)}

      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-zinc-300 truncate min-w-0">
          {item.chatLabel || item.senderJid}
        </p>
        <div className="flex items-center gap-1.5 shrink-0">
          {src ? (
            <a
              href={src}
              download={item.filename}
              aria-label="Download"
              className="w-10 h-10 inline-flex items-center justify-center rounded-xl bg-[#181824] hover:bg-[#222233] text-[#A78BFA] border border-zinc-700/80 transition-colors"
            >
              <Download className="w-4 h-4" aria-hidden="true" />
            </a>
          ) : (
            <button
              type="button"
              disabled
              aria-label="Download unavailable"
              className="w-10 h-10 inline-flex items-center justify-center rounded-xl bg-[#181824] opacity-45 text-zinc-500 border border-zinc-700/80"
            >
              <Download className="w-4 h-4" aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            aria-label="Remove"
            onClick={() => onDeleteMedia(item.id)}
            className="w-10 h-10 inline-flex items-center justify-center rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 border border-rose-500/25 transition-colors"
          >
            <Trash2 className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      </div>
    </article>
  );
}

export function VaultTabView({
  connected,
  decryptedMedia,
  vivLogs,
  onDeleteMedia,
  authFetch,
}: VaultTabViewProps) {
  const [showLog, setShowLog] = useState(false);

  return (
    <div className="space-y-4 phantom-view-enter">
      {/* Header */}
      <div className="sticky top-[var(--phantom-sticky-top,56px)] lg:top-[var(--phantom-sticky-top-lg,64px)] z-20 w-full max-w-full min-w-0 pt-2 pb-2 bg-[#09090F]/95 backdrop-blur-md border-b border-white/[0.06] flex items-center justify-between gap-2.5">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="text-xl font-semibold tracking-tight text-white">
              View-Once Vault
            </h1>
            <PageRefChip tab="vault" refTag="vault_page" label="Link" className="!min-h-[26px] !py-0.5 !px-2 !text-[10px]" />
            <VideoGuideChip placement="vault" />
          </div>
          <p className="text-xs font-mono text-zinc-400 tabular-nums">
            {decryptedMedia.length} saved · {vivLogs.length} events
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowLog((v) => !v)}
          className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-xl phantom-panel text-zinc-200 hover:border-[#8B5CF6]/45 whitespace-nowrap transition-colors shrink-0"
        >
          {showLog ? 'Hide Log' : 'Event Log'}
          <ChevronDown
            className={`w-3.5 h-3.5 text-[#A78BFA] transition-transform ${showLog ? 'rotate-180' : ''}`}
            aria-hidden="true"
          />
        </button>
      </div>

      {/* Collapsible Event Log */}
      {showLog && (
        <section className="rounded-2xl phantom-panel overflow-hidden">
          <div className="terminal-scroll max-h-60 overflow-y-auto divide-y divide-zinc-800/80">
            {vivLogs.length === 0 ? (
              <p className="px-4 py-8 text-center text-xs text-zinc-500">
                No View-Once events recorded yet.
              </p>
            ) : (
              vivLogs.slice(0, 20).map((entry) => (
                <div key={entry.id} className="px-4 py-3 text-[11px] font-mono space-y-0.5 hover:bg-[#181824]/70">
                  <div className="flex justify-between gap-2">
                    <span
                      className={
                        entry.status === 'decrypted'
                          ? 'text-emerald-400 font-semibold'
                          : entry.status === 'ignored'
                          ? 'text-amber-300'
                          : 'text-rose-400'
                      }
                    >
                      {entry.status === 'decrypted'
                        ? entry.mediaType ?? 'media'
                        : entry.status}
                    </span>
                    <span className="text-zinc-500 tabular-nums shrink-0">
                      {formatShortTime(entry.timestamp)}
                    </span>
                  </div>
                  <p className="text-zinc-400 truncate">{entry.detail}</p>
                </div>
              ))
            )}
          </div>
        </section>
      )}

      {/* Gallery Grid */}
      {decryptedMedia.length === 0 ? (
        <div className="rounded-2xl phantom-panel px-6 py-16 text-center space-y-2.5">
          <span className="w-12 h-12 rounded-2xl bg-[#8B5CF6]/15 border border-[#8B5CF6]/30 flex items-center justify-center mx-auto">
            <FolderLock className="w-6 h-6 text-[#A78BFA]" aria-hidden="true" />
          </span>
          <p className="text-sm font-semibold text-white">
            {connected ? 'No View-Once media saved yet' : 'Pair WhatsApp to save media'}
          </p>
          <p className="text-xs text-zinc-400 max-w-sm mx-auto leading-relaxed">
            Recovered photos, videos, and voice notes triggered by replying &ldquo;open&rdquo; appear here for preview and download.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {decryptedMedia.map((item) => (
            <VaultMediaCard
              key={item.id}
              item={item}
              authFetch={authFetch}
              onDeleteMedia={onDeleteMedia}
            />
          ))}
        </div>
      )}
    </div>
  );
}
