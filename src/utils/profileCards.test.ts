import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MAX_FORMER_ADMINS_PER_GROUP,
  buildLocalGroupReport,
  buildLocalProfileAssessment,
  buildProfileGroupBatches,
  buildSafetyTrustNote,
  computeGenderConfidence,
  computeModerationRatio,
  computePeakWindowAndEnergy,
  computeStrictnessProfile,
  computeUserActivityStats,
  extractProfileLocationClues,
  extractRulesFromDescription,
  extractTopKeywords,
  formatActivityBreakdownLine,
  formatFullGroupReportMessage,
  formatFullProfileReportMessage,
  formatGroupInfoCard,
  formatGroupReportLines,
  formatProfileAssessmentLines,
  formatProfileCard,
  formatRelativeUpdateAge,
  getLocalTimeHintFromDialCode,
  inferAvatarGenderHeuristic,
  inferLanguageRegionHint,
  inferUserPersonaHint,
  normalizeAssessmentPercentages,
  recordFormerAdmin,
  removeFormerAdmin,
  resolveCarrierFromPhone,
  resolveCountryFromPhone,
  truncateCaptionSafely,
} from './profileCards.ts';
import { parseExtendedCommand } from './groupSecurity.ts';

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
  assert.match(adminCard, /Former: FormerJoe/);
  assert.match(adminCard, /PHANTOM STATUS/);
  assert.match(adminCard, /Muted \*2\*/);
  assert.match(adminCard, /No group photo/);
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
  assert.match(bizCard, /PROFILE INSIGHT/);
  assert.match(bizCard, /\*Male\* ✅/);
  assert.match(bizCard, /\*60%\* M · \*40%\* F/);
  assert.ok(bizCard.indexOf('*Male* ✅') < bizCard.indexOf('▸ *IDENTITY*'));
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

test('formatActivityBreakdownLine and buildLocalGroupReport produce accurate group report estimates', () => {
  assert.equal(
    formatActivityBreakdownLine({
      totalMessages: 0,
      uniqueSenders: 0,
      textCount: 0,
      stickerCount: 0,
      mediaCount: 0,
      voiceCount: 0,
      linkCount: 0,
      docCount: 0,
    }),
    'No recent chat messages yet'
  );

  const activityLine = formatActivityBreakdownLine({
    totalMessages: 100,
    uniqueSenders: 18,
    textCount: 50,
    stickerCount: 35,
    mediaCount: 15,
    voiceCount: 0,
    linkCount: 4,
    docCount: 0,
  });
  assert.equal(activityLine, '50% text · 35% stickers · 15% media (100 msgs)');

  const academicReport = buildLocalGroupReport({
    subject: '200L Computer Science Study Group',
    desc: 'Assignments, exam notes, and lecture updates',
    totalMembers: 520,
    maleCount: 6,
    femaleCount: 4,
    namedMembersCount: 12,
    topCountries: [
      { name: 'Nigeria', flag: '🇳🇬', count: 400, percent: 80 },
      { name: 'Ghana', flag: '🇬🇭', count: 100, percent: 20 },
    ],
    activity: {
      totalMessages: 40,
      uniqueSenders: 10,
      textCount: 22,
      stickerCount: 14,
      mediaCount: 4,
      voiceCount: 0,
      linkCount: 2,
      docCount: 0,
    },
    sampleSnippets: ['Who has the maths assignment PDF?', 'Exam starts Monday morning'],
    hasPhoto: true,
  });
  assert.equal(academicReport.source, 'local');
  assert.equal(academicReport.category, 'Academic & Study');
  assert.equal(academicReport.malePercent, 60);
  assert.equal(academicReport.femalePercent, 40);
  assert.equal(academicReport.audienceLabel, 'Mixed (more male)');
  assert.match(academicReport.reportSummary, /520-member/);

  const localText = formatGroupReportLines(academicReport).join('\n');
  assert.match(localText, /GROUP REPORT/);
  assert.match(localText, /🇳🇬 \*Nigeria\* 80%/);
});

