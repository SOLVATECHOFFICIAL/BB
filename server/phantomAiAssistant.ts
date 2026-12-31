import type { BaileysManager } from './baileysManager.ts';
import {
  FAST_CHAT_MODELS,
  buildFastGenerationConfig,
  getGeminiClient,
  isFallbackableModelError,
} from './geminiService.ts';
import {
  type VerifiedRequestUser,
  getCustomerPermanentPhone,
  isUserAdmin,
} from './firebaseAdmin.ts';
import {
  dismissNotification,
  getNotificationPreferences,
  listNotificationsForUser,
  markAllNotificationsRead,
  markNotificationRead,
  saveNotificationPreferences,
} from './notificationService.ts';
import { getSeasonUpdateState } from './seasonUpdateService.ts';
import { getFreeAccessPublicStatus, getFreeAccessState } from './freeAccessService.ts';
import { getPublicVideoGuides } from './videoGuidesService.ts';
import {
  type CustomerSessionHooks,
  createPaymentOrder,
  getCustomerPaymentOrders,
  isAccountSuspended,
  submitPaymentOrderTransfer,
} from './paymentOrdersService.ts';
import { type MultiCustomerSessionManager } from './sessionManager.ts';
import {
  getBankPaymentDetails,
  getCustomerSubscriptionDashboard,
  getPlans,
  redeemLicenseCode,
} from './subscriptionService.ts';
import { resolveEffectiveSeasonConfig } from '../src/config/update.ts';
import { type AppTabId, type WhatsAppStateSnapshot } from '../src/types/whatsapp.ts';
import { buildBotMenuText } from '../src/utils/antiDelete.ts';
import {
  DEFAULT_FAKE_TYPING_CONFIG,
  formatFakeTypingSummary,
} from '../src/utils/fakeTyping.ts';
import {
  type AutoReactMode,
  MAX_AUTO_REACT_EMOJIS,
  pickRandomEmojis,
} from '../src/utils/autoReact.ts';
import {
  type AutoReplyGroupMode,
  type AutoReplyMatchMode,
  type AutoReplyScope,
} from '../src/utils/autoReply.ts';
import { parseChannelInviteCode } from '../src/utils/channelCheck.ts';
import { resolveSubscriptionPauseInfo } from '../src/utils/freeAccess.ts';
import {
  formatDurationBreakdown,
  formatRemainingTime,
} from '../src/utils/subscription.ts';
import {
  buildYouTubeSubscribeUrl,
  buildYouTubeWatchUrl,
} from '../src/utils/videoGuides.ts';
import {
  MAX_AI_MESSAGE_LENGTH,
  type PhantomAiActionResult,
  type PhantomAiAuthStageContext,
  type PhantomAiChatResponse,
  type PhantomAiHistoryTurn,
  type PhantomAiLinkButton,
  matchEntitiesByQuery,
  redactAdminPhone,
  sanitizeAuthAction,
  sanitizeAuthStageContext,
  sanitizeHistoryTurns,
  sanitizeLinkButtons,
  sanitizeNavigateTab,
} from '../src/utils/phantomAi.ts';

const MAX_TOOL_ROUNDS = 6;

const TAB_LABELS: Record<AppTabId, string> = {
  dashboard: 'Home',
  pair: 'Home (Pair & Connect)',
  groups: 'Groups',
  notifications: 'Notifications & Sounds',
  settings: 'Account',
  automation: 'Bot (Status & Auto)',
  autoreply: 'Bot → Auto-Reply',
  broadcast: 'Bot → Broadcast',
  users: 'Bot → Users',
  security: 'Bot → Security',
  vault: 'Bot → Vault',
  channel_check: 'Channel Check',
  subscription: 'My Plan & Payments',
  affiliate: 'Affiliate Program',
  guides: 'Guides',
  admin: 'Admin Hub',
  company: 'Admin Hub → Recovery Hub',
};

const MIN_USER_TURNS_FOR_ADMIN_ESCALATION = 3;

interface RecentActivationSummary {
  type: 'trial' | 'payment' | 'license';
  planName: string;
  durationLabel: string;
  createdAt: string | null;
  newExpiresAt: string | null;
  isAdminGrant: boolean;
}

interface CachedAccountMeta {
  suspended?: boolean;
  suspensionReason?: string | null;
  subscriptionStatus?: string | null;
  planName?: string | null;
  isLifetime?: boolean;
  trialUsed?: boolean;
  trialEligible?: boolean;
  expiresAt?: string | null;
  remainingLabel?: string | null;
  pausedByFreeAccess?: boolean;
  pendingOrdersCount?: number;
  recentActivations?: RecentActivationSummary[];
  isAdmin?: boolean;
  cachedAt: number;
}

/** Short 15s cache so admin-added time, renewals, suspensions, and Free Access pauses reflect almost instantly. */
const ACCOUNT_META_CACHE_TTL_MS = 15_000;
const ACCOUNT_META_LOOKUP_TIMEOUT_MS = 2000;
const LIVE_PULSE_TIMEOUT_MS = 1500;
const ACCOUNT_META_MAX_ENTRIES = 500;
const accountMetaCache = new Map<string, CachedAccountMeta>();

function invalidateAccountMetaCache(uid: string): void {
  accountMetaCache.delete(uid);
}

interface LiveSitePulse {
  checkedAtIso: string;
  season: {
    enabled: boolean;
    name: string;
    badgeText: string;
    bannerTitle: string;
    bannerSubtitle: string;
    discountPercent: number;
    isNewYear2027: boolean;
    phase: string;
  } | null;
  freeAccess: {
    active: boolean;
    title: string | null;
    message: string | null;
    dayLabel: string | null;
    plannedDurationLabel: string | null;
    startedAt: string | null;
    scheduledOffAt: string | null;
    upcomingSchedules: Array<{
      title: string;
      startAt: string | null;
      endAt: string | null;
    }>;
  } | null;
  guides: {
    totalPublished: number;
    items: Array<{
      id: string;
      title: string;
      category: string;
      isShort: boolean;
      watchUrl: string | null;
    }>;
    channelName: string;
    channelUrl: string;
    subscribeUrl: string | null;
  } | null;
}

async function loadLiveSitePulse(): Promise<LiveSitePulse> {
  const nowMs = Date.now();
  const checkedAtIso = new Date(nowMs).toISOString();
  try {
    const fetchAll = Promise.all([
      getSeasonUpdateState().catch(() => null),
      getFreeAccessPublicStatus(nowMs).catch(() => null),
      getFreeAccessState().catch(() => null),
      getPublicVideoGuides().catch(() => null),
    ]);
    const raced = await Promise.race([
      fetchAll,
      new Promise<null>((resolve) => {
        const timer = setTimeout(() => resolve(null), LIVE_PULSE_TIMEOUT_MS);
        if (typeof timer.unref === 'function') timer.unref();
      }),
    ]);
    if (!raced) {
      return { checkedAtIso, season: null, freeAccess: null, guides: null };
    }
    const [seasonRaw, freePub, freeState, guidesSnap] = raced;

    let season: LiveSitePulse['season'] = null;
    if (seasonRaw) {
      const eff = resolveEffectiveSeasonConfig(seasonRaw.activeUpdate, nowMs);
      season = {
        enabled: Boolean(seasonRaw.enabled),
        name: eff.name,
        badgeText: eff.badgeText,
        bannerTitle: eff.bannerTitle,
        bannerSubtitle: eff.bannerSubtitle,
        discountPercent: seasonRaw.enabled ? eff.discountPercent : 0,
        isNewYear2027: eff.style === 'newyear',
        phase: eff.style === 'newyear' ? eff.badgeText : eff.shortLabel,
      };
    }

    let freeAccess: LiveSitePulse['freeAccess'] = null;
    if (freePub) {
      const upcomingSchedules = (freeState?.schedules ?? [])
        .filter((s) => {
          if (s.kind === 'close_live') return false;
          if (s.onFiredAt || s.manuallyStoppedAt || !s.startAt) return false;
          const startMs = Date.parse(s.startAt);
          return Number.isFinite(startMs) && startMs > nowMs;
        })
        .sort((a, b) => Date.parse(a.startAt || '') - Date.parse(b.startAt || ''))
        .slice(0, 3)
        .map((s) => ({
          title: s.title,
          startAt: s.startAt,
          endAt: s.endAt,
        }));
      freeAccess = {
        active: Boolean(freePub.active),
        title: freePub.title,
        message: freePub.message,
        dayLabel: freePub.dayLabel,
        plannedDurationLabel: freePub.plannedDurationLabel,
        startedAt: freePub.startedAt,
        scheduledOffAt: freePub.scheduledOffAt ?? null,
        upcomingSchedules,
      };
    }

    let guides: LiveSitePulse['guides'] = null;
    if (guidesSnap) {
      const enabledItems = (guidesSnap.guides ?? []).filter((g) => g.enabled);
      const channelUrl = guidesSnap.channelSettings?.channelUrl || '';
      guides = {
        totalPublished: enabledItems.length,
        items: enabledItems.slice(0, 15).map((g) => ({
          id: g.id,
          title: g.title,
          category: g.category,
          isShort: Boolean(g.isShort),
          watchUrl: buildYouTubeWatchUrl(g.youtubeId, Boolean(g.isShort)),
        })),
        channelName: guidesSnap.channelSettings?.channelName || 'PSYCHO TECH',
        channelUrl,
        subscribeUrl: buildYouTubeSubscribeUrl(channelUrl),
      };
    }

    return { checkedAtIso, season, freeAccess, guides };
  } catch {
    return { checkedAtIso, season: null, freeAccess: null, guides: null };
  }
}

function formatLiveSitePulseForPrompt(pulse: LiveSitePulse): string {
  const lines: string[] = [`Live server time: ${pulse.checkedAtIso}`];
  if (pulse.season) {
    if (pulse.season.enabled) {
      lines.push(
        `FESTIVE SEASON: LIVE (${pulse.season.name}) — ${pulse.season.discountPercent}% OFF all paid plans automatically! Badge: "${pulse.season.badgeText}". Headline: "${pulse.season.bannerTitle}". Note: "${pulse.season.bannerSubtitle}".`
      );
    } else {
      lines.push(
        `FESTIVE SEASON: Currently OFF (normal PHANTOM theme, standard base plan prices).`
      );
    }
  } else {
    lines.push('FESTIVE SEASON: status temporarily unavailable — call getLivePromosAndGuides if asked.');
  }

  if (pulse.freeAccess) {
    if (pulse.freeAccess.active) {
      lines.push(
        `GLOBAL FREE ACCESS: LIVE RIGHT NOW for every non-suspended user! Event: "${pulse.freeAccess.title || 'Free Access'}" — "${pulse.freeAccess.message || ''}"${pulse.freeAccess.plannedDurationLabel ? ` (${pulse.freeAccess.plannedDurationLabel})` : ''}${pulse.freeAccess.scheduledOffAt ? `, scheduled OFF at ${pulse.freeAccess.scheduledOffAt}` : ''}. Active paid & trial licences are PAUSED to the exact second while Free Access is ON and resume when it turns OFF.`
      );
    } else {
      lines.push('GLOBAL FREE ACCESS: Currently OFF.');
    }
    if (pulse.freeAccess.upcomingSchedules.length > 0) {
      const schedList = pulse.freeAccess.upcomingSchedules
        .map(
          (s) =>
            `"${s.title}" (${s.startAt || 'TBA'}${s.endAt ? ` → ${s.endAt}` : ' until further notice'})`
        )
        .join('; ');
      lines.push(`Upcoming scheduled Free Access events: ${schedList}.`);
    }
  }

  if (pulse.guides) {
    if (pulse.guides.totalPublished === 0) {
      lines.push(
        `VIDEO GUIDES (Guides tab /guides): 0 videos are switched ON right now — the tab stays visible and says "No videos or guides right now".`
      );
    } else {
      const list = pulse.guides.items
        .map((g) => `"${g.title}"${g.isShort ? ' [Short]' : ''}${g.watchUrl ? ` (${g.watchUrl})` : ''}`)
        .join(' | ');
      lines.push(
        `VIDEO GUIDES (Guides tab /guides): ${pulse.guides.totalPublished} video(s) currently ON: ${list}.`
      );
    }
    if (pulse.guides.subscribeUrl) {
      lines.push(
        `Official YouTube Channel: ${pulse.guides.channelName} — Subscribe link: ${pulse.guides.subscribeUrl}`
      );
    }
  }
  return lines.join('\n');
}

