import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CHANNEL_REACT_EMOJIS,
  coerceChannelJid,
  countChannelReactStats,
  createDefaultChannelAutoReactConfig,
  decodeBinaryNodeContentToText,
  extractChannelsDeepFromPayload,
  extractNewsletterServerId,
  isChannelAutoReactActive,
  isChannelJid,
  isReactableChannelPost,
  parseMexSubscribedNewslettersPayload,
  pickChannelReactionEmoji,
  sanitizeChannelAutoReactConfig,
  shouldAutoReactToChannel,
  sortChannelsForDisplay,
} from './channelAutoReact.ts';

test('isChannelJid identifies @newsletter JIDs strictly', () => {
  assert.equal(isChannelJid('120363123456789012@newsletter'), true);
  assert.equal(isChannelJid('120363123456789012@g.us'), false);
  assert.equal(isChannelJid('2349012345678@s.whatsapp.net'), false);
  assert.equal(isChannelJid('status@broadcast'), false);
  assert.equal(isChannelJid(null), false);
});

test('coerceChannelJid and decodeBinaryNodeContentToText handle Baileys v7 MEX variants', () => {
  assert.equal(coerceChannelJid('120363123456789012@newsletter'), '120363123456789012@newsletter');
  assert.equal(coerceChannelJid('120363123456789012'), '120363123456789012@newsletter');
  assert.equal(coerceChannelJid('bad'), null);

  const json = '{"data":{"xwa2_newsletter_subscribed":[]}}';
  const asUint8 = new TextEncoder().encode(json);
  assert.equal(decodeBinaryNodeContentToText(asUint8), json);
  assert.equal(decodeBinaryNodeContentToText(Buffer.from(json, 'utf8')), json);
  assert.equal(decodeBinaryNodeContentToText(json), json);
  assert.equal(decodeBinaryNodeContentToText(null), null);

  assert.deepEqual(
    parseMexSubscribedNewslettersPayload({ data: { xwa2_newsletter_subscribed: [{ id: '120363123456789012' }] } }),
    [{ id: '120363123456789012' }]
  );
  assert.deepEqual(
    parseMexSubscribedNewslettersPayload({ data: { xwa2_newsletter_subscribed: { edges: [{ node: { id: '120363123456789012@newsletter' } }] } } }),
    [{ id: '120363123456789012@newsletter' }]
  );
  assert.equal(parseMexSubscribedNewslettersPayload({ data: {} }), null);
});

test('shouldAutoReactToChannel supports all-by-default with per-channel exemptions and opt-in mode', () => {
  const config = createDefaultChannelAutoReactConfig();
  assert.equal(shouldAutoReactToChannel(config, '111@newsletter'), false);

  // Master ON, react to all by default
  config.enabled = true;
  config.reactToAllByDefault = true;
  assert.equal(shouldAutoReactToChannel(config, '111@newsletter'), true);
  assert.equal(shouldAutoReactToChannel(config, '222@newsletter'), true);

  // Exempt one channel
  config.channels['222@newsletter'] = false;
  assert.equal(shouldAutoReactToChannel(config, '111@newsletter'), true);
  assert.equal(shouldAutoReactToChannel(config, '222@newsletter'), false);

  // Selected-only mode
  config.reactToAllByDefault = false;
  config.channels = { '333@newsletter': true };
  assert.equal(shouldAutoReactToChannel(config, '111@newsletter'), false);
  assert.equal(shouldAutoReactToChannel(config, '333@newsletter'), true);

  // Rejects non-channel JIDs
  assert.equal(shouldAutoReactToChannel(config, '333@g.us'), false);
});

