import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  classifyGroupParticipantsUpdateResults,
  commandRequiresBotAdmin,
  evaluateGroupCommandPermission,
  formatAntiStatusMessage,
  isAdminOnlyCommand,
  isJidAdminInParticipants,
  resolveLiveGroupRoles,
  type GroupRoleParticipant,
} from './commandPermissions.ts';
import {
  DEFAULT_GROUP_SECURITY_SETTINGS,
  parseExtendedCommand,
} from './groupSecurity.ts';
import { buildBotMenuText } from './antiDelete.ts';
import {
  MAX_ANIMATED_STICKER_BYTES,
  MAX_STATIC_STICKER_BYTES,
  MAX_STICKER_SOUND_BYTES,
  isAnimatedGifMedia,
  isSupportedStickerAudioBuffer,
  resolveMediaExtFromMime,
  validateStickerTarget,
} from './stickers.ts';
import {
  convertImageToFullSticker,
  convertStickerToMedia,
  convertVideoToAnimatedSticker,
  repackStickerWebp,
} from '../../server/mediaConverter.ts';

const execFileAsync = promisify(execFile);

const GROUP_PARTICIPANTS: GroupRoleParticipant[] = [
  { id: '1111111111@s.whatsapp.net', admin: 'superadmin' },
  { id: '2222222222@lid', phoneNumber: '2220000000@s.whatsapp.net', admin: 'admin' },
  { id: '3333333333@s.whatsapp.net', admin: null },
  { id: '4444444444@s.whatsapp.net' },
];

const NON_ADMIN_ROLES = {
  metadataOk: true,
  senderIsAdmin: false,
  senderIsSuperAdmin: false,
  botIsAdmin: true,
  botIsSuperAdmin: false,
};

const ADMIN_WITH_BOT_ADMIN = {
  metadataOk: true,
  senderIsAdmin: true,
  senderIsSuperAdmin: false,
  botIsAdmin: true,
  botIsSuperAdmin: false,
};

const ADMIN_WITHOUT_BOT_ADMIN = {
  metadataOk: true,
  senderIsAdmin: true,
  senderIsSuperAdmin: false,
  botIsAdmin: false,
  botIsSuperAdmin: false,
};

function mustParse(text: string) {
  const parsed = parseExtendedCommand(text);
  assert.ok(parsed, `Expected command to parse: ${text}`);
  return parsed;
}

test('1. non-admin .warn is denied', () => {
  const cmd = mustParse('.warn @3333333333');
  const res = evaluateGroupCommandPermission({
    cmd,
    isGroup: true,
    roles: NON_ADMIN_ROLES,
  });
  assert.equal(res.allowed, false);
  if (!res.allowed) {
    assert.equal(res.reason, 'sender_not_admin');
    assert.match(res.message, /Permission denied/i);
  }
});

test('2. non-admin .warns is denied', () => {
  const cmd = mustParse('.warns');
  const res = evaluateGroupCommandPermission({
    cmd,
    isGroup: true,
    roles: NON_ADMIN_ROLES,
  });
  assert.equal(res.allowed, false);
  if (!res.allowed) {
    assert.equal(res.reason, 'sender_not_admin');
    assert.match(res.message, /\.warns/i);
  }
});

test('3. non-admin .resetwarns and .clearwarns are denied', () => {
  for (const raw of ['.resetwarns', '.clearwarns @3333333333']) {
    const res = evaluateGroupCommandPermission({
      cmd: mustParse(raw),
      isGroup: true,
      roles: NON_ADMIN_ROLES,
    });
    assert.equal(res.allowed, false, `${raw} must be denied`);
    if (!res.allowed) {
      assert.equal(res.reason, 'sender_not_admin');
    }
  }
});

test('4. non-admin .kick is denied', () => {
  const res = evaluateGroupCommandPermission({
    cmd: mustParse('.kick @3333333333'),
    isGroup: true,
    roles: NON_ADMIN_ROLES,
  });
  assert.equal(res.allowed, false);
  if (!res.allowed) assert.equal(res.reason, 'sender_not_admin');
});

