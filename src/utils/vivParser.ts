export type VivMediaType = 'image' | 'video' | 'audio';

export interface UnwrappedViewOnceMedia {
  mediaType: VivMediaType;
  mediaNode: Record<string, unknown>;
  normalizedMessage: Record<string, unknown>;
  caption: string;
  mimetype: string;
  ptt: boolean;
  wasViewOnceFlagged: boolean;
}

export interface QuotedContextInfo {
  quotedMessage: Record<string, unknown> | null;
  stanzaId: string | null;
  participant: string | null;
}

export const OPEN_INVISIBLE_EDIT_CANDIDATES = ['\u200B', '\u200E', '\u2800'] as const;

export const VIEW_ONCE_OPENED_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours after opened via `open`
export const VIEW_ONCE_UNOPENED_TTL_MS = 3 * 24 * 60 * 60 * 1000; // 3 days if not yet opened

export function isDecryptedMediaExpired(
  item: { timestamp?: string | null; openedAt?: string | null },
  nowMs = Date.now()
): boolean {
  const openedMs = item.openedAt ? Date.parse(item.openedAt) : NaN;
  if (Number.isFinite(openedMs)) {
    return nowMs - openedMs >= VIEW_ONCE_OPENED_TTL_MS;
  }
  const savedMs = item.timestamp ? Date.parse(item.timestamp) : NaN;
  if (Number.isFinite(savedMs)) {
    return nowMs - savedMs >= VIEW_ONCE_UNOPENED_TTL_MS;
  }
  return false;
}

export function isVivCommand(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  return /^open(?:\s|$)/i.test(trimmed);
}

/**
 * Strips the leading `open` trigger word (case-insensitive, no dot prefix).
 * - `"open this message"` -> `"this message"`
 * - `"OPEN"` -> `""` (caller edits to an invisible blank character)
 */
export function extractOpenRemainderText(text: string): string {
  const trimmed = text.trim();
  if (!/^open(?:\s|$)/i.test(trimmed)) return '';
  return trimmed.slice(4).trim();
}

/**
 * Formats a timestamp in Lagos/WAT (`Africa/Lagos`), e.g. `22 Dec, 08:05`.
 */
export function formatLagosDateTime(tsMs: number): string {
  const date = new Date(Number.isFinite(tsMs) && tsMs > 0 ? tsMs : Date.now());
  try {
    const dayMonth = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Africa/Lagos',
      day: '2-digit',
      month: 'short',
    }).format(date);
    const time = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Africa/Lagos',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(date);
    return `${dayMonth}, ${time}`;
  } catch {
    return date.toISOString().slice(0, 16).replace('T', ' ');
  }
}

/**
 * Ensures no raw WhatsApp JID (`@s.whatsapp.net`, `@lid`, `@g.us`, `@newsletter`)
 * ever leaks into user-facing View-Once captions or notices.
 */
export function stripJidFromText(raw: string | null | undefined): string {
  if (!raw || typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.includes('@')) {
    const [local, domain] = trimmed.split('@');
    const cleanLocal = (local ?? '').split(':')[0]?.trim() ?? '';
    const domLower = (domain ?? '').toLowerCase();
    if (domLower.includes('g.us') || domLower.includes('newsletter')) {
      return '';
    }
    if (domLower.includes('lid')) {
      return '';
    }
    if (/^\d{6,16}$/.test(cleanLocal)) {
      return `+${cleanLocal}`;
    }
    return cleanLocal;
  }
  return trimmed;
}

export function buildViewOnceMissingNotice(params: {
  triggerWord: string;
  listeningSinceMs: number;
}): string {
  const trigger = (params.triggerWord || 'open').replace(/^\.+/, '') || 'open';
  const sinceLabel = formatLagosDateTime(params.listeningSinceMs);
  return [
    `❌ *${trigger}* — that view-once is not in your bot's memory.`,
    '',
    `It was sent before your bot was linked (or while it was restarting), so your bot never received it. Your bot has been receiving messages since *${sinceLabel}* (Lagos time).`,
    '',
    `✅ The command is working. Ask the sender to send the view-once again, then reply *${trigger}* to the new one.`,
    '',
    '> *PHANTOM*',
    '> _Powered by PHANTOM by PSYCHO_',
  ].join('\n');
}