test('sanitizeChannelAutoReactConfig cleans invalid JIDs, falls back to default emojis, and enforces booleans', () => {
  const clean = sanitizeChannelAutoReactConfig({
    enabled: true,
    reactToAllByDefault: false,
    emojis: ['not-an-emoji', '🔥', '🔥', '💯'],
    channels: {
      '123@newsletter': true,
      '456@newsletter': false,
      '789@g.us': true,
      'bad@newsletter': 'yes',
    },
  });
  assert.equal(clean.enabled, true);
  assert.equal(clean.reactToAllByDefault, false);
  assert.deepEqual(clean.emojis, ['🔥', '💯']);
  assert.deepEqual(clean.channels, {
    '123@newsletter': true,
    '456@newsletter': false,
  });

  const fallback = sanitizeChannelAutoReactConfig({ emojis: [] });
  assert.deepEqual(fallback.emojis, DEFAULT_CHANNEL_REACT_EMOJIS);
  assert.equal(fallback.reactToAllByDefault, true);
});

test('isReactableChannelPost extracts server_id (and numeric key.id fallback) and ignores protocol/reaction packets', () => {
  const textPost = {
    key: { remoteJid: '1203630001@newsletter', id: 'ABC', server_id: '142' },
    message: { conversation: 'New update!' },
  };
  assert.equal(extractNewsletterServerId(textPost), '142');
  assert.deepEqual(isReactableChannelPost(textPost), {
    valid: true,
    channelJid: '1203630001@newsletter',
    serverId: '142',
  });

  const plaintextAppendPost = {
    key: { remoteJid: '1203630001@newsletter', id: '258' },
    message: { conversation: 'Baileys v7 append newsletter post' },
  };
  assert.equal(extractNewsletterServerId(plaintextAppendPost), '258');
  assert.deepEqual(isReactableChannelPost(plaintextAppendPost), {
    valid: true,
    channelJid: '1203630001@newsletter',
    serverId: '258',
  });

  const missingServerId = {
    key: { remoteJid: '1203630001@newsletter', id: 'ABC' },
    message: { conversation: 'No server id' },
  };
  assert.equal(isReactableChannelPost(missingServerId).valid, false);

  const reactionOnly = {
    key: { remoteJid: '1203630001@newsletter', id: 'XYZ', server_id: '143' },
    message: { reactionMessage: { text: '❤️' } },
  };
  assert.equal(isReactableChannelPost(reactionOnly).valid, false);
});

test('countChannelReactStats, pickChannelReactionEmoji, and sortChannelsForDisplay work accurately', () => {
  const channels = sortChannelsForDisplay([
    { jid: '1@newsletter', name: 'Bravo', lastPostAt: '2026-12-20T10:00:00.000Z' },
    { jid: '2@newsletter', name: 'Alpha', lastPostAt: '2026-12-21T10:00:00.000Z' },
    { jid: '3@newsletter', name: 'Charlie', lastPostAt: null },
  ]);
  assert.deepEqual(
    channels.map((c) => c.name),
    ['Alpha', 'Bravo', 'Charlie']
  );

  const cfg = createDefaultChannelAutoReactConfig();
  cfg.channels['2@newsletter'] = false;
  assert.equal(isChannelAutoReactActive(cfg, '1@newsletter'), true);
  assert.equal(isChannelAutoReactActive(cfg, '2@newsletter'), false);
  assert.deepEqual(countChannelReactStats(channels, cfg), {
    total: 3,
    active: 2,
    exempted: 1,
  });

  const picked = pickChannelReactionEmoji({ ...cfg, emojis: ['🚀'] });
  assert.equal(picked, '🚀');
});

test('extractChannelsDeepFromPayload finds nested newsletter objects across arbitrary wrappers', () => {
  const unusual = {
    data: {
      some_new_key: {
        wrapper: [
          { id: '120363111222333444@newsletter', thread_metadata: { name: { text: 'Tech Updates' } } },
          { newsletter: { jid: '120363555666777888@newsletter', name: 'Daily News' } },
          { id: '120363999888777666@g.us', name: 'Should Ignore Group' },
        ],
      },
    },
  };
  const found = extractChannelsDeepFromPayload(unusual);
  assert.equal(found.length, 2);
  assert.ok(found.some((item) => item.id === '120363111222333444@newsletter'));
  assert.ok(found.some((item) => item.jid === '120363555666777888@newsletter'));
});

