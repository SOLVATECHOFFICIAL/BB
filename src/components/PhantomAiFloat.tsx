import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Bell,
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  ExternalLink,
  Headset,
  KeyRound,
  MailCheck,
  MessageCircle,
  RotateCcw,
  Send,
  ShieldAlert,
  Sparkles,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { type AppTabId } from '../types/whatsapp';
import { apiUrl } from '../utils/apiUrl';
import {
  MAX_AI_HISTORY_TURNS,
  MAX_AI_MESSAGE_LENGTH,
  MAX_AI_SAVED_MESSAGES,
  PHANTOM_AI_GUEST_QUICK_PROMPTS,
  PHANTOM_AI_POSITION_SESSION_KEY,
  PHANTOM_AI_POSITION_STORAGE_KEY,
  PHANTOM_AI_QUICK_PROMPTS,
  PHANTOM_AI_SESSION_STORAGE_KEY,
  PHANTOM_AI_STORAGE_KEY,
  type PhantomAiAuthAction,
  type PhantomAiAuthStageContext,
  type PhantomAiChatMessage,
  type PhantomAiChatResponse,
  type PhantomAiLinkButton,
  buildAdminWhatsAppSupportUrl,
  redactAdminPhone,
} from '../utils/phantomAi';
import { ModalPortal } from './ModalPortal';

interface PhantomAiFloatProps {
  mode: 'guest' | 'authenticated';
  activeTab: AppTabId;
  authContext?: PhantomAiAuthStageContext;
  statusBanner?: string | null;
  apiFetch?: (path: string, init?: RequestInit) => Promise<Response>;
  onNavigateTab?: (tab: AppTabId) => void;
  onOpenGroup?: (groupJid: string) => void;
  onAuthAction?: (action: PhantomAiAuthAction) => void;
  onRefreshWhatsappState?: () => Promise<void> | void;
  onRefreshSubscription?: () => Promise<void> | void;
}

interface FloatPos {
  x: number;
  y: number;
}

const FAB_WIDTH = 56;
const FAB_HEIGHT = 68;
const VIEWPORT_MARGIN = 10;

function getDefaultPos(): FloatPos {
  if (typeof window === 'undefined') {
    return { x: 300, y: 560 };
  }
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const isMobile = vw < 1024;
  const bottomOffset = isMobile ? 80 : 24;
  const rightOffset = isMobile ? 12 : 24;
  return {
    x: Math.max(VIEWPORT_MARGIN, vw - FAB_WIDTH - rightOffset),
    y: Math.max(VIEWPORT_MARGIN, vh - FAB_HEIGHT - bottomOffset),
  };
}

function clampPos(pos: FloatPos): FloatPos {
  if (typeof window === 'undefined') return pos;
  const maxX = Math.max(VIEWPORT_MARGIN, window.innerWidth - FAB_WIDTH - VIEWPORT_MARGIN);
  const maxY = Math.max(VIEWPORT_MARGIN, window.innerHeight - FAB_HEIGHT - VIEWPORT_MARGIN);
  return {
    x: Math.min(maxX, Math.max(VIEWPORT_MARGIN, Math.round(pos.x))),
    y: Math.min(maxY, Math.max(VIEWPORT_MARGIN, Math.round(pos.y))),
  };
}

function loadSavedPosition(): FloatPos {
  try {
    const raw =
      window.localStorage.getItem(PHANTOM_AI_POSITION_STORAGE_KEY) ||
      window.sessionStorage.getItem(PHANTOM_AI_POSITION_SESSION_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<FloatPos>;
      if (typeof parsed.x === 'number' && typeof parsed.y === 'number') {
        return clampPos({ x: parsed.x, y: parsed.y });
      }
    }
  } catch {
    // ignore storage errors
  }
  return getDefaultPos();
}

function createWelcomeMessage(mode: 'guest' | 'authenticated'): PhantomAiChatMessage {
  if (mode === 'guest') {
    return {
      id: 'welcome-guest',
      role: 'assistant',
      timestamp: new Date().toISOString(),
      text:
        "Hi! I'm **PHANTOM Customer Support**.\n\n" +
        'I can see your sign-in or signup step, spot missing fields, tell you about **live festive promos, free access, or video guides**, and connect you to the real admin if needed.',
    };
  }
  return {
    id: 'welcome',
    role: 'assistant',
    timestamp: new Date().toISOString(),
    text:
      "Hey! I'm **PHANTOM Support**.\n\n" +
      'I stay live with your **licence & time left**, **Affiliate Program**, **notifications**, **Video Guides**, and **bot controls** — and I can toggle features ON/OFF or grab your pairing code right here.\n\n' +
      'Your chat stays private on this device.',
  };
}