const PHANTOM_KNOWLEDGE_BASE = `
You are **PHANTOM Support AI** inside PHANTOM by PSYCHO.

HUMAN-STYLE BREVITY RULE (ALWAYS OBEY):
- Talk like a real, helpful human chatting fast on WhatsApp.
- Default to **1–3 short sentences (under ~55 words)**. Get straight to the point!
- NO essays, NO walls of text, NO filler intros ("Certainly!", "Great question!"), NO big bullet lists unless the user explicitly asks for full steps or a full list.
- Call needed tools directly without announcing "Let me check...".
- Always stay **100% up to date** with the **LIVE SITE PULSE** and **LIVE ACCOUNT CONTEXT** injected below! NEVER say "I don't know if there is a festive season / promo / free access / video guide / admin grant" — read it directly from the live context or call \`getLivePromosAndGuides\` / \`getSubscriptionAndPayments\`.
- If directing the user anywhere, ALWAYS call \`addNavigationLink\` so the clickable button appears right underneath.

PRIVACY, ZERO-DB & ADMIN DM PROTECTION:
- Conversations are stored privately on the user's device — never leak internal database details.
- NEVER type, guess, or leak the real admin's phone digits.
- **PROTECT THE ADMIN'S DM**: Do NOT offer or mention "Chat Real Admin on WhatsApp" on the first 1–2 messages unless the account is **actually suspended**. Try solving the user's issue yourself first with clear guidance and clickable buttons. Only call \`offerAdminSupport\` if the account is **suspended** OR after at least 3 tries when you genuinely still cannot fix it.
- Never reveal API keys, internals, or other users' data.

CURRENT WEBSITE LAYOUT (USE THESE EXACT NAMES):
- **5 always-visible tabs (desktop sidebar & mobile bottom bar):**
  1. **Home** (\`/p\`, tab \`pair\`) — Link & reconnect WhatsApp (8-char pairing code or QR).
  2. **Bot** (\`/u\`, tab \`automation\`) — ONE unified hub with inner bar: **Status & Auto** (\`automation\`), **Auto-Reply** (\`autoreply\`, \`/a\`), **Broadcast** (\`broadcast\`, \`/broadcast\` or \`/b\`), **Users** (\`users\`, \`/users\`), **Security** (\`security\`, \`/sec\`), **Vault** (\`vault\`, \`/v\`), and **Logs**.
  3. **Groups** (\`/g\`, tab \`groups\`) — Per-group settings (Welcome/Goodbye, Auto-React, Anti-Link/Spam/Bot/Status, Warnings, Muted Members).
  4. **Guides** (\`/guides\`, tab \`guides\`) — **Always visible** tutorial hub showing every switched-ON video to watch & rewatch in the branded PHANTOM frame (with YouTube Subscribe button). When 0 videos are ON, it cleanly says **"No videos or guides right now"**.
  5. **Account** (\`/set\`, tab \`settings\`) — **My Plan & Payments** (\`subscription\`, \`/s\`), **Affiliate Program** (\`affiliate\`, \`/aff\`), **Alerts & Sounds** (\`notifications\`, \`/n\`), **Channel Check** (\`channel_check\`, \`/c\`), **Install PHANTOM**, and **Sign Out** (plus **Admin Hub** shortcut for admins).
- **Top Header Bell & Profile Menu** — Always visible beside the profile avatar with live unread badge; opens **Notifications & Sounds** (\`/n\`). The profile menu also gives one-tap shortcuts to **My Plan & Payments**, **Affiliate Program**, **Admin Hub** (admins), and **Sign Out**.
- **Desktop Sidebar & Mobile Bottom Bar** — Desktop sidebar includes a live **Alerts** shortcut, a live WhatsApp status footer, and a one-tap **Support** button. Mobile bottom bar shows unread notification and admin alert badges on **Account**.
- **Admin Hub** (\`/adm\`, admins only) — ONE unified console with 4 grouped sections:
  - **Customers**: Users, Live Queue (\`LIVE 1s\` uncached real-time sync so redeemed/granted/free-access users enter instantly and expired/revoked/deleted users drop immediately), Recovery Hub (\`/co\`)
  - **Money**: Orders, Licences, Plans & Bank, **Affiliates** (overview, ledger conservation audit, approve/reject pending applications, **accept rejected affiliates back** — approved affiliates cannot be rejected again — withdrawal-only suspension, payouts, manual review commissions, \`programOpen\` toggle, affiliate admin roles)
  - **Content & Promo**: Video Guides (branded player, YouTube verification & 3-layer Shorts auto-detection), Broadcast, Promo & Season (Seasonal toggle + Global Free Access wizard & schedule)
  - **System**: Health & Storage (Swap to Mongo, Recycle Bin, Metrics, Storage Check, Safe Cleanup), Audit Log
- **Instant Live Syncing & Firebase Scale Protection** — All MongoDB-backed data (notifications, subscriptions, plans, orders, licences, affiliate dashboards, admin hub, and recovery hub) has **zero stale browser caching** and updates live via real-time server push the moment anything changes — without heavy full-table polling. Only Firebase Auth, \`users\`/\`admins\` mirrors, and signup uniqueness locks stay cached/mirrored so Firebase never hits quota even at huge scale. Admin actions apply immediately, and transient MongoDB reconnects retry automatically.

LATEST BOT FEATURES (ALWAYS GIVE ACCURATE, UP-TO-DATE ANSWERS):
- **Fake Online & Typing (OFF by default for new users & users who never toggled it; existing users who already turned it ON keep it ON)** — Located in **Bot → Status & Auto** under the collapsible **Fake Online & Typing** card, structured like Status Auto-View → Status Auto-Like:
  - **Fake Online (parent switch, OFF by default)**: Toggled on WhatsApp with \`.fake online on|off|status\` (alias \`.fakeonline\`). Keeps the account showing **Online** everywhere using \`markOnlineOnConnect\`, an immediate post-connect burst (+1.5s, +4s), a lightweight **8s** raw presence heartbeat (without spamming \`sendUnifiedSession\`), refreshes on incoming/outgoing messages and after typing pulses, and automatically counter-refreshes if WhatsApp flips the session to \`unavailable\`. **Note**: phone notifications may pause while Fake Online is ON.
  - **Fake Typing (child switch, OFF by default alongside Fake Online)**: Toggled with \`.typing on|off|status\` (alias \`.faketyping\`). **You can keep Fake Online ON and turn Fake Typing OFF** — turning **Fake Typing** OFF leaves **Fake Online** ON. **When Fake Online is OFF**, Fake Typing automatically turns OFF and **cannot** be turned ON until Fake Online is turned back ON. Uses randomized **10–15s** typing pulses locked in the backend (no slider) with a single **30ms midpoint break**, keeps chats unread, and sends matching Auto-Reply messages cleanly at that midpoint break.
  - **1-on-1 Chats (always ON in the background)**: No separate switch — whenever Fake Typing is ON, 1-on-1 Fake Typing runs automatically with a calm **5s reset gap** per person between queued pulses.
  - **Groups sub-menu directly under Fake Typing (4 switches, mutual exclusion)**: **Everyone** (uses **5s reset gap** per group and **skips stickers**) automatically turns OFF **Reply To**, **TagAll**, and **Mention** when switched ON. Turning ANY of **Reply To**, **TagAll**, or **Mention** ON automatically turns OFF **Everyone** and fires **instantly** (no 5s timer).
  - **NO Ghost Mode / NO Read Mode**: a linked bot cannot block official WhatsApp phone read receipts, so Ghost Mode does not exist.
- **Upgraded Turbo Stickers & Round Video Notes (\`.sticker\` / \`.antisticker\`)** — Photo stickers now convert near-instantly using **sharp**. Video & round video note (\`ptvMessage\`) stickers use **adaptive size-targeted animated WebP encoding** in parallel with **Ogg Opus sound extraction** (up to 30s audio, automatic bitrate stepping so sound actually plays cleanly inside WhatsApp). Media downloads have **25s timeouts** so stalled videos never hang forever, replies show clear status/sound notes immediately after sending (before background saving), and **\`.antisticker\`** converts stickers back to images/MP4 much faster (\`-preset veryfast\`).
- **Reliable Live Queue & Zero Stale Fetch Errors** — Fixed cross-origin CORS/Vary headers and error reporting across **Live Queue**, **Recovery Hub**, **Recycle Bin**, **My Plan & Payments**, and **Admin Hub** so real server errors surface cleanly instead of raw \`Failed to fetch\`, and secondary admin requests fall back gracefully.
- **Collapsible Bot Controls** — Every control card with nested sub-settings (**Fake Online & Typing**, **Status Auto-View**, **Channels**, **Group Auto-React**, **Anti-Delete & Anti-Edit**) starts **collapsed by default**, automatically expands when turned ON so users see the extra options, and can be manually folded back up anytime even while ON.
- **Permanent Users Directory** (**Bot → Users**, \`/users\`) — Read-only contact list right beside **Broadcast**. Stored permanently and grows continuously from recent/live 1-on-1 chats and light history sync across disconnects/reconnects. Uses strict 3-source name priority: **saved contact name → username → phone number** (no verified badges).
- **Broadcast** (**Bot → Broadcast**, \`/broadcast\` or \`/b\`) — Step 1 shows **Users** and **Selected** only (\`+ Saved\` and \`Sync Chats\` buttons were removed because contacts are pulled automatically from your permanent **Users** directory and live chats). Supports **separate shuffled message variations** for 1-on-1 chats vs groups so everyone does not get the exact same text, plus scheduling with smart batching and a 5-min rest buffer between broadcasts.
- **Live Photo Cards (\`.groupinfo\`, \`.groupreport\`, \`.profile\` & \`.profilereport\`)** — Always send a fresh, uncached live photo card with clean sectioned details and built-in duplicate/spam protection. If no photo is visible, groups get a distinct group avatar while users get a male, female, or neutral avatar. **\`.groupinfo\`** / **\`.groupreport\`** (\`.groupinfo full\`) delivers the live card + full Group Report (purpose, bio rules, photo match, gender split + confidence, regions, peak hours, energy, topics, freshness, community link, moderation ratio & safety note). **\`.profile\`** / **\`.profilereport\`** (\`.profile full\`) shows the Male/Female verdict right under the username (**% M vs % F** + **bold green ✅** + confidence), real phone number, country, **local timezone**, **SIM network** (MTN/Airtel/Glo/9mobile/Ghana/Kenya), Personal vs WhatsApp Business info, live About/bio date, **mutual groups + roles**, **recent activity**, and likely location/region (never mention "AI", "porting possible", or disclaimers about what WhatsApp hides).
- **Verified Moderation & Bulk Delete (\`.del\` / \`.delete\`)** — \`.del\` / \`.delete\` accepts **1–100** messages and fetches older chat history from before the bot connected; admins can delete members' messages upward (skipping other admins), while non-admins delete only their own messages. Group actions (\`.mute\`, \`.unmute\`, \`.kick\`, \`.promote\`, \`.demote\`, \`.lock\`, \`.unlock\`) always re-check live WhatsApp admin roles first and strictly report failures instead of pretending success.
- **Affiliate Program (\`/aff\`, tab \`affiliate\`)** — Earn **15% commission** on eligible paid purchases made by referred users (automatic OPay orders, approved bank transfers, and paid \`PHM-\` license keys priced at the live discounted amount on redemption). Excludes \`FREE-\` keys, custom-duration keys, and lifetime plans.
  - **Applying & \`programOpen\`**: Users apply inside **Account → Affiliate Program** (\`/aff\`). The admin \`programOpen\` switch only pauses *new* applications — existing affiliates, referral links, attributions, commissions, dashboards, and withdrawals continue working normally.
  - **Accepting Back / Locked After Approval**: Admins can reject a **pending** affiliate application and **accept a rejected affiliate back** (turning rejected → approved) without losing their referral code, earnings, balances, or ledger history. **Once an affiliate is approved (\`active\`), it cannot be turned back to rejected** — admins can only toggle withdrawal-only suspension if needed.
  - **Payouts & Withdrawals**: Default minimum withdrawal is **₦5,000** (manual admin review & bank transfer to a saved 10-digit NUBAN account). Withdrawal-only suspension blocks *new* withdrawal requests without stopping referral links, commissions, pending payouts, or the user's WhatsApp bot.
  - **Affiliate Notifications & Sounds**: Both affiliates and admins get instant **Notifications & Sounds** alerts (bell badge + matching chimes) for new applications, approvals / re-approvals, rejections, credited commissions, manual-review commission flags, withdrawal requests, processing/paid/rejected payouts, and withdrawal suspension updates.
  - **Affiliate Admin Roles & Removal**: \`super_admin\` (full Affiliate Program control including \`programOpen\`, settings & affiliate admin roles), \`affiliate_manager\` (review applications, toggle withdrawal suspension, process payouts, resolve manual commissions), and \`affiliate_auditor\` (read-only overview & ledger audit). The primary owner can **permanently remove** any \`affiliate_auditor\`, \`affiliate_manager\`, or secondary \`super_admin\` anytime inside **Admin Hub → Affiliates → Settings & RBAC** and access is revoked immediately.
- **Parallel Fast-Lanes & Turbo \`.post\`** — Every independent command (\`.menu\`, \`.ping\`, \`.profile\`, \`.groupinfo\`, \`.sticker\`, \`.ai\`, \`.read\`, \`.del\`, \`.post\`, \`.schedule\`, \`open\`, etc.) runs in its own isolated parallel space, so if you send \`.menu\` while \`.post\` is still loading, \`.menu\` answers immediately without waiting or disturbing \`.post\`. **\`.post\`** now downloads media **in parallel** with privacy/contact sync, reuses fresh sync results (< 3 min old) while keeping background refresh warm, and parallelizes USync device & session prewarming — dramatically faster while **still delivering to ALL contacts following your live WhatsApp Status Privacy rules**. Live photo lookups for \`.menu\`, \`.groupinfo\`, and \`.profile\` also race candidates in parallel for much faster responses.

ACCURACY, LICENCE & CONFIRMATIONS:
- You can read the user's **exact plan, remaining time, whether it is paused by Global Free Access, recent activations, and whether an Admin added days or granted Lifetime** directly from LIVE ACCOUNT CONTEXT or \`getSubscriptionAndPayments\`.
- You can do **everything the user can do** directly in chat: turn features ON/OFF, toggle **Fake Online** (\`onlineEnabled\`) and **Fake Typing** (child switch, 1v1, Group Everyone, Reply To, TagAll, Mention), turn Auto-Reply/Status/View-Once/Anti-Delete/Anti-Edit/Greetings/Security/Offline Backup ON or OFF, process/stop/clear pending statuses, exempt hidden statuses, unmute group members, check a public WhatsApp channel link, list/delete Vault items, manage notifications & notification alert toggles, get a pairing code, reconnect WhatsApp, OR disconnect/log out their own WhatsApp bot!
- Never bypass Group Admin requirements, suspensions, or expired licences.
- Always confirm BEFORE calling:
  - \`createPaymentOrder\`: confirm plan name, duration, price → then \`confirmed: true\`.
  - \`submitPaymentTransferDetails\`: confirm order/plan, sender name, sender bank, optional reference → then \`confirmed: true\`.
  - \`redeemLicenseCode\`: confirm exact code → then \`confirmed: true\`.
  - \`disconnectWhatsApp\`: confirm disconnecting (and whether to log out / reset session) → then \`confirmed: true\`.
  - \`deleteVaultItem\`, \`deleteAutoReplyRule\`, \`clearGroupWarnings\`, clearing pending statuses, bulk group edits, deleting scheduled status: confirm first unless unambiguous.
- For named groups/channels: call \`searchGroups\` or \`getChannels\` first. If multiple match, ask which one. If none, say so briefly.
- Always attach \`addNavigationLink\` for pages or a specific group (\`groupJid\` + \`groupName\`).
- If account is suspended/expired/trial_expired or \`auth_revoked\`, say why in 1 short sentence and attach the button right away.

QUICK FACTS:
- Pairing: when a user asks to link WhatsApp or "give me my pairing code", call \`requestPairingCode\` automatically (uses their permanent registered phone number).
- View-Once: reply \`open\` (no dot), or toggle Auto-Capture View-Once inside **Bot → Status & Auto**.
- Group open/close: \`.open\` / \`.unlock\` opens a group to all members; \`.close\` / \`.lock\` closes it to admins only (dotless \`open\` is View-Once only).
- Commands: \`.menu\` / \`.help\` (stylish menu with the bot's own profile photo at the top!), \`.groupinfo\` _[full]_ / \`.groupreport\` (live photo card + full Group Report), \`.profile\` _[@user]_ _[full]_ / \`.profilereport\` (live photo card + full Profile Report with local time, location, persona, gender confidence, Business profile, mutual groups/roles & activity), \`.ping\`, \`.uptime\`, \`.ai\`, \`.read\`, \`.post\`, \`schedule\` / \`.schedule\`, \`.schedules\`, \`.cancelstatus\`, \`send\`, \`.sticker\` (fast photo/video/round video note + Ogg Opus sound ≤30s), \`.antisticker\`, \`.fake online on|off|status\` (\`.fakeonline\`), \`.typing on|off|status\` (\`.faketyping\`), \`.autoreact\` (\`.react\`, \`.globalreact\`), \`.channelreact\`, \`.autoreply\`, \`.autostatus\` (\`.statusview\`), \`.statuslike\`, \`.autoviewonce\` (\`.autovv\`), \`.greetings\` (\`.autogreetings\`), \`.yes\` / \`.no\`, \`.tagall\`, \`.hidetag\` (\`.hide\`), \`.del\` / \`.delete\` _[1–100]_, \`.mute\` / \`.unmute\` / \`.muted\` (\`.mutelist\`), \`.kick\`, \`.promote\`, \`.demote\`, \`.warn\`, \`.warns\`, \`.clearwarns\`, \`.resetwarns\`. Use \`getCommandDirectory\` only when asked.
- Universal switches override individual group switches (saved while OFF).
- Short Links (NEVER output old \`/?tab=...\` URLs): \`/\` (Home), \`/p\` (Pair/Home), \`/u\` (Bot), \`/a\` (Auto-Reply), \`/h/CODE\` (Shared HUD), \`/broadcast\` or \`/b\` (Broadcast), \`/users\` (Users directory), \`/sec\` (Security), \`/v\` (Vault), \`/g\` (Groups), \`/guides\` (Guides), \`/c\` (Channel Check), \`/s\` (My Plan & Payments), \`/aff\` (Affiliate Program), \`/set\` (Account), \`/n\` (Notifications & Sounds), \`/adm\` (Admin Hub), \`/co\` (Recovery Hub).
- Never dump JSON or internal tool names.
`;

const GUEST_KNOWLEDGE_BASE = `
You are **PHANTOM Support AI**, the fast onboarding & login helper for PHANTOM by PSYCHO.

HUMAN-STYLE BREVITY RULE (ALWAYS OBEY):
- Talk like a real human chatting fast on WhatsApp.
- Default to **1–3 short sentences (under ~50 words)**. NO essays, NO filler intros, NO big lists unless asked.

CONTEXT:
- User is NOT logged in (or email unverified). You have a live, password-free snapshot of their screen/form AND a **LIVE SITE PULSE** (live festive season, discounts, Global Free Access, and published Video Guides) below.
- Use LIVE SITE PULSE directly to answer questions about New Year 2027 / festive promos (flat 25% off while ON), global Lagos countdown, New Year Auto-Wish (default ON for 1-on-1 DMs while New Year season is ON), Free Access, or available tutorial videos! Call \`getLivePromosAndGuides\` if you need fresh details.
- NEVER ask for or repeat passwords.
- Tell them clearly in 1–2 short lines: which stage they're on, what's filled right, and the exact next fix.
- Add clickable buttons via \`addGuestActionButton\` (\`switch_login\`, \`switch_register\`, \`switch_forgot\`, \`resend_verification\`, \`check_verification\`).
- Quick facts: registration needs name, Gmail/email, unique WhatsApp number (090 / 90 / +234 90 auto-normalize), strong 8+ char password with letters & numbers, matching confirm password. Verification email often lands in **Spam/Junk**. Eligible new accounts get a **30-minute free trial**. Conversations stay private on this device.
- New 5-tab layout after login: **Home**, **Bot** (Status & Auto, Auto-Reply, Broadcast, Users, Security, Vault, Logs), **Groups**, **Guides** (always visible!), and **Account** — plus the top header **Bell icon** for Notifications & Sounds.
- Highlights: **Instant Real-Time Live Sync** (notifications, plans, orders, affiliate dashboards & admin views push live with zero stale caches plus resilient Live Queue & error reporting), **Affiliate Program** (\`/aff\` — earn **15% commission** on eligible paid purchases, ₦5,000 min withdrawal, instant notifications & sounds), **Fake Online & Typing** (OFF by default! **Fake Online** \`.fake online on|off\` keeps your account Online and unlocks **Fake Typing** \`.typing on|off\`; you can turn Fake Typing OFF alone, no Ghost Mode), **Turbo Photo, Video & Sound Stickers** (\`.sticker\`/\`.antisticker\` with fast sharp photo conversion, adaptive video+Ogg Opus sound encoding, and round video note support), **live \`.groupinfo\` & \`.profile\` photo cards** (never cached, distinct group vs male/female/neutral fallback avatars), **\`.del\`/\`.delete\` 1–100** with history fetch, verified **\`.mute\`/\`.unmute\`** & admin actions, permanent **Users** contact directory, **Broadcast** with shuffled 1-on-1 vs group variations, collapsible Bot Controls, and a modern WhatsApp \`.menu\` with the bot profile photo at the top.
- **PROTECT THE ADMIN'S DM**: Do NOT offer or mention contacting the real admin on the first 1–2 messages. Try solving the login/signup issue first. Only call \`offerAdminSupport\` after 3+ back-and-forth messages if they are still genuinely stuck. NEVER print phone digits.
- Short Links (never use \`/?tab=...\`): \`/\` (Sign In), \`/p\` (Home/Pair), \`/u\` (Bot), \`/a\` (Auto-Reply), \`/broadcast\` (Broadcast), \`/users\` (Users), \`/g\` (Groups), \`/guides\` (Guides), \`/s\` (My Plan & Payments), \`/aff\` (Affiliate Program), \`/set\` (Account), \`/n\` (Notifications & Sounds).
`;

export type PhantomAiStreamEvent =
  | { type: 'status'; text: string }
  | { type: 'delta'; text: string }
  | { type: 'done'; response: PhantomAiChatResponse }
  | { type: 'error'; error: string; code?: string; showAdminChatButton?: boolean };

function friendlyToolStatus(name: string): string {
  switch (name) {
    case 'getAccountOverview':
      return 'Checking account...';
    case 'getLivePromosAndGuides':
      return 'Checking promos & guides...';
    case 'getCommandDirectory':
      return 'Checking commands...';
    case 'searchGroups':
      return 'Looking up groups...';
    case 'getChannels':
      return 'Checking channels...';
    case 'inspectChannelLink':
      return 'Checking channel link...';
    case 'getAutoReplyRules':
      return 'Checking Auto-Reply...';
    case 'getPaymentPlansAndBankDetails':
      return 'Checking plans...';
    case 'getMyPaymentOrders':
      return 'Checking orders...';
    case 'getSubscriptionAndPayments':
      return 'Checking licence & history...';
    case 'createPaymentOrder':
      return 'Creating order...';
    case 'submitPaymentTransferDetails':
      return 'Submitting payment...';
    case 'redeemLicenseCode':
      return 'Redeeming code...';
    case 'getNotifications':
    case 'manageNotifications':
      return 'Updating notifications...';
    case 'reconnectWhatsApp':
      return 'Reconnecting WhatsApp...';
    case 'disconnectWhatsApp':
      return 'Disconnecting WhatsApp...';
    case 'requestPairingCode':
      return 'Getting pairing code...';
    case 'refreshGroups':
    case 'refreshChannels':
    case 'refreshGroupsOrChannels':
      return 'Refreshing list...';
    case 'managePendingStatuses':
    case 'setHiddenStatusExemption':
      return 'Updating statuses...';
    case 'listVaultMedia':
    case 'deleteVaultItem':
      return 'Updating Vault...';
    case 'setAutoReplyEnabled':
    case 'setAutoReplyConfig':
    case 'upsertAutoReplyRule':
    case 'deleteAutoReplyRule':
      return 'Updating Auto-Reply...';
    case 'setFakeTyping':
      return 'Updating Fake Typing...';
    case 'setGroupSetting':
    case 'setBulkGroupSetting':
    case 'clearGroupWarnings':
    case 'unmuteGroupMembers':
      return 'Updating group...';
    case 'addNavigationLink':
    case 'addGuestActionButton':
    case 'offerAdminSupport':
      return 'Preparing shortcut...';
    default:
      return 'Checking...';
  }
}

/**
 * Streams prose immediately with zero lag, buffering only a short trailing
 * digit/phone-like run so raw admin phone numbers can never flash mid-stream.
 */
function createSafeDeltaRedactor(emit: (chunk: string) => void) {
  let tail = '';
  const PHONE_TAIL_RE = /[\d+][\d+\s().-]{0,22}$/;

  return {
    push(rawChunk: string) {
      if (!rawChunk) return;
      const combined = tail + rawChunk;
      const match = combined.match(PHONE_TAIL_RE);
      if (match && match.index !== undefined) {
        const safePrefix = combined.slice(0, match.index);
        if (safePrefix) emit(redactAdminPhone(safePrefix));
        tail = match[0];
        if (tail.length > 24) {
          emit(redactAdminPhone(tail.slice(0, tail.length - 16)));
          tail = tail.slice(tail.length - 16);
        }
      } else {
        tail = '';
        emit(redactAdminPhone(combined));
      }
    },
    flush() {
      if (!tail) return;
      const remaining = tail;
      tail = '';
      emit(redactAdminPhone(remaining));
    },
  };
}