export function buildViewOnceCaption(params: {
  triggerWord: string;
  mediaType: VivMediaType;
  isGroup: boolean;
  groupName?: string | null;
  senderName?: string | null;
  senderUsername?: string | null;
  senderPhone?: string | null;
  caption?: string | null;
  sourceLabel?: string;
}): string {
  const mediaLabel =
    params.mediaType === 'image'
      ? 'Photo'
      : params.mediaType === 'video'
      ? 'Video'
      : 'Voice Note';

  const header =
    params.triggerWord === 'auto'
      ? `👁️ *View-Once ${mediaLabel}* · Auto-Captured`
      : `👁️ *View-Once ${mediaLabel}* · via *${params.triggerWord}*`;

  const cleanGroup = stripJidFromText(params.groupName) || 'WhatsApp Group';
  const cleanName = stripJidFromText(params.senderName);
  const cleanUsername = (params.senderUsername ?? '').trim().replace(/^@+/, '');
  const cleanPhone = stripJidFromText(params.senderPhone);

  let senderLine = 'Unknown Sender';
  if (cleanName && cleanUsername && cleanName.toLowerCase() !== `@${cleanUsername.toLowerCase()}`) {
    senderLine = cleanPhone
      ? `${cleanName} (@${cleanUsername}) · ${cleanPhone}`
      : `${cleanName} (@${cleanUsername})`;
  } else if (cleanName && cleanPhone && cleanName.replace(/[^\d]/g, '') !== cleanPhone.replace(/[^\d]/g, '')) {
    senderLine = `${cleanName} · ${cleanPhone}`;
  } else if (cleanUsername && cleanPhone) {
    senderLine = `@${cleanUsername} · ${cleanPhone}`;
  } else if (cleanName) {
    senderLine = cleanName;
  } else if (cleanUsername) {
    senderLine = `@${cleanUsername}`;
  } else if (cleanPhone) {
    senderLine = cleanPhone;
  }

  const lines: string[] = [header];
  if (params.isGroup) {
    lines.push(`Group: *${cleanGroup}*`);
  } else {
    lines.push('Chat: Direct Chat (1-on-1)');
  }
  lines.push(`From: ${senderLine}`);
  if (params.caption && params.caption.trim()) {
    lines.push(`Caption: ${params.caption.trim()}`);
  }
  if (params.sourceLabel) {
    lines.push(`_${params.sourceLabel}_`);
  }
  return lines.join('\n');
}

export function sanitizePhoneForPairing(
  input: string,
  countryDialCode?: string
): { ok: true; digits: string } | { ok: false; error: string } {
  const trimmed = input.trim();
  const rawDigits = trimmed.replace(/[^\d]/g, '');
  const dialCode = (countryDialCode ?? '').replace(/[^\d]/g, '');

  if (!dialCode) {
    const clean = trimmed.startsWith('00') ? rawDigits.slice(2) : rawDigits;
    if (clean.length < 7 || clean.length > 15) {
      return {
        ok: false,
        error:
          'Enter a valid phone number (choose your country and enter your local number, e.g. 07083838373 or 9063248637).',
      };
    }
    return { ok: true, digits: clean };
  }

  let local = rawDigits;
  if (trimmed.startsWith('00') && local.startsWith('00')) {
    local = local.slice(2);
  }

  // If the user already typed the selected country code (e.g. +234... or 2348012345678),
  // strip it once so we do not double-prepend the country code.
  if (
    local.startsWith(dialCode) &&
    (trimmed.startsWith('+') || local.length > 10) &&
    local.length - dialCode.length >= 6
  ) {
    local = local.slice(dialCode.length);
  }

  // Strip local trunk '0' prefix (e.g. 07083838373 -> 7083838373), except Ivory Coast (+225)
  // where 10-digit mobile numbers keep their leading 01/05/07.
  const keepLeadingZero =
    dialCode === '225' && /^(01|05|07)\d{8}$/.test(local);
  if (!keepLeadingZero) {
    local = local.replace(/^0+/, '');
  }

  if (local.length < 5) {
    return {
      ok: false,
      error: 'Enter your local WhatsApp phone number (e.g. 07083838373 or 9063248637).',
    };
  }

  const combined = `${dialCode}${local}`;
  if (combined.length < 7 || combined.length > 15) {
    return {
      ok: false,
      error: `Number with +${dialCode} must be 7 to 15 digits total (got ${combined.length}). Check your country or number.`,
    };
  }

  return { ok: true, digits: combined };
}

