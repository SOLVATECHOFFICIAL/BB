import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  clearBrowserSessionVault,
  isValidBrowserSessionVaultRecord,
  loadBrowserSessionVault,
  saveBrowserSessionVault,
} from './browserSessionVault';
import type { SessionBundlePayload } from './sessionStorage';

function makeValidBundle(uid: string): SessionBundlePayload {
  const credsJson = JSON.stringify({ registered: true, me: { id: '2348012345678@s.whatsapp.net' } });
  return {
    schemaVersion: 1,
    uid,
    sessionId: 'primary',
    capturedAt: new Date().toISOString(),
    files: [
      {
        relativePath: 'creds.json',
        contentBase64: Buffer.from(credsJson, 'utf8').toString('base64'),
        bytes: Buffer.byteLength(credsJson, 'utf8'),
      },
    ],
  };
}

test('browserSessionVault stores, isolates per UID, and clears session bundles cleanly', async () => {
  const saved = await saveBrowserSessionVault({
    uid: 'user_alpha_1',
    bundle: makeValidBundle('user_alpha_1'),
    connectedJid: '2348012345678@s.whatsapp.net',
    connectedName: 'Alpha',
  });
  assert.ok(saved);
  assert.equal(saved?.uid, 'user_alpha_1');

  const loaded = await loadBrowserSessionVault('user_alpha_1');
  assert.ok(loaded);
  assert.equal(loaded?.connectedName, 'Alpha');
  assert.equal(loaded?.bundle.files[0].relativePath, 'creds.json');

  // Strict per-UID isolation
  const crossUser = await loadBrowserSessionVault('user_beta_2');
  assert.equal(crossUser, null);

  await clearBrowserSessionVault('user_alpha_1');
  assert.equal(await loadBrowserSessionVault('user_alpha_1'), null);
});

test('isValidBrowserSessionVaultRecord rejects mismatched UID, bad sessionId, and unsafe paths', () => {
  const validBundle = makeValidBundle('owner_1');
  assert.equal(
    isValidBrowserSessionVaultRecord(
      { uid: 'owner_1', sessionId: 'primary', savedAt: new Date().toISOString(), bundle: validBundle },
      'other_user'
    ),
    false
  );
  assert.equal(
    isValidBrowserSessionVaultRecord(
      { uid: 'owner_1', sessionId: 'secondary', savedAt: new Date().toISOString(), bundle: validBundle },
      'owner_1'
    ),
    false
  );
  const unsafeBundle: SessionBundlePayload = {
    ...validBundle,
    files: [
      {
        relativePath: '../creds.json',
        contentBase64: validBundle.files[0].contentBase64,
        bytes: validBundle.files[0].bytes,
      },
    ],
  };
  assert.equal(
    isValidBrowserSessionVaultRecord(
      { uid: 'owner_1', sessionId: 'primary', savedAt: new Date().toISOString(), bundle: unsafeBundle },
      'owner_1'
    ),
    false
  );
});

test('server and UI protect session continuity across Railway restarts and offline periods', () => {
  const serverSrc = fs.readFileSync('server.ts', 'utf8');
  const managerSrc = fs.readFileSync('server/sessionManager.ts', 'utf8');
  const bmSrc = fs.readFileSync('server/baileysManager.ts', 'utf8');
  const pairSrc = fs.readFileSync('src/components/PairTabView.tsx', 'utf8');

  assert.match(serverSrc, /\/api\/whatsapp\/session-vault\/export/);
  assert.match(serverSrc, /\/api\/whatsapp\/session-vault\/import/);
  assert.match(serverSrc, /res\.setHeader\('Cache-Control', 'no-store'\)/);
  assert.match(managerSrc, /startsWith\(authDir \+ path\.sep\)/);
  assert.match(managerSrc, /forceImportSessionAndReconnect/);
  assert.match(bmSrc, /const permanentlyLoggedOut = statusCode === DisconnectReason\.loggedOut;/);
  assert.match(bmSrc, /forceReconnectWithAuthOnDisk/);
  assert.match(pairSrc, /server-paused-panel/);
  assert.match(pairSrc, /restoring-session-panel/);
  assert.match(pairSrc, /serverOnline &&[\s\S]*?!restoringSessionBackup &&[\s\S]*?!isReallyConnected/);
});
