import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MAX_FORMER_ADMINS_PER_GROUP,
  buildLocalProfileAssessment,
  formatGroupInfoCard,
  formatProfileAssessmentLines,
  formatProfileCard,
  inferAvatarGenderHeuristic,
  normalizeAssessmentPercentages,
  recordFormerAdmin,
  removeFormerAdmin,
  resolveCountryFromPhone,
  truncateCaptionSafely,
} from './profileCards.ts';

test('resolveCountryFromPhone resolves international codes with longest-prefix priority', () => {
  assert.deepEqual(resolveCountryFromPhone('+2348012345678'), {
    name: 'Nigeria',
    dialCode: '+234',
    flag: '🇳🇬',
  });
  assert.deepEqual(resolveCountryFromPhone('233241234567'), {
    name: 'Ghana',
    dialCode: '+233',
    flag: '🇬🇭',
  });
  assert.deepEqual(resolveCountryFromPhone('447911123456'), {
    name: 'United Kingdom',
    dialCode: '+44',
    flag: '🇬🇧',
  });
  // 4-digit Jamaica +1876 beats 1-digit +1
  assert.deepEqual(resolveCountryFromPhone('18765551234'), {
    name: 'Jamaica',
    dialCode: '+1876',
    flag: '🇯🇲',
  });
  assert.deepEqual(resolveCountryFromPhone('14155550199'), {
    name: 'USA / Canada',
    dialCode: '+1',
    flag: '🇺🇸',
  });
  assert.deepEqual(resolveCountryFromPhone('919876543210'), {
    name: 'India',
    dialCode: '+91',
    flag: '🇮🇳',
  });
  assert.equal(resolveCountryFromPhone('12345'), null);
  assert.equal(resolveCountryFromPhone(null), null);
});

test('inferAvatarGenderHeuristic handles global names, titles, and businesses cleanly', () => {
  assert.equal(inferAvatarGenderHeuristic({ name: 'Chioma Okafor', country: 'Nigeria' }), 'female');
  assert.equal(inferAvatarGenderHeuristic({ name: 'Chinedu Eze', country: 'Nigeria' }), 'male');
  assert.equal(inferAvatarGenderHeuristic({ name: 'Amina Bello', country: 'Nigeria' }), 'female');
  assert.equal(inferAvatarGenderHeuristic({ name: 'Emeka', country: 'Nigeria' }), 'male');
  assert.equal(inferAvatarGenderHeuristic({ name: 'Priya Sharma', country: 'India' }), 'female');
  assert.equal(inferAvatarGenderHeuristic({ name: 'Rahul Verma', country: 'India' }), 'male');
  assert.equal(inferAvatarGenderHeuristic({ name: 'Mrs. Adeyemi', country: 'Nigeria' }), 'female');
  assert.equal(inferAvatarGenderHeuristic({ name: 'Engr. Musa', country: 'Nigeria' }), 'male');
  assert.equal(inferAvatarGenderHeuristic({ name: 'Apex Gadgets Hub', country: 'Nigeria' }), 'neutral');
  assert.equal(
    inferAvatarGenderHeuristic({ name: 'Chioma', country: 'Nigeria', businessCategory: 'Retail' }),
    'neutral'
  );
  assert.equal(inferAvatarGenderHeuristic({ name: '+2348012345678', country: 'Nigeria' }), 'neutral');
  assert.equal(inferAvatarGenderHeuristic({ name: '', country: null }), 'neutral');
});

test('former admin tracking deduplicates, caps length, and removes on re-promote', () => {
  let list = recordFormerAdmin([], { jid: '234801@s.whatsapp.net', label: 'Ada', demotedAt: 1 });
  list = recordFormerAdmin(list, { jid: '234802@s.whatsapp.net', label: 'Bola', demotedAt: 2 });
  list = recordFormerAdmin(list, { jid: '234801:3@s.whatsapp.net', label: 'Ada Updated', demotedAt: 3 });
  assert.equal(list.length, 2);
  assert.equal(list[0].label, 'Ada Updated');

  list = removeFormerAdmin(list, '234802@s.whatsapp.net');
  assert.equal(list.length, 1);
  assert.equal(list[0].label, 'Ada Updated');

  for (let i = 0; i < MAX_FORMER_ADMINS_PER_GROUP + 10; i += 1) {
    list = recordFormerAdmin(list, {
      jid: `2349000${i}@s.whatsapp.net`,
      label: `User ${i}`,
      demotedAt: 100 + i,
    });
  }
  assert.equal(list.length, MAX_FORMER_ADMINS_PER_GROUP);
});