test('formatGroupInfoCard compacts cleanly and stays <= 1000 chars with AI Group Report', () => {
  const aiReport = {
    source: 'ai' as const,
    analysisMode: 'profile+chats' as const,
    category: 'Academic & Study',
    purpose: 'Exam prep, lecture updates, and study discussions',
    audienceLabel: 'Mainly female',
    malePercent: 32,
    femalePercent: 68,
    confidence: 'High' as const,
    namedMembersCount: 28,
    topCountries: [
      { name: 'Nigeria', flag: '🇳🇬', count: 310, percent: 75 },
      { name: 'United Kingdom', flag: '🇬🇧', count: 62, percent: 15 },
      { name: 'Ghana', flag: '🇬🇭', count: 41, percent: 10 },
    ],
    languageRegionHint: 'Mostly Nigeria · English',
    activityLine: '48% text · 32% stickers · 20% media (95 msgs)',
    activityStyle: 'Study chat & stickers',
    energyLabel: 'Very lively',
    peakWindow: 'Evenings (UTC)',
    uniqueSenders: 22,
    totalMessages: 95,
    topics: ['Exam', 'Handouts', 'Anatomy'],
    extractedRules: ['No links', 'No ads/promo', 'Respect required'],
    photoMatch: 'match' as const,
    photoNote: 'Official nursing crest graphic matches the cohort name.',
    strictnessLabel: 'Moderated (Approval ON)',
    moderationRatioLabel: '1:41 (Well moderated)',
    nameUpdatedLabel: '2mo ago',
    descUpdatedLabel: '5d ago',
    communityLabel: 'Linked to a WhatsApp Community',
    safetyNote: 'Well moderated study space with approval enabled.',
    reportSummary: 'Lively study circle of ~413 students sharing exam tips and playful stickers.',
    deepSummary: 'Nursing Cohort 2026 is an active academic space with 68% likely female members across 28 named participants.',
    recommendation: 'Follow bio rules and check pinned handouts before asking repeat questions.',
    checkedSignals: ['Photo', 'Name', 'Bio', '28 Names', 'Countries', '95 Chats'],
  };

  const card = formatGroupInfoCard({
    subject: 'Nursing Cohort 2026 Official Group',
    id: '1234567890@g.us',
    desc: 'Welcome everyone! '.repeat(20),
    createdDate: '5/10/2023',
    age: '3y',
    totalMembers: 413,
    adminCount: 10,
    ownerTag: '@2348011111111',
    adminTags: Array.from({ length: 10 }, (_, i) => `@23480000000${i}`),
    extraAdminsCount: 0,
    formerAdminTags: ['FormerA', 'FormerB', 'FormerC', 'FormerD'],
    messagingAdminsOnly: false,
    editInfoAdminsOnly: true,
    joinApproval: true,
    ephemeralLabel: '7d',
    memberAddMode: 'Admins only',
    showPhantomStatus: true,
    antiLink: true,
    antiSpam: true,
    antiBot: true,
    antiStatus: false,
    antiDelete: true,
    antiEdit: true,
    activeWarnings: 5,
    warnLimit: 3,
    mutedCount: 1,
    usingFallbackAvatar: false,
    report: aiReport,
  });

  assert.match(card, /▸ \*GROUP REPORT\*/);
  assert.match(card, /Academic & Study/);
  assert.match(card, /Mainly female/);
  assert.match(card, /32%\* M · \*68%\* F/);
  assert.match(card, /\(High · 28 named\)/);
  assert.match(card, /🇳🇬 \*Nigeria\* 75%/);
  assert.match(card, /48% text · 32% stickers · 20% media/);
  assert.match(card, /\*Topics:\* Exam, Handouts, Anatomy/);
  assert.match(card, /\.groupreport/);
  assert.match(card, /PHANTOM STATUS/);
  assert.ok(card.length <= 1000, `Expected card <= 1000 chars, got ${card.length}`);

  const fullText = formatFullGroupReportMessage({
    subject: 'Nursing Cohort 2026 Official Group',
    desc: 'No links, no promo. Respect everyone.',
    createdDate: '5/10/2023',
    age: '3y',
    totalMembers: 413,
    adminCount: 10,
    formerAdminCount: 4,
    report: aiReport,
    showPhantomStatus: true,
    antiLink: true,
    antiSpam: true,
    antiBot: true,
    antiStatus: false,
    antiDelete: true,
    antiEdit: true,
    linkSharePercent: 4,
  });
  assert.match(fullText, /Full Group Report/);
  assert.match(fullText, /Matches name & theme ✅/);
  assert.match(fullText, /\*Confidence:\* High/);
  assert.match(fullText, /\*Peak Hours:\* \*Evenings \(UTC\)\*/);
  assert.match(fullText, /\*Rules:\* No links · No ads\/promo · Respect required/);
  assert.match(fullText, /1:41 \(Well moderated\)/);
  assert.match(fullText, /Linked to a WhatsApp Community/);
  assert.match(fullText, /_Signals: Photo · Name · Bio · 28 Names · Countries · 95 Chats_/);
});

