export interface ErrorPopupPayload {
  id: number;
  title: string;
  message: string;
}

type Listener = (current: ErrorPopupPayload | null) => void;

const DEFAULT_TITLE = 'Something Went Wrong';
const MAX_TITLE_LENGTH = 80;
const MAX_MESSAGE_LENGTH = 600;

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
  const cleanMessage = rawMessage.trim().replace(/\s+/g, ' ').slice(0, MAX_MESSAGE_LENGTH);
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