test('5. non-admin .promote and .demote are denied', () => {
  for (const raw of ['.promote @3333333333', '.demote @2220000000']) {
    const res = evaluateGroupCommandPermission({
      cmd: mustParse(raw),
      isGroup: true,
      roles: NON_ADMIN_ROLES,
    });
    assert.equal(res.allowed, false, `${raw} must be denied`);
    if (!res.allowed) assert.equal(res.reason, 'sender_not_admin');
  }
});

test('6. non-admin .pin is denied', () => {
  const res = evaluateGroupCommandPermission({
    cmd: mustParse('.pin 24h'),
    isGroup: true,
    roles: NON_ADMIN_ROLES,
  });
  assert.equal(res.allowed, false);
  if (!res.allowed) assert.equal(res.reason, 'sender_not_admin');
});

test('7. .del and .delete parse 1–100 and allow owner through gate (handler enforces own-only when non-admin)', () => {
  for (const raw of ['.del', '.del 5', '.delete', '.delete 30']) {
    const res = evaluateGroupCommandPermission({
      cmd: mustParse(raw),
      isGroup: true,
      roles: NON_ADMIN_ROLES,
    });
    assert.equal(res.allowed, true, `${raw} must be allowed through gate so owner can delete own messages`);
  }
  assert.deepEqual(mustParse('.delete 30'), { kind: 'del', count: 30 });
  assert.deepEqual(mustParse('.delete 250'), { kind: 'del', count: 100 });
  assert.deepEqual(mustParse('.delete 0'), { kind: 'del', count: 1 });
  assert.deepEqual(mustParse('.del 100'), { kind: 'del', count: 100 });
});

test('8. non-admin .anti shows ONLY Anti-Delete and Anti-Edit', () => {
  const text = formatAntiStatusMessage({
    isAdmin: false,
    antiDeleteEnabled: true,
    antiEditEnabled: false,
    security: {
      ...DEFAULT_GROUP_SECURITY_SETTINGS,
      antiLinkEnabled: true,
      antiSpamEnabled: true,
      antiBotEnabled: true,
      antiStatusEnabled: true,
      warnLimit: 5,
    },
    greetings: { welcomeEnabled: true, goodbyeEnabled: true },
  });
  assert.match(text, /Anti-Delete/i);
  assert.match(text, /Anti-Edit/i);
  assert.doesNotMatch(text, /Anti-Link/i);
  assert.doesNotMatch(text, /Anti-Spam/i);
  assert.doesNotMatch(text, /Anti-Bot/i);
  assert.doesNotMatch(text, /Anti-Status/i);
  assert.doesNotMatch(text, /Welcome/i);
  assert.doesNotMatch(text, /Goodbye/i);
  assert.doesNotMatch(text, /Max Warnings/i);
});

test('9. admin .anti shows all protections; admin protection commands allowed', () => {
  const text = formatAntiStatusMessage({
    isAdmin: true,
    antiDeleteEnabled: true,
    antiEditEnabled: true,
    security: {
      ...DEFAULT_GROUP_SECURITY_SETTINGS,
      antiLinkEnabled: true,
      antiSpamEnabled: false,
      antiBotEnabled: true,
      antiStatusEnabled: false,
      warnLimit: 4,
    },
    greetings: { welcomeEnabled: true, goodbyeEnabled: false },
  });
  assert.match(text, /Anti-Link/i);
  assert.match(text, /Anti-Spam/i);
  assert.match(text, /Anti-Bot/i);
  assert.match(text, /Anti-Status/i);
  assert.match(text, /Anti-Delete/i);
  assert.match(text, /Anti-Edit/i);
  assert.match(text, /Welcome/i);
  assert.match(text, /Goodbye/i);
  assert.match(text, /Group Max Warnings: \*4\*/);

  for (const raw of [
    '.antilink on',
    '.antispam off',
    '.antibot on',
    '.antistatus off',
    '.antidelete on',
    '.antiedit off',
    '.warnlimit 4',
    '.autowelcome on',
    '.autogoodbye off',
    '.autoon on',
  ]) {
    const cmd = mustParse(raw);
    assert.equal(isAdminOnlyCommand(cmd), true, `${raw} must be admin-only`);
    const denied = evaluateGroupCommandPermission({
      cmd,
      isGroup: true,
      roles: NON_ADMIN_ROLES,
    });
    assert.equal(denied.allowed, false, `non-admin ${raw} must be denied`);
    const allowed = evaluateGroupCommandPermission({
      cmd,
      isGroup: true,
      roles: ADMIN_WITH_BOT_ADMIN,
    });
    assert.equal(allowed.allowed, true, `admin ${raw} must be allowed`);
  }
});

