import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AffiliateApiError,
  buildAffiliateShareUrl,
  fetchAffiliateMe,
  formatCommissionRate,
  formatMinorAmount,
  normalizeReferralCodeInput,
  parseMajorToMinor,
  readReferralCodeFromSearch,
  resolveReferralSubmissionDecision,
  verifyPublicReferralCode,
} from './affiliateClient.ts';

test('normalizeReferralCodeInput cleans, uppercases, and truncates safely', () => {
  assert.equal(normalizeReferralCodeInput('  phm-ab12cd!@#  '), 'PHM-AB12CD');
  assert.equal(normalizeReferralCodeInput(''), '');
  assert.equal(normalizeReferralCodeInput('a'.repeat(50)).length, 32);
});

test('readReferralCodeFromSearch extracts normalized ref parameter', () => {
  assert.equal(readReferralCodeFromSearch('?ref=phm-xyz789&tab=pair'), 'PHM-XYZ789');
  assert.equal(readReferralCodeFromSearch('?other=1'), '');
  assert.equal(readReferralCodeFromSearch(''), '');
});

test('buildAffiliateShareUrl builds clean referral URL on origin', () => {
  assert.equal(
    buildAffiliateShareUrl('phm-ab12', 'https://phantom.example.com/'),
    'https://phantom.example.com/?ref=PHM-AB12'
  );
  assert.equal(buildAffiliateShareUrl('', 'https://phantom.example.com'), '');
  assert.equal(buildAffiliateShareUrl('PHM-AB12', 'not-a-url'), '');
});

test('formatMinorAmount and parseMajorToMinor round-trip NGN minor units accurately', () => {
  assert.equal(formatMinorAmount(500000, 'NGN'), '₦5,000');
  assert.equal(formatMinorAmount(123450, 'NGN'), '₦1,234.50');
  assert.equal(formatMinorAmount(-25000, 'NGN'), '-₦250');

  assert.equal(parseMajorToMinor('5000'), 500000);
  assert.equal(parseMajorToMinor('₦5,000.50'), 500050);
  assert.equal(parseMajorToMinor('0'), null);
  assert.equal(parseMajorToMinor('-100'), null);
  assert.equal(parseMajorToMinor('abc'), null);
  assert.equal(parseMajorToMinor('10.123'), null);
});

test('formatCommissionRate formats basis points cleanly', () => {
  assert.equal(formatCommissionRate(1500), '15%');
  assert.equal(formatCommissionRate(1250), '12.50%');
});

test('resolveReferralSubmissionDecision enforces explicit confirmation without blocking absent or invalid referrals', () => {
  // Absent referral code
  assert.deepEqual(
    resolveReferralSubmissionDecision({
      rawCode: '',
      verifyState: 'idle',
      confirmed: false,
      confirmationToken: null,
      skipReferral: false,
    }),
    { action: 'submit' }
  );

  // Invalid optional referral code never blocks ordinary registration
  assert.deepEqual(
    resolveReferralSubmissionDecision({
      rawCode: 'BADCODE',
      verifyState: 'invalid',
      confirmed: false,
      confirmationToken: null,
      skipReferral: false,
    }),
    { action: 'submit' }
  );

  // Valid referral requires explicit customer confirmation
  assert.deepEqual(
    resolveReferralSubmissionDecision({
      rawCode: 'PHM-GOOD',
      verifyState: 'valid',
      confirmed: false,
      confirmationToken: 'tok_123',
      skipReferral: false,
    }),
    { action: 'need_confirm' }
  );

  // Valid + confirmed attaches token
  assert.deepEqual(
    resolveReferralSubmissionDecision({
      rawCode: 'PHM-GOOD',
      verifyState: 'valid',
      confirmed: true,
      confirmationToken: 'tok_123',
      skipReferral: false,
    }),
    { action: 'submit', referralConfirmationToken: 'tok_123' }
  );

  // Entered but not verified prompts verify
  assert.deepEqual(
    resolveReferralSubmissionDecision({
      rawCode: 'PHM-NEW',
      verifyState: 'idle',
      confirmed: false,
      confirmationToken: null,
      skipReferral: false,
    }),
    { action: 'need_verify' }
  );

  // Affiliate API unavailable blocks only until user retries or skips
  assert.deepEqual(
    resolveReferralSubmissionDecision({
      rawCode: 'PHM-GOOD',
      verifyState: 'unavailable',
      confirmed: false,
      confirmationToken: null,
      skipReferral: false,
    }),
    { action: 'blocked_unavailable' }
  );

  // Continue without referral always proceeds cleanly without token
  assert.deepEqual(
    resolveReferralSubmissionDecision({
      rawCode: 'PHM-GOOD',
      verifyState: 'unavailable',
      confirmed: false,
      confirmationToken: null,
      skipReferral: true,
    }),
    { action: 'submit' }
  );
});

