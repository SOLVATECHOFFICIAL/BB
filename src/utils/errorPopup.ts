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

  if (
    /^(?:TypeError|ReferenceError|SyntaxError|RangeError|URIError):/i.test(cleaned) ||
    /Cannot read propert(?:y|ies) of (?:undefined|null)/i.test(cleaned) ||
    /Cannot set propert(?:y|ies) of (?:undefined|null)/i.test(cleaned) ||
    /Cannot find\b.*\bundefined\b/i.test(cleaned) ||
    /\bis not defined\b/i.test(cleaned) ||
    /\bis not a function\b/i.test(cleaned) ||
    /undefined is not an object/i.test(cleaned) ||
    /null is not an object/i.test(cleaned)
  ) {
    return 'A temporary issue prevented this action from completing. Please refresh the page and try again.';
  }

  if (/^(?:Failed to fetch|Load failed|NetworkError when attempting to fetch)/i.test(cleaned)) {
    return 'Unable to reach the server right now. Check your connection and try again.';
  }

  if (/^Unexpected token\b|is not valid JSON/i.test(cleaned)) {
    return 'Received an invalid response from the server. Please try again shortly.';
  }

  if (/^AbortError|The operation was aborted/i.test(cleaned)) {
    return 'The request timed out. Please try again.';
  }

  return cleaned;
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
