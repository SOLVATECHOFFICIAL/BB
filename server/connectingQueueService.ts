import crypto from 'node:crypto';
import {
  classifyUserForConnectingQueue,
  computeConnectingCounts,
  computeProcessedCount,
  type ConnectingCandidateInput,
  type ConnectingQueueSnapshot,
  type ConnectingQueueUser,
} from '../src/utils/connectingQueue.ts';
import {
  isMongoAppStateConfigured,
  mongoGetAppStateDoc,
  mongoUpsertAppStateDoc,
} from './mongoAppStateStore.ts';

export const CONNECTING_QUEUE_DOC_ID = 'connecting_queue:current';
const DEFAULT_MAX_ATTEMPTS_PER_PASS = 5;
const DEFAULT_BETWEEN_USERS_MS = 1200;
const DEFAULT_BETWEEN_RETRIES_MS = 2500;
const DEFAULT_MAX_PASS_COOLDOWN_MS = 60_000;

export type ReconnectOneOutcome =
  | { status: 'connected' }
  | { status: 'logged_out'; reason?: string }
  | { status: 'retry'; reason?: string };

export interface ConnectingQueueDeps {
  loadCandidates: () => Promise<ConnectingCandidateInput[]>;
  reconnectOne: (uid: string) => Promise<ReconnectOneOutcome>;
  notifyLoggedOut?: (uid: string, reason: string) => Promise<void>;
  maxAttemptsPerPass?: number;
  betweenUsersMs?: number;
  betweenRetriesMs?: number;
  passCooldownMs?: (nextPassNumber: number) => number;
}

export class ConnectingQueueService {
  private deps: ConnectingQueueDeps;
  private snapshot: ConnectingQueueSnapshot | null = null;
  private running = false;
  private stopped = false;
  private runToken = 0;
  private persistTimer: ReturnType<typeof setTimeout> | null = null;
  private sleepTimer: ReturnType<typeof setTimeout> | null = null;
  private sleepResolve: (() => void) | null = null;
  private loadedFromMongo = false;

  constructor(deps: ConnectingQueueDeps) {
    this.deps = deps;
  }

  public async getSnapshot(): Promise<ConnectingQueueSnapshot> {
    if (!this.snapshot && !this.loadedFromMongo) {
      this.loadedFromMongo = true;
      await this.hydrateFromMongo();
    }
    if (!this.snapshot) {
      const nowIso = new Date().toISOString();
      return {
        runId: 'idle',
        phase: 'idle',
        passNumber: 0,
        maxAttemptsPerPass: this.deps.maxAttemptsPerPass ?? DEFAULT_MAX_ATTEMPTS_PER_PASS,
        startedAt: nowIso,
        updatedAt: nowIso,
        finishedAt: null,
        nextPassAt: null,
        totalUsers: 0,
        processedCount: 0,
        currentUid: null,
        counts: computeConnectingCounts([]),
        users: [],
      };
    }
    return this.cloneSnapshot(this.snapshot);
  }

  public isRunning(): boolean {
    return this.running;
  }

  public stop(): void {
    this.stopped = true;
    this.runToken += 1;
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    if (this.sleepTimer) {
      clearTimeout(this.sleepTimer);
      this.sleepTimer = null;
    }
    if (this.sleepResolve) {
      const r = this.sleepResolve;
      this.sleepResolve = null;
      r();
    }
    if (this.snapshot) {
      void this.persistNow();
    }
  }

  /**
   * Starts a fresh strictly-sequential (1-by-1) elimination + reconnection queue.
   * If already running and `force` is false, keeps the active queue running.
   */
  public start(options?: { force?: boolean }): boolean {
    if (this.stopped) return false;
    if (this.running && !options?.force) return false;
    if (this.running && options?.force) {
      // Cancel current pass cleanly and start fresh
      this.runToken += 1;
      if (this.sleepTimer) {
        clearTimeout(this.sleepTimer);
        this.sleepTimer = null;
      }
      if (this.sleepResolve) {
        const r = this.sleepResolve;
        this.sleepResolve = null;
        r();
      }
    }
    const token = ++this.runToken;
    this.running = true;
    void this.runQueueLoop(token).finally(() => {
      if (this.runToken === token) {
        this.running = false;
      }
    });
    return true;
  }

  /**
   * Runs one full sequential queue lifecycle and resolves when completed or cancelled.
   * Useful both for unit tests and background execution.
   */
  public async runToCompletion(): Promise<ConnectingQueueSnapshot> {
    const token = ++this.runToken;
    this.running = true;
    try {
      await this.runQueueLoop(token);
    } finally {
      if (this.runToken === token) {
        this.running = false;
      }
    }
    return this.getSnapshot();
  }

