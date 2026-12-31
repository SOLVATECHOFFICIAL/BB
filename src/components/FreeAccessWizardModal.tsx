import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Bell,
  CalendarClock,
  CalendarDays,
  CheckCircle2,
  Loader2,
  MessageCircle,
  PauseCircle,
  Send,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { ModalPortal } from './ModalPortal';
import { ToggleSwitch } from './ToggleSwitch';
import type {
  FreeAccessAdminStatus,
  FreeAccessChatMessage,
  FreeAccessDailyMessage,
  FreeAccessDraft,
  FreeAccessPublicStatus,
} from '../utils/freeAccess';
import { formatLagosDateTime } from '../utils/freeAccessSchedule';

interface FreeAccessWizardModalProps {
  open: boolean;
  adminBotConnected: boolean;
  authFetch: (input: string, init?: RequestInit) => Promise<Response>;
  onClose: () => void;
  onSchedulesSaved?: (adminStatus: FreeAccessAdminStatus, addedCount: number) => void;
  onActivated: (payload: {
    status: FreeAccessPublicStatus;
    adminStatus?: FreeAccessAdminStatus;
    inAppNotificationSent: boolean;
    inAppNotificationError: string | null;
    whatsappJobId: string | null;
    whatsappError: string | null;
    queuedReconnects: number;
  }) => void;
}

const INITIAL_AI_PROMPT: FreeAccessChatMessage = {
  role: 'assistant',
  content:
    'What are you doing? Tell me the event (for example, "New Year\'s Eve") — you can turn it ON now or ask me to schedule automatic Lagos-time ON/OFF windows (like "4 PM to 6 PM, then ON at midnight for New Year\'s Day until further notice"). Scheduled auto-ON sends in-app + push notifications only, never WhatsApp.',
};

