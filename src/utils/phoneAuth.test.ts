import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  isSafeId,
  mapFirebaseAuthError,
  normalizePhoneToE164,
  validateRegistrationInput,
} from './phoneAuth.ts';

test('normalizePhoneToE164 normalizes local numbers with trunk zero and country dial code', () => {
  const ng = normalizePhoneToE164('0803 123 4567', '234');
  assert.equal(ng.valid, true);
  if (ng.valid) {
    assert.equal(ng.e164, '+2348031234567');
    assert.equal(ng.display, '+234 8031234567');
  }

  const uk = normalizePhoneToE164('07700 900123', '44');
  assert.equal(uk.valid, true);
  if (uk.valid) {
    assert.equal(uk.e164, '+447700900123');
  }
});

test('normalizePhoneToE164 preserves explicit international + and 00 prefixes', () => {
  const plus = normalizePhoneToE164('+1 (415) 555-0199', '234');
  assert.equal(plus.valid, true);
  if (plus.valid) {
    assert.equal(plus.e164, '+14155550199');
  }

  const doubleZero = normalizePhoneToE164('00234 803 123 4567', '234');
  assert.equal(doubleZero.valid, true);
  if (doubleZero.valid) {
    assert.equal(doubleZero.e164, '+2348031234567');
  }
});

test('normalizePhoneToE164 avoids duplicating country code if already typed', () => {
  const res = normalizePhoneToE164('2348031234567', '234');
  assert.equal(res.valid, true);
  if (res.valid) {
    assert.equal(res.e164, '+2348031234567');
  }
});

test('normalizePhoneToE164 treats 090/90 and 070/70 and +234090 identically', () => {
  const variants90 = [
    '09012345678',
    '9012345678',
    '2349012345678',
    '23409012345678',
    '+2349012345678',
    '+23409012345678',
    '0023409012345678',
  ];
  for (const input of variants90) {
    const res = normalizePhoneToE164(input, '234');
    assert.equal(res.valid, true, `expected valid for ${input}`);
    if (res.valid) {
      assert.equal(res.e164, '+2349012345678', `mismatch for ${input}`);
    }
  }

  const v070 = normalizePhoneToE164('07012345678', '234');
  const v70 = normalizePhoneToE164('7012345678', '234');
  const vPlus070 = normalizePhoneToE164('+234 070 123 45678', '234');
  assert.equal(v070.valid && v070.e164, '+2347012345678');
  assert.equal(v70.valid && v70.e164, '+2347012345678');
  assert.equal(vPlus070.valid && vPlus070.e164, '+2347012345678');
});

test('normalizePhoneToE164 rejects empty, non-numeric, and out-of-range inputs', () => {
  assert.equal(normalizePhoneToE164('', '234').valid, false);
  assert.equal(normalizePhoneToE164('abc-def', '234').valid, false);
  assert.equal(normalizePhoneToE164('123', '1').valid, false);
  assert.equal(normalizePhoneToE164('12345678901234567', '234').valid, false);
});

test('validateRegistrationInput validates all fields and normalizes email + phone', () => {
  const valid = validateRegistrationInput({
    fullName: '  Ada   Lovelace ',
    email: '  ADA@Example.COM ',
    countryDialCode: '44',
    phoneNumber: '07700 900123',
    password: 'Password123',
    confirmPassword: 'Password123',
  });
  assert.equal(valid.valid, true);
  if (valid.valid) {
    assert.equal(valid.data.fullName, 'Ada Lovelace');
    assert.equal(valid.data.email, 'ada@example.com');
    assert.equal(valid.data.phoneNumberNormalized, '+447700900123');
  }

  assert.equal(
    validateRegistrationInput({
      fullName: 'A',
      email: 'ada@example.com',
      countryDialCode: '44',
      phoneNumber: '07700900123',
      password: 'Password123',
      confirmPassword: 'Password123',
    }).valid,
    false
  );

  assert.equal(
    validateRegistrationInput({
      fullName: 'Ada Lovelace',
      email: 'not-an-email',
      countryDialCode: '44',
      phoneNumber: '07700900123',
      password: 'Password123',
      confirmPassword: 'Password123',
    }).valid,
    false
  );

  assert.equal(
    validateRegistrationInput({
      fullName: 'Ada Lovelace',
      email: 'ada@example.com',
      countryDialCode: '44',
      phoneNumber: '07700900123',
      password: 'short',
      confirmPassword: 'short',
    }).valid,
    false
  );

  assert.equal(
    validateRegistrationInput({
      fullName: 'Ada Lovelace',
      email: 'ada@example.com',
      countryDialCode: '44',
      phoneNumber: '07700900123',
      password: 'Password123',
      confirmPassword: 'Password456',
    }).valid,
    false
  );
});

test('mapFirebaseAuthError returns friendly messages without leaking raw error codes', () => {
  assert.equal(
    mapFirebaseAuthError({ code: 'auth/invalid-credential' }),
    'Invalid email address or password.'
  );
  assert.equal(
    mapFirebaseAuthError({ code: 'auth/user-token-expired' }),
    'Your session expired. Please sign in again.'
  );
  assert.equal(
    mapFirebaseAuthError({ code: 'auth/too-many-requests' }),
    'Too many attempts. Please wait a moment and try again.'
  );
  assert.equal(isSafeId('valid_UID-123'), true);
  assert.equal(isSafeId('../evil/path'), false);
});

test('firestore.rules enforces default-deny, verified ownership, immutable roles, and locked registries', () => {
  const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
  const rules = fs.readFileSync(rulesPath, 'utf8');

  assert.match(rules, /rules_version\s*=\s*'2'/);
  assert.match(rules, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;/);
  assert.match(rules, /request\.auth\.token\.email_verified\s*==\s*true/);
  assert.match(rules, /match \/users\/\{uid\}/);
  assert.match(rules, /allow list: if false;/);
  assert.match(rules, /allow create: if false;/);
  assert.match(rules, /allow delete: if false;/);
  assert.match(rules, /affectedKeys\(\)\.hasOnly\(\['fullName', 'updatedAt'\]\)/);
  assert.match(rules, /incoming\(\)\.role == existing\(\)\.role/);
  assert.match(rules, /incoming\(\)\.accountStatus == existing\(\)\.accountStatus/);
  assert.match(rules, /incoming\(\)\.phoneNumberNormalized == existing\(\)\.phoneNumberNormalized/);
  assert.match(rules, /incoming\(\)\.updatedAt == request\.time/);
  assert.match(rules, /match \/phoneRegistry\/\{phoneE164\}\s*\{\s*allow read, write: if false;/);
  assert.match(rules, /match \/admins\/\{adminUid\}\s*\{\s*allow read, write: if false;/);
  assert.equal(/estheriawoyinfa|hardcoded_admin/i.test(rules), false);
});