export function normalizeOwnerDmJid(rawUserId: string | undefined): string | null {
  if (!rawUserId) return null;
  const trimmed = rawUserId.trim();
  if (!trimmed) return null;
  const atIndex = trimmed.indexOf('@');
  if (atIndex === -1) return null;
  const userPart = trimmed.slice(0, atIndex);
  const serverPart = trimmed.slice(atIndex + 1);
  const colonIdx = userPart.indexOf(':');
  const cleanUser = colonIdx === -1 ? userPart : userPart.slice(0, colonIdx);
  if (!cleanUser || !serverPart) return null;
  return `${cleanUser}@${serverPart}`;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return null;
}

export function unwrapContainer(
  message: Record<string, unknown> | null | undefined,
  depth = 0
): Record<string, unknown> | null {
  if (!message || depth > 6) return null;

  const wrapperKeys = [
    'deviceSentMessage',
    'ephemeralMessage',
    'viewOnceMessage',
    'viewOnceMessageV2',
    'viewOnceMessageV2Extension',
    'viewOnceMessageV3',
    'viewOnceMessageV3Extension',
    'documentWithCaptionMessage',
    'editedMessage',
    'associatedChildMessage',
    'groupStatusMessage',
    'groupStatusMessageV2',
    'botInvokeMessage',
    'lottieStickerMessage',
    'audioStickerMessage',
  ];

  for (const key of wrapperKeys) {
    const innerWrapper = asRecord(message[key]);
    const innerMessage = asRecord(innerWrapper?.message);
    if (innerMessage) {
      return unwrapContainer(innerMessage, depth + 1);
    }
  }

  return message;
}

export function extractMessageText(message: unknown): string {
  const rec = asRecord(message);
  if (!rec) return '';

  const unwrapped = unwrapContainer(rec);
  if (!unwrapped) return '';

  if (typeof unwrapped.conversation === 'string') {
    return unwrapped.conversation;
  }

  const ext = asRecord(unwrapped.extendedTextMessage);
  if (typeof ext?.text === 'string') {
    return ext.text;
  }

  const img = asRecord(unwrapped.imageMessage);
  if (typeof img?.caption === 'string') {
    return img.caption;
  }

  const vid = asRecord(unwrapped.videoMessage);
  if (typeof vid?.caption === 'string') {
    return vid.caption;
  }

  return '';
}

export function extractQuotedContext(message: unknown): QuotedContextInfo {
  const rec = asRecord(message);
  if (!rec) {
    return { quotedMessage: null, stanzaId: null, participant: null };
  }

  const unwrapped = unwrapContainer(rec);
  if (!unwrapped) {
    return { quotedMessage: null, stanzaId: null, participant: null };
  }

  const candidates = [
    'extendedTextMessage',
    'imageMessage',
    'videoMessage',
    'ptvMessage',
    'audioMessage',
    'documentMessage',
  ];

  for (const key of candidates) {
    const node = asRecord(unwrapped[key]);
    const ctx = asRecord(node?.contextInfo);
    if (!ctx) continue;

    const quotedMessage = asRecord(ctx.quotedMessage);
    const stanzaId = typeof ctx.stanzaId === 'string' && ctx.stanzaId ? ctx.stanzaId : null;
    const participant =
      typeof ctx.participant === 'string' && ctx.participant ? ctx.participant : null;

    if (quotedMessage || stanzaId) {
      return { quotedMessage, stanzaId, participant };
    }
  }

  for (const value of Object.values(unwrapped)) {
    const node = asRecord(value);
    const ctx = asRecord(node?.contextInfo);
    if (!ctx) continue;

    const quotedMessage = asRecord(ctx.quotedMessage);
    const stanzaId = typeof ctx.stanzaId === 'string' && ctx.stanzaId ? ctx.stanzaId : null;
    const participant =
      typeof ctx.participant === 'string' && ctx.participant ? ctx.participant : null;

    if (quotedMessage || stanzaId) {
      return { quotedMessage, stanzaId, participant };
    }
  }

  return { quotedMessage: null, stanzaId: null, participant: null };
}

export function extractQuotedMessage(message: unknown): Record<string, unknown> | null {
  return extractQuotedContext(message).quotedMessage;
}

