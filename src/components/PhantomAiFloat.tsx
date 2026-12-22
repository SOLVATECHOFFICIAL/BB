import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  MessageCircle,
  Send,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import phantomLogo from '../assets/images/phantom_logo_1797759963306.jpg';
import { type AppTabId } from '../types/whatsapp';
import {
  MAX_AI_HISTORY_TURNS,
  MAX_AI_MESSAGE_LENGTH,
  PHANTOM_AI_POSITION_SESSION_KEY,
  PHANTOM_AI_QUICK_PROMPTS,
  PHANTOM_AI_SESSION_STORAGE_KEY,
  type PhantomAiChatMessage,
  type PhantomAiChatResponse,
  buildAdminWhatsAppSupportUrl,
  redactAdminPhone,
} from '../utils/phantomAi';
import { ModalPortal } from './ModalPortal';

interface PhantomAiFloatProps {
  activeTab: AppTabId;
  apiFetch: (path: string, init?: RequestInit) => Promise<Response>;
  onNavigateTab: (tab: AppTabId) => void;
  onRefreshWhatsappState: () => Promise<void> | void;
  onRefreshSubscription?: () => Promise<void> | void;
}

interface FloatPos {
  x: number;
  y: number;
}

const FAB_SIZE = 52;
const VIEWPORT_MARGIN = 10;

function getDefaultPos(): FloatPos {
  if (typeof window === 'undefined') {
    return { x: 300, y: 580 };
  }
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const isMobile = vw < 1024;
  // Place right above the Settings tab in the bottom-right corner
  const bottomOffset = isMobile ? 76 : 22;
  const rightOffset = isMobile ? 12 : 22;
  return {
    x: Math.max(VIEWPORT_MARGIN, vw - FAB_SIZE - rightOffset),
    y: Math.max(VIEWPORT_MARGIN, vh - FAB_SIZE - bottomOffset),
  };
}

function clampPos(pos: FloatPos): FloatPos {
  if (typeof window === 'undefined') return pos;
  const maxX = Math.max(VIEWPORT_MARGIN, window.innerWidth - FAB_SIZE - VIEWPORT_MARGIN);
  const maxY = Math.max(VIEWPORT_MARGIN, window.innerHeight - FAB_SIZE - VIEWPORT_MARGIN);
  return {
    x: Math.min(maxX, Math.max(VIEWPORT_MARGIN, Math.round(pos.x))),
    y: Math.min(maxY, Math.max(VIEWPORT_MARGIN, Math.round(pos.y))),
  };
}

function loadSessionPosition(): FloatPos {
  try {
    const raw = window.sessionStorage.getItem(PHANTOM_AI_POSITION_SESSION_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<FloatPos>;
      if (typeof parsed.x === 'number' && typeof parsed.y === 'number') {
        return clampPos({ x: parsed.x, y: parsed.y });
      }
    }
  } catch {
    // ignore sessionStorage errors
  }
  return getDefaultPos();
}

function createWelcomeMessage(): PhantomAiChatMessage {
  return {
    id: 'welcome',
    role: 'assistant',
    timestamp: new Date().toISOString(),
    text:
      "Hey! I'm **PHANTOM AI**, your personal bot assistant and customer care guide.\n\n" +
      'Ask me anything about PHANTOM, check your bot status or license, troubleshoot View-Once/channels, or tell me to turn features ON/OFF right inside your account.',
  };
}

function loadSessionMessages(): PhantomAiChatMessage[] {
  try {
    const raw = window.sessionStorage.getItem(PHANTOM_AI_SESSION_STORAGE_KEY);
    if (!raw) return [createWelcomeMessage()];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed) || parsed.length === 0) return [createWelcomeMessage()];
    const valid = parsed.filter(
      (item): item is PhantomAiChatMessage =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof (item as PhantomAiChatMessage).id === 'string' &&
        ((item as PhantomAiChatMessage).role === 'user' ||
          (item as PhantomAiChatMessage).role === 'assistant') &&
        typeof (item as PhantomAiChatMessage).text === 'string'
    );
    return valid.length > 0 ? valid.slice(-40) : [createWelcomeMessage()];
  } catch {
    return [createWelcomeMessage()];
  }
}