test('deep group report analyzers handle rules, freshness, ratios, peak hours, keywords, and profile-only mode', () => {
  const nowMs = Date.UTC(2026, 11, 25, 18, 0, 0);
  const nowSec = Math.floor(nowMs / 1000);
  assert.equal(formatRelativeUpdateAge(nowSec - 3 * 86_400, nowMs), '3d ago');
  assert.equal(formatRelativeUpdateAge(nowSec - 45 * 86_400, nowMs), '1mo ago');
  assert.equal(formatRelativeUpdateAge(undefined, nowMs), null);

  assert.equal(computeModerationRatio(400, 10), '1:40 (Well moderated)');
  assert.equal(computeModerationRatio(500, 2), '1:250 (Stretched)');
  assert.match(
    computeStrictnessProfile({
      messagingAdminsOnly: true,
      editInfoAdminsOnly: true,
      joinApproval: true,
      memberAddMode: 'Admins only',
      ephemeralLabel: '7d',
    }),
    /Broadcast \/ Admins-Only/
  );

  const rules = extractRulesFromDescription(
    'Welcome ladies only! No links allowed, no stickers, no promo. Be respectful and no DMs.'
  );
  assert.ok(rules.includes('Females only'));
  assert.ok(rules.includes('No links'));
  assert.ok(rules.includes('No stickers'));
  assert.ok(rules.includes('No ads/promo'));
  assert.ok(rules.includes('Respect required'));
  assert.ok(rules.includes('No unsolicited DMs'));

  const keywords = extractTopKeywords(
    ['Assignment due Friday', 'Submit assignment PDF tonight', 'Physics exam timetable dropped'],
    'Physics Study Hub',
    'Physics exams and assignments'
  );
  assert.ok(keywords.includes('Physics'));
  assert.ok(keywords.includes('Assignment'));

  const eveningTs = [
    Date.UTC(2026, 11, 25, 19, 10, 0) / 1000,
    Date.UTC(2026, 11, 25, 20, 5, 0) / 1000,
    Date.UTC(2026, 11, 25, 21, 0, 0) / 1000,
    Date.UTC(2026, 11, 25, 10, 0, 0) / 1000,
  ];
  const { peakWindow, energyLabel } = computePeakWindowAndEnergy(eveningTs, 3, 20);
  assert.equal(peakWindow, 'Evenings (UTC)');
  assert.ok(energyLabel.length > 0);

  assert.equal(
    computeGenderConfidence({ namedMembersCount: 25, knownGenderTotal: 22, totalMembers: 100, hasPhoto: true }),
    'High'
  );
  assert.equal(
    computeGenderConfidence({ namedMembersCount: 6, knownGenderTotal: 5, totalMembers: 100, hasPhoto: true }),
    'Medium'
  );
  assert.equal(
    computeGenderConfidence({ namedMembersCount: 2, knownGenderTotal: 1, totalMembers: 100, hasPhoto: false }),
    'Low'
  );

  assert.equal(
    inferLanguageRegionHint([{ name: 'Nigeria', flag: '🇳🇬', count: 90, percent: 90 }], 'Abeg omo wetin dey happen'),
    'Mostly Nigeria · English / Pidgin'
  );
  assert.match(
    buildSafetyTrustNote({
      desc: 'Guaranteed daily crypto profit! DM for investment',
      linkSharePercent: 0,
      totalMessages: 0,
      antiLink: false,
      antiSpam: false,
      joinApproval: false,
      messagingAdminsOnly: false,
      isAdminView: false,
    }),
    /promo\/money keywords/
  );

  const profileOnlyReport = buildLocalGroupReport({
    subject: 'Sisters Prayer Circle',
    desc: 'Females only. No links. Respect each other.',
    totalMembers: 85,
    adminCount: 4,
    maleCount: 0,
    femaleCount: 6,
    namedMembersCount: 6,
    topCountries: [{ name: 'Nigeria', flag: '🇳🇬', count: 80, percent: 100 }],
    activity: {
      totalMessages: 0,
      uniqueSenders: 0,
      textCount: 0,
      stickerCount: 0,
      mediaCount: 0,
      voiceCount: 0,
      linkCount: 0,
      docCount: 0,
    },
    sampleSnippets: [],
    hasPhoto: true,
    messagingAdminsOnly: true,
    joinApproval: true,
  });
  assert.equal(profileOnlyReport.analysisMode, 'profile_only');
  assert.equal(profileOnlyReport.category, 'Faith & Fellowship');
  assert.ok(profileOnlyReport.extractedRules.includes('Females only'));
  const compactProfileLines = formatGroupReportLines(profileOnlyReport).join('\n');
  assert.match(compactProfileLines, /GROUP REPORT\* · Profile/);
  assert.match(compactProfileLines, /\*Rules:\*.*Females only/);

  assert.deepEqual(parseExtendedCommand('.groupinfo'), { kind: 'groupinfo' });
  assert.deepEqual(parseExtendedCommand('.groupinfo full'), { kind: 'groupinfo', full: true });
  assert.deepEqual(parseExtendedCommand('.groupreport'), { kind: 'groupinfo', full: true });
  assert.deepEqual(parseExtendedCommand('.profile'), { kind: 'profile' });
  assert.deepEqual(parseExtendedCommand('.profile @2348012345678'), { kind: 'profile' });
  assert.deepEqual(parseExtendedCommand('.profile full @2348012345678'), { kind: 'profile', full: true });
  assert.deepEqual(parseExtendedCommand('.profilereport'), { kind: 'profile', full: true });
});