function loadSavedMessages(mode: 'guest' | 'authenticated'): PhantomAiChatMessage[] {
  try {
    let raw = window.localStorage.getItem(PHANTOM_AI_STORAGE_KEY);
    // One-time migration from legacy sessionStorage key so users keep their history
    if (!raw) {
      const legacy = window.sessionStorage.getItem(PHANTOM_AI_SESSION_STORAGE_KEY);
      if (legacy) {
        raw = legacy;
        window.localStorage.setItem(PHANTOM_AI_STORAGE_KEY, legacy);
      }
    }
    if (!raw) return [createWelcomeMessage(mode)];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed) || parsed.length === 0) return [createWelcomeMessage(mode)];
    const valid = parsed.filter(
      (item): item is PhantomAiChatMessage =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof (item as PhantomAiChatMessage).id === 'string' &&
        ((item as PhantomAiChatMessage).role === 'user' ||
          (item as PhantomAiChatMessage).role === 'assistant') &&
        typeof (item as PhantomAiChatMessage).text === 'string'
    );
    return valid.length > 0 ? valid.slice(-MAX_AI_SAVED_MESSAGES) : [createWelcomeMessage(mode)];
  } catch {
    return [createWelcomeMessage(mode)];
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

function getLinkIcon(link: PhantomAiLinkButton) {
  if (link.groupJid) return <Users className="w-4 h-4 text-[#C4B5FD] shrink-0" aria-hidden="true" />;
  if (link.authAction === 'resend_verification' || link.authAction === 'check_verification') {
    return <MailCheck className="w-4 h-4 text-[#C4B5FD] shrink-0" aria-hidden="true" />;
  }
  if (link.authAction === 'switch_forgot') {
    return <KeyRound className="w-4 h-4 text-[#C4B5FD] shrink-0" aria-hidden="true" />;
  }
  if (link.tab === 'subscription') {
    return <CreditCard className="w-4 h-4 text-[#C4B5FD] shrink-0" aria-hidden="true" />;
  }
  if (link.tab === 'security') {
    return <ShieldAlert className="w-4 h-4 text-[#C4B5FD] shrink-0" aria-hidden="true" />;
  }
  if (link.tab === 'notifications') {
    return <Bell className="w-4 h-4 text-[#C4B5FD] shrink-0" aria-hidden="true" />;
  }
  if (link.tab === 'broadcast') {
    return <Send className="w-4 h-4 text-[#C4B5FD] shrink-0" aria-hidden="true" />;
  }
  if (link.tab === 'groups' || link.tab === 'users') {
    return <Users className="w-4 h-4 text-[#C4B5FD] shrink-0" aria-hidden="true" />;
  }
  return <Sparkles className="w-4 h-4 text-[#C4B5FD] shrink-0" aria-hidden="true" />;
}

/** Crisp, unmistakable circular customer support headset avatar. */
function SupportAvatar({ size = 'md' }: { size?: 'sm' | 'md' | 'lg' }) {
  const dim = size === 'lg' ? 'w-12 h-12' : size === 'sm' ? 'w-7 h-7' : 'w-9 h-9';
  const iconDim = size === 'lg' ? 'w-6 h-6' : size === 'sm' ? 'w-3.5 h-3.5' : 'w-4.5 h-4.5';
  return (
    <div
      className={`relative ${dim} rounded-full bg-gradient-to-br from-[#9F7AEA] via-[#7C3AED] to-[#4C1D95] border border-white/25 flex items-center justify-center shadow-[0_6px_20px_rgba(124,58,237,0.45)] shrink-0`}
    >
      <Headset className={`${iconDim} text-white`} strokeWidth={2.2} aria-hidden="true" />
      <span
        aria-hidden="true"
        className="absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full bg-emerald-400 border-2 border-[#0D0D14]"
      />
    </div>
  );
}

export function PhantomAiFloat({
  mode,
  activeTab,
  authContext,
  statusBanner,
  apiFetch,
  onNavigateTab,
  onOpenGroup,
  onAuthAction,
  onRefreshWhatsappState,
  onRefreshSubscription,
}: PhantomAiFloatProps) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<FloatPos>(loadSavedPosition);
  const [dragging, setDragging] = useState(false);
  const [messages, setMessages] = useState<PhantomAiChatMessage[]>(() => loadSavedMessages(mode));
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [streamingText, setStreamingText] = useState('');
  const [streamStatus, setStreamStatus] = useState('Thinking...');
  const [confirmClear, setConfirmClear] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [showIdleNudge, setShowIdleNudge] = useState(false);
  const idleTimerRef = useRef<number | null>(null);
  const lastActivityRef = useRef<number>(Date.now());
  const idleDelayRef = useRef<number>(30_000);

  const handleCopyMessage = useCallback((id: string, text: string) => {
    const clean = redactAdminPhone(text).trim();
    if (!clean) return;
    void navigator.clipboard?.writeText(clean).catch(() => undefined);
    setCopiedId(id);
    window.setTimeout(() => {
      setCopiedId((prev) => (prev === id ? null : prev));
    }, 1800);
  }, []);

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
  const consecutiveErrorsRef = useRef(0);

  // Persist messages strictly in Chrome localStorage (ZERO Firestore / MongoDB storage)
  useEffect(() => {
    try {
      window.localStorage.setItem(
        PHANTOM_AI_STORAGE_KEY,
        JSON.stringify(messages.slice(-MAX_AI_SAVED_MESSAGES))
      );
    } catch {
      // ignore localStorage quota errors
    }
  }, [messages]);

  // Keep button safely inside viewport when screen rotates/resizes
  useEffect(() => {
    const handleResize = () => setPos((prev) => clampPos(prev));
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Auto-scroll chat to bottom
  useEffect(() => {
    if (!open) return;
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [open, messages, sending, streamingText, streamStatus]);

  // Focus input when opening on desktop
  useEffect(() => {
    if (open && typeof window !== 'undefined' && window.innerWidth >= 640) {
      const id = window.setTimeout(() => inputRef.current?.focus(), 80);
      return () => window.clearTimeout(id);
    }
    return undefined;
  }, [open]);

  // Allow any banner or shortcut anywhere in the app to open PHANTOM AI chat directly
  useEffect(() => {
    const handleExternalOpen = () => {
      setShowIdleNudge(false);
      setOpen(true);
    };
    window.addEventListener('phantom:open-ai-chat', handleExternalOpen);
    return () => window.removeEventListener('phantom:open-ai-chat', handleExternalOpen);
  }, []);

  // Friendly idle nudge after 30s of inactivity while the chat is closed
  useEffect(() => {
    if (open) {
      setShowIdleNudge(false);
      idleDelayRef.current = 30_000;
      if (idleTimerRef.current !== null) {
        window.clearTimeout(idleTimerRef.current);
        idleTimerRef.current = null;
      }
      return undefined;
    }

    const scheduleIdle = (delayMs: number) => {
      if (idleTimerRef.current !== null) {
        window.clearTimeout(idleTimerRef.current);
      }
      idleTimerRef.current = window.setTimeout(() => {
        setShowIdleNudge(true);
      }, delayMs);
    };

    const handleActivity = () => {
      const now = Date.now();
      if (now - lastActivityRef.current < 1000) return;
      lastActivityRef.current = now;
      if (!showIdleNudge) {
        scheduleIdle(idleDelayRef.current);
      }
    };

    if (!showIdleNudge) {
      scheduleIdle(idleDelayRef.current);
    }

    window.addEventListener('pointerdown', handleActivity, { passive: true });
    window.addEventListener('keydown', handleActivity, { passive: true });
    window.addEventListener('scroll', handleActivity, { passive: true });
    window.addEventListener('touchstart', handleActivity, { passive: true });

    return () => {
      if (idleTimerRef.current !== null) {
        window.clearTimeout(idleTimerRef.current);
        idleTimerRef.current = null;
      }
      window.removeEventListener('pointerdown', handleActivity);
      window.removeEventListener('keydown', handleActivity);
      window.removeEventListener('scroll', handleActivity);
      window.removeEventListener('touchstart', handleActivity);
    };
  }, [open, showIdleNudge]);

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
        window.localStorage.setItem(PHANTOM_AI_POSITION_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return;
    }

    setOpen(true);
  }, []);

  const handleConfirmedClearChat = useCallback(() => {
    const fresh = [createWelcomeMessage(mode)];
    setMessages(fresh);
    setConfirmClear(false);
    try {
      window.localStorage.removeItem(PHANTOM_AI_STORAGE_KEY);
      window.sessionStorage.removeItem(PHANTOM_AI_SESSION_STORAGE_KEY);
    } catch {
      // ignore
    }
  }, [mode]);

  const handleLinkClick = useCallback(
    (link: PhantomAiLinkButton) => {
      if (link.authAction && onAuthAction) {
        onAuthAction(link.authAction);
        setOpen(false);
        return;
      }
      if (link.groupJid && onOpenGroup) {
        onOpenGroup(link.groupJid);
        setOpen(false);
        return;
      }
      if (link.tab && onNavigateTab) {
        onNavigateTab(link.tab);
        setOpen(false);
      }
    },
    [onAuthAction, onNavigateTab, onOpenGroup]
  );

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
        .filter((m) => m.id !== 'welcome' && m.id !== 'welcome-guest' && !m.isError)
        .slice(-MAX_AI_HISTORY_TURNS)
        .map((m) => ({ role: m.role, text: m.text }));

      setMessages((prev) => [...prev, userMsg].slice(-MAX_AI_SAVED_MESSAGES));
      setDraft('');
      setSending(true);
      setStreamingText('');
      setStreamStatus('Thinking...');
      setConfirmClear(false);

      const finalizeAssistant = (data: Partial<PhantomAiChatResponse>) => {
        consecutiveErrorsRef.current = 0;
        const aiMsg: PhantomAiChatMessage = {
          id: `a-${Date.now()}`,
          role: 'assistant',
          text: redactAdminPhone(
            data.reply || 'Done! Let me know if you need anything else.'
          ),
          timestamp: new Date().toISOString(),
          actions: Array.isArray(data.executedActions) ? data.executedActions : [],
          links: Array.isArray(data.links) ? data.links : [],
          showAdminChatButton: Boolean(data.showAdminChatButton),
          adminContextText: data.adminContextText,
          navigateTab: data.navigateTab ?? null,
        };

        setMessages((prev) => [...prev, aiMsg].slice(-MAX_AI_SAVED_MESSAGES));

        if (data.stateChanged && onRefreshWhatsappState) {
          void Promise.resolve(onRefreshWhatsappState());
        }
        if (data.subscriptionChanged && onRefreshSubscription) {
          void Promise.resolve(onRefreshSubscription());
        }
        if (data.openGroupJid && onOpenGroup) {
          onOpenGroup(data.openGroupJid);
        } else if (data.navigateTab && onNavigateTab) {
          onNavigateTab(data.navigateTab);
        }
      };

      try {
        let res: Response;
        const reqHeaders = {
          'Content-Type': 'application/json',
          Accept: 'text/event-stream, application/json',
        };
        if (mode === 'authenticated' && apiFetch) {
          res = await apiFetch('/api/ai/support-chat', {
            method: 'POST',
            headers: reqHeaders,
            body: JSON.stringify({
              message: trimmed,
              history: historyPayload,
              currentTab: activeTab,
              stream: true,
            }),
          });
        } else {
          res = await fetch(apiUrl('/api/ai/guest-chat'), {
            method: 'POST',
            headers: reqHeaders,
            body: JSON.stringify({
              message: trimmed,
              history: historyPayload,
              authContext,
              stream: true,
            }),
          });
        }

        const contentType = res.headers.get('content-type') || '';
        if (res.ok && contentType.includes('text/event-stream') && res.body) {
          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          let buffer = '';
          let gotDone = false;
          let accumulated = '';

          const handleEventBlock = (block: string) => {
            const lines = block.split('\n');
            for (const rawLine of lines) {
              const line = rawLine.trim();
              if (!line.startsWith('data:')) continue;
              const jsonText = line.slice(5).trim();
              if (!jsonText) continue;
              let evt: {
                type?: string;
                text?: string;
                response?: Partial<PhantomAiChatResponse>;
                error?: string;
              };
              try {
                evt = JSON.parse(jsonText) as typeof evt;
              } catch {
                continue;
              }
              if (evt.type === 'status' && typeof evt.text === 'string' && evt.text) {
                setStreamStatus(evt.text);
              } else if (evt.type === 'delta' && typeof evt.text === 'string' && evt.text) {
                accumulated += evt.text;
                setStreamStatus('');
                setStreamingText(redactAdminPhone(accumulated));
              } else if (evt.type === 'done' && evt.response) {
                gotDone = true;
                setStreamingText('');
                setStreamStatus('');
                finalizeAssistant(evt.response);
              } else if (evt.type === 'error') {
                throw new Error(evt.error || 'Support AI is busy right now. Please try again.');
              }
            }
          };

          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const parts = buffer.split('\n\n');
            buffer = parts.pop() ?? '';
            for (const part of parts) {
              if (part.trim()) handleEventBlock(part);
            }
          }
          buffer += decoder.decode();
          if (buffer.trim()) handleEventBlock(buffer);

          if (!gotDone) {
            if (accumulated.trim()) {
              finalizeAssistant({ reply: accumulated.trim() });
            } else {
              throw new Error('Connection closed before the reply finished. Please try again.');
            }
          }
          return;
        }

        const data = (await res.json().catch(() => ({}))) as Partial<PhantomAiChatResponse> & {
          error?: string;
        };

        if (!res.ok) {
          throw new Error(data.error || 'Could not reach PHANTOM Support right now. Please try again.');
        }

        finalizeAssistant(data);
      } catch (err) {
        consecutiveErrorsRef.current += 1;
        const rawErr =
          err instanceof Error ? err.message : 'Support AI hit a temporary error. Please tap Try Again.';
        const allowAdminAfterRetries = consecutiveErrorsRef.current >= 2;
        const errorText = allowAdminAfterRetries
          ? `${redactAdminPhone(rawErr)}\n\nStill stuck? You can tap **Try Again** or **Chat Real Admin on WhatsApp** below.`
          : redactAdminPhone(rawErr);
        setMessages((prev) =>
          [
            ...prev,
            {
              id: `e-${Date.now()}`,
              role: 'assistant' as const,
              text: errorText,
              timestamp: new Date().toISOString(),
              isError: true,
              retryText: trimmed,
              showAdminChatButton: allowAdminAfterRetries,
              adminContextText: allowAdminAfterRetries ? trimmed : undefined,
            },
          ].slice(-MAX_AI_SAVED_MESSAGES)
        );
      } finally {
        setSending(false);
        setStreamingText('');
        setStreamStatus('Thinking...');
      }
    },
    [
      activeTab,
      apiFetch,
      authContext,
      messages,
      mode,
      onNavigateTab,
      onOpenGroup,
      onRefreshSubscription,
      onRefreshWhatsappState,
      sending,
    ]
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

  const quickPrompts =
    mode === 'guest' ? PHANTOM_AI_GUEST_QUICK_PROMPTS : PHANTOM_AI_QUICK_PROMPTS;
  const showQuickPrompts = messages.length <= 1 && !sending;

  const isOnLeftHalf =
    typeof window !== 'undefined' && pos.x < window.innerWidth / 2;
  const isNearTop = typeof window !== 'undefined' && pos.y < 150;
  const dismissIdleNudge = () => {
    setShowIdleNudge(false);
    idleDelayRef.current = 90_000;
    lastActivityRef.current = Date.now();
  };

  return (
    <>
      {/* Unmistakable Draggable Customer Support Headset Launcher + Corner Prompt + Idle Nudge */}
      {!open && (
        <>
          {/* 30-second idle nudge bubble pointing directly at the Support button */}
          {showIdleNudge && (
            <div
              role="status"
              aria-live="polite"
              style={{
                top: isNearTop
                  ? `${pos.y + FAB_HEIGHT + 12}px`
                  : `${Math.max(12, pos.y - 118)}px`,
                ...(isOnLeftHalf
                  ? { left: `${Math.max(VIEWPORT_MARGIN, pos.x)}px` }
                  : {
                      right: `${Math.max(
                        VIEWPORT_MARGIN,
                        (typeof window !== 'undefined' ? window.innerWidth : 400) -
                          pos.x -
                          FAB_WIDTH
                      )}px`,
                    }),
              }}
              className="fixed z-40 w-[236px] max-w-[calc(100vw-24px)] rounded-2xl bg-[#181529] border border-[#8B5CF6]/70 shadow-[0_14px_38px_rgba(124,58,237,0.38)] p-3 text-left transition-all duration-300"
            >
              <button
                type="button"
                aria-label="Dismiss AI reminder"
                onClick={dismissIdleNudge}
                className="absolute top-2 right-2 w-6 h-6 rounded-md flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
              <div className="flex items-center gap-1.5 pr-5">
                <span
                  aria-hidden="true"
                  className="w-2 h-2 rounded-full bg-emerald-400 motion-safe:animate-pulse shrink-0"
                />
                <p className="text-xs font-bold text-white leading-snug">
                  Need help? Chat with Support
                </p>
              </div>
              <p className="text-[11px] text-zinc-300 mt-1 leading-snug">
                I can explain any command, turn switches ON/OFF, or get your pairing code.
              </p>
              <button
                type="button"
                onClick={() => {
                  setShowIdleNudge(false);
                  setOpen(true);
                }}
                className="mt-2.5 w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#7C3AED] hover:bg-[#6D28D9] text-white text-[11px] font-semibold transition-colors cursor-pointer"
              >
                <Headset className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Open Support</span>
              </button>
            </div>
          )}

          {/* Permanent non-intrusive corner prompt pointing to the AI launcher */}
          {!showIdleNudge && (
            <button
              type="button"
              onClick={() => setOpen(true)}
              aria-label="Need help? Open Support"
              style={{
                top: `${pos.y + 10}px`,
                ...(isOnLeftHalf
                  ? { left: `${pos.x + FAB_WIDTH + 8}px` }
                  : {
                      right: `${Math.max(
                        VIEWPORT_MARGIN,
                        (typeof window !== 'undefined' ? window.innerWidth : 400) - pos.x + 8
                      )}px`,
                    }),
              }}
              className="fixed z-40 inline-flex items-center gap-1.5 max-w-[calc(100vw-88px)] px-2.5 py-1.5 rounded-full bg-[#151522]/95 hover:bg-[#1E1A33] border border-[#8B5CF6]/55 text-[11px] font-semibold text-zinc-100 shadow-[0_8px_24px_rgba(0,0,0,0.5)] transition-colors cursor-pointer whitespace-nowrap"
            >
              {isOnLeftHalf && (
                <ArrowLeft
                  className="w-3.5 h-3.5 text-[#A78BFA] motion-safe:animate-pulse shrink-0"
                  aria-hidden="true"
                />
              )}
              <span className="truncate">Need help?</span>
              {!isOnLeftHalf && (
                <ArrowRight
                  className="w-3.5 h-3.5 text-[#A78BFA] motion-safe:animate-pulse shrink-0"
                  aria-hidden="true"
                />
              )}
            </button>
          )}

          <button
            type="button"
            data-testid="phantom-ai-fab"
            aria-label="Open PHANTOM Support"
            title="Drag to move · Tap for PHANTOM Support"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            style={{
              left: `${pos.x}px`,
              top: `${pos.y}px`,
              width: `${FAB_WIDTH}px`,
              touchAction: 'none',
            }}
            className={`fixed z-40 flex flex-col items-center gap-1 select-none transition-transform ${
              dragging ? 'scale-105 cursor-grabbing' : 'hover:scale-105 active:scale-95 cursor-grab'
            }`}
          >
            <span className="relative flex items-center justify-center">
              <span
                aria-hidden="true"
                className="absolute inset-0 rounded-full bg-[#8B5CF6]/35 motion-safe:animate-ping pointer-events-none"
              />
              <SupportAvatar size="lg" />
            </span>
            <span className="px-2 py-0.5 rounded-full bg-[#151522]/95 border border-[#8B5CF6]/45 text-[9px] font-bold uppercase tracking-wider text-zinc-100 shadow-lg">
              Support
            </span>
          </button>
        </>
      )}

      {/* Chrome-Persisted PHANTOM Support Drawer */}
      {open && (
        <ModalPortal>
          <div
            className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:justify-end sm:p-4 bg-black/55 backdrop-blur-[2px]"
            role="dialog"
            aria-modal="true"
            aria-label="PHANTOM Customer Support"
          >
            {/* Tap outside to minimize — conversation stays saved in Chrome */}
            <button
              type="button"
              aria-label="Minimize support chat"
              onClick={() => {
                setConfirmClear(false);
                setOpen(false);
              }}
              className="fixed inset-0 cursor-default"
            />

            <div className="relative z-10 w-full sm:w-[420px] h-[84dvh] sm:h-[620px] sm:max-h-[86dvh] rounded-t-2xl sm:rounded-2xl bg-[#101018] border border-zinc-800/90 shadow-[0_24px_70px_rgba(0,0,0,0.72)] flex flex-col overflow-hidden">
              {/* Header */}
              <div className="shrink-0 px-4 py-3 bg-gradient-to-r from-[#1A1630] via-[#151524] to-[#12121D] border-b border-zinc-800/85 flex items-center gap-3">
                <SupportAvatar size="md" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <h2 className="text-sm font-semibold text-white truncate">
                      PHANTOM Support
                    </h2>
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[9px] font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/35">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" aria-hidden="true" />
                      Live
                    </span>
                  </div>
                  <p className="text-[11px] text-zinc-400 truncate">
                    {mode === 'guest'
                      ? 'Sign-in, affiliate & live promo help'
                      : 'Live sync, affiliate, payments & bot control'}
                  </p>
                </div>

                {confirmClear ? (
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={handleConfirmedClearChat}
                      className="px-2 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 text-[10px] font-semibold text-white"
                    >
                      Clear
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmClear(false)}
                      className="px-2 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-[10px] font-medium text-zinc-200"
                    >
                      Keep
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmClear(true)}
                    title="Clear saved chat"
                    aria-label="Clear saved chat"
                    className="w-8 h-8 rounded-lg flex items-center justify-center text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800/80 transition-colors"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setConfirmClear(false);
                    setOpen(false);
                  }}
                  title="Minimize chat (keeps history)"
                  aria-label="Minimize support chat"
                  className="w-8 h-8 rounded-lg flex items-center justify-center text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800/80 transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Proactive Account Status Strip */}
              {statusBanner && (
                <div className="shrink-0 px-3.5 py-2 bg-amber-500/10 border-b border-amber-500/25 flex items-center gap-2 text-[11px] text-amber-200">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0 text-amber-300" aria-hidden="true" />
                  <span className="truncate">{statusBanner}</span>
                </div>
              )}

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
                        className={`max-w-[90%] rounded-2xl px-3.5 py-2.5 ${
                          isUser
                            ? 'bg-[#7C3AED] text-white rounded-br-sm'
                            : msg.isError
                            ? 'bg-red-950/55 border border-red-800/60 text-red-100 rounded-bl-sm'
                            : 'bg-[#191926] border border-zinc-800/80 text-zinc-100 rounded-bl-sm'
                        }`}
                      >
                        <SafeMessageText text={msg.text} />

                        {/* Executed Action Badges */}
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

                        {/* Branded Clickable Action / Page / Group Cards */}
                        {msg.links && msg.links.length > 0 && (
                          <div className="mt-2.5 pt-2 border-t border-zinc-700/50 space-y-1.5">
                            {msg.links.map((link, idx) => (
                              <button
                                key={`${link.label}-${idx}`}
                                type="button"
                                onClick={() => handleLinkClick(link)}
                                className="w-full text-left px-3 py-2.5 rounded-xl bg-[#10101A] hover:bg-[#1E1A33] border border-[#8B5CF6]/45 hover:border-[#A78BFA] flex items-center gap-2.5 transition-colors cursor-pointer group"
                              >
                                <div className="w-8 h-8 rounded-lg bg-[#8B5CF6]/15 border border-[#8B5CF6]/35 flex items-center justify-center shrink-0">
                                  {getLinkIcon(link)}
                                </div>
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-1.5">
                                    <span className="text-xs font-semibold text-white truncate">
                                      {link.label}
                                    </span>
                                    {link.badge && (
                                      <span className="px-1.5 py-0.2 rounded bg-[#8B5CF6]/20 text-[9px] font-semibold text-[#C4B5FD] shrink-0">
                                        {link.badge}
                                      </span>
                                    )}
                                  </div>
                                  {link.description && (
                                    <p className="text-[10px] text-zinc-400 truncate mt-0.5">
                                      {link.description}
                                    </p>
                                  )}
                                </div>
                                <ArrowRight className="w-3.5 h-3.5 text-[#A78BFA] shrink-0 group-hover:translate-x-0.5 transition-transform" />
                              </button>
                            ))}
                          </div>
                        )}

                        {/* One-tap Retry button for temporary AI errors */}
                        {msg.isError && msg.retryText && (
                          <div className="mt-2.5 pt-2 border-t border-red-800/40">
                            <button
                              type="button"
                              disabled={sending}
                              onClick={() => void sendMessage(msg.retryText!)}
                              className="inline-flex items-center justify-center gap-1.5 w-full min-h-[36px] px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 disabled:opacity-50 text-white text-xs font-semibold transition-colors cursor-pointer"
                            >
                              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Try Again</span>
                            </button>
                          </div>
                        )}

                        {/* Real Admin WhatsApp Escalation Button — unlocked only after tries/suspension/repeated errors */}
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
                      <div className={`mt-1 px-1 flex items-center gap-2 text-[10px] text-zinc-500 ${isUser ? 'justify-end' : 'justify-start'}`}>
                        {msg.timestamp && (
                          <span className="tabular-nums">
                            {new Date(msg.timestamp).toLocaleTimeString(undefined, {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                        )}
                        {!isUser && !msg.isError && msg.id !== 'welcome' && msg.id !== 'welcome-guest' && (
                          <button
                            type="button"
                            onClick={() => handleCopyMessage(msg.id, msg.text)}
                            aria-label="Copy reply"
                            className="inline-flex items-center gap-1 text-zinc-500 hover:text-zinc-200 transition-colors cursor-pointer"
                          >
                            {copiedId === msg.id ? (
                              <>
                                <Check className="w-3 h-3 text-emerald-400" aria-hidden="true" />
                                <span className="text-emerald-400">Copied</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3 h-3" aria-hidden="true" />
                                <span>Copy</span>
                              </>
                            )}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}

                {showQuickPrompts && (
                  <div className="pt-1 flex flex-wrap gap-1.5">
                    {quickPrompts.map((prompt) => (
                      <button
                        key={prompt}
                        type="button"
                        onClick={() => void sendMessage(prompt)}
                        className="px-2.5 py-1.5 rounded-full text-[11px] font-medium bg-[#181828] hover:bg-[#23233A] border border-zinc-700/75 text-zinc-200 transition-colors cursor-pointer"
                      >
                        {prompt}
                      </button>
                    ))}
                  </div>
                )}

                {sending && (
                  <div className="flex items-start gap-2">
                    <SupportAvatar size="sm" />
                    <div className="max-w-[85%] rounded-2xl px-3.5 py-2.5 text-[13px] leading-relaxed shadow-sm bg-[#191926] border border-zinc-800/80 text-zinc-100 rounded-bl-sm">
                      {streamingText ? (
                        <div>
                          <SafeMessageText text={streamingText} />
                          <span
                            aria-hidden="true"
                            className="inline-block w-1.5 h-3.5 bg-[#A78BFA] ml-1 align-middle animate-pulse rounded-xs"
                          />
                          {streamStatus && (
                            <div className="mt-1.5 inline-flex items-center gap-1.5 text-[10px] text-zinc-400">
                              <Headset className="w-3 h-3 text-[#A78BFA] animate-pulse" />
                              <span>{streamStatus}</span>
                            </div>
                          )}
                        </div>
                      ) : (
                        <div className="text-zinc-300 text-xs inline-flex items-center gap-2">
                          <Headset className="w-3.5 h-3.5 text-[#A78BFA] animate-pulse" />
                          <span>{streamStatus || 'Thinking...'}</span>
                        </div>
                      )}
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
                    placeholder={
                      mode === 'guest'
                        ? "Ask 'which stage am I on?' or 'what did I fill wrong?'"
                        : "Ask anything, pay for a plan, or control your bot..."
                    }
                    aria-label="Message PHANTOM Support"
                    className="flex-1 min-h-[40px] max-h-24 resize-none rounded-xl bg-[#0B0B12] border border-zinc-700/80 focus:border-[#8B5CF6] focus:outline-none px-3 py-2 text-[13px] text-white placeholder:text-zinc-500"
                  />
                  <button
                    type="submit"
                    disabled={sending || !draft.trim()}
                    aria-label="Send message"
                    className="w-10 h-10 rounded-xl shrink-0 bg-[#7C3AED] hover:bg-[#6D28D9] disabled:opacity-45 disabled:cursor-not-allowed text-white flex items-center justify-center transition-colors cursor-pointer"
                  >
                    <Send className="w-4 h-4" />
                  </button>
                </div>
                <div className="mt-1.5 flex items-center justify-between gap-2 text-[10px] text-zinc-500 px-0.5">
                  <span>Private on this device · Enter to send</span>
                  {draft.length > MAX_AI_MESSAGE_LENGTH - 250 && (
                    <span
                      className={`tabular-nums ${
                        draft.length >= MAX_AI_MESSAGE_LENGTH ? 'text-rose-400' : 'text-amber-300'
                      }`}
                    >
                      {draft.length}/{MAX_AI_MESSAGE_LENGTH}
                    </span>
                  )}
                </div>
              </form>
            </div>
          </div>
        </ModalPortal>
      )}
    </>
  );
}
