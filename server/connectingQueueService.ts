import crypto from 'node:crypto';
import {
  classifyUserForConnectingQueue,
  computeConnectingCounts,
  computeProcessedCount,
  type ConnectingCandidateInput,
  type ConnectingQueueSnapshot,
  type ConnectingQueueUser,
  type CustomerQueueStatus,
} from '../src/utils/connectingQueue.ts';
import {
  isMongoAppStateConfigured,
  mongoGetAppStateDoc,
  mongoUpsertAppStateDoc,
} from './mongoAppStateStore.ts';

export const CONNECTING_QUEUE_DOC_ID = 'connecting_queue:current';
const DEFAULT_CONCURRENCY = 3;
const MAX_ALLOWED_CONCURRENCY = 25;
const DEFAULT_STAGGER_MS = 2500;
const DEFAULT_MAX_ATTEMPTS_PER_PASS = 3;
const DEFAULT_BETWEEN_USERS_MS = 800;
const DEFAULT_BETWEEN_RETRIES_MS = 2500;
const DEFAULT_MAX_PASS_COOLDOWN_MS = 60_000;

export type ReconnectOneOutcome =
  | { status: 'connected' }
  | { status: 'logged_out'; reason?: string }
  | { status: 'retry'; reason?: string; skipRetriesInPass?: boolean };

export type PrioritizeUserResult =
  | { action: 'already_connected' }
  | { action: 'already_connecting' }
  | { action: 'prioritized'; position: number; queueStatus: CustomerQueueStatus }
  | { action: 'not_in_queue' };

export interface ConnectingQueueDeps {
  loadCandidates: () => Promise<ConnectingCandidateInput[]>;
  reconnectOne: (uid: string) => Promise<ReconnectOneOutcome>;
  notifyLoggedOut?: (uid: string, reason: string) => Promise<void>;
  /** Maximum concurrent handshakes (default 3; clamped 1..25). */
  concurrency?: number;
  /** Minimum delay between launching consecutive handshake slots (default 2500ms). */
  staggerMs?: number;
  maxAttemptsPerPass?: number;
  betweenUsersMs?: number;
  betweenRetriesMs?: number;
  passCooldownMs?: (nextPassNumber: number) => number;
}

export function resolveConnectingQueueConcurrency(raw?: number | string | null): number {
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return DEFAULT_CONCURRENCY;
  return Math.max(1, Math.min(MAX_ALLOWED_CONCURRENCY, Math.floor(num)));
}

export class ConnectingQueueService {
  private deps: ConnectingQueueDeps;
  private snapshot: ConnectingQueueSnapshot | null = null;
  private running = false;
  private stopped = false;
  private runToken = 0;
  private persistTimer: ReturnType<typeof setTimeout> | null = null;
  private sleepTimers = new Set<ReturnType<typeof setTimeout>>();
  private cooldownResolve: (() => void) | null = null;
  private lastLaunchAtMs = 0;
  private loadedFromMongo = false;

  constructor(deps: ConnectingQueueDeps) {
    this.deps = deps;
  }