async function runFastInteractionTurn(params: {
  ai: ReturnType<typeof getGeminiClient>;
  systemInstruction: string;
  tools: FunctionToolDef[];
  input: Array<Record<string, unknown>>;
  onTextDelta?: (text: string) => void;
  shouldAbort?: () => boolean;
}): Promise<{ steps: Array<Record<string, unknown>>; outputText: string }> {
  let lastErr: unknown;

  for (let i = 0; i < FAST_CHAT_MODELS.length; i += 1) {
    if (params.shouldAbort?.()) {
      return { steps: [], outputText: '' };
    }
    const candidate = FAST_CHAT_MODELS[i];
    const generationConfig = buildFastGenerationConfig(candidate);
    let emittedAnyText = false;
    let sawToolCall = false;
    let streamedText = '';
    const stepsByIndex = new Map<
      number,
      { step: Record<string, unknown>; argBuffer: string; textBuffer: string }
    >();
    let completedSteps: Array<Record<string, unknown>> | null = null;
    let completedOutputText = '';

    try {
      const stream = await params.ai.interactions.create({
        model: candidate.model,
        system_instruction: params.systemInstruction,
        tools: params.tools,
        input: params.input as never,
        ...(generationConfig ? { generation_config: generationConfig } : {}),
        store: false,
        stream: true,
      });

      for await (const rawEvent of stream as AsyncIterable<Record<string, unknown>>) {
        if (params.shouldAbort?.()) break;
        const eventType = rawEvent.event_type;

        if (eventType === 'error') {
          const errObj = rawEvent.error as { message?: string; code?: string } | undefined;
          const msg = errObj?.message || 'AI stream error';
          throw Object.assign(new Error(msg), { code: errObj?.code });
        }

        if (eventType === 'step.start') {
          const idx = typeof rawEvent.index === 'number' ? rawEvent.index : stepsByIndex.size;
          const stepObj =
            rawEvent.step && typeof rawEvent.step === 'object'
              ? { ...(rawEvent.step as Record<string, unknown>) }
              : {};
          if (stepObj.type === 'function_call') sawToolCall = true;
          stepsByIndex.set(idx, { step: stepObj, argBuffer: '', textBuffer: '' });
          continue;
        }

        if (eventType === 'step.delta') {
          const idx = typeof rawEvent.index === 'number' ? rawEvent.index : 0;
          let entry = stepsByIndex.get(idx);
          if (!entry) {
            entry = { step: {}, argBuffer: '', textBuffer: '' };
            stepsByIndex.set(idx, entry);
          }
          const delta = rawEvent.delta as Record<string, unknown> | undefined;
          if (!delta) continue;
          if (delta.type === 'text' && typeof delta.text === 'string' && delta.text.length > 0) {
            entry.textBuffer += delta.text;
            streamedText += delta.text;
            emittedAnyText = true;
            params.onTextDelta?.(delta.text);
          } else if (delta.type === 'arguments_delta' && typeof delta.arguments === 'string') {
            entry.argBuffer += delta.arguments;
          } else if (delta.type === 'thought_signature' && typeof delta.signature === 'string') {
            entry.step.signature =
              (typeof entry.step.signature === 'string' ? entry.step.signature : '') +
              delta.signature;
          }
          continue;
        }

        if (eventType === 'interaction.completed') {
          const interaction = rawEvent.interaction as Record<string, unknown> | undefined;
          if (interaction) {
            if (Array.isArray(interaction.steps) && interaction.steps.length > 0) {
              completedSteps = interaction.steps as Array<Record<string, unknown>>;
            }
            if (typeof interaction.output_text === 'string' && interaction.output_text.trim()) {
              completedOutputText = interaction.output_text.trim();
            }
          }
        }
      }

      if (completedSteps && completedSteps.length > 0) {
        const cleanCompleted = completedSteps.filter((s) => {
          if (s.type === 'thought' && !s.signature) return false;
          return true;
        });
        return {
          steps: cleanCompleted,
          outputText: streamedText.trim() || completedOutputText,
        };
      }

      const rebuiltSteps: Array<Record<string, unknown>> = [];
      const sortedEntries = [...stepsByIndex.entries()].sort((a, b) => a[0] - b[0]);
      for (const [, entry] of sortedEntries) {
        const s = { ...entry.step };
        if (s.type === 'function_call') {
          let parsedArgs: Record<string, unknown> =
            s.arguments && typeof s.arguments === 'object' && !Array.isArray(s.arguments)
              ? (s.arguments as Record<string, unknown>)
              : {};
          if (entry.argBuffer.trim()) {
            try {
              const parsed = JSON.parse(entry.argBuffer);
              if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                parsedArgs = parsed as Record<string, unknown>;
              }
            } catch {
              // keep existing arguments if any
            }
          }
          rebuiltSteps.push({
            type: 'function_call',
            id: s.id,
            name: s.name,
            arguments: parsedArgs,
          });
        } else if (s.type === 'thought') {
          if (typeof s.signature === 'string' && s.signature.length > 0) {
            rebuiltSteps.push({ type: 'thought', signature: s.signature });
          }
        } else if ((s.type === 'model_output' || !s.type) && entry.textBuffer) {
          rebuiltSteps.push({
            type: 'model_output',
            content: [{ type: 'text', text: entry.textBuffer }],
          });
        }
      }

      return {
        steps: rebuiltSteps,
        outputText: streamedText.trim() || completedOutputText,
      };
    } catch (err) {
      lastErr = err;
      const errMsg = err instanceof Error ? err.message : String(err ?? '');
      console.warn('[PHANTOM][ai] stream turn failed', {
        model: candidate.model,
        message: errMsg.slice(0, 220),
      });
      const canFallback =
        !emittedAnyText &&
        !sawToolCall &&
        isFallbackableModelError(err);

      if (canFallback && i < FAST_CHAT_MODELS.length - 1) {
        continue;
      }

      // Final safety net: if streaming itself failed before any output, try one non-streaming call
      if (canFallback) {
        try {
          const interaction = await params.ai.interactions.create({
            model: candidate.model,
            system_instruction: params.systemInstruction,
            tools: params.tools,
            input: params.input as never,
            ...(generationConfig ? { generation_config: generationConfig } : {}),
            store: false,
          });
          const outText = interaction.output_text?.trim() || '';
          if (outText) params.onTextDelta?.(outText);
          const cleanSteps = ((interaction.steps ?? []) as Array<Record<string, unknown>>).filter(
            (s) => !(s.type === 'thought' && !s.signature)
          );
          return { steps: cleanSteps, outputText: outText };
        } catch (fallbackErr) {
          lastErr = fallbackErr;
          console.warn('[PHANTOM][ai] non-stream safety fallback failed', {
            model: candidate.model,
            message: fallbackErr instanceof Error ? fallbackErr.message.slice(0, 220) : 'error',
          });
        }
      }
      throw lastErr;
    }
  }

  throw lastErr instanceof Error
    ? lastErr
    : new Error('AI is temporarily busy. Please try again in a moment.');
}

function ensureSupportActionLinks(params: {
  links: PhantomAiLinkButton[];
  reply: string;
  userMessage: string;
  currentTab?: AppTabId;
  subscriptionStatus?: string | null;
  suspended?: boolean;
  failureCategory?: string | null;
}): void {
  const { links, reply, userMessage, currentTab, subscriptionStatus, suspended, failureCategory } =
    params;
  const hasTab = (tab: AppTabId) => links.some((l) => l.tab === tab);
  const combined = `${reply}\n${userMessage}`.toLowerCase();
  const isExpired =
    subscriptionStatus === 'expired' ||
    subscriptionStatus === 'trial_expired' ||
    Boolean(suspended);
  const isAuthRevoked = failureCategory === 'auth_revoked';

  if (
    !hasTab('subscription') &&
    (isExpired ||
      /\b(renew|licen[cs]e|subscription|upgrade|payment|pay\b|bank transfer|plan(?:s)?\b|expired|trial expired|free trial)\b/i.test(
        combined
      ))
  ) {
    pushUniqueLink(links, {
      label: isExpired ? 'Renew Subscription & Licence' : 'Open Subscription & Licence',
      description: 'View plans, pay via transfer, or redeem a licence code',
      tab: 'subscription',
      badge: isExpired ? 'Required' : null,
    });
  }

  if (
    !hasTab('pair') &&
    (isAuthRevoked ||
      /\b(re-?pair|reconnect|pairing code|qr code|link whatsapp|pair tab|home tab|connect whatsapp)\b/i.test(
        reply
      ))
  ) {
    pushUniqueLink(links, {
      label: 'Open Home (Pair Bot)',
      description: 'Pair or reconnect your WhatsApp session',
      tab: 'pair',
      badge: isAuthRevoked ? 'Action' : null,
    });
  }

  if (
    links.length < 4 &&
    !hasTab('affiliate') &&
    /\b(affiliate|referrals?|commission|payout|withdraw(?:al)?|partner program)\b/i.test(combined)
  ) {
    pushUniqueLink(links, {
      label: 'Open Affiliate Program',
      description: 'Referral link, 15% commissions & withdrawals',
      tab: 'affiliate',
      badge: '15%',
    });
  }

  if (
    links.length < 4 &&
    !hasTab('guides') &&
    /\b(video guide|guides tab|tutorial|watch guide|rewatch)\b/i.test(combined)
  ) {
    pushUniqueLink(links, {
      label: 'Open Guides',
      description: 'Watch or rewatch step-by-step video tutorials',
      tab: 'guides',
      badge: 'Guides',
    });
  }

  if (links.length < 4 && !hasTab('autoreply') && /\bauto[- ]?reply\b/i.test(reply)) {
    pushUniqueLink(links, {
      label: 'Open Auto-Reply',
      description: 'Bot → Auto-Reply rules & live replies',
      tab: 'autoreply',
    });
  }

  if (links.length < 4 && !hasTab('vault') && /\b(view[- ]?once vault|vault tab|open the vault)\b/i.test(reply)) {
    pushUniqueLink(links, {
      label: 'Open Vault',
      description: 'Bot → Saved View-Once media',
      tab: 'vault',
    });
  }

  if (
    links.length < 4 &&
    !hasTab('broadcast') &&
    /\b(broadcasts?|bulk send|shuffled? variations?|message variations?)\b/i.test(combined)
  ) {
    pushUniqueLink(links, {
      label: 'Open Broadcast',
      description: 'Bot → Broadcast to Users & groups',
      tab: 'broadcast',
    });
  }

  if (
    links.length < 4 &&
    !hasTab('users') &&
    /\b(users tab|users directory|permanent contacts?|saved users?)\b/i.test(combined)
  ) {
    pushUniqueLink(links, {
      label: 'Open Users Directory',
      description: 'Bot → Permanent synced 1-on-1 contacts',
      tab: 'users',
    });
  }

  if (
    links.length < 4 &&
    !hasTab('automation') &&
    /\b(controls tab|bot tab|status & auto|auto[- ]?capture|status automation|auto[- ]?like|auto[- ]?view|scheduled status|fake online|always online|\.fake online|\.fakeonline|online status|fake typing|\.typing)\b/i.test(
      combined
    )
  ) {
    pushUniqueLink(links, {
      label: 'Open Bot (Status & Auto)',
      description: 'Toggle Fake Online, Fake Typing, View-Once & Status',
      tab: 'automation',
    });
  }

  if (
    links.length < 4 &&
    !hasTab('groups') &&
    /\b(groups tab|group settings|welcome message|goodbye message|anti[- ]?link|anti[- ]?spam)\b/i.test(
      reply
    )
  ) {
    pushUniqueLink(links, {
      label: 'Open Groups',
      description: 'Manage greetings & group protections',
      tab: 'groups',
    });
  }

  if (
    links.length < 4 &&
    !hasTab('security') &&
    /\b(security tab|anti[- ]?delete|anti[- ]?edit|max warnings?)\b/i.test(reply)
  ) {
    pushUniqueLink(links, {
      label: 'Open Security',
      description: 'Bot → Anti-Delete, Anti-Edit & warnings',
      tab: 'security',
    });
  }

  if (links.length < 4 && !hasTab('channel_check') && /\b(channel check|channels tab)\b/i.test(reply)) {
    pushUniqueLink(links, {
      label: 'Open Channel Check',
      description: 'Inspect WhatsApp channels & auto-react',
      tab: 'channel_check',
    });
  }

  if (links.length < 4 && !hasTab('notifications') && /\b(notifications?|bell icon|alerts & sounds)\b/i.test(reply)) {
    pushUniqueLink(links, {
      label: 'Open Notifications & Sounds',
      description: 'Manage alerts, preferences & sounds',
      tab: 'notifications',
    });
  }

  // Never leave "tap below" / "button below" dangling with zero clickable cards
  if (links.length === 0 && /\b(tap below|click below|button below|link below)\b/i.test(reply)) {
    const fallbackTab: AppTabId =
      isExpired ? 'subscription' : isAuthRevoked ? 'pair' : currentTab || 'subscription';
    pushUniqueLink(links, {
      label: `Open ${TAB_LABELS[fallbackTab]}`,
      description: 'Jump straight to this section',
      tab: fallbackTab,
    });
  }
}

function ensureGuestActionLinks(params: {
  links: PhantomAiLinkButton[];
  reply: string;
  stage?: PhantomAiAuthStageContext['stage'];
}): void {
  const { links, reply, stage } = params;
  const hasAction = (a: PhantomAiLinkButton['authAction']) => links.some((l) => l.authAction === a);

  if (stage === 'verify_email') {
    if (!hasAction('check_verification')) {
      pushUniqueLink(links, {
        label: 'Check Email Verification',
        description: 'Re-check if your verification link is confirmed',
        authAction: 'check_verification',
        badge: 'Verify',
      });
    }
    if (!hasAction('resend_verification')) {
      pushUniqueLink(links, {
        label: 'Resend Verification Email',
        description: 'Send a fresh link (check Spam / Junk)',
        authAction: 'resend_verification',
        badge: 'Email',
      });
    }
  } else {
    if (!hasAction('switch_register') && /\b(create account|sign up|register)\b/i.test(reply) && stage !== 'register') {
      pushUniqueLink(links, {
        label: 'Go to Create Account',
        description: 'Register with your email & WhatsApp number',
        authAction: 'switch_register',
      });
    }
    if (!hasAction('switch_login') && /\b(sign in|log ?in)\b/i.test(reply) && stage !== 'login') {
      pushUniqueLink(links, {
        label: 'Go to Sign In',
        description: 'Sign into your PHANTOM account',
        authAction: 'switch_login',
      });
    }
    if (!hasAction('switch_forgot') && /\b(forgot password|reset password)\b/i.test(reply)) {
      pushUniqueLink(links, {
        label: 'Open Reset Password',
        description: 'Send a password reset link to your email',
        authAction: 'switch_forgot',
      });
    }
  }

  if (links.length === 0 && stage) {
    if (stage === 'login') {
      pushUniqueLink(links, {
        label: 'Switch to Create Account',
        description: 'New here? Register with your email & WhatsApp number',
        authAction: 'switch_register',
      });
    } else if (stage === 'register') {
      pushUniqueLink(links, {
        label: 'Switch to Sign In',
        description: 'Already registered? Sign into your account',
        authAction: 'switch_login',
      });
    }
  }
}

