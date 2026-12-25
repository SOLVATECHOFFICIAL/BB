export interface LaneKeyInput {
  chatJid?: string | null;
  senderJid?: string | null;
  scope?: 'command' | 'background';
  messageId?: string | null;
  /**
   * Optional isolated command tag (e.g. 'post', 'menu', 'profile', 'sticker', 'ai').
   * When provided, this command runs in its own parallel space so sending `.menu`
   * while `.post` is still loading answers immediately without waiting or disturbing `.post`.
   */
  laneTag?: string | null;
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
 * Computes an isolated execution lane key so every user — and every independent command — has its own space.
 * - Different senders (even in the same group) get distinct lanes and run in parallel.
 * - Independent/heavy commands with `laneTag` (e.g. `.post`, `.menu`, `.sticker`, `.ai`, `.profile`)
 *   ALWAYS get a separate parallel lane so a slow `.post` never blocks `.menu` from the same user.
 * - Ordered state-changing commands (no `laneTag`) share the user's lane so back-to-back toggles stay ordered.
 * - Background work (e.g. View-Once media capture) uses a separate key so it never blocks commands.
 */
export function resolveCommandLaneKey(input: LaneKeyInput): string {
  const chat = normalizeJidForLane(input.chatJid);
  if (input.scope === 'background') {
    const idPart = input.messageId?.trim() || `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    return `bg:${chat}:${idPart}`;
  }
  const sender = normalizeJidForLane(input.senderJid || input.chatJid);
  const base = chat.endsWith('@g.us') ? `grp:${chat}:u:${sender}` : `dm:${chat}:u:${sender}`;
  const cleanTag = input.laneTag?.trim().toLowerCase();
  if (cleanTag) {
    const idPart = input.messageId?.trim() || `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    return `${base}:op:${cleanTag}:${idPart}`;
  }
  return base;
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
