export interface ErrorPopupPayload {
  id: number;
  title: string;
  message: string;
}

type Listener = (current: ErrorPopupPayload | null) => void;

const DEFAULT_TITLE = 'Action Could Not Be Completed';
const MAX_TITLE_LENGTH = 80;
const MAX_MESSAGE_LENGTH = 600;

export function sanitizeUserErrorMessage(raw: string): string {
  const cleaned = raw.trim().replace(/\s+/g, ' ');
  if (!cleaned) return '';

  // Strip raw bracketed diagnostic arrays such as [6388546374527196/get:throw, ...]
  const withoutDebugBrackets = cleaned
    .replace(/\s*\[(?:[^\]]*(?:\/(?:get|set):|gql_err|err_\d+|shape_|nl_|timeout|throw)[^\]]*)\]\s*\.?$/i, '')
    .trim();

  if (
    /^(?:TypeError|ReferenceError|SyntaxError|RangeError|URIError):/i.test(withoutDebugBrackets) ||
    /Cannot read propert(?:y|ies) of (?:undefined|null)/i.test(withoutDebugBrackets) ||
    /Cannot set propert(?:y|ies) of (?:undefined|null)/i.test(withoutDebugBrackets) ||
    /Cannot find\b.*\bundefined\b/i.test(withoutDebugBrackets) ||
    /\bis not defined\b/i.test(withoutDebugBrackets) ||
    /\bis not a function\b/i.test(withoutDebugBrackets) ||
    /undefined is not an object/i.test(withoutDebugBrackets) ||
    /null is not an object/i.test(withoutDebugBrackets)
  ) {
    return 'A temporary issue prevented this action from completing. Please refresh the page and try again.';
  }

  if (/failed to find key\s+["'][^"']+["']\s+to decode/i.test(withoutDebugBrackets)) {
    return 'Your phone has not shared the sync keys for this data with this linked session yet. Refresh later or re-link WhatsApp if needed.';
  }

  if (/Partial scan error\s*\(|(?:regular_high|regular_low|critical_unblock_low|critical_block)\s*:/i.test(withoutDebugBrackets)) {
    return 'Could not finish syncing this list from WhatsApp right now. Please try again in a moment.';
  }

  if (/rate[-_ ]?overlimit|too many requests|\b429\b/i.test(withoutDebugBrackets)) {
    return 'WhatsApp is temporarily rate-limiting requests. Please wait a moment and try again.';
  }

  if (/channel query timed out|newsletter.*timed? ?out/i.test(withoutDebugBrackets)) {
    return 'WhatsApp took too long to load your channel list. New channel posts will still appear automatically as they arrive.';
  }

  if (
    /WhatsApp (?:rejected|returned an empty) channel|WhatsApp channel query error|Unexpected channel response format|\bgql_err\b|\biq_error\b|xwa2_newsletter/i.test(
      withoutDebugBrackets
    )
  ) {
    return 'Could not load channel details from WhatsApp right now. Please try again shortly.';
  }

  if (/^(?:Failed to fetch|Load failed|NetworkError when attempting to fetch)/i.test(withoutDebugBrackets)) {
    return 'Unable to reach the server right now. Check your connection and try again.';
  }

  if (/\b(?:ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|socket hang up)\b/i.test(withoutDebugBrackets)) {
    return 'Connection was interrupted. Please check your internet and try again.';
  }

  if (/^(?:Connection Closed|Stream Errored|Precondition Required|Timed Out)$/i.test(withoutDebugBrackets)) {
    return 'WhatsApp connection was briefly interrupted. Please try again in a moment.';
  }

  if (/\b(?:MongoServerError|MongoNetworkError|MongoTimeoutError|BSONError)\b/i.test(withoutDebugBrackets)) {
    return 'Storage is temporarily busy. Please try again in a moment.';
  }

  if (/^Unexpected token\b|is not valid JSON/i.test(withoutDebugBrackets)) {
    return 'Received an invalid response from the server. Please try again shortly.';
  }

  if (/^AbortError|The operation was aborted/i.test(withoutDebugBrackets)) {
    return 'The request timed out. Please try again.';
  }

  return withoutDebugBrackets;
}

let nextPopupId = 1;
let currentPopup: ErrorPopupPayload | null = null;
const listeners = new Set<Listener>();

function emit(): void {
  for (const listener of listeners) {
    listener(currentPopup);
  }
}

export function normalizePopupError(
  message: unknown,
  title?: string
): { title: string; message: string } | null {
  const rawMessage =
    typeof message === 'string'
      ? message
      : message instanceof Error
        ? message.message
        : '';
  const sanitized = sanitizeUserErrorMessage(rawMessage);
  const cleanMessage = sanitized.slice(0, MAX_MESSAGE_LENGTH);
  if (!cleanMessage) return null;

  const cleanTitle = (typeof title === 'string' ? title.trim() : '')
    .replace(/\s+/g, ' ')
    .slice(0, MAX_TITLE_LENGTH);

  return {
    title: cleanTitle || DEFAULT_TITLE,
    message: cleanMessage,
  };
}

export function showErrorPopup(message: unknown, title?: string): ErrorPopupPayload | null {
  const normalized = normalizePopupError(message, title);
  if (!normalized) return null;

  // Avoid flickering when identical error state fires back-to-back while already open
  if (
    currentPopup &&
    currentPopup.message === normalized.message &&
    currentPopup.title === normalized.title
  ) {
    return currentPopup;
  }

  currentPopup = {
    id: nextPopupId++,
    title: normalized.title,
    message: normalized.message,
  };
  if (typeof window !== 'undefined') {
    void import('./soundEngine').then((m) => m.playSound('error')).catch(() => undefined);
  }
  emit();
  return currentPopup;
}

export function dismissErrorPopup(): void {
  if (!currentPopup) return;
  currentPopup = null;
  emit();
}

export function getCurrentErrorPopup(): ErrorPopupPayload | null {
  return currentPopup;
}

export function subscribeErrorPopup(listener: Listener): () => void {
  listeners.add(listener);
  listener(currentPopup);
  return () => {
    listeners.delete(listener);
  };
}

export function resetErrorPopupStoreForTest(): void {
  currentPopup = null;
  nextPopupId = 1;
  listeners.clear();
}
