import test from 'node:test';
import assert from 'node:assert/strict';
import {
  dismissErrorPopup,
  getCurrentErrorPopup,
  normalizePopupError,
  resetErrorPopupStoreForTest,
  showErrorPopup,
  subscribeErrorPopup,
} from './errorPopup';

test('normalizePopupError trims whitespace, extracts Error messages, and ignores empty input', () => {
  assert.equal(normalizePopupError('   '), null);
  assert.equal(normalizePopupError(null), null);
  assert.deepEqual(normalizePopupError('  Network   error  ', '  Save Failed '), {
    title: 'Save Failed',
    message: 'Network error',
  });
  assert.deepEqual(normalizePopupError(new Error('Permission denied')), {
    title: 'Action Could Not Be Completed',
    message: 'Permission denied',
  });
  assert.deepEqual(normalizePopupError(new TypeError("Cannot read properties of undefined (reading 'id')")), {
    title: 'Action Could Not Be Completed',
    message: 'A temporary issue prevented this action from completing. Please refresh the page and try again.',
  });
  assert.deepEqual(normalizePopupError('Failed to fetch'), {
    title: 'Action Could Not Be Completed',
    message: 'Unable to reach the server right now. Check your connection and try again.',
  });
});

test('showErrorPopup deduplicates identical active popups and updates on new errors', () => {
  resetErrorPopupStoreForTest();
  const seen: Array<string | null> = [];
  const unsubscribe = subscribeErrorPopup((popup) => {
    seen.push(popup ? `${popup.title}: ${popup.message}` : null);
  });

  const first = showErrorPopup('Could not turn ON Auto-Like', 'Toggle Failed');
  assert.ok(first);
  const dup = showErrorPopup('Could not turn ON Auto-Like', 'Toggle Failed');
  assert.equal(dup?.id, first?.id);

  const second = showErrorPopup('Phone already in use', 'Update Failed');
  assert.ok(second);
  assert.notEqual(second?.id, first?.id);

  dismissErrorPopup();
  assert.equal(getCurrentErrorPopup(), null);

  unsubscribe();
  assert.deepEqual(seen, [
    null,
    'Toggle Failed: Could not turn ON Auto-Like',
    'Update Failed: Phone already in use',
    null,
  ]);
});

test('normalizePopupError sanitizes raw WhatsApp app-state key and channel query debug errors', () => {
  assert.deepEqual(
    normalizePopupError(
      'Partial scan error (regular_high: failed to find key "AAAAAOpx" to decode mutation | regular_low: failed to find key "AAAAAOpw" to decode mutation).',
      'Hidden Status Sync'
    ),
    {
      title: 'Hidden Status Sync',
      message:
        'Your phone has not shared the sync keys for this data with this linked session yet. Refresh later or re-link WhatsApp if needed.',
    }
  );

  assert.deepEqual(
    normalizePopupError(
      'WhatsApp channel query timed out. [6388546374527196/get:throw, 6388546374527196/get:throw, 6388546374527196/set:timeout, 6802993616466335/get:gql_err]',
      'Channel Sync'
    ),
    {
      title: 'Channel Sync',
      message:
        'WhatsApp took too long to load your channel list. New channel posts will still appear automatically as they arrive.',
    }
  );

  assert.deepEqual(normalizePopupError('rate-overlimit'), {
    title: 'Action Could Not Be Completed',
    message: 'WhatsApp is temporarily rate-limiting requests. Please wait a moment and try again.',
  });

  assert.deepEqual(normalizePopupError('Connection Closed'), {
    title: 'Action Could Not Be Completed',
    message: 'WhatsApp connection was briefly interrupted. Please try again in a moment.',
  });

  assert.deepEqual(normalizePopupError('MongoNetworkError: ETIMEDOUT'), {
    title: 'Action Could Not Be Completed',
    message: 'Connection was interrupted. Please check your internet and try again.',
  });
});

