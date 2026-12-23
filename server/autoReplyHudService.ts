import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { AutoReplyRule } from '../src/utils/autoReply.ts';
import {
  areAutoReplyConfigsEqual,
  getActiveHudVersion,
  HUD_CODE_ALPHABET,
  HUD_CODE_LENGTH,
  isValidHudCode,
  mergeAutoReplyRules,
  normalizeHudCode,
  type AutoReplyHudPreview,
  type AutoReplyHudSnapshot,
  type AutoReplyHudVersion,
  type HudImportMode,
  type HudVisibility,
} from '../src/utils/autoReplyHud.ts';
import {
  mongoDeleteAppStateDoc,
  mongoGetAppStateDoc,
  mongoUpsertAppStateDoc,
} from './mongoAppStateStore.ts';

/**
 * Zero-Firestore Auto-Reply HUD Store.
 *
 * - Primary storage: MongoDB `phantom_app_state` (with local JSON fallback when MongoDB isn't configured).
 * - Keeps AT MOST 2 latest saved HUD versions per user: `current` and `previous`.
 *   Saving a 3rd version permanently deletes the oldest key so no new user can ever redeem it again.
 * - Every HUD code is globally unique across all users.
 * - Redeeming someone else's HUD imports their rules and ALWAYS generates a brand-new unique code
 *   for the redeemer (never shares the sender's code).
 * - Public / Private toggle controls whether others can preview/redeem the user's code(s).
 */

interface HudCodeIndexEntry {
  ownerUid: string;
  slot: 'current' | 'previous';
  updatedAt: string;
}

const LOCAL_HUD_FILE = path.resolve(process.cwd(), 'data', 'autoreply-huds.json');

interface LocalHudStoreData {
  users: Record<string, AutoReplyHudSnapshot>;
  codes: Record<string, HudCodeIndexEntry>;
}

const userHudDocId = (uid: string) => `autoreply_hud:${uid}`;
const codeIndexDocId = (code: string) => `autoreply_hud_code:${normalizeHudCode(code)}`;

let localCache: LocalHudStoreData | null = null;