test('verifyPublicReferralCode uses same-origin /api/public/referrals/verify and handles 503 gracefully', async () => {
  const originalFetch = globalThis.fetch;
  let capturedUrl = '';
  try {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      capturedUrl = String(input);
      return new Response(
        JSON.stringify({ code: 'AFFILIATE_UNAVAILABLE', error: 'Service unavailable.' }),
        { status: 503, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    await assert.rejects(
      () => verifyPublicReferralCode('PHM-TEST'),
      (err: unknown) => {
        assert.ok(err instanceof AffiliateApiError);
        assert.equal(err.code, 'AFFILIATE_UNAVAILABLE');
        assert.equal(err.status, 503);
        assert.equal(err.isUnavailable, true);
        return true;
      }
    );
    assert.equal(capturedUrl, '/api/public/referrals/verify');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('fetchAffiliateMe retries once with force-refreshed token on 403 EMAIL_NOT_VERIFIED', async () => {
  const originalFetch = globalThis.fetch;
  const forceFlags: boolean[] = [];
  const authHeaders: Array<string | null> = [];
  try {
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      const auth = headers.get('Authorization');
      authHeaders.push(auth);
      if (auth === 'Bearer stale-token') {
        return new Response(
          JSON.stringify({
            code: 'EMAIL_NOT_VERIFIED',
            error: 'Verify your email address before accessing the PHANTOM Affiliate program.',
          }),
          { status: 403, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({
          profile: null,
          settings: {
            programOpen: true,
            commissionRateBps: 1500,
            minWithdrawalMinor: 500000,
            withdrawalsEnabled: true,
            processingScheduleText: 'Weekly',
          },
          stats: {
            totalReferrals: 0,
            paidCustomers: 0,
            totalEarnedMinor: 0,
            availableBalanceMinor: 0,
            pendingWithdrawalsMinor: 0,
            totalWithdrawnMinor: 0,
            manualReviewCount: 0,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    const getIdToken = async (forceRefresh = false) => {
      forceFlags.push(forceRefresh);
      return forceRefresh ? 'fresh-verified-token' : 'stale-token';
    };

    const me = await fetchAffiliateMe(getIdToken);
    assert.equal(me.settings.programOpen, true);
    assert.deepEqual(forceFlags, [false, true]);
    assert.deepEqual(authHeaders, ['Bearer stale-token', 'Bearer fresh-verified-token']);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('fetchAffiliateMe throws after one refreshed attempt if email is still unverified', async () => {
  const originalFetch = globalThis.fetch;
  const forceFlags: boolean[] = [];
  try {
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          code: 'EMAIL_NOT_VERIFIED',
          error: 'Verify your email address before accessing the PHANTOM Affiliate program.',
        }),
        { status: 403, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch;

    const getIdToken = async (forceRefresh = false) => {
      forceFlags.push(forceRefresh);
      return forceRefresh ? 'fresh-still-unverified' : 'stale-unverified';
    };

    await assert.rejects(
      () => fetchAffiliateMe(getIdToken),
      (err: unknown) => {
        assert.ok(err instanceof AffiliateApiError);
        assert.equal(err.status, 403);
        assert.equal(err.code, 'EMAIL_NOT_VERIFIED');
        return true;
      }
    );
    assert.deepEqual(forceFlags, [false, true]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
