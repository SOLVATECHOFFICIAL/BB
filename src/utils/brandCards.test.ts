import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  buildExpireCardText,
  buildOwnerCardText,
  buildPlansCardText,
  buildShareCardText,
  buildSignatureCardText,
  formatPlanPrice,
} from './brandCards.ts';
import { parseExtendedCommand } from './groupSecurity.ts';
import { buildBotMenuText } from './antiDelete.ts';
import type { SubscriptionPlan } from './subscription.ts';

const ROOT = process.cwd();
const SITE_URL = 'https://phantom-bot.solvatechofficial.workers.dev';

describe('Brand card command parsing & menu text', () => {
  it('parses .plan, .plans, .buy, .expire, .owner, .share, .website, and .signature', () => {
    assert.deepEqual(parseExtendedCommand('.plan'), { kind: 'plans' });
    assert.deepEqual(parseExtendedCommand('.plans'), { kind: 'plans' });
    assert.deepEqual(parseExtendedCommand('.buy'), { kind: 'plans' });
    assert.deepEqual(parseExtendedCommand('.expire'), { kind: 'expire' });
    assert.deepEqual(parseExtendedCommand('.owner'), { kind: 'owner' });
    assert.deepEqual(parseExtendedCommand('.share'), { kind: 'share' });
    assert.deepEqual(parseExtendedCommand('.website'), { kind: 'share' });
    assert.deepEqual(parseExtendedCommand('.signature'), { kind: 'signature' });
  });

  it('lists .plan / .plans and .share / .website cleanly in .menu', () => {
    const menu = buildBotMenuText({
      autoReactEmojiCount: 5,
      autoReactEnabledGroups: 1,
      totalGroups: 2,
      antiDeleteDirectEnabled: true,
      antiDeleteEnabledGroups: 1,
      antiEditDirectEnabled: true,
      antiEditEnabledGroups: 1,
      statusAutoViewEnabled: true,
      statusAutoLikeEnabled: false,
      statusLikeEmoji: '💚',
      autoReplyEnabled: true,
      autoReplyRuleCount: 2,
      deviceProfileLabel: 'Chrome · PHANTOM',
    });
    assert.match(menu, /`?\.plan`? \/ `?\.plans`?/);
    assert.match(menu, /`?\.share`? \/ `?\.website`?/);
    assert.match(menu, /\.expire/);
    assert.match(menu, /\.owner/);
    assert.match(menu, /\.signature/);
  });
});