async function loadLocalStore(): Promise<LocalHudStoreData> {
  if (localCache) return localCache;
  try {
    const raw = await fs.readFile(LOCAL_HUD_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<LocalHudStoreData>;
    localCache = {
      users: parsed.users && typeof parsed.users === 'object' ? parsed.users : {},
      codes: parsed.codes && typeof parsed.codes === 'object' ? parsed.codes : {},
    };
  } catch {
    localCache = { users: {}, codes: {} };
  }
  return localCache;
}

async function persistLocalStore(store: LocalHudStoreData): Promise<void> {
  localCache = store;
  try {
    await fs.mkdir(path.dirname(LOCAL_HUD_FILE), { recursive: true });
    await fs.writeFile(LOCAL_HUD_FILE, JSON.stringify(store), 'utf8');
  } catch {
    // Non-fatal in read-only environments
  }
}

function randomHudCode(): string {
  const bytes = crypto.randomBytes(HUD_CODE_LENGTH);
  let out = '';
  for (let i = 0; i < HUD_CODE_LENGTH; i += 1) {
    out += HUD_CODE_ALPHABET[bytes[i] % HUD_CODE_ALPHABET.length];
  }
  return out;
}

function sanitizeRules(raw: unknown): AutoReplyRule[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((r): r is AutoReplyRule => Boolean(r && typeof r === 'object'))
    .slice(0, 200)
    .map((r, idx) => ({
      ...r,
      id: typeof r.id === 'string' && r.id.trim() ? r.id.trim() : `rule_${Date.now()}_${idx}`,
      trigger: typeof r.trigger === 'string' ? r.trigger.slice(0, 400) : '',
      reply: typeof r.reply === 'string' ? r.reply.slice(0, 2000) : '',
      enabled: r.enabled !== false,
    }));
}

async function readUserSnapshot(uid: string): Promise<AutoReplyHudSnapshot | null> {
  const mongo = await mongoGetAppStateDoc(userHudDocId(uid));
  if (mongo && typeof mongo === 'object') {
    return mongo as unknown as AutoReplyHudSnapshot;
  }
  const local = await loadLocalStore();
  return local.users[uid] ?? null;
}

async function writeUserSnapshot(snapshot: AutoReplyHudSnapshot): Promise<void> {
  const wroteMongo = await mongoUpsertAppStateDoc(
    userHudDocId(snapshot.uid),
    'autoreply_hud',
    snapshot as unknown as Record<string, unknown>
  );
  const local = await loadLocalStore();
  local.users[snapshot.uid] = snapshot;
  if (!wroteMongo) {
    await persistLocalStore(local);
  } else {
    await persistLocalStore(local);
  }
}

async function readCodeIndex(code: string): Promise<HudCodeIndexEntry | null> {
  const clean = normalizeHudCode(code);
  if (!clean) return null;
  const mongo = await mongoGetAppStateDoc(codeIndexDocId(clean));
  if (mongo && typeof mongo.ownerUid === 'string') {
    return mongo as unknown as HudCodeIndexEntry;
  }
  const local = await loadLocalStore();
  return local.codes[clean] ?? null;
}

async function writeCodeIndex(code: string, entry: HudCodeIndexEntry): Promise<void> {
  const clean = normalizeHudCode(code);
  const wroteMongo = await mongoUpsertAppStateDoc(
    codeIndexDocId(clean),
    'autoreply_hud_code',
    entry as unknown as Record<string, unknown>
  );
  const local = await loadLocalStore();
  local.codes[clean] = entry;
  if (!wroteMongo) {
    await persistLocalStore(local);
  } else {
    void persistLocalStore(local);
  }
}

async function deleteCodeIndex(code: string | null | undefined): Promise<void> {
  const clean = normalizeHudCode(code ?? '');
  if (!clean) return;
  await mongoDeleteAppStateDoc(codeIndexDocId(clean)).catch(() => undefined);
  const local = await loadLocalStore();
  if (local.codes[clean]) {
    delete local.codes[clean];
    await persistLocalStore(local);
  }
}

async function generateUniqueHudCode(): Promise<string> {
  for (let attempt = 0; attempt < 25; attempt += 1) {
    const candidate = randomHudCode();
    const existing = await readCodeIndex(candidate);
    if (!existing) return candidate;
  }
  // Extremely unlikely collision fallback: append 2 extra hex chars (still within 6-12 alphanumeric)
  return `${randomHudCode()}${crypto.randomBytes(1).toString('hex').toUpperCase()}`.slice(0, 10);
}

export class HudHttpError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function resetHudLocalCacheForTests(): void {
  localCache = { users: {}, codes: {} };
}

export async function getUserAutoReplyHud(uid: string): Promise<AutoReplyHudSnapshot> {
  const existing = await readUserSnapshot(uid);
  if (existing) return existing;
  return {
    uid,
    visibility: 'public',
    current: null,
    previous: null,
    activeSlot: 'current',
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Saves a complete Auto-Reply configuration in ONE write:
 * - Generates ONE brand-new globally unique HUD code.
 * - Keeps the former active version as `previous` (2-key history).
 * - Permanently deletes the old 3rd key so nobody new can ever redeem it again.
 */
export async function saveUserAutoReplyHud(params: {
  uid: string;
  enabled: boolean;
  rules: AutoReplyRule[];
  visibility?: HudVisibility;
}): Promise<AutoReplyHudSnapshot> {
  const existing = await getUserAutoReplyHud(params.uid);
  const activeVersion = getActiveHudVersion(existing);
  const droppedVersion =
    existing.activeSlot === 'previous' ? existing.current : existing.previous;

  const cleanRules = sanitizeRules(params.rules);
  const nextEnabled = Boolean(params.enabled);
  const nextVisibility = params.visibility ?? existing.visibility ?? 'public';

  // Skip rotating 2-key history when the active HUD already matches exactly
  if (
    activeVersion &&
    areAutoReplyConfigsEqual(
      { enabled: activeVersion.enabled, rules: activeVersion.rules },
      { enabled: nextEnabled, rules: cleanRules }
    )
  ) {
    if (nextVisibility !== existing.visibility) {
      const updatedVis: AutoReplyHudSnapshot = {
        ...existing,
        visibility: nextVisibility,
        updatedAt: new Date().toISOString(),
      };
      await writeUserSnapshot(updatedVis);
      return updatedVis;
    }
    return existing;
  }

  const newCode = await generateUniqueHudCode();
  const nowIso = new Date().toISOString();

  const newCurrent: AutoReplyHudVersion = {
    code: newCode,
    enabled: nextEnabled,
    rules: cleanRules,
    savedAt: nowIso,
  };

  // Delete the oldest (3rd) key permanently before updating slots
  if (droppedVersion?.code && droppedVersion.code !== activeVersion?.code) {
    await deleteCodeIndex(droppedVersion.code);
  }

  // Move previous active version into slot `previous` (if present)
  if (activeVersion?.code) {
    await writeCodeIndex(activeVersion.code, {
      ownerUid: params.uid,
      slot: 'previous',
      updatedAt: nowIso,
    });
  }

  await writeCodeIndex(newCode, {
    ownerUid: params.uid,
    slot: 'current',
    updatedAt: nowIso,
  });

  const snapshot: AutoReplyHudSnapshot = {
    uid: params.uid,
    visibility: nextVisibility,
    current: newCurrent,
    previous: activeVersion ?? null,
    activeSlot: 'current',
    updatedAt: nowIso,
  };

  await writeUserSnapshot(snapshot);
  return snapshot;
}

/**
 * Toggles between the creator's 2 latest saved HUD versions (`current` <-> `previous`)
 * without deleting either version.
 */
export async function revertUserAutoReplyHud(uid: string): Promise<{
  snapshot: AutoReplyHudSnapshot;
  activeVersion: AutoReplyHudVersion;
}> {
  const existing = await getUserAutoReplyHud(uid);
  if (!existing.current && !existing.previous) {
    throw new HudHttpError(404, 'NO_HUD_HISTORY', 'Save your Auto-Reply rules first to use Revert.');
  }
  if (!existing.previous) {
    throw new HudHttpError(404, 'NO_PREVIOUS_HUD', 'There is no previous saved version to revert to yet.');
  }

  const nextSlot: 'current' | 'previous' =
    existing.activeSlot === 'current' ? 'previous' : 'current';
  const activeVersion = nextSlot === 'previous' ? existing.previous : existing.current!;

  const snapshot: AutoReplyHudSnapshot = {
    ...existing,
    activeSlot: nextSlot,
    updatedAt: new Date().toISOString(),
  };

  await writeUserSnapshot(snapshot);
  return { snapshot, activeVersion };
}

export async function setUserAutoReplyHudVisibility(
  uid: string,
  visibility: HudVisibility
): Promise<AutoReplyHudSnapshot> {
  const existing = await getUserAutoReplyHud(uid);
  const next: AutoReplyHudSnapshot = {
    ...existing,
    visibility: visibility === 'private' ? 'private' : 'public',
    updatedAt: new Date().toISOString(),
  };
  await writeUserSnapshot(next);
  return next;
}

export async function previewAutoReplyHudByCode(
  rawCode: string,
  requesterUid: string
): Promise<AutoReplyHudPreview> {
  const cleanCode = normalizeHudCode(rawCode);
  if (!isValidHudCode(cleanCode)) {
    throw new HudHttpError(400, 'INVALID_HUD_CODE', 'Enter a valid Auto-Reply HUD code (6–12 letters/numbers).');
  }

  const idx = await readCodeIndex(cleanCode);
  if (!idx) {
    throw new HudHttpError(
      404,
      'HUD_NOT_FOUND',
      'This HUD code does not exist or has expired after newer updates.'
    );
  }

  const ownerHud = await readUserSnapshot(idx.ownerUid);
  if (!ownerHud) {
    throw new HudHttpError(404, 'HUD_NOT_FOUND', 'This HUD code is no longer available.');
  }

  if (ownerHud.visibility === 'private' && idx.ownerUid !== requesterUid) {
    throw new HudHttpError(
      403,
      'HUD_PRIVATE',
      'The owner set this Auto-Reply HUD to Private. Ask them to switch it back to Public.'
    );
  }

  const version =
    ownerHud.current?.code === cleanCode
      ? ownerHud.current
      : ownerHud.previous?.code === cleanCode
      ? ownerHud.previous
      : null;

  if (!version) {
    throw new HudHttpError(
      404,
      'HUD_EXPIRED',
      'This older HUD code was permanently deleted when a newer version was saved.'
    );
  }

  return {
    code: version.code,
    ownerLabel: idx.ownerUid === requesterUid ? 'Your Saved HUD' : 'Shared PHANTOM HUD',
    ruleCount: version.rules.length,
    enabled: version.enabled,
    savedAt: version.savedAt,
    rules: version.rules,
  };
}

/**
 * Redeems another user's HUD code (or imports your own) and ALWAYS generates a
 * brand-new unique HUD code for the redeemer's account — never sharing the source code.
 */
export async function redeemAutoReplyHudCode(params: {
  uid: string;
  code: string;
  mode: HudImportMode;
  existingEnabled: boolean;
  existingRules: AutoReplyRule[];
}): Promise<{
  snapshot: AutoReplyHudSnapshot;
  appliedEnabled: boolean;
  appliedRules: AutoReplyRule[];
  importedCount: number;
}> {
  const preview = await previewAutoReplyHudByCode(params.code, params.uid);
  const mode: HudImportMode = params.mode === 'replace' ? 'replace' : 'merge';
  const appliedRules = mergeAutoReplyRules(
    sanitizeRules(params.existingRules),
    preview.rules,
    mode
  );
  const appliedEnabled =
    mode === 'replace' ? preview.enabled : Boolean(params.existingEnabled || preview.enabled);

  // ALWAYS generate a brand-new unique HUD code for the redeemer
  const snapshot = await saveUserAutoReplyHud({
    uid: params.uid,
    enabled: appliedEnabled,
    rules: appliedRules,
  });

  return {
    snapshot,
    appliedEnabled,
    appliedRules,
    importedCount: preview.ruleCount,
  };
}

/**
 * Lightweight read-only metadata summary used for server-side OpenGraph/WhatsApp previews.
 * Never exposes private HUDs or individual rule texts.
 */
export async function getPublicHudMetaSummary(
  rawCode: string
): Promise<{ code: string; ruleCount: number } | null> {
  try {
    const cleanCode = normalizeHudCode(rawCode);
    if (!isValidHudCode(cleanCode)) return null;
    const idx = await readCodeIndex(cleanCode);
    if (!idx?.ownerUid) return null;
    const ownerHud = await readUserSnapshot(idx.ownerUid);
    if (!ownerHud || ownerHud.visibility === 'private') return null;
    const version =
      ownerHud.current?.code === cleanCode
        ? ownerHud.current
        : ownerHud.previous?.code === cleanCode
          ? ownerHud.previous
          : null;
    if (!version) return null;
    return {
      code: version.code,
      ruleCount: Array.isArray(version.rules) ? version.rules.length : 0,
    };
  } catch {
    return null;
  }
}

/**
 * Removes orphaned code entries in the local JSON fallback HUD store
 * whose code is no longer referenced by any user's current/previous slot.
 * Never deletes active user rules or active 2-key history codes.
 */
export async function pruneLocalOrphanedHudCodes(): Promise<number> {
  const local = await loadLocalStore();
  const activeCodes = new Set<string>();
  for (const hud of Object.values(local.users)) {
    if (hud?.current?.code) activeCodes.add(normalizeHudCode(hud.current.code));
    if (hud?.previous?.code) activeCodes.add(normalizeHudCode(hud.previous.code));
  }
  let removed = 0;
  for (const code of Object.keys(local.codes)) {
    if (!activeCodes.has(normalizeHudCode(code))) {
      delete local.codes[code];
      removed += 1;
    }
  }
  if (removed > 0) {
    await persistLocalStore(local);
  }
  return removed;
}

