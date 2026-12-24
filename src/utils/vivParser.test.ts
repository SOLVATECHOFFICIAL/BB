import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  buildViewOnceCaption,
  buildViewOnceMissingNotice,
  extractMessageText,
  extractOpenRemainderText,
  extractQuotedContext,
  extractQuotedMessage,
  hasDecryptableMediaKeys,
  hasRecoverableMediaKey,
  hasViewOnceWrapper,
  isDecryptedMediaExpired,
  isVivCommand,
  mergeQuotedWithStoredMessage,
  normalizeOwnerDmJid,
  sanitizePhoneForPairing,
  stripJidFromText,
  unwrapViewOnceMedia,
  VIEW_ONCE_OPENED_TTL_MS,
  VIEW_ONCE_UNOPENED_TTL_MS,
} from './vivParser';

test('isVivCommand matches open-only trigger (no dot, case-insensitive)', () => {
  assert.equal(isVivCommand('open'), true);
  assert.equal(isVivCommand('OPEN'), true);
  assert.equal(isVivCommand('  Open  '), true);
  assert.equal(isVivCommand('open this message'), true);
  assert.equal(isVivCommand('Open\ncheck'), true);
  assert.equal(isVivCommand('.open'), false);
  assert.equal(isVivCommand('.open now'), false);
  assert.equal(isVivCommand('.viv'), false);
  assert.equal(isVivCommand('.vv'), false);
  assert.equal(isVivCommand('vv'), false);
  assert.equal(isVivCommand('.ping'), false);
  assert.equal(isVivCommand('hello open'), false);
  assert.equal(isVivCommand('opened'), false);
});

test('extractOpenRemainderText strips only the leading open keyword', () => {
  assert.equal(extractOpenRemainderText('open'), '');
  assert.equal(extractOpenRemainderText('  OPEN  '), '');
  assert.equal(extractOpenRemainderText('open this message'), 'this message');
  assert.equal(extractOpenRemainderText('Open   check this'), 'check this');
  assert.equal(extractOpenRemainderText('open\nline two'), 'line two');
});

test('hasViewOnceWrapper and unwrapViewOnceMedia support V3, V3Extension, and ptvMessage', () => {
  const v3Msg = {
    viewOnceMessageV3: {
      message: {
        imageMessage: {
          mediaKey: new Uint8Array([1, 2, 3]),
          directPath: '/o1/v/t62/img',
          mimetype: 'image/jpeg',
        },
      },
    },
  };
  assert.equal(hasViewOnceWrapper(v3Msg), true);
  const unwrappedV3 = unwrapViewOnceMedia(v3Msg, { requireViewOnceFlag: true });
  assert.equal(unwrappedV3?.mediaType, 'image');
  assert.equal(unwrappedV3?.wasViewOnceFlagged, true);

  const v3ExtMsg = {
    viewOnceMessageV3Extension: {
      message: {
        videoMessage: {
          mediaKey: new Uint8Array([4, 5, 6]),
          directPath: '/o1/v/t62/vid',
          mimetype: 'video/mp4',
        },
      },
    },
  };
  assert.equal(hasViewOnceWrapper(v3ExtMsg), true);
  const unwrappedV3Ext = unwrapViewOnceMedia(v3ExtMsg, { requireViewOnceFlag: true });
  assert.equal(unwrappedV3Ext?.mediaType, 'video');

  const ptvMsg = {
    ptvMessage: {
      mediaKey: new Uint8Array([7, 8, 9]),
      directPath: '/o1/v/t62/ptv',
      mimetype: 'video/mp4',
    },
  };
  assert.equal(hasViewOnceWrapper(ptvMsg), true);
  const unwrappedPtv = unwrapViewOnceMedia(ptvMsg, { requireViewOnceFlag: true });
  assert.equal(unwrappedPtv?.mediaType, 'video');
  assert.equal(unwrappedPtv?.wasViewOnceFlagged, true);
});

