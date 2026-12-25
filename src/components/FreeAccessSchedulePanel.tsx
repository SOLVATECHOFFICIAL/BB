import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Bell,
  CalendarClock,
  Clock3,
  Loader2,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { ToggleSwitch } from './ToggleSwitch';
import type { FreeAccessAdminStatus } from '../utils/freeAccess';
import {
  evaluateFreeAccessSchedules,
  formatCountdownDuration,
  formatLagosDateTime,
  formatLagosInputValue,
  validateFreeAccessScheduleCandidate,
  type FreeAccessScheduleItem,
  type FreeAccessScheduleKind,
} from '../utils/freeAccessSchedule';

interface FreeAccessSchedulePanelProps {
  freeAccess: FreeAccessAdminStatus | null;
  authFetch: (input: string, init?: RequestInit) => Promise<Response>;
  onUpdated: (adminStatus: FreeAccessAdminStatus) => void;
  onNotice: (notice: { tone: 'ok' | 'error'; text: string }) => void;
}

const DEFAULT_ANNOUNCEMENT =
  'Everyone gets free access right now! If you already have a plan, your licence time is safely paused and resumes from the exact second it stopped when this event ends.';

export function FreeAccessSchedulePanel({
  freeAccess,
  authFetch,
  onUpdated,
  onNotice,
}: FreeAccessSchedulePanelProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [kind, setKind] = useState<FreeAccessScheduleKind>('window');
  const [title, setTitle] = useState('');
  const [announcementMessage, setAnnouncementMessage] = useState(DEFAULT_ANNOUNCEMENT);
  const [startInput, setStartInput] = useState('');
  const [endInput, setEndInput] = useState('');
  const [untilFurtherNotice, setUntilFurtherNotice] = useState(false);
  const [notifyInApp, setNotifyInApp] = useState(true);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const switchIsOn = Boolean(freeAccess?.active);
  const schedules = freeAccess?.schedules || [];
  const hasCloseLive = schedules.some((s) => s.kind === 'close_live');
  const needsLiveTick = formOpen || switchIsOn || schedules.length > 0;

  useEffect(() => {
    if (!needsLiveTick) return;
    setNowMs(Date.now());
    const timer = setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      setNowMs(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, [needsLiveTick]);

  const evaluation = useMemo(
    () =>
      evaluateFreeAccessSchedules({
        schedules,
        isSwitchCurrentlyOn: switchIsOn,
        nowMs,
      }),
    [schedules, switchIsOn, nowMs]
  );

  const liveValidation = useMemo(() => {
    if (!formOpen) return null;
    if (kind === 'window' && !startInput) return null;
    if (kind === 'close_live' && !endInput) return null;
    if (kind === 'window' && !untilFurtherNotice && !endInput) return null;
    const targetItem = editingId ? schedules.find((s) => s.id === editingId) : null;
    return validateFreeAccessScheduleCandidate({
      candidate: {
        kind,
        title: title.trim() || (kind === 'close_live' ? 'Scheduled Auto-OFF' : 'Global Free Access'),
        announcementMessage: announcementMessage.trim() || DEFAULT_ANNOUNCEMENT,
        startAt: kind === 'close_live' ? null : startInput,
        endAt: kind === 'window' && untilFurtherNotice ? null : endInput,
        notifyInApp,
      },
      existingSchedules: schedules,
      isSwitchCurrentlyOn: switchIsOn,
      nowMs,
      ignoreId: editingId,
      allowExistingStartInPast: Boolean(targetItem?.onFiredAt),
    });
  }, [
    formOpen,
    kind,
    startInput,
    endInput,
    untilFurtherNotice,
    title,
    announcementMessage,
    notifyInApp,
    schedules,
    switchIsOn,
    nowMs,
    editingId,
  ]);

  const openAddForm = () => {
    const baseMs = Date.now();
    const defaultStart = baseMs + 10 * 60_000;
    const defaultEnd = baseMs + 2 * 60 * 60_000;
    setEditingId(null);
    setKind(switchIsOn && !hasCloseLive ? 'close_live' : 'window');
    setTitle('');
    setAnnouncementMessage(DEFAULT_ANNOUNCEMENT);
    setStartInput(formatLagosInputValue(defaultStart));
    setEndInput(formatLagosInputValue(defaultEnd));
    setUntilFurtherNotice(false);
    setNotifyInApp(true);
    setFormError(null);
    setFormOpen(true);
  };

  const openEditForm = (item: FreeAccessScheduleItem) => {
    setEditingId(item.id);
    setKind(item.kind);
    setTitle(item.title);
    setAnnouncementMessage(item.announcementMessage || DEFAULT_ANNOUNCEMENT);
    setStartInput(item.startAt ? formatLagosInputValue(item.startAt) : '');
    setEndInput(item.endAt ? formatLagosInputValue(item.endAt) : '');
    setUntilFurtherNotice(item.kind === 'window' && !item.endAt);
    setNotifyInApp(item.notifyInApp !== false);
    setFormError(null);
    setFormOpen(true);
  };

  const closeForm = () => {
    if (saving) return;
    setFormOpen(false);
    setEditingId(null);
    setFormError(null);
  };

  const handleSave = async () => {
    if (saving) return;
    setFormError(null);

    const payload = {
      kind,
      title:
        title.trim() || (kind === 'close_live' ? 'Scheduled Auto-OFF' : 'Global Free Access'),
      announcementMessage: announcementMessage.trim() || DEFAULT_ANNOUNCEMENT,
      startAt: kind === 'close_live' ? null : startInput,
      endAt: kind === 'window' && untilFurtherNotice ? null : endInput,
      notifyInApp,
      source: 'manual' as const,
    };

    const targetItem = editingId ? schedules.find((s) => s.id === editingId) : null;
    const check = validateFreeAccessScheduleCandidate({
      candidate: payload,
      existingSchedules: schedules,
      isSwitchCurrentlyOn: switchIsOn,
      nowMs: Date.now(),
      ignoreId: editingId,
      allowExistingStartInPast: Boolean(targetItem?.onFiredAt),
    });
    if (!check.ok) {
      setFormError(check.error || 'Please fix the schedule details.');
      return;
    }

    setSaving(true);
    try {
      const url = editingId
        ? `/api/admin/free-access/schedules/${encodeURIComponent(editingId)}`
        : '/api/admin/free-access/schedules';
      const res = await authFetch(url, {
        method: editingId ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        adminStatus?: FreeAccessAdminStatus;
        error?: string;
      };
      if (!res.ok || !data.adminStatus) {
        setFormError(data.error || 'Could not save schedule.');
        return;
      }
      onUpdated(data.adminStatus);
      window.dispatchEvent(
        new CustomEvent('phantom:free-access-schedule-update', {
          detail: { updatedAt: data.adminStatus.updatedAt },
        })
      );
      onNotice({
        tone: 'ok',
        text: editingId
          ? 'Schedule updated.'
          : 'Schedule added (Nigeria / Lagos time · no WhatsApp broadcast).',
      });
      setFormOpen(false);
      setEditingId(null);
    } catch {
      setFormError('Network error while saving schedule.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (deletingId) return;
    setDeletingId(id);
    try {
      const res = await authFetch(`/api/admin/free-access/schedules/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      const data = (await res.json()) as {
        ok?: boolean;
        adminStatus?: FreeAccessAdminStatus;
        error?: string;
      };
      if (!res.ok || !data.adminStatus) {
        onNotice({ tone: 'error', text: data.error || 'Could not remove schedule.' });
        return;
      }
      onUpdated(data.adminStatus);
      window.dispatchEvent(
        new CustomEvent('phantom:free-access-schedule-update', {
          detail: { updatedAt: data.adminStatus.updatedAt },
        })
      );
      onNotice({ tone: 'ok', text: 'Schedule removed.' });
    } catch {
      onNotice({ tone: 'error', text: 'Network error while removing schedule.' });
    } finally {
      setDeletingId(null);
    }
  };

  const minInputValue = formatLagosInputValue(nowMs + 60_000);
  const nextAction = evaluation.nextAction;

  return (
    <section
      data-testid="admin-free-access-schedule-panel"
      className="rounded-2xl bg-[#12121A] border border-zinc-800/90 p-4 sm:p-5 space-y-4"
    >
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-zinc-800/80 border border-zinc-700/80 flex items-center justify-center shrink-0">
            <CalendarClock className="w-4.5 h-4.5 text-emerald-300" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-semibold text-white">Auto Schedule (Lagos · WAT)</h3>
              <span className="text-[11px] font-mono text-zinc-400">
                {formatLagosDateTime(nowMs)}
              </span>
            </div>
            <p className="text-xs text-zinc-400 mt-0.5 leading-relaxed">
              Strict alternating ON → OFF windows with zero overlaps and no past times. Auto-ON
              sends in-app + push notifications only (never WhatsApp).
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={formOpen && !editingId ? closeForm : openAddForm}
          data-testid="free-access-add-schedule-btn"
          className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600/90 hover:bg-emerald-500 text-white text-xs font-semibold transition-colors shrink-0 cursor-pointer"
        >
          {formOpen && !editingId ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
          {formOpen && !editingId ? 'Close' : 'Add Schedule'}
        </button>
      </div>

      {/* Next Armed Action Banner */}
      {nextAction && (
        <div
          data-testid="free-access-next-action-banner"
          className={`rounded-xl border px-3.5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
            nextAction.type === 'on'
              ? 'bg-emerald-500/10 border-emerald-400/35'
              : 'bg-amber-500/10 border-amber-400/35'
          }`}
        >
          <div className="min-w-0 flex items-start gap-2.5">
            <Clock3
              className={`w-4 h-4 shrink-0 mt-0.5 ${
                nextAction.type === 'on' ? 'text-emerald-300' : 'text-amber-300'
              }`}
            />
            <div className="min-w-0">
              <p
                className={`text-xs font-semibold ${
                  nextAction.type === 'on' ? 'text-emerald-200' : 'text-amber-200'
                }`}
              >
                Next Auto-{nextAction.type === 'on' ? 'ON' : 'OFF'}: {nextAction.title}
              </p>
              <p className="text-[11px] text-zinc-300 mt-0.5">{nextAction.label}</p>
            </div>
          </div>
          <span
            className={`text-xs font-mono font-bold tabular-nums shrink-0 ${
              nextAction.type === 'on' ? 'text-emerald-300' : 'text-amber-300'
            }`}
          >
            {nextAction.atMs > nowMs
              ? `in ${formatCountdownDuration(nextAction.atMs - nowMs)}`
              : 'Running now...'}
          </span>
        </div>
      )}

      {/* Add / Edit Inline Form */}
      {formOpen && (
        <div
          data-testid="free-access-schedule-form"
          className="rounded-xl bg-[#0D0D14] border border-zinc-700/80 p-4 space-y-3"
        >
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-bold uppercase tracking-wider text-zinc-200">
              {editingId ? 'Edit Schedule' : 'New Schedule (Africa/Lagos)'}
            </p>
            <button
              type="button"
              onClick={closeForm}
              className="p-1 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800 cursor-pointer"
              aria-label="Close schedule form"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {!editingId && (
            <div className="flex flex-wrap gap-2">
              {switchIsOn && !hasCloseLive && (
                <button
                  type="button"
                  onClick={() => setKind('close_live')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                    kind === 'close_live'
                      ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                      : 'bg-zinc-900 border-zinc-700 text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  Turn OFF Live Switch First
                </button>
              )}
              <button
                type="button"
                onClick={() => setKind('window')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                  kind === 'window'
                    ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200'
                    : 'bg-zinc-900 border-zinc-700 text-zinc-400 hover:text-zinc-200'
                }`}
              >
                ON → OFF Window
              </button>
            </div>
          )}

          {!switchIsOn && (
            <p className="text-[11px] text-zinc-400">
              The switch is currently OFF, so the next schedule starts with ON and closes with an
              OFF time (or &ldquo;Until further notice&rdquo; if it is the last schedule).
            </p>
          )}

          <div className="space-y-1">
            <label className="text-[11px] font-medium text-zinc-300">Title</label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={
                kind === 'close_live'
                  ? 'e.g. End Live Christmas Eve Event'
                  : 'e.g. Christmas Day Free Access'
              }
              className="w-full rounded-lg bg-zinc-900 border border-zinc-700/80 px-3 py-2 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-emerald-400/70"
            />
          </div>

          <div className={`grid gap-3 ${kind === 'window' ? 'sm:grid-cols-2' : 'grid-cols-1'}`}>
            {kind === 'window' && (
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-zinc-300">
                  Turn ON at (Lagos / WAT)
                </label>
                <input
                  type="datetime-local"
                  value={startInput}
                  min={minInputValue}
                  onChange={(e) => setStartInput(e.target.value)}
                  data-testid="free-access-schedule-start-input"
                  className="w-full rounded-lg bg-zinc-900 border border-zinc-700/80 px-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-400/70"
                />
              </div>
            )}

            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <label className="text-[11px] font-medium text-zinc-300">
                  Turn OFF at (Lagos / WAT)
                </label>
                {kind === 'window' && (
                  <label className="inline-flex items-center gap-1.5 text-[11px] text-zinc-400 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={untilFurtherNotice}
                      onChange={(e) => setUntilFurtherNotice(e.target.checked)}
                      className="rounded border-zinc-600 accent-emerald-500"
                    />
                    Until further notice
                  </label>
                )}
              </div>
              {kind === 'window' && untilFurtherNotice ? (
                <div className="rounded-lg bg-zinc-900/60 border border-zinc-800 px-3 py-2 text-xs text-zinc-400">
                  Stays ON until you turn it OFF (only allowed as the last schedule)
                </div>
              ) : (
                <input
                  type="datetime-local"
                  value={endInput}
                  min={kind === 'window' && startInput ? startInput : minInputValue}
                  onChange={(e) => setEndInput(e.target.value)}
                  data-testid="free-access-schedule-end-input"
                  className="w-full rounded-lg bg-zinc-900 border border-zinc-700/80 px-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-400/70"
                />
              )}
            </div>
          </div>

          {kind === 'window' && (
            <>
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-zinc-300">
                  In-app &amp; push message (auto-ON never sends WhatsApp)
                </label>
                <textarea
                  rows={2}
                  value={announcementMessage}
                  onChange={(e) => setAnnouncementMessage(e.target.value)}
                  className="w-full resize-none rounded-lg bg-zinc-900 border border-zinc-700/80 px-3 py-2 text-xs text-zinc-100 focus:outline-none focus:border-emerald-400/70"
                />
              </div>

              <div className="flex items-center justify-between gap-3 pt-1">
                <div className="flex items-center gap-2 text-xs text-zinc-300">
                  <Bell className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
                  Send in-app + push notifications on auto-ON
                </div>
                <ToggleSwitch
                  checked={notifyInApp}
                  onChange={setNotifyInApp}
                  label="In-app and push notification on scheduled start"
                />
              </div>
            </>
          )}

          {(formError || (liveValidation && !liveValidation.ok)) && (
            <div
              data-testid="free-access-schedule-error"
              className="rounded-lg bg-rose-500/10 border border-rose-500/35 px-3 py-2 flex items-start gap-2 text-xs text-rose-200"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-300" />
              <span>{formError || liveValidation?.error}</span>
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={closeForm}
              disabled={saving}
              className="px-3.5 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-semibold cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void handleSave()}
              disabled={saving || Boolean(liveValidation && !liveValidation.ok)}
              data-testid="free-access-schedule-save-btn"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 disabled:cursor-not-allowed text-white text-xs font-bold cursor-pointer"
            >
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              {editingId ? 'Save Changes' : 'Save Schedule'}
            </button>
          </div>
        </div>
      )}

      {/* Timeline List */}
      {evaluation.items.length === 0 ? (
        <p className="text-xs text-zinc-500 bg-zinc-900/40 border border-zinc-800/70 rounded-xl px-3.5 py-3">
          No upcoming schedules yet. Add one manually above or tell the AI wizard when you want
          Global Free Access to turn ON and OFF (in Nigeria / Lagos time).
        </p>
      ) : (
        <div className="space-y-2.5" data-testid="free-access-schedule-list">
          {evaluation.items.map((entry) => {
            const { item, onStepStatus, onStepReason, offStepStatus, offStepReason, isArmed } =
              entry;
            const isDeleting = deletingId === item.id;
            const onIsGrey =
              onStepStatus === 'grey_already_on' || onStepStatus === 'grey_waiting';
            const offIsGrey =
              offStepStatus === 'grey_already_off' || offStepStatus === 'grey_waiting';

            return (
              <div
                key={item.id}
                data-testid={`free-access-schedule-item-${item.id}`}
                className={`rounded-xl border p-3.5 space-y-2.5 transition-colors ${
                  isArmed
                    ? 'bg-[#151520] border-emerald-400/40'
                    : 'bg-zinc-900/50 border-zinc-800/80 opacity-75'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs sm:text-sm font-semibold text-white truncate">
                        {item.title}
                      </span>
                      <span className="text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-zinc-800 border border-zinc-700 text-zinc-300 inline-flex items-center gap-1">
                        {item.source === 'ai' && <Sparkles className="w-2.5 h-2.5 text-emerald-300" />}
                        {item.source === 'ai' ? 'AI' : 'Manual'}
                      </span>
                      {item.kind === 'close_live' && (
                        <span className="text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-400/35 text-amber-300">
                          Closes Live Switch
                        </span>
                      )}
                      {isArmed && (
                        <span className="text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-400/35 text-emerald-300">
                          Next Active
                        </span>
                      )}
                    </div>

                    <div className="space-y-1.5 pt-0.5">
                      {/* ON Step */}
                      {item.kind === 'window' && item.startAt && (
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                          <span
                            className={`text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded border ${
                              onStepStatus === 'armed'
                                ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-300'
                                : onStepStatus === 'done'
                                ? 'bg-zinc-800 border-zinc-700 text-zinc-400'
                                : 'bg-zinc-800/80 border-zinc-700/80 text-zinc-500'
                            }`}
                          >
                            ON
                          </span>
                          <span className={onIsGrey ? 'text-zinc-500' : 'text-zinc-200'}>
                            {formatLagosDateTime(item.startAt)}
                          </span>
                          {onStepReason && (
                            <span
                              className={`text-[11px] ${
                                onStepStatus === 'armed' ? 'text-emerald-300/90' : 'text-zinc-500'
                              }`}
                            >
                              · {onStepReason}
                            </span>
                          )}
                        </div>
                      )}

                      {/* OFF Step */}
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                        <span
                          className={`text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded border ${
                            offStepStatus === 'armed'
                              ? 'bg-amber-500/20 border-amber-400/50 text-amber-300'
                              : offStepStatus === 'done'
                              ? 'bg-zinc-800 border-zinc-700 text-zinc-400'
                              : 'bg-zinc-800/80 border-zinc-700/80 text-zinc-500'
                          }`}
                        >
                          OFF
                        </span>
                        <span className={offIsGrey || !item.endAt ? 'text-zinc-500' : 'text-zinc-200'}>
                          {item.endAt ? formatLagosDateTime(item.endAt) : 'Until further notice'}
                        </span>
                        {offStepReason && (
                          <span
                            className={`text-[11px] ${
                              offStepStatus === 'armed' ? 'text-amber-300/90' : 'text-zinc-500'
                            }`}
                          >
                            · {offStepReason}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => openEditForm(item)}
                      disabled={isDeleting}
                      className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800 transition-colors cursor-pointer"
                      aria-label={`Edit ${item.title}`}
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDelete(item.id)}
                      disabled={isDeleting}
                      data-testid={`free-access-delete-schedule-${item.id}`}
                      className="p-1.5 rounded-lg text-zinc-400 hover:text-rose-300 hover:bg-rose-500/15 transition-colors cursor-pointer"
                      aria-label={`Remove ${item.title}`}
                    >
                      {isDeleting ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
