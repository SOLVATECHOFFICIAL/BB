import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { AutoReplyRule } from './autoReply.ts';
import {
  buildHudShareMessage,
  buildHudShareUrl,
  isValidHudCode,
  mergeAutoReplyRules,
  normalizeHudCode,
} from './autoReplyHud.ts';
import {
  getUserAutoReplyHud,
  previewAutoReplyHudByCode,
  redeemAutoReplyHudCode,
  resetHudLocalCacheForTests,
  revertUserAutoReplyHud,
  saveUserAutoReplyHud,
  setUserAutoReplyHudVisibility,
} from '../../server/autoReplyHudService.ts';

function makeRule(id: string, trigger: string, reply: string): AutoReplyRule {
  return {
    id,
    trigger,
    reply,
    matchMode: 'contains',
    similarityPercent: 75,
    scope: 'all',
    cooldownSeconds: 20,
    caseSensitive: false,
    enabled: true,
  };
}

test('normalizeHudCode, isValidHudCode, and share link builders work as expected', () => {
  assert.equal(normalizeHudCode(' ab-cd 1234 '), 'ABCD1234');
  assert.equal(isValidHudCode('AB-CD 1234'), true);
  assert.equal(isValidHudCode('short'), false);
  assert.equal(
    buildHudShareUrl('ab12cd34', 'https://phantom.example/'),
    'https://phantom.example/?tab=autoreply&hud=AB12CD34&ref=hud_share'
  );
  const msg = buildHudShareMessage({ code: 'ab12cd34', ruleCount: 2, baseOrigin: 'https://phantom.example' });
  assert.ok(msg.includes('*AB12CD34*'));
  assert.ok(msg.includes('2 rules'));
  assert.ok(msg.includes('hud=AB12CD34'));
});

test('mergeAutoReplyRules deduplicates in merge mode and replaces in replace mode', () => {
  const existing = [makeRule('r1', 'hello', 'Hi there'), makeRule('r2', 'price', '$10')];
  const incoming = [makeRule('r3', 'Hello', 'Duplicate should skip'), makeRule('r4', 'help', 'How can I help?')];

  const merged = mergeAutoReplyRules(existing, incoming, 'merge');
  assert.equal(merged.length, 3);
  assert.equal(merged[0].reply, 'Hi there');
  assert.equal(merged[2].trigger, 'help');

  const replaced = mergeAutoReplyRules(existing, incoming, 'replace');
  assert.equal(replaced.length, 2);
  assert.equal(replaced[0].trigger, 'Hello');
});

test('autoReplyHudService keeps max 2 keys, deletes 3rd oldest, enforces privacy, reverts, and assigns unique code on redeem', async () => {
  const hudFile = path.resolve(process.cwd(), 'data', 'autoreply-huds.json');
  let existed = false;
  let originalContent: string | null = null;
  try {
    originalContent = await fs.readFile(hudFile, 'utf8');
    existed = true;
  } catch {
    existed = false;
  }

  try {
    resetHudLocalCacheForTests();

    const v1 = await saveUserAutoReplyHud({
      uid: 'creator_1',
      enabled: true,
      rules: [makeRule('a', 'v1', 'first')],
    });
    const v2 = await saveUserAutoReplyHud({
      uid: 'creator_1',
      enabled: true,
      rules: [makeRule('a', 'v2', 'second')],
    });
    assert.ok(v1.current && v2.current && v2.previous);
    assert.equal(v2.previous.code, v1.current.code);
    assert.notEqual(v2.current.code, v1.current.code);

    // Save a 3rd version — v1 must be permanently deleted!
    const v3 = await saveUserAutoReplyHud({
      uid: 'creator_1',
      enabled: true,
      rules: [makeRule('a', 'v3', 'third')],
    });
    assert.equal(v3.previous?.code, v2.current.code);
    await assert.rejects(
      () => previewAutoReplyHudByCode(v1.current!.code, 'other_user'),
      (err: unknown) => (err as { code?: string }).code === 'HUD_NOT_FOUND'
    );

    // Revert toggles activeSlot between current and previous
    const reverted = await revertUserAutoReplyHud('creator_1');
    assert.equal(reverted.snapshot.activeSlot, 'previous');
    assert.equal(reverted.activeVersion.code, v2.current.code);

    const toggledBack = await revertUserAutoReplyHud('creator_1');
    assert.equal(toggledBack.snapshot.activeSlot, 'current');
    assert.equal(toggledBack.activeVersion.code, v3.current!.code);

    // Private toggle blocks other users, allows owner
    await setUserAutoReplyHudVisibility('creator_1', 'private');
    await assert.rejects(
      () => previewAutoReplyHudByCode(v3.current!.code, 'other_user'),
      (err: unknown) => (err as { code?: string }).code === 'HUD_PRIVATE'
    );
    const ownerPreview = await previewAutoReplyHudByCode(v3.current!.code, 'creator_1');
    assert.equal(ownerPreview.code, v3.current!.code);

    // Re-open public and redeem as another user — MUST produce a brand-new unique code
    await setUserAutoReplyHudVisibility('creator_1', 'public');
    const redeemed = await redeemAutoReplyHudCode({
      uid: 'redeemer_2',
      code: v3.current!.code,
      mode: 'merge',
      existingEnabled: false,
      existingRules: [makeRule('x', 'mine', 'my rule')],
    });
    assert.ok(redeemed.snapshot.current?.code);
    assert.notEqual(redeemed.snapshot.current.code, v3.current!.code);
    assert.equal(redeemed.appliedRules.length, 2);

    const fetched = await getUserAutoReplyHud('redeemer_2');
    assert.equal(fetched.current?.code, redeemed.snapshot.current.code);
  } finally {
    resetHudLocalCacheForTests();
    if (existed && originalContent !== null) {
      await fs.writeFile(hudFile, originalContent, 'utf8');
    } else {
      await fs.rm(hudFile, { force: true });
    }
  }
});