test('sanitizePhoneForPairing strips formatting and normalizes with selected country code', () => {
  const valid = sanitizePhoneForPairing('+1 (555) 234-5678');
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal(valid.digits, '15552345678');
  }

  const ng11WithZero = sanitizePhoneForPairing('07083838373', '234');
  assert.deepEqual(ng11WithZero, { ok: true, digits: '2347083838373' });

  const ng10NoZero = sanitizePhoneForPairing('9063248637', '234');
  assert.deepEqual(ng10NoZero, { ok: true, digits: '2349063248637' });

  const ng11NoZero = sanitizePhoneForPairing('90632486373', '234');
  assert.deepEqual(ng11NoZero, { ok: true, digits: '23490632486373' });

  const ng12WithZero = sanitizePhoneForPairing('070838383737', '234');
  assert.deepEqual(ng12WithZero, { ok: true, digits: '23470838383737' });

  const alreadyHasCode = sanitizePhoneForPairing('+234 0708 383 8373', '234');
  assert.deepEqual(alreadyHasCode, { ok: true, digits: '2347083838373' });

  const ivoryCoast = sanitizePhoneForPairing('0701020304', '225');
  assert.deepEqual(ivoryCoast, { ok: true, digits: '2250701020304' });

  const short = sanitizePhoneForPairing('12345');
  assert.equal(short.ok, false);
});

test('normalizeOwnerDmJid strips device suffix for DM delivery', () => {
  assert.equal(
    normalizeOwnerDmJid('15551234567:18@s.whatsapp.net'),
    '15551234567@s.whatsapp.net'
  );
  assert.equal(
    normalizeOwnerDmJid('15551234567@s.whatsapp.net'),
    '15551234567@s.whatsapp.net'
  );
  assert.equal(normalizeOwnerDmJid(''), null);
});

test('extractMessageText and extractQuotedContext extract stanzaId, participant, and viewOnce payload', () => {
  const msg = {
    ephemeralMessage: {
      message: {
        extendedTextMessage: {
          text: 'open',
          contextInfo: {
            stanzaId: 'ABC123STANZA',
            participant: '15559876543@s.whatsapp.net',
            quotedMessage: {
              viewOnceMessageV2: {
                message: {
                  imageMessage: {
                    caption: 'secret photo',
                    mimetype: 'image/jpeg',
                    mediaKey: 'keybytes',
                    directPath: '/v/t62.7118-24/123',
                  },
                },
              },
            },
          },
        },
      },
    },
  };

  assert.equal(extractMessageText(msg), 'open');
  const ctx = extractQuotedContext(msg);
  assert.equal(ctx.stanzaId, 'ABC123STANZA');
  assert.equal(ctx.participant, '15559876543@s.whatsapp.net');

  const quoted = extractQuotedMessage(msg);
  assert.ok(quoted);
  const unwrapped = unwrapViewOnceMedia(quoted);
  assert.ok(unwrapped);
  assert.equal(unwrapped?.mediaType, 'image');
  assert.equal(unwrapped?.caption, 'secret photo');
  assert.equal(unwrapped?.wasViewOnceFlagged, true);
});

test('unwrapViewOnceMedia recovers previously opened or older view-once media with mediaKey', () => {
  const openedOldMessage = {
    imageMessage: {
      caption: 'old pic from last year',
      mimetype: 'image/jpeg',
      mediaKey: new Uint8Array([1, 2, 3]),
      directPath: '/v/t62.7118-24/old',
    },
  };
  const recovered = unwrapViewOnceMedia(openedOldMessage);
  assert.ok(recovered);
  assert.equal(recovered?.mediaType, 'image');
  assert.equal(recovered?.wasViewOnceFlagged, false);

  const merged = mergeQuotedWithStoredMessage(
    { imageMessage: { mimetype: 'image/jpeg' } },
    openedOldMessage
  );
  const unwrappedMerged = unwrapViewOnceMedia(merged);
  assert.ok(unwrappedMerged);
  assert.equal(unwrappedMerged?.mediaNode.directPath, '/v/t62.7118-24/old');
  assert.equal(unwrappedMerged?.mediaNode.url, 'https://mmg.whatsapp.net/v/t62.7118-24/old');
});