  public getConcurrency(): number {
    return resolveConnectingQueueConcurrency(
      this.deps.concurrency ?? process.env.CONNECTING_QUEUE_CONCURRENCY
    );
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
        concurrency: this.getConcurrency(),
        startedAt: nowIso,
        updatedAt: nowIso,
        finishedAt: null,
        nextPassAt: null,
        totalUsers: 0,
        processedCount: 0,
        currentUid: null,
        activeUids: [],
        counts: computeConnectingCounts([]),
        users: [],
      };
    }
    return this.cloneSnapshot(this.snapshot);
  }

  public isRunning(): boolean {
    return this.running;
  }

  /**
   * Lightweight status for a single authenticated customer — never leaks other users' data.
   */
  public getUserStatus(uid: string): CustomerQueueStatus {
    const snap = this.snapshot;
    const queueActive = Boolean(
      this.running &&
        snap &&
        (snap.phase === 'eliminating' ||
          snap.phase === 'connecting' ||
          snap.phase === 'cooling_down')
    );
    if (!snap) {
      return {
        queueActive: false,
        phase: 'idle',
        status: null,
        position: null,
        waitingTotal: 0,
        concurrency: this.getConcurrency(),
        attemptsInPass: 0,
        maxAttemptsPerPass: this.deps.maxAttemptsPerPass ?? DEFAULT_MAX_ATTEMPTS_PER_PASS,
        priority: false,
        lastError: null,
        nextPassAt: null,
      };
    }
    const waitingUsers = snap.users.filter((u) => u.status === 'waiting');
    const user = snap.users.find((u) => u.uid === uid) ?? null;
    const idx = user && user.status === 'waiting' ? waitingUsers.findIndex((u) => u.uid === uid) : -1;
    return {
      queueActive,
      phase: snap.phase,
      status: user?.status ?? null,
      position: idx >= 0 ? idx + 1 : null,
      waitingTotal: waitingUsers.length,
      concurrency: snap.concurrency ?? this.getConcurrency(),
      attemptsInPass: user?.attemptsInPass ?? 0,
      maxAttemptsPerPass: snap.maxAttemptsPerPass,
      priority: Boolean(user?.priority),
      lastError: user?.lastError ?? null,
      nextPassAt: snap.nextPassAt ?? null,
    };
  }

  /**
   * Moves an active website visitor to the front of the queue when they tap "Reconnect now".
   * Never interrupts an in-progress handshake for that user.
   */
  public prioritizeUser(uid: string): PrioritizeUserResult {
    const snap = this.snapshot;
    if (!this.running || !snap || snap.phase === 'completed' || snap.phase === 'idle') {
      return { action: 'not_in_queue' };
    }
    const userIndex = snap.users.findIndex((u) => u.uid === uid);
    if (userIndex < 0) {
      return { action: 'not_in_queue' };
    }
    const user = snap.users[userIndex];
    if (user.status === 'connected') {
      return { action: 'already_connected' };
    }
    if (user.status === 'connecting') {
      return { action: 'already_connecting' };
    }
    if (
      user.status === 'eliminated_no_license' ||
      user.status === 'eliminated_suspended' ||
      user.status === 'eliminated_never_linked' ||
      user.status === 'logged_out'
    ) {
      return { action: 'not_in_queue' };
    }

    // Move to the very front of the queue and clear paused retry counter
    user.status = 'waiting';
    user.priority = true;
    user.priorityRequestedAt = new Date().toISOString();
    user.attemptsInPass = 0;
    user.updatedAt = user.priorityRequestedAt;
    snap.users.splice(userIndex, 1);
    snap.users.unshift(user);
    this.refreshCounters();
    this.schedulePersist();

    // If queue is currently cooling down between passes, wake it immediately!
    if (this.cooldownResolve) {
      const wake = this.cooldownResolve;
      this.cooldownResolve = null;
      wake();
    }

    const queueStatus = this.getUserStatus(uid);
    return {
      action: 'prioritized',
      position: queueStatus.position ?? 1,
      queueStatus,
    };
  }

  public stop(): void {
    this.stopped = true;
    this.runToken += 1;
    this.clearTimers();
    if (this.snapshot) {
      void this.persistNow();
    }
  }

  public start(options?: { force?: boolean }): boolean {
    if (this.stopped) return false;
    if (this.running && !options?.force) return false;
    if (this.running && options?.force) {
      this.runToken += 1;
      this.clearTimers();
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

  private clearTimers(): void {
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    for (const timer of this.sleepTimers) {
      clearTimeout(timer);
    }
    this.sleepTimers.clear();
    if (this.cooldownResolve) {
      const r = this.cooldownResolve;
      this.cooldownResolve = null;
      r();
    }
  }

  private async runQueueLoop(token: number): Promise<void> {
    const isCancelled = () => this.stopped || this.runToken !== token;
    const concurrency = this.getConcurrency();
    const staggerMs = Math.max(0, this.deps.staggerMs ?? DEFAULT_STAGGER_MS);
    const maxAttempts = Math.max(
      1,
      this.deps.maxAttemptsPerPass ?? DEFAULT_MAX_ATTEMPTS_PER_PASS
    );
    const betweenUsersMs = Math.max(0, this.deps.betweenUsersMs ?? DEFAULT_BETWEEN_USERS_MS);
    const betweenRetriesMs = Math.max(0, this.deps.betweenRetriesMs ?? DEFAULT_BETWEEN_RETRIES_MS);
    const getCooldownMs =
      this.deps.passCooldownMs ??
      ((nextPass) =>
        Math.min(DEFAULT_MAX_PASS_COOLDOWN_MS, Math.max(15_000, (nextPass - 1) * 15_000)));

    const nowIso = new Date().toISOString();
    const runId = `conn_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    this.lastLaunchAtMs = 0;
    this.snapshot = {
      runId,
      phase: 'eliminating',
      passNumber: 1,
      maxAttemptsPerPass: maxAttempts,
      concurrency,
      startedAt: nowIso,
      updatedAt: nowIso,
      finishedAt: null,
      nextPassAt: null,
      totalUsers: 0,
      processedCount: 0,
      currentUid: null,
      activeUids: [],
      counts: computeConnectingCounts([]),
      users: [],
    };
    await this.persistNow();

    // 1. Load all users from cache/MongoDB/storage scan & run FAST elimination phase
    let candidates: ConnectingCandidateInput[] = [];
    try {
      candidates = await this.deps.loadCandidates();
    } catch (err) {
      console.warn(
        '[connecting-queue] failed to load candidates:',
        err instanceof Error ? err.message : String(err)
      );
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
      const providerMismatch = c.providerMismatch?.trim() || null;
      users.push({
        uid: c.uid,
        name: (c.fullName || '').trim() || (c.email || '').split('@')[0] || c.uid.slice(0, 8),
        email: (c.email || '').trim(),
        phone: (c.phoneNumberNormalized || '').trim(),
        status,
        attemptsInPass: 0,
        totalAttempts: 0,
        lastError: providerMismatch && status === 'waiting' ? providerMismatch : null,
        updatedAt: nowIso,
        connectedAt: status === 'connected' ? nowIso : null,
        notifiedLoggedOut: false,
        priority: false,
        priorityRequestedAt: null,
        providerMismatch,
      });
    }

    // Prioritize most recently active accounts so active groups come back first
    const lastActiveByUid = new Map<string, number>();
    for (const c of candidates) {
      if (c?.uid && typeof c.lastActiveAtMs === 'number' && Number.isFinite(c.lastActiveAtMs)) {
        lastActiveByUid.set(c.uid, c.lastActiveAtMs);
      }
    }
    users.sort((a, b) => {
      if (a.status === 'waiting' && b.status !== 'waiting') return -1;
      if (b.status === 'waiting' && a.status !== 'waiting') return 1;
      if (a.status === 'waiting' && b.status === 'waiting') {
        const diff = (lastActiveByUid.get(b.uid) ?? 0) - (lastActiveByUid.get(a.uid) ?? 0);
        if (diff !== 0) return diff;
      }
      return 0;
    });

    this.snapshot.users = users;
    this.snapshot.totalUsers = users.length;
    this.refreshCounters();

    // Notify users already detected as logged out during discovery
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

    // Helper: pick the next waiting user (priority website visitors ALWAYS go first)
    const claimNextWaitingUser = (): ConnectingQueueUser | null => {
      if (!this.snapshot) return null;
      const waiting = this.snapshot.users.filter((u) => u.status === 'waiting');
      if (waiting.length === 0) return null;
      waiting.sort((a, b) => {
        if (Boolean(a.priority) !== Boolean(b.priority)) {
          return a.priority ? -1 : 1;
        }
        if (a.priority && b.priority) {
          const ta = a.priorityRequestedAt ? Date.parse(a.priorityRequestedAt) : 0;
          const tb = b.priorityRequestedAt ? Date.parse(b.priorityRequestedAt) : 0;
          return ta - tb;
        }
        return 0;
      });
      const next = waiting[0];
      next.status = 'connecting';
      next.updatedAt = new Date().toISOString();
      if (!this.snapshot.activeUids.includes(next.uid)) {
        this.snapshot.activeUids.push(next.uid);
      }
      this.snapshot.currentUid = this.snapshot.activeUids[0] ?? null;
      this.refreshCounters();
      this.schedulePersist();
      return next;
    };

    // Helper: process one user completely across up to maxAttempts inside a single pool slot
    const processOneUser = async (user: ConnectingQueueUser): Promise<void> => {
      let resolved = false;
      try {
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
            user.priority = false;
            user.priorityRequestedAt = null;
            user.updatedAt = doneAt;
            resolved = true;
            break;
          }

          if (outcome.status === 'logged_out') {
            const doneAt = new Date().toISOString();
            user.status = 'logged_out';
            user.priority = false;
            user.priorityRequestedAt = null;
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
          if (outcome.skipRetriesInPass) {
            break;
          }
          if (user.attemptsInPass < maxAttempts && betweenRetriesMs > 0) {
            this.schedulePersist();
            await this.sleep(betweenRetriesMs, token);
          }
        }

        if (isCancelled()) return;
        if (!resolved) {
          user.status = 'paused';
          user.priority = false;
          user.priorityRequestedAt = null;
          user.updatedAt = new Date().toISOString();
        }
      } finally {
        if (this.snapshot) {
          this.snapshot.activeUids = this.snapshot.activeUids.filter((id) => id !== user.uid);
          this.snapshot.currentUid = this.snapshot.activeUids[0] ?? null;
          this.refreshCounters();
          await this.persistNow();
        }
      }
      if (betweenUsersMs > 0 && !isCancelled()) {
        await this.sleep(betweenUsersMs, token);
      }
    };

    // 2. Gentle staggered sliding-window pool across Pass 1, Pass 2, Pass 3...
    let staggerQueue: Promise<void> = Promise.resolve();
    const waitForStagger = async (): Promise<void> => {
      if (staggerMs <= 0) return;
      const runSlot = async () => {
        if (isCancelled()) return;
        const now = Date.now();
        const waitMs = Math.max(0, this.lastLaunchAtMs + staggerMs - now);
        if (waitMs > 0) {
          await this.sleep(waitMs, token);
        }
        this.lastLaunchAtMs = Date.now();
      };
      const next = staggerQueue.then(runSlot);
      staggerQueue = next.catch(() => undefined);
      await next;
    };

    while (!isCancelled()) {
      const hasWaiting = this.snapshot.users.some((u) => u.status === 'waiting');
      if (hasWaiting) {
        const poolSize = Math.max(1, concurrency);
        const workers: Promise<void>[] = [];
        for (let slot = 0; slot < poolSize; slot += 1) {
          workers.push(
            (async () => {
              while (!isCancelled()) {
                const nextUser = claimNextWaitingUser();
                if (!nextUser) return;
                await waitForStagger();
                if (isCancelled()) return;
                await processOneUser(nextUser);
              }
            })()
          );
        }
        await Promise.all(workers);
      }

      if (isCancelled()) return;

      // If a website visitor prioritized themselves while the last slot was wrapping up, loop right away!
      if (this.snapshot.users.some((u) => u.status === 'waiting')) {
        continue;
      }

      // Check if any licensed, non-suspended, linked users are paused waiting for retry
      // Do NOT keep retrying permanent provider mismatches endlessly if nothing else is paused — still let admin see them clearly.
      const pausedUsers = this.snapshot.users.filter((u) => u.status === 'paused');
      const retryablePaused = pausedUsers.filter((u) => !u.providerMismatch);
      if (retryablePaused.length === 0) {
        this.snapshot.phase = 'completed';
        this.snapshot.currentUid = null;
        this.snapshot.activeUids = [];
        this.snapshot.nextPassAt = null;
        this.snapshot.finishedAt = new Date().toISOString();
        this.refreshCounters();
        await this.persistNow();
        return;
      }

      // Prepare next pass for retryable paused users (can be woken early by prioritizeUser!)
      const nextPass = this.snapshot.passNumber + 1;
      const cooldownMs = getCooldownMs(nextPass);
      this.snapshot.phase = 'cooling_down';
      this.snapshot.currentUid = null;
      this.snapshot.activeUids = [];
      this.snapshot.nextPassAt = new Date(Date.now() + cooldownMs).toISOString();
      this.refreshCounters();
      await this.persistNow();

      if (cooldownMs > 0) {
        await this.sleepCooldown(cooldownMs, token);
      }
      if (isCancelled()) return;

      // Re-queue paused retryable users if nobody already jumped in as waiting
      for (const u of retryablePaused) {
        if (u.status === 'paused') {
          u.status = 'waiting';
          u.attemptsInPass = 0;
          u.updatedAt = new Date().toISOString();
        }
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
      activeUids: Array.isArray(s.activeUids) ? [...s.activeUids] : s.currentUid ? [s.currentUid] : [],
      concurrency: s.concurrency ?? this.getConcurrency(),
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
        const parsed = doc as unknown as ConnectingQueueSnapshot;
        this.snapshot = {
          ...parsed,
          concurrency: parsed.concurrency ?? this.getConcurrency(),
          activeUids: Array.isArray(parsed.activeUids)
            ? parsed.activeUids
            : parsed.currentUid
              ? [parsed.currentUid]
              : [],
        };
      }
    } catch {
      // Non-fatal
    }
  }

  private sleep(ms: number, token: number): Promise<void> {
    if (this.stopped || this.runToken !== token || ms <= 0) return Promise.resolve();
    return new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        this.sleepTimers.delete(timer);
        resolve();
      }, ms);
      this.sleepTimers.add(timer);
      if (typeof timer.unref === 'function') timer.unref();
    });
  }

  private sleepCooldown(ms: number, token: number): Promise<void> {
    if (this.stopped || this.runToken !== token || ms <= 0) return Promise.resolve();
    return new Promise<void>((resolve) => {
      let finished = false;
      const done = () => {
        if (finished) return;
        finished = true;
        if (this.cooldownResolve === done) this.cooldownResolve = null;
        this.sleepTimers.delete(timer);
        clearTimeout(timer);
        resolve();
      };
      this.cooldownResolve = done;
      const timer = setTimeout(done, ms);
      this.sleepTimers.add(timer);
      if (typeof timer.unref === 'function') timer.unref();
    });
  }
}
