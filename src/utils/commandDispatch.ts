export interface LaneKeyInput {
  chatJid?: string | null;
  senderJid?: string | null;
  scope?: 'command' | 'background';
  messageId?: string | null;
}

function normalizeJidForLane(jid: string | null | undefined): string {
  if (!jid || typeof jid !== 'string') return 'unknown';
  const trimmed = jid.trim().toLowerCase();
  if (!trimmed) return 'unknown';
  const atIdx = trimmed.indexOf('@');
  if (atIdx === -1) return trimmed;
  const local = trimmed.slice(0, atIdx);
  const domain = trimmed.slice(atIdx + 1);
  // Strip Baileys multi-device suffix (e.g. "2348012345678:14@s.whatsapp.net")
  const cleanLocal = local.split(':')[0] || local;
  return `${cleanLocal}@${domain}`;
}

/**
 * Computes an isolated execution lane key so every user has their own space.
 * - Different senders (even in the same group) get distinct lanes and run in parallel.
 * - The same user's own commands share a lane so back-to-back commands stay ordered.
 * - Background work (e.g. View-Once media capture) uses a separate key so it never blocks commands.
 */
export function resolveCommandLaneKey(input: LaneKeyInput): string {
  const chat = normalizeJidForLane(input.chatJid);
  if (input.scope === 'background') {
    const idPart = input.messageId?.trim() || `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    return `bg:${chat}:${idPart}`;
  }
  const sender = normalizeJidForLane(input.senderJid || input.chatJid);
  if (chat.endsWith('@g.us')) {
    return `grp:${chat}:u:${sender}`;
  }
  return `dm:${chat}:u:${sender}`;
}

/**
 * Zero-global-queue per-user lane dispatcher.
 * - Tasks in different lanes ALWAYS start immediately in parallel (no shared FIFO queue).
 * - Tasks in the same lane execute strictly one after another in FIFO order.
 * - Idle lanes remove themselves immediately so memory stays bounded across thousands of users.
 * - Failures are contained per task and never stall the lane or other users.
 */
export class KeyedLaneDispatcher {
  private readonly lanes = new Map<string, Promise<void>>();
  private readonly onError?: (laneKey: string, error: unknown) => void;

  constructor(options?: { onError?: (laneKey: string, error: unknown) => void }) {
    this.onError = options?.onError;
  }

  public dispatch(laneKey: string, task: () => Promise<void> | void): Promise<void> {
    const key = laneKey || 'default';
    const prev = this.lanes.get(key);

    const run = async (): Promise<void> => {
      if (prev) {
        await prev;
      }
      try {
        await task();
      } catch (err) {
        this.onError?.(key, err);
      }
    };

    const current = run().finally(() => {
      if (this.lanes.get(key) === current) {
        this.lanes.delete(key);
      }
    });

    this.lanes.set(key, current);
    return current;
  }

  public getActiveLaneCount(): number {
    return this.lanes.size;
  }

  public clear(): void {
    this.lanes.clear();
  }
}