test('unwrapViewOnceMedia and mergeQuotedWithStoredMessage handle viewOnce voice notes, deviceSentMessage, and empty keys', () => {
  const voiceOriginal = {
    deviceSentMessage: {
      message: {
        viewOnceMessageV2Extension: {
          message: {
            audioMessage: {
              mimetype: 'audio/ogg; codecs=opus',
              ptt: true,
              mediaKey: new Uint8Array([9, 8, 7]),
              directPath: '/v/t62.7117-24/ptt-vo',
            },
          },
        },
      },
    },
  };

  const strippedQuotedWithEmptyKeys = {
    audioMessage: {
      mimetype: '',
      ptt: true,
      viewOnce: true,
      mediaKey: new Uint8Array(0),
      directPath: '',
      url: '',
    },
  };

  const merged = mergeQuotedWithStoredMessage(strippedQuotedWithEmptyKeys, voiceOriginal);
  const unwrapped = unwrapViewOnceMedia(merged);
  assert.ok(unwrapped);
  assert.equal(unwrapped?.mediaType, 'audio');
  assert.equal(unwrapped?.ptt, true);
  assert.equal(unwrapped?.mimetype, 'audio/ogg; codecs=opus');
  assert.equal(unwrapped?.mediaNode.directPath, '/v/t62.7117-24/ptt-vo');
  assert.equal(unwrapped?.mediaNode.url, 'https://mmg.whatsapp.net/v/t62.7117-24/ptt-vo');
});

test('hasViewOnceWrapper and unwrapViewOnceMedia handle group ephemeral wrappers and directPath without leading slash', () => {
  const emptyQuotedStub = {
    ephemeralMessage: {
      message: {
        viewOnceMessageV2: {},
      },
    },
  };
  assert.equal(hasViewOnceWrapper(emptyQuotedStub), true);
  assert.equal(unwrapViewOnceMedia(emptyQuotedStub), null);

  const groupVideo = {
    groupStatusMessageV2: {
      message: {
        viewOnceMessageV2: {
          message: {
            videoMessage: {
              mediaKey: new Uint8Array([4, 5, 6]),
              directPath: 'v/t62.7161-24/group-vid',
            },
          },
        },
      },
    },
  };
  const unwrapped = unwrapViewOnceMedia(groupVideo);
  assert.ok(unwrapped);
  assert.equal(unwrapped?.mediaType, 'video');
  assert.equal(unwrapped?.mediaNode.directPath, '/v/t62.7161-24/group-vid');
  assert.equal(
    unwrapped?.mediaNode.url,
    'https://mmg.whatsapp.net/v/t62.7161-24/group-vid'
  );
});

test('mergeQuotedWithStoredMessage preserves viewOnce flag and caption when quoted uses wrapper', () => {
  const quotedWrapped = {
    viewOnceMessageV2: {
      message: {
        imageMessage: {
          mimetype: 'image/jpeg',
          mediaKey: new Uint8Array(0),
          directPath: '',
        },
      },
    },
  };
  const storedFlat = {
    imageMessage: {
      mimetype: 'image/jpeg',
      caption: 'original caption',
      mediaKey: new Uint8Array([1, 2, 3, 4]),
      directPath: '/v/t62.7118-24/stored-vo',
      viewOnce: false,
    },
  };

  const merged = mergeQuotedWithStoredMessage(quotedWrapped, storedFlat);
  const unwrapped = unwrapViewOnceMedia(merged);
  assert.ok(unwrapped);
  assert.equal(unwrapped?.wasViewOnceFlagged, true);
  assert.equal(unwrapped?.caption, 'original caption');
  assert.equal(unwrapped?.mediaNode.directPath, '/v/t62.7118-24/stored-vo');
});

