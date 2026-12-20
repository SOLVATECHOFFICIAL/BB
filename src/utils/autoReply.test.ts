import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_AUTO_REPLY_COOLDOWN_SECONDS,
  type AutoReplyConfig,
  computeKeywordSimilarity,
  findAutoReplyRuleConflict,
  matchAutoReplyRule,
  previewAutoReplyMatch,
  sanitizeAutoReplyConfig,
  sanitizeAutoReplyRule,
  splitTriggerKeywords,
} from './autoReply.ts';

test('splitTriggerKeywords parses comma-separated terms and trims empties', () => {
  assert.deepEqual(splitTriggerKeywords('hi, hello , , hey'), ['hi', 'hello', 'hey']);
});

test('sanitizeAutoReplyRule validates required fields and bounds cooldown & similarity', () => {
  assert.equal(sanitizeAutoReplyRule({ trigger: '  ', reply: 'Hi' }), null);
  assert.equal(sanitizeAutoReplyRule({ trigger: 'hi', reply: '   ' }), null);

  const rule = sanitizeAutoReplyRule({
    id: 'r1',
    trigger: 'price, cost',
    reply: 'Check our catalog!',
    matchMode: 'similar',
    similarityPercent: 180,
    scope: 'direct',
    cooldownSeconds: 999999,
  });
  assert.ok(rule);
  assert.equal(rule.cooldownSeconds, 86400);
  assert.equal(rule.similarityPercent, 100);
  assert.equal(rule.matchMode, 'similar');
  assert.equal(rule.scope, 'direct');
  assert.equal(rule.enabled, true);

  const low = sanitizeAutoReplyRule({
    id: 'r2',
    trigger: 'okay',
    reply: '👍',
    matchMode: 'similar',
    similarityPercent: -5,
  });
  assert.ok(low);
  assert.equal(low.similarityPercent, 1);
});

test('sanitizeAutoReplyConfig drops invalid entries and deduplicates ids', () => {
  const cfg = sanitizeAutoReplyConfig({
    enabled: true,
    rules: [
      { id: 'a', trigger: 'hi', reply: 'Hello!' },
      { id: 'a', trigger: 'dup', reply: 'Ignored' },
      { id: 'b', trigger: '', reply: 'Missing trigger' },
    ],
  });
  assert.equal(cfg.enabled, true);
  assert.equal(cfg.rules.length, 1);
  assert.equal(cfg.rules[0].id, 'a');
});

test('computeKeywordSimilarity handles ok/okay shorthand, stretched words, and typos', () => {
  assert.equal(computeKeywordSimilarity('okay', 'okay'), 100);
  assert.ok(computeKeywordSimilarity('ok', 'okay') >= 80);
  assert.ok(computeKeywordSimilarity('okaaay', 'okay') >= 90);
  assert.ok(computeKeywordSimilarity('oky', 'okay') >= 80);
  assert.ok(computeKeywordSimilarity('gm', 'good morning') >= 80);
  assert.ok(computeKeywordSimilarity('xyz', 'okay') < 40);
});

test('findAutoReplyRuleConflict blocks duplicate, shorthand, prefix, and similarity clashes in overlapping scopes', () => {
  const baseRule = sanitizeAutoReplyRule({
    id: 'old-okay',
    trigger: 'okay',
    reply: '👍',
    matchMode: 'similar',
    similarityPercent: 50,
    scope: 'all',
  })!;

  // Same intent shorthand ("ok" vs "okay") clashes
  const okRule = sanitizeAutoReplyRule({
    id: 'new-ok',
    trigger: 'ok',
    reply: 'Got it!',
    matchMode: 'exact',
    scope: 'direct',
  })!;
  const shorthandConflict = findAutoReplyRuleConflict(okRule, [baseRule]);
  assert.ok(shorthandConflict);
  assert.equal(shorthandConflict.existingRule.id, 'old-okay');

  // Editing the same rule does NOT conflict with itself
  assert.equal(findAutoReplyRuleConflict(baseRule, [baseRule], 'old-okay'), null);

  // Prefix clash: starts_with "ok" vs "okay"
  const prefixBase = sanitizeAutoReplyRule({
    id: 'p1',
    trigger: 'ok',
    reply: '👍',
    matchMode: 'starts_with',
    scope: 'groups',
  })!;
  const exactOkayInGroups = sanitizeAutoReplyRule({
    id: 'p2',
    trigger: 'okay',
    reply: 'Fine',
    matchMode: 'exact',
    scope: 'groups',
  })!;
  assert.ok(findAutoReplyRuleConflict(exactOkayInGroups, [prefixBase]));

  // Non-overlapping scopes (direct vs groups) do NOT clash
  const exactOkayInDirect = sanitizeAutoReplyRule({
    id: 'p3',
    trigger: 'okay',
    reply: 'Fine',
    matchMode: 'exact',
    scope: 'direct',
  })!;
  assert.equal(findAutoReplyRuleConflict(exactOkayInDirect, [prefixBase]), null);
});

