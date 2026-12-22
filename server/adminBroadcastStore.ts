import crypto from 'node:crypto';

/**
 * Pure in-memory (RAM-only) Admin WhatsApp Broadcast & Direct Message store.
 *
 * By design, ZERO messages, recipients, jobs, or delivery logs are ever written
 * to Firestore, MongoDB, or disk. Finished jobs are auto-pruned after 15 minutes.
 */

export interface BroadcastRecipient {
  uid: string;
  name: string;
  email: string;
  phone: string;
}

export type BroadcastJobStatus = 'running' | 'done' | 'cancelled' | 'failed';

export interface BroadcastJobSnapshot {
  id: string;
  adminUid: string;
  status: BroadcastJobStatus;
  total: number;
  sent: number;
  failed: number;
  skipped: number;
  currentRecipientName: string | null;
  messagePreview: string;
  errors: string[];
  startedAt: string;
  finishedAt: string | null;
}

interface InternalBroadcastJob extends BroadcastJobSnapshot {
  cancelled: boolean;
  finishedAtMs: number | null;
}

const FINISHED_JOB_TTL_MS = 15 * 60 * 1000;
const MAX_ERROR_ENTRIES = 10;
const MAX_RECIPIENTS_PER_JOB = 500;
const MIN_DELAY_MS = 1800;
const MAX_DELAY_MS = 3200;

const jobsByAdminUid = new Map<string, InternalBroadcastJob>();

function pruneIfExpired(adminUid: string): InternalBroadcastJob | null {
  const job = jobsByAdminUid.get(adminUid);
  if (!job) return null;
  if (
    job.status !== 'running' &&
    job.finishedAtMs !== null &&
    Date.now() - job.finishedAtMs > FINISHED_JOB_TTL_MS
  ) {
    jobsByAdminUid.delete(adminUid);
    return null;
  }
  return job;
}

function toSnapshot(job: InternalBroadcastJob): BroadcastJobSnapshot {
  return {
    id: job.id,
    adminUid: job.adminUid,
    status: job.status,
    total: job.total,
    sent: job.sent,
    failed: job.failed,
    skipped: job.skipped,
    currentRecipientName: job.currentRecipientName,
    messagePreview: job.messagePreview,
    errors: [...job.errors],
    startedAt: job.startedAt,
    finishedAt: job.finishedAt,
  };
}

function cleanPhoneDigits(raw: string): string {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('0')) {
    return `234${digits.slice(1)}`;
  }
  return digits;
}

export function renderBroadcastMessage(
  template: string,
  recipient: BroadcastRecipient
): string {
  const cleanName = recipient.name.trim() || 'there';
  const cleanEmail = recipient.email.trim();
  return template
    .replace(/\{name\}/gi, cleanName)
    .replace(/\{email\}/gi, cleanEmail);
}

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    if (typeof timer.unref === 'function') timer.unref();
  });
}

function randomDelayMs(min = MIN_DELAY_MS, max = MAX_DELAY_MS): number {
  return min + Math.floor(Math.random() * Math.max(1, max - min + 1));
}

function recordError(job: InternalBroadcastJob, label: string, detail: string) {
  if (job.errors.length >= MAX_ERROR_ENTRIES) return;
  const shortDetail = detail.trim().slice(0, 90) || 'Failed to send';
  job.errors.push(`${label}: ${shortDetail}`);
}

export function getActiveAdminBroadcast(adminUid: string): BroadcastJobSnapshot | null {
  const job = pruneIfExpired(adminUid);
  return job ? toSnapshot(job) : null;
}

export function cancelAdminBroadcast(
  adminUid: string,
  jobId: string
): BroadcastJobSnapshot | null {
  const job = pruneIfExpired(adminUid);
  if (!job || job.id !== jobId) return null;
  if (job.status === 'running') {
    job.cancelled = true;
    job.currentRecipientName = null;
  }
  return toSnapshot(job);
}

export function dismissAdminBroadcast(adminUid: string, jobId: string): boolean {
  const job = pruneIfExpired(adminUid);
  if (!job || job.id !== jobId) return false;
  if (job.status === 'running') return false;
  jobsByAdminUid.delete(adminUid);
  return true;
}

export class BroadcastConflictError extends Error {
  public readonly statusCode = 409;
  public readonly code = 'BROADCAST_ALREADY_RUNNING';
  constructor(message = 'Another WhatsApp broadcast is still running. Cancel it or wait for it to finish.') {
    super(message);
  }
}