describe('PHANTOM branded card builders', () => {
  it('formats live Naira plans with checkout link and support contact', () => {
    const livePlans: SubscriptionPlan[] = [
      {
        id: 'plan_1d',
        name: '1 Day',
        price: 200,
        currency: 'NGN',
        durationDays: 1,
        description: '24-hour full access',
        features: ['All bot commands', 'Anti-protections'],
        active: true,
        sortOrder: 1,
        updatedAt: null,
      },
      {
        id: 'plan_30d',
        name: '1 Month',
        price: 3000,
        currency: 'NGN',
        durationDays: 30,
        description: '30-day access',
        features: ['Status Scheduler', 'Gemini AI'],
        active: true,
        sortOrder: 2,
        updatedAt: null,
      },
      {
        id: 'plan_hidden',
        name: 'Hidden',
        price: 9999,
        currency: 'NGN',
        durationDays: 60,
        description: 'Inactive plan',
        features: [],
        active: false,
        sortOrder: 3,
        updatedAt: null,
      },
    ];

    assert.equal(formatPlanPrice(livePlans[0]), '₦200');
    assert.equal(formatPlanPrice(livePlans[1]), '₦3,000');

    const text = buildPlansCardText({
      plans: livePlans,
      source: 'firestore',
      supportContact: '09063285877',
      siteUrl: SITE_URL,
    });
    assert.match(text, /Live catalog from server/);
    assert.match(text, /1 Day.*₦200.*1 day/);
    assert.match(text, /1 Month.*₦3,000.*30 days/);
    assert.doesNotMatch(text, /Hidden/);
    assert.match(text, /https:\/\/phantom-bot\.solvatechofficial\.workers\.dev/);
    assert.match(text, /09063285877/);
  });

  it('builds .share card with permanent website URL', () => {
    const share = buildShareCardText(SITE_URL);
    assert.match(share, /PHANTOM by PSYCHO/);
    assert.match(share, /https:\/\/phantom-bot\.solvatechofficial\.workers\.dev/);
    assert.match(share, /Anti-Delete/);
  });

  it('builds .owner and .signature cards with live plan and website link', () => {
    const owner = buildOwnerCardText({
      ownerName: 'PSYCHO',
      ownerContact: '09063285877',
      planName: '1 Month',
      isCloudBacked: true,
      siteUrl: SITE_URL,
    });
    assert.match(owner, /PSYCHO/);
    assert.match(owner, /09063285877/);
    assert.match(owner, /Verified/);
    assert.doesNotMatch(owner, /Local Preview/);
    assert.match(owner, /https:\/\/phantom-bot\.solvatechofficial\.workers\.dev/);

    const sig = buildSignatureCardText({
      ownerName: 'PSYCHO',
      planName: 'Admin Unlimited',
      isAdmin: true,
      siteUrl: SITE_URL,
    });
    assert.match(sig, /∞ Admin Unlimited/);
    assert.match(sig, /https:\/\/phantom-bot\.solvatechofficial\.workers\.dev/);
  });

  it('builds .expire card accurately for every per-user subscription state', () => {
    const nowMs = Date.parse('2026-12-20T12:00:00.000Z');

    const adminText = buildExpireCardText({
      planName: 'Admin Unlimited',
      status: 'active',
      isAdmin: true,
      isLifetime: true,
      expiresAt: null,
      trialExpiresAt: null,
      accountSuspended: false,
      source: 'firestore',
      nowMs,
      siteUrl: SITE_URL,
    });
    assert.match(adminText, /∞ Admin Unlimited/);
    assert.match(adminText, /Never expires/);

    const activeText = buildExpireCardText({
      planName: '1 Week',
      status: 'active',
      isAdmin: false,
      isLifetime: false,
      expiresAt: '2026-12-23T15:30:00.000Z',
      trialExpiresAt: null,
      accountSuspended: false,
      source: 'firestore',
      nowMs,
      siteUrl: SITE_URL,
    });
    assert.match(activeText, /1 Week/);
    assert.match(activeText, /Active/);
    assert.match(activeText, /3d/);
    assert.match(activeText, /2026/);
    assert.match(activeText, /Verified/);

    const trialText = buildExpireCardText({
      planName: '30-Minute Free Trial',
      status: 'trial_active',
      isAdmin: false,
      isLifetime: false,
      expiresAt: null,
      trialExpiresAt: '2026-12-20T12:18:45.000Z',
      accountSuspended: false,
      source: 'firestore',
      nowMs,
      siteUrl: SITE_URL,
    });
    assert.match(trialText, /Free Trial Active/);
    assert.match(trialText, /18:45 remaining/);

    const clockExpiredText = buildExpireCardText({
      planName: '1 Day',
      status: 'active',
      isAdmin: false,
      isLifetime: false,
      expiresAt: '2026-12-20T11:00:00.000Z',
      trialExpiresAt: null,
      accountSuspended: false,
      source: 'firestore',
      nowMs,
      siteUrl: SITE_URL,
    });
    assert.match(clockExpiredText, /Expired/);
    assert.match(clockExpiredText, /https:\/\/phantom-bot\.solvatechofficial\.workers\.dev/);

    const suspendedText = buildExpireCardText({
      planName: '1 Month',
      status: 'active',
      isAdmin: false,
      isLifetime: false,
      expiresAt: '2026-12-30T12:00:00.000Z',
      trialExpiresAt: null,
      accountSuspended: true,
      suspensionReason: 'Pending review',
      source: 'firestore',
      nowMs,
      siteUrl: SITE_URL,
    });
    assert.match(suspendedText, /Suspended/);
    assert.match(suspendedText, /Pending review/);
    assert.match(suspendedText, /10d/);
  });
});

describe('baileysManager branded card & in-place edit wiring', () => {
  it('edits .menu, .owner, .signature, .share, .plans, and .expire in place with live Firestore queries', () => {
    const src = fs.readFileSync(path.join(ROOT, 'server/baileysManager.ts'), 'utf8');
    assert.match(src, /private async editCommandReply\(/);
    assert.match(src, /private async sendBrandedCard\(/);
    assert.match(src, /private async getLiveUserLicenseSnapshot\(/);
    assert.match(src, /getPlans\(false\)/);
    assert.match(src, /getBankPaymentDetails\(\)/);
    assert.match(src, /buildShareCardText\(siteUrl\)/);
    assert.match(src, /buildPlansCardText\(/);
    assert.match(src, /buildExpireCardText\(/);
    assert.match(src, /buildOwnerCardText\(/);
    assert.match(src, /buildSignatureCardText\(/);
    assert.doesNotMatch(src, /No expiration set \(Preview mode\)/);
  });
});
