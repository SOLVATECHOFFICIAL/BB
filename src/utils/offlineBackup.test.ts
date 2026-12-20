import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BACKUP_WINDOW_SECONDS,
  buildBackupSummaryText,
  hasTimestampedId,
  isWithinBackupWindowSeconds,
  pruneTimestampedIds,
} from './offlineBackup';

test('isWithinBackupWindowSeconds accepts messages up to 24 hours old and rejects older ones', () => {
  const now = 1_700_000_000;
  assert.equal(isWithinBackupWindowSeconds(now - 60, now), true);
  assert.equal(isWithinBackupWindowSeconds(now - BACKUP_WINDOW_SECONDS, now), true);
  assert.equal(isWithinBackupWindowSeconds(now - BACKUP_WINDOW_SECONDS - 10, now), false);
  assert.equal(isWithinBackupWindowSeconds(0, now), false);
});

test('pruneTimestampedIds keeps recent entries unique and drops stale records', () => {
  const now = 500_000_000;
  const pruned = pruneTimestampedIds(
    [
      { id: 'old', ts: now - 3 * 24 * 60 * 60 * 1000 },
      { id: 'dup', ts: now - 10_000 },
      { id: 'fresh', ts: now - 5_000 },
      { id: 'dup', ts: now - 2_000 },
    ],
    now
  );
  assert.equal(pruned.length, 2);
  assert.equal(hasTimestampedId(pruned, 'old'), false);
  assert.equal(hasTimestampedId(pruned, 'fresh'), true);
  assert.equal(hasTimestampedId(pruned, 'dup'), true);
});

test('buildBackupSummaryText formats concise catch-up summary', () => {
  assert.equal(
    buildBackupSummaryText({
      recoveredDeletes: 0,
      recoveredEdits: 0,
      recoveredViewOnce: 0,
      replayedCommands: 0,
      missedGreetings: 0,
    }),
    '24h backup ready · nothing missed'
  );
  assert.equal(
    buildBackupSummaryText({
      recoveredDeletes: 2,
      recoveredEdits: 1,
      recoveredViewOnce: 3,
      replayedCommands: 1,
      missedGreetings: 2,
    }),
    '24h catch-up: 2 deleted · 1 edited · 3 view-once · 1 command · 2 greetings'
  );
});
