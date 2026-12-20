import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildAntiEditReport,
  extractMessageEditEvent,
  isAntiEditEnabledForChat,
} from './antiEdit.ts';

test('isAntiEditEnabledForChat mirrors per-group and unified 1v1 gating and excludes statuses', () => {
  const config = {
    directChatsEnabled: true,
    groups: { '123@g.us': true, '456@g.us': false },
  };
  assert.equal(isAntiEditEnabledForChat(config, '123@g.us'), true);
  assert.equal(isAntiEditEnabledForChat(config, '456@g.us'), false);
  assert.equal(isAntiEditEnabledForChat(config, '2348012345678@s.whatsapp.net'), true);
  assert.equal(isAntiEditEnabledForChat(config, '68561166942242@lid'), true);
  assert.equal(isAntiEditEnabledForChat(config, 'status@broadcast'), false);
  assert.equal(isAntiEditEnabledForChat(config, '99@newsletter'), false);
});

test('extractMessageEditEvent parses direct and wrapped MESSAGE_EDIT payloads', () => {
  const direct = extractMessageEditEvent({
    protocolMessage: {
      type: 14,
      key: { id: 'ORIG1', remoteJid: '123@g.us', participant: 'abc@lid' },
      editedMessage: { conversation: 'Fixed typo' },
    },
  });
  assert.deepEqual(direct?.targetId, 'ORIG1');
  assert.equal(direct?.newText, 'Fixed typo');

  const wrapped = extractMessageEditEvent({
    editedMessage: {
      message: {
        protocolMessage: {
          type: 14,
          key: { id: 'ORIG2', remoteJid: '23480@s.whatsapp.net' },
          editedMessage: { extendedTextMessage: { text: 'New text' } },
        },
      },
    },
  });
  assert.equal(wrapped?.targetId, 'ORIG2');
  assert.equal(wrapped?.newText, 'New text');
});

test('buildAntiEditReport includes sender name, source, before, and after text', () => {
  const report = buildAntiEditReport({
    senderName: 'Tunde Ade',
    senderPhone: '+2348012345678',
    isGroup: true,
    groupName: 'Project Alpha',
    beforeText: 'Meet at 5pm',
    afterText: 'Meet at 8pm',
    sentAtLabel: '16:00:00',
    editedAtLabel: '16:01:05',
  });
  assert.match(report, /Tunde Ade/);
  assert.match(report, /Project Alpha/);
  assert.match(report, /\*Before:\*\nMeet at 5pm/);
  assert.match(report, /\*After:\*\nMeet at 8pm/);
});
