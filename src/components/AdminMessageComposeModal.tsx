import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  BookmarkPlus,
  Check,
  Link2,
  Loader2,
  MessageCircle,
  Search,
  Send,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { ModalPortal } from './ModalPortal';
import {
  APP_DEEP_LINKS,
  BUILT_IN_ADMIN_TEMPLATES,
  TEMPLATE_CATEGORIES,
  TEMPLATE_LINK_KEYS,
  composeMessageWithLink,
  getToneBadgeClasses,
  resolveAppLinkUrl,
  resolveBaseSiteUrl,
  stripTrailingAutoLink,
  type AdminMessageTemplate,
  type GeneratedTemplateDraft,
  type TemplateCategoryId,
  type TemplateLinkKey,
} from '../utils/adminMessageTemplates';

const LOCAL_SAVED_TEMPLATES_KEY_PREFIX = 'phantom_admin_saved_templates_v1_';

interface RecipientSummary {
  uid: string;
  fullName: string;
  email: string;
  phoneNumberNormalized: string;
}

interface GeneratedDraftWithUrl extends GeneratedTemplateDraft {
  linkUrl: string;
  linkLabel: string;
}

interface AdminMessageComposeModalProps {
  recipients: RecipientSummary[];
  message: string;
  onMessageChange: (value: string) => void;
  adminBotConnected: boolean | null;
  sending: boolean;
  error: string | null;
  onClose: () => void;
  onSend: () => void;
  authFetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  currentUid?: string;
}

const AI_PROMPT_SUGGESTIONS = [
  'Active license but WhatsApp not connected yet',
  'New Easter update for everyone with wishes',
  'Unverified email — unlock 30-min free trial',
  'Give me 2 templates for expired users to renew',
  'Phone died reassurance: bot auto-reconnects',
  'Maintenance update heads-up for all users',
];

