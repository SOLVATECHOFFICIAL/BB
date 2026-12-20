export type ScheduledStatusMediaType = 'text' | 'image' | 'video' | 'audio';

export type ScheduledStatusState =
  | 'awaiting_time'
  | 'pending'
  | 'posting'
  | 'posted'
  | 'failed'
  | 'cancelled';

/** Maximum schedule window: 7 days (1 week) */
export const MAX_SCHEDULE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/** Edit/Cancel lock threshold: 10 seconds before posting */
export const SCHEDULE_LOCK_MS = 10 * 1000;

/**
 * Stores ONLY lightweight scheduling metadata & a reference to the original
 * WhatsApp message ID. No photos or videos are saved on the website.
 * The date & time are configured exclusively on the website.
 */
export interface ScheduledStatusItem {
  id: string;
  createdAt: string;
  /** null while queued and waiting for the user to set a date/time on the website */
  scheduledFor: string | null;
  chatJid: string;
  quotedMsgId: string;
  mediaType: ScheduledStatusMediaType;
  captionPreview: string;
  status: ScheduledStatusState;
  postedAt: string | null;
  error: string | null;
}

const SCHEDULE_ONLY_RE = /^\.?schedule(?:\s+([\s\S]+))?$/i;

/**
 * Recognizes `schedule` / `.schedule` from WhatsApp.
 * Date/time is no longer accepted from WhatsApp — it is set exclusively on the website.
 */
export function parseScheduleCommand(
  rawText: string
): { hasExtraArgs: boolean } | null {
  const trimmed = rawText.trim();
  const match = trimmed.match(SCHEDULE_ONLY_RE);
  if (!match) return null;
  const extra = (match[1] || '').trim();
  return { hasExtraArgs: extra.length > 0 };
}

export function validateScheduleTimestamp(
  targetMs: number,
  nowMs: number = Date.now()
): { ok: true } | { ok: false; error: string } {
  if (!Number.isFinite(targetMs)) {
    return { ok: false, error: 'Pick a valid date and time.' };
  }
  const diff = targetMs - nowMs;
  if (diff < 1000) {
    return { ok: false, error: 'Scheduled time must be in the future.' };
  }
  if (diff > MAX_SCHEDULE_WINDOW_MS) {
    return { ok: false, error: 'Maximum schedule limit is 7 days (1 week).' };
  }
  return { ok: true };
}

export function isScheduleLocked(
  item: Pick<ScheduledStatusItem, 'status' | 'scheduledFor'>,
  nowMs: number = Date.now()
): boolean {
  if (item.status === 'posting') return true;
  if (item.status !== 'pending' || !item.scheduledFor) return false;
  const targetMs = Date.parse(item.scheduledFor);
  if (!Number.isFinite(targetMs)) return false;
  return targetMs - nowMs <= SCHEDULE_LOCK_MS;
}

export function getRemainingMs(
  targetIso: string | null,
  nowMs: number = Date.now()
): number {
  if (!targetIso) return 0;
  const targetMs = Date.parse(targetIso);
  if (!Number.isFinite(targetMs)) return 0;
  return Math.max(0, targetMs - nowMs);
}

export function formatCountdown(
  targetIso: string | null,
  nowMs: number = Date.now()
): string {
  if (!targetIso) return 'Needs time';
  const targetMs = Date.parse(targetIso);
  if (!Number.isFinite(targetMs)) return '—';
  const diff = Math.max(0, Math.floor((targetMs - nowMs) / 1000));
  if (diff <= 0) return 'Due now';
  const d = Math.floor(diff / 86400);
  const h = Math.floor((diff % 86400) / 3600);
  const m = Math.floor((diff % 3600) / 60);
  const s = diff % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (d > 0) return `${d}d ${pad(h)}h ${pad(m)}m ${pad(s)}s`;
  return `${pad(h)}:${pad(m)}:${pad(s)}`;
}