test('honest profile location clues, timezone, persona, activity, and full profile report work cleanly', () => {
  const tz = getLocalTimeHintFromDialCode('+234', Date.UTC(2026, 11, 25, 12, 30, 0));
  assert.deepEqual(tz, { tzLabel: 'WAT', localTime: '1:30 PM' });
  assert.equal(getLocalTimeHintFromDialCode('+999'), null);

  const ng = { name: 'Nigeria', dialCode: '+234', flag: '🇳🇬' };

  const bizLoc = extractProfileLocationClues({
    businessAddress: '14 Allen Avenue, Ikeja, Lagos',
    country: ng,
  });
  assert.equal(bizLoc.label, 'Lagos (Ikeja)');
  assert.equal(bizLoc.confidence, 'High');
  assert.equal(bizLoc.source, 'business_address');

  const groupLoc = extractProfileLocationClues({
    mutualGroupNames: ['Ibadan Tech Vendors', 'Ibadan Weekend Hangout'],
    country: ng,
  });
  assert.equal(groupLoc.label, 'Ibadan, Oyo State');
  assert.equal(groupLoc.confidence, 'High');
  assert.equal(groupLoc.source, 'mutual_groups');

  const countryOnly = extractProfileLocationClues({ country: ng });
  assert.equal(countryOnly.label, 'Nigeria');
  assert.equal(countryOnly.confidence, 'Low');
  assert.equal(countryOnly.source, 'country_only');

  assert.equal(
    inferUserPersonaHint({ bio: '300L CS student at UNILAG' }),
    'Student / Academic'
  );
  assert.equal(
    inferUserPersonaHint({ businessCategory: 'Electronics' }),
    'Business / Electronics'
  );

  const activity = computeUserActivityStats({
    totalMessages: 12,
    textCount: 5,
    stickerCount: 6,
    mediaCount: 1,
    voiceCount: 0,
    docCount: 0,
    linkCount: 0,
    locationPinCount: 1,
    timestampsSec: [
      Date.UTC(2026, 11, 25, 19, 0, 0) / 1000,
      Date.UTC(2026, 11, 25, 20, 0, 0) / 1000,
      Date.UTC(2026, 11, 25, 21, 0, 0) / 1000,
    ],
  });
  assert.equal(activity.styleLabel, 'Sticker lover');
  assert.equal(activity.energyLabel, 'Active');
  assert.equal(activity.peakWindow, 'Evenings (UTC)');

  const profileInput = {
    displayName: 'Tunde Adeyemi',
    savedName: 'Tunde UI',
    tag: '@2348012345678',
    phoneReadable: '+2348012345678',
    country: ng,
    localTimeHint: tz,
    isBusiness: true,
    businessCategory: 'Electronics',
    businessDescription: 'Laptop repairs and accessories',
    businessWebsite: 'https://tundetech.example',
    businessEmail: 'hi@tundetech.example',
    businessAddress: 'Bodija, Ibadan',
    bio: 'Always fixing things',
    bioSetAt: '12/10/2026',
    isGroup: true,
    roleText: 'Member',
    isFormerAdminHere: true,
    showAdminModeration: true,
    warnCount: 1,
    warnLimit: 3,
    muteLabel: 'Not muted',
    mutualGroupsCount: 4,
    mutualGroups: [
      { subject: 'Ibadan Tech Hub', role: 'Admin' as const },
      { subject: 'UI Alumni 2025', role: 'Member' as const },
    ],
    activity,
    locationEstimate: bizLoc,
    personaHint: 'Business / Electronics',
    usingFallbackAvatar: false,
    assessment: {
      source: 'ai' as const,
      malePercent: 92,
      femalePercent: 8,
      winner: 'male' as const,
      confidence: 'High' as const,
      checkedSignals: ['Photo', 'Name', 'Saved Name', 'Dial Code (+234)', 'Bio', 'Business', 'Mutual Groups'],
      photoMatch: 'match' as const,
      summary: 'Male name and clear photo align cleanly.',
      personaHint: 'Business / Electronics',
      likelyLocation: 'Ibadan',
      locationConfidence: 'High' as const,
      locationBasis: 'Public WhatsApp Business address',
      deepSummary: 'Tunde runs a verified-looking Electronics repair shop in Ibadan with strong photo/name alignment.',
    },
  };

  const compactCard = formatProfileCard(profileInput);
  assert.match(compactCard, /WAT 1:30 PM/);
  assert.match(compactCard, /Former Admin/);
  assert.match(compactCard, /Region: \*Ibadan\* \(\*High\*\)/);
  assert.match(compactCard, /\.profilereport/);
  assert.ok(compactCard.length <= 1000, `Expected profile card <= 1000 chars, got ${compactCard.length}`);

  const fullProfile = formatFullProfileReportMessage(profileInput);
  assert.match(fullProfile, /Full Profile Report/);
  assert.match(fullProfile, /▸ \*LOCATION\*/);
  assert.doesNotMatch(fullProfile, /never exposes IP address/i);
  assert.match(fullProfile, /Use \.profile group to list all groups/);
  assert.match(fullProfile, /Sticker lover/);
  assert.match(fullProfile, /\*Map Pins:\* \*1\*/);
  assert.match(fullProfile, /Complete public Business profile/);
  assert.match(compactCard, /Use \.profile group to list all groups/);
});