  private async runQueueLoop(token: number): Promise<void> {
    const isCancelled = () => this.stopped || this.runToken !== token;
    const maxAttempts = Math.max(
      1,
      this.deps.maxAttemptsPerPass ?? DEFAULT_MAX_ATTEMPTS_PER_PASS
    );
    const betweenUsersMs = this.deps.betweenUsersMs ?? DEFAULT_BETWEEN_USERS_MS;
    const betweenRetriesMs = this.deps.betweenRetriesMs ?? DEFAULT_BETWEEN_RETRIES_MS;
    const getCooldownMs =
      this.deps.passCooldownMs ??
      ((nextPass) => Math.min(DEFAULT_MAX_PASS_COOLDOWN_MS, Math.max(15_000, (nextPass - 1) * 15_000)));

    const nowIso = new Date().toISOString();
    const runId = `conn_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    this.snapshot = {
      runId,
      phase: 'eliminating',
      passNumber: 1,
      maxAttemptsPerPass: maxAttempts,
      startedAt: nowIso,
      updatedAt: nowIso,
      finishedAt: null,
      nextPassAt: null,
      totalUsers: 0,
      processedCount: 0,
      currentUid: null,
      counts: computeConnectingCounts([]),
      users: [],
    };
    await this.persistNow();

    // 1. Load all users from MongoDB/cache (zero bulk Firestore spikes) & run FAST elimination phase
    let candidates: ConnectingCandidateInput[] = [];
    try {
      candidates = await this.deps.loadCandidates();
    } catch (err) {
      console.warn('[connecting-queue] failed to load candidates:', err instanceof Error ? err.message : String(err));
      candidates = [];
    }
    if (isCancelled()) return;

    const nowMs = Date.now();
    const seen = new Set<string>();
    const users: ConnectingQueueUser[] = [];
    for (const c of candidates) {
      if (!c?.uid || seen.has(c.uid)) continue;
      seen.add(c.uid);
      const status = classifyUserForConnectingQueue(c, nowMs);
      users.push({
        uid: c.uid,
        name: (c.fullName || '').trim() || (c.email || '').split('@')[0] || c.uid.slice(0, 8),
        email: (c.email || '').trim(),
        phone: (c.phoneNumberNormalized || '').trim(),
        status,
        attemptsInPass: 0,
        totalAttempts: 0,
        lastError: null,
        updatedAt: nowIso,
        connectedAt: status === 'connected' ? nowIso : null,
        notifiedLoggedOut: false,
      });
    }

    // Order eligible waiting users stably; keep eliminated users grouped below in UI
    this.snapshot.users = users;
    this.snapshot.totalUsers = users.length;
    this.refreshCounters();

    // Notify any users who were already detected as logged out on WhatsApp during discovery
    for (const u of users) {
      if (isCancelled()) return;
      if (u.status === 'logged_out' && !u.notifiedLoggedOut && this.deps.notifyLoggedOut) {
        u.notifiedLoggedOut = true;
        void this.deps
          .notifyLoggedOut(
            u.uid,
            'Your WhatsApp session was disconnected on your phone. Open Pair to reconnect your bot.'
          )
          .catch(() => undefined);
      }
    }

    this.snapshot.phase = 'connecting';
    await this.persistNow();

    // 2. Strictly sequential (1-by-1) loop across Pass 1, Pass 2, Pass 3...
    while (!isCancelled()) {
      const waitingUsers = this.snapshot.users.filter((u) => u.status === 'waiting');

      for (const user of waitingUsers) {
        if (isCancelled()) return;

        this.snapshot.currentUid = user.uid;
        user.status = 'connecting';
        user.updatedAt = new Date().toISOString();
        this.refreshCounters();
        this.schedulePersist();

        let resolved = false;
        while (!isCancelled() && user.attemptsInPass < maxAttempts) {
          user.attemptsInPass += 1;
          user.totalAttempts += 1;
          user.updatedAt = new Date().toISOString();
          this.schedulePersist();

          let outcome: ReconnectOneOutcome;
          try {
            outcome = await this.deps.reconnectOne(user.uid);
          } catch (err) {
            outcome = {
              status: 'retry',
              reason: err instanceof Error ? err.message : 'Connection error',
            };
          }
          if (isCancelled()) return;

          if (outcome.status === 'connected') {
            const doneAt = new Date().toISOString();
            user.status = 'connected';
            user.connectedAt = doneAt;
            user.lastError = null;
            user.updatedAt = doneAt;
            resolved = true;
            break;
          }

          if (outcome.status === 'logged_out') {
            const doneAt = new Date().toISOString();
            user.status = 'logged_out';
            user.lastError =
              outcome.reason ||
              'WhatsApp logged out this session. Please re-pair from the Pair tab.';
            user.updatedAt = doneAt;
            if (!user.notifiedLoggedOut && this.deps.notifyLoggedOut) {
              user.notifiedLoggedOut = true;
              void this.deps
                .notifyLoggedOut(user.uid, user.lastError)
                .catch(() => undefined);
            }
            resolved = true;
            break;
          }

          user.lastError = outcome.reason || 'Temporary connection error';
          user.updatedAt = new Date().toISOString();
          if (user.attemptsInPass < maxAttempts && betweenRetriesMs > 0) {
            this.schedulePersist();
            await this.sleep(betweenRetriesMs, token);
          }
        }

        if (isCancelled()) return;
        if (!resolved) {
          // Tried max attempts (5) in this pass — pause this user and move on to the next one!
          user.status = 'paused';
          user.updatedAt = new Date().toISOString();
        }
        this.snapshot.currentUid = null;
        this.refreshCounters();
        await this.persistNow();

        if (betweenUsersMs > 0 && !isCancelled()) {
          await this.sleep(betweenUsersMs, token);
        }
      }

      if (isCancelled()) return;

      // Check if any licensed, non-suspended, linked users are still paused waiting for retry
      const pausedUsers = this.snapshot.users.filter((u) => u.status === 'paused');
      if (pausedUsers.length === 0) {
        this.snapshot.phase = 'completed';
        this.snapshot.currentUid = null;
        this.snapshot.nextPassAt = null;
        this.snapshot.finishedAt = new Date().toISOString();
        this.refreshCounters();
        await this.persistNow();
        return;
      }

      // Prepare next pass for all paused users!
      const nextPass = this.snapshot.passNumber + 1;
      const cooldownMs = getCooldownMs(nextPass);
      this.snapshot.phase = 'cooling_down';
      this.snapshot.currentUid = null;
      this.snapshot.nextPassAt = new Date(Date.now() + cooldownMs).toISOString();
      this.refreshCounters();
      await this.persistNow();

      if (cooldownMs > 0) {
        await this.sleep(cooldownMs, token);
      }
      if (isCancelled()) return;

      // Re-queue all paused users for the next pass
      for (const u of pausedUsers) {
        u.status = 'waiting';
        u.attemptsInPass = 0;
        u.updatedAt = new Date().toISOString();
      }
      this.snapshot.passNumber = nextPass;
      this.snapshot.phase = 'connecting';
      this.snapshot.nextPassAt = null;
      this.refreshCounters();
      await this.persistNow();
    }
  }

  private refreshCounters(): void {
    if (!this.snapshot) return;
    this.snapshot.counts = computeConnectingCounts(this.snapshot.users);
    this.snapshot.processedCount = computeProcessedCount(this.snapshot.counts);
    this.snapshot.updatedAt = new Date().toISOString();
  }

  private cloneSnapshot(s: ConnectingQueueSnapshot): ConnectingQueueSnapshot {
    return {
      ...s,
      counts: { ...s.counts },
      users: s.users.map((u) => ({ ...u })),
    };
  }

  private schedulePersist(): void {
    if (!isMongoAppStateConfigured() || this.persistTimer) return;
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      void this.persistNow();
    }, 1500);
    if (typeof this.persistTimer.unref === 'function') this.persistTimer.unref();
  }

  private async persistNow(): Promise<void> {
    if (!this.snapshot || !isMongoAppStateConfigured()) return;
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    try {
      await mongoUpsertAppStateDoc(
        CONNECTING_QUEUE_DOC_ID,
        'connecting_queue',
        this.snapshot as unknown as Record<string, unknown>
      );
    } catch {
      // Non-fatal — stays live in memory
    }
  }

  private async hydrateFromMongo(): Promise<void> {
    if (!isMongoAppStateConfigured()) return;
    try {
      const doc = await mongoGetAppStateDoc(CONNECTING_QUEUE_DOC_ID);
      if (doc && Array.isArray(doc.users)) {
        this.snapshot = doc as unknown as ConnectingQueueSnapshot;
      }
    } catch {
      // Non-fatal
    }
  }

  private sleep(ms: number, token: number): Promise<void> {
    if (this.stopped || this.runToken !== token || ms <= 0) return Promise.resolve();
    return new Promise<void>((resolve) => {
      this.sleepResolve = resolve;
      this.sleepTimer = setTimeout(() => {
        this.sleepTimer = null;
        if (this.sleepResolve === resolve) this.sleepResolve = null;
        resolve();
      }, ms);
      if (typeof this.sleepTimer.unref === 'function') this.sleepTimer.unref();
    });
  }
}
