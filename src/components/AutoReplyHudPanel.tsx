import { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Eye,
  Globe,
  Lock,
  Share2,
  Undo2,
  X,
} from 'lucide-react';
import type { AutoReplyRule } from '../utils/autoReply';
import {
  buildHudShareMessage,
  normalizeHudCode,
  type AutoReplyHudPreview,
  type AutoReplyHudSnapshot,
  type HudImportMode,
} from '../utils/autoReplyHud';
import { ModalPortal } from './ModalPortal';

interface AutoReplyHudPanelProps {
  hud: AutoReplyHudSnapshot | null;
  loading: boolean;
  existingRuleCount: number;
  pendingHudCode?: string | null;
  onClearPendingHudCode?: () => void;
  apiFetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  onVisibilityChanged: (nextHud: AutoReplyHudSnapshot) => void;
  onImportComplete: (payload: {
    hud: AutoReplyHudSnapshot;
    enabled: boolean;
    rules: AutoReplyRule[];
    importedCount: number;
    mode: HudImportMode;
  }) => void;
  canUndoImport: boolean;
  onUndoLastImport: () => void;
}

export function AutoReplyHudPanel({
  hud,
  loading,
  existingRuleCount,
  pendingHudCode,
  onClearPendingHudCode,
  apiFetch,
  onVisibilityChanged,
  onImportComplete,
  canUndoImport,
  onUndoLastImport,
}: AutoReplyHudPanelProps) {
  const [importInput, setImportInput] = useState('');
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [preview, setPreview] = useState<AutoReplyHudPreview | null>(null);
  const [redeeming, setRedeeming] = useState(false);
  const [copiedKey, setCopiedKey] = useState<'code' | 'message' | null>(null);
  const [togglingVisibility, setTogglingVisibility] = useState(false);

  const activeVersion =
    hud?.activeSlot === 'previous' && hud.previous ? hud.previous : hud?.current ?? null;
  const activeCode = activeVersion?.code ?? '';
  const isPrivate = hud?.visibility === 'private';

  const copyText = async (text: string, key: 'code' | 'message') => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const el = document.createElement('textarea');
        el.value = text;
        document.body.appendChild(el);
        el.select();
        document.execCommand('copy');
        el.remove();
      }
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  const openPreviewForCode = useCallback(
    async (rawCode: string) => {
      const clean = normalizeHudCode(rawCode);
      if (!clean) {
        setPreviewError('Enter a valid HUD code.');
        return;
      }
      setPreviewError(null);
      setPreviewLoading(true);
      try {
        const res = await apiFetch(
          `/api/whatsapp/auto-reply/hud/preview/${encodeURIComponent(clean)}`
        );
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setPreviewError(data.error || 'Could not find that HUD code.');
          return;
        }
        setPreview(data.preview as AutoReplyHudPreview);
      } catch {
        setPreviewError('Network error while checking HUD code.');
      } finally {
        setPreviewLoading(false);
      }
    },
    [apiFetch]
  );

  // Auto-open preview modal when opened via a shared HUD deep link (`/?tab=autoreply&hud=CODE`)
  useEffect(() => {
    const clean = normalizeHudCode(pendingHudCode ?? '');
    if (!clean) return;
    setImportInput(clean);
    void openPreviewForCode(clean);
    onClearPendingHudCode?.();
  }, [pendingHudCode, openPreviewForCode, onClearPendingHudCode]);

  const handleToggleVisibility = async () => {
    if (togglingVisibility) return;
    const nextVis = isPrivate ? 'public' : 'private';
    setTogglingVisibility(true);
    try {
      const res = await apiFetch('/api/whatsapp/auto-reply/hud/visibility', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ visibility: nextVis }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.hud) {
        onVisibilityChanged(data.hud as AutoReplyHudSnapshot);
      }
    } finally {
      setTogglingVisibility(false);
    }
  };

  const handleConfirmImport = async (mode: HudImportMode) => {
    if (!preview || redeeming) return;
    setRedeeming(true);
    setPreviewError(null);
    try {
      const res = await apiFetch('/api/whatsapp/auto-reply/hud/redeem', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: preview.code, mode }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setPreviewError(data.error || 'Failed to import HUD code.');
        return;
      }
      onImportComplete({
        hud: data.hud as AutoReplyHudSnapshot,
        enabled: Boolean(data.state?.autoReplyConfig?.enabled ?? preview.enabled),
        rules: (data.state?.autoReplyConfig?.rules ?? preview.rules) as AutoReplyRule[],
        importedCount: Number(data.importedCount ?? preview.ruleCount),
        mode,
      });
      setPreview(null);
      setImportInput('');
    } catch {
      setPreviewError('Network error while importing HUD.');
    } finally {
      setRedeeming(false);
    }
  };

  return (
    <div className="rounded-2xl bg-[#12121A] border border-white/[0.08] p-4 space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-xs font-semibold text-zinc-100">Auto-Reply HUD Share Code</p>
          <p className="text-[11px] text-zinc-400">
            Saves your 2 latest versions only. Redeeming someone&apos;s HUD always gives you a new unique code.
          </p>
        </div>

        <button
          type="button"
          disabled={togglingVisibility || loading}
          onClick={() => void handleToggleVisibility()}
          className={`inline-flex items-center gap-1.5 min-h-[34px] px-3 py-1.5 rounded-xl text-[11px] font-semibold border transition-colors ${
            isPrivate
              ? 'bg-amber-500/15 border-amber-500/40 text-amber-200 hover:bg-amber-500/20'
              : 'bg-emerald-500/15 border-emerald-500/40 text-emerald-200 hover:bg-emerald-500/20'
          }`}
        >
          {isPrivate ? (
            <>
              <Lock className="w-3.5 h-3.5" aria-hidden="true" />
              Private
            </>
          ) : (
            <>
              <Globe className="w-3.5 h-3.5" aria-hidden="true" />
              Public
            </>
          )}
        </button>
      </div>

      {/* Active & Previous Code Display */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <div className="rounded-xl bg-[#0D0D14] border border-white/[0.07] p-3 flex flex-wrap items-center justify-between gap-2 min-w-0">
          <div className="min-w-0 flex-1">
            <p className="text-[10px] font-mono uppercase tracking-wider text-zinc-500">
              {hud?.activeSlot === 'previous' ? 'Active (Reverted Key)' : 'Your HUD Code'}
            </p>
            <p className="text-sm font-mono font-bold tracking-widest text-[#C4B5FD] truncate">
              {activeCode || 'Not saved yet'}
            </p>
          </div>
          {activeCode && (
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => void copyText(activeCode, 'code')}
                className="inline-flex items-center gap-1 min-h-[32px] px-2.5 py-1 rounded-lg bg-[#1A1A26] hover:bg-[#232334] border border-white/[0.08] text-[11px] font-medium text-zinc-200"
              >
                {copiedKey === 'code' ? (
                  <Check className="w-3 h-3 text-emerald-400" aria-hidden="true" />
                ) : (
                  <Copy className="w-3 h-3" aria-hidden="true" />
                )}
                {copiedKey === 'code' ? 'Copied' : 'Copy'}
              </button>
              <button
                type="button"
                onClick={() =>
                  void copyText(
                    buildHudShareMessage({
                      code: activeCode,
                      ruleCount: activeVersion?.rules.length ?? 0,
                    }),
                    'message'
                  )
                }
                className="inline-flex items-center gap-1 min-h-[32px] px-2.5 py-1 rounded-lg bg-[#8B5CF6]/20 hover:bg-[#8B5CF6]/30 border border-[#8B5CF6]/40 text-[11px] font-medium text-[#DDD6FE]"
              >
                {copiedKey === 'message' ? (
                  <Check className="w-3 h-3 text-emerald-300" aria-hidden="true" />
                ) : (
                  <Share2 className="w-3 h-3" aria-hidden="true" />
                )}
                {copiedKey === 'message' ? 'Copied' : 'Share'}
              </button>
            </div>
          )}
        </div>

        {/* Import HUD Code */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void openPreviewForCode(importInput);
          }}
          className="rounded-xl bg-[#0D0D14] border border-white/[0.07] p-2.5 flex items-center gap-2"
        >
          <input
            type="text"
            value={importInput}
            onChange={(e) => setImportInput(e.target.value.toUpperCase())}
            placeholder="Paste HUD code..."
            maxLength={12}
            className="flex-1 min-w-0 min-h-[34px] px-2.5 rounded-lg bg-[#161622] border border-white/[0.08] text-xs font-mono text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-[#8B5CF6]/60"
          />
          <button
            type="submit"
            disabled={previewLoading || !importInput.trim()}
            className="inline-flex items-center gap-1.5 min-h-[34px] px-3 rounded-lg bg-[#8B5CF6] hover:bg-[#7C3AED] disabled:opacity-50 text-xs font-semibold text-white shrink-0"
          >
            <Eye className="w-3.5 h-3.5" aria-hidden="true" />
            {previewLoading ? 'Checking...' : 'Preview'}
          </button>
        </form>
      </div>

      {previewError && !preview && (
        <p className="text-[11px] text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-xl px-3 py-2">
          {previewError}
        </p>
      )}

      {canUndoImport && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-amber-500/10 border border-amber-500/25 px-3 py-2">
          <span className="text-[11px] text-amber-200 min-w-0 flex-1">
            Imported a HUD setup — want to go back?
          </span>
          <button
            type="button"
            onClick={onUndoLastImport}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-[11px] font-semibold text-amber-100"
          >
            <Undo2 className="w-3 h-3" aria-hidden="true" />
            Undo Last Import
          </button>
        </div>
      )}

      {/* Preview / Import Modal */}
      {preview && (
        <ModalPortal>
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm">
            <div className="w-full max-w-[min(28rem,calc(100vw-1.5rem))] rounded-2xl bg-[#12121A] border border-white/[0.12] shadow-2xl overflow-hidden">
              <div className="flex items-center justify-between px-4 py-3 border-b border-white/[0.08]">
                <div>
                  <h3 className="text-sm font-semibold text-zinc-100">
                    Preview HUD · <span className="font-mono text-[#C4B5FD]">{preview.code}</span>
                  </h3>
                  <p className="text-[11px] text-zinc-400">
                    {preview.ruleCount} rule{preview.ruleCount === 1 ? '' : 's'} · You will get your own unique HUD code after importing.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setPreview(null)}
                  className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-white/5"
                  aria-label="Close preview"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="max-h-60 overflow-y-auto p-4 space-y-2">
                {preview.rules.length === 0 ? (
                  <p className="text-xs text-zinc-400 text-center py-4">No rules inside this HUD.</p>
                ) : (
                  preview.rules.slice(0, 30).map((rule, idx) => (
                    <div
                      key={`${rule.id}_${idx}`}
                      className="rounded-xl bg-[#0D0D14] border border-white/[0.07] px-3 py-2 space-y-0.5"
                    >
                      <p className="text-xs font-medium text-zinc-100 break-words">
                        Trigger: <span className="text-[#C4B5FD]">{rule.trigger}</span>
                      </p>
                      <p className="text-[11px] text-zinc-400 line-clamp-2 break-words">{rule.reply}</p>
                    </div>
                  ))
                )}
              </div>

              {previewError && (
                <p className="mx-4 mb-2 text-[11px] text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-lg px-3 py-2">
                  {previewError}
                </p>
              )}

              <div className="p-4 pt-2 border-t border-white/[0.08] flex flex-col sm:flex-row gap-2">
                {existingRuleCount > 0 ? (
                  <>
                    <button
                      type="button"
                      disabled={redeeming}
                      onClick={() => void handleConfirmImport('merge')}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 min-h-[42px] px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-semibold text-white"
                    >
                      <Download className="w-3.5 h-3.5" aria-hidden="true" />
                      {redeeming ? 'Importing...' : 'Add / Merge Rules'}
                    </button>
                    <button
                      type="button"
                      disabled={redeeming}
                      onClick={() => void handleConfirmImport('replace')}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 min-h-[42px] px-3 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] disabled:opacity-50 text-xs font-semibold text-white"
                    >
                      Replace All ({existingRuleCount})
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    disabled={redeeming}
                    onClick={() => void handleConfirmImport('replace')}
                    className="w-full inline-flex items-center justify-center gap-1.5 min-h-[42px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-semibold text-white"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    {redeeming ? 'Importing...' : `Import Full HUD (${preview.ruleCount} Rules)`}
                  </button>
                )}
              </div>
            </div>
          </div>
        </ModalPortal>
      )}
    </div>
  );
}