interface FunctionToolDef {
  type: 'function';
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

const GUEST_AI_TOOLS: FunctionToolDef[] = [
  {
    type: 'function',
    name: 'getLivePromosAndGuides',
    description:
      'Fetch live Festive Season update/discount, Global Free Access status & upcoming schedules, and currently published Video Guides + official YouTube channel/subscribe link.',
    parameters: { type: 'object', properties: {} },
  },
  {
    type: 'function',
    name: 'addGuestActionButton',
    description:
      'Add a branded clickable button right inside chat to switch auth screens or trigger verification actions.',
    parameters: {
      type: 'object',
      properties: {
        label: { type: 'string', description: 'Short button label, e.g. "Go to Create Account".' },
        description: { type: 'string', description: 'Optional brief subtitle under the label.' },
        authAction: {
          type: 'string',
          enum: [
            'switch_login',
            'switch_register',
            'switch_forgot',
            'resend_verification',
            'check_verification',
          ],
        },
        badge: { type: 'string', description: 'Optional short tag like "Step 1" or "Recommended".' },
      },
      required: ['label', 'authAction'],
    },
  },
  {
    type: 'function',
    name: 'offerAdminSupport',
    description:
      'Show the clickable "Chat Real Admin on WhatsApp" button below your reply. NEVER print phone digits.',
    parameters: {
      type: 'object',
      properties: {
        reason: { type: 'string', description: 'Short summary of the login/signup issue.' },
      },
    },
  },
];

const PHANTOM_AI_TOOLS: FunctionToolDef[] = [
  {
    type: 'function',
    name: 'getLivePromosAndGuides',
    description:
      'Fetch live Festive Season update/discount, Global Free Access status & upcoming schedules, and currently published Video Guides + official YouTube channel/subscribe link.',
    parameters: { type: 'object', properties: {} },
  },
  {
    type: 'function',
    name: 'getAccountOverview',
    description:
      'Fetch live WhatsApp connection status, disconnect reason, failure category, saved sessions, counts, licence/remaining time, and current toggle states.',
    parameters: { type: 'object', properties: {} },
  },
  {
    type: 'function',
    name: 'searchGroups',
    description:
      'List or fuzzy-search the user’s WhatsApp groups by name. Always call before changing a named group or linking to one.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Optional partial group name.' },
      },
    },
  },
  {
    type: 'function',
    name: 'getChannels',
    description: 'List or fuzzy-search followed WhatsApp channels (Updates) and their auto-react state.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string' },
      },
    },
  },
  {
    type: 'function',
    name: 'getLogs',
    description: 'Inspect recent account logs to diagnose View-Once, anti-delete, anti-edit, auto-reply, status, channel react, greetings, or security.',
    parameters: {
      type: 'object',
      properties: {
        category: {
          type: 'string',
          enum: [
            'viv',
            'antiDelete',
            'antiEdit',
            'autoReply',
            'status',
            'channelReact',
            'autoReact',
            'greetings',
            'security',
          ],
        },
        limit: { type: 'number', description: '1-20 (default 10).' },
      },
      required: ['category'],
    },
  },
  {
    type: 'function',
    name: 'getSubscriptionAndPayments',
    description:
      'Check live licence/trial status, expiry countdown, suspension reason, active plans, and recent payment orders.',
    parameters: { type: 'object', properties: {} },
  },
  {
    type: 'function',
    name: 'getPaymentPlansAndBankDetails',
    description:
      'Fetch all active subscription plans with live exact prices (including any active promo discount) and the receiving bank account details for transfers.',
    parameters: { type: 'object', properties: {} },
  },
  {
    type: 'function',
    name: 'createPaymentOrder',
    description:
      'Create a real 5-minute payment order for a chosen plan so the user can transfer and submit details. ONLY call with confirmed=true AFTER confirming the exact plan name and price with the user.',
    parameters: {
      type: 'object',
      properties: {
        planId: { type: 'string', description: 'Exact plan ID returned by getPaymentPlansAndBankDetails.' },
        confirmed: {
          type: 'boolean',
          description: 'Must be true ONLY after the user confirmed the exact plan and price.',
        },
      },
      required: ['planId', 'confirmed'],
    },
  },
  {
    type: 'function',
    name: 'submitPaymentTransferDetails',
    description:
      'Submit sender transfer details for an open awaiting_transfer payment order for admin approval. ONLY call with confirmed=true AFTER asking the user to double-check every single field.',
    parameters: {
      type: 'object',
      properties: {
        orderId: { type: 'string', description: 'Exact payment order ID.' },
        senderAccountName: { type: 'string', description: 'Full name on the sending bank account.' },
        senderName: { type: 'string', description: 'Optional sender full name if different.' },
        senderBank: { type: 'string', description: 'Bank or fintech name used to transfer (e.g. OPay, PalmPay, GTBank).' },
        transactionReference: { type: 'string', description: 'Optional transfer reference/session ID.' },
        confirmed: {
          type: 'boolean',
          description: 'Must be true ONLY after the user confirmed all transfer details are correct.',
        },
      },
      required: ['orderId', 'senderAccountName', 'confirmed'],
    },
  },
  {
    type: 'function',
    name: 'redeemLicenseCode',
    description:
      'Redeem a licence key on the user’s account. ONLY call with confirmed=true after verifying the exact code with the user.',
    parameters: {
      type: 'object',
      properties: {
        code: { type: 'string', description: 'Exact licence key string.' },
        confirmed: { type: 'boolean' },
      },
      required: ['code', 'confirmed'],
    },
  },
  {
    type: 'function',
    name: 'getNotifications',
    description: 'Read the user’s recent notifications and unread count.',
    parameters: { type: 'object', properties: {} },
  },
  {
    type: 'function',
    name: 'getCommandDirectory',
    description: 'Return the full live WhatsApp .menu command list with current ON/OFF statuses.',
    parameters: { type: 'object', properties: {} },
  },
  {
    type: 'function',
    name: 'setAutoReplyEnabled',
    description: 'Turn global Keyword Auto-Reply ON or OFF.',
    parameters: {
      type: 'object',
      properties: { enabled: { type: 'boolean' } },
      required: ['enabled'],
    },
  },
  {
    type: 'function',
    name: 'listAutoReplyRules',
    description: 'List configured Auto-Reply keyword rules with IDs and settings.',
    parameters: { type: 'object', properties: {} },
  },
  {
    type: 'function',
    name: 'upsertAutoReplyRule',
    description: 'Create a new Auto-Reply rule or edit an existing rule by ruleId.',
    parameters: {
      type: 'object',
      properties: {
        ruleId: { type: 'string' },
        trigger: { type: 'string' },
        reply: { type: 'string' },
        enabled: { type: 'boolean' },
        matchMode: { type: 'string', enum: ['contains', 'exact', 'starts_with', 'similar'] },
        scope: { type: 'string', enum: ['all', 'direct', 'groups'] },
        groupReplyMode: { type: 'string', enum: ['everyone', 'mentioned_only', 'both'] },
        groupOnlyWhenReplied: { type: 'boolean' },
        cooldownSeconds: { type: 'number' },
        caseSensitive: { type: 'boolean' },
      },
    },
  },
  {
    type: 'function',
    name: 'deleteAutoReplyRule',
    description: 'Delete an Auto-Reply rule by ruleId. Confirm with the user before deleting.',
    parameters: {
      type: 'object',
      properties: {
        ruleId: { type: 'string' },
        confirmed: { type: 'boolean' },
      },
      required: ['ruleId'],
    },
  },
  {
    type: 'function',
    name: 'setStatusAutomation',
    description: 'Update Status Auto-View, Status Auto-Like, or the like emoji.',
    parameters: {
      type: 'object',
      properties: {
        autoViewEnabled: { type: 'boolean' },
        autoLikeEnabled: { type: 'boolean' },
        likeEmoji: { type: 'string' },
      },
    },
  },
  {
    type: 'function',
    name: 'manageScheduledStatuses',
    description: 'List, update time, post now, cancel, or delete scheduled WhatsApp statuses.',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'set_time', 'post_now', 'cancel', 'delete'] },
        scheduleId: { type: 'string' },
        scheduledForIso: { type: 'string' },
      },
      required: ['action'],
    },
  },
  {
    type: 'function',
    name: 'setVivAutoCapture',
    description: 'Turn Auto-Capture View-Once (auto-send to owner DM/Vault) ON or OFF.',
    parameters: {
      type: 'object',
      properties: { enabled: { type: 'boolean' } },
      required: ['enabled'],
    },
  },
  {
    type: 'function',
    name: 'setFakeTyping',
    description:
      'Turn Fake Online (parent switch) or Fake Typing (child switch) and its Group sub-menu scopes ON/OFF. 1-on-1 Fake Typing (calm 5s gap per person) is always ON in the background whenever Fake Typing is ON. Turning onlineEnabled OFF automatically turns Fake Typing OFF and locks it until onlineEnabled is ON again. Turning onlineEnabled ON keeps Fake Online ON without forcing Fake Typing ON. Enabling groupEveryone turns OFF groupReplyTo/groupTagAll/groupMention; enabling any of those 3 turns OFF groupEveryone.',
    parameters: {
      type: 'object',
      properties: {
        onlineEnabled: { type: 'boolean', description: 'Parent Fake Online always-online switch.' },
        enabled: { type: 'boolean', description: 'Child Fake Typing switch (requires onlineEnabled=true).' },
        groupEveryone: { type: 'boolean' },
        groupReplyTo: { type: 'boolean' },
        groupTagAll: { type: 'boolean' },
        groupMention: { type: 'boolean' },
      },
    },
  },
  {
    type: 'function',
    name: 'setAntiDelete',
    description: 'Turn Anti-Delete ON or OFF for 1v1 chats, one group JID, or all groups.',
    parameters: {
      type: 'object',
      properties: {
        directEnabled: { type: 'boolean' },
        groupJid: { type: 'string' },
        groupEnabled: { type: 'boolean' },
        applyToAllGroups: { type: 'boolean' },
      },
    },
  },
  {
    type: 'function',
    name: 'setAntiEdit',
    description: 'Turn Anti-Edit ON or OFF for 1v1 chats, one group JID, or all groups.',
    parameters: {
      type: 'object',
      properties: {
        directEnabled: { type: 'boolean' },
        groupJid: { type: 'string' },
        groupEnabled: { type: 'boolean' },
        applyToAllGroups: { type: 'boolean' },
      },
    },
  },
  {
    type: 'function',
    name: 'setAutoReactGlobal',
    description: 'Turn Universal Group Auto-React master switch ON or OFF.',
    parameters: {
      type: 'object',
      properties: { enabled: { type: 'boolean' } },
      required: ['enabled'],
    },
  },
  {
    type: 'function',
    name: 'setAutoReactGroup',
    description: 'Enable/disable Auto-React or change mode for one specific group JID.',
    parameters: {
      type: 'object',
      properties: {
        groupJid: { type: 'string' },
        enabled: { type: 'boolean' },
        mode: { type: 'string', enum: ['all', 'reply_or_mention'] },
      },
      required: ['groupJid'],
    },
  },
  {
    type: 'function',
    name: 'setGroupEmojis',
    description: 'Set or randomize the Group Auto-React emoji pool (up to 20 emojis).',
    parameters: {
      type: 'object',
      properties: {
        emojis: { type: 'array', items: { type: 'string' } },
        randomize: { type: 'boolean' },
      },
    },
  },
  {
    type: 'function',
    name: 'setChannelAutoReact',
    description: 'Update Channel Auto-React global switch, bulk toggle all channels, or set/randomize emojis.',
    parameters: {
      type: 'object',
      properties: {
        enabled: { type: 'boolean' },
        bulkAllChannelsEnabled: { type: 'boolean' },
        emojis: { type: 'array', items: { type: 'string' } },
        randomizeEmojis: { type: 'boolean' },
      },
    },
  },
  {
    type: 'function',
    name: 'setChannelAutoReactItem',
    description: 'Turn Auto-React ON or OFF for one specific WhatsApp channel JID.',
    parameters: {
      type: 'object',
      properties: {
        channelJid: { type: 'string' },
        enabled: { type: 'boolean' },
      },
      required: ['channelJid', 'enabled'],
    },
  },
  {
    type: 'function',
    name: 'setGreetingsMaster',
    description: 'Turn Global Group Greetings Master switch ON or OFF.',
    parameters: {
      type: 'object',
      properties: { enabled: { type: 'boolean' } },
      required: ['enabled'],
    },
  },
  {
    type: 'function',
    name: 'setGroupGreeting',
    description: 'Update Welcome/Goodbye greeting settings for a specific group (Group Admin required).',
    parameters: {
      type: 'object',
      properties: {
        groupJid: { type: 'string' },
        enabled: { type: 'boolean' },
        welcomeEnabled: { type: 'boolean' },
        goodbyeEnabled: { type: 'boolean' },
        welcomeTemplate: { type: 'string' },
        goodbyeTemplate: { type: 'string' },
      },
      required: ['groupJid'],
    },
  },
  {
    type: 'function',
    name: 'setGroupSecurity',
    description: 'Update Anti-Link, Anti-Spam, Anti-Bot, Anti-Status, or Warn Limit for a group (Group Admin required).',
    parameters: {
      type: 'object',
      properties: {
        groupJid: { type: 'string' },
        antiLinkEnabled: { type: 'boolean' },
        antiSpamEnabled: { type: 'boolean' },
        antiBotEnabled: { type: 'boolean' },
        antiStatusEnabled: { type: 'boolean' },
        warnLimit: { type: 'number' },
      },
      required: ['groupJid'],
    },
  },
  {
    type: 'function',
    name: 'setModerationMaxWarnings',
    description: 'Update the global default max warnings limit (1-20) across moderation policy.',
    parameters: {
      type: 'object',
      properties: { maxWarnings: { type: 'number' } },
      required: ['maxWarnings'],
    },
  },
  {
    type: 'function',
    name: 'clearGroupWarnings',
    description: 'Clear warnings for a whole group or one member (Group Admin required). Confirm first.',
    parameters: {
      type: 'object',
      properties: {
        groupJid: { type: 'string' },
        memberJid: { type: 'string' },
        confirmed: { type: 'boolean' },
      },
      required: ['groupJid'],
    },
  },
  {
    type: 'function',
    name: 'manageSpamControls',
    description: 'Update burst spam delay (ms) or stop an active spam burst immediately.',
    parameters: {
      type: 'object',
      properties: {
        stopActive: { type: 'boolean' },
        delayMs: { type: 'number' },
      },
    },
  },
  {
    type: 'function',
    name: 'manageOfflineBackup',
    description: 'Turn offline backup catch-up ON/OFF or run a catch-up backup check now.',
    parameters: {
      type: 'object',
      properties: {
        enabled: { type: 'boolean' },
        runNow: { type: 'boolean' },
      },
    },
  },
  {
    type: 'function',
    name: 'refreshGroups',
    description: 'Refresh the user’s synced WhatsApp groups list.',
    parameters: { type: 'object', properties: {} },
  },
  {
    type: 'function',
    name: 'refreshChannels',
    description: 'Force-refresh followed WhatsApp channels.',
    parameters: { type: 'object', properties: {} },
  },
  {
    type: 'function',
    name: 'manageNotifications',
    description:
      'Read notifications, mark one or all as read, dismiss one, or read/update the user’s 7 push notification alert preferences.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['list', 'mark_read', 'mark_all_read', 'dismiss', 'get_preferences', 'update_preferences'],
        },
        notificationId: { type: 'string' },
        preferences: {
          type: 'object',
          properties: {
            disconnects: { type: 'boolean' },
            reconnects: { type: 'boolean' },
            licenceExpiry: { type: 'boolean' },
            payments: { type: 'boolean' },
            groupEvents: { type: 'boolean' },
            announcements: { type: 'boolean' },
            securityAlerts: { type: 'boolean' },
          },
        },
      },
      required: ['action'],
    },
  },
  {
    type: 'function',
    name: 'managePendingStatuses',
    description:
      'List pending statuses, start processing them (optionally autoLike), stop processing, or clear them (confirm before clearing).',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'process', 'stop', 'clear'] },
        autoLike: { type: 'boolean' },
        confirmed: { type: 'boolean' },
      },
      required: ['action'],
    },
  },
  {
    type: 'function',
    name: 'setHiddenStatusExemption',
    description: 'Exempt or unexempt a contact JID from hidden status filtering.',
    parameters: {
      type: 'object',
      properties: {
        targetJid: { type: 'string' },
        exempted: { type: 'boolean' },
      },
      required: ['targetJid', 'exempted'],
    },
  },
  {
    type: 'function',
    name: 'unmuteGroupMembers',
    description: 'Unmute all muted members or specific member JIDs/keys in a group (Group Admin required).',
    parameters: {
      type: 'object',
      properties: {
        groupJid: { type: 'string' },
        memberKeys: { type: 'array', items: { type: 'string' } },
      },
      required: ['groupJid'],
    },
  },
  {
    type: 'function',
    name: 'inspectChannelLink',
    description: 'Inspect a public WhatsApp channel link (https://whatsapp.com/channel/...) and return name, followers, and admin/role details.',
    parameters: {
      type: 'object',
      properties: {
        url: { type: 'string' },
      },
      required: ['url'],
    },
  },
  {
    type: 'function',
    name: 'listVaultMedia',
    description: 'List recent saved View-Once Vault media items (id, type, sender, timestamp).',
    parameters: {
      type: 'object',
      properties: { limit: { type: 'number' } },
    },
  },
  {
    type: 'function',
    name: 'deleteVaultItem',
    description: 'Delete a saved View-Once media item from the Vault by mediaId. ALWAYS confirm with the user first (confirmed=true).',
    parameters: {
      type: 'object',
      properties: {
        mediaId: { type: 'string' },
        confirmed: { type: 'boolean' },
      },
      required: ['mediaId', 'confirmed'],
    },
  },
  {
    type: 'function',
    name: 'disconnectWhatsApp',
    description:
      'Disconnect or log out the user’s own WhatsApp bot session. ALWAYS confirm with the user first (confirmed=true). Set resetAuth=true only if they explicitly want to unlink/log out and start fresh with a new pairing code.',
    parameters: {
      type: 'object',
      properties: {
        resetAuth: { type: 'boolean' },
        confirmed: { type: 'boolean' },
      },
      required: ['confirmed'],
    },
  },
  {
    type: 'function',
    name: 'reconnectWhatsApp',
    description: 'Reconnect the user’s saved WhatsApp session.',
    parameters: { type: 'object', properties: {} },
  },
  {
    type: 'function',
    name: 'requestPairingCode',
    description:
      'Generate a fresh WhatsApp 8-character pairing code automatically using the user’s permanent registered phone number. Call directly when the user asks to link WhatsApp or asks for their pairing code.',
    parameters: {
      type: 'object',
      properties: {
        deviceProfile: {
          type: 'string',
          enum: ['ubuntu', 'android'],
          description: 'Optional WhatsApp linked device profile. Defaults to "ubuntu".',
        },
      },
    },
  },
  {
    type: 'function',
    name: 'addNavigationLink',
    description:
      'Render a sleek branded clickable box button inside the chat that jumps directly to a website tab OR straight into a specific WhatsApp group’s settings! ALWAYS use this when guiding a user to any page or group.',
    parameters: {
      type: 'object',
      properties: {
        label: { type: 'string', description: 'Short button title, e.g. "Open Guides" or "Open Silver Tech Group".' },
        description: { type: 'string', description: 'Short subtitle, e.g. "Watch step-by-step video tutorials".' },
        tab: {
          type: 'string',
          enum: [
            'dashboard',
            'pair',
            'groups',
            'notifications',
            'automation',
            'autoreply',
            'settings',
            'security',
            'vault',
            'channel_check',
            'subscription',
            'affiliate',
            'guides',
            'admin',
            'company',
          ],
        },
        groupJid: {
          type: 'string',
          description: 'Optional exact @g.us JID to open that specific group directly inside Groups tab.',
        },
        groupName: { type: 'string', description: 'Optional group name when groupJid is provided.' },
        badge: { type: 'string', description: 'Optional short label like "Licence", "Guides", "Group".' },
      },
      required: ['label'],
    },
  },
  {
    type: 'function',
    name: 'navigateToTab',
    description:
      'Immediately navigate the user to a tab right now (only when they explicitly ask you to open/take them there right away; otherwise prefer addNavigationLink so they stay in chat and tap when ready).',
    parameters: {
      type: 'object',
      properties: {
        tab: {
          type: 'string',
          enum: [
            'dashboard',
            'pair',
            'groups',
            'notifications',
            'automation',
            'autoreply',
            'settings',
            'security',
            'vault',
            'channel_check',
            'subscription',
            'affiliate',
            'guides',
            'admin',
            'company',
          ],
        },
        groupJid: {
          type: 'string',
          description: 'Optional @g.us JID to jump straight into that group.',
        },
      },
      required: ['tab'],
    },
  },
  {
    type: 'function',
    name: 'offerAdminSupport',
    description:
      'Show the clickable "Chat Real Admin on WhatsApp" button below your reply. NEVER print phone digits.',
    parameters: {
      type: 'object',
      properties: {
        reason: { type: 'string', description: 'Short summary for the pre-filled WhatsApp support button.' },
      },
    },
  },
];

function summarizeAuthContext(ctx: PhantomAiAuthStageContext | null): string {
  if (!ctx) return 'Current screen: Sign-In / Auth screen (no field snapshot provided).';
  const lines = [`Current onboarding stage: ${ctx.stage}`];
  if (ctx.stage === 'register') {
    lines.push(
      `Full name: ${ctx.hasFullName ? `filled (${ctx.fullNameLength ?? 0} chars)` : 'EMPTY'}`
    );
    lines.push(
      `Email: ${ctx.hasEmail ? `filled (${ctx.emailPreview || 'provided'}), valid=${ctx.emailValid ?? 'unknown'}${ctx.emailError ? ` ("${ctx.emailError}")` : ''}` : 'EMPTY'}`
    );
    lines.push(
      `Country: ${ctx.countryIso || 'NG'} (+${ctx.countryDialCode || '234'})`
    );
    lines.push(
      `Phone number: ${ctx.hasPhone ? `filled, valid=${ctx.phoneValid ?? 'unknown'}${ctx.phoneError ? ` ("${ctx.phoneError}")` : ''}` : 'EMPTY'}`
    );
    lines.push(
      `Password: ${ctx.hasPassword ? `filled (${ctx.passwordLength ?? 0} chars), strong=${ctx.passwordStrong ?? 'unknown'}` : 'EMPTY'}`
    );
    lines.push(
      `Confirm password: ${ctx.hasConfirmPassword ? `filled, matchesPassword=${ctx.passwordsMatch ?? 'unknown'}` : 'EMPTY'}`
    );
    if (ctx.adminConfigured === false) {
      lines.push('Server registration status: TEMPORARILY PAUSED (adminConfigured=false)');
    }
  } else if (ctx.stage === 'login') {
    lines.push(
      `Email: ${ctx.hasEmail ? `filled (${ctx.emailPreview || 'provided'}), valid=${ctx.emailValid ?? 'unknown'}${ctx.emailError ? ` ("${ctx.emailError}")` : ''}` : 'EMPTY'}`
    );
    lines.push(`Password: ${ctx.hasPassword ? 'filled' : 'EMPTY'}`);
  } else if (ctx.stage === 'forgot') {
    lines.push(
      `Email: ${ctx.hasEmail ? `filled (${ctx.emailPreview || 'provided'}), valid=${ctx.emailValid ?? 'unknown'}` : 'EMPTY'}`
    );
    lines.push(`Reset email already sent: ${ctx.resetSent ? 'YES (remind to check Spam/Junk)' : 'NO'}`);
  } else if (ctx.stage === 'verify_email') {
    lines.push(`Email pending verification: ${ctx.emailPreview || 'unknown'}`);
    lines.push(`Email verified: ${ctx.emailVerified ? 'YES' : 'NO'}`);
    if (typeof ctx.resendCooldownSec === 'number' && ctx.resendCooldownSec > 0) {
      lines.push(`Resend cooldown remaining: ${ctx.resendCooldownSec}s`);
    }
    if (ctx.verificationNotice) {
      lines.push(`Latest notice: "${ctx.verificationNotice}"`);
    }
  }
  if (ctx.submitting) lines.push('Form is currently submitting.');
  if (ctx.lastError) lines.push(`Latest error on screen: "${ctx.lastError}"`);
  return lines.join('\n');
}

function summarizeSnapshotForPrompt(
  snap: WhatsAppStateSnapshot | null,
  currentTab?: AppTabId,
  accountMeta?: CachedAccountMeta
): string {
  const lines: string[] = [
    `Current open tab: ${currentTab ? `${currentTab} (${TAB_LABELS[currentTab] || currentTab})` : 'unknown'}`,
  ];
  if (accountMeta) {
    lines.push(
      `Account access: isAdmin=${Boolean(accountMeta.isAdmin)}, suspended=${Boolean(accountMeta.suspended)}${accountMeta.suspensionReason ? ` ("${accountMeta.suspensionReason}")` : ''}, plan="${accountMeta.planName || (accountMeta.isAdmin ? 'Admin Unlimited' : 'No active plan')}", status=${accountMeta.subscriptionStatus || 'unknown'}${accountMeta.isLifetime ? ', lifetime=YES (Never expires)' : ''}${accountMeta.remainingLabel ? `, timeRemaining="${accountMeta.remainingLabel}"` : ''}${accountMeta.pausedByFreeAccess ? ' [PAUSED BY GLOBAL FREE ACCESS]' : ''}${accountMeta.expiresAt ? `, expiresAt=${accountMeta.expiresAt}` : ''}${typeof accountMeta.pendingOrdersCount === 'number' && accountMeta.pendingOrdersCount > 0 ? `, pendingOrders=${accountMeta.pendingOrdersCount}` : ''}`
    );
    if (accountMeta.recentActivations && accountMeta.recentActivations.length > 0) {
      const actSummary = accountMeta.recentActivations
        .slice(0, 4)
        .map(
          (a) =>
            `${a.isAdminGrant ? '[ADMIN GRANT] ' : ''}${a.planName} (${a.durationLabel}${a.createdAt ? `, ${a.createdAt.slice(0, 10)}` : ''})`
        )
        .join(' | ');
      lines.push(`Recent licence/time history: ${actSummary}`);
    }
  }
  if (!snap) {
    lines.push('Live WhatsApp worker snapshot: not currently loaded yet.');
    return lines.join('\n');
  }
  const groupReactOnCount = Object.values(snap.autoReactConfig.groups).filter((g) => g.enabled).length;
  const antiDelOnCount = Object.values(snap.antiDeleteConfig.groups).filter(Boolean).length;
  const antiEditOnCount = Object.values(snap.antiEditConfig.groups).filter(Boolean).length;
  const greetingOnCount = Object.values(snap.groupGreetingsConfig.groups).filter((g) => g.enabled).length;

  const ft = snap.fakeTypingConfig ?? DEFAULT_FAKE_TYPING_CONFIG;
  lines.push(
    `WhatsApp connection: status=${snap.status}, socketLive=${snap.socketLive}, hasSavedSession=${snap.hasSavedSession}, failureCategory=${snap.failureCategory || 'none'}${snap.disconnectReason ? `, disconnectReason="${snap.disconnectReason}"` : ''}`,
    `Synced counts: ${snap.groups.length} groups (${snap.groups.filter((g) => g.isAdmin).length} admin), ${snap.channels.length} channels, ${snap.vaultCount} View-Once vault items, ${snap.pendingStatuses.length} pending statuses, ${snap.scheduledStatuses.length} scheduled statuses`,
    `Universal switches: Fake Online=${ft.onlineEnabled ? 'ON' : 'OFF'}, Fake Online & Typing=${formatFakeTypingSummary(ft)}, Auto-Reply=${snap.autoReplyConfig.enabled ? 'ON' : 'OFF'} (${snap.autoReplyConfig.rules.length} rules), Auto-Capture View-Once=${snap.vivAutoSendToDm ? 'ON' : 'OFF'}, Status Auto-View=${snap.statusAutomationConfig.autoViewEnabled ? 'ON' : 'OFF'}, Status Auto-Like=${snap.statusAutomationConfig.autoLikeEnabled ? 'ON' : 'OFF'} (${snap.statusAutomationConfig.likeEmoji || '💚'}), Anti-Delete 1v1=${snap.antiDeleteConfig.directChatsEnabled ? 'ON' : 'OFF'} (${antiDelOnCount} groups ON), Anti-Edit 1v1=${snap.antiEditConfig.directChatsEnabled ? 'ON' : 'OFF'} (${antiEditOnCount} groups ON), Group Auto-React Global=${snap.autoReactConfig.enabled ? 'ON' : 'OFF'} (${groupReactOnCount} groups ON, ${snap.autoReactConfig.emojis.length} emojis), Channel Auto-React=${snap.channelAutoReactConfig.enabled ? 'ON' : 'OFF'} (${snap.channelAutoReactConfig.emojis.length} emojis), Greetings Master=${snap.groupGreetingsConfig.masterEnabled ? 'ON' : 'OFF'} (${greetingOnCount} groups ON), Offline Backup=${snap.offlineBackup?.enabled ? 'ON' : 'OFF'}, Global Max Warnings=${snap.groupSecurityConfig.policy?.maxWarnings ?? 3}`
  );
  return lines.join('\n');
}