test('resolveCarrierFromPhone detects SIM network cleanly', () => {
  assert.deepEqual(resolveCarrierFromPhone('+2348031234567'), {
    name: 'MTN Nigeria',
    note: 'SIM network',
  });
  assert.deepEqual(resolveCarrierFromPhone('08031234567'), {
    name: 'MTN Nigeria',
    note: 'SIM network',
  });
  assert.equal(resolveCarrierFromPhone('+2347025123456')?.name, 'MTN Nigeria');
  assert.equal(resolveCarrierFromPhone('+2348021234567')?.name, 'Airtel Nigeria');
  assert.equal(resolveCarrierFromPhone('+2348051234567')?.name, 'Glo Nigeria');
  assert.equal(resolveCarrierFromPhone('+2348091234567')?.name, '9mobile');
  assert.equal(resolveCarrierFromPhone('+233241234567')?.name, 'MTN Ghana');
  assert.equal(resolveCarrierFromPhone('+254722123456')?.name, 'Safaricom Kenya');
  assert.equal(resolveCarrierFromPhone('+447911123456'), null);
});

test('expanded Nigerian states, shared map pins, carrier display, and verdict right under username', () => {
  const ng = { name: 'Nigeria', dialCode: '+234', flag: '🇳🇬' };

  const pinLoc = extractProfileLocationClues({
    sharedPinDetails: ['Shop 12 Bodija Market, Ibadan'],
    mutualGroupNames: ['Lagos Deals'],
    country: ng,
  });
  assert.equal(pinLoc.label, 'Ibadan (UI)');
  assert.equal(pinLoc.source, 'shared_pin');
  assert.equal(pinLoc.confidence, 'High');

  assert.equal(
    extractProfileLocationClues({ bio: 'Based in Maiduguri, Borno State', country: ng }).label,
    'Maiduguri, Borno State'
  );
  assert.equal(
    extractProfileLocationClues({ bio: 'Campus rep UNIZIK Awka', country: ng }).label,
    'Awka, Anambra State'
  );
  assert.equal(
    extractProfileLocationClues({ bio: 'Delivery around Wuse, Abuja', country: ng }).label,
    'Abuja (Wuse)'
  );

  const carrier = resolveCarrierFromPhone('+2348031234567');
  const cardInput = {
    displayName: 'Amina Yusuf',
    savedName: 'Amina Abuja',
    tag: '@2348031234567',
    phoneReadable: '+2348031234567',
    country: ng,
    carrier,
    localTimeHint: { tzLabel: 'WAT', localTime: '2:15 PM' },
    isBusiness: true,
    businessCategory: 'Fashion',
    businessDescription: 'Modest wear & fabrics',
    businessAddress: 'Wuse 2, Abuja',
    bio: 'Order via DM',
    bioSetAt: '12/15/2026',
    isGroup: true,
    roleText: 'Group Admin',
    showAdminModeration: true,
    warnCount: 0,
    warnLimit: 3,
    muteLabel: 'Not muted',
    mutualGroupsCount: 3,
    mutualGroups: [{ subject: 'Abuja Fashion Hub', role: 'Admin' as const }],
    locationEstimate: pinLoc,
    personaHint: 'Business / Fashion',
    usingFallbackAvatar: false,
    assessment: {
      source: 'ai' as const,
      malePercent: 6,
      femalePercent: 94,
      winner: 'female' as const,
      confidence: 'High' as const,
      checkedSignals: ['Photo', 'Name', 'Dial Code (+234)', 'Carrier Prefix', 'Bio', 'Business'],
      photoMatch: 'match' as const,
      summary: 'Strong female Hausa name and photo align.',
      personaHint: 'Business / Fashion',
      likelyLocation: 'Abuja (Wuse)',
      locationConfidence: 'High' as const,
      locationBasis: 'Public WhatsApp Business address',
      deepSummary: 'Amina runs a fashion shop in Wuse, Abuja.',
    },
  };

  const card = formatProfileCard(cardInput);
  const verdictIdx = card.indexOf('*Female* ✅');
  const identityIdx = card.indexOf('▸ *IDENTITY*');
  assert.ok(verdictIdx > 0 && identityIdx > 0, 'verdict and identity headers must be present');
  assert.ok(verdictIdx < identityIdx, 'Male/Female verdict must appear right under the username BEFORE IDENTITY');
  assert.match(card, /\*Network:\* \*MTN Nigeria\*/);
  assert.match(card, /\.profilereport/);
  assert.ok(card.length <= 1000, `Expected profile card <= 1000 chars, got ${card.length}`);

  const full = formatFullProfileReportMessage(cardInput);
  const fullVerdictIdx = full.indexOf('*Female* ✅');
  const fullIdentityIdx = full.indexOf('▸ *IDENTITY*');
  assert.ok(fullVerdictIdx > 0 && fullVerdictIdx < fullIdentityIdx, 'full report verdict must appear right under banner');
  assert.match(full, /\*Network:\* \*MTN Nigeria\*/);
  assert.doesNotMatch(full, /porting possible/i);
});