test('matchAutoReplyRule enforces scope, match modes, similarity %, commands, self, and cooldown', () => {
  const config: AutoReplyConfig = {
    enabled: true,
    rules: [
      {
        id: 'okay-similar',
        enabled: true,
        trigger: 'okay',
        matchMode: 'similar',
        similarityPercent: 50,
        reply: '👍',
        scope: 'all',
        cooldownSeconds: 0,
        caseSensitive: false,
      },
      {
        id: 'dm-only',
        enabled: true,
        trigger: 'price, how much',
        matchMode: 'contains',
        similarityPercent: 50,
        reply: 'DM price list',
        scope: 'direct',
        cooldownSeconds: 60,
        caseSensitive: false,
      },
      {
        id: 'group-exact',
        enabled: true,
        trigger: 'rules',
        matchMode: 'exact',
        similarityPercent: 50,
        reply: 'Be respectful!',
        scope: 'groups',
        cooldownSeconds: 0,
        caseSensitive: false,
      },
      {
        id: 'starts',
        enabled: true,
        trigger: 'help',
        matchMode: 'starts_with',
        similarityPercent: 50,
        reply: 'On my way!',
        scope: 'all',
        cooldownSeconds: 30,
        caseSensitive: true,
      },
    ],
  };

  // Ignored when fromMe / status / bot command
  assert.equal(
    matchAutoReplyRule({
      config,
      text: 'price please',
      chatJid: '2348012345678@s.whatsapp.net',
      isFromMe: true,
    }),
    null
  );
  assert.equal(
    matchAutoReplyRule({
      config,
      text: 'price',
      chatJid: 'status@broadcast',
      isFromMe: false,
    }),
    null
  );
  assert.equal(
    matchAutoReplyRule({
      config,
      text: '.menu',
      chatJid: '2348012345678@s.whatsapp.net',
      isFromMe: false,
    }),
    null
  );

  // Similar rule matches "ok" -> 👍
  const okHit = previewAutoReplyMatch(config.rules, 'ok', 'direct');
  assert.ok(okHit);
  assert.equal(okHit.rule.id, 'okay-similar');
  assert.equal(okHit.rule.reply, '👍');
  assert.ok(okHit.similarityPercent >= 50);

  // DM rule matches and respects cooldown
  const cooldownMap = new Map<string, number>();
  const hit = matchAutoReplyRule({
    config,
    text: 'Hey HOW MUCH is this?',
    chatJid: '2348012345678@s.whatsapp.net',
    isFromMe: false,
    nowMs: 1000,
    cooldownMap,
  });
  assert.ok(hit);
  assert.equal(hit.rule.id, 'dm-only');
  assert.equal(hit.matchedKeyword, 'how much');

  cooldownMap.set(hit.cooldownKey, 1000);
  assert.equal(
    matchAutoReplyRule({
      config,
      text: 'price?',
      chatJid: '2348012345678@s.whatsapp.net',
      isFromMe: false,
      nowMs: 30_000,
      cooldownMap,
    }),
    null
  );
  assert.ok(
    matchAutoReplyRule({
      config,
      text: 'price?',
      chatJid: '2348012345678@s.whatsapp.net',
      isFromMe: false,
      nowMs: 65_000,
      cooldownMap,
    })
  );

  // Group scope blocks DM rule and allows exact group rule
  assert.equal(
    matchAutoReplyRule({
      config,
      text: 'price',
      chatJid: '120363000000000000@g.us',
      isFromMe: false,
    }),
    null
  );
  const groupHit = matchAutoReplyRule({
    config,
    text: 'RULES',
    chatJid: '120363000000000000@g.us',
    isFromMe: false,
  });
  assert.ok(groupHit);
  assert.equal(groupHit.rule.id, 'group-exact');

  // Case-sensitive starts_with
  assert.equal(
    matchAutoReplyRule({
      config,
      text: 'Help me',
      chatJid: '2348012345678@s.whatsapp.net',
      isFromMe: false,
    }),
    null
  );
  const startHit = matchAutoReplyRule({
    config,
    text: 'help me',
    chatJid: '2348012345678@s.whatsapp.net',
    isFromMe: false,
  });
  assert.ok(startHit);
  assert.equal(startHit.rule.id, 'starts');
});