export function FreeAccessWizardModal({
  open,
  adminBotConnected,
  authFetch,
  onClose,
  onSchedulesSaved,
  onActivated,
}: FreeAccessWizardModalProps) {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [messages, setMessages] = useState<FreeAccessChatMessage[]>([INITIAL_AI_PROMPT]);
  const [inputText, setInputText] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [draft, setDraft] = useState<FreeAccessDraft>({
    title: '',
    announcementMessage: '',
    whatsappMessage: '',
    dailyMessages: [],
    plannedDurationLabel: null,
    schedules: [],
    rejectedSchedules: [],
  });
  const [notifyInApp, setNotifyInApp] = useState(true);
  const [notifyWhatsapp, setNotifyWhatsapp] = useState(false);
  const [activating, setActivating] = useState(false);
  const [savingSchedules, setSavingSchedules] = useState(false);
  const [activateError, setActivateError] = useState<string | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  // Always start completely fresh each time the wizard opens
  useEffect(() => {
    if (!open) return;
    setStep(1);
    setMessages([INITIAL_AI_PROMPT]);
    setInputText('');
    setAiLoading(false);
    setAiError(null);
    setDraft({
      title: '',
      announcementMessage: '',
      whatsappMessage: '',
      dailyMessages: [],
      plannedDurationLabel: null,
      schedules: [],
      rejectedSchedules: [],
    });
    setNotifyInApp(true);
    setNotifyWhatsapp(false);
    setActivating(false);
    setSavingSchedules(false);
    setActivateError(null);
  }, [open]);

  useEffect(() => {
    if (open && step === 1) {
      chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [open, step, messages, aiLoading]);

  if (!open) return null;

  const canContinueFromStep1 =
    draft.title.trim().length >= 2 && draft.announcementMessage.trim().length >= 5;

  const handleSendChat = async () => {
    const trimmed = inputText.trim();
    if (!trimmed || aiLoading) return;
    setAiError(null);
    const nextHistory: FreeAccessChatMessage[] = [...messages, { role: 'user', content: trimmed }];
    setMessages(nextHistory);
    setInputText('');
    setAiLoading(true);
    try {
      const res = await authFetch('/api/admin/free-access/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: nextHistory }),
      });
      const data = (await res.json()) as {
        reply?: string;
        draft?: FreeAccessDraft;
        error?: string;
      };
      if (!res.ok) {
        setAiError(data.error || 'Could not reach the AI assistant right now.');
        return;
      }
      if (data.reply) {
        setMessages((prev) => [...prev, { role: 'assistant', content: data.reply! }]);
      }
      if (data.draft) {
        setDraft({
          title: data.draft.title || '',
          announcementMessage: data.draft.announcementMessage || '',
          whatsappMessage: data.draft.whatsappMessage || data.draft.announcementMessage || '',
          dailyMessages: Array.isArray(data.draft.dailyMessages) ? data.draft.dailyMessages : [],
          plannedDurationLabel: data.draft.plannedDurationLabel ?? null,
          schedules: Array.isArray(data.draft.schedules) ? data.draft.schedules : [],
          rejectedSchedules: Array.isArray(data.draft.rejectedSchedules)
            ? data.draft.rejectedSchedules
            : [],
        });
      }
    } catch {
      setAiError('Network error while talking with the AI assistant.');
    } finally {
      setAiLoading(false);
    }
  };

  const handleSaveSchedulesOnly = async () => {
    if (savingSchedules || !draft.schedules || draft.schedules.length === 0) return;
    setAiError(null);
    setSavingSchedules(true);
    try {
      const res = await authFetch('/api/admin/free-access/schedules/batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ schedules: draft.schedules }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        added?: unknown[];
        rejected?: Array<{ title: string; error: string }>;
        adminStatus?: FreeAccessAdminStatus;
        error?: string;
      };
      if (!res.ok || !data.adminStatus) {
        setAiError(data.error || 'Could not save the drafted schedules.');
        return;
      }
      window.dispatchEvent(
        new CustomEvent('phantom:free-access-schedule-update', {
          detail: { updatedAt: data.adminStatus.updatedAt },
        })
      );
      onSchedulesSaved?.(data.adminStatus, Array.isArray(data.added) ? data.added.length : 0);
      onClose();
    } catch {
      setAiError('Network error while saving AI schedules.');
    } finally {
      setSavingSchedules(false);
    }
  };

  const handleActivate = async () => {
    if (activating) return;
    setActivateError(null);
    setActivating(true);
    try {
      const res = await authFetch('/api/admin/free-access/activate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: draft.title.trim(),
          announcementMessage: draft.announcementMessage.trim(),
          whatsappMessage: (draft.whatsappMessage || draft.announcementMessage).trim(),
          dailyMessages: draft.dailyMessages,
          plannedDurationLabel: draft.plannedDurationLabel,
          notifyInApp,
          notifyWhatsapp,
          schedules: draft.schedules || [],
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        status?: FreeAccessPublicStatus;
        adminStatus?: FreeAccessAdminStatus;
        inAppNotificationSent?: boolean;
        inAppNotificationError?: string | null;
        whatsappJobId?: string | null;
        whatsappError?: string | null;
        queuedReconnects?: number;
        error?: string;
      };
      if (!res.ok || !data.status) {
        setActivateError(data.error || 'Could not turn on Global Free Access.');
        return;
      }
      onActivated({
        status: data.status,
        adminStatus: data.adminStatus,
        inAppNotificationSent: Boolean(data.inAppNotificationSent),
        inAppNotificationError: data.inAppNotificationError ?? null,
        whatsappJobId: data.whatsappJobId ?? null,
        whatsappError: data.whatsappError ?? null,
        queuedReconnects: Number(data.queuedReconnects) || 0,
      });
    } catch {
      setActivateError('Network error while activating Global Free Access.');
    } finally {
      setActivating(false);
    }
  };

  const updateDailyMessage = (index: number, patch: Partial<FreeAccessDailyMessage>) => {
    setDraft((prev) => ({
      ...prev,
      dailyMessages: prev.dailyMessages.map((item, i) =>
        i === index ? { ...item, ...patch } : item
      ),
    }));
  };

  return (
    <ModalPortal>
      <div
        className="fixed inset-0 z-[90] flex items-center justify-center bg-black/75 backdrop-blur-sm p-3 sm:p-5"
        role="dialog"
        aria-modal="true"
        aria-labelledby="free-access-wizard-title"
        data-testid="free-access-wizard-modal"
      >
        <div className="w-full max-w-2xl max-h-[90vh] flex flex-col rounded-2xl bg-[#111118] border border-emerald-500/35 shadow-[0_24px_80px_rgba(0,0,0,0.65)] overflow-hidden">
          {/* Header */}
          <div className="px-5 py-4 border-b border-zinc-800/90 flex items-center justify-between gap-3 shrink-0 bg-[#14141F]">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <Sparkles className="w-4.5 h-4.5 text-emerald-400 shrink-0" aria-hidden="true" />
                <h2
                  id="free-access-wizard-title"
                  className="text-sm sm:text-base font-bold text-white truncate"
                >
                  Turn ON Global Free Access
                </h2>
              </div>
              <p className="text-[11px] text-zinc-400 mt-0.5">
                Step {step} of 3 ·{' '}
                {step === 1
                  ? 'Plan message with AI'
                  : step === 2
                  ? 'Choose notification channels'
                  : 'Review & activate'}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              disabled={activating}
              className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800/80 transition-colors cursor-pointer"
              aria-label="Close wizard"
            >
              <X className="w-4.5 h-4.5" />
            </button>
          </div>

          {/* Step progress bar */}
          <div className="grid grid-cols-3 gap-1 px-5 py-2.5 border-b border-zinc-800/70 bg-[#0F0F16] shrink-0">
            {[
              { id: 1, label: '1. AI Chat' },
              { id: 2, label: '2. Channels' },
              { id: 3, label: '3. Turn ON' },
            ].map((s) => (
              <div
                key={s.id}
                className={`text-center text-[11px] font-semibold py-1 rounded-lg border transition-colors ${
                  step === s.id
                    ? 'bg-emerald-500/15 border-emerald-400/45 text-emerald-300'
                    : step > s.id
                    ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-200/80'
                    : 'bg-zinc-900/60 border-zinc-800 text-zinc-500'
                }`}
              >
                {s.label}
              </div>
            ))}
          </div>

          {/* Body */}
          <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
            {step === 1 && (
              <>
                <div className="rounded-xl bg-[#0B0B11] border border-zinc-800/90 p-3 space-y-3 max-h-[260px] overflow-y-auto">
                  {messages.map((m, idx) => (
                    <div
                      key={idx}
                      className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
                    >
                      <div
                        className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-xs sm:text-[13px] leading-relaxed whitespace-pre-wrap ${
                          m.role === 'user'
                            ? 'bg-emerald-600/90 text-white rounded-br-sm'
                            : 'bg-zinc-800/90 text-zinc-100 border border-zinc-700/70 rounded-bl-sm'
                        }`}
                      >
                        {m.content}
                      </div>
                    </div>
                  ))}
                  {aiLoading && (
                    <div className="flex justify-start">
                      <div className="inline-flex items-center gap-2 rounded-2xl rounded-bl-sm bg-zinc-800/90 border border-zinc-700/70 px-3.5 py-2 text-xs text-zinc-300">
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-400" />
                        Thinking...
                      </div>
                    </div>
                  )}
                  <div ref={chatEndRef} />
                </div>

                <div className="flex items-end gap-2">
                  <textarea
                    rows={2}
                    value={inputText}
                    onChange={(e) => setInputText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        void handleSendChat();
                      }
                    }}
                    placeholder='e.g. "New Year 2027 — keep on for 2 days. Today say New Year’s Eve, tomorrow say Happy New Year 2027."'
                    className="flex-1 resize-none rounded-xl bg-zinc-900 border border-zinc-700/80 px-3.5 py-2.5 text-xs sm:text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-emerald-400/70"
                    data-testid="free-access-chat-input"
                  />
                  <button
                    type="button"
                    onClick={() => void handleSendChat()}
                    disabled={!inputText.trim() || aiLoading}
                    className="shrink-0 h-[44px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 disabled:cursor-not-allowed text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                    data-testid="free-access-chat-send"
                  >
                    <Send className="w-3.5 h-3.5" />
                    Send
                  </button>
                </div>

                {aiError && (
                  <p className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-xl px-3 py-2">
                    {aiError}
                  </p>
                )}

                {/* Draft preview */}
                <div className="rounded-xl bg-[#151520] border border-zinc-800 p-3.5 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-300">
                      Announcement Draft
                    </span>
                    {draft.plannedDurationLabel && (
                      <span className="text-[11px] text-zinc-400">
                        Duration: {draft.plannedDurationLabel}
                      </span>
                    )}
                  </div>
                  <div className="space-y-2">
                    <input
                      type="text"
                      value={draft.title}
                      onChange={(e) => setDraft((prev) => ({ ...prev, title: e.target.value }))}
                      placeholder="Event title (e.g. New Year 2027 Free Access)"
                      className="w-full rounded-lg bg-zinc-900 border border-zinc-700/80 px-3 py-2 text-xs sm:text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-emerald-400/70"
                    />
                    <textarea
                      rows={3}
                      value={draft.announcementMessage}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          announcementMessage: e.target.value,
                        }))
                      }
                      placeholder="Chat with AI above or write the announcement message explaining why access is free and that existing plans are safely paused."
                      className="w-full resize-none rounded-lg bg-zinc-900 border border-zinc-700/80 px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-emerald-400/70"
                    />
                  </div>

                  {draft.dailyMessages.length > 0 && (
                    <div className="space-y-2 pt-1 border-t border-zinc-800/80">
                      <p className="text-[11px] font-semibold text-zinc-300 flex items-center gap-1.5">
                        <CalendarDays className="w-3.5 h-3.5 text-emerald-400" />
                        Multi-day schedule
                      </p>
                      <div className="space-y-2">
                        {draft.dailyMessages.map((dm, idx) => (
                          <div
                            key={`${dm.dayOffset}-${idx}`}
                            className="rounded-lg bg-zinc-900/90 border border-zinc-800 p-2.5 space-y-1.5"
                          >
                            <div className="flex items-center justify-between gap-2 text-[11px]">
                              <span className="font-semibold text-emerald-300">
                                Day {dm.dayOffset + 1} · {dm.label}
                              </span>
                            </div>
                            <textarea
                              rows={2}
                              value={dm.message}
                              onChange={(e) => updateDailyMessage(idx, { message: e.target.value })}
                              className="w-full resize-none rounded-md bg-zinc-950/70 border border-zinc-800 px-2.5 py-1.5 text-xs text-zinc-200 focus:outline-none focus:border-emerald-400/60"
                            />
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {((draft.schedules && draft.schedules.length > 0) ||
                    (draft.rejectedSchedules && draft.rejectedSchedules.length > 0)) && (
                    <div className="space-y-2 pt-2 border-t border-zinc-800/80">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-[11px] font-semibold text-emerald-300 flex items-center gap-1.5">
                          <CalendarClock className="w-3.5 h-3.5" />
                          AI-Drafted Schedule (Lagos · WAT · no WhatsApp)
                        </p>
                        {draft.schedules && draft.schedules.length > 0 && (
                          <button
                            type="button"
                            onClick={() => void handleSaveSchedulesOnly()}
                            disabled={savingSchedules}
                            data-testid="free-access-save-ai-schedules-btn"
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600/90 hover:bg-emerald-500 disabled:opacity-50 text-white text-[11px] font-semibold cursor-pointer"
                          >
                            {savingSchedules && <Loader2 className="w-3 h-3 animate-spin" />}
                            Save Schedule{draft.schedules.length > 1 ? 's' : ''} Only
                          </button>
                        )}
                      </div>

                      {draft.schedules && draft.schedules.length > 0 && (
                        <div className="space-y-1.5">
                          {draft.schedules.map((s, idx) => (
                            <div
                              key={`${s.title}-${idx}`}
                              className="rounded-lg bg-zinc-900/90 border border-emerald-500/25 px-2.5 py-2 flex items-start justify-between gap-2 text-[11px]"
                            >
                              <div className="min-w-0 space-y-0.5">
                                <p className="font-semibold text-white truncate">{s.title}</p>
                                <p className="text-zinc-300">
                                  {s.kind === 'close_live'
                                    ? `Live switch OFF: ${formatLagosDateTime(s.endAt)}`
                                    : `ON: ${formatLagosDateTime(s.startAt)} → ${
                                        s.endAt
                                          ? `OFF: ${formatLagosDateTime(s.endAt)}`
                                          : 'Until further notice'
                                      }`}
                                </p>
                              </div>
                              <button
                                type="button"
                                onClick={() =>
                                  setDraft((prev) => ({
                                    ...prev,
                                    schedules: (prev.schedules || []).filter((_, i) => i !== idx),
                                  }))
                                }
                                className="p-1 rounded text-zinc-400 hover:text-rose-300 hover:bg-rose-500/10 cursor-pointer shrink-0"
                                aria-label="Remove drafted schedule"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}

                      {draft.rejectedSchedules && draft.rejectedSchedules.length > 0 && (
                        <div className="space-y-1">
                          {draft.rejectedSchedules.map((rej, idx) => (
                            <div
                              key={`${rej.title}-${idx}`}
                              className="rounded-lg bg-rose-500/10 border border-rose-500/30 px-2.5 py-1.5 flex items-start gap-2 text-[11px] text-rose-200"
                            >
                              <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-rose-300" />
                              <span>
                                Skipped <strong>{rej.title}</strong>: {rej.error}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </>
            )}

            {step === 2 && (
              <div className="space-y-3">
                <p className="text-xs text-zinc-400 leading-relaxed">
                  Choose where to send this announcement when you turn Global Free Access ON.
                </p>

                {/* Website App Notification — ON by default */}
                <div className="rounded-xl bg-[#151520] border border-emerald-500/30 p-4 flex items-center justify-between gap-4">
                  <div className="flex items-start gap-3 min-w-0">
                    <div className="w-9 h-9 rounded-lg bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center shrink-0">
                      <Bell className="w-4.5 h-4.5 text-emerald-300" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-white">Website App Notification</p>
                      <p className="text-xs text-zinc-400 mt-0.5 leading-relaxed">
                        On by default. Delivers this message to every user&apos;s app notification
                        feed and web push subscribers.
                      </p>
                    </div>
                  </div>
                  <ToggleSwitch
                    checked={notifyInApp}
                    onChange={setNotifyInApp}
                    label="Website App Notification"
                    testId="free-access-notify-inapp-toggle"
                  />
                </div>

                {/* WhatsApp Broadcast — OFF by default */}
                <div className="rounded-xl bg-[#151520] border border-zinc-800 p-4 space-y-3">
                  <div className="flex items-center justify-between gap-4">
                    <div className="flex items-start gap-3 min-w-0">
                      <div className="w-9 h-9 rounded-lg bg-zinc-800 border border-zinc-700 flex items-center justify-center shrink-0">
                        <MessageCircle className="w-4.5 h-4.5 text-zinc-200" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-white">WhatsApp Broadcast</p>
                        <p className="text-xs text-zinc-400 mt-0.5 leading-relaxed">
                          Off by default. When turned on, sends the message with your website link
                          preview through your connected WhatsApp bot.
                        </p>
                        {!adminBotConnected && (
                          <p className="text-[11px] text-amber-300 mt-1">
                            Your admin WhatsApp bot is currently offline — link it first if you want
                            to send WhatsApp messages.
                          </p>
                        )}
                      </div>
                    </div>
                    <ToggleSwitch
                      checked={notifyWhatsapp}
                      onChange={setNotifyWhatsapp}
                      label="WhatsApp Broadcast"
                      testId="free-access-notify-whatsapp-toggle"
                    />
                  </div>
                  {notifyWhatsapp && (
                    <div className="space-y-1.5 pt-2 border-t border-zinc-800/80">
                      <label className="text-[11px] font-semibold text-zinc-300">
                        WhatsApp message (includes link preview)
                      </label>
                      <textarea
                        rows={4}
                        value={draft.whatsappMessage}
                        onChange={(e) =>
                          setDraft((prev) => ({ ...prev, whatsappMessage: e.target.value }))
                        }
                        className="w-full resize-none rounded-lg bg-zinc-900 border border-zinc-700/80 px-3 py-2 text-xs text-zinc-100 focus:outline-none focus:border-emerald-400/70"
                      />
                    </div>
                  )}
                </div>
              </div>
            )}

            {step === 3 && (
              <div className="space-y-3">
                <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/35 p-4 space-y-2">
                  <div className="flex items-center gap-2 text-emerald-300">
                    <PauseCircle className="w-4.5 h-4.5 shrink-0" />
                    <h3 className="text-sm font-bold">{draft.title}</h3>
                  </div>
                  <p className="text-xs text-zinc-100 leading-relaxed whitespace-pre-wrap">
                    {draft.announcementMessage}
                  </p>
                  {draft.plannedDurationLabel && (
                    <p className="text-[11px] text-emerald-200/85">
                      Planned duration: {draft.plannedDurationLabel} (stays on until you switch it
                      OFF)
                    </p>
                  )}
                </div>

                {draft.dailyMessages.length > 0 && (
                  <div className="rounded-xl bg-[#151520] border border-zinc-800 p-3.5 space-y-2">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-zinc-300">
                      Automatic Daily Messages
                    </p>
                    {draft.dailyMessages.map((dm, idx) => (
                      <div key={idx} className="text-xs text-zinc-300">
                        <span className="font-semibold text-emerald-300">
                          Day {dm.dayOffset + 1} ({dm.label}):
                        </span>{' '}
                        {dm.message}
                      </div>
                    ))}
                  </div>
                )}

                <div className="rounded-xl bg-[#151520] border border-zinc-800 p-3.5 space-y-2 text-xs text-zinc-300">
                  <p className="font-semibold text-white">What happens right now:</p>
                  <ul className="space-y-1.5 list-disc list-inside text-zinc-300">
                    <li>Every non-suspended user gets full free access immediately.</li>
                    <li>
                      Active paid &amp; trial users freeze to the exact second and resume right
                      where they stopped when turned OFF.
                    </li>
                    <li>
                      New signups &amp; purchases during the event also stay paused until turned
                      OFF.
                    </li>
                    <li>
                      Website app notification:{' '}
                      <strong className={notifyInApp ? 'text-emerald-300' : 'text-zinc-400'}>
                        {notifyInApp ? 'ON' : 'OFF'}
                      </strong>
                    </li>
                    <li>
                      WhatsApp broadcast:{' '}
                      <strong className={notifyWhatsapp ? 'text-emerald-300' : 'text-zinc-400'}>
                        {notifyWhatsapp ? 'ON (link preview included)' : 'OFF'}
                      </strong>
                    </li>
                    {draft.schedules && draft.schedules.length > 0 && (
                      <li>
                        Follow-up schedule:{' '}
                        <strong className="text-emerald-300">
                          {draft.schedules.length} Lagos-time rule
                          {draft.schedules.length > 1 ? 's' : ''} will also be saved (in-app + push
                          only)
                        </strong>
                      </li>
                    )}
                  </ul>
                </div>

                {activateError && (
                  <p className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-xl px-3 py-2">
                    {activateError}
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Footer */}
          <div className="px-5 py-3.5 border-t border-zinc-800/90 bg-[#14141F] flex items-center justify-between gap-3 shrink-0">
            <button
              type="button"
              onClick={() => {
                if (step === 1) onClose();
                else setStep((prev) => (prev === 3 ? 2 : 1));
              }}
              disabled={activating}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-semibold transition-colors cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              {step === 1 ? 'Cancel' : 'Back'}
            </button>

            {step < 3 ? (
              <button
                type="button"
                onClick={() => setStep((prev) => (prev === 1 ? 2 : 3))}
                disabled={step === 1 && !canContinueFromStep1}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 disabled:cursor-not-allowed text-white text-xs font-bold transition-colors cursor-pointer"
                data-testid="free-access-continue-btn"
              >
                Continue
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void handleActivate()}
                disabled={activating}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold transition-colors cursor-pointer"
                data-testid="free-access-activate-btn"
              >
                {activating ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Turning ON...
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Turn ON Free Access
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      </div>
    </ModalPortal>
  );
}