test('10. admin warning commands are allowed', () => {
  for (const raw of [
    '.warn @3333333333',
    '.warns',
    '.clearwarns @3333333333',
    '.resetwarns',
    '.warnlimit 5',
  ]) {
    const res = evaluateGroupCommandPermission({
      cmd: mustParse(raw),
      isGroup: true,
      roles: ADMIN_WITH_BOT_ADMIN,
    });
    assert.equal(res.allowed, true, `${raw} should be allowed for admin`);
  }
});

test('11. bot admin check blocks privileged actions; metadata failure fails closed', async () => {
  for (const raw of ['.kick @3333333333', '.promote @3333333333', '.demote @2220000000', '.pin 24h', '.lock', '.unlock']) {
    const cmd = mustParse(raw);
    assert.equal(commandRequiresBotAdmin(cmd), true);
    const res = evaluateGroupCommandPermission({
      cmd,
      isGroup: true,
      roles: ADMIN_WITHOUT_BOT_ADMIN,
    });
    assert.equal(res.allowed, false, `${raw} must fail when bot lacks admin`);
    if (!res.allowed) {
      assert.equal(res.reason, 'bot_not_admin');
      assert.match(res.message, /PHANTOM needs WhatsApp group admin/i);
    }
  }

  const failedRoles = await resolveLiveGroupRoles({
    fetchMetadata: async () => {
      throw new Error('network timeout');
    },
    senderJids: ['1111111111@s.whatsapp.net'],
    botJids: ['2220000000@s.whatsapp.net'],
  });
  assert.equal(failedRoles.metadataOk, false);
  assert.equal(failedRoles.senderIsAdmin, false);
  assert.equal(failedRoles.botIsAdmin, false);

  const failClosedRes = evaluateGroupCommandPermission({
    cmd: mustParse('.warn @3333333333'),
    isGroup: true,
    roles: failedRoles,
  });
  assert.equal(failClosedRes.allowed, false);
  if (!failClosedRes.allowed) {
    assert.equal(failClosedRes.reason, 'metadata_unavailable');
  }
});

