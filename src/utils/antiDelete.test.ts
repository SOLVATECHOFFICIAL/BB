import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildAntiDeleteReport,
  buildBotMenuText,
  extractDeletedContent,
  isAntiDeleteEnabledForChat,
  parseMenuCommand,
  resolveSenderDisplay,
} from './antiDelete.ts';

test('isAntiDeleteEnabledForChat separates per-group toggles from unified 1v1 toggle', () => {
  const config = {
    directChatsEnabled: true,
    groups: {
      '12345@g.us': true,
      '67890@g.us': false,
    },
  };

  assert.equal(isAntiDeleteEnabledForChat(config, '12345@g.us'), true);
  assert.equal(isAntiDeleteEnabledForChat(config, '67890@g.us'), false);
  assert.equal(isAntiDeleteEnabledForChat(config, '99999@g.us'), false);

  // All 1v1 chats share the single toggle (PN and LID)
  assert.equal(isAntiDeleteEnabledForChat(config, '2348012345678@s.whatsapp.net'), true);
  assert.equal(isAntiDeleteEnabledForChat(config, '68561166942242@lid'), true);

  // Broadcasts & newsletters are ignored
  assert.equal(isAntiDeleteEnabledForChat(config, 'status@broadcast'), false);
  assert.equal(isAntiDeleteEnabledForChat(config, '123@newsletter'), false);

  assert.equal(
    isAntiDeleteEnabledForChat({ directChatsEnabled: false, groups: {} }, '2348012345678@s.whatsapp.net'),
    false
  );
});

test('resolveSenderDisplay prefers real names over UIDs and hides @lid as phone', () => {
  const fromSaved = resolveSenderDisplay({
    contact: { name: 'David Okafor', notify: 'Dave', phoneNumber: '2348012345678@s.whatsapp.net' },
    pushName: 'D.',
    senderJid: '68561166942242@lid',
  });
  assert.equal(fromSaved.displayName, 'David Okafor');
  assert.equal(fromSaved.phoneDisplay, '+2348012345678');

  const fromPush = resolveSenderDisplay({
    contact: null,
    pushName: 'Amaka Peters',
    senderJid: '68561166942242@lid',
  });
  assert.equal(fromPush.displayName, 'Amaka Peters');
  assert.equal(fromPush.phoneDisplay, undefined);

  const fromUsername = resolveSenderDisplay({
    contact: { username: 'solomon_dev' },
    senderJid: '68561166942242@lid',
  });
  assert.equal(fromUsername.displayName, '@solomon_dev');

  const fallbackOnlyPhone = resolveSenderDisplay({
    senderJid: '2349063285877@s.whatsapp.net',
  });
  assert.equal(fallbackOnlyPhone.displayName, '+2349063285877');
  assert.equal(fallbackOnlyPhone.phoneDisplay, '+2349063285877');
});

test('extractDeletedContent unwraps text, media captions, voice notes, stickers, and edited wrappers', () => {
  assert.deepEqual(extractDeletedContent({ conversation: 'Hello world' }), {
    messageType: 'text',
    text: 'Hello world',
  });

  const wrappedImg = extractDeletedContent({
    ephemeralMessage: {
      message: {
        imageMessage: { caption: 'Secret photo', mimetype: 'image/png', url: 'https://cdn' },
      },
    },
  });
  assert.equal(wrappedImg.messageType, 'image');
  assert.equal(wrappedImg.caption, 'Secret photo');
  assert.equal(wrappedImg.downloadableType, 'image');

  const voice = extractDeletedContent({
    audioMessage: { ptt: true, mimetype: 'audio/ogg; codecs=opus' },
  });
  assert.equal(voice.messageType, 'audio');
  assert.equal(voice.ptt, true);
  assert.equal(voice.downloadableType, 'audio');

  const edited = extractDeletedContent({
    editedMessage: {
      message: {
        protocolMessage: {
          editedMessage: { conversation: 'After edit' },
        },
      },
    },
  });
  assert.equal(edited.messageType, 'other');

  const directEdited = extractDeletedContent({
    editedMessage: {
      message: {
        extendedTextMessage: { text: 'Updated message' },
      },
    },
  });
  assert.equal(directEdited.messageType, 'text');
  assert.equal(directEdited.text, 'Updated message');
});

test('buildAntiDeleteReport formats full sender description, source, type, and content', () => {
  const report = buildAntiDeleteReport({
    senderName: 'Grace Bello',
    senderPhone: '+2348091112222',
    isGroup: true,
    groupName: 'Design Team',
    messageType: 'audio',
    ptt: true,
    sentAtLabel: '15:40:10',
    deletedAtLabel: '15:41:02',
  });
  assert.match(report, /Grace Bello/);
  assert.match(report, /\+2348091112222/);
  assert.match(report, /Group — Design Team/);
  assert.match(report, /Voice Note/);
  assert.match(report, /Sent:.*15:40:10/);
  assert.match(report, /Deleted:.*15:41:02/);
});

test('parseMenuCommand and buildBotMenuText expose all active commands and module counts', () => {
  assert.equal(parseMenuCommand('.menu'), true);
  assert.equal(parseMenuCommand('  .MENU  '), true);
  assert.equal(parseMenuCommand('.menus'), false);
  assert.equal(parseMenuCommand('check .menu'), false);

  const menu = buildBotMenuText({
    autoReactEmojiCount: 20,
    autoReactEnabledGroups: 4,
    totalGroups: 12,
    antiDeleteDirectEnabled: true,
    antiDeleteEnabledGroups: 3,
    antiEditDirectEnabled: true,
    antiEditEnabledGroups: 2,
    statusAutoViewEnabled: true,
    statusAutoLikeEnabled: true,
    statusLikeEmoji: '💚',
    vivAutoSendToDm: true,
    deviceProfileLabel: 'Chrome · PHANTOM',
  });
  assert.match(menu, /PHANTOM BOT/);
  assert.match(menu, /\.menu/);
  assert.match(menu, /`\.post` _\[text\]_/);
  assert.match(menu, /`send` _\[text\]_/);
  assert.doesNotMatch(menu, /\.send\b/);
  assert.match(menu, /\.sticker/);
  assert.match(menu, /\.antisticker/);
  assert.match(menu, /\.tagall/);
  assert.match(menu, /`open` — _Reveal View-Once privately/);
  assert.doesNotMatch(menu, /\.vv\b/);
  assert.match(menu, /\.typing` `on\|off\|status`/);
  assert.match(menu, /\.mute` _@user \[min\]_/);
  assert.match(menu, /\.unmute` _@user_/);
  assert.match(menu, /\.muted` \/ `\.mutelist`/);
  assert.match(menu, /\.yes` \/ `\.no`/);
  assert.match(menu, /Fake Typing:.*ON · 1v1 \+ Reply\/TagAll\/Mention/);
  assert.match(menu, /View-Once:.*ON \(Auto-Deliver\)/);
  assert.match(menu, /\.antispam/);
  assert.match(menu, /\.antidelete/);
  assert.match(menu, /\.antiedit/);
  assert.match(menu, /\.warnlimit/);
  assert.match(menu, /20 emojis · 4\/12 groups/);
  assert.match(menu, /1v1 ON · 3\/12 groups/);
  assert.match(menu, /Anti-Edit:.*1v1 ON · 2\/12 groups/);
  assert.match(menu, /View ON · Like ON \(💚\)/);
});