export interface StartBroadcastOptions {
  adminUid: string;
  recipients: BroadcastRecipient[];
  messageTemplate: string;
  sendTextMessage: (phoneDigits: string, text: string) => Promise<void>;
  minDelayMs?: number;
  maxDelayMs?: number;
}

export function startAdminWhatsappBroadcast(opts: StartBroadcastOptions): BroadcastJobSnapshot {
  const existing = pruneIfExpired(opts.adminUid);
  if (existing && existing.status === 'running') {
    throw new BroadcastConflictError();
  }

  const messageTemplate = opts.messageTemplate.trim();
  if (!messageTemplate) {
    throw Object.assign(new Error('Please enter a message to send.'), {
      statusCode: 400,
      code: 'BROADCAST_EMPTY_MESSAGE',
    });
  }

  const deduped: BroadcastRecipient[] = [];
  const seenPhones = new Set<string>();
  let skipped = 0;

  for (const raw of opts.recipients.slice(0, MAX_RECIPIENTS_PER_JOB)) {
    const phoneDigits = cleanPhoneDigits(raw.phone || '');
    if (phoneDigits.length < 7 || phoneDigits.length > 16) {
      skipped += 1;
      continue;
    }
    if (seenPhones.has(phoneDigits)) {
      skipped += 1;
      continue;
    }
    seenPhones.add(phoneDigits);
    deduped.push({
      uid: String(raw.uid || '').trim(),
      name: String(raw.name || '').trim(),
      email: String(raw.email || '').trim(),
      phone: phoneDigits,
    });
  }

  if (deduped.length === 0) {
    throw Object.assign(
      new Error('No valid phone numbers found in the selected users.'),
      { statusCode: 400, code: 'BROADCAST_NO_VALID_RECIPIENTS' }
    );
  }

  const messagePreview =
    messageTemplate.length > 60 ? `${messageTemplate.slice(0, 57)}...` : messageTemplate;

  const job: InternalBroadcastJob = {
    id: `bc_${crypto.randomBytes(8).toString('hex')}`,
    adminUid: opts.adminUid,
    status: 'running',
    total: deduped.length,
    sent: 0,
    failed: 0,
    skipped,
    currentRecipientName: deduped[0]?.name || deduped[0]?.phone || null,
    messagePreview,
    errors: [],
    startedAt: new Date().toISOString(),
    finishedAt: null,
    cancelled: false,
    finishedAtMs: null,
  };

  jobsByAdminUid.set(opts.adminUid, job);

  const minDelay = opts.minDelayMs ?? MIN_DELAY_MS;
  const maxDelay = opts.maxDelayMs ?? MAX_DELAY_MS;
  const useDelay = deduped.length > 1;

  // Fire-and-forget background worker (keeps running even if admin switches tabs or closes app)
  void (async () => {
    try {
      for (let i = 0; i < deduped.length; i++) {
        if (job.cancelled) break;

        const recipient = deduped[i];
        const label = recipient.name || recipient.email || recipient.phone;
        job.currentRecipientName = label;

        try {
          const text = renderBroadcastMessage(messageTemplate, recipient);
          await opts.sendTextMessage(recipient.phone, text);
          job.sent += 1;
        } catch (err) {
          job.failed += 1;
          const msg = err instanceof Error ? err.message : 'Send failed';
          recordError(job, label, msg);
          if (/not connected|disconnected|socket closed|stream/i.test(msg)) {
            // Stop quickly if the admin's own WhatsApp disconnected mid-broadcast
            job.status = 'failed';
            job.currentRecipientName = null;
            job.finishedAtMs = Date.now();
            job.finishedAt = new Date(job.finishedAtMs).toISOString();
            return;
          }
        }

        if (i < deduped.length - 1 && !job.cancelled && useDelay) {
          const delay = randomDelayMs(minDelay, maxDelay);
          const step = 250;
          let elapsed = 0;
          while (elapsed < delay && !job.cancelled) {
            await waitMs(Math.min(step, delay - elapsed));
            elapsed += step;
          }
        }
      }

      job.currentRecipientName = null;
      job.status = job.cancelled ? 'cancelled' : job.sent === 0 && job.failed > 0 ? 'failed' : 'done';
      job.finishedAtMs = Date.now();
      job.finishedAt = new Date(job.finishedAtMs).toISOString();
    } catch (err) {
      job.currentRecipientName = null;
      job.status = 'failed';
      recordError(job, 'Broadcast', err instanceof Error ? err.message : 'Unexpected error');
      job.finishedAtMs = Date.now();
      job.finishedAt = new Date(job.finishedAtMs).toISOString();
    }
  })();

  return toSnapshot(job);
}