export function hasViewOnceWrapper(message: unknown, depth = 0): boolean {
  const rec = asRecord(message);
  if (!rec || depth > 8) return false;
  if (
    rec.viewOnceMessage !== undefined && rec.viewOnceMessage !== null ||
    rec.viewOnceMessageV2 !== undefined && rec.viewOnceMessageV2 !== null ||
    rec.viewOnceMessageV2Extension !== undefined && rec.viewOnceMessageV2Extension !== null ||
    rec.viewOnceMessageV3 !== undefined && rec.viewOnceMessageV3 !== null ||
    rec.viewOnceMessageV3Extension !== undefined && rec.viewOnceMessageV3Extension !== null ||
    asRecord(rec.ptvMessage) !== null
  ) {
    return true;
  }
  for (const key of ['imageMessage', 'videoMessage', 'audioMessage', 'ptvMessage', 'documentMessage', 'stickerMessage']) {
    const node = asRecord(rec[key]);
    if (node?.viewOnce === true) return true;
  }
  for (const nestedKey of [
    'ephemeralMessage',
    'documentWithCaptionMessage',
    'deviceSentMessage',
    'editedMessage',
    'associatedChildMessage',
    'groupStatusMessage',
    'groupStatusMessageV2',
    'botInvokeMessage',
  ]) {
    const wrapper = asRecord(rec[nestedKey]);
    const inner = asRecord(wrapper?.message);
    if (inner && hasViewOnceWrapper(inner, depth + 1)) {
      return true;
    }
  }
  return false;
}

function hasNonEmptyValue(value: unknown): boolean {
  if (!value) return false;
  if (typeof value === 'string') return value.trim().length > 0;
  if (value instanceof Uint8Array || Array.isArray(value)) return value.length > 0;
  if (typeof value === 'object') {
    const rec = value as Record<string, unknown>;
    if (rec.type === 'Buffer' && Array.isArray(rec.data)) {
      return rec.data.length > 0;
    }
    return Object.keys(rec).length > 0;
  }
  return false;
}

function pickNonEmpty<T>(primary: T, fallback: T): T {
  return hasNonEmptyValue(primary) ? primary : fallback;
}

export function hasRecoverableMediaKey(node: Record<string, unknown> | null | undefined): boolean {
  if (!node) return false;
  return hasNonEmptyValue(node.mediaKey);
}

export function hasDecryptableMediaKeys(node: Record<string, unknown> | null | undefined): boolean {
  if (!node) return false;
  return (
    hasNonEmptyValue(node.mediaKey) &&
    (hasNonEmptyValue(node.directPath) || hasNonEmptyValue(node.url))
  );
}

export function isViewOnceMessagePayload(message: unknown): boolean {
  const rec = asRecord(message);
  if (!rec) return false;
  if (hasViewOnceWrapper(rec)) return true;
  const inner = unwrapContainer(rec);
  if (!inner) return false;
  for (const key of ['imageMessage', 'videoMessage', 'ptvMessage', 'audioMessage']) {
    const node = asRecord(inner[key]);
    if (node?.viewOnce === true) return true;
  }
  return false;
}

/**
 * Unwraps View-Once media (including already-opened or older View-Once messages
 * where WhatsApp stripped the outer viewOnce wrapper/flag) so `open` can
 * recover and decrypt them from any day when explicitly quoted by the user.
 */