test('unwrapViewOnceMedia supports viewOnce ptvMessage (round video note)', () => {
  const ptvVo = {
    viewOnceMessageV2Extension: {
      message: {
        ptvMessage: {
          mimetype: 'video/mp4',
          mediaKey: new Uint8Array([7, 8, 9]),
          directPath: '/v/t62.7161-24/ptv-vo',
        },
      },
    },
  };
  const unwrapped = unwrapViewOnceMedia(ptvVo);
  assert.ok(unwrapped);
  assert.equal(unwrapped?.mediaType, 'video');
  assert.equal(unwrapped?.wasViewOnceFlagged, true);
  assert.ok(unwrapped?.normalizedMessage.videoMessage);
  assert.equal(unwrapped?.mediaNode.directPath, '/v/t62.7161-24/ptv-vo');
});

test('hasRecoverableMediaKey detects mediaKey-only View-Once payloads for reupload recovery', () => {
  const keyOnly = {
    mediaKey: new Uint8Array([1, 2, 3, 4]),
    directPath: '',
    url: '',
  };
  assert.equal(hasDecryptableMediaKeys(keyOnly), false);
  assert.equal(hasRecoverableMediaKey(keyOnly), true);

  const emptyKey = {
    mediaKey: new Uint8Array(0),
    directPath: '/v/t62.7118-24/abc',
  };
  assert.equal(hasRecoverableMediaKey(emptyKey), false);
  assert.equal(hasDecryptableMediaKeys(emptyKey), false);

  const wrappedKeyOnly = {
    viewOnceMessageV2: {
      message: {
        imageMessage: keyOnly,
      },
    },
  };
  const unwrapped = unwrapViewOnceMedia(wrappedKeyOnly);
  assert.ok(unwrapped);
  assert.equal(unwrapped?.wasViewOnceFlagged, true);
  assert.equal(hasRecoverableMediaKey(unwrapped?.mediaNode), true);
});

test('baileysManager scans quoted replies, ptvMessage, LID/PN aliases, immediate PDO resend, and history sync', () => {
  const src = fs.readFileSync('server/baileysManager.ts', 'utf8');
  assert.match(src, /for \(const key of \['imageMessage', 'videoMessage', 'ptvMessage', 'audioMessage', 'documentMessage'\]\)/);
  assert.match(src, /Also harvest View-Once decryption keys embedded inside any quoted reply/);
  assert.match(src, /sendPeerDataOperationMessage/);
  assert.match(src, /fetchMessageHistory/);
  assert.match(src, /getContactAliases\(chatJid\)/);
  assert.match(src, /tryForwardFromVault/);
  assert.match(src, /runCommandWithLoadingReaction/);
  assert.match(src, /editCommandReply/);
});

