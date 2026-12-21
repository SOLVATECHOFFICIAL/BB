import fs from 'node:fs';
import path from 'node:path';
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

test('extractMessageEditEvent parses Baileys 7 messages.update direct editedMessage shape', () => {
  const fallbackKey = {
    id: 'UPD1',
    remoteJid: '12345@g.us',
    participant: '2348099999999@s.whatsapp.net',
  };

  const convEdit = extractMessageEditEvent(
    { editedMessage: { message: { conversation: 'Updated text' } } },
    fallbackKey
  );
  assert.equal(convEdit?.targetId, 'UPD1');
  assert.equal(convEdit?.remoteJid, '12345@g.us');
  assert.equal(convEdit?.participant, '2348099999999@s.whatsapp.net');
  assert.equal(convEdit?.newText, 'Updated text');

  const extEdit = extractMessageEditEvent(
    { editedMessage: { message: { extendedTextMessage: { text: 'Updated extended' } } } },
    fallbackKey
  );
  assert.equal(extEdit?.newText, 'Updated extended');

  const capEdit = extractMessageEditEvent(
    { editedMessage: { message: { imageMessage: { caption: 'Edited caption' } } } },
    fallbackKey
  );
  assert.equal(capEdit?.newText, 'Edited caption');

  const missingKey = extractMessageEditEvent({
    editedMessage: { message: { conversation: 'No key' } },
  });
  assert.equal(missingKey, null);

  const ephemeralWrapped = extractMessageEditEvent(
    {
      ephemeralMessage: {
        message: {
          editedMessage: { message: { conversation: 'Ephemeral edit' } },
        },
      },
    },
    fallbackKey
  );
  assert.equal(ephemeralWrapped?.targetId, 'UPD1');
  assert.equal(ephemeralWrapped?.newText, 'Ephemeral edit');
});

test('baileysManager intercepts edits in messages.update before indexing over original text', () => {
  const source = fs.readFileSync(
    path.resolve(process.cwd(), 'server/baileysManager.ts'),
    'utf8'
  );
  const blockStart = source.indexOf("sock.ev.on('messages.update'");
  assert.ok(blockStart >= 0, 'messages.update listener must exist');
  const blockEnd = source.indexOf("sock.ev.on('groups.upsert'", blockStart);
  const block = source.slice(blockStart, blockEnd > blockStart ? blockEnd : blockStart + 3500);
  const extractIdx = block.indexOf('extractMessageEditEvent(');
  const handleIdx = block.indexOf('this.handleMessageEdit(');
  const indexIdx = block.indexOf('this.indexStoredMessage(');
  assert.ok(extractIdx >= 0, 'messages.update must call extractMessageEditEvent');
  assert.ok(handleIdx > extractIdx, 'messages.update must dispatch handleMessageEdit');
  assert.ok(indexIdx > handleIdx, 'handleMessageEdit must run BEFORE indexStoredMessage');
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
