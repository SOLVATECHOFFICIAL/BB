import { useState } from 'react';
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

interface VaultTabViewProps {
  connected: boolean;
  decryptedMedia: DecryptedMediaRecord[];
  vivLogs: VivLogEntry[];
  onDeleteMedia: (mediaId: string) => void;
}

function formatSizeKb(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  return `${(bytes / 1024).toFixed(0)} KB`;
}

function renderMediaPreview(params: {
  mediaType?: VivMediaType;
  mediaUrl: string;
  filename?: string;
  caption?: string;
}) {
  if (params.mediaType === 'image') {
    return (
      <a
        href={params.mediaUrl}
        target="_blank"
        rel="noreferrer"
        className="block rounded-xl overflow-hidden bg-[#05070A] border border-slate-800/70"
      >
        <img
          src={params.mediaUrl}
          alt={params.caption || params.filename || 'View-Once image'}
          referrerPolicy="no-referrer"
          className="w-full h-44 object-cover bg-[#05070A]"
        />
      </a>
    );
  }
  if (params.mediaType === 'video') {
    return (
      <video
        src={params.mediaUrl}
        controls
        playsInline
        preload="metadata"
        className="w-full h-44 rounded-xl bg-black object-cover border border-slate-800/70"
      />
    );
  }
  return <audio src={params.mediaUrl} controls preload="metadata" className="w-full h-10" />;
}

export function VaultTabView({
  connected,
  decryptedMedia,
  vivLogs,
  onDeleteMedia,
}: VaultTabViewProps) {
  const [showLog, setShowLog] = useState(false);

  return (
    <div className="space-y-4 phantom-view-enter">
      {/* Header */}
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-100">
            View-Once Vault
          </h1>
          <p className="text-xs font-mono text-slate-400 tabular-nums">
            {decryptedMedia.length} saved · {vivLogs.length} events
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowLog((v) => !v)}
          className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-xl phantom-panel text-slate-200 hover:border-emerald-500/35 whitespace-nowrap"
        >
          {showLog ? 'Hide Log' : 'Event Log'}
          <ChevronDown
            className={`w-3.5 h-3.5 text-emerald-400 transition-transform ${showLog ? 'rotate-180' : ''}`}
            aria-hidden="true"
          />
        </button>
      </div>

      {/* Collapsible Event Log */}
      {showLog && (
        <section className="rounded-2xl phantom-panel overflow-hidden">
          <div className="terminal-scroll max-h-60 overflow-y-auto divide-y divide-slate-800/75">
            {vivLogs.length === 0 ? (
              <p className="px-4 py-8 text-center text-xs text-slate-500">
                No View-Once events recorded yet.
              </p>
            ) : (
              vivLogs.slice(0, 20).map((entry) => (
                <div key={entry.id} className="px-4 py-3 text-[11px] font-mono space-y-0.5 hover:bg-[#111822]/60">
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
                    <span className="text-slate-500 tabular-nums shrink-0">
                      {formatShortTime(entry.timestamp)}
                    </span>
                  </div>
                  <p className="text-slate-400 truncate">{entry.detail}</p>
                </div>
              ))
            )}
          </div>
        </section>
      )}

      {/* Gallery Grid */}
      {decryptedMedia.length === 0 ? (
        <div className="rounded-2xl phantom-panel px-6 py-16 text-center space-y-2.5">
          <span className="w-12 h-12 rounded-2xl bg-emerald-500/10 border border-emerald-500/25 flex items-center justify-center mx-auto">
            <FolderLock className="w-6 h-6 text-emerald-400" aria-hidden="true" />
          </span>
          <p className="text-sm font-semibold text-slate-100">
            {connected ? 'No View-Once media saved yet' : 'Pair WhatsApp to save media'}
          </p>
          <p className="text-xs text-slate-400 max-w-sm mx-auto leading-relaxed">
            Recovered photos, videos, and voice notes triggered with open / .vv commands appear here for preview and download.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {decryptedMedia.map((item) => (
            <article
              key={item.id}
              className="rounded-2xl phantom-panel hover:border-emerald-500/35 p-3.5 space-y-3 transition-colors"
            >
              <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-400 capitalize">
                  {item.mediaType === 'image' ? (
                    <ImageIcon className="w-3.5 h-3.5" aria-hidden="true" />
                  ) : item.mediaType === 'video' ? (
                    <Video className="w-3.5 h-3.5" aria-hidden="true" />
                  ) : (
                    <Volume2 className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  {item.mediaType}
                </span>
                <span className="text-slate-500 tabular-nums">
                  {formatShortTime(item.timestamp)} · {formatSizeKb(item.sizeBytes)}
                </span>
              </div>

              {renderMediaPreview({
                mediaType: item.mediaType,
                mediaUrl: item.mediaUrl,
                filename: item.filename,
                caption: item.caption,
              })}

              <div className="flex items-center justify-between gap-2">
                <p className="text-xs text-slate-300 truncate min-w-0">
                  {item.chatLabel || item.senderJid}
                </p>
                <div className="flex items-center gap-1.5 shrink-0">
                  <a
                    href={item.mediaUrl}
                    download={item.filename}
                    aria-label="Download"
                    className="w-9 h-9 inline-flex items-center justify-center rounded-xl bg-[#10161E] hover:bg-[#17212E] text-emerald-400 border border-slate-700/80 transition-colors"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  </a>
                  <button
                    type="button"
                    aria-label="Remove"
                    onClick={() => onDeleteMedia(item.id)}
                    className="w-9 h-9 inline-flex items-center justify-center rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 border border-rose-500/25 transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