test('default auto-reply cooldown is 30s and scope all matches old and new contacts across 1v1 and groups', () => {
  assert.equal(DEFAULT_AUTO_REPLY_COOLDOWN_SECONDS, 30);

  const rule = sanitizeAutoReplyRule({
    id: 'everyone-rule',
    trigger: 'hello',
    reply: 'Hey!',
    matchMode: 'contains',
    scope: 'all',
  });
  assert.ok(rule);
  assert.equal(rule.cooldownSeconds, 30);

  const cfg: AutoReplyConfig = { enabled: true, rules: [rule] };
  assert.ok(
    matchAutoReplyRule({
      config: cfg,
      text: 'hello friend',
      chatJid: '2348011111111@s.whatsapp.net',
      isFromMe: false,
    })
  );
  assert.ok(
    matchAutoReplyRule({
      config: cfg,
      text: 'hello everyone',
      chatJid: '120363999999999999@g.us',
      isFromMe: false,
    })
  );
  assert.ok(
    matchAutoReplyRule({
      config: cfg,
      text: 'hello new number',
      chatJid: '2349099999999@s.whatsapp.net',
      isFromMe: false,
    })
  );
});

test('auto-reply group filters support All, Only Tagged, Only Reply to Me, and Both while keeping 1v1 normal', () => {
  const groupJid = '120363999999999999@g.us';
  const dmJid = '2348011111111@s.whatsapp.net';

  const taggedOnly = sanitizeAutoReplyRule({
    id: 'g-tag',
    trigger: 'whatsapp',
    reply: "I'm fine",
    scope: 'all',
    groupOnlyWhenTagged: true,
    groupOnlyWhenReplied: false,
  })!;
  const cfgTag: AutoReplyConfig = { enabled: true, rules: [taggedOnly] };

  // Group without tag or reply is ignored
  assert.equal(matchAutoReplyRule({ config: cfgTag, text: 'whatsapp', chatJid: groupJid, isFromMe: false }), null);
  // Group reply only (not tagged) is ignored
  assert.equal(matchAutoReplyRule({ config: cfgTag, text: 'whatsapp', chatJid: groupJid, isFromMe: false, isReplyToOwner: true }), null);
  // Group when tagged matches
  assert.ok(matchAutoReplyRule({ config: cfgTag, text: 'whatsapp', chatJid: groupJid, isFromMe: false, isOwnerTagged: true }));
  // 1v1 chat still replies normally without needing tags
  assert.ok(matchAutoReplyRule({ config: cfgTag, text: 'whatsapp', chatJid: dmJid, isFromMe: false }));

  const replyOnly = sanitizeAutoReplyRule({
    id: 'g-reply',
    trigger: 'whatsapp',
    reply: "I'm fine",
    scope: 'groups',
    groupOnlyWhenTagged: false,
    groupOnlyWhenReplied: true,
  })!;
  const cfgReply: AutoReplyConfig = { enabled: true, rules: [replyOnly] };
  assert.equal(matchAutoReplyRule({ config: cfgReply, text: 'whatsapp', chatJid: groupJid, isFromMe: false, isOwnerTagged: true }), null);
  assert.ok(matchAutoReplyRule({ config: cfgReply, text: 'whatsapp', chatJid: groupJid, isFromMe: false, isReplyToOwner: true }));

  const both = sanitizeAutoReplyRule({
    id: 'g-both',
    trigger: 'whatsapp',
    reply: "I'm fine",
    scope: 'groups',
    groupOnlyWhenTagged: true,
    groupOnlyWhenReplied: true,
  })!;
  const cfgBoth: AutoReplyConfig = { enabled: true, rules: [both] };
  assert.equal(matchAutoReplyRule({ config: cfgBoth, text: 'whatsapp', chatJid: groupJid, isFromMe: false }), null);
  assert.ok(matchAutoReplyRule({ config: cfgBoth, text: 'whatsapp', chatJid: groupJid, isFromMe: false, isOwnerTagged: true }));
  assert.ok(matchAutoReplyRule({ config: cfgBoth, text: 'whatsapp', chatJid: groupJid, isFromMe: false, isReplyToOwner: true }));

  // Direct scope strips group filter flags
  const directRule = sanitizeAutoReplyRule({
    id: 'dm-clean',
    trigger: 'hi',
    reply: 'Hey',
    scope: 'direct',
    groupOnlyWhenTagged: true,
    groupOnlyWhenReplied: true,
  })!;
  assert.equal(directRule.groupOnlyWhenTagged, false);
  assert.equal(directRule.groupOnlyWhenReplied, false);
});

