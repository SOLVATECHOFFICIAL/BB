import test from 'node:test';
import assert from 'node:assert/strict';
import { createDebouncedToggleScheduler } from './optimisticToggle.ts';

test('createDebouncedToggleScheduler collapses rapid flips and commits only the final value', async () => {
  const scheduler = createDebouncedToggleScheduler(40);
  const committed: boolean[] = [];

  for (let i = 0; i < 10; i += 1) {
    scheduler.schedule(i % 2 === 0, (val) => {
      committed.push(val);
    });
  }
  assert.equal(scheduler.hasPending(), true);
  assert.deepEqual(committed, []);

  await new Promise((resolve) => setTimeout(resolve, 70));
  assert.equal(scheduler.hasPending(), false);
  // Last iteration i=9 -> i % 2 === 0 is false
  assert.deepEqual(committed, [false]);
});

test('createDebouncedToggleScheduler supports flush and cancel', () => {
  const scheduler = createDebouncedToggleScheduler(500);
  const committed: boolean[] = [];

  scheduler.schedule(true, (val) => {
    committed.push(val);
  });
  scheduler.flush();
  assert.deepEqual(committed, [true]);
  assert.equal(scheduler.hasPending(), false);

  scheduler.schedule(false, (val) => {
    committed.push(val);
  });
  scheduler.cancel();
  assert.deepEqual(committed, [true]);
  assert.equal(scheduler.hasPending(), false);
});
