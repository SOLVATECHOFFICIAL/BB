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
  /** Optional full text for text-only statuses (zero media binaries stored). */
  fullText?: string | null;
  /** Optional full caption text for image/video statuses (zero media binaries stored). */
  captionText?: string | null;
  /** Optional ARGB background color integer (e.g. 0xFF1B5E20) preserved for text/voice statuses. */
  backgroundArgb?: number | null;
  /** Optional WhatsApp status font enum integer (default 1 = SERIF/modern clean). */
  font?: number | null;
  status: ScheduledStatusState;
  postedAt: string | null;
  error: string | null;
}

export const DEFAULT_STATUS_BACKGROUND_COLOR = '#1B5E20';
export const DEFAULT_STATUS_FONT = 1;

/**
 * Converts a WhatsApp ARGB integer (e.g. 0xFF1B5E20) or hex string into a valid
 * `#AARRGGBB` / `#RRGGBB` string accepted by Baileys status generation.
 */
export function resolveStatusBackgroundColor(raw?: number | string | null): string {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    const unsigned = raw >>> 0;
    return `#${unsigned.toString(16).toUpperCase().padStart(8, '0')}`;
  }
  if (typeof raw === 'string' && /^#[0-9a-f]{6,8}$/i.test(raw.trim())) {
    return raw.trim();
  }
  return DEFAULT_STATUS_BACKGROUND_COLOR;
}

/**
 * Builds a deduplicated, safe `statusJidList` for `status@broadcast` with BOTH
 * the owner's PN (`@s.whatsapp.net`) and LID (`@lid`) guaranteed at the front
 * so WhatsApp mobile clients always display the posted status in My Status.
 */
export function buildStatusJidList(params: {
  ownerJid?: string | null;
  ownerLid?: string | null;
  contactJids?: Iterable<string>;
  lidToPnValues?: Iterable<string>;
  maxRecipients?: number;
}): string[] {
  const maxRecipients = Math.max(1, Math.min(500, params.maxRecipients ?? 500));
  const out: string[] = [];
  const seen = new Set<string>();

  const pushJid = (raw: string | null | undefined, allowLid = false) => {
    if (!raw || typeof raw !== 'string') return;
    const trimmed = raw.trim();
    if (!trimmed) return;
    const at = trimmed.indexOf('@');
    if (at <= 0) return;
    const userPart = trimmed.slice(0, at);
    const serverPart = trimmed.slice(at + 1);
    const colon = userPart.indexOf(':');
    const cleanUser = colon === -1 ? userPart : userPart.slice(0, colon);
    if (!cleanUser || !/^\d{5,20}$/.test(cleanUser)) return;
    const isPn = serverPart === 's.whatsapp.net';
    const isLid = serverPart === 'lid';
    if (!isPn && !(allowLid && isLid)) return;
    const normalized = `${cleanUser}@${serverPart}`;
    if (seen.has(normalized)) return;
    seen.add(normalized);
    out.push(normalized);
  };

  // Always place owner PN + owner LID first so My Status renders reliably in LID mode
  pushJid(params.ownerJid, false);
  pushJid(params.ownerLid, true);

  if (params.contactJids) {
    for (const jid of params.contactJids) {
      if (out.length >= maxRecipients) break;
      pushJid(jid, false);
    }
  }
  if (params.lidToPnValues) {
    for (const jid of params.lidToPnValues) {
      if (out.length >= maxRecipients) break;
      pushJid(jid, false);
    }
  }

  return out;
}

const SCHEDULE_ONLY_RE = /^\.?schedule(?:\s+([\s\S]+))?$/i;

/**
 * Recognizes `schedule` / `.schedule` from WhatsApp.
 * Date/time is no longer accepted from WhatsApp — it is set exclusively on the website.
 */
export const MAX_STATUS_MEDIA_SECONDS = 90;
const STATUS_ONLY_RE = /^\.post(?:\s+([\s\S]*))?$/i;

export function parseScheduleCommand(
  rawText: string
): { hasExtraArgs: boolean; remainder: string } | null {
  const trimmed = rawText.trim();
  const match = trimmed.match(SCHEDULE_ONLY_RE);
  if (!match) return null;
  const extra = (match[1] || '').trim();
  return { hasExtraArgs: extra.length > 0, remainder: extra };
}

export function parseInstantStatusCommand(
  rawText: string
): { remainder: string } | null {
  const trimmed = rawText.trim();
  const match = trimmed.match(STATUS_ONLY_RE);
  if (!match) return null;
  return { remainder: (match[1] || '').trim() };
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