function renderInlineFormatting(line: string, keyPrefix: string): React.ReactNode[] {
  const safeLine = redactAdminPhone(line);
  const parts = safeLine.split(/(\*\*[^*]+\*\*|`[^`]+`|\*[^*\n]+\*)/g);
  return parts.map((part, idx) => {
    const key = `${keyPrefix}-${idx}`;
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={key} className="font-semibold text-white">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code
          key={key}
          className="px-1 py-0.5 rounded bg-black/45 border border-zinc-700/70 text-[11px] font-mono text-[#C4B5FD]"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
      return (
        <em key={key} className="italic text-zinc-200">
          {part.slice(1, -1)}
        </em>
      );
    }
    return <React.Fragment key={key}>{part}</React.Fragment>;
  });
}

function SafeMessageText({ text }: { text: string }) {
  const lines = redactAdminPhone(text).split('\n');
  return (
    <div className="space-y-1.5 text-[13px] leading-relaxed break-words">
      {lines.map((line, idx) => {
        const trimmed = line.trim();
        if (!trimmed) {
          return <div key={idx} className="h-1" aria-hidden="true" />;
        }
        if (/^[-•*]\s+/.test(trimmed)) {
          return (
            <div key={idx} className="flex items-start gap-2 pl-0.5">
              <span className="mt-[7px] w-1.5 h-1.5 rounded-full bg-[#A78BFA] shrink-0" />
              <span className="flex-1 min-w-0">
                {renderInlineFormatting(trimmed.replace(/^[-•*]\s+/, ''), `li-${idx}`)}
              </span>
            </div>
          );
        }
        return <p key={idx}>{renderInlineFormatting(line, `p-${idx}`)}</p>;
      })}
    </div>
  );
}

export function PhantomAiFloat({
  activeTab,
  apiFetch,
  onNavigateTab,
  onRefreshWhatsappState,
  onRefreshSubscription,
}: PhantomAiFloatProps) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<FloatPos>(loadSessionPosition);
  const [dragging, setDragging] = useState(false);
  const [logoFailed, setLogoFailed] = useState(false);
  const [messages, setMessages] = useState<PhantomAiChatMessage[]>(loadSessionMessages);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);

  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    moved: boolean;
  } | null>(null);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  // Persist messages strictly in sessionStorage (zero Firebase / zero localStorage)
  useEffect(() => {
    try {
      window.sessionStorage.setItem(
        PHANTOM_AI_SESSION_STORAGE_KEY,
        JSON.stringify(messages.slice(-40))
      );
    } catch {
      // ignore sessionStorage quota errors
    }
  }, [messages]);

  // Keep button safely inside viewport when screen rotates/resizes
  useEffect(() => {
    const handleResize = () => {
      setPos((prev) => clampPos(prev));
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Auto-scroll chat to bottom
  useEffect(() => {
    if (!open) return;
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [open, messages, sending]);

  // Focus input when opening on desktop
  useEffect(() => {
    if (open && typeof window !== 'undefined' && window.innerWidth >= 640) {
      const id = window.setTimeout(() => inputRef.current?.focus(), 80);
      return () => window.clearTimeout(id);
    }
    return undefined;
  }, [open]);

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      dragRef.current = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        originX: pos.x,
        originY: pos.y,
        moved: false,
      };
      e.currentTarget.setPointerCapture(e.pointerId);
      setDragging(true);
    },
    [pos.x, pos.y]
  );

  const handlePointerMove = useCallback((e: React.PointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (!drag.moved && Math.hypot(dx, dy) > 6) {
      drag.moved = true;
    }
    if (drag.moved) {
      setPos(clampPos({ x: drag.originX + dx, y: drag.originY + dy }));
    }
  }, []);

  const handlePointerUp = useCallback((e: React.PointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    dragRef.current = null;
    setDragging(false);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore release errors
    }

    if (drag.moved) {
      const next = clampPos({
        x: drag.originX + (e.clientX - drag.startX),
        y: drag.originY + (e.clientY - drag.startY),
      });
      setPos(next);
      try {
        window.sessionStorage.setItem(PHANTOM_AI_POSITION_SESSION_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return;
    }

    setOpen(true);
  }, []);

  const handleClearChat = useCallback(() => {
    const fresh = [createWelcomeMessage()];
    setMessages(fresh);
    try {
      window.sessionStorage.removeItem(PHANTOM_AI_SESSION_STORAGE_KEY);
    } catch {
      // ignore
    }
  }, []);

  const sendMessage = useCallback(
    async (rawText: string) => {
      const trimmed = rawText.trim().slice(0, MAX_AI_MESSAGE_LENGTH);
      if (!trimmed || sending) return;

      const userMsg: PhantomAiChatMessage = {
        id: `u-${Date.now()}`,
        role: 'user',
        text: trimmed,
        timestamp: new Date().toISOString(),
      };

      const historyPayload = messages
        .filter((m) => m.id !== 'welcome' && !m.isError)
        .slice(-MAX_AI_HISTORY_TURNS)
        .map((m) => ({ role: m.role, text: m.text }));

      setMessages((prev) => [...prev, userMsg]);
      setDraft('');
      setSending(true);

      try {
        const res = await apiFetch('/api/ai/support-chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            message: trimmed,
            history: historyPayload,
            currentTab: activeTab,
          }),
        });

        const data = (await res.json().catch(() => ({}))) as Partial<PhantomAiChatResponse> & {
          error?: string;
        };

        if (!res.ok) {
          throw new Error(data.error || 'Could not reach PHANTOM AI right now. Please try again.');
        }

        const aiMsg: PhantomAiChatMessage = {
          id: `a-${Date.now()}`,
          role: 'assistant',
          text: redactAdminPhone(
            data.reply || 'Done! Let me know if you want me to check or change anything else.'
          ),
          timestamp: new Date().toISOString(),
          actions: Array.isArray(data.executedActions) ? data.executedActions : [],
          showAdminChatButton: Boolean(data.showAdminChatButton),
          adminContextText: data.adminContextText,
          navigateTab: data.navigateTab ?? null,
        };

        setMessages((prev) => [...prev, aiMsg]);

        if (data.stateChanged) {
          void Promise.resolve(onRefreshWhatsappState());
        }
        if (data.subscriptionChanged && onRefreshSubscription) {
          void Promise.resolve(onRefreshSubscription());
        }
        if (data.navigateTab) {
          onNavigateTab(data.navigateTab);
        }
      } catch (err) {
        const errorText =
          err instanceof Error ? err.message : 'Something went wrong talking to PHANTOM AI.';
        setMessages((prev) => [
          ...prev,
          {
            id: `e-${Date.now()}`,
            role: 'assistant',
            text: redactAdminPhone(errorText),
            timestamp: new Date().toISOString(),
            isError: true,
            showAdminChatButton: true,
            adminContextText: trimmed,
          },
        ]);
      } finally {
        setSending(false);
      }
    },
    [activeTab, apiFetch, messages, onNavigateTab, onRefreshSubscription, onRefreshWhatsappState, sending]
  );

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void sendMessage(draft);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void sendMessage(draft);
    }
  };

  const showQuickPrompts = messages.length <= 1 && !sending;

  return (
    <>
      {/* Draggable Floating PHANTOM AI Launcher */}
      {!open && (
        <button
          type="button"
          data-testid="phantom-ai-fab"
          aria-label="Open PHANTOM AI support & bot controls"
          title="Drag to move · Tap to open PHANTOM AI"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          style={{
            left: `${pos.x}px`,
            top: `${pos.y}px`,
            width: `${FAB_SIZE}px`,
            height: `${FAB_SIZE}px`,
            touchAction: 'none',
          }}
          className={`fixed z-40 rounded-full p-0.5 bg-gradient-to-br from-[#A78BFA] via-[#7C3AED] to-[#4C1D95] shadow-[0_8px_28px_rgba(124,58,237,0.48)] ring-2 ring-[#0D0D14]/90 flex items-center justify-center select-none transition-transform ${
            dragging ? 'scale-105 cursor-grabbing' : 'hover:scale-105 active:scale-95 cursor-grab'
          }`}
        >
          <span className="w-full h-full rounded-full overflow-hidden bg-[#0D0D14] flex items-center justify-center border border-white/10">
            {!logoFailed ? (
              <img
                src={phantomLogo}
                alt="PHANTOM AI"
                draggable={false}
                onError={() => setLogoFailed(true)}
                className="w-full h-full object-cover pointer-events-none"
              />
            ) : (
              <Sparkles className="w-5 h-5 text-[#C4B5FD]" aria-hidden="true" />
            )}
          </span>
          <span
            aria-hidden="true"
            className="absolute -top-0.5 -right-0.5 w-4 h-4 rounded-full bg-[#8B5CF6] border-2 border-[#0D0D14] flex items-center justify-center text-white shadow"
          >
            <Sparkles className="w-2.5 h-2.5" />
          </span>
        </button>
      )}

      {/* Session-Only PHANTOM AI Chat Drawer */}
      {open && (
        <ModalPortal>
          <div
            className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:justify-end sm:p-4 bg-black/55 backdrop-blur-[2px]"
            role="dialog"
            aria-modal="true"
            aria-label="PHANTOM AI Assistant"
          >
            {/* Backdrop click to minimize (keeps session history alive) */}
            <button
              type="button"
              aria-label="Minimize PHANTOM AI"
              onClick={() => setOpen(false)}
              className="fixed inset-0 cursor-default"
            />

            <div className="relative z-10 w-full sm:w-[410px] h-[82dvh] sm:h-[600px] sm:max-h-[85dvh] rounded-t-2xl sm:rounded-2xl bg-[#101018] border border-zinc-800/90 shadow-[0_24px_70px_rgba(0,0,0,0.72)] flex flex-col overflow-hidden">
              {/* Header */}
              <div className="shrink-0 px-4 py-3 bg-[#151522] border-b border-zinc-800/80 flex items-center gap-3">
                <div className="relative w-9 h-9 rounded-full overflow-hidden border border-[#8B5CF6]/55 bg-[#0A0A0F] shrink-0">
                  {!logoFailed ? (
                    <img
                      src={phantomLogo}
                      alt="PHANTOM"
                      onError={() => setLogoFailed(true)}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-[#A78BFA]">
                      <Sparkles className="w-4 h-4" />
                    </div>
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <h2 className="text-sm font-semibold text-white truncate">PHANTOM AI</h2>
                    <span className="inline-flex items-center px-1.5 py-0.5 rounded-full text-[9px] font-medium bg-[#8B5CF6]/20 text-[#C4B5FD] border border-[#8B5CF6]/35">
                      Session-Only
                    </span>
                  </div>
                  <p className="text-[11px] text-zinc-400 truncate">
                    Personal support &amp; full bot controls
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleClearChat}
                  title="Clear session chat"
                  aria-label="Clear session chat"
                  className="w-8 h-8 rounded-lg flex items-center justify-center text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800/80 transition-colors"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  title="Close chat"
                  aria-label="Close PHANTOM AI"
                  className="w-8 h-8 rounded-lg flex items-center justify-center text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800/80 transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Messages */}
              <div className="flex-1 overflow-y-auto px-3.5 py-3.5 space-y-3 overscroll-contain">
                {messages.map((msg) => {
                  const isUser = msg.role === 'user';
                  return (
                    <div
                      key={msg.id}
                      className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
                    >
                      <div
                        className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 ${
                          isUser
                            ? 'bg-[#7C3AED] text-white rounded-br-sm'
                            : msg.isError
                            ? 'bg-red-950/55 border border-red-800/60 text-red-100 rounded-bl-sm'
                            : 'bg-[#191926] border border-zinc-800/80 text-zinc-100 rounded-bl-sm'
                        }`}
                      >
                        <SafeMessageText text={msg.text} />

                        {/* Action Result Badges */}
                        {msg.actions && msg.actions.length > 0 && (
                          <div className="mt-2.5 pt-2 border-t border-zinc-700/50 flex flex-wrap gap-1.5">
                            {msg.actions.map((act, idx) => (
                              <span
                                key={`${act.tool}-${idx}`}
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium border ${
                                  act.ok
                                    ? 'bg-emerald-950/60 border-emerald-700/50 text-emerald-200'
                                    : 'bg-amber-950/60 border-amber-700/50 text-amber-200'
                                }`}
                              >
                                {act.ok ? (
                                  <CheckCircle2 className="w-3 h-3 shrink-0" />
                                ) : (
                                  <AlertCircle className="w-3 h-3 shrink-0" />
                                )}
                                <span>{redactAdminPhone(act.summary)}</span>
                              </span>
                            ))}
                          </div>
                        )}

                        {/* Escalation Button — NEVER shows raw phone digits */}
                        {msg.showAdminChatButton && (
                          <div className="mt-2.5 pt-2 border-t border-zinc-700/50">
                            <a
                              href={buildAdminWhatsAppSupportUrl(msg.adminContextText)}
                              target="_blank"
                              rel="noopener noreferrer"
                              data-testid="phantom-ai-admin-btn"
                              className="inline-flex items-center justify-center gap-1.5 w-full min-h-[38px] px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold transition-colors"
                            >
                              <MessageCircle className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Chat Real Admin on WhatsApp</span>
                              <ExternalLink className="w-3 h-3 opacity-85" aria-hidden="true" />
                            </a>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}

                {showQuickPrompts && (
                  <div className="pt-1 flex flex-wrap gap-1.5">
                    {PHANTOM_AI_QUICK_PROMPTS.map((prompt) => (
                      <button
                        key={prompt}
                        type="button"
                        onClick={() => void sendMessage(prompt)}
                        className="px-2.5 py-1.5 rounded-full text-[11px] font-medium bg-[#181828] hover:bg-[#23233A] border border-zinc-700/75 text-zinc-200 transition-colors"
                      >
                        {prompt}
                      </button>
                    ))}
                  </div>
                )}

                {sending && (
                  <div className="flex items-start">
                    <div className="px-3.5 py-2.5 rounded-2xl rounded-bl-sm bg-[#191926] border border-zinc-800/80 text-zinc-300 text-xs inline-flex items-center gap-2">
                      <Sparkles className="w-3.5 h-3.5 text-[#A78BFA] animate-pulse" />
                      <span>PHANTOM AI is checking...</span>
                    </div>
                  </div>
                )}

                <div ref={scrollEndRef} />
              </div>

              {/* Composer */}
              <form
                onSubmit={handleSubmit}
                className="shrink-0 p-3 bg-[#13131F] border-t border-zinc-800/85 pb-safe"
              >
                <div className="flex items-end gap-2">
                  <textarea
                    ref={inputRef}
                    rows={1}
                    value={draft}
                    onChange={(e) => setDraft(e.target.value.slice(0, MAX_AI_MESSAGE_LENGTH))}
                    onKeyDown={handleKeyDown}
                    placeholder="Ask anything or say 'turn on auto-reply'..."
                    aria-label="Message PHANTOM AI"
                    className="flex-1 min-h-[40px] max-h-24 resize-none rounded-xl bg-[#0B0B12] border border-zinc-700/80 focus:border-[#8B5CF6] focus:outline-none px-3 py-2 text-[13px] text-white placeholder:text-zinc-500"
                  />
                  <button
                    type="submit"
                    disabled={sending || !draft.trim()}
                    aria-label="Send message"
                    className="w-10 h-10 rounded-xl shrink-0 bg-[#7C3AED] hover:bg-[#6D28D9] disabled:opacity-45 disabled:cursor-not-allowed text-white flex items-center justify-center transition-colors"
                  >
                    <Send className="w-4 h-4" />
                  </button>
                </div>
                <p className="mt-1.5 text-[10px] text-zinc-500 text-center">
                  Session-only memory · not saved to Firebase · clears when you close this session
                </p>
              </form>
            </div>
          </div>
        </ModalPortal>
      )}
    </>
  );
}