export function unwrapViewOnceMedia(
  quotedMessage: unknown,
  options: { requireViewOnceFlag?: boolean } = {}
): UnwrappedViewOnceMedia | null {
  const rec = asRecord(quotedMessage);
  if (!rec) return null;

  const wrappedInViewOnce = hasViewOnceWrapper(rec);
  const inner = unwrapContainer(rec);
  if (!inner) return null;

  const candidates: { key: string; mediaType: VivMediaType; defaultMime: string }[] = [
    { key: 'imageMessage', mediaType: 'image', defaultMime: 'image/jpeg' },
    { key: 'videoMessage', mediaType: 'video', defaultMime: 'video/mp4' },
    { key: 'ptvMessage', mediaType: 'video', defaultMime: 'video/mp4' },
    { key: 'audioMessage', mediaType: 'audio', defaultMime: 'audio/ogg; codecs=opus' },
  ];

  for (const candidate of candidates) {
    const node = asRecord(inner[candidate.key]);
    if (!node) continue;

    const isPtv = candidate.key === 'ptvMessage';
    const flagged = wrappedInViewOnce || isPtv || node.viewOnce === true;
    if (options.requireViewOnceFlag && !flagged) {
      return null;
    }

    // Must have encrypted media metadata (mediaKey + directPath/url) to be decryptable
    const hasMediaLocation = hasDecryptableMediaKeys(node);
    if (!hasMediaLocation && !flagged) {
      return null;
    }

    const rawDirectPath =
      typeof node.directPath === 'string' && node.directPath.trim()
        ? node.directPath.trim()
        : undefined;
    const directPath = rawDirectPath
      ? rawDirectPath.startsWith('/')
        ? rawDirectPath
        : `/${rawDirectPath}`
      : undefined;
    const existingUrl =
      typeof node.url === 'string' && node.url.trim() ? node.url.trim() : undefined;
    const resolvedUrl =
      existingUrl ?? (directPath ? `https://mmg.whatsapp.net${directPath}` : undefined);

    const cleanedNode = {
      ...node,
      viewOnce: false,
      ...(directPath ? { directPath } : {}),
      ...(resolvedUrl ? { url: resolvedUrl } : {}),
    };

    const normalizedKey = candidate.key === 'ptvMessage' ? 'videoMessage' : candidate.key;

    return {
      mediaType: candidate.mediaType,
      mediaNode: cleanedNode,
      normalizedMessage: { [normalizedKey]: cleanedNode },
      caption: typeof node.caption === 'string' ? node.caption : '',
      mimetype:
        typeof node.mimetype === 'string' && node.mimetype.trim()
          ? node.mimetype
          : candidate.defaultMime,
      ptt: Boolean(node.ptt),
      wasViewOnceFlagged: flagged,
    };
  }

  return null;
}

export function mergeQuotedWithStoredMessage(
  quotedMessage: Record<string, unknown> | null,
  storedMessage: Record<string, unknown> | null
): Record<string, unknown> | null {
  if (!quotedMessage && !storedMessage) return null;
  if (!storedMessage) return quotedMessage;
  if (!quotedMessage) return storedMessage;

  const quotedInner = unwrapContainer(quotedMessage) ?? quotedMessage;
  const storedInner = unwrapContainer(storedMessage) ?? storedMessage;

  const quotedWasViewOnce = hasViewOnceWrapper(quotedMessage);
  const storedWasViewOnce = hasViewOnceWrapper(storedMessage);

  for (const key of ['imageMessage', 'videoMessage', 'ptvMessage', 'audioMessage', 'documentMessage']) {
    const qNode = asRecord(quotedInner[key]);
    const sNode = asRecord(storedInner[key]);
    if (qNode && sNode) {
      const mergedViewOnce =
        quotedWasViewOnce ||
        storedWasViewOnce ||
        qNode.viewOnce === true ||
        sNode.viewOnce === true;
      return {
        [key]: {
          ...sNode,
          ...qNode,
          mediaKey: pickNonEmpty(qNode.mediaKey, sNode.mediaKey),
          directPath: pickNonEmpty(qNode.directPath, sNode.directPath),
          url: pickNonEmpty(qNode.url, sNode.url),
          fileSha256: pickNonEmpty(qNode.fileSha256, sNode.fileSha256),
          fileEncSha256: pickNonEmpty(qNode.fileEncSha256, sNode.fileEncSha256),
          mimetype: pickNonEmpty(qNode.mimetype, sNode.mimetype),
          caption: pickNonEmpty(qNode.caption, sNode.caption),
          ...(key === 'documentMessage'
            ? {
                fileName: pickNonEmpty(qNode.fileName, sNode.fileName),
                title: pickNonEmpty(qNode.title, sNode.title),
              }
            : {}),
          ...(key === 'audioMessage' ? { ptt: Boolean(qNode.ptt || sNode.ptt) } : {}),
          ...(mergedViewOnce ? { viewOnce: true } : {}),
        },
      };
    }
    if (sNode && !qNode) {
      const mergedViewOnce =
        quotedWasViewOnce || storedWasViewOnce || sNode.viewOnce === true;
      return {
        [key]: {
          ...sNode,
          ...(mergedViewOnce ? { viewOnce: true } : {}),
        },
      };
    }
  }

  return quotedMessage;
}