function readLocalSavedTemplates(uid?: string): AdminMessageTemplate[] {
  try {
    const raw = localStorage.getItem(`${LOCAL_SAVED_TEMPLATES_KEY_PREFIX}${uid || 'default'}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as AdminMessageTemplate[]) : [];
  } catch {
    return [];
  }
}

function writeLocalSavedTemplates(uid: string | undefined, items: AdminMessageTemplate[]): void {
  try {
    localStorage.setItem(
      `${LOCAL_SAVED_TEMPLATES_KEY_PREFIX}${uid || 'default'}`,
      JSON.stringify(items)
    );
  } catch {
    // Ignore storage issues
  }
}

export function AdminMessageComposeModal({
  recipients,
  message,
  onMessageChange,
  adminBotConnected,
  sending,
  error,
  onClose,
  onSend,
  authFetch,
  currentUid,
}: AdminMessageComposeModalProps) {
  const [selectedCategory, setSelectedCategory] = useState<TemplateCategoryId>('active_not_connected');
  const [templateSearch, setTemplateSearch] = useState('');
  const [selectedLinkKey, setSelectedLinkKey] = useState<TemplateLinkKey>('pair');
  const [activeTemplateId, setActiveTemplateId] = useState<string | null>(null);
  const [publicSiteUrl, setPublicSiteUrl] = useState<string>(() => resolveBaseSiteUrl());

  // Custom saved templates state
  const [savedTemplates, setSavedTemplates] = useState<AdminMessageTemplate[]>(() =>
    readLocalSavedTemplates(currentUid)
  );
  const [deletingTemplateId, setDeletingTemplateId] = useState<string | null>(null);

  // AI Generator state
  const [showAiGenerator, setShowAiGenerator] = useState(false);
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiGenerating, setAiGenerating] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiDrafts, setAiDrafts] = useState<GeneratedDraftWithUrl[]>([]);
  const [savingDraftIdx, setSavingDraftIdx] = useState<number | null>(null);
  const [savedDraftIndices, setSavedDraftIndices] = useState<Set<number>>(new Set());

  // Save current composed message as custom template
  const [showSaveCurrent, setShowSaveCurrent] = useState(false);
  const [saveCurrentTitle, setSaveCurrentTitle] = useState('');
  const [savingCurrent, setSavingCurrent] = useState(false);
  const [templateNotice, setTemplateNotice] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const res = await authFetch('/api/admin/message-templates', { cache: 'no-store' });
        if (!res.ok || !active) return;
        const data = (await res.json()) as {
          templates?: AdminMessageTemplate[];
          publicSiteUrl?: string;
        };
        if (!active) return;
        if (typeof data.publicSiteUrl === 'string' && /^https?:\/\//i.test(data.publicSiteUrl)) {
          setPublicSiteUrl(data.publicSiteUrl.replace(/\/+$/, ''));
        }
        if (Array.isArray(data.templates)) {
          setSavedTemplates(data.templates);
          writeLocalSavedTemplates(currentUid, data.templates);
        }
      } catch {
        // Keep local cached templates if offline
      }
    })();
    return () => {
      active = false;
    };
  }, [authFetch, currentUid]);

  const effectiveBaseUrl = useMemo(
    () => resolveBaseSiteUrl(publicSiteUrl),
    [publicSiteUrl]
  );

  const visibleTemplates = useMemo(() => {
    const q = templateSearch.trim().toLowerCase();
    const pool: AdminMessageTemplate[] = q
      ? [...savedTemplates, ...BUILT_IN_ADMIN_TEMPLATES]
      : selectedCategory === 'saved'
      ? savedTemplates
      : BUILT_IN_ADMIN_TEMPLATES.filter((t) => t.category === selectedCategory);

    if (!q) return pool;
    return pool.filter((t) => {
      const linkLabel = APP_DEEP_LINKS[t.linkKey]?.label.toLowerCase() ?? '';
      return (
        t.title.toLowerCase().includes(q) ||
        t.body.toLowerCase().includes(q) ||
        t.category.toLowerCase().includes(q) ||
        linkLabel.includes(q)
      );
    });
  }, [savedTemplates, selectedCategory, templateSearch]);

  const flashNotice = useCallback((text: string) => {
    setTemplateNotice(text);
    window.setTimeout(() => {
      setTemplateNotice((prev) => (prev === text ? null : prev));
    }, 3200);
  }, []);

  const applyTemplate = useCallback(
    (tpl: AdminMessageTemplate) => {
      setActiveTemplateId(tpl.id);
      setSelectedLinkKey(tpl.linkKey);
      onMessageChange(composeMessageWithLink(tpl.body, tpl.linkKey, effectiveBaseUrl));
    },
    [effectiveBaseUrl, onMessageChange]
  );

  const handleLinkKeyChange = useCallback(
    (nextKey: TemplateLinkKey) => {
      setSelectedLinkKey(nextKey);
      if (message.trim()) {
        onMessageChange(composeMessageWithLink(message, nextKey, effectiveBaseUrl));
      }
    },
    [effectiveBaseUrl, message, onMessageChange]
  );

  const handleGenerateWithAi = async () => {
    const prompt = aiPrompt.trim();
    if (prompt.length < 3) {
      setAiError('Describe the message template you want first.');
      return;
    }
    setAiGenerating(true);
    setAiError(null);
    setSavedDraftIndices(new Set());
    try {
      const res = await authFetch('/api/admin/message-templates/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt,
          baseUrl: effectiveBaseUrl,
        }),
      });
      const data = (await res.json()) as {
        templates?: GeneratedDraftWithUrl[];
        error?: string;
      };
      if (!res.ok) {
        setAiError(data.error || 'Could not generate template right now.');
        return;
      }
      const list = Array.isArray(data.templates) ? data.templates : [];
      if (list.length === 0) {
        setAiError('AI did not return any templates. Try being a bit more specific.');
        return;
      }
      setAiDrafts(list);
    } catch {
      setAiError('Network error while generating templates. Please try again.');
    } finally {
      setAiGenerating(false);
    }
  };

  const persistNewCustomTemplate = useCallback(
    async (payload: {
      title: string;
      body: string;
      category: AdminMessageTemplate['category'];
      tone: AdminMessageTemplate['tone'];
      linkKey: TemplateLinkKey;
      linkReason?: string;
    }): Promise<AdminMessageTemplate | null> => {
      const cleanBody = stripTrailingAutoLink(payload.body).trim();
      const res = await authFetch('/api/admin/message-templates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...payload,
          body: cleanBody,
        }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error || 'Failed to save template.');
      }
      const data = (await res.json()) as { template: AdminMessageTemplate };
      setSavedTemplates((prev) => {
        const next = [data.template, ...prev.filter((t) => t.id !== data.template.id)];
        writeLocalSavedTemplates(currentUid, next);
        return next;
      });
      return data.template;
    },
    [authFetch, currentUid]
  );

  const handleSaveAiDraft = async (draft: GeneratedDraftWithUrl, idx: number) => {
    setSavingDraftIdx(idx);
    setAiError(null);
    try {
      const saved = await persistNewCustomTemplate({
        title: draft.title,
        body: draft.body,
        category: draft.category,
        tone: draft.tone,
        linkKey: draft.linkKey,
        linkReason: draft.linkReason,
      });
      if (saved) {
        setSavedDraftIndices((prev) => {
          const next = new Set(prev);
          next.add(idx);
          return next;
        });
        flashNotice(`Saved "${saved.title}" to My Saved templates.`);
      }
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Could not save template.');
    } finally {
      setSavingDraftIdx(null);
    }
  };

  const handleUseAiDraft = (draft: GeneratedDraftWithUrl) => {
    setSelectedLinkKey(draft.linkKey);
    setActiveTemplateId(null);
    onMessageChange(composeMessageWithLink(draft.body, draft.linkKey, effectiveBaseUrl));
    setShowAiGenerator(false);
    flashNotice(`Loaded "${draft.title}" with ${APP_DEEP_LINKS[draft.linkKey].shortLabel} link.`);
  };

  const handleDeleteSavedTemplate = async (id: string, title: string) => {
    setDeletingTemplateId(id);
    try {
      const res = await authFetch(`/api/admin/message-templates/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      if (res.ok) {
        setSavedTemplates((prev) => {
          const next = prev.filter((t) => t.id !== id);
          writeLocalSavedTemplates(currentUid, next);
          return next;
        });
        if (activeTemplateId === id) setActiveTemplateId(null);
        flashNotice(`Removed "${title}" from My Saved.`);
      }
    } finally {
      setDeletingTemplateId(null);
    }
  };

  const handleSaveCurrentMessage = async () => {
    const cleanTitle = saveCurrentTitle.trim();
    const cleanBody = stripTrailingAutoLink(message).trim();
    if (cleanTitle.length < 2 || cleanBody.length < 4) {
      return;
    }
    setSavingCurrent(true);
    try {
      const saved = await persistNewCustomTemplate({
        title: cleanTitle,
        body: cleanBody,
        category: selectedCategory === 'saved' ? 'updates' : selectedCategory,
        tone: 'info',
        linkKey: selectedLinkKey,
      });
      if (saved) {
        setSaveCurrentTitle('');
        setShowSaveCurrent(false);
        setSelectedCategory('saved');
        flashNotice(`Saved "${saved.title}" to My Saved.`);
      }
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Could not save template.');
    } finally {
      setSavingCurrent(false);
    }
  };

  const activeLinkUrl = resolveAppLinkUrl(selectedLinkKey, effectiveBaseUrl);

  return (
    <ModalPortal>
      <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/78 backdrop-blur-sm p-3 sm:p-4 overflow-y-auto">
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="wa-broadcast-modal-title"
          className="w-full max-w-2xl max-h-[92vh] overflow-y-auto terminal-scroll rounded-2xl bg-[#12121A] border border-zinc-700/90 shadow-2xl p-4 sm:p-6 space-y-4 my-auto"
        >
          {/* Header */}
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1 min-w-0">
              <h3
                id="wa-broadcast-modal-title"
                className="text-base font-bold text-white flex items-center gap-2"
              >
                <MessageCircle className="w-5 h-5 text-emerald-400 shrink-0" aria-hidden="true" />
                {recipients.length === 1
                  ? `Message ${recipients[0].fullName || recipients[0].phoneNumberNormalized}`
                  : `Send WhatsApp Message to ${recipients.length} Users`}
              </h3>
              <p className="text-xs text-zinc-400">
                Tap any template below to load it with the right link automatically, or ask AI to create a custom template.
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close message composer"
              className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800 shrink-0"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>

          {adminBotConnected === false && (
            <div className="rounded-xl bg-amber-500/15 border border-amber-500/40 px-3.5 py-2.5 text-xs text-amber-200 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                Your WhatsApp bot is currently offline. Link or reconnect it in Pair / Connect before sending.
              </span>
            </div>
          )}

          {templateNotice && (
            <div className="rounded-xl bg-emerald-500/15 border border-emerald-500/40 px-3 py-2 text-xs text-emerald-200 flex items-center gap-2">
              <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>{templateNotice}</span>
            </div>
          )}

          {/* Templates toolbar */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-zinc-400">
                Templates ({BUILT_IN_ADMIN_TEMPLATES.length + savedTemplates.length})
              </p>
              <button
                type="button"
                onClick={() => setShowAiGenerator((prev) => !prev)}
                className={`min-h-[30px] px-3 rounded-lg text-[11px] font-semibold border inline-flex items-center gap-1.5 transition-colors ${
                  showAiGenerator
                    ? 'bg-[#8B5CF6] border-[#A78BFA] text-white'
                    : 'bg-[#8B5CF6]/15 hover:bg-[#8B5CF6]/25 border-[#8B5CF6]/40 text-[#DDD6FE]'
                }`}
              >
                <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                {showAiGenerator ? 'Hide AI Generator' : 'AI Generate Template'}
              </button>
            </div>

            {/* AI Template Generator Drawer */}
            {showAiGenerator && (
              <div className="rounded-xl bg-[#0E0E17] border border-[#8B5CF6]/40 p-3.5 space-y-3">
                <div className="space-y-1">
                  <p className="text-xs font-semibold text-white flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-[#A78BFA]" aria-hidden="true" />
                    Describe the template you want
                  </p>
                  <p className="text-[11px] text-zinc-400">
                    AI writes your WhatsApp message and automatically picks the right PHANTOM link to attach.
                  </p>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {AI_PROMPT_SUGGESTIONS.map((suggestion) => (
                    <button
                      key={suggestion}
                      type="button"
                      onClick={() => setAiPrompt(suggestion)}
                      className="px-2 py-1 rounded-md bg-zinc-900 hover:bg-zinc-800 border border-zinc-700/80 text-[10px] text-zinc-300"
                    >
                      {suggestion}
                    </button>
                  ))}
                </div>

                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    value={aiPrompt}
                    onChange={(e) => setAiPrompt(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !aiGenerating) {
                        e.preventDefault();
                        void handleGenerateWithAi();
                      }
                    }}
                    placeholder='e.g. "I have a new Easter update, write a template for everyone"'
                    className="flex-1 min-h-[38px] rounded-xl bg-[#0A0A0F] border border-zinc-700 focus:border-[#8B5CF6] focus:outline-none px-3 text-xs text-white placeholder:text-zinc-500"
                  />
                  <button
                    type="button"
                    disabled={aiGenerating || aiPrompt.trim().length < 3}
                    onClick={() => void handleGenerateWithAi()}
                    className="min-h-[38px] px-4 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-xs font-semibold text-white inline-flex items-center justify-center gap-1.5 disabled:opacity-50 shrink-0"
                  >
                    {aiGenerating ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                        Generating...
                      </>
                    ) : (
                      <>
                        <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                        Generate
                      </>
                    )}
                  </button>
                </div>

                {aiError && (
                  <div className="rounded-lg bg-rose-500/15 border border-rose-500/35 px-3 py-2 text-[11px] text-rose-200">
                    {aiError}
                  </div>
                )}

                {aiDrafts.length > 0 && (
                  <div className="space-y-2 max-h-60 overflow-y-auto terminal-scroll pr-1">
                    {aiDrafts.map((draft, idx) => {
                      const preview = composeMessageWithLink(
                        draft.body,
                        draft.linkKey,
                        effectiveBaseUrl
                      );
                      const isSaved = savedDraftIndices.has(idx);
                      const isSaving = savingDraftIdx === idx;
                      return (
                        <div
                          key={`${draft.title}-${idx}`}
                          className="rounded-xl bg-[#141421] border border-zinc-700/80 p-3 space-y-2"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-white">{draft.title}</span>
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/12 border border-emerald-500/30 text-[10px] font-medium text-emerald-200">
                              <Link2 className="w-3 h-3" aria-hidden="true" />
                              {draft.linkLabel}
                            </span>
                          </div>
                          {draft.linkReason && (
                            <p className="text-[10px] text-zinc-400">
                              Auto-link reason: {draft.linkReason}
                            </p>
                          )}
                          <p className="text-[11px] text-zinc-200 whitespace-pre-wrap leading-relaxed bg-[#0B0B12] border border-zinc-800 rounded-lg p-2.5">
                            {preview}
                          </p>
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => handleUseAiDraft(draft)}
                              className="min-h-[30px] px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-[11px] font-semibold text-white"
                            >
                              Use Now
                            </button>
                            <button
                              type="button"
                              disabled={isSaved || isSaving}
                              onClick={() => void handleSaveAiDraft(draft, idx)}
                              className="min-h-[30px] px-3 rounded-lg bg-[#1F1F2E] hover:bg-zinc-700 border border-zinc-600 text-[11px] font-medium text-zinc-100 inline-flex items-center gap-1.5 disabled:opacity-60"
                            >
                              {isSaved ? (
                                <>
                                  <Check className="w-3 h-3 text-emerald-400" aria-hidden="true" />
                                  Saved to My Templates
                                </>
                              ) : isSaving ? (
                                <>
                                  <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                                  Saving...
                                </>
                              ) : (
                                <>
                                  <BookmarkPlus className="w-3 h-3" aria-hidden="true" />
                                  Save to My Templates
                                </>
                              )}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Search bar */}
            <div className="relative">
              <Search
                className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2"
                aria-hidden="true"
              />
              <input
                type="text"
                value={templateSearch}
                onChange={(e) => setTemplateSearch(e.target.value)}
                placeholder="Search all templates (e.g. easter, active, unlinked, trial, verify)..."
                className="w-full min-h-[34px] pl-8 pr-8 rounded-xl bg-[#0D0D14] border border-zinc-800 focus:border-[#8B5CF6] focus:outline-none text-xs text-white placeholder:text-zinc-500"
              />
              {templateSearch && (
                <button
                  type="button"
                  onClick={() => setTemplateSearch('')}
                  aria-label="Clear template search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-white"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              )}
            </div>

            {/* Category Tabs */}
            {!templateSearch && (
              <div className="flex flex-wrap gap-1.5">
                {TEMPLATE_CATEGORIES.map((cat) => {
                  const count =
                    cat.id === 'saved'
                      ? savedTemplates.length
                      : BUILT_IN_ADMIN_TEMPLATES.filter((t) => t.category === cat.id).length;
                  const active = selectedCategory === cat.id;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setSelectedCategory(cat.id)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors ${
                        active
                          ? cat.id === 'saved'
                            ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-200'
                            : 'bg-[#8B5CF6]/20 border-[#8B5CF6]/55 text-[#DDD6FE]'
                          : 'bg-[#181824] border-zinc-800 text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      {cat.label} ({count})
                    </button>
                  );
                })}
              </div>
            )}

            {/* Template Cards Grid */}
            <div className="max-h-44 overflow-y-auto terminal-scroll pr-1">
              {visibleTemplates.length === 0 ? (
                <div className="rounded-xl bg-[#0D0D14] border border-zinc-800/80 px-3 py-4 text-center text-xs text-zinc-400">
                  {selectedCategory === 'saved' && !templateSearch
                    ? 'No saved templates yet. Use "AI Generate Template" or "Save as Template" below to add your own!'
                    : 'No templates match your search.'}
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  {visibleTemplates.map((tpl) => {
                    const isSelected = activeTemplateId === tpl.id;
                    const linkMeta = APP_DEEP_LINKS[tpl.linkKey] ?? APP_DEEP_LINKS.signin;
                    return (
                      <div
                        key={tpl.id}
                        className={`rounded-xl border transition-colors flex items-stretch ${
                          isSelected
                            ? 'ring-1 ring-emerald-400 border-emerald-400 bg-emerald-500/10'
                            : getToneBadgeClasses(tpl.tone)
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => applyTemplate(tpl)}
                          className="flex-1 text-left px-3 py-2 min-w-0"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] font-semibold truncate">{tpl.title}</span>
                            <span className="text-[10px] opacity-80 shrink-0 inline-flex items-center gap-0.5">
                              <Link2 className="w-2.5 h-2.5" aria-hidden="true" />
                              {linkMeta.shortLabel}
                            </span>
                          </div>
                          <p className="text-[10px] opacity-75 line-clamp-1 mt-0.5">
                            {tpl.body}
                          </p>
                        </button>
                        {tpl.isCustom && (
                          <button
                            type="button"
                            disabled={deletingTemplateId === tpl.id}
                            onClick={() => void handleDeleteSavedTemplate(tpl.id, tpl.title)}
                            aria-label={`Delete ${tpl.title}`}
                            className="px-2 flex items-center justify-center border-l border-white/10 text-rose-300 hover:bg-rose-500/20 rounded-r-xl"
                          >
                            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Automatic Link Selector */}
          <div className="rounded-xl bg-[#0D0D14] border border-zinc-800/90 px-3 py-2.5 flex flex-col sm:flex-row sm:items-center gap-2">
            <label
              htmlFor="wa-template-auto-link"
              className="text-[11px] font-semibold text-zinc-300 inline-flex items-center gap-1.5 shrink-0"
            >
              <Link2 className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
              Auto-Add Link
            </label>
            <select
              id="wa-template-auto-link"
              value={selectedLinkKey}
              onChange={(e) => handleLinkKeyChange(e.target.value as TemplateLinkKey)}
              className="flex-1 min-h-[34px] rounded-lg bg-[#161622] border border-zinc-700 focus:border-emerald-500 focus:outline-none px-2.5 text-xs text-white"
            >
              {TEMPLATE_LINK_KEYS.map((key) => (
                <option key={key} value={key}>
                  {APP_DEEP_LINKS[key].label}
                  {APP_DEEP_LINKS[key].path ? ` (${APP_DEEP_LINKS[key].path})` : ''}
                </option>
              ))}
            </select>
            {activeLinkUrl && (
              <span className="text-[10px] text-emerald-300 truncate max-w-[200px]" title={activeLinkUrl}>
                {activeLinkUrl}
              </span>
            )}
          </div>

          {/* Composer Textarea */}
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-400">
              <label htmlFor="wa-broadcast-textarea" className="font-semibold">
                Message Text
              </label>
              <span>
                Use <code className="text-zinc-200">{'{name}'}</code> or{' '}
                <code className="text-zinc-200">{'{email}'}</code>
              </span>
            </div>
            <textarea
              id="wa-broadcast-textarea"
              rows={5}
              value={message}
              onChange={(e) => {
                setActiveTemplateId(null);
                onMessageChange(e.target.value);
              }}
              placeholder="Tap a template above, generate one with AI, or type your message here..."
              className="w-full rounded-xl bg-[#0D0D14] border border-zinc-700 focus:border-emerald-500 focus:outline-none px-3.5 py-2.5 text-sm text-white placeholder:text-zinc-500 resize-y"
            />
          </div>

          {/* Save Current Message as Custom Template */}
          {message.trim().length > 0 && (
            <div className="space-y-2">
              {!showSaveCurrent ? (
                <button
                  type="button"
                  onClick={() => setShowSaveCurrent(true)}
                  className="text-[11px] font-medium text-[#C4B5FD] hover:text-white inline-flex items-center gap-1.5"
                >
                  <BookmarkPlus className="w-3.5 h-3.5" aria-hidden="true" />
                  Save this message to My Templates
                </button>
              ) : (
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    value={saveCurrentTitle}
                    onChange={(e) => setSaveCurrentTitle(e.target.value)}
                    placeholder="Template name (e.g. Weekend Promo)"
                    className="flex-1 min-h-[34px] rounded-lg bg-[#0D0D14] border border-zinc-700 focus:border-[#8B5CF6] focus:outline-none px-3 text-xs text-white placeholder:text-zinc-500"
                  />
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      disabled={savingCurrent || saveCurrentTitle.trim().length < 2}
                      onClick={() => void handleSaveCurrentMessage()}
                      className="min-h-[34px] px-3 rounded-lg bg-[#8B5CF6] hover:bg-[#7C3AED] text-xs font-semibold text-white disabled:opacity-50"
                    >
                      {savingCurrent ? 'Saving...' : 'Save'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowSaveCurrent(false);
                        setSaveCurrentTitle('');
                      }}
                      className="min-h-[34px] px-3 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs text-zinc-300"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {error && (
            <div className="rounded-xl bg-rose-500/15 border border-rose-500/40 px-3 py-2 text-xs text-rose-200">
              {error}
            </div>
          )}

          {/* Footer */}
          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              disabled={sending}
              onClick={onClose}
              className="min-h-[38px] px-4 rounded-xl bg-[#181824] hover:bg-zinc-800 border border-zinc-700 text-xs font-semibold text-zinc-200"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={sending || !message.trim()}
              onClick={onSend}
              className="min-h-[38px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white inline-flex items-center gap-2 disabled:opacity-50"
            >
              <Send className="w-3.5 h-3.5" aria-hidden="true" />
              {sending ? 'Starting...' : `Send via My WhatsApp (${recipients.length})`}
            </button>
          </div>
        </div>
      </div>
    </ModalPortal>
  );
}