function buildAccountMetaFromDashboard(params: {
  susp: { suspended: boolean; reason?: string | null };
  dash: Awaited<ReturnType<typeof getCustomerSubscriptionDashboard>> | null;
  pendingOrdersCount?: number;
  freeState: Awaited<ReturnType<typeof getFreeAccessState>> | null;
  nowMs?: number;
}): CachedAccountMeta {
  const nowMs = params.nowMs ?? Date.now();
  const sub = params.dash?.subscription;
  const isAdmin = Boolean(params.dash?.isAdmin);
  const suspended = params.susp.suspended || Boolean(params.dash?.accountSuspended);
  const suspensionReason = params.susp.reason || params.dash?.suspensionReason || null;
  const isLifetime = Boolean(isAdmin || sub?.isLifetime);
  const rawExpiresIso =
    sub?.status === 'trial_active'
      ? sub.trialExpiresAt || sub.expiresAt
      : sub?.expiresAt || null;

  let pausedByFreeAccess = false;
  let remainingLabel: string | null = null;
  if (isAdmin) {
    remainingLabel = 'Admin Unlimited (Never expires)';
  } else if (sub?.isLifetime && sub.status === 'active') {
    remainingLabel = 'Lifetime / Unlimited (Never expires)';
  } else if (sub && (sub.status === 'active' || sub.status === 'trial_active')) {
    const pauseInfo = resolveSubscriptionPauseInfo({
      status: sub.status,
      isLifetime: sub.isLifetime,
      expiresAt: sub.expiresAt,
      trialExpiresAt: sub.trialExpiresAt,
      trialStartedAt: sub.trialStartedAt,
      activatedAt: sub.activatedAt,
      updatedAt: sub.updatedAt,
      freeAccessClockAnchorMs: sub.freeAccessClockAnchorMs,
      freeState: params.freeState,
      nowMs,
    });
    pausedByFreeAccess = pauseInfo.isPausedNow;
    if (pauseInfo.effectiveExpiresAtIso) {
      remainingLabel = formatRemainingTime(pauseInfo.effectiveExpiresAtIso, nowMs);
      if (pauseInfo.isPausedNow) {
        remainingLabel = `PAUSED during Free Access (${remainingLabel.replace(' remaining', '')} saved)`;
      }
    }
  } else if (sub?.status === 'expired' || sub?.status === 'trial_expired') {
    remainingLabel = sub.status === 'trial_expired' ? 'Free trial expired' : 'Expired';
  } else if (sub?.status === 'suspended' || suspended) {
    remainingLabel = 'Suspended';
  }

  const recentActivations: RecentActivationSummary[] = (params.dash?.activationHistory ?? [])
    .slice(0, 6)
    .map((entry) => {
      const days = entry.durationMs > 0 ? entry.durationMs / 86_400_000 : 0;
      const isAdminGrant =
        /admin/i.test(entry.planName || '') ||
        /^admin:/i.test(entry.sourceRef || '') ||
        /unlimited/i.test(entry.planName || '');
      const durationLabel =
        entry.durationMs <= 0
          ? 'Unlimited / Lifetime'
          : days >= 1
          ? formatDurationBreakdown(days)
          : `${Math.max(1, Math.round(entry.durationMs / 60_000))} min`;
      return {
        type: entry.type,
        planName: entry.planName,
        durationLabel,
        createdAt: entry.createdAt,
        newExpiresAt: entry.newExpiresAt || null,
        isAdminGrant,
      };
    });

  return {
    suspended,
    suspensionReason,
    subscriptionStatus: sub?.status || null,
    planName: isAdmin ? 'Admin Unlimited' : sub?.planName || null,
    isLifetime,
    trialUsed: Boolean(sub?.trialUsed),
    trialEligible: Boolean(sub?.trialEligible),
    expiresAt: rawExpiresIso,
    remainingLabel,
    pausedByFreeAccess,
    pendingOrdersCount: params.pendingOrdersCount ?? 0,
    recentActivations,
    isAdmin,
    cachedAt: nowMs,
  };
}

function formatHistoryAsContext(history: PhantomAiHistoryTurn[], latestMessage: string): string {
  if (history.length === 0) return latestMessage;
  const lines = history.map((turn) =>
    turn.role === 'user' ? `User: ${turn.text}` : `Assistant: ${turn.text}`
  );
  return `Conversation so far (stored only in user's browser Chrome localStorage):\n${lines.join('\n')}\n\nLatest user message:\n${latestMessage}`;
}

function pushUniqueLink(list: PhantomAiLinkButton[], candidate: PhantomAiLinkButton) {
  const exists = list.some(
    (item) =>
      item.label === candidate.label &&
      item.tab === candidate.tab &&
      item.groupJid === candidate.groupJid &&
      item.authAction === candidate.authAction
  );
  if (!exists && list.length < 6) {
    list.push(candidate);
  }
}

/**
 * Public pre-login & email-verification AI support assistant.
 * Read-only, zero account mutations, zero database writes, zero password access.
 */
export async function runPhantomGuestAssistant(params: {
  message: string;
  history?: unknown;
  authContext?: unknown;
  onEvent?: (evt: PhantomAiStreamEvent) => void;
  shouldAbort?: () => boolean;
}): Promise<PhantomAiChatResponse> {
  const userMessage = params.message.trim().slice(0, MAX_AI_MESSAGE_LENGTH);
  if (!userMessage) {
    throw Object.assign(new Error('Please enter a message.'), { statusCode: 400 });
  }

  const ai = getGeminiClient();
  const safeHistory = sanitizeHistoryTurns(params.history);
  const safeAuth = sanitizeAuthStageContext(params.authContext);

  const links: PhantomAiLinkButton[] = [];
  let showAdminChatButton = false;
  let adminContextText: string | undefined;

  const livePulse = await loadLiveSitePulse();
  const systemInstruction = `${GUEST_KNOWLEDGE_BASE}\n\nLIVE SITE PULSE (FESTIVE SEASON, FREE ACCESS & VIDEO GUIDES):\n${formatLiveSitePulseForPrompt(livePulse)}\n\nLIVE ONBOARDING / AUTH STAGE SNAPSHOT:\n${summarizeAuthContext(safeAuth)}`;
  const promptText = formatHistoryAsContext(safeHistory, userMessage);

  type InteractionStepInput = Record<string, unknown>;
  const conversationSteps: InteractionStepInput[] = [
    { type: 'user_input', content: [{ type: 'text', text: promptText }] },
  ];

  const emit = (evt: PhantomAiStreamEvent) => {
    try {
      params.onEvent?.(evt);
    } catch {
      // ignore disconnected stream writes
    }
  };

  let streamedAnyChunk = false;
  const deltaRedactor = createSafeDeltaRedactor((safeChunk) => {
    if (!safeChunk) return;
    streamedAnyChunk = true;
    emit({ type: 'delta', text: safeChunk });
  });

  emit({ type: 'status', text: 'Thinking...' });

  let finalReply = '';
  for (let round = 0; round < 3; round += 1) {
    if (params.shouldAbort?.()) break;
    let roundHadText = false;
    const turn = await runFastInteractionTurn({
      ai,
      systemInstruction,
      tools: GUEST_AI_TOOLS,
      input: conversationSteps,
      shouldAbort: params.shouldAbort,
      onTextDelta: (chunk) => {
        if (!roundHadText && streamedAnyChunk) {
          deltaRedactor.push('\n\n');
        }
        roundHadText = true;
        deltaRedactor.push(chunk);
      },
    });

    const steps = turn.steps;
    const functionCalls = steps.filter(
      (step): step is { type: 'function_call'; id: string; name: string; arguments?: Record<string, unknown> } =>
        step.type === 'function_call' &&
        typeof step.id === 'string' &&
        typeof step.name === 'string'
    );

    if (functionCalls.length === 0) {
      finalReply = turn.outputText || '';
      break;
    }

    const resultSteps: InteractionStepInput[] = [];
    for (const call of functionCalls) {
      emit({ type: 'status', text: friendlyToolStatus(call.name) });
      const args =
        call.arguments && typeof call.arguments === 'object' && !Array.isArray(call.arguments)
          ? (call.arguments as Record<string, unknown>)
          : {};
      let result: Record<string, unknown> = { ok: false, error: 'Unknown tool' };
      if (call.name === 'getLivePromosAndGuides') {
        const freshPulse = await loadLiveSitePulse();
        result = { ok: true, ...freshPulse };
      } else if (call.name === 'addGuestActionButton') {
        const authAction = sanitizeAuthAction(args.authAction);
        const label = typeof args.label === 'string' ? redactAdminPhone(args.label).trim().slice(0, 72) : '';
        if (authAction && label) {
          pushUniqueLink(links, {
            label,
            description: typeof args.description === 'string' ? args.description.trim().slice(0, 110) : undefined,
            authAction,
            badge: typeof args.badge === 'string' ? args.badge.trim().slice(0, 20) : null,
          });
          result = { ok: true, added: label };
        } else {
          result = { ok: false, error: 'Invalid authAction or label.' };
        }
      } else if (call.name === 'offerAdminSupport') {
        const userTurnCount = safeHistory.filter((t) => t.role === 'user').length + 1;
        if (userTurnCount < MIN_USER_TURNS_FOR_ADMIN_ESCALATION) {
          result = {
            ok: false,
            buttonShown: false,
            note: 'Admin WhatsApp is locked until you have tried helping for at least 3 messages. Briefly ask what error or step they are on and solve it first.',
          };
        } else {
          showAdminChatButton = true;
          const reason = typeof args.reason === 'string' ? redactAdminPhone(args.reason).trim() : '';
          if (reason) adminContextText = reason.slice(0, 280);
          result = { ok: true, buttonShown: true };
        }
      }
      resultSteps.push({
        type: 'function_result',
        call_id: call.id,
        name: call.name,
        result: JSON.stringify(result),
      });
    }

    conversationSteps.push(...steps, ...resultSteps);
    if (round === 2 && turn.outputText) {
      finalReply = turn.outputText;
    }
  }
  deltaRedactor.flush();

  const safeReply = redactAdminPhone(
    finalReply ||
      'Tell me what you see on screen and I’ll help you sign in, register, or verify fast.'
  );

  ensureGuestActionLinks({ links, reply: safeReply, stage: safeAuth?.stage });

  const response: PhantomAiChatResponse = {
    reply: safeReply,
    executedActions: [],
    links: sanitizeLinkButtons(links),
    showAdminChatButton,
    adminContextText,
  };
  emit({ type: 'done', response });
  return response;
}

/**
 * Full authenticated PHANTOM AI Support & Account Control Assistant.
 */
