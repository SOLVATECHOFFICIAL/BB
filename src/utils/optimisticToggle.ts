/**
 * Instant optimistic toggle + debounced final-value sync scheduler.
 *
 * When a user taps any ON/OFF switch rapidly (e.g. 20 times in a row),
 * the UI flips instantaneously on every tap, and ONLY the final chosen value
 * is sent to the server once after the user pauses — zero flicker, zero spam.
 */

export interface DebouncedToggleTask {
  schedule(nextValue: boolean, commit: (finalValue: boolean) => void | Promise<void>): void;
  cancel(): void;
  flush(): void;
  hasPending(): boolean;
}

export function createDebouncedToggleScheduler(delayMs = 450): DebouncedToggleTask {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let pendingValue: boolean | null = null;
  let pendingCommit: ((finalValue: boolean) => void | Promise<void>) | null = null;

  const cancel = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    pendingValue = null;
    pendingCommit = null;
  };

  const flush = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (pendingValue === null || !pendingCommit) return;
    const value = pendingValue;
    const commit = pendingCommit;
    pendingValue = null;
    pendingCommit = null;
    void commit(value);
  };

  const schedule = (
    nextValue: boolean,
    commit: (finalValue: boolean) => void | Promise<void>
  ) => {
    pendingValue = nextValue;
    pendingCommit = commit;
    if (timer !== null) {
      clearTimeout(timer);
    }
    timer = setTimeout(flush, delayMs);
  };

  return {
    schedule,
    cancel,
    flush,
    hasPending: () => pendingValue !== null,
  };
}