test('12. sticker conversion: static image -> 512x512 WebP, animated GIF/MP4 -> animated WebP with temp cleanup', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'phantom-stk-test-'));
  try {
    const pngPath = path.join(tmpDir, 'sample.png');
    await execFileAsync('ffmpeg', [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'color=c=purple:s=320x240:d=1',
      '-frames:v',
      '1',
      pngPath,
    ]);
    const pngBuf = await fs.readFile(pngPath);
    const staticWebp = await convertImageToFullSticker(pngBuf, 'png');
    assert.equal(staticWebp.toString('latin1', 0, 4), 'RIFF');
    assert.equal(staticWebp.toString('latin1', 8, 12), 'WEBP');
    assert.ok(staticWebp.byteLength <= MAX_STATIC_STICKER_BYTES);

    // Repack static sticker
    const repackedStatic = await repackStickerWebp(staticWebp, false);
    assert.equal(repackedStatic.toString('latin1', 8, 12), 'WEBP');

    // Short animated MP4 (no audio) -> animated WebP
    const mp4Path = path.join(tmpDir, 'sample.mp4');
    await execFileAsync('ffmpeg', [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'testsrc=duration=1.2:size=240x240:rate=8',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      mp4Path,
    ]);
    const mp4Buf = await fs.readFile(mp4Path);
    const animated = await convertVideoToAnimatedSticker(mp4Buf, 'mp4');
    assert.equal(animated.webp.toString('latin1', 0, 4), 'RIFF');
    assert.equal(animated.webp.toString('latin1', 8, 12), 'WEBP');
    assert.ok(animated.webp.includes(Buffer.from('ANIM')), 'Expected ANIM chunk in animated WebP');
    assert.ok(animated.webp.byteLength <= MAX_ANIMATED_STICKER_BYTES);
    assert.equal(animated.soundOgg, undefined);
    assert.equal(animated.soundDurationSec, 0);

    // Short animated GIF
    const gifPath = path.join(tmpDir, 'sample.gif');
    await execFileAsync('ffmpeg', ['-y', '-i', mp4Path, '-vf', 'fps=6,scale=160:-1', gifPath]);
    const gifBuf = await fs.readFile(gifPath);
    const gifRes = await convertVideoToAnimatedSticker(gifBuf, 'gif');
    assert.equal(gifRes.webp.toString('latin1', 8, 12), 'WEBP');
    assert.equal(gifRes.soundDurationSec, 0);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('13. anti-sticker conversion: static WebP -> PNG, animated WebP -> MP4 without false sound claim', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'phantom-antistk-test-'));
  try {
    const pngPath = path.join(tmpDir, 'src.png');
    await execFileAsync('ffmpeg', [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'color=c=blue:s=256x256:d=1',
      '-frames:v',
      '1',
      pngPath,
    ]);
    const staticWebp = await convertImageToFullSticker(await fs.readFile(pngPath), 'png');
    const restoredImg = await convertStickerToMedia(staticWebp, false);
    assert.equal(restoredImg.type, 'image');
    assert.equal(restoredImg.mimetype, 'image/png');
    assert.equal(restoredImg.hasSound, false);
    assert.equal(restoredImg.buffer.subarray(0, 4).toString('hex'), '89504e47');

    const mp4Path = path.join(tmpDir, 'anim.mp4');
    await execFileAsync('ffmpeg', [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'testsrc=duration=1.0:size=160x160:rate=6',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      mp4Path,
    ]);
    const animated = await convertVideoToAnimatedSticker(await fs.readFile(mp4Path), 'mp4');
    const restoredVid = await convertStickerToMedia(animated.webp, true);
    assert.equal(restoredVid.type, 'video');
    assert.equal(restoredVid.mimetype, 'video/mp4');
    assert.equal(restoredVid.hasSound, false);
    assert.equal(restoredVid.buffer.toString('latin1', 4, 8), 'ftyp');
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('14. unsupported media and invalid audio buffers return clear errors', async () => {
  assert.equal(validateStickerTarget({ command: '.sticker', hasQuotedReply: false, sourceType: 'other' }).ok, false);
  assert.equal(validateStickerTarget({ command: '.antisticker', hasQuotedReply: false, sourceType: 'other' }).ok, false);

  const audioErr = validateStickerTarget({ command: '.sticker', hasQuotedReply: true, sourceType: 'audio' });
  assert.equal(audioErr.ok, false);
  if (!audioErr.ok) assert.match(audioErr.error, /Audio-only messages cannot become stickers/i);

  const docUnsupported = validateStickerTarget({
    command: '.sticker',
    hasQuotedReply: true,
    sourceType: 'document',
    documentMediaKind: 'unsupported',
  });
  assert.equal(docUnsupported.ok, false);

  const docGifOk = validateStickerTarget({
    command: '.sticker',
    hasQuotedReply: true,
    sourceType: 'document',
    documentMediaKind: 'gif',
  });
  assert.equal(docGifOk.ok, true);

  const stickerAllowed = validateStickerTarget({
    command: '.sticker',
    hasQuotedReply: true,
    sourceType: 'sticker',
    allowStickerSource: true,
  });
  assert.equal(stickerAllowed.ok, true);

  assert.equal(isAnimatedGifMedia({ mimetype: 'image/gif' }), true);
  assert.equal(isAnimatedGifMedia({ mimetype: 'video/mp4', gifPlayback: true }), true);
  assert.equal(isAnimatedGifMedia({ mimetype: 'image/jpeg' }), false);
  assert.equal(resolveMediaExtFromMime('image/gif'), 'gif');
  assert.equal(resolveMediaExtFromMime('video/webm'), 'webm');
  assert.equal(resolveMediaExtFromMime('audio/ogg; codecs=opus'), 'ogg');

  // Audio format validation matches real WA Sound Sticker rules
  assert.equal(isSupportedStickerAudioBuffer(undefined).supported, false);
  assert.equal(isSupportedStickerAudioBuffer(Buffer.from('ID3fakeMp3Data')).supported, false);
  assert.equal(isSupportedStickerAudioBuffer(Buffer.alloc(MAX_STICKER_SOUND_BYTES + 1, 1)).supported, false);
  const fakeOgg = Buffer.concat([Buffer.from('OggS\x00\x00\x00\x00\x00\x00\x00\x00OpusHead')]);
  assert.deepEqual(isSupportedStickerAudioBuffer(fakeOgg), {
    supported: true,
    mimetype: 'audio/ogg; codecs=opus',
  });
  const fakeM4a = Buffer.from('\x00\x00\x00\x18ftypM4A \x00\x00');
  assert.deepEqual(isSupportedStickerAudioBuffer(fakeM4a), {
    supported: true,
    mimetype: 'audio/mp4',
  });

  await assert.rejects(() => convertImageToFullSticker(Buffer.alloc(0), 'jpg'), /empty/i);
  await assert.rejects(() => convertVideoToAnimatedSticker(Buffer.alloc(0), 'mp4'), /empty/i);
});

test('15. dynamic menu hides admin commands from non-admins, live role changes apply immediately, and server gates before writes', async () => {
  const memberMenu = buildBotMenuText({
    autoReactEmojiCount: 2,
    autoReactEnabledGroups: 3,
    totalGroups: 5,
    antiDeleteDirectEnabled: true,
    antiDeleteEnabledGroups: 4,
    antiEditDirectEnabled: true,
    antiEditEnabledGroups: 4,
    isGroupAdmin: false,
  });
  // Allowed commands remain visible
  for (const allowed of ['.ping', '.uptime', '.ai', '.read', '.sticker', '.antisticker', '.tagall', '.admins', '.link', '.groupinfo', '.profile', '.anti', '.plan', '.expire', '.owner']) {
    assert.ok(memberMenu.includes(allowed), `Non-admin menu should include ${allowed}`);
  }
  // Admin-only commands must be hidden (use word boundary so .pin does not match .ping)
  for (const hidden of ['.kick', '.promote', '.demote', '.pin', '.del', '.lock', '.unlock', '.antilink', '.antibot', '.antistatus', '.antispam', '.antidelete', '.antiedit', '.warnlimit', '.autowelcome', '.autogoodbye', '.autoon', '.warn', '.warns', '.clearwarns', '.resetwarns', '.spam', '.stop']) {
    const escaped = hidden.replace('.', '\\.');
    assert.doesNotMatch(
      memberMenu,
      new RegExp(`${escaped}(?![a-z])`, 'i'),
      `Non-admin menu must hide ${hidden}`
    );
  }
  assert.doesNotMatch(memberMenu, /Anti-Link/i);
  assert.doesNotMatch(memberMenu, /Anti-Spam/i);

  const adminMenu = buildBotMenuText({
    autoReactEmojiCount: 2,
    autoReactEnabledGroups: 3,
    totalGroups: 5,
    antiDeleteDirectEnabled: true,
    antiDeleteEnabledGroups: 4,
    antiEditDirectEnabled: true,
    antiEditEnabledGroups: 4,
    isGroupAdmin: true,
  });
  for (const cmd of ['.kick', '.promote', '.demote', '.pin', '.del', '.warn @user', '.warns', '.clearwarns', '.resetwarns', '.antilink']) {
    assert.ok(adminMenu.includes(cmd), `Admin menu should include ${cmd}`);
  }

  // Live role changes: promoted member gains access, demoted admin loses access immediately
  let liveParticipants = [...GROUP_PARTICIPANTS];
  const beforePromo = isJidAdminInParticipants(liveParticipants, ['3333333333@s.whatsapp.net']);
  assert.equal(beforePromo.isAdmin, false);
  // LID phoneNumber match resolves admin accurately
  assert.equal(isJidAdminInParticipants(liveParticipants, ['2220000000@s.whatsapp.net']).isAdmin, true);

  liveParticipants = liveParticipants.map((p) =>
    p.id === '3333333333@s.whatsapp.net' ? { ...p, admin: 'admin' } : p
  );
  const afterPromo = await resolveLiveGroupRoles({
    fetchMetadata: async () => ({ participants: liveParticipants }),
    senderJids: ['3333333333@s.whatsapp.net'],
    botJids: ['2220000000@s.whatsapp.net'],
  });
  assert.equal(afterPromo.senderIsAdmin, true);

  liveParticipants = liveParticipants.map((p) =>
    p.id === '3333333333@s.whatsapp.net' ? { ...p, admin: null } : p
  );
  const afterDemote = await resolveLiveGroupRoles({
    fetchMetadata: async () => ({ participants: liveParticipants }),
    senderJids: ['3333333333@s.whatsapp.net'],
    botJids: ['2220000000@s.whatsapp.net'],
  });
  assert.equal(afterDemote.senderIsAdmin, false);

  // Verify server/baileysManager.ts enforces owner-only gate, live role check, permission gate before switch, and never deletes triggers
  const serverSrc = await fs.readFile(path.join(process.cwd(), 'server/baileysManager.ts'), 'utf8');
  const handlerStart = serverSrc.indexOf('private async handleExtendedCommand(');
  assert.ok(handlerStart > 0);
  const handlerSlice = serverSrc.slice(handlerStart, handlerStart + 4000);
  const ownerIdx = handlerSlice.indexOf('if (!fromOwner) return;');
  const resolveIdx = handlerSlice.indexOf('resolveLiveGroupRoles(');
  const gateIdx = handlerSlice.indexOf('evaluateGroupCommandPermission(');
  const deleteIdx = handlerSlice.indexOf('reactAndDeleteCommand(');
  const switchIdx = handlerSlice.indexOf('switch (cmd.kind)');
  assert.ok(
    ownerIdx > 0 && resolveIdx > ownerIdx && gateIdx > resolveIdx && switchIdx > gateIdx && deleteIdx === -1,
    'Owner-only gate, live role check, and permission gate must precede switch with no trigger deletion'
  );

  // Verify non-admin allowed public commands remain allowed
  for (const raw of ['.anti', '.admins', '.groupinfo', '.profile', '.link', '.add +15551234567']) {
    const res = evaluateGroupCommandPermission({
      cmd: mustParse(raw),
      isGroup: true,
      roles: NON_ADMIN_ROLES,
    });
    assert.equal(res.allowed, true, `Non-admin should be allowed to run ${raw}`);
  }
});

test('16. classifyGroupParticipantsUpdateResults catches non-throwing WhatsApp failure codes', () => {
  const res = classifyGroupParticipantsUpdateResults(
    ['111@s.whatsapp.net', '222@s.whatsapp.net', '333@s.whatsapp.net'],
    [
      { jid: '111@s.whatsapp.net', status: '200' },
      { jid: '222@s.whatsapp.net', status: '403' },
      { jid: '333@s.whatsapp.net', status: '409' },
    ],
    'add'
  );
  assert.deepEqual(res.succeeded, ['111@s.whatsapp.net']);
  assert.equal(res.failed.length, 2);
  assert.equal(res.failed[0].jid, '222@s.whatsapp.net');
  assert.match(res.failed[0].reason, /privacy/i);
  assert.equal(res.failed[1].jid, '333@s.whatsapp.net');
  assert.match(res.failed[1].reason, /already in this group/i);

  const removeDenied = classifyGroupParticipantsUpdateResults(
    ['444@s.whatsapp.net'],
    [{ jid: '444@s.whatsapp.net', status: '401' }],
    'remove'
  );
  assert.equal(removeDenied.succeeded.length, 0);
  assert.match(removeDenied.failed[0].reason, /admin/i);
});