test('formatGroupInfoCard formats sections, hides PHANTOM status for non-admins, and caps length', () => {
  const adminCard = formatGroupInfoCard({
    subject: 'Devs HQ',
    id: '12345@g.us',
    desc: 'A'.repeat(400),
    createdDate: '1/1/2024',
    age: '1y',
    totalMembers: 40,
    adminCount: 4,
    ownerTag: '@234801',
    adminTags: ['@234801', '@234802'],
    extraAdminsCount: 2,
    formerAdminTags: ['FormerJoe'],
    messagingAdminsOnly: false,
    editInfoAdminsOnly: true,
    joinApproval: true,
    ephemeralLabel: '7d',
    memberAddMode: 'Admins only',
    showPhantomStatus: true,
    antiLink: true,
    antiSpam: false,
    antiBot: true,
    antiStatus: false,
    antiDelete: true,
    antiEdit: false,
    activeWarnings: 3,
    warnLimit: 3,
    mutedCount: 2,
    usingFallbackAvatar: true,
  });
  assert.match(adminCard, /Devs HQ/);
  assert.match(adminCard, /36 regular · 4 admins/);
  assert.match(adminCard, /Former Admins: FormerJoe/);
  assert.match(adminCard, /PHANTOM STATUS/);
  assert.match(adminCard, /Muted: \*2\*/);
  assert.match(adminCard, /No group photo set/);
  assert.ok(adminCard.length <= 1000);

  const memberCard = formatGroupInfoCard({
    subject: 'Devs HQ',
    id: '12345@g.us',
    createdDate: '1/1/2024',
    age: '1y',
    totalMembers: 10,
    adminCount: 1,
    adminTags: ['@234801'],
    extraAdminsCount: 0,
    formerAdminTags: [],
    messagingAdminsOnly: false,
    editInfoAdminsOnly: false,
    joinApproval: false,
    ephemeralLabel: 'OFF',
    showPhantomStatus: false,
    antiLink: false,
    antiSpam: false,
    antiBot: false,
    antiStatus: false,
    antiDelete: false,
    antiEdit: false,
    activeWarnings: 0,
    warnLimit: 3,
    mutedCount: 0,
    usingFallbackAvatar: false,
  });
  assert.doesNotMatch(memberCard, /PHANTOM STATUS/);
  assert.match(memberCard, /Fetched live from WhatsApp/);
});

test('formatProfileCard renders Personal, Business, and AI Assessment cleanly within caption limits', () => {
  const bizCard = formatProfileCard({
    displayName: 'Nova Phones',
    savedName: 'Nova Tech Store',
    tag: '@2348099999999',
    phoneReadable: '+2348099999999',
    country: { name: 'Nigeria', dialCode: '+234', flag: '🇳🇬' },
    isBusiness: true,
    businessCategory: 'Electronics',
    businessDescription: 'Quality phones nationwide',
    businessWebsite: 'https://example.com',
    businessEmail: 'sales@example.com',
    businessAddress: 'Lagos',
    bio: 'Open 9am-7pm',
    bioSetAt: '12/1/2026',
    isGroup: true,
    roleText: 'Member',
    showAdminModeration: true,
    warnCount: 1,
    warnLimit: 3,
    muteLabel: 'Muted (4m 30s left)',
    mutualGroupsCount: 5,
    usingFallbackAvatar: true,
    avatarKind: 'neutral',
    assessment: {
      source: 'ai',
      malePercent: 60,
      femalePercent: 40,
      winner: 'male',
      checkedSignals: ['Photo', 'Name', 'Dial Code (+234)', 'Bio'],
      photoMatch: 'contrast',
      summary: 'Photo shows a man while handle looks neutral.',
    },
  });
  assert.match(bizCard, /Saved As: \*Nova Tech Store\*/);
  assert.match(bizCard, /WhatsApp Business/);
  assert.match(bizCard, /Category: \*Electronics\*/);
  assert.match(bizCard, /Mutual Groups: \*5\*/);
  assert.match(bizCard, /Warnings: \*1\/3\*/);
  assert.match(bizCard, /Muted \(4m 30s left\)/);
  assert.match(bizCard, /AI ASSESSMENT/);
  assert.match(bizCard, /\*Male\* ✅/);
  assert.match(bizCard, /60% likely Male · 40% likely Female/);
  assert.match(bizCard, /Checked: Photo · Name · Dial Code \(\+234\) · Bio/);
  assert.match(bizCard, /Photo vs name contrast/);
  assert.match(bizCard, /Showing neutral avatar/);
  assert.ok(bizCard.length <= 1000);

  const long = truncateCaptionSafely('X'.repeat(1500));
  assert.equal(long.length, 1000);
  assert.ok(long.endsWith('...'));
});

test('normalizeAssessmentPercentages and formatProfileAssessmentLines handle wins and 50/50 ties', () => {
  assert.deepEqual(normalizeAssessmentPercentages(70, 30), {
    malePercent: 70,
    femalePercent: 30,
    winner: 'male',
  });
  assert.deepEqual(normalizeAssessmentPercentages(1, 3), {
    malePercent: 25,
    femalePercent: 75,
    winner: 'female',
  });
  assert.deepEqual(normalizeAssessmentPercentages(50, 50), {
    malePercent: 50,
    femalePercent: 50,
    winner: 'neutral',
  });
  assert.deepEqual(normalizeAssessmentPercentages(0, 0), {
    malePercent: 50,
    femalePercent: 50,
    winner: 'neutral',
  });

  const tieLines = formatProfileAssessmentLines({
    source: 'ai',
    malePercent: 50,
    femalePercent: 50,
    winner: 'neutral',
    checkedSignals: ['Name', 'Dial Code (+234)'],
    photoMatch: 'none',
    summary: 'Even split across clues.',
  }).join('\n');
  assert.match(tieLines, /\*Neutral\* \(50\/50 tie\)/);
  assert.match(tieLines, /50% likely Male · 50% likely Female/);

  const localFemale = buildLocalProfileAssessment({
    name: 'Chioma',
    country: 'Nigeria',
    dialCode: '+234',
    about: 'Product designer',
    hasPhoto: true,
  });
  assert.equal(localFemale.source, 'local');
  assert.equal(localFemale.winner, 'female');
  assert.equal(localFemale.malePercent + localFemale.femalePercent, 100);
  assert.ok(localFemale.checkedSignals.includes('Bio'));
});