test('parseExtendedCommand and buildProfileGroupBatches support A-Z global numbering and invite links', () => {
  assert.deepEqual(parseExtendedCommand('.profile group'), { kind: 'profile_groups' });
  assert.deepEqual(parseExtendedCommand('.profile groups'), { kind: 'profile_groups' });
  assert.deepEqual(parseExtendedCommand('.profile group @2348012345678'), { kind: 'profile_groups' });
  assert.deepEqual(parseExtendedCommand('.profile group 1'), { kind: 'profile_group_item', index: 1 });
  assert.deepEqual(parseExtendedCommand('.profile group 205'), { kind: 'profile_group_item', index: 205 });
  assert.deepEqual(parseExtendedCommand('.profile group 4 full'), {
    kind: 'profile_group_item',
    index: 4,
    full: true,
  });

  // 450 groups + 1 duplicate JID -> 450 unique, sorted A-Z, split 1-200, 201-400, 401-450
  const groups = Array.from({ length: 450 }, (_, i) => ({
    groupJid: `${1000 + i}@g.us`,
    subject: `Group ${String(450 - i).padStart(3, '0')}`,
    role: (i === 0 ? 'Admin' : 'Member') as 'Owner' | 'Admin' | 'Member',
  }));
  groups.push({ groupJid: '1000@g.us', subject: 'Duplicate Should Skip', role: 'Owner' });

  const batches = buildProfileGroupBatches({ targetLabel: 'Tunde', groups });
  assert.equal(batches.length, 3);
  assert.equal(batches[0].startNumber, 1);
  assert.equal(batches[0].endNumber, 200);
  assert.equal(batches[1].startNumber, 201);
  assert.equal(batches[1].endNumber, 400);
  assert.equal(batches[2].startNumber, 401);
  assert.equal(batches[2].endNumber, 450);

  // Names only (no role suffix inside batch lines)
  assert.match(batches[0].text, /^1\. Group 001$/m);
  assert.match(batches[1].text, /^201\. Group 201$/m);
  assert.match(batches[2].text, /^450\. Group 450$/m);
  assert.doesNotMatch(batches[0].text, /\(Admin\)|\(Owner\)|\(Member\)/);
  assert.match(batches[0].text, /Batch 1\/3 \(1–200 of 450\)/);
  assert.match(batches[1].text, /Batch 2\/3 \(201–400 of 450\)/);
  assert.match(batches[2].text, /Batch 3\/3 \(401–450 of 450\)/);

  // Fresh lookup for another user always resets at #1
  const friendBatches = buildProfileGroupBatches({
    targetLabel: 'Ada',
    groups: [
      { groupJid: '2@g.us', subject: 'Zebra Club', role: 'Member' },
      { groupJid: '1@g.us', subject: 'Alpha Circle', role: 'Admin' },
    ],
  });
  assert.equal(friendBatches.length, 1);
  assert.equal(friendBatches[0].items[0].number, 1);
  assert.equal(friendBatches[0].items[0].subject, 'Alpha Circle');
  assert.equal(friendBatches[0].items[1].number, 2);
  assert.equal(friendBatches[0].items[1].subject, 'Zebra Club');

  const cardWithLink = formatGroupInfoCard({
    subject: 'Alpha Circle',
    id: '1@g.us',
    createdDate: '1/1/2025',
    age: '1y',
    totalMembers: 20,
    adminCount: 2,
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
    communityLabel: 'Linked to a WhatsApp Community',
    inviteLink: 'https://chat.whatsapp.com/ABC123XYZ',
  });
  assert.match(cardWithLink, /Link: https:\/\/chat\.whatsapp\.com\/ABC123XYZ/);
  assert.match(cardWithLink, /Community: \*Linked to a WhatsApp Community\*/);

  const cardRestricted = formatGroupInfoCard({
    subject: 'Private Circle',
    id: '2@g.us',
    createdDate: '1/1/2025',
    age: '1y',
    totalMembers: 10,
    adminCount: 1,
    adminTags: ['@234801'],
    extraAdminsCount: 0,
    formerAdminTags: [],
    messagingAdminsOnly: true,
    editInfoAdminsOnly: true,
    joinApproval: true,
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
    inviteLinkUnavailable: true,
  });
  assert.match(cardRestricted, /Link: _Restricted by group settings_/);
});

