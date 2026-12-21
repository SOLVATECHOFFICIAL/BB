import { idbDelete, idbGet, idbSet } from './localDb';
import {
  type SessionBundlePayload,
  validateSessionBundlePayload,
} from './sessionStorage';

export interface BrowserSessionVaultRecord {
  uid: string;
  sessionId: string;
  savedAt: string;
  connectedJid?: string | null;
  connectedName?: string | null;
  bundle: SessionBundlePayload;
}

const VAULT_KEY_PREFIX = 'phantom_wa_session_vault_v1_';

function vaultKeyForUid(uid: string): string {
  return `${VAULT_KEY_PREFIX}${uid}`;
}

export function isValidBrowserSessionVaultRecord(
  record: unknown,
  expectedUid: string
): record is BrowserSessionVaultRecord {
  if (!record || typeof record !== 'object') return false;
  const r = record as Partial<BrowserSessionVaultRecord>;
  if (r.uid !== expectedUid || r.sessionId !== 'primary' || !r.bundle) {
    return false;
  }
  const check = validateSessionBundlePayload(r.bundle, expectedUid, 'primary');
  return check.valid;
}

export async function saveBrowserSessionVault(params: {
  uid: string;
  bundle: SessionBundlePayload;
  connectedJid?: string | null;
  connectedName?: string | null;
}): Promise<BrowserSessionVaultRecord | null> {
  const uid = params.uid?.trim();
  if (!uid) return null;
  const check = validateSessionBundlePayload(params.bundle, uid, 'primary');
  if (!check.valid) return null;

  const record: BrowserSessionVaultRecord = {
    uid,
    sessionId: 'primary',
    savedAt: new Date().toISOString(),
    connectedJid: params.connectedJid ?? null,
    connectedName: params.connectedName ?? null,
    bundle: check.payload,
  };
  await idbSet(vaultKeyForUid(uid), record);
  return record;
}

export async function loadBrowserSessionVault(
  uid: string | undefined | null
): Promise<BrowserSessionVaultRecord | null> {
  const cleaned = uid?.trim();
  if (!cleaned) return null;
  const raw = await idbGet<unknown>(vaultKeyForUid(cleaned));
  if (!isValidBrowserSessionVaultRecord(raw, cleaned)) {
    return null;
  }
  return raw;
}

export async function clearBrowserSessionVault(
  uid: string | undefined | null
): Promise<void> {
  const cleaned = uid?.trim();
  if (!cleaned) return;
  await idbDelete(vaultKeyForUid(cleaned));
}
