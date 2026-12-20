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
        className="block rounded-lg overflow-hidden bg-[#070A0F]"
      >
        <img
          src={params.mediaUrl}
          alt={params.caption || params.filename || 'View-Once image'}
          className="w-full h-44 object-cover bg-[#070A0F]"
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
        className="w-full h-44 rounded-lg bg-black object-cover"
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
    <div className="space-y-4">
      {/* Compact Header */}
      <div className="flex items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-100">Vault</h1>
          <p className="text-xs font-mono text-slate-400 tabular-nums">
            {decryptedMedia.length} saved · {vivLogs.length} events
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowLog((v) => !v)}
          className="min-h-[34px] inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-xl bg-[#111822] text-slate-300 border border-slate-800 hover:border-slate-600 whitespace-nowrap"
        >
          {showLog ? 'Hide Log' : 'Event Log'}
          <ChevronDown
            className={`w-3.5 h-3.5 transition-transform ${showLog ? 'rotate-180' : ''}`}
            aria-hidden="true"
          />
        </button>
      </div>

      {/* Collapsible Diagnostic Log (hidden by default for clean gallery) */}
      {showLog && (
        <section className="rounded-xl bg-[#111822] border border-slate-800/90 overflow-hidden">
          <div className="terminal-scroll max-h-56 overflow-y-auto divide-y divide-slate-800/70">
            {vivLogs.length === 0 ? (
              <p className="px-4 py-6 text-center text-xs text-slate-500">No events yet.</p>
            ) : (
              vivLogs.slice(0, 20).map((entry) => (
                <div key={entry.id} className="px-4 py-2.5 text-[11px] font-mono space-y-0.5">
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
        <div className="rounded-2xl bg-[#111822] border border-slate-800/90 px-5 py-14 text-center space-y-2">
          <FolderLock className="w-7 h-7 text-slate-500 mx-auto" aria-hidden="true" />
          <p className="text-sm font-medium text-slate-200">
            {connected ? 'No View-Once media saved yet' : 'Pair WhatsApp to save media'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {decryptedMedia.map((item) => (
            <article
              key={item.id}
              className="rounded-xl bg-[#111822] border border-slate-800/90 p-3 space-y-2.5"
            >
              <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                <span className="inline-flex items-center gap-1 font-semibold text-emerald-400 capitalize">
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
                    className="w-8 h-8 inline-flex items-center justify-center rounded-lg bg-[#17212E] text-emerald-400 border border-slate-700/80"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  </a>
                  <button
                    type="button"
                    aria-label="Remove"
                    onClick={() => onDeleteMedia(item.id)}
                    className="w-8 h-8 inline-flex items-center justify-center rounded-lg bg-rose-500/10 text-rose-300 border border-rose-500/20"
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
