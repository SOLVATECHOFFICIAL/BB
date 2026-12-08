import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  analyzeEntropy,
  computeSha256,
  decodeJwtPayload,
  executeBotCommand,
  fromBase64,
  toBase64,
  toHex,
} from './botCommands';
import { DEFAULT_MATRIX_CONFIG } from './matrixEngine';

test('Base64 round-trip preserves UTF-8 text', () => {
  const sample = 'cipherbot://matrix-rain?mode=katakana_ｱｲｳ';
  const encoded = toBase64(sample);
  const decoded = fromBase64(encoded);
  assert.equal(decoded.ok, true);
  if (decoded.ok) {
    assert.equal(decoded.value, sample);
  }
});

test('fromBase64 returns error on malformed input', () => {
  const res = fromBase64('%%%not-valid-base64%%%');
  assert.equal(res.ok, false);
});

test('toHex encodes ASCII bytes accurately', () => {
  assert.equal(toHex('ABC'), '41 42 43');
});

test('computeSha256 matches known SHA-256 digest', async () => {
  const expected = createHash('sha256').update('matrix').digest('hex');
  const hash = await computeSha256('matrix');
  assert.equal(hash, expected);
});

test('analyzeEntropy scores repeated vs varied payloads', () => {
  const low = analyzeEntropy('aaaaaaaaaaaa');
  const high = analyzeEntropy('k9#X!mP2$vL8qR4@zN');
  assert.equal(low.rating, 'Low');
  assert.equal(low.bitsPerChar, 0);
  assert.ok(high.bitsPerChar > 3.5);
  assert.equal(high.rating, 'High-Entropy');
});

test('decodeJwtPayload extracts valid JSON header and payload', () => {
  const header = toBase64(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).replace(/=+$/, '');
  const payload = toBase64(JSON.stringify({ sub: 'dev-01', role: 'admin' })).replace(/=+$/, '');
  const result = decodeJwtPayload(`${header}.${payload}.signature`);
  assert.equal(result.valid, true);
  assert.equal(result.payload?.sub, 'dev-01');
});

test('executeBotCommand handles hash, matrix controls, and script triggers', async () => {
  const expected = createHash('sha256').update('matrix').digest('hex');
  const hashRes = await executeBotCommand('hash matrix', DEFAULT_MATRIX_CONFIG);
  assert.ok(hashRes.entries[0].text.includes(expected));

  const matrixRes = await executeBotCommand('matrix charset hex', DEFAULT_MATRIX_CONFIG);
  assert.equal(matrixRes.matrixPatch?.charset, 'hex');

  const scriptRes = await executeBotCommand('run secret-scan', DEFAULT_MATRIX_CONFIG);
  assert.equal(scriptRes.triggerScriptId, 'secret-scan');
});