test('Single pairing code flow uses universal Chrome profile for WhatsApp & WhatsApp Business compatibility', () => {
  const bmSrc = fs.readFileSync('server/baileysManager.ts', 'utf8');
  const patchSrc = fs.readFileSync('server/baileysAndroidPatch.ts', 'utf8');
  const pairSrc = fs.readFileSync('src/components/PairTabView.tsx', 'utf8');
  assert.match(bmSrc, /pickAndroidCompanionBrowser\(/);
  assert.match(patchSrc, /Browsers\.ubuntu\('Chrome'\)/);
  assert.match(bmSrc, /saveDeviceProfile\(deviceProfile === 'android' \? 'android' : 'ubuntu'\)/);
  assert.match(pairSrc, /onConnectPairing\('ubuntu'\)/);
  assert.match(pairSrc, /Get Pairing Code/);
  assert.doesNotMatch(pairSrc, /data-testid="pairing-profile-android"/);
  assert.doesNotMatch(pairSrc, /data-testid="confirm-android-qr-button"/);
  assert.doesNotMatch(pairSrc, /data-testid="switch-android-qr-button"/);
});

test('Android pairing companion_hello uses canonical platform display and distinguishes 400 bad-request', () => {
  const bmSrc = fs.readFileSync('server/baileysManager.ts', 'utf8');
  assert.match(bmSrc, /display:\s*'Chrome \(Ubuntu\)'/);
  assert.match(bmSrc, /display:\s*'Chrome \(Mac OS\)'/);
  assert.match(bmSrc, /await sock\.query\(/);
  assert.match(bmSrc, /WhatsApp rejected the pairing handshake \(400/);
  assert.match(bmSrc, /normalizedCode === '404'/);
});

test('Manual open and Anti-VV wire Al-Jin Android patch, fanout hook, cache, relay, and edit-in-place', () => {
  const bmSrc = fs.readFileSync('server/baileysManager.ts', 'utf8');
  const patchSrc = fs.readFileSync('server/baileysAndroidPatch.ts', 'utf8');
  assert.match(bmSrc, /installAndroidLoginHooks\(\)/);
  assert.match(bmSrc, /pickAndroidCompanionBrowser\(/);
  assert.match(bmSrc, /forceAndroidPlatform\(/);
  assert.match(bmSrc, /attachViewOnceFanoutHook\(/);
  assert.match(bmSrc, /cacheViewOnceBuffer\(/);
  assert.match(bmSrc, /forwardStrippedViewOnce\(/);
  assert.match(bmSrc, /editOpenTriggerMessage\(/);
  assert.match(bmSrc, /this\.botEditedIds\.has\(targetId\)/);
  assert.match(bmSrc, /mergeQuotedWithStoredMessage\(/);
  assert.match(bmSrc, /recoverMissingViewOnceMessage\(/);
  assert.match(bmSrc, /recoverAndAutoCaptureStub\(/);
  assert.match(bmSrc, /this\.autoCapturedSuccessIds\.delete\(msgId\)/);
  assert.match(bmSrc, /this\.withheldViewOnceIds\.has\(histId\)/);
  assert.match(patchSrc, /ua\.platform = 0/);
  assert.match(patchSrc, /ua\.device = 'Android'/);
  assert.match(patchSrc, /delete payload\.webInfo/);
  assert.match(patchSrc, /CB:notification/);
});

test('buildViewOnceCaption and stripJidFromText never leak raw JIDs or LIDs', () => {
  assert.equal(stripJidFromText('2348012345678@s.whatsapp.net'), '+2348012345678');
  assert.equal(stripJidFromText('1234567890@lid'), '');
  assert.equal(stripJidFromText('120363000000@g.us'), '');

  const groupCap = buildViewOnceCaption({
    triggerWord: 'open',
    mediaType: 'image',
    isGroup: true,
    groupName: 'Lagos Builders',
    senderName: 'John',
    senderUsername: 'john_dev',
    senderPhone: '+2348012345678',
    caption: 'Check this',
  });
  assert.match(groupCap, /Lagos Builders/);
  assert.match(groupCap, /John \(@john_dev\) · \+2348012345678/);
  assert.doesNotMatch(groupCap, /@s\.whatsapp\.net|@lid|@g\.us/);

  const dmCap = buildViewOnceCaption({
    triggerWord: 'auto',
    mediaType: 'audio',
    isGroup: false,
    senderName: '1234567890@lid',
    senderPhone: '2348099998888@s.whatsapp.net',
  });
  assert.match(dmCap, /Direct Chat/);
  assert.match(dmCap, /\+2348099998888/);
  assert.doesNotMatch(dmCap, /@s\.whatsapp\.net|@lid|@g\.us/);
});

test('buildViewOnceMissingNotice formats Lagos time with PHANTOM branding', () => {
  const notice = buildViewOnceMissingNotice({
    triggerWord: 'open',
    listeningSinceMs: Date.UTC(2026, 11, 22, 7, 5), // 08:05 Africa/Lagos (WAT)
  });
  assert.match(notice, /not in your bot's memory/);
  assert.match(notice, /22 Dec, 08:05/);
  assert.match(notice, /Lagos time/);
  assert.match(notice, /reply \*open\*/);
  assert.match(notice, /PHANTOM/);
  assert.doesNotMatch(notice, /emmyhenz/i);
});

test('Auto-Capture View-Once switch lives in Controls and retention/byte caps are configured', () => {
  const autoSrc = fs.readFileSync('src/components/AutomationTabView.tsx', 'utf8');
  const dashSrc = fs.readFileSync('src/components/DashboardView.tsx', 'utf8');
  const pairSrc = fs.readFileSync('src/components/PairTabView.tsx', 'utf8');
  const bmSrc = fs.readFileSync('server/baileysManager.ts', 'utf8');
  const serverSrc = fs.readFileSync('server.ts', 'utf8');
  assert.ok(autoSrc.includes('viv-auto-send-toggle'));
  assert.equal(dashSrc.includes('viv-auto-send-toggle'), false);
  assert.equal(pairSrc.includes('pair-viv-auto-send-toggle'), false);
  assert.match(bmSrc, /isDecryptedMediaExpired\(item, nowMs\)/);
  assert.match(bmSrc, /ensureMediaPruneTimer\(\)/);
  assert.match(bmSrc, /MAX_DECRYPTED_MEDIA_TOTAL_BYTES = 150 \* 1024 \* 1024/);
  assert.match(serverSrc, /\/api\/whatsapp\/viv\/auto-send/);
});

test('isDecryptedMediaExpired expires opened View-Once after 24h and unopened after 3 days', () => {
  assert.equal(VIEW_ONCE_OPENED_TTL_MS, 24 * 60 * 60 * 1000);
  assert.equal(VIEW_ONCE_UNOPENED_TTL_MS, 3 * 24 * 60 * 60 * 1000);

  const nowMs = Date.UTC(2026, 11, 25, 12, 0, 0);
  const twoDaysAgo = new Date(nowMs - 2 * 24 * 60 * 60 * 1000).toISOString();
  const overThreeDaysAgo = new Date(nowMs - (3 * 24 * 60 * 60 * 1000 + 60_000)).toISOString();
  const twentyThreeHoursAgo = new Date(nowMs - 23 * 60 * 60 * 1000).toISOString();
  const overTwentyFourHoursAgo = new Date(nowMs - (24 * 60 * 60 * 1000 + 60_000)).toISOString();

  // Unopened: kept for 3 days
  assert.equal(isDecryptedMediaExpired({ timestamp: twoDaysAgo }, nowMs), false);
  assert.equal(isDecryptedMediaExpired({ timestamp: overThreeDaysAgo }, nowMs), true);

  // Opened: deleted 24 hours after openedAt (even if captured less than 3 days ago)
  assert.equal(
    isDecryptedMediaExpired({ timestamp: twoDaysAgo, openedAt: twentyThreeHoursAgo }, nowMs),
    false
  );
  assert.equal(
    isDecryptedMediaExpired({ timestamp: twoDaysAgo, openedAt: overTwentyFourHoursAgo }, nowMs),
    true
  );
});

test('baileysManager excludes outgoing (fromMe) View-Once messages from Vault, cache, and DM', () => {
  const bmSrc = fs.readFileSync('server/baileysManager.ts', 'utf8');
  assert.match(bmSrc, /if \(isViewOnce && hasKeys && !msg\.key\?\.fromMe\)/);
  assert.match(bmSrc, /if \(item\?\.key\?\.id && !item\.key\.fromMe\)/);
  assert.match(bmSrc, /if \(!msg\.message \|\| !msg\.key\?\.id \|\| msg\.key\.fromMe\) return null;/);
  assert.match(bmSrc, /if \(!recovered\?\.message \|\| recovered\.key\?\.fromMe \|\| !this\.hasMessageMediaKey\(recovered\)\) return;/);
  assert.match(bmSrc, /if \(!msg\.key\?\.fromMe\) candidates\.set\(id, msg\);/);
  assert.match(bmSrc, /if \(!id \|\| candidates\.has\(id\) \|\| !msg\.message \|\| msg\.key\?\.fromMe\) continue;/);
});