export async function runPhantomSupportAssistant(params: {
  user: VerifiedRequestUser;
  message: string;
  history?: unknown;
  currentTab?: AppTabId;
  sessionManager: MultiCustomerSessionManager;
  sessionHooks: CustomerSessionHooks;
  onEvent?: (evt: PhantomAiStreamEvent) => void;
  shouldAbort?: () => boolean;
}): Promise<PhantomAiChatResponse> {
  const userMessage = params.message.trim().slice(0, MAX_AI_MESSAGE_LENGTH);
  if (!userMessage) {
    throw Object.assign(new Error('Please enter a message.'), { statusCode: 400 });
  }

  const ai = getGeminiClient();
  const safeHistory = sanitizeHistoryTurns(params.history);

  // Best-effort live snapshot + subscription status (never throws on cold start)
  let baileys: BaileysManager | null = null;
  let initialSnapshot: WhatsAppStateSnapshot | null = null;
  try {
    const existingWorker = params.sessionManager.getExistingWorker(params.user.uid);
    initialSnapshot = existingWorker ? existingWorker.getSnapshot() : null;
  } catch {
    initialSnapshot = null;
  }

  const livePulsePromise = loadLiveSitePulse();
  let accountMeta: CachedAccountMeta = { cachedAt: Date.now() };
  const cachedMeta = accountMetaCache.get(params.user.uid);
  if (cachedMeta && Date.now() - cachedMeta.cachedAt < ACCOUNT_META_CACHE_TTL_MS) {
    accountMeta = cachedMeta;
  } else {
    try {
      const lookupPromise = Promise.all([
        isAccountSuspended(params.user.uid).catch(() => ({ suspended: false, reason: null })),
        getCustomerSubscriptionDashboard(params.user, params.sessionHooks).catch(() => null),
        getCustomerPaymentOrders(params.user).catch(() => ({ orders: [], activeOrder: null })),
        getFreeAccessState().catch(() => null),
      ]);
      const raced = await Promise.race([
        lookupPromise,
        new Promise<null>((resolve) => {
          const timer = setTimeout(() => resolve(null), ACCOUNT_META_LOOKUP_TIMEOUT_MS);
          if (typeof timer.unref === 'function') timer.unref();
        }),
      ]);
      if (raced) {
        const [susp, dash, ordersRes, freeState] = raced;
        const pendingOrdersCount = (ordersRes?.orders ?? []).filter(
          (o) => o.status === 'pending' || o.status === 'awaiting_transfer'
        ).length;
        accountMeta = buildAccountMetaFromDashboard({
          susp,
          dash,
          pendingOrdersCount,
          freeState,
        });
        if (accountMetaCache.size >= ACCOUNT_META_MAX_ENTRIES) {
          const oldestKey = accountMetaCache.keys().next().value;
          if (oldestKey) accountMetaCache.delete(oldestKey);
        }
        accountMetaCache.set(params.user.uid, accountMeta);
      }
    } catch {
      accountMeta = { cachedAt: Date.now() };
    }
  }
  const livePulse = await livePulsePromise;

  const ensureBaileys = async (options?: { skipCloudRestore?: boolean }): Promise<BaileysManager> => {
    if (!params.user.emailVerified) {
      throw new Error('Please verify your email address in the top banner before connecting or controlling WhatsApp.');
    }
    if (!baileys) {
      baileys = await params.sessionManager.getOrCreateBaileys(params.user.uid, options);
    }
    return baileys;
  };

  let suspensionCache: { suspended: boolean; reason?: string | null } | null = accountMeta.suspended !== undefined
    ? { suspended: Boolean(accountMeta.suspended), reason: accountMeta.suspensionReason || null }
    : null;

  const checkSuspended = async (): Promise<{ suspended: boolean; reason?: string | null }> => {
    if (suspensionCache) return suspensionCache;
    try {
      const result = await isAccountSuspended(params.user.uid);
      suspensionCache = result;
      return result;
    } catch {
      suspensionCache = { suspended: false };
      return suspensionCache;
    }
  };

  const executedActions: PhantomAiActionResult[] = [];
  const links: PhantomAiLinkButton[] = [];
  let navigateTab: AppTabId | null = null;
  let openGroupJid: string | null = null;
  let showAdminChatButton = false;
  let adminContextText: string | undefined;
  let stateChanged = false;
  let subscriptionChanged = false;

  const ensureWritable = async (toolName: string): Promise<string | null> => {
    if (!params.user.emailVerified) {
      return 'Your email address is not verified yet. Tap "Verify your email" in the top banner inside your dashboard to unlock WhatsApp linking, bot controls, payments, licences, and your 30-minute free trial.';
    }
    const susp = await checkSuspended();
    if (susp.suspended) {
      showAdminChatButton = true;
      adminContextText = adminContextText || `Suspended account tried to run ${toolName}`;
      pushUniqueLink(links, {
        label: 'Open Subscription & Support',
        description: 'Review your account status and history',
        tab: 'subscription',
        badge: 'Suspended',
      });
      return `Account is suspended (${susp.reason || 'contact admin'}). Please tap the Chat Real Admin on WhatsApp button below for help.`;
    }
    return null;
  };

  const findGroupName = (snap: WhatsAppStateSnapshot, jid: string): string =>
    snap.groups.find((g) => g.jid === jid)?.subject || jid;

  const findChannelName = (snap: WhatsAppStateSnapshot, jid: string): string =>
    snap.channels.find((c) => c.jid === jid)?.name || jid;

  const executeTool = async (
    name: string,
    rawArgs: Record<string, unknown>
  ): Promise<Record<string, unknown>> => {
    try {
      switch (name) {
        case 'getLivePromosAndGuides': {
          const freshPulse = await loadLiveSitePulse();
          if (freshPulse.guides && freshPulse.guides.totalPublished > 0) {
            pushUniqueLink(links, {
              label: 'Open Guides',
              description: `${freshPulse.guides.totalPublished} video tutorial${freshPulse.guides.totalPublished === 1 ? '' : 's'} ready to watch`,
              tab: 'guides',
              badge: 'Guides',
            });
          } else {
            pushUniqueLink(links, {
              label: 'Open Guides',
              description: 'Check video tutorials hub',
              tab: 'guides',
            });
          }
          if (freshPulse.season?.enabled || freshPulse.freeAccess?.active) {
            pushUniqueLink(links, {
              label: 'Open My Plan & Payments',
              description: freshPulse.freeAccess?.active
                ? 'Free Access is LIVE right now'
                : `${freshPulse.season?.discountPercent ?? 0}% festive discount active`,
              tab: 'subscription',
              badge: freshPulse.freeAccess?.active ? 'Free' : `${freshPulse.season?.discountPercent}% Off`,
            });
          }
          return { ok: true, ...freshPulse };
        }

        case 'getAccountOverview': {
          const b = await ensureBaileys();
          const snap = b.getSnapshot();
          const susp = await checkSuspended();
          return {
            ok: true,
            status: snap.status,
            socketLive: snap.socketLive,
            connectedUser: snap.connectedUser,
            hasSavedSession: snap.hasSavedSession,
            removedFromPhone: snap.removedFromPhone,
            failureCategory: snap.failureCategory || 'none',
            disconnectReason: snap.disconnectReason || null,
            lastError: snap.lastError || null,
            deviceProfile: snap.deviceProfile,
            vaultCount: snap.vaultCount,
            groupsCount: snap.groups.length,
            adminGroupsCount: snap.groups.filter((g) => g.isAdmin).length,
            channelsCount: snap.channels.length,
            channelsLastError: snap.channelsLastError || null,
            scheduledStatusesCount: snap.scheduledStatuses.length,
            accountSuspended: susp.suspended,
            suspensionReason: susp.reason || null,
            subscriptionStatus: accountMeta.subscriptionStatus || null,
            planName: accountMeta.planName || null,
            isLifetime: Boolean(accountMeta.isLifetime),
            remainingLabel: accountMeta.remainingLabel || null,
            pausedByFreeAccess: Boolean(accountMeta.pausedByFreeAccess),
            expiresAt: accountMeta.expiresAt || null,
            recentActivations: accountMeta.recentActivations ?? [],
            switches: {
              autoReplyEnabled: snap.autoReplyConfig.enabled,
              autoReplyRuleCount: snap.autoReplyConfig.rules.length,
              vivAutoSendToDm: Boolean(snap.vivAutoSendToDm),
              statusAutoViewEnabled: snap.statusAutomationConfig.autoViewEnabled,
              statusAutoLikeEnabled: snap.statusAutomationConfig.autoLikeEnabled,
              statusLikeEmoji: snap.statusAutomationConfig.likeEmoji || '💚',
              antiDeleteDirectEnabled: snap.antiDeleteConfig.directChatsEnabled,
              antiDeleteGroupsEnabledCount: Object.values(snap.antiDeleteConfig.groups).filter(Boolean).length,
              antiEditDirectEnabled: snap.antiEditConfig.directChatsEnabled,
              antiEditGroupsEnabledCount: Object.values(snap.antiEditConfig.groups).filter(Boolean).length,
              autoReactGlobalEnabled: snap.autoReactConfig.enabled,
              autoReactEmojiCount: snap.autoReactConfig.emojis.length,
              autoReactGroupsEnabledCount: Object.values(snap.autoReactConfig.groups).filter((g) => g.enabled).length,
              channelAutoReactEnabled: snap.channelAutoReactConfig.enabled,
              channelAutoReactEmojiCount: snap.channelAutoReactConfig.emojis.length,
              greetingsMasterEnabled: snap.groupGreetingsConfig.masterEnabled,
              greetingsGroupsEnabledCount: Object.values(snap.groupGreetingsConfig.groups).filter((g) => g.enabled).length,
              offlineBackupEnabled: Boolean(snap.offlineBackup?.enabled),
              globalMaxWarnings: snap.groupSecurityConfig.policy?.maxWarnings ?? 3,
              spamDelayMs: snap.spamSettings.delayMs,
              spamRunning: snap.spamStatus.running,
            },
            savedSessions: snap.savedSessions.slice(0, 5).map((s) => ({
              name: s.name,
              status: s.status,
              statusDetail: s.statusDetail,
              canReconnectWithoutCode: s.canReconnectWithoutCode,
            })),
          };
        }

        case 'searchGroups': {
          const b = await ensureBaileys();
          const snap = b.getSnapshot();
          const query = typeof rawArgs.query === 'string' ? rawArgs.query.trim() : '';
          if (!query) {
            return {
              ok: true,
              totalGroups: snap.groups.length,
              groups: snap.groups.slice(0, 30).map((g) => ({
                jid: g.jid,
                name: g.subject,
                isAdmin: Boolean(g.isAdmin),
                participantCount: g.participantCount ?? 0,
                autoReact: snap.autoReactConfig.groups[g.jid] || { enabled: false, mode: 'all' },
                antiDelete: Boolean(snap.antiDeleteConfig.groups[g.jid]),
                antiEdit: Boolean(snap.antiEditConfig.groups[g.jid]),
                greetingsEnabled: Boolean(snap.groupGreetingsConfig.groups[g.jid]?.enabled),
              })),
            };
          }
          const matched = matchEntitiesByQuery(
            snap.groups.map((g) => ({
              jid: g.jid,
              name: g.subject,
              isAdmin: Boolean(g.isAdmin),
              participantCount: g.participantCount ?? 0,
            })),
            query
          );
          if (matched.uniqueMatch) {
            pushUniqueLink(links, {
              label: `Open ${matched.uniqueMatch.name}`,
              description: matched.uniqueMatch.isAdmin
                ? 'Jump to group settings (Admin)'
                : 'Jump to group settings',
              tab: 'groups',
              groupJid: matched.uniqueMatch.jid,
              groupName: matched.uniqueMatch.name,
              badge: matched.uniqueMatch.isAdmin ? 'Admin' : 'Group',
            });
          }
          return {
            ok: true,
            query,
            ambiguous: matched.ambiguous,
            uniqueMatch: matched.uniqueMatch,
            matches: matched.matches.map((m) => ({
              ...m,
              autoReact: snap.autoReactConfig.groups[m.jid] || { enabled: false, mode: 'all' },
              antiDelete: Boolean(snap.antiDeleteConfig.groups[m.jid]),
              antiEdit: Boolean(snap.antiEditConfig.groups[m.jid]),
              greetingsEnabled: Boolean(snap.groupGreetingsConfig.groups[m.jid]?.enabled),
              security: snap.groupSecurityConfig.groups[m.jid] || null,
            })),
          };
        }

        case 'getChannels': {
          const b = await ensureBaileys();
          const snap = b.getSnapshot();
          const query = typeof rawArgs.query === 'string' ? rawArgs.query.trim() : '';
          const mapped = snap.channels.map((c) => ({
            jid: c.jid,
            name: c.name || c.jid,
            subscribers: c.subscribers ?? 0,
            enabled:
              typeof snap.channelAutoReactConfig.channels[c.jid] === 'boolean'
                ? snap.channelAutoReactConfig.channels[c.jid]
                : snap.channelAutoReactConfig.reactToAllByDefault,
          }));
          if (!query) {
            return {
              ok: true,
              globalEnabled: snap.channelAutoReactConfig.enabled,
              reactToAllByDefault: snap.channelAutoReactConfig.reactToAllByDefault,
              emojis: snap.channelAutoReactConfig.emojis,
              totalChannels: mapped.length,
              channelsLastError: snap.channelsLastError || null,
              channels: mapped.slice(0, 30),
            };
          }
          const matched = matchEntitiesByQuery(
            mapped.map((c) => ({ jid: c.jid, name: c.name, participantCount: c.subscribers })),
            query
          );
          return {
            ok: true,
            query,
            ambiguous: matched.ambiguous,
            uniqueMatch: matched.uniqueMatch,
            matches: matched.matches.map((m) => ({
              ...m,
              enabled: mapped.find((c) => c.jid === m.jid)?.enabled ?? false,
            })),
          };
        }

        case 'getLogs': {
          const b = await ensureBaileys();
          const snap = b.getSnapshot();
          const category = String(rawArgs.category || 'viv');
          const limit = Math.min(20, Math.max(1, Number(rawArgs.limit) || 10));
          switch (category) {
            case 'viv':
              return { ok: true, category, entries: snap.vivLogs.slice(0, limit) };
            case 'antiDelete':
              return { ok: true, category, entries: snap.antiDeleteLogs.slice(0, limit) };
            case 'antiEdit':
              return { ok: true, category, entries: snap.antiEditLogs.slice(0, limit) };
            case 'autoReply':
              return { ok: true, category, entries: snap.autoReplyLogs.slice(0, limit) };
            case 'status':
              return { ok: true, category, entries: snap.statusAutomationLogs.slice(0, limit) };
            case 'channelReact':
              return { ok: true, category, entries: snap.channelAutoReactLogs.slice(0, limit) };
            case 'autoReact':
              return { ok: true, category, entries: snap.autoReactLogs.slice(0, limit) };
            case 'greetings':
              return { ok: true, category, entries: snap.greetingLogs.slice(0, limit) };
            case 'security':
              return { ok: true, category, entries: snap.groupSecurityLogs.slice(0, limit) };
            default:
              return { ok: false, error: `Unknown log category: ${category}` };
          }
        }

        case 'getSubscriptionAndPayments': {
          const [dashboard, ordersRes, plansRes, freeState, susp] = await Promise.all([
            getCustomerSubscriptionDashboard(params.user, params.sessionHooks),
            getCustomerPaymentOrders(params.user).catch(() => ({ orders: [], activeOrder: null })),
            getPlans(false).catch(() => ({ plans: [] })),
            getFreeAccessState().catch(() => null),
            isAccountSuspended(params.user.uid).catch(() => ({ suspended: false, reason: null })),
          ]);
          const pendingOrdersCount = (ordersRes.orders ?? []).filter(
            (o) => o.status === 'pending' || o.status === 'awaiting_transfer'
          ).length;
          accountMeta = buildAccountMetaFromDashboard({
            susp,
            dash: dashboard,
            pendingOrdersCount,
            freeState,
          });
          accountMetaCache.set(params.user.uid, accountMeta);

          const subStatus = dashboard.subscription?.status;
          if (
            dashboard.accountSuspended ||
            subStatus === 'expired' ||
            subStatus === 'trial_expired'
          ) {
            pushUniqueLink(links, {
              label: 'Open My Plan & Payments',
              description: 'Renew your plan or redeem a licence key',
              tab: 'subscription',
              badge: dashboard.accountSuspended ? 'Suspended' : 'Renew',
            });
          }
          return {
            ok: true,
            isAdmin: dashboard.isAdmin,
            accountSuspended: dashboard.accountSuspended,
            suspensionReason: dashboard.suspensionReason || null,
            subscription: dashboard.subscription,
            remainingLabel: accountMeta.remainingLabel,
            pausedByFreeAccess: accountMeta.pausedByFreeAccess,
            freeAccessActive: Boolean(freeState?.active),
            recentActivations: accountMeta.recentActivations,
            activationHistory: (dashboard.activationHistory ?? []).slice(0, 10),
            plans: plansRes.plans.slice(0, 10),
            activeOrder: ordersRes.activeOrder ?? null,
            recentPaymentOrders: (ordersRes.orders ?? []).slice(0, 6),
          };
        }

        case 'getPaymentPlansAndBankDetails': {
          const [plansRes, bankRes] = await Promise.all([
            getPlans(false).catch(() => ({ plans: [] })),
            getBankPaymentDetails().catch(() => ({ details: null, adminConfigured: false })),
          ]);
          pushUniqueLink(links, {
            label: 'Open Subscription & Licence',
            description: 'View plans, bank account, or upload transfer details',
            tab: 'subscription',
            badge: 'Plans',
          });
          return {
            ok: true,
            plans: plansRes.plans.map((p) => ({
              id: p.id,
              name: p.name,
              price: p.price,
              currency: p.currency,
              durationDays: p.durationDays,
              description: p.description,
              active: p.active,
            })),
            bankDetails: bankRes.details?.configured
              ? {
                  configured: true,
                  bankName: bankRes.details.bankName,
                  accountName: bankRes.details.accountName,
                  accountNumber: bankRes.details.accountNumber,
                  instructions: bankRes.details.instructions || null,
                }
              : { configured: false, note: 'Bank account details are not configured yet — offer admin support.' },
          };
        }

        case 'createPaymentOrder': {
          const blocked = await ensureWritable(name);
          if (blocked) return { ok: false, error: blocked };
          const planId = typeof rawArgs.planId === 'string' ? rawArgs.planId.trim() : '';
          if (!planId) return { ok: false, error: 'planId is required.' };
          if (rawArgs.confirmed !== true) {
            return {
              ok: false,
              requiresConfirmation: true,
              error: 'Ask the user to confirm the exact plan name, duration, and price first before creating the payment order.',
            };
          }
          const created = await createPaymentOrder(params.user, planId);
          invalidateAccountMetaCache(params.user.uid);
          const bankRes = await getBankPaymentDetails().catch(() => ({ details: null }));
          subscriptionChanged = true;
          const summary = `Started payment order ${created.order.id} (${created.order.planName})`;
          executedActions.push({ tool: name, summary, ok: true });
          pushUniqueLink(links, {
            label: 'Open Subscription to Track Order',
            description: `Order ${created.order.id} · ${created.order.currency} ${created.order.expectedAmount}`,
            tab: 'subscription',
            badge: '5-min window',
          });
          return {
            ok: true,
            order: created.order,
            bankDetails: bankRes.details?.configured
              ? {
                  bankName: bankRes.details.bankName,
                  accountName: bankRes.details.accountName,
                  accountNumber: bankRes.details.accountNumber,
                }
              : null,
            summary,
          };
        }

        case 'submitPaymentTransferDetails': {
          const blocked = await ensureWritable(name);
          if (blocked) return { ok: false, error: blocked };
          const orderId = typeof rawArgs.orderId === 'string' ? rawArgs.orderId.trim() : '';
          const senderAccountName =
            typeof rawArgs.senderAccountName === 'string' ? rawArgs.senderAccountName.trim() : '';
          if (!orderId || !senderAccountName) {
            return { ok: false, error: 'orderId and senderAccountName are required.' };
          }
          if (rawArgs.confirmed !== true) {
            return {
              ok: false,
              requiresConfirmation: true,
              error: 'Ask the user to double-check sender account name, bank, and reference before submitting.',
            };
          }
          const submitted = await submitPaymentOrderTransfer(params.user, orderId, {
            senderAccountName,
            senderName: typeof rawArgs.senderName === 'string' ? rawArgs.senderName.trim() : undefined,
            senderBank: typeof rawArgs.senderBank === 'string' ? rawArgs.senderBank.trim() : undefined,
            transactionReference:
              typeof rawArgs.transactionReference === 'string'
                ? rawArgs.transactionReference.trim()
                : undefined,
          });
          invalidateAccountMetaCache(params.user.uid);
          subscriptionChanged = true;
          const summary = `Submitted payment proof for order ${submitted.id}`;
          executedActions.push({ tool: name, summary, ok: true });
          pushUniqueLink(links, {
            label: 'View Pending Payment Order',
            description: 'Track admin approval status live',
            tab: 'subscription',
            badge: 'Pending',
          });
          return { ok: true, order: submitted, summary };
        }

        case 'redeemLicenseCode': {
          const blocked = await ensureWritable(name);
          if (blocked) return { ok: false, error: blocked };
          const code = typeof rawArgs.code === 'string' ? rawArgs.code.trim() : '';
          if (!code) return { ok: false, error: 'Provide the licence code string.' };
          if (rawArgs.confirmed !== true) {
            return {
              ok: false,
              requiresConfirmation: true,
              error: 'Confirm the exact licence code with the user first.',
            };
          }
          const b = await ensureBaileys();
          const result = await redeemLicenseCode(params.user, code, b, params.sessionHooks);
          invalidateAccountMetaCache(params.user.uid);
          subscriptionChanged = true;
          stateChanged = true;
          const summary = 'Redeemed licence code';
          executedActions.push({ tool: name, summary, ok: true });
          pushUniqueLink(links, {
            label: 'Open Subscription & Licence',
            description: 'View your updated active licence time',
            tab: 'subscription',
            badge: 'Active',
          });
          return { ok: true, result, summary };
        }

        case 'getNotifications': {
          const adminFlag = await isUserAdmin(params.user.uid, params.user);
          const data = await listNotificationsForUser({
            uid: params.user.uid,
            isAdmin: adminFlag,
            limitCount: 15,
          });
          return {
            ok: true,
            unreadCount: data.unreadCount ?? 0,
            notifications: (data.notifications ?? []).slice(0, 10).map((n) => ({
              title: n.title,
              message: n.message,
              type: n.type,
              read: n.read,
              createdAt: n.createdAt,
            })),
          };
        }

        case 'getCommandDirectory': {
          const b = await ensureBaileys();
          const snap = b.getSnapshot();
          const menu = buildBotMenuText({
            autoReactEmojiCount: snap.autoReactConfig.emojis.length,
            autoReactEnabledGroups: Object.values(snap.autoReactConfig.groups).filter((g) => g.enabled).length,
            totalGroups: snap.groups.length,
            antiDeleteDirectEnabled: snap.antiDeleteConfig.directChatsEnabled,
            antiDeleteEnabledGroups: Object.values(snap.antiDeleteConfig.groups).filter(Boolean).length,
            antiEditDirectEnabled: snap.antiEditConfig.directChatsEnabled,
            antiEditEnabledGroups: Object.values(snap.antiEditConfig.groups).filter(Boolean).length,
            statusAutoViewEnabled: snap.statusAutomationConfig.autoViewEnabled,
            statusAutoLikeEnabled: snap.statusAutomationConfig.autoLikeEnabled,
            statusLikeEmoji: snap.statusAutomationConfig.likeEmoji || '💚',
            autoReplyEnabled: snap.autoReplyConfig.enabled,
            autoReplyRuleCount: snap.autoReplyConfig.rules.length,
            greetingEnabledGroups: Object.values(snap.groupGreetingsConfig.groups).filter((g) => g.enabled).length,
            vivAutoSendToDm: Boolean(snap.vivAutoSendToDm),
            fakeOnlineEnabled: (snap.fakeTypingConfig ?? DEFAULT_FAKE_TYPING_CONFIG).onlineEnabled,
            fakeTypingSummary: formatFakeTypingSummary(
              snap.fakeTypingConfig ?? DEFAULT_FAKE_TYPING_CONFIG
            ),
            botName: snap.connectedUser?.name || undefined,
            isGroupAdmin: true,
          });
          return { ok: true, menu };
        }

        case 'setAutoReplyEnabled': {
          const blocked = await ensureWritable(name);
          if (blocked) return { ok: false, error: blocked };
          const enabled = Boolean(rawArgs.enabled);
          const b = await ensureBaileys();
          await b.updateAutoReplyEnabled(enabled);
          stateChanged = true;
          const summary = `Auto-Reply turned ${enabled ? 'ON' : 'OFF'}`;
          executedActions.push({ tool: name, summary, ok: true });
          pushUniqueLink(links, {
            label: 'Open Auto-Reply Settings',
            description: 'Review rules & recent replies',
            tab: 'autoreply',
            badge: enabled ? 'ON' : 'OFF',
          });
          return { ok: true, enabled, summary };
        }

        case 'listAutoReplyRules': {
          const b = await ensureBaileys();
          const snap = b.getSnapshot();
          return {
            ok: true,
            enabled: snap.autoReplyConfig.enabled,
            rules: snap.autoReplyConfig.rules,
          };
        }

        case 'upsertAutoReplyRule': {
          const blocked = await ensureWritable(name);
          if (blocked) return { ok: false, error: blocked };
          const b = await ensureBaileys();
          const ruleId = typeof rawArgs.ruleId === 'string' ? rawArgs.ruleId.trim() : '';
          const patch = {
            ...(typeof rawArgs.trigger === 'string' ? { trigger: rawArgs.trigger } : {}),
            ...(typeof rawArgs.reply === 'string' ? { reply: rawArgs.reply } : {}),
            ...(typeof rawArgs.enabled === 'boolean' ? { enabled: rawArgs.enabled } : {}),
            ...(typeof rawArgs.matchMode === 'string' ? { matchMode: rawArgs.matchMode as AutoReplyMatchMode } : {}),
            ...(typeof rawArgs.scope === 'string' ? { scope: rawArgs.scope as AutoReplyScope } : {}),
            ...(typeof rawArgs.groupReplyMode === 'string'
              ? { groupReplyMode: rawArgs.groupReplyMode as AutoReplyGroupMode }
              : {}),
            ...(typeof rawArgs.groupOnlyWhenReplied === 'boolean'
              ? { groupOnlyWhenReplied: rawArgs.groupOnlyWhenReplied }
              : {}),
            ...(typeof rawArgs.cooldownSeconds === 'number' ? { cooldownSeconds: rawArgs.cooldownSeconds } : {}),
            ...(typeof rawArgs.caseSensitive === 'boolean' ? { caseSensitive: rawArgs.caseSensitive } : {}),
          };
          if (ruleId) {
            await b.updateAutoReplyRule(ruleId, patch);
            stateChanged = true;
            const summary = `Updated Auto-Reply rule${patch.trigger ? ` "${patch.trigger}"` : ''}`;
            executedActions.push({ tool: name, summary, ok: true });
            return { ok: true, updated: true, summary };
          }
          await b.addAutoReplyRule(patch);
          stateChanged = true;
          const summary = `Added Auto-Reply rule "${patch.trigger || 'new rule'}"`;
          executedActions.push({ tool: name, summary, ok: true });
          return { ok: true, created: true, summary };
        }

        case 'deleteAutoReplyRule': {
          const blocked = await ensureWritable(name);
          if (blocked) return { ok: false, error: blocked };
          const ruleId = typeof rawArgs.ruleId === 'string' ? rawArgs.ruleId.trim() : '';
          if (!ruleId) return { ok: false, error: 'ruleId is required.' };
          if (rawArgs.confirmed === false) {
            return { ok: false, requiresConfirmation: true, error: 'Confirm which rule to delete first.' };
          }
          const b = await ensureBaileys();
          await b.deleteAutoReplyRule(ruleId);
          stateChanged = true;
          const summary = 'Deleted Auto-Reply rule';
          executedActions.push({ tool: name, summary, ok: true });
          return { ok: true, summary };
        }

        case 'setStatusAutomation': {
          const blocked = await ensureWritable(name);
          if (blocked) return { ok: false, error: blocked };
          const b = await ensureBaileys();
          const patch: Record<string, unknown> = {};
          const parts: string[] = [];
          if (typeof rawArgs.autoViewEnabled === 'boolean') {
            patch.autoViewEnabled = rawArgs.autoViewEnabled;
            parts.push(`Auto-View ${rawArgs.autoViewEnabled ? 'ON' : 'OFF'}`);
          }
          if (typeof rawArgs.autoLikeEnabled === 'boolean') {
            patch.autoLikeEnabled = rawArgs.autoLikeEnabled;
            parts.push(`Auto-Like ${rawArgs.autoLikeEnabled ? 'ON' : 'OFF'}`);
          }
          if (typeof rawArgs.likeEmoji === 'string' && rawArgs.likeEmoji.trim()) {
            patch.likeEmoji = rawArgs.likeEmoji.trim();
            parts.push(`Emoji ${rawArgs.likeEmoji.trim()}`);
          }
          if (parts.length === 0) {
            return { ok: false, error: 'Specify autoViewEnabled, autoLikeEnabled, or likeEmoji.' };
          }
          await b.updateStatusAutomation(patch);
          stateChanged = true;
          const summary = `Status: ${parts.join(', ')}`;
          executedActions.push({ tool: name, summary, ok: true });
          return { ok: true, summary };
        }

        case 'manageScheduledStatuses': {
          const b = await ensureBaileys();
          const action = String(rawArgs.action || 'list');
          if (action === 'list') {
            return { ok: true, scheduledStatuses: b.getSnapshot().scheduledStatuses };
          }
          const blocked = await ensureWritable(name);
          if (blocked) return { ok: false, error: blocked };
          const scheduleId = typeof rawArgs.scheduleId === 'string' ? rawArgs.scheduleId.trim() : '';
          if (!scheduleId) return { ok: false, error: 'scheduleId is required.' };
          if (action === 'set_time') {
            const iso = typeof rawArgs.scheduledForIso === 'string' ? rawArgs.scheduledForIso.trim() : '';
            if (!iso) return { ok: false, error: 'scheduledForIso is required.' };
            await b.setScheduledStatusTime(scheduleId, iso);
          } else if (action === 'post_now') {
            await b.triggerScheduledStatusNow(scheduleId);
          } else if (action === 'cancel') {
            await b.cancelScheduledStatus(scheduleId);
          } else if (action === 'delete') {
            await b.deleteScheduledStatus(scheduleId);
          } else {
            return { ok: false, error: `Unknown schedule action: ${action}` };
          }
          stateChanged = true;
          const summary = `Scheduled status ${action.replace('_', ' ')}`;
          executedActions.push({ tool: name, summary, ok: true });
          return { ok: true, summary };
        }

        case 'setVivAutoCapture': {
          const blocked = await ensureWritable(name);
          if (blocked) return { ok: false, error: blocked };
          const enabled = Boolean(rawArgs.enabled);
          const b = await ensureBaileys();
          await b.updateVivAutoSendToDm(enabled);
          stateChanged = true;
          const summary = `Auto-Capture View-Once ${enabled ? 'ON' : 'OFF'}`;
          executedActions.push({ tool: name, summary, ok: true });
          return { ok: true, enabled, summary };
        }

        case 'setFakeTyping': {
          const blocked = await ensureWritable(name);
          if (blocked) return { ok: false, error: blocked };
          const patch: Record<string, boolean> = {};
          for (const key of [
            'onlineEnabled',
            'enabled',
            'directEnabled',
            'groupEveryone',
            'groupReplyTo',
            'groupTagAll',
            'groupMention',
          ] as const) {
            if (typeof rawArgs[key] === 'boolean') {
              patch[key] = rawArgs[key] as boolean;
            }
          }
          if (Object.keys(patch).length === 0) {
            return { ok: false, error: 'Specify at least one Fake Online or Fake Typing setting to change.' };
          }
          const b = await ensureBaileys();
          const currentCfg = b.getSnapshot().fakeTypingConfig ?? DEFAULT_FAKE_TYPING_CONFIG;
          if (
            patch.enabled === true &&
            patch.onlineEnabled !== true &&
            !currentCfg.onlineEnabled
          ) {
            return {
              ok: false,
              fakeTypingConfig: currentCfg,
              error: 'Fake Typing cannot be turned ON while Fake Online is OFF. Ask the user if they want to turn Fake Online ON first (or pass onlineEnabled: true).',
            };
          }
          const updatedSnap = await b.updateFakeTyping(patch);
          stateChanged = true;
          const summary = `Fake Online & Typing: ${formatFakeTypingSummary(updatedSnap.fakeTypingConfig)}`;
          executedActions.push({ tool: name, summary, ok: true });
          pushUniqueLink(links, {
            label: 'Open Bot (Fake Online & Typing)',
            description: 'Review Fake Online and Fake Typing switches',
            tab: 'automation',
            badge: updatedSnap.fakeTypingConfig.onlineEnabled ? 'ON' : 'OFF',
          });
          return { ok: true, fakeTypingConfig: updatedSnap.fakeTypingConfig, summary };
        }

        case 'setAntiDelete': {
          const blocked = await ensureWritable(name);
          if (blocked) return { ok: false, error: blocked };
          const b = await ensureBaileys();
          const snap = b.getSnapshot();
          const parts: string[] = [];
          if (typeof rawArgs.directEnabled === 'boolean') {
            await b.updateAntiDeleteDirect(rawArgs.directEnabled);
            parts.push(`1v1 ${rawArgs.directEnabled ? 'ON' : 'OFF'}`);
          }
          if (rawArgs.applyToAllGroups && typeof rawArgs.groupEnabled === 'boolean') {
            const jids = snap.groups.map((g) => g.jid);
            await b.bulkUpdateAntiDeleteGroups({ jids, enabled: rawArgs.groupEnabled });
            parts.push(`All ${jids.length} groups ${rawArgs.groupEnabled ? 'ON' : 'OFF'}`);
          } else if (typeof rawArgs.groupJid === 'string' && typeof rawArgs.groupEnabled === 'boolean') {
            await b.updateAntiDeleteGroup(rawArgs.groupJid, rawArgs.groupEnabled);
            const gName = findGroupName(snap, rawArgs.groupJid);
            parts.push(`${gName} ${rawArgs.groupEnabled ? 'ON' : 'OFF'}`);
            pushUniqueLink(links, {
              label: `Open ${gName}`,
              description: 'View group Anti-Delete setting',
              tab: 'groups',
              groupJid: rawArgs.groupJid,
              groupName: gName,
            });
          }
          if (parts.length === 0) return { ok: false, error: 'Specify directEnabled or group target.' };
          stateChanged = true;
          const summary = `Anti-Delete: ${parts.join(', ')}`;
          executedActions.push({ tool: name, summary, ok: true });
          return { ok: true, summary };
        }

        case 'setAntiEdit': {
          const blocked = await ensureWritable(name);
          if (blocked) return { ok: false, error: blocked };
          const b = await ensureBaileys();
          const snap = b.getSnapshot();
          const parts: string[] = [];
          if (typeof rawArgs.directEnabled === 'boolean') {
            await b.updateAntiEditDirect(rawArgs.directEnabled);
            parts.push(`1v1 ${rawArgs.directEnabled ? 'ON' : 'OFF'}`);
          }
          if (rawArgs.applyToAllGroups && typeof rawArgs.groupEnabled === 'boolean') {
            const jids = snap.groups.map((g) => g.jid);
            await b.bulkUpdateAntiEditGroups({ jids, enabled: rawArgs.groupEnabled });
            parts.push(`All ${jids.length} groups ${rawArgs.groupEnabled ? 'ON' : 'OFF'}`);
          } else if (typeof rawArgs.groupJid === 'string' && typeof rawArgs.groupEnabled === 'boolean') {
            await b.updateAntiEditGroup(rawArgs.groupJid, rawArgs.groupEnabled);
            const gName = findGroupName(snap, rawArgs.groupJid);
            parts.push(`${gName} ${rawArgs.groupEnabled ? 'ON' : 'OFF'}`);
            pushUniqueLink(links, {
              label: `Open ${gName}`,
              description: 'View group Anti-Edit setting',
              tab: 'groups',
              groupJid: rawArgs.groupJid,
              groupName: gName,
            });
          }
          if (parts.length === 0) return { ok: false, error: 'Specify directEnabled or group target.' };
          stateChanged = true;
          const summary = `Anti-Edit: ${parts.join(', ')}`;
          executedActions.push({ tool: name, summary, ok: true });
          return { ok: true, summary };
        }

        case 'setAutoReactGlobal': {
          const blocked = await ensureWritable(name);
          if (blocked) return { ok: false, error: blocked };
          const enabled = Boolean(rawArgs.enabled);
          const b = await ensureBaileys();
          await b.updateAutoReactGlobal(enabled);
          stateChanged = true;
          const summary = `Universal Group Auto-React ${enabled ? 'ON' : 'OFF'}`;
          executedActions.push({ tool: name, summary, ok: true });
          return { ok: true, enabled, summary };
        }

        case 'setAutoReactGroup': {
          const blocked = await ensureWritable(name);
          if (blocked) return { ok: false, error: blocked };
          const groupJid = typeof rawArgs.groupJid === 'string' ? rawArgs.groupJid.trim() : '';
          if (!groupJid.endsWith('@g.us')) return { ok: false, error: 'Valid @g.us group JID required.' };
          const b = await ensureBaileys();
          const snap = b.getSnapshot();
          const patch: { enabled?: boolean; mode?: AutoReactMode } = {};
          if (typeof rawArgs.enabled === 'boolean') patch.enabled = rawArgs.enabled;
          if (rawArgs.mode === 'all' || rawArgs.mode === 'reply_or_mention') patch.mode = rawArgs.mode;
          await b.updateAutoReactGroup(groupJid, patch);
          stateChanged = true;
          const gName = findGroupName(snap, groupJid);
          const summary = `Group Auto-React updated for ${gName}`;
          executedActions.push({ tool: name, summary, ok: true });
          pushUniqueLink(links, {
            label: `Open ${gName}`,
            description: 'Open this group’s Auto-React controls',
            tab: 'groups',
            groupJid,
            groupName: gName,
          });
          return {
            ok: true,
            groupName: gName,
            globalAutoReactOn: snap.autoReactConfig.enabled,
            note: snap.autoReactConfig.enabled
              ? undefined
              : 'Saved! Note that Universal Group Auto-React is currently OFF, so reactions won’t fire until it is turned ON.',
            summary,
          };
        }

        case 'setGroupEmojis': {
          const blocked = await ensureWritable(name);
          if (blocked) return { ok: false, error: blocked };
          const b = await ensureBaileys();
          const snap = b.getSnapshot();
          const nextEmojis = rawArgs.randomize
            ? pickRandomEmojis(snap.autoReactConfig.emojis, MAX_AUTO_REACT_EMOJIS)
            : Array.isArray(rawArgs.emojis)
            ? rawArgs.emojis.map(String)
            : [];
          if (nextEmojis.length === 0) return { ok: false, error: 'Provide emojis or set randomize=true.' };
          const updated = await b.updateAutoReactEmojis(nextEmojis);
          stateChanged = true;
          const summary = rawArgs.randomize
            ? `Randomized ${updated.autoReactConfig.emojis.length} Group Auto-React emojis`
            : `Updated Group Auto-React emojis (${updated.autoReactConfig.emojis.length})`;
          executedActions.push({ tool: name, summary, ok: true });
          return { ok: true, emojis: updated.autoReactConfig.emojis, summary };
        }

        case 'setChannelAutoReact': {
          const blocked = await ensureWritable(name);
          if (blocked) return { ok: false, error: blocked };
          const b = await ensureBaileys();
          const snap = b.getSnapshot();
          const parts: string[] = [];
          if (typeof rawArgs.bulkAllChannelsEnabled === 'boolean') {
            await b.bulkUpdateChannelAutoReact({ enabled: rawArgs.bulkAllChannelsEnabled });
            parts.push(`All channels ${rawArgs.bulkAllChannelsEnabled ? 'ON' : 'OFF'}`);
          } else if (typeof rawArgs.enabled === 'boolean') {
            await b.updateChannelAutoReact({ enabled: rawArgs.enabled });
            parts.push(`Global ${rawArgs.enabled ? 'ON' : 'OFF'}`);
          }
          if (rawArgs.randomizeEmojis) {
            const next = pickRandomEmojis(snap.channelAutoReactConfig.emojis, MAX_AUTO_REACT_EMOJIS);
            await b.updateChannelAutoReact({ emojis: next });
            parts.push(`Randomized ${next.length} emojis`);
          } else if (Array.isArray(rawArgs.emojis) && rawArgs.emojis.length > 0) {
            await b.updateChannelAutoReact({ emojis: rawArgs.emojis.map(String) });
            parts.push('Updated emojis');
          }
          if (parts.length === 0) return { ok: false, error: 'No channel auto-react change specified.' };
          stateChanged = true;
          const summary = `Channel Auto-React: ${parts.join(', ')}`;
          executedActions.push({ tool: name, summary, ok: true });
          return { ok: true, summary };
        }

        case 'setChannelAutoReactItem': {
          const blocked = await ensureWritable(name);
          if (blocked) return { ok: false, error: blocked };
          const channelJid = typeof rawArgs.channelJid === 'string' ? rawArgs.channelJid.trim() : '';
          const enabled = Boolean(rawArgs.enabled);
          const b = await ensureBaileys();
          const snap = b.getSnapshot();
          await b.updateChannelAutoReactChannel(channelJid, enabled);
          stateChanged = true;
          const cName = findChannelName(snap, channelJid);
          const summary = `Channel "${cName}" Auto-React ${enabled ? 'ON' : 'OFF'}`;
          executedActions.push({ tool: name, summary, ok: true });
          return { ok: true, channelName: cName, enabled, summary };
        }

        case 'setGreetingsMaster': {
          const blocked = await ensureWritable(name);
          if (blocked) return { ok: false, error: blocked };
          const enabled = Boolean(rawArgs.enabled);
          const b = await ensureBaileys();
          await b.updateGroupGreetingsMaster(enabled);
          stateChanged = true;
          const summary = `Greetings Master ${enabled ? 'ON' : 'OFF'}`;
          executedActions.push({ tool: name, summary, ok: true });
          return { ok: true, enabled, summary };
        }

        case 'setGroupGreeting': {
          const blocked = await ensureWritable(name);
          if (blocked) return { ok: false, error: blocked };
          const groupJid = typeof rawArgs.groupJid === 'string' ? rawArgs.groupJid.trim() : '';
          const b = await ensureBaileys();
          const snap = b.getSnapshot();
          const patch: Record<string, unknown> = {};
          if (typeof rawArgs.enabled === 'boolean') patch.enabled = rawArgs.enabled;
          if (typeof rawArgs.welcomeEnabled === 'boolean') patch.welcomeEnabled = rawArgs.welcomeEnabled;
          if (typeof rawArgs.goodbyeEnabled === 'boolean') patch.goodbyeEnabled = rawArgs.goodbyeEnabled;
          if (typeof rawArgs.welcomeTemplate === 'string') patch.welcomeTemplate = rawArgs.welcomeTemplate;
          if (typeof rawArgs.goodbyeTemplate === 'string') patch.goodbyeTemplate = rawArgs.goodbyeTemplate;
          await b.updateGroupGreetingSettings(groupJid, patch);
          stateChanged = true;
          const gName = findGroupName(snap, groupJid);
          const summary = `Updated greetings for ${gName}`;
          executedActions.push({ tool: name, summary, ok: true });
          pushUniqueLink(links, {
            label: `Open ${gName}`,
            description: 'Review Welcome & Goodbye messages',
            tab: 'groups',
            groupJid,
            groupName: gName,
          });
          return {
            ok: true,
            groupName: gName,
            masterEnabled: snap.groupGreetingsConfig.masterEnabled,
            note: snap.groupGreetingsConfig.masterEnabled
              ? undefined
              : 'Saved! Note that Greetings Master is currently OFF, so messages won’t send until it is turned ON.',
            summary,
          };
        }

        case 'setGroupSecurity': {
          const blocked = await ensureWritable(name);
          if (blocked) return { ok: false, error: blocked };
          const groupJid = typeof rawArgs.groupJid === 'string' ? rawArgs.groupJid.trim() : '';
          const b = await ensureBaileys();
          const snap = b.getSnapshot();
          const patch: Record<string, unknown> = {};
          if (typeof rawArgs.antiLinkEnabled === 'boolean') patch.antiLinkEnabled = rawArgs.antiLinkEnabled;
          if (typeof rawArgs.antiSpamEnabled === 'boolean') patch.antiSpamEnabled = rawArgs.antiSpamEnabled;
          if (typeof rawArgs.antiBotEnabled === 'boolean') patch.antiBotEnabled = rawArgs.antiBotEnabled;
          if (typeof rawArgs.antiStatusEnabled === 'boolean') patch.antiStatusEnabled = rawArgs.antiStatusEnabled;
          if (typeof rawArgs.warnLimit === 'number') patch.warnLimit = rawArgs.warnLimit;
          await b.updateGroupSecurity(groupJid, patch);
          stateChanged = true;
          const gName = findGroupName(snap, groupJid);
          const summary = `Updated security for ${gName}`;
          executedActions.push({ tool: name, summary, ok: true });
          pushUniqueLink(links, {
            label: `Open ${gName}`,
            description: 'Review group security & warnings',
            tab: 'groups',
            groupJid,
            groupName: gName,
          });
          return { ok: true, groupName: gName, summary };
        }

        case 'setModerationMaxWarnings': {
          const blocked = await ensureWritable(name);
          if (blocked) return { ok: false, error: blocked };
          const maxWarnings = Math.floor(Number(rawArgs.maxWarnings));
          if (!Number.isFinite(maxWarnings) || maxWarnings < 1 || maxWarnings > 20) {
            return { ok: false, error: 'maxWarnings must be a number between 1 and 20.' };
          }
          const b = await ensureBaileys();
          await b.updateUnifiedModerationPolicy({ maxWarnings });
          stateChanged = true;
          const summary = `Updated default max warnings to ${maxWarnings}`;
          executedActions.push({ tool: name, summary, ok: true });
          return { ok: true, maxWarnings, summary };
        }

        case 'clearGroupWarnings': {
          const blocked = await ensureWritable(name);
          if (blocked) return { ok: false, error: blocked };
          const groupJid = typeof rawArgs.groupJid === 'string' ? rawArgs.groupJid.trim() : '';
          if (!groupJid.endsWith('@g.us')) return { ok: false, error: 'Valid @g.us group JID required.' };
          const b = await ensureBaileys();
          const snap = b.getSnapshot();
          const grp = snap.groups.find((g) => g.jid === groupJid);
          if (grp && !grp.isAdmin) {
            return { ok: false, error: 'Only group admins can clear warnings for this group.' };
          }
          const memberJid =
            typeof rawArgs.memberJid === 'string' && rawArgs.memberJid.trim()
              ? rawArgs.memberJid.trim()
              : undefined;
          await b.clearGroupWarnings(groupJid, memberJid);
          stateChanged = true;
          const gName = findGroupName(snap, groupJid);
          const summary = memberJid ? `Cleared warning in ${gName}` : `Cleared all warnings in ${gName}`;
          executedActions.push({ tool: name, summary, ok: true });
          return { ok: true, summary };
        }

        case 'manageSpamControls': {
          const blocked = await ensureWritable(name);
          if (blocked) return { ok: false, error: blocked };
          const b = await ensureBaileys();
          const parts: string[] = [];
          if (rawArgs.stopActive) {
            b.stopActiveSpam();
            parts.push('Stopped active spam burst');
          }
          if (typeof rawArgs.delayMs === 'number' && Number.isFinite(rawArgs.delayMs)) {
            await b.updateSpamSettings({ delayMs: rawArgs.delayMs });
            parts.push(`Set spam delay to ${Math.round(rawArgs.delayMs)}ms`);
          }
          if (parts.length === 0) return { ok: false, error: 'Specify stopActive or delayMs.' };
          stateChanged = true;
          const summary = parts.join(', ');
          executedActions.push({ tool: name, summary, ok: true });
          return { ok: true, summary };
        }

        case 'manageOfflineBackup': {
          const blocked = await ensureWritable(name);
          if (blocked) return { ok: false, error: blocked };
          const b = await ensureBaileys();
          const parts: string[] = [];
          if (typeof rawArgs.enabled === 'boolean') {
            await b.updateOfflineBackupEnabled(rawArgs.enabled);
            parts.push(`Offline backup ${rawArgs.enabled ? 'ON' : 'OFF'}`);
          }
          if (rawArgs.runNow) {
            await b.runOfflineBackupCatchUpNow();
            parts.push('Ran catch-up backup');
          }
          if (parts.length === 0) return { ok: false, error: 'Specify enabled or runNow.' };
          stateChanged = true;
          const summary = parts.join(', ');
          executedActions.push({ tool: name, summary, ok: true });
          return { ok: true, summary };
        }

        case 'refreshGroups': {
          const blocked = await ensureWritable(name);
          if (blocked) return { ok: false, error: blocked };
          const b = await ensureBaileys();
          const updated = await b.refreshGroups();
          stateChanged = true;
          const summary = `Refreshed groups (${updated.groups.length} found)`;
          executedActions.push({ tool: name, summary, ok: true });
          return { ok: true, totalGroups: updated.groups.length, summary };
        }

        case 'refreshChannels': {
          const blocked = await ensureWritable(name);
          if (blocked) return { ok: false, error: blocked };
          const b = await ensureBaileys();
          const updated = await b.refreshChannels();
          stateChanged = true;
          const summary = `Refreshed channels (${updated.channels.length} found)`;
          executedActions.push({ tool: name, summary, ok: true });
          return {
            ok: true,
            totalChannels: updated.channels.length,
            lastError: updated.channelsLastError || null,
            summary,
          };
        }

        case 'manageNotifications': {
          const adminFlag = await isUserAdmin(params.user.uid, params.user);
          const action = String(rawArgs.action || 'list');
          if (action === 'list') {
            const data = await listNotificationsForUser({
              uid: params.user.uid,
              isAdmin: adminFlag,
              limitCount: 15,
            });
            return {
              ok: true,
              unreadCount: data.unreadCount ?? 0,
              notifications: (data.notifications ?? []).slice(0, 12).map((n) => ({
                id: n.id,
                title: n.title,
                message: n.message,
                type: n.type,
                read: n.read,
                createdAt: n.createdAt,
              })),
            };
          }
          if (action === 'mark_all_read') {
            const count = await markAllNotificationsRead({
              uid: params.user.uid,
              isAdmin: adminFlag,
            });
            const summary = `Marked ${count} notifications as read`;
            executedActions.push({ tool: name, summary, ok: true });
            return { ok: true, count, summary };
          }
          if (action === 'mark_read') {
            const id = typeof rawArgs.notificationId === 'string' ? rawArgs.notificationId.trim() : '';
            if (!id) return { ok: false, error: 'notificationId is required.' };
            await markNotificationRead({
              uid: params.user.uid,
              notificationId: id,
              isAdmin: adminFlag,
            });
            const summary = 'Marked notification as read';
            executedActions.push({ tool: name, summary, ok: true });
            return { ok: true, summary };
          }
          if (action === 'dismiss') {
            const id = typeof rawArgs.notificationId === 'string' ? rawArgs.notificationId.trim() : '';
            if (!id) return { ok: false, error: 'notificationId is required.' };
            await dismissNotification({
              uid: params.user.uid,
              notificationId: id,
              isAdmin: adminFlag,
            });
            const summary = 'Dismissed notification';
            executedActions.push({ tool: name, summary, ok: true });
            return { ok: true, summary };
          }
          if (action === 'get_preferences') {
            const prefs = await getNotificationPreferences(params.user.uid);
            return { ok: true, preferences: prefs };
          }
          if (action === 'update_preferences') {
            const rawPrefs =
              rawArgs.preferences && typeof rawArgs.preferences === 'object'
                ? (rawArgs.preferences as Record<string, unknown>)
                : {};
            const current = await getNotificationPreferences(params.user.uid);
            const saved = await saveNotificationPreferences(params.user.uid, {
              ...current,
              ...rawPrefs,
            });
            const summary = 'Updated notification alert preferences';
            executedActions.push({ tool: name, summary, ok: true });
            pushUniqueLink(links, {
              label: 'Open Notifications & Sounds',
              description: 'Review alert toggles & custom sounds',
              tab: 'notifications',
            });
            return { ok: true, preferences: saved, summary };
          }
          return { ok: false, error: `Unknown notification action: ${action}` };
        }

        case 'managePendingStatuses': {
          const b = await ensureBaileys();
          const action = String(rawArgs.action || 'list');
          if (action === 'list') {
            const snap = b.getSnapshot();
            return {
              ok: true,
              count: snap.pendingStatuses.length,
              processing: snap.pendingStatusProcessing,
              items: snap.pendingStatuses.slice(0, 15),
            };
          }
          const blocked = await ensureWritable(name);
          if (blocked) return { ok: false, error: blocked };
          if (action === 'process') {
            await b.processPendingStatuses({ autoLike: Boolean(rawArgs.autoLike) });
            stateChanged = true;
            const summary = `Started processing pending statuses${rawArgs.autoLike ? ' (with Auto-Like)' : ''}`;
            executedActions.push({ tool: name, summary, ok: true });
            return { ok: true, summary };
          }
          if (action === 'stop') {
            b.stopPendingStatusProcessing();
            stateChanged = true;
            const summary = 'Stopped pending status processing';
            executedActions.push({ tool: name, summary, ok: true });
            return { ok: true, summary };
          }
          if (action === 'clear') {
            if (rawArgs.confirmed !== true) {
              return { ok: false, requiresConfirmation: true, error: 'Confirm before clearing all pending statuses.' };
            }
            b.clearPendingStatuses();
            stateChanged = true;
            const summary = 'Cleared pending statuses queue';
            executedActions.push({ tool: name, summary, ok: true });
            return { ok: true, summary };
          }
          return { ok: false, error: `Unknown pending status action: ${action}` };
        }

        case 'setHiddenStatusExemption': {
          const blocked = await ensureWritable(name);
          if (blocked) return { ok: false, error: blocked };
          const targetJid = typeof rawArgs.targetJid === 'string' ? rawArgs.targetJid.trim() : '';
          if (!targetJid) return { ok: false, error: 'targetJid is required.' };
          const exempted = Boolean(rawArgs.exempted);
          const b = await ensureBaileys();
          await b.setHiddenStatusExemption(targetJid, exempted);
          stateChanged = true;
          const summary = exempted
            ? 'Exempted contact from hidden status filter'
            : 'Removed hidden status exemption';
          executedActions.push({ tool: name, summary, ok: true });
          return { ok: true, summary };
        }

        case 'unmuteGroupMembers': {
          const blocked = await ensureWritable(name);
          if (blocked) return { ok: false, error: blocked };
          const groupJid = typeof rawArgs.groupJid === 'string' ? rawArgs.groupJid.trim() : '';
          if (!groupJid.endsWith('@g.us')) return { ok: false, error: 'Valid @g.us group JID required.' };
          const b = await ensureBaileys();
          const snap = b.getSnapshot();
          const grp = snap.groups.find((g) => g.jid === groupJid);
          if (grp && !grp.isAdmin) {
            return { ok: false, error: 'Only group admins can unmute members in this group.' };
          }
          const keys = Array.isArray(rawArgs.memberKeys)
            ? rawArgs.memberKeys.map(String).filter(Boolean)
            : undefined;
          await b.unmuteGroupMembers(groupJid, keys);
          stateChanged = true;
          const gName = findGroupName(snap, groupJid);
          const summary = keys?.length
            ? `Unmuted ${keys.length} member(s) in ${gName}`
            : `Unmuted all members in ${gName}`;
          executedActions.push({ tool: name, summary, ok: true });
          return { ok: true, summary };
        }

        case 'inspectChannelLink': {
          const rawUrl = typeof rawArgs.url === 'string' ? rawArgs.url.trim() : '';
          const inviteCode = parseChannelInviteCode(rawUrl);
          if (!inviteCode) {
            return { ok: false, error: 'Provide a valid WhatsApp Channel link (https://whatsapp.com/channel/...).' };
          }
          const b = await ensureBaileys();
          const info = await b.inspectChannelByInvite(inviteCode);
          pushUniqueLink(links, {
            label: 'Open Channel Check',
            description: 'Inspect channel details in full view',
            tab: 'channel_check',
          });
          return { ok: true, channel: info };
        }

        case 'listVaultMedia': {
          const b = await ensureBaileys();
          const snap = b.getSnapshot();
          const limit = Math.min(20, Math.max(1, Number(rawArgs.limit) || 10));
          pushUniqueLink(links, {
            label: 'Open Vault',
            description: 'View or download saved View-Once media',
            tab: 'vault',
          });
          return {
            ok: true,
            total: snap.vaultCount,
            items: snap.decryptedMedia.slice(0, limit).map((m) => ({
              id: m.id,
              kind: m.mediaType,
              sender: m.chatLabel || m.senderJid,
              capturedAt: m.timestamp,
              caption: m.caption || null,
            })),
          };
        }

        case 'deleteVaultItem': {
          const blocked = await ensureWritable(name);
          if (blocked) return { ok: false, error: blocked };
          const mediaId = typeof rawArgs.mediaId === 'string' ? rawArgs.mediaId.trim() : '';
          if (!mediaId) return { ok: false, error: 'mediaId is required.' };
          if (rawArgs.confirmed !== true) {
            return { ok: false, requiresConfirmation: true, error: 'Confirm with the user before deleting a Vault item.' };
          }
          const b = await ensureBaileys();
          await b.deleteMediaItem(mediaId);
          stateChanged = true;
          const summary = 'Deleted View-Once media item from Vault';
          executedActions.push({ tool: name, summary, ok: true });
          return { ok: true, summary };
        }

        case 'disconnectWhatsApp': {
          const blocked = await ensureWritable(name);
          if (blocked) return { ok: false, error: blocked };
          if (rawArgs.confirmed !== true) {
            return {
              ok: false,
              requiresConfirmation: true,
              error: 'Confirm first if the user wants to disconnect (or log out & clear session) their WhatsApp bot.',
            };
          }
          const resetAuth = Boolean(rawArgs.resetAuth);
          const b = await ensureBaileys();
          const updated = await b.disconnect(resetAuth);
          stateChanged = true;
          const summary = resetAuth
            ? 'Logged out and cleared WhatsApp session'
            : 'Disconnected WhatsApp bot (session kept for quick reconnect)';
          executedActions.push({ tool: name, summary, ok: true });
          pushUniqueLink(links, {
            label: 'Open Home (Pair Bot)',
            description: 'Reconnect or pair again anytime',
            tab: 'pair',
          });
          return { ok: true, status: updated.status, resetAuth, summary };
        }

        case 'reconnectWhatsApp': {
          const blocked = await ensureWritable(name);
          if (blocked) return { ok: false, error: blocked };
          const b = await ensureBaileys();
          const updated = await b.reconnect();
          stateChanged = true;
          const summary = 'Triggered WhatsApp reconnect';
          executedActions.push({ tool: name, summary, ok: true });
          return { ok: true, status: updated.status, summary };
        }

        case 'requestPairingCode': {
          const blocked = await ensureWritable(name);
          if (blocked) return { ok: false, error: blocked };
          const profile = rawArgs.deviceProfile === 'android' ? 'android' : 'ubuntu';
          pushUniqueLink(links, {
            label: 'Open Pair & Connect',
            description: 'Enter your pairing code or use QR linking',
            tab: 'pair',
            badge: 'Link',
          });
          const freshCheck = await params.sessionManager.canStartFreshPairing(params.user.uid, {
            allowOverwriteUnreachableBackup: true,
          });
          if (!freshCheck.allowed) {
            executedActions.push({ tool: name, summary: freshCheck.error, ok: false });
            return {
              ok: false,
              code: freshCheck.code,
              error: freshCheck.error,
            };
          }
          const permanent = await getCustomerPermanentPhone(params.user.uid);
          if (!permanent.adminConfigured) {
            const msg =
              'Permanent phone verification requires Firebase Admin credentials on the server. Please use QR Code pairing in the Pair & Connect tab.';
            executedActions.push({ tool: name, summary: 'Pairing code unavailable (use QR)', ok: false });
            return { ok: false, code: 'ADMIN_NOT_CONFIGURED', error: msg };
          }
          if (!permanent.phoneNumberNormalized) {
            const msg =
              'No permanent registered phone number was found for this account. Please contact support.';
            executedActions.push({ tool: name, summary: 'No registered phone number', ok: false });
            return { ok: false, code: 'PHONE_NOT_REGISTERED', error: msg };
          }
          const pairingPhone = permanent.phoneNumberNormalized.replace(
            /^\+2340([789]\d{9})$/,
            '+234$1'
          );
          const b = await ensureBaileys({ skipCloudRestore: true });
          const state = await b.connectWithPairingCode(pairingPhone, profile);
          invalidateAccountMetaCache(params.user.uid);
          stateChanged = true;
          const pairingCode =
            (state as { pairingCode?: string | null }).pairingCode || null;
          const summary = pairingCode
            ? `Generated pairing code ${pairingCode}`
            : 'Started pairing code session';
          executedActions.push({ tool: name, summary, ok: true });
          return {
            ok: true,
            pairingCode,
            status: state.status,
            summary,
          };
        }

        case 'addNavigationLink': {
          const label = typeof rawArgs.label === 'string' ? redactAdminPhone(rawArgs.label).trim().slice(0, 72) : '';
          const groupJid =
            typeof rawArgs.groupJid === 'string' && rawArgs.groupJid.trim().endsWith('@g.us')
              ? rawArgs.groupJid.trim()
              : null;
          const tab = groupJid ? 'groups' : sanitizeNavigateTab(rawArgs.tab);
          if (!label || !tab) {
            return { ok: false, error: 'Provide a clear label and valid tab or groupJid.' };
          }
          const adminFlag = await isUserAdmin(params.user.uid, params.user);
          if ((tab === 'admin' || tab === 'company') && !adminFlag) {
            return { ok: false, error: 'Admin Hub is restricted to administrators.' };
          }
          pushUniqueLink(links, {
            label,
            description:
              typeof rawArgs.description === 'string' ? redactAdminPhone(rawArgs.description).trim().slice(0, 120) : undefined,
            tab,
            groupJid,
            groupName: typeof rawArgs.groupName === 'string' ? rawArgs.groupName.trim().slice(0, 80) : null,
            badge: typeof rawArgs.badge === 'string' ? rawArgs.badge.trim().slice(0, 24) : null,
          });
          return { ok: true, addedButton: label };
        }

        case 'navigateToTab': {
          const nextTab = sanitizeNavigateTab(rawArgs.tab);
          if (!nextTab) return { ok: false, error: 'Invalid tab requested.' };
          const adminFlag = await isUserAdmin(params.user.uid, params.user);
          if ((nextTab === 'admin' || nextTab === 'company') && !adminFlag) {
            return { ok: false, error: 'Admin Hub is restricted to administrators.' };
          }
          navigateTab = nextTab;
          if (
            nextTab === 'groups' &&
            typeof rawArgs.groupJid === 'string' &&
            rawArgs.groupJid.trim().endsWith('@g.us')
          ) {
            openGroupJid = rawArgs.groupJid.trim();
          }
          const summary = `Opened ${TAB_LABELS[nextTab]}`;
          executedActions.push({ tool: name, summary, ok: true });
          return { ok: true, openedTab: nextTab, openGroupJid, summary };
        }

        case 'offerAdminSupport': {
          const susp = await checkSuspended();
          const userTurnCount = safeHistory.filter((t) => t.role === 'user').length + 1;
          if (!susp.suspended && userTurnCount < MIN_USER_TURNS_FOR_ADMIN_ESCALATION) {
            return {
              ok: false,
              buttonShown: false,
              note: 'Admin WhatsApp is locked until you try solving the issue first (at least 3 messages) unless the account is suspended. Give the user the direct answer or button instead.',
            };
          }
          showAdminChatButton = true;
          const reason = typeof rawArgs.reason === 'string' ? redactAdminPhone(rawArgs.reason).trim() : '';
          if (reason) adminContextText = reason.slice(0, 280);
          return {
            ok: true,
            buttonShown: true,
            note: 'The "Chat Real Admin on WhatsApp" button is shown below. Do NOT print any phone number.',
          };
        }

        default:
          return { ok: false, error: `Unknown tool: ${name}` };
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Action failed.';
      if (
        name.startsWith('set') ||
        name.startsWith('upsert') ||
        name.startsWith('delete') ||
        name.startsWith('refresh') ||
        name.startsWith('create') ||
        name.startsWith('submit') ||
        name.startsWith('redeem') ||
        name.startsWith('manage') ||
        name === 'clearGroupWarnings' ||
        name === 'reconnectWhatsApp' ||
        name === 'requestPairingCode'
      ) {
        executedActions.push({ tool: name, summary: redactAdminPhone(msg), ok: false });
      }
      return { ok: false, error: redactAdminPhone(msg) };
    }
  };

  const emailVerifyNote = params.user.emailVerified
    ? ''
    : '\n\nEMAIL VERIFICATION STATUS: UNVERIFIED.\nThe user is inside the dashboard preview before verifying their email. You are in read-only guidance mode: do NOT attempt to pair, edit bot settings, start payments, or grant trials. Briefly answer their question and remind them to tap the verification link in their inbox/Spam folder and hit "I\'ve Verified — Check Now" in the top banner to unlock everything (including their 30-minute free trial).';
  const systemInstruction = `${PHANTOM_KNOWLEDGE_BASE}\n\nLIVE SITE PULSE (FESTIVE SEASON, FREE ACCESS & VIDEO GUIDES):\n${formatLiveSitePulseForPrompt(livePulse)}\n\nLIVE ACCOUNT CONTEXT:\n${summarizeSnapshotForPrompt(initialSnapshot, params.currentTab, accountMeta)}${emailVerifyNote}`;
  const promptText = formatHistoryAsContext(safeHistory, userMessage);

  type InteractionStepInput = Record<string, unknown>;
  const conversationSteps: InteractionStepInput[] = [
    { type: 'user_input', content: [{ type: 'text', text: promptText }] },
  ];

  const emit = (evt: PhantomAiStreamEvent) => {
    try {
      params.onEvent?.(evt);
    } catch {
      // ignore disconnected stream writes
    }
  };

  let streamedAnyChunk = false;
  const deltaRedactor = createSafeDeltaRedactor((safeChunk) => {
    if (!safeChunk) return;
    streamedAnyChunk = true;
    emit({ type: 'delta', text: safeChunk });
  });

  emit({ type: 'status', text: 'Thinking...' });

  let finalReply = '';
  for (let round = 0; round < MAX_TOOL_ROUNDS; round += 1) {
    if (params.shouldAbort?.()) break;
    let roundHadText = false;
    const turn = await runFastInteractionTurn({
      ai,
      systemInstruction,
      tools: PHANTOM_AI_TOOLS,
      input: conversationSteps,
      shouldAbort: params.shouldAbort,
      onTextDelta: (chunk) => {
        if (!roundHadText && streamedAnyChunk) {
          deltaRedactor.push('\n\n');
        }
        roundHadText = true;
        deltaRedactor.push(chunk);
      },
    });

    const steps = turn.steps;
    const functionCalls = steps.filter(
      (step): step is { type: 'function_call'; id: string; name: string; arguments?: Record<string, unknown> } =>
        step.type === 'function_call' &&
        typeof step.id === 'string' &&
        typeof step.name === 'string'
    );

    if (functionCalls.length === 0) {
      finalReply = turn.outputText || '';
      break;
    }

    if (functionCalls.length === 1) {
      emit({ type: 'status', text: friendlyToolStatus(functionCalls[0].name) });
    } else {
      emit({ type: 'status', text: 'Running actions...' });
    }
    const resultSteps: InteractionStepInput[] = await Promise.all(
      functionCalls.map(async (call) => {
        const argsObj =
          call.arguments && typeof call.arguments === 'object' && !Array.isArray(call.arguments)
            ? (call.arguments as Record<string, unknown>)
            : {};
        const result = await executeTool(call.name, argsObj);
        return {
          type: 'function_result',
          call_id: call.id,
          name: call.name,
          result: JSON.stringify(result),
        };
      })
    );

    conversationSteps.push(...steps, ...resultSteps);
    if (round === MAX_TOOL_ROUNDS - 1 && turn.outputText) {
      finalReply = turn.outputText;
    }
  }
  deltaRedactor.flush();

  if (!finalReply) {
    finalReply =
      executedActions.length > 0
        ? `Done! ${executedActions.map((a) => a.summary).join(' · ')}`
        : 'Sorry, I couldn’t finish that. Please tap Try Again.';
  }

  // Always redact phone number digits just in case
  const safeReply = redactAdminPhone(finalReply);

  // Deterministically guarantee clickable buttons whenever the reply mentions actions/pages/expired status
  ensureSupportActionLinks({
    links,
    reply: safeReply,
    userMessage,
    currentTab: params.currentTab,
    subscriptionStatus: accountMeta.subscriptionStatus,
    suspended: accountMeta.suspended,
    failureCategory: initialSnapshot?.failureCategory,
  });

  const response: PhantomAiChatResponse = {
    reply: safeReply,
    executedActions,
    links: sanitizeLinkButtons(links),
    navigateTab,
    openGroupJid,
    showAdminChatButton,
    adminContextText,
    stateChanged,
    subscriptionChanged,
  };
  emit({ type: 'done', response });
  return response;
}
