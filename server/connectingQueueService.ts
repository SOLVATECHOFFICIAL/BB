import crypto from 'node:crypto';
import {
  classifyUserForConnectingQueue,
  computeConnectingCounts,
  computeProcessedCount,
  getAttemptTimeoutMsForPass,
  type CompanyQueueContext,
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
const DEFAULT_MAX_PASSES = 3;
const DEFAULT_MAX_ATTEMPTS_PER_PASS = 2;
const DEFAULT_BETWEEN_USERS_MS = 800;
const DEFAULT_BETWEEN_RETRIES_MS = 3000;
const DEFAULT_DELAYED_RETRY_MS = 20 * 60_000;

export type ReconnectOneOutcome =
  | { status: 'connected' }
  | { status: 'logged_out'; reason?: string }
  | { status: 'needs_attention'; reason?: string }
  | { status: 'retry'; reason?: string; skipRetriesInPass?: boolean };

export type PrioritizeUserResult =
  | { action: 'already_connected' }
  | { action: 'already_connecting' }
  | { action: 'prioritized'; position: number; queueStatus: CustomerQueueStatus }
  | { action: 'not_in_queue' };

export interface ReconnectOneContext {
  passNumber: number;
  timeoutMs: number;
  isCancelled: () => boolean;
}

export interface ConnectingQueueDeps {
  loadCandidates: () => Promise<ConnectingCandidateInput[]>;
  reconnectOne: (uid: string, ctx?: ReconnectOneContext) => Promise<ReconnectOneOutcome>;
  notifyLoggedOut?: (uid: string, reason: string) => Promise<void>;
  notifyNeedsAttention?: (uid: string, reason: string) => Promise<void>;
  /** Maximum concurrent handshakes (default 3; clamped 1..25). */
  concurrency?: number;
  /** Minimum delay between launching consecutive handshake slots (default 2500ms). */
  staggerMs?: number;
  /** Maximum automatic passes before stopping (default 3 — never loops forever). */
  maxPasses?: number;
  /** Attempts per user inside each pass (default 2). */
  maxAttemptsPerPass?: number;
  betweenUsersMs?: number;
  betweenRetriesMs?: number;
  passCooldownMs?: (nextPassNumber: number) => number;
  /** Single quiet safety retry outside the main queue after Pass 3 needs_attention (default 20 min; 0 disables). */
  delayedRetryDelayMs?: number;
}

export function resolveConnectingQueueConcurrency(raw?: number | string | null): number {
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return DEFAULT_CONCURRENCY;
  return Math.max(1, Math.min(MAX_ALLOWED_CONCURRENCY, Math.floor(num)));
}

function defaultPassCooldownMs(nextPassNumber: number): number {
  // Pass 2 waits 45s; Pass 3 (final) waits 120s
  if (nextPassNumber <= 2) return 45_000;
  return 120_000;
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
  private cancelledUidsForPairing = new Set<string>();
  private lastLaunchAtMs = 0;
  private loadedFromMongo = false;
  private singleUserInFlight = new Set<string>();
  private delayedRetryTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private listeners = new Set<(snapshot: ConnectingQueueSnapshot & { running: boolean }) => void>();

  constructor(deps: ConnectingQueueDeps) {
    this.deps = deps;
  }

  public subscribe(
    listener: (snapshot: ConnectingQueueSnapshot & { running: boolean }) => void
  ): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emitSnapshot(): void {
    if (!this.snapshot || this.listeners.size === 0) return;
    const payload = { ...this.cloneSnapshot(this.snapshot), running: this.running };
    for (const listener of this.listeners) {
      try {
        listener(payload);
      } catch {
        // Non-fatal listener error
      }
    }
  }

  private ensureSnapshot(): ConnectingQueueSnapshot {
    if (!this.snapshot) {
      const nowIso = new Date().toISOString();
      this.snapshot = {
        runId: 'live',
        phase: 'idle',
        passNumber: 0,
        maxPasses: this.getMaxPasses(),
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
    return this.snapshot;
  }

  private isStorageCooldownReason(reason?: string | null): boolean {
    if (!reason) return false;
    return /STORAGE_TIMEOUT|MONGODB_TIMEOUT|cooling down|MongoDB connection recently timed out/i.test(
      reason
    );
  }

  public getConcurrency(): number {
    return resolveConnectingQueueConcurrency(
      this.deps.concurrency ?? process.env.CONNECTING_QUEUE_CONCURRENCY
    );
  }

  public getMaxPasses(): number {
    return Math.max(1, this.deps.maxPasses ?? DEFAULT_MAX_PASSES);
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
        maxPasses: this.getMaxPasses(),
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

  public getTrackedUids(): string[] {
    if (!this.snapshot) return [];
    return this.snapshot.users.map((u) => u.uid);
  }

  /**
   * Synchronizes Connecting Queue state directly into Company Recovery Hub so:
   * - Solved/connected users are NEVER listed as problems or messaged.
   * - Users still actively being tried in Passes 1..3 are held back cleanly (no false alarms).
   * - Users who genuinely failed all 3 passes (needs_attention) or logged out appear with real errors.
   */
  public getCompanyQueueContext(): CompanyQueueContext {
    const ctx: CompanyQueueContext = {
      activeUids: new Set<string>(),
      connectedUids: new Set<string>(),
      needsAttentionByUid: new Map<string, string>(),
      loggedOutByUid: new Map<string, string>(),
    };
    const snap = this.snapshot;
    if (!snap) return ctx;
    const isQueueActive =
      this.running &&
      (snap.phase === 'eliminating' ||
        snap.phase === 'connecting' ||
        snap.phase === 'cooling_down');
    for (const u of snap.users) {
      if (u.status === 'connected') {
        ctx.connectedUids.add(u.uid);
      } else if (u.status === 'logged_out') {
        ctx.loggedOutByUid.set(u.uid, u.lastError || 'Logged out on WhatsApp');
      } else if (u.status === 'needs_attention') {
        ctx.needsAttentionByUid.set(
          u.uid,
          u.lastError || 'Could not reconnect automatically after 3 passes'
        );
      } else if (
        isQueueActive &&
        (u.status === 'waiting' || u.status === 'connecting' || u.status === 'paused')
      ) {
        ctx.activeUids.add(u.uid);
      }
    }
    return ctx;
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
        passNumber: 0,
        maxPasses: this.getMaxPasses(),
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
    const idx =
      user && user.status === 'waiting' ? waitingUsers.findIndex((u) => u.uid === uid) : -1;
    return {
      queueActive,
      phase: snap.phase,
      passNumber: snap.passNumber,
      maxPasses: snap.maxPasses ?? this.getMaxPasses(),
      status: user?.status ?? null,
      position: idx >= 0 ? idx + 1 : null,
      waitingTotal: waitingUsers.length,
      concurrency: snap.concurrency ?? this.getConcurrency(),
      attemptsInPass: user?.attemptsInPass ?? 0,
      maxAttemptsPerPass: snap.maxAttemptsPerPass,
      priority: Boolean(user?.priority),
      lastError: user?.lastError ?? null,
      nextPassAt: snap.nextPassAt ?? null,
      delayedRetryAt: user?.delayedRetryAt ?? null,
    };
  }

  /**
   * Removes a user from the connecting queue when they start requesting a fresh
   * pairing code or QR, so the old queue never fights or interrupts their new link.
   */
  public cancelUserForFreshPairing(uid: string): void {
    this.clearDelayedRetry(uid);
    this.cancelledUidsForPairing.add(uid);
    const snap = this.snapshot;
    if (!snap) return;
    const idx = snap.users.findIndex((u) => u.uid === uid);
    if (idx < 0) return;
    const u = snap.users[idx];
    if (u.status === 'connected') return;
    snap.users.splice(idx, 1);
    snap.activeUids = snap.activeUids.filter((id) => id !== uid);
    snap.currentUid = snap.activeUids[0] ?? null;
    snap.totalUsers = snap.users.length;
    this.refreshCounters();
    this.schedulePersist();
  }

  /**
   * Immediately removes a deleted customer from the live queue pool and notifies listeners.
   */
  public removeUser(uid: string): void {
    this.clearDelayedRetry(uid);
    this.cancelledUidsForPairing.delete(uid);
    const snap = this.snapshot;
    if (!snap) return;
    const prevLen = snap.users.length;
    snap.users = snap.users.filter((item) => item.uid !== uid);
    snap.activeUids = snap.activeUids.filter((id) => id !== uid);
    if (snap.users.length !== prevLen) {
      snap.currentUid = snap.activeUids[0] ?? null;
      snap.totalUsers = snap.users.length;
      this.refreshCounters();
      this.schedulePersist();
    }
  }

  /**
   * Marks a user as solved/connected immediately (e.g. after pairing a new code or
   * manual reconnect) so both the Connecting tab and Company Hub update instantly.
   */
  public markUserConnected(uid: string): void {
    this.clearDelayedRetry(uid);
    this.cancelledUidsForPairing.delete(uid);
    const snap = this.snapshot;
    if (!snap) return;
    const u = snap.users.find((item) => item.uid === uid);
    if (!u || u.status === 'connected') return;
    const nowIso = new Date().toISOString();
    u.status = 'connected';
    u.connectedAt = nowIso;
    u.lastError = null;
    u.priority = false;
    u.priorityRequestedAt = null;
    u.providerMismatch = null;
    u.delayedRetryAt = null;
    u.updatedAt = nowIso;
    snap.activeUids = snap.activeUids.filter((id) => id !== uid);
    snap.currentUid = snap.activeUids[0] ?? null;
    this.refreshCounters();
    this.schedulePersist();
  }

  /**
   * Immediately moves a user out of connected/waiting into logged_out when WhatsApp
   * revokes or unlinks the session on the phone itself.
   */
  public markUserLoggedOut(uid: string, reason = 'Logged out on WhatsApp.'): void {
    this.clearDelayedRetry(uid);
    const snap = this.ensureSnapshot();
    const u = snap.users.find((item) => item.uid === uid);
    if (!u) return;
    if (u.status === 'logged_out' && u.lastError === reason) return;
    const nowIso = new Date().toISOString();
    u.status = 'logged_out';
    u.priority = false;
    u.priorityRequestedAt = null;
    u.delayedRetryAt = null;
    u.lastError = reason.slice(0, 240);
    u.updatedAt = nowIso;
    snap.activeUids = snap.activeUids.filter((id) => id !== uid);
    snap.currentUid = snap.activeUids[0] ?? null;
    this.refreshCounters();
    this.schedulePersist();
  }

  /**
   * Immediately moves a user out of connected/waiting into eliminated_no_license when
   * their licence expires or is revoked.
   */
  public markUserNoLicense(uid: string, reason = 'No active licence.'): void {
    this.clearDelayedRetry(uid);
    const snap = this.ensureSnapshot();
    const u = snap.users.find((item) => item.uid === uid);
    if (!u) return;
    if (u.status === 'eliminated_no_license') return;
    const nowIso = new Date().toISOString();
    u.status = 'eliminated_no_license';
    u.priority = false;
    u.priorityRequestedAt = null;
    u.delayedRetryAt = null;
    u.lastError = reason.slice(0, 240);
    u.updatedAt = nowIso;
    snap.activeUids = snap.activeUids.filter((id) => id !== uid);
    snap.currentUid = snap.activeUids[0] ?? null;
    this.refreshCounters();
    this.schedulePersist();
  }

  /**
   * Non-disruptive live sync: reconciles real worker socket states & fresh license
   * states directly into the snapshot without disconnecting, reconnecting, or blinking
   * any already-connected user. Emits a WebSocket update ONLY when a row actually changes.
   * Returns UIDs that were promoted out of eliminated_no_license and have a saved session
   * ready for targeted single-user reconnect.
   */
  public syncLiveWorkerStates(params: {
    workersByUid: Map<
      string,
      {
        socketLive: boolean;
        status: string;
        removedFromPhone?: boolean;
        failureCategory?: string | null;
        hasSavedSession?: boolean;
        lastError?: string | null;
      }
    >;
    accessByUid?: Map<
      string,
      {
        allowed: boolean;
        isAdmin?: boolean;
        suspended?: boolean;
        reason?: string | null;
      }
    >;
    freeAccessActive?: boolean;
    liveUsers?: ConnectingCandidateInput[];
    authoritativeUserSet?: boolean;
  }): string[] {
    const snap = this.ensureSnapshot();

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    let changed = false;
    const promotedForReconnect: string[] = [];

    // Reconcile the live pool roster: add newly registered/redeemed users immediately
    // and remove deleted users when an authoritative roster is supplied.
    if (Array.isArray(params.liveUsers) && params.liveUsers.length > 0) {
      const liveIds = new Set<string>();
      const existingByUid = new Map(snap.users.map((u) => [u.uid, u]));
      for (const c of params.liveUsers) {
        if (!c?.uid) continue;
        liveIds.add(c.uid);
        const existing = existingByUid.get(c.uid);
        if (!existing) {
          const classified = classifyUserForConnectingQueue(c, nowMs);
          snap.users.push({
            uid: c.uid,
            name: (c.fullName || '').trim() || (c.email || '').split('@')[0] || c.uid.slice(0, 8),
            email: (c.email || '').trim(),
            phone: (c.phoneNumberNormalized || '').trim(),
            status: classified,
            attemptsInPass: 0,
            totalAttempts: 0,
            lastError: null,
            updatedAt: nowIso,
            connectedAt: classified === 'connected' ? nowIso : null,
            notifiedLoggedOut: false,
            notifiedNeedsAttention: false,
            priority: false,
            priorityRequestedAt: null,
            providerMismatch: c.providerMismatch?.trim() || null,
          });
          changed = true;
          if (classified === 'waiting' && c.hasSavedSession && !c.sessionRevoked) {
            promotedForReconnect.push(c.uid);
          }
        } else {
          const nextName = (c.fullName || '').trim() || existing.name;
          const nextEmail = (c.email || '').trim() || existing.email;
          const nextPhone = (c.phoneNumberNormalized || '').trim() || existing.phone;
          if (
            nextName !== existing.name ||
            nextEmail !== existing.email ||
            nextPhone !== existing.phone
          ) {
            existing.name = nextName;
            existing.email = nextEmail;
            existing.phone = nextPhone;
            changed = true;
          }
        }
      }
      if (params.authoritativeUserSet) {
        const beforeCount = snap.users.length;
        snap.users = snap.users.filter((u) => liveIds.has(u.uid));
        snap.activeUids = snap.activeUids.filter((id) => liveIds.has(id));
        if (snap.users.length !== beforeCount) {
          changed = true;
        }
      }
      if (changed) {
        snap.totalUsers = snap.users.length;
      }
    }

    for (const u of snap.users) {
      const worker = params.workersByUid.get(u.uid);
      const access = params.accessByUid?.get(u.uid);
      const liveConnected = Boolean(worker && (worker.socketLive || worker.status === 'connected'));
      const liveConnecting = Boolean(worker && worker.status === 'connecting' && !liveConnected);
      const liveRevoked = Boolean(
        worker && worker.removedFromPhone && worker.failureCategory === 'auth_revoked'
      );

      if (access?.suspended && !access.isAdmin) {
        if (u.status !== 'eliminated_suspended') {
          this.clearDelayedRetry(u.uid);
          u.status = 'eliminated_suspended';
          u.priority = false;
          u.priorityRequestedAt = null;
          u.lastError = (access.reason || 'Account suspended.').slice(0, 240);
          u.updatedAt = nowIso;
          snap.activeUids = snap.activeUids.filter((id) => id !== u.uid);
          changed = true;
        }
        continue;
      }

      if (liveConnected) {
        if (u.status !== 'connected') {
          this.clearDelayedRetry(u.uid);
          u.status = 'connected';
          u.connectedAt = u.connectedAt || nowIso;
          u.lastError = null;
          u.priority = false;
          u.priorityRequestedAt = null;
          u.providerMismatch = null;
          u.updatedAt = nowIso;
          snap.activeUids = snap.activeUids.filter((id) => id !== u.uid);
          changed = true;
        }
        continue;
      }

      // If live access confirms the user has NO active license (and free access is off),
      // immediately move them to eliminated_no_license without disturbing anyone else.
      const explicitlyNoLicense =
        !params.freeAccessActive &&
        Boolean(access && !access.allowed && !access.isAdmin && !access.suspended);
      if (explicitlyNoLicense) {
        if (u.status !== 'eliminated_no_license') {
          this.clearDelayedRetry(u.uid);
          u.status = 'eliminated_no_license';
          u.priority = false;
          u.priorityRequestedAt = null;
          u.lastError = (access?.reason || 'No active licence.').slice(0, 240);
          u.updatedAt = nowIso;
          snap.activeUids = snap.activeUids.filter((id) => id !== u.uid);
          changed = true;
        }
        continue;
      }

      // If user was stuck in eliminated_no_license and now has an active license or free access,
      // immediately promote them out so they are never trapped under "No license".
      const licenseNowActive = Boolean(params.freeAccessActive || access?.allowed || access?.isAdmin);
      if (u.status === 'eliminated_no_license' && licenseNowActive) {
        this.clearDelayedRetry(u.uid);
        u.status = liveRevoked
          ? 'logged_out'
          : liveConnecting
            ? 'connecting'
            : 'waiting';
        u.lastError = null;
        u.notifiedNeedsAttention = false;
        u.delayedRetryAt = null;
        u.delayedRetryUsed = false;
        u.updatedAt = nowIso;
        changed = true;
        if (!liveRevoked && worker?.hasSavedSession) {
          promotedForReconnect.push(u.uid);
        }
        continue;
      }

      // Reflect real WhatsApp logout immediately even while connected
      if (liveRevoked && u.status !== 'logged_out') {
        this.clearDelayedRetry(u.uid);
        u.status = 'logged_out';
        u.priority = false;
        u.priorityRequestedAt = null;
        u.lastError = (worker?.lastError || 'Logged out on WhatsApp.').slice(0, 240);
        u.updatedAt = nowIso;
        snap.activeUids = snap.activeUids.filter((id) => id !== u.uid);
        changed = true;
        continue;
      }

      // Reflect real live drop: if marked connected in queue but socket is no longer live
      if (u.status === 'connected' && worker && !liveConnected) {
        u.status = liveConnecting ? 'connecting' : 'waiting';
        u.updatedAt = nowIso;
        if (liveConnecting && !snap.activeUids.includes(u.uid)) {
          snap.activeUids.push(u.uid);
        }
        changed = true;
        continue;
      }

      // Reflect active connecting handshake in real time
      if (liveConnecting && u.status === 'waiting') {
        u.status = 'connecting';
        u.updatedAt = nowIso;
        if (!snap.activeUids.includes(u.uid)) {
          snap.activeUids.push(u.uid);
        }
        changed = true;
      }
    }

    if (changed) {
      snap.currentUid = snap.activeUids[0] ?? null;
      this.refreshCounters();
      this.schedulePersist();
    }

    return promotedForReconnect;
  }

  /**
   * Immediately moves a user out of connected/waiting into eliminated_suspended when
   * an administrator suspends their account.
   */
  public markUserSuspended(uid: string, reason = 'Account suspended.'): void {
    this.clearDelayedRetry(uid);
    const snap = this.ensureSnapshot();
    const u = snap.users.find((item) => item.uid === uid);
    if (!u) return;
    if (u.status === 'eliminated_suspended') return;
    const nowIso = new Date().toISOString();
    u.status = 'eliminated_suspended';
    u.priority = false;
    u.priorityRequestedAt = null;
    u.delayedRetryAt = null;
    u.lastError = reason.slice(0, 240);
    u.updatedAt = nowIso;
    snap.activeUids = snap.activeUids.filter((id) => id !== uid);
    snap.currentUid = snap.activeUids[0] ?? null;
    this.refreshCounters();
    this.schedulePersist();
  }

  /**
   * Targeted single-user 3-pass reconnect (used live when someone redeems a key,
   * gets time granted, payment approved, or unsuspended) — never disturbs the other
   * connected bots or restarts the full queue!
   */
  public async enqueueSingleUserReconnect(candidate: ConnectingCandidateInput): Promise<void> {
    if (!candidate?.uid || this.stopped) return;
    const uid = candidate.uid;
    this.clearDelayedRetry(uid);
    this.cancelledUidsForPairing.delete(uid);

    const snap = this.ensureSnapshot();
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const classified = classifyUserForConnectingQueue(candidate, nowMs);

    let user = snap.users.find((item) => item.uid === uid);
    if (!user) {
      user = {
        uid,
        name:
          (candidate.fullName || '').trim() ||
          (candidate.email || '').split('@')[0] ||
          uid.slice(0, 8),
        email: (candidate.email || '').trim(),
        phone: (candidate.phoneNumberNormalized || '').trim(),
        status: classified,
        attemptsInPass: 0,
        totalAttempts: 0,
        lastError: null,
        updatedAt: nowIso,
        connectedAt: classified === 'connected' ? nowIso : null,
        notifiedLoggedOut: false,
        notifiedNeedsAttention: false,
        priority: true,
        priorityRequestedAt: nowIso,
        providerMismatch: candidate.providerMismatch?.trim() || null,
      };
      snap.users.unshift(user);
      snap.totalUsers = snap.users.length;
    } else {
      user.status = classified;
      user.priority = classified === 'waiting';
      user.priorityRequestedAt = classified === 'waiting' ? nowIso : null;
      user.attemptsInPass = 0;
      user.lastError = null;
      user.updatedAt = nowIso;
      if (classified === 'connected') {
        user.connectedAt = nowIso;
      }
      if (classified === 'waiting') {
        user.notifiedNeedsAttention = false;
        user.delayedRetryAt = null;
        user.delayedRetryUsed = false;
      }
    }

    this.refreshCounters();
    this.schedulePersist();

    if (classified !== 'waiting') {
      return;
    }

    // If the global queue is actively running, just prioritize them in it so there's zero duplicate worker!
    if (this.running && snap.phase !== 'completed' && snap.phase !== 'idle') {
      this.prioritizeUser(uid);
      return;
    }

    if (this.singleUserInFlight.has(uid)) return;
    this.singleUserInFlight.add(uid);

    const maxPasses = this.getMaxPasses();
    const maxAttempts = Math.max(1, this.deps.maxAttemptsPerPass ?? DEFAULT_MAX_ATTEMPTS_PER_PASS);
    const getCooldownMs = this.deps.passCooldownMs ?? defaultPassCooldownMs;
    const token = this.runToken;

    void (async () => {
      try {
        for (let pass = 1; pass <= maxPasses; pass += 1) {
          if (this.stopped || this.cancelledUidsForPairing.has(uid)) return;
          const target = this.snapshot?.users.find((u) => u.uid === uid);
          if (!target || target.status === 'connected' || target.status === 'logged_out') return;
          if (target.status === 'eliminated_no_license' || target.status === 'eliminated_suspended') return;

          target.status = 'connecting';
          target.attemptsInPass = 0;
          target.updatedAt = new Date().toISOString();
          if (!this.snapshot!.activeUids.includes(uid)) {
            this.snapshot!.activeUids.push(uid);
          }
          this.snapshot!.currentUid = this.snapshot!.activeUids[0] ?? null;
          this.refreshCounters();
          this.schedulePersist();

          const timeoutMs = getAttemptTimeoutMsForPass(pass);
          let resolved = false;
          while (
            !this.stopped &&
            !this.cancelledUidsForPairing.has(uid) &&
            target.attemptsInPass < maxAttempts
          ) {
            const liveStatus: string = target.status;
            if (liveStatus === 'connected' || liveStatus === 'logged_out') {
              resolved = true;
              break;
            }
            target.attemptsInPass += 1;
            target.totalAttempts += 1;
            target.updatedAt = new Date().toISOString();
            this.schedulePersist();

            let outcome: ReconnectOneOutcome;
            try {
              outcome = await this.deps.reconnectOne(uid, {
                passNumber: pass,
                timeoutMs,
                isCancelled: () =>
                  this.stopped ||
                  this.cancelledUidsForPairing.has(uid) ||
                  target.status === 'connected',
              });
            } catch (err) {
              outcome = {
                status: 'retry',
                reason: err instanceof Error ? err.message : 'Connection error',
              };
            }

            if (outcome.status === 'connected') {
              const doneAt = new Date().toISOString();
              target.status = 'connected';
              target.connectedAt = doneAt;
              target.lastError = null;
              target.priority = false;
              target.updatedAt = doneAt;
              resolved = true;
              break;
            }
            if (outcome.status === 'logged_out') {
              const doneAt = new Date().toISOString();
              target.status = 'logged_out';
              target.lastError = outcome.reason || 'Logged out on WhatsApp.';
              target.priority = false;
              target.updatedAt = doneAt;
              resolved = true;
              break;
            }
            if (outcome.status === 'needs_attention') {
              target.status = 'needs_attention';
              target.lastError = outcome.reason || 'Could not reconnect automatically.';
              target.priority = false;
              target.updatedAt = new Date().toISOString();
              resolved = true;
              break;
            }

            target.lastError = outcome.reason || 'Temporary connection error';
            target.updatedAt = new Date().toISOString();
            if (target.attemptsInPass < maxAttempts) {
              const waitMs = this.isStorageCooldownReason(target.lastError) ? 12_000 : DEFAULT_BETWEEN_RETRIES_MS;
              this.schedulePersist();
              await this.sleep(waitMs, token);
            }
          }

          if (this.snapshot) {
            this.snapshot.activeUids = this.snapshot.activeUids.filter((id) => id !== uid);
            this.snapshot.currentUid = this.snapshot.activeUids[0] ?? null;
          }
          if (resolved) {
            this.refreshCounters();
            this.schedulePersist();
            return;
          }

          if (pass < maxPasses) {
            target.status = 'paused';
            target.updatedAt = new Date().toISOString();
            this.refreshCounters();
            this.schedulePersist();
            const cooldownMs = Math.max(10_000, getCooldownMs(pass + 1));
            await this.sleep(cooldownMs, token);
          } else {
            target.status = 'needs_attention';
            target.priority = false;
            target.lastError =
              target.lastError ||
              `Could not reconnect after ${maxPasses} passes. Open Pair to reconnect or link a new code.`;
            target.updatedAt = new Date().toISOString();
            this.scheduleDelayedRetry(target);
            this.refreshCounters();
            this.schedulePersist();
            if (!target.notifiedNeedsAttention && this.deps.notifyNeedsAttention) {
              target.notifiedNeedsAttention = true;
              void this.deps.notifyNeedsAttention(uid, target.lastError).catch(() => undefined);
            }
          }
        }
      } finally {
        this.singleUserInFlight.delete(uid);
        if (this.snapshot) {
          this.snapshot.activeUids = this.snapshot.activeUids.filter((id) => id !== uid);
          this.snapshot.currentUid = this.snapshot.activeUids[0] ?? null;
          this.refreshCounters();
          this.schedulePersist();
        }
      }
    })();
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
      user.status === 'logged_out' ||
      user.status === 'needs_attention'
    ) {
      return { action: 'not_in_queue' };
    }

    this.clearDelayedRetry(uid);
    user.status = 'waiting';
    user.priority = true;
    user.delayedRetryAt = null;
    user.priorityRequestedAt = new Date().toISOString();
    user.attemptsInPass = 0;
    user.updatedAt = user.priorityRequestedAt;
    snap.users.splice(userIndex, 1);
    snap.users.unshift(user);
    this.refreshCounters();
    this.schedulePersist();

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
    for (const timer of this.delayedRetryTimers.values()) {
      clearTimeout(timer);
    }
    this.delayedRetryTimers.clear();
    if (this.cooldownResolve) {
      const r = this.cooldownResolve;
      this.cooldownResolve = null;
      r();
    }
  }

  private clearDelayedRetry(uid: string): void {
    const existing = this.delayedRetryTimers.get(uid);
    if (existing) {
      clearTimeout(existing);
      this.delayedRetryTimers.delete(uid);
    }
    const u = this.snapshot?.users.find((item) => item.uid === uid);
    if (u && u.delayedRetryAt) {
      u.delayedRetryAt = null;
    }
  }

  private isEligibleForDelayedRetry(user: ConnectingQueueUser): boolean {
    if (this.stopped || this.cancelledUidsForPairing.has(user.uid)) return false;
    if (user.delayedRetryUsed) return false;
    if (user.providerMismatch) return false;
    const delayMs = this.deps.delayedRetryDelayMs ?? DEFAULT_DELAYED_RETRY_MS;
    if (!Number.isFinite(delayMs) || delayMs <= 0) return false;
    const errText = String(user.lastError || '').toLowerCase();
    if (errText.includes('provider_mismatch') || errText.includes('revoked') || errText.includes('logged out')) {
      return false;
    }
    return true;
  }

  /**
   * Schedules a single quiet safety retry outside the main queue (default 20 min later).
   * Cancelled immediately if the user pairs fresh, taps Reconnect, connects, or is suspended.
   */
  private scheduleDelayedRetry(user: ConnectingQueueUser): void {
    if (!this.isEligibleForDelayedRetry(user)) return;
    if (this.delayedRetryTimers.has(user.uid)) return;
    const delayMs = this.deps.delayedRetryDelayMs ?? DEFAULT_DELAYED_RETRY_MS;
    const retryAtIso = new Date(Date.now() + delayMs).toISOString();
    user.delayedRetryAt = retryAtIso;
    const uid = user.uid;

    const timer = setTimeout(() => {
      this.delayedRetryTimers.delete(uid);
      if (this.stopped || this.cancelledUidsForPairing.has(uid)) return;
      const snap = this.snapshot;
      if (!snap) return;
      const target = snap.users.find((u) => u.uid === uid);
      if (!target || target.status !== 'needs_attention' || target.delayedRetryUsed) return;
      if (this.singleUserInFlight.has(uid)) return;

      this.singleUserInFlight.add(uid);
      target.delayedRetryAt = null;
      target.delayedRetryUsed = true;
      target.status = 'connecting';
      target.totalAttempts += 1;
      target.updatedAt = new Date().toISOString();
      if (!snap.activeUids.includes(uid)) {
        snap.activeUids.push(uid);
      }
      snap.currentUid = snap.activeUids[0] ?? null;
      this.refreshCounters();
      this.schedulePersist();

      void (async () => {
        try {
          const outcome = await this.deps.reconnectOne(uid, {
            passNumber: this.getMaxPasses() + 1,
            timeoutMs: getAttemptTimeoutMsForPass(3),
            isCancelled: () =>
              this.stopped ||
              this.cancelledUidsForPairing.has(uid) ||
              target.status === 'connected',
          });
          if (this.stopped || this.cancelledUidsForPairing.has(uid)) return;
          if (outcome.status === 'connected') {
            const doneAt = new Date().toISOString();
            target.status = 'connected';
            target.connectedAt = doneAt;
            target.lastError = null;
            target.priority = false;
            target.providerMismatch = null;
            target.updatedAt = doneAt;
          } else if (outcome.status === 'logged_out') {
            target.status = 'logged_out';
            target.lastError =
              outcome.reason ||
              'WhatsApp logged out this session. Please re-link in Pair.';
            target.updatedAt = new Date().toISOString();
          } else {
            target.status = 'needs_attention';
            target.lastError =
              outcome.reason ||
              'Automatic retry did not succeed. Please re-link WhatsApp in Pair.';
            target.updatedAt = new Date().toISOString();
          }
        } catch (err) {
          if (this.stopped || this.cancelledUidsForPairing.has(uid)) return;
          target.status = 'needs_attention';
          target.lastError =
            err instanceof Error
              ? err.message
              : 'Automatic retry did not succeed. Please re-link WhatsApp in Pair.';
          target.updatedAt = new Date().toISOString();
        } finally {
          this.singleUserInFlight.delete(uid);
          if (this.snapshot) {
            this.snapshot.activeUids = this.snapshot.activeUids.filter((id) => id !== uid);
            this.snapshot.currentUid = this.snapshot.activeUids[0] ?? null;
            this.refreshCounters();
            this.schedulePersist();
          }
        }
      })();
    }, delayMs);
    if (typeof timer.unref === 'function') timer.unref();
    this.delayedRetryTimers.set(uid, timer);
  }

  private async runQueueLoop(token: number): Promise<void> {
    const isCancelled = () => this.stopped || this.runToken !== token;
    const concurrency = this.getConcurrency();
    const staggerMs = Math.max(0, this.deps.staggerMs ?? DEFAULT_STAGGER_MS);
    const maxPasses = this.getMaxPasses();
    const maxAttempts = Math.max(
      1,
      this.deps.maxAttemptsPerPass ?? DEFAULT_MAX_ATTEMPTS_PER_PASS
    );
    const betweenUsersMs = Math.max(0, this.deps.betweenUsersMs ?? DEFAULT_BETWEEN_USERS_MS);
    const betweenRetriesMs = Math.max(0, this.deps.betweenRetriesMs ?? DEFAULT_BETWEEN_RETRIES_MS);
    const getCooldownMs = this.deps.passCooldownMs ?? defaultPassCooldownMs;

    this.cancelledUidsForPairing.clear();
    const nowIso = new Date().toISOString();
    const runId = `conn_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    this.lastLaunchAtMs = 0;
    this.snapshot = {
      runId,
      phase: 'eliminating',
      passNumber: 1,
      maxPasses,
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
        notifiedNeedsAttention: false,
        priority: false,
        priorityRequestedAt: null,
        providerMismatch,
      });
    }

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

    const markNeedsAttention = (user: ConnectingQueueUser, reason: string) => {
      const doneAt = new Date().toISOString();
      user.status = 'needs_attention';
      user.priority = false;
      user.priorityRequestedAt = null;
      user.lastError = reason;
      user.updatedAt = doneAt;
      if (!user.notifiedNeedsAttention && this.deps.notifyNeedsAttention) {
        user.notifiedNeedsAttention = true;
        void this.deps.notifyNeedsAttention(user.uid, reason).catch(() => undefined);
      }
    };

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

    const processOneUser = async (user: ConnectingQueueUser): Promise<void> => {
      const currentPass = this.snapshot?.passNumber ?? 1;
      const attemptTimeoutMs = getAttemptTimeoutMsForPass(currentPass);
      const userCancelled = () =>
        isCancelled() ||
        this.cancelledUidsForPairing.has(user.uid) ||
        user.status === 'connected';
      let resolved = false;
      try {
        while (!userCancelled() && user.attemptsInPass < maxAttempts) {
          user.attemptsInPass += 1;
          user.totalAttempts += 1;
          user.updatedAt = new Date().toISOString();
          this.schedulePersist();

          let outcome: ReconnectOneOutcome;
          try {
            outcome = await this.deps.reconnectOne(user.uid, {
              passNumber: currentPass,
              timeoutMs: attemptTimeoutMs,
              isCancelled: userCancelled,
            });
          } catch (err) {
            outcome = {
              status: 'retry',
              reason: err instanceof Error ? err.message : 'Connection error',
            };
          }
          if (userCancelled()) return;

          if (outcome.status === 'connected') {
            const doneAt = new Date().toISOString();
            user.status = 'connected';
            user.connectedAt = doneAt;
            user.lastError = null;
            user.priority = false;
            user.priorityRequestedAt = null;
            user.providerMismatch = null;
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

          if (outcome.status === 'needs_attention') {
            markNeedsAttention(
              user,
              outcome.reason ||
                'We could not reconnect your bot automatically. Open Pair to reconnect or link a new code.'
            );
            resolved = true;
            break;
          }

          user.lastError = outcome.reason || 'Temporary connection error';
          user.updatedAt = new Date().toISOString();
          if (outcome.skipRetriesInPass) {
            markNeedsAttention(user, user.lastError);
            resolved = true;
            break;
          }
          if (user.attemptsInPass < maxAttempts && betweenRetriesMs > 0) {
            const delayMs = this.isStorageCooldownReason(user.lastError)
              ? Math.max(betweenRetriesMs, 12_000)
              : betweenRetriesMs;
            this.schedulePersist();
            await this.sleep(delayMs, token);
          }
        }

        if (userCancelled()) return;
        if (!resolved) {
          if (currentPass >= maxPasses) {
            // Hard stop after final pass (Pass 3) — schedule at most 1 quiet delayed safety retry
            markNeedsAttention(
              user,
              user.lastError ||
                `Could not reconnect after ${maxPasses} passes. Try reconnecting or link a new code in Pair.`
            );
            this.scheduleDelayedRetry(user);
          } else {
            user.status = 'paused';
            user.priority = false;
            user.priorityRequestedAt = null;
            user.updatedAt = new Date().toISOString();
          }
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

    // Finite pass loop (maxPasses = 3): Pass 1 (75s) -> Pass 2 (120s) -> Pass 3 (120s) -> STOP!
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
                if (isCancelled() || this.cancelledUidsForPairing.has(nextUser.uid)) continue;
                await processOneUser(nextUser);
              }
            })()
          );
        }
        await Promise.all(workers);
      }

      if (isCancelled()) return;

      if (this.snapshot.users.some((u) => u.status === 'waiting')) {
        continue;
      }

      const pausedUsers = this.snapshot.users.filter((u) => u.status === 'paused');
      if (pausedUsers.length === 0) {
        this.snapshot.phase = 'completed';
        this.snapshot.currentUid = null;
        this.snapshot.activeUids = [];
        this.snapshot.nextPassAt = null;
        this.snapshot.finishedAt = new Date().toISOString();
        this.refreshCounters();
        await this.persistNow();
        return;
      }

      // If we somehow reached maxPasses with paused users remaining, finalize them cleanly.
      if (this.snapshot.passNumber >= maxPasses) {
        for (const u of pausedUsers) {
          markNeedsAttention(
            u,
            u.lastError ||
              `Could not reconnect after ${maxPasses} passes. Try reconnecting or link a new code in Pair.`
          );
        }
        this.snapshot.phase = 'completed';
        this.snapshot.currentUid = null;
        this.snapshot.activeUids = [];
        this.snapshot.nextPassAt = null;
        this.snapshot.finishedAt = new Date().toISOString();
        this.refreshCounters();
        await this.persistNow();
        return;
      }

      const nextPass = this.snapshot.passNumber + 1;
      const cooldownMs = Math.max(0, getCooldownMs(nextPass));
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

      for (const u of pausedUsers) {
        if (u.status === 'paused' && !this.cancelledUidsForPairing.has(u.uid)) {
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
    this.emitSnapshot();
  }

  private cloneSnapshot(s: ConnectingQueueSnapshot): ConnectingQueueSnapshot {
    return {
      ...s,
      maxPasses: s.maxPasses ?? this.getMaxPasses(),
      activeUids: Array.isArray(s.activeUids)
        ? [...s.activeUids]
        : s.currentUid
          ? [s.currentUid]
          : [],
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
          maxPasses: parsed.maxPasses ?? this.getMaxPasses(),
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
