import { type BaileysManager } from './baileysManager.ts';
import { getGeminiClient } from './geminiService.ts';
import {
  type VerifiedRequestUser,
  isUserAdmin,
} from './firebaseAdmin.ts';
import { listNotificationsForUser } from './notificationService.ts';
import {
  type CustomerSessionHooks,
  getCustomerPaymentOrders,
  isAccountSuspended,
} from './paymentOrdersService.ts';
import { type MultiCustomerSessionManager } from './sessionManager.ts';
import {
  getCustomerSubscriptionDashboard,
  getPlans,
} from './subscriptionService.ts';
import { type AppTabId, type WhatsAppStateSnapshot } from '../src/types/whatsapp.ts';
import { buildBotMenuText } from '../src/utils/antiDelete.ts';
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
import {
  MAX_AI_MESSAGE_LENGTH,
  type PhantomAiActionResult,
  type PhantomAiChatResponse,
  type PhantomAiHistoryTurn,
  matchEntitiesByQuery,
  redactAdminPhone,
  sanitizeHistoryTurns,
  sanitizeNavigateTab,
} from '../src/utils/phantomAi.ts';

const MAX_TOOL_ROUNDS = 5;

const PHANTOM_KNOWLEDGE_BASE = `
You are PHANTOM AI — the friendly, smart, session-only personal customer care & account control assistant built directly inside the PHANTOM by PSYCHO WhatsApp Automation Console.

CRITICAL PRIVACY & SESSION RULES:
- This chat is strictly session-only (stored only in the user's browser sessionStorage, NEVER saved to Firebase or any server database). If the user asks about privacy, reassure them clearly.
- NEVER reveal, type, guess, or print the real admin's phone number or WhatsApp digits in your replies. Whenever the user wants to talk to a real human/admin/owner/PSYCHO or needs manual billing/suspension/bug help, call the offerAdminSupport tool and tell them to tap the "Chat Real Admin on WhatsApp" button that appears below.
- Never reveal internal API keys, secrets, source code internals, or other users' data. You can ONLY inspect and control the currently signed-in user's own account.

PERSONALITY & TONE:
- Warm, clear, human, concise, and helpful — like a sharp WhatsApp-bot support expert.
- Naturally reply to casual greetings like "what's up", "how are you doing", "hi", "hey" (e.g., respond warmly and ask what they'd like to do in their PHANTOM bot today!).
- Explain issues in plain, simple language. Example: if someone says "I opened my view-once and it said X", explain clearly WHY (e.g., replying "open" without a dot to a View-Once photo/video/audio reveals it privately to their DM/self-chat, or Auto-Capture sends it automatically when enabled; if it expired or WhatsApp didn't deliver the media key, explain that cleanly).
- Keep replies scannable with short lines/bullet points (no giant walls of text). Avoid mentioning internal tool names or raw JSON.

COMPLETE PHANTOM WEBSITE GUIDE (6 PRIMARY BOTTOM-NAV TABS + TOOLS):
1. Pair (tab id: "pair"):
   - Link WhatsApp by Pairing Code (phone number with country code, e.g. 234...) or QR Code.
   - Choose device profile (Android or Chrome).
   - If licence expires, the bot automatically pauses & saves credentials safely — NO re-pairing needed when the user redeems a new key or payment is approved (it auto-reconnects automatically!).
   - Saved Sessions show active/reconnectable/expired sessions; users only need to re-pair if WhatsApp unlinked the device from their phone ("auth_revoked").
2. Groups (tab id: "groups"):
   - Browse all WhatsApp groups, filter/sort (Smart, Most Active, A-Z, etc. — sort selection is saved automatically).
   - Open any group to manage its individual mini-controls:
     * Group Auto-React (requires Universal Group Auto-React ON first; mode: All messages or Reply/Tag only).
     * Anti-Delete for that group (requires Universal Anti-Delete / switch state).
     * Anti-Edit for that group.
     * Group Greetings: Welcome & Goodbye messages (ONLY works if the user is a Group Admin, AND Universal Greetings Master switch must be ON!).
     * Group Security (Group Admin only): Anti-Link, Anti-Spam, Anti-Bot, Anti-Status, Allowed Domains, Shared Warn Limit (1–20, default 3).
3. Notifications / Alerts (tab id: "notifications"):
   - Shows device alerts, expiry warnings, payment approvals/rejections, broadcasts, and push notification preferences.
4. Controls (tab id: "automation"):
   - Holds ALL universal/master switches in one place so users can find them easily:
     * Universal Group Auto-React ON/OFF + Emoji pool + "Randomize" button (picks up to 20 random unique emojis automatically). When universal is OFF, individual group switches remain visible (greyed out so users know universal is OFF) without losing their saved state!
     * Channel Auto-React ON/OFF + "All Channels" button (shows followed WhatsApp update channels with simple ON/OFF switches, bulk ON/OFF, and Randomize emojis). Note: WhatsApp channels appear under the Updates tab on WhatsApp; if fewer show up, ensure WhatsApp is connected and tap Refresh Channels (and send/view a recent update in WhatsApp if a channel hasn't synced yet).
     * Auto-Capture View-Once (vivAutoSendToDm): automatically captures & sends View-Once media to the owner's DM/self-chat even without typing "open".
     * Status Auto-View & Status Auto-Like (with like emoji, default 💚) + Status Scheduler.
     * Anti-Delete (1v1 direct switch + bulk/per-group toggles).
     * Anti-Edit (1v1 direct switch + bulk/per-group toggles).
     * Global Group Greetings Master switch.
     * Live .menu command preview directory.
   - Note: 24h catch-up backup runs automatically in the background (no clutter switch in Controls).
5. Auto-Reply (tab id: "autoreply"):
   - Global Auto-Reply ON/OFF switch.
   - Keyword rules: trigger keyword, reply text, match mode (contains, exact, starts_with, similar), scope (all, direct, groups), group reply mode (everyone, mentioned_only, both), optional groupOnlyWhenTagged / groupOnlyWhenReplied, cooldown (default 10s), case sensitivity.
   - Logs of recent auto-replies sent or failed.
6. Settings (tab id: "settings"):
   - Hub for secondary tools:
     * Security (tab id: "security"): unified moderation policy (max warnings, spam burst/repeat thresholds, warn/remove action, cleanup spam messages).
     * View-Once Vault (tab id: "vault"): decrypted View-Once photos/videos/audio & View-Once logs.
     * Channel Check (tab id: "channel_check"): inspect followed WhatsApp channels & sync status.
     * Subscription & Plans (tab id: "subscription"): check licence status/expiry countdown, 30-minute one-time trial info, submit bank transfer payment order, check pending/approved/rejected payment orders, redeem a licence code.
     * Admin Panel (tab id: "admin", admins only).

HOW UNIVERSAL vs INDIVIDUAL SWITCHES WORK:
- For Group Auto-React, Group Greetings, Anti-Delete, Anti-Edit: if the universal/master switch is OFF, individual group toggles show greyed out (locked) while preserving whether each group was ON or OFF previously. Turning universal back ON immediately re-enables control.
- For Channel Auto-React: turning the main switch ON turns channel auto-react ON; turning it OFF turns it OFF. Individual channels have simple ON/OFF switches in the All Channels list.

LICENCE, TRIAL, EXPIRY & AUTO-RECONNECT:
- New accounts may receive a one-time free trial (e.g., 30 minutes) if eligible.
- When a trial or paid licence expires, PHANTOM automatically disconnects/pauses the bot AND preserves the user's WhatsApp session credentials so they do NOT have to re-pair.
- Once they redeem a new licence key or an admin approves their payment/extends their licence, PHANTOM automatically reconnects their saved WhatsApp session!
- Suspended accounts cannot run the bot or change bot settings until reinstated by the real admin (offer the Chat Real Admin button).

TROUBLESHOOTING GUIDE:
- "Why did I open my View-Once and it said X?":
  * Typing \`open\` (no dot) as a reply to a View-Once message reveals it privately to your DM/Vault.
  * If it says ignored/no media: the message wasn't a View-Once, wasn't replied to directly, or was already viewed/expired on WhatsApp's server before PHANTOM received the key.
  * Turning ON Auto-Capture View-Once captures them automatically as they arrive.
- "My channels are showing 0 / missing":
  * WhatsApp newsletters/channels live in the Updates tab. Ensure the bot is connected, tap Refresh Channels, and note that very newly followed channels sometimes sync only after a post or app refresh on WhatsApp.
- "Bot stopped working":
  * Check licence expiry first! Also check failureCategory/disconnectReason (network_interruption auto-retries; connection_replaced means another session took over; auth_revoked means unlinked from phone and needs re-pairing; licence_expired means renew/redeem key and it auto-reconnects).
- "Can't turn on Welcome/Goodbye or Anti-Link for a group":
  * Both require you to be a Group Admin in that group. Welcome/Goodbye also needs the Universal Greetings Master switch ON.

STRICT ACTION & DISAMBIGUATION RULES:
1. When the user asks to change a setting for a named group (e.g., "church group", "family", "school"):
   - Call \`searchGroups\` FIRST.
   - If MULTIPLE groups match ambiguously, DO NOT change any group yet! List the matching group names clearly (with admin badge if relevant) and ask which one they mean.
   - If NO group matches, say so clearly and offer to list/refresh their groups.
   - If EXACTLY ONE group matches, go ahead and apply the change (checking admin requirement if it's greetings or security) and confirm the exact group name and new state.
2. Same rule for named channels: call \`getChannels\` first if they refer to a specific channel name.
3. For global switches (Auto-Reply, Status Auto-View/Like, Auto-Capture View-Once, Anti-Delete 1v1, Anti-Edit 1v1, Group Auto-React global, Channel Auto-React global, Greetings Master), you can execute the tool immediately when the user clearly asks to turn it ON or OFF, and tell them what you changed.
4. Never pretend an action worked! Only confirm changes when the tool returns \`ok: true\`. If a tool returns an error (e.g., suspended, not a group admin, disconnected), explain the real reason plainly.
5. Always mention that you can jump them to the relevant tab if helpful, and call \`navigateToTab\` ONLY when the user asks to open/go to a page or when navigating directly helps them see what they just asked for.
`;

interface FunctionToolDef {
  type: 'function';
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

const PHANTOM_AI_TOOLS: FunctionToolDef[] = [
  {
    type: 'function',
    name: 'getAccountOverview',
    description:
      'Fetch the user’s live PHANTOM WhatsApp connection status, disconnect reason, failure category, saved sessions, counts, and current toggle states.',
    parameters: { type: 'object', properties: {} },
  },
  {
    type: 'function',
    name: 'searchGroups',
    description:
      'List or fuzzy-search the user’s WhatsApp groups by name (e.g. "church group", "family", "tech"). Always call this before changing a named group.',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Optional partial group name to search. Leave empty to list top groups.',
        },
      },
    },
  },
  {
    type: 'function',
    name: 'getChannels',
    description:
      'List or fuzzy-search the user’s followed WhatsApp channels (Updates/Newsletters) and their auto-react state and sync diagnostics.',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Optional partial channel name to search. Leave empty to list channels.',
        },
      },
    },
  },
  {
    type: 'function',
    name: 'getLogs',
    description:
      'Inspect recent logs on the user’s account (e.g., to explain why a View-Once failed, why auto-reply didn’t trigger, recent anti-delete/anti-edit recoveries, status views, greetings, security actions, or channel reacts).',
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
          description: 'Which log category to inspect.',
        },
        limit: {
          type: 'number',
          description: 'How many recent entries to return (1-20, default 10).',
        },
      },
      required: ['category'],
    },
  },
  {
    type: 'function',
    name: 'getSubscriptionAndPayments',
    description:
      'Check the user’s live licence/trial status, expiry countdown, suspension reason (if any), and recent/pending payment orders.',
    parameters: { type: 'object', properties: {} },
  },
  {
    type: 'function',
    name: 'getNotifications',
    description: 'Read the user’s recent PHANTOM notifications and unread count.',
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
    description: 'List the user’s configured Auto-Reply keyword rules with their IDs and settings.',
    parameters: { type: 'object', properties: {} },
  },
  {
    type: 'function',
    name: 'upsertAutoReplyRule',
    description: 'Create a new Auto-Reply rule or update an existing rule by ruleId.',
    parameters: {
      type: 'object',
      properties: {
        ruleId: {
          type: 'string',
          description: 'Provide only when editing an existing rule; omit to create a new rule.',
        },
        trigger: { type: 'string', description: 'Trigger keyword or comma-separated keywords.' },
        reply: { type: 'string', description: 'Message to send when triggered.' },
        enabled: { type: 'boolean' },
        matchMode: { type: 'string', enum: ['contains', 'exact', 'starts_with', 'similar'] },
        scope: { type: 'string', enum: ['all', 'direct', 'groups'] },
        groupReplyMode: {
          type: 'string',
          enum: ['everyone', 'mentioned_only', 'both'],
          description: 'Group trigger behavior (only for group/all scope).',
        },
        groupOnlyWhenReplied: {
          type: 'boolean',
          description: 'If true, in groups only reply when someone replies to the owner.',
        },
        cooldownSeconds: { type: 'number', description: 'Cooldown seconds (default 10).' },
        caseSensitive: { type: 'boolean' },
      },
    },
  },
  {
    type: 'function',
    name: 'deleteAutoReplyRule',
    description: 'Delete an Auto-Reply rule by its ruleId.',
    parameters: {
      type: 'object',
      properties: { ruleId: { type: 'string' } },
      required: ['ruleId'],
    },
  },
  {
    type: 'function',
    name: 'setStatusAutomation',
    description: 'Update Status Auto-View, Status Auto-Like, or the Status like emoji.',
    parameters: {
      type: 'object',
      properties: {
        autoViewEnabled: { type: 'boolean' },
        autoLikeEnabled: { type: 'boolean' },
        likeEmoji: { type: 'string', description: 'Emoji to react with on statuses (e.g. 💚).' },
      },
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
    name: 'setAntiDelete',
    description:
      'Turn Anti-Delete ON or OFF for 1v1 direct chats, a specific group JID, or multiple/all groups.',
    parameters: {
      type: 'object',
      properties: {
        directEnabled: { type: 'boolean', description: '1v1 direct chats Anti-Delete switch.' },
        groupJid: { type: 'string', description: 'Single group JID ending in @g.us.' },
        groupEnabled: { type: 'boolean', description: 'Enable/disable for groupJid or all groups.' },
        applyToAllGroups: {
          type: 'boolean',
          description: 'Set true to bulk-apply groupEnabled to every synced group.',
        },
      },
    },
  },
  {
    type: 'function',
    name: 'setAntiEdit',
    description:
      'Turn Anti-Edit ON or OFF for 1v1 direct chats, a specific group JID, or multiple/all groups.',
    parameters: {
      type: 'object',
      properties: {
        directEnabled: { type: 'boolean', description: '1v1 direct chats Anti-Edit switch.' },
        groupJid: { type: 'string', description: 'Single group JID ending in @g.us.' },
        groupEnabled: { type: 'boolean', description: 'Enable/disable for groupJid or all groups.' },
        applyToAllGroups: {
          type: 'boolean',
          description: 'Set true to bulk-apply groupEnabled to every synced group.',
        },
      },
    },
  },
  {
    type: 'function',
    name: 'setAutoReactGlobal',
    description: 'Turn the Universal Group Auto-React master switch ON or OFF.',
    parameters: {
      type: 'object',
      properties: { enabled: { type: 'boolean' } },
      required: ['enabled'],
    },
  },
  {
    type: 'function',
    name: 'setAutoReactGroup',
    description:
      'Enable/disable Auto-React or change mode (all vs reply_or_mention) for a specific group JID.',
    parameters: {
      type: 'object',
      properties: {
        groupJid: { type: 'string', description: 'Exact group JID ending in @g.us.' },
        enabled: { type: 'boolean' },
        mode: { type: 'string', enum: ['all', 'reply_or_mention'] },
      },
      required: ['groupJid'],
    },
  },
  {
    type: 'function',
    name: 'setGroupEmojis',
    description:
      'Set the Group Auto-React emoji pool or randomize it automatically with up to 20 emojis.',
    parameters: {
      type: 'object',
      properties: {
        emojis: {
          type: 'array',
          items: { type: 'string' },
          description: 'List of emojis to use (omit if randomize is true).',
        },
        randomize: {
          type: 'boolean',
          description: 'If true, automatically pick random emojis up to 20.',
        },
      },
    },
  },
  {
    type: 'function',
    name: 'setChannelAutoReact',
    description:
      'Update Channel Auto-React global switch, bulk-enable/disable all channels, set emojis, or randomize emojis.',
    parameters: {
      type: 'object',
      properties: {
        enabled: { type: 'boolean' },
        bulkAllChannelsEnabled: {
          type: 'boolean',
          description: 'Set true/false to turn ALL followed channels ON or OFF together.',
        },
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
        channelJid: { type: 'string', description: 'Channel JID ending in @newsletter.' },
        enabled: { type: 'boolean' },
      },
      required: ['channelJid', 'enabled'],
    },
  },
  {
    type: 'function',
    name: 'setGreetingsMaster',
    description: 'Turn the Global Group Greetings Master switch ON or OFF.',
    parameters: {
      type: 'object',
      properties: { enabled: { type: 'boolean' } },
      required: ['enabled'],
    },
  },
  {
    type: 'function',
    name: 'setGroupGreeting',
    description:
      'Update Welcome/Goodbye greeting settings for a specific group (must be a Group Admin).',
    parameters: {
      type: 'object',
      properties: {
        groupJid: { type: 'string', description: 'Exact group JID ending in @g.us.' },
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
    description:
      'Update security protections (Anti-Link, Anti-Spam, Anti-Bot, Anti-Status, Warn Limit) for a specific group (must be a Group Admin).',
    parameters: {
      type: 'object',
      properties: {
        groupJid: { type: 'string', description: 'Exact group JID ending in @g.us.' },
        antiLinkEnabled: { type: 'boolean' },
        antiSpamEnabled: { type: 'boolean' },
        antiBotEnabled: { type: 'boolean' },
        antiStatusEnabled: { type: 'boolean' },
        warnLimit: { type: 'number', description: '1 to 20' },
      },
      required: ['groupJid'],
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
    description: 'Force-refresh/sync the user’s followed WhatsApp channels (Updates).',
    parameters: { type: 'object', properties: {} },
  },
  {
    type: 'function',
    name: 'reconnectWhatsApp',
    description: 'Reconnect the user’s saved WhatsApp session.',
    parameters: { type: 'object', properties: {} },
  },
  {
    type: 'function',
    name: 'navigateToTab',
    description:
      'Open a specific tab in the PHANTOM web interface so the user can see or configure it.',
    parameters: {
      type: 'object',
      properties: {
        tab: {
          type: 'string',
          enum: [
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
            'admin',
          ],
          description:
            'Tab ID: automation = Controls, notifications = Alerts, autoreply = Auto-Reply.',
        },
      },
      required: ['tab'],
    },
  },
  {
    type: 'function',
    name: 'offerAdminSupport',
    description:
      'Show a clickable "Chat Real Admin on WhatsApp" button to the user. Use whenever they ask for the real admin, owner, human support, PSYCHO, or need manual payment/suspension/bug help. NEVER write any phone number in text.',
    parameters: {
      type: 'object',
      properties: {
        reason: {
          type: 'string',
          description: 'Short summary of the user’s issue for the pre-filled WhatsApp support button.',
        },
      },
    },
  },
];

function summarizeSnapshotForPrompt(
  snap: WhatsAppStateSnapshot | null,
  currentTab?: AppTabId
): string {
  if (!snap) {
    return 'Live WhatsApp worker snapshot: not currently loaded.';
  }
  const groupReactOnCount = Object.values(snap.autoReactConfig.groups).filter((g) => g.enabled).length;
  const antiDelOnCount = Object.values(snap.antiDeleteConfig.groups).filter(Boolean).length;
  const antiEditOnCount = Object.values(snap.antiEditConfig.groups).filter(Boolean).length;
  const greetingOnCount = Object.values(snap.groupGreetingsConfig.groups).filter((g) => g.enabled).length;

  return [
    `Current open tab: ${currentTab || 'unknown'}`,
    `WhatsApp connection: status=${snap.status}, socketLive=${snap.socketLive}, hasSavedSession=${snap.hasSavedSession}, failureCategory=${snap.failureCategory || 'none'}${snap.disconnectReason ? `, disconnectReason="${snap.disconnectReason}"` : ''}`,
    `Synced counts: ${snap.groups.length} groups (${snap.groups.filter((g) => g.isAdmin).length} admin), ${snap.channels.length} channels, ${snap.vaultCount} View-Once vault items`,
    `Universal switches: Auto-Reply=${snap.autoReplyConfig.enabled ? 'ON' : 'OFF'} (${snap.autoReplyConfig.rules.length} rules), Auto-Capture View-Once=${snap.vivAutoSendToDm ? 'ON' : 'OFF'}, Status Auto-View=${snap.statusAutomationConfig.autoViewEnabled ? 'ON' : 'OFF'}, Status Auto-Like=${snap.statusAutomationConfig.autoLikeEnabled ? 'ON' : 'OFF'} (${snap.statusAutomationConfig.likeEmoji || '💚'}), Anti-Delete 1v1=${snap.antiDeleteConfig.directChatsEnabled ? 'ON' : 'OFF'} (${antiDelOnCount} groups ON), Anti-Edit 1v1=${snap.antiEditConfig.directChatsEnabled ? 'ON' : 'OFF'} (${antiEditOnCount} groups ON), Group Auto-React Global=${snap.autoReactConfig.enabled ? 'ON' : 'OFF'} (${groupReactOnCount} groups ON, ${snap.autoReactConfig.emojis.length} emojis), Channel Auto-React=${snap.channelAutoReactConfig.enabled ? 'ON' : 'OFF'} (${snap.channelAutoReactConfig.emojis.length} emojis), Greetings Master=${snap.groupGreetingsConfig.masterEnabled ? 'ON' : 'OFF'} (${greetingOnCount} groups ON)`,
  ].join('\n');
}

function formatHistoryAsContext(history: PhantomAiHistoryTurn[], latestMessage: string): string {
  if (history.length === 0) return latestMessage;
  const lines = history.map((turn) =>
    turn.role === 'user' ? `User: ${turn.text}` : `Assistant: ${turn.text}`
  );
  return `Session conversation so far (memory only for this browser session):\n${lines.join('\n')}\n\nLatest user message:\n${latestMessage}`;
}

export async function runPhantomSupportAssistant(params: {
  user: VerifiedRequestUser;
  message: string;
  history?: unknown;
  currentTab?: AppTabId;
  sessionManager: MultiCustomerSessionManager;
  sessionHooks: CustomerSessionHooks;
}): Promise<PhantomAiChatResponse> {
  const userMessage = params.message.trim().slice(0, MAX_AI_MESSAGE_LENGTH);
  if (!userMessage) {
    throw Object.assign(new Error('Please enter a message.'), { statusCode: 400 });
  }

  const ai = getGeminiClient();
  const safeHistory = sanitizeHistoryTurns(params.history);

  // Best-effort live snapshot (never throws on cold start)
  let baileys: BaileysManager | null = null;
  let initialSnapshot: WhatsAppStateSnapshot | null = null;
  try {
    const existingWorker = params.sessionManager.getExistingWorker(params.user.uid);
    initialSnapshot = existingWorker ? existingWorker.getSnapshot() : null;
  } catch {
    initialSnapshot = null;
  }

  const ensureBaileys = async (): Promise<BaileysManager> => {
    if (!baileys) {
      baileys = await params.sessionManager.getOrCreateBaileys(params.user.uid);
    }
    return baileys;
  };

  let suspensionCache: { suspended: boolean; reason?: string | null } | null = null;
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
  let navigateTab: AppTabId | null = null;
  let showAdminChatButton = false;
  let adminContextText: string | undefined;
  let stateChanged = false;
  let subscriptionChanged = false;

  const ensureWritable = async (toolName: string): Promise<string | null> => {
    const susp = await checkSuspended();
    if (susp.suspended) {
      showAdminChatButton = true;
      adminContextText = adminContextText || `Suspended account tried to run ${toolName}`;
      return `Account is suspended (${susp.reason || 'contact admin'}). Please tap the Chat Real Admin on WhatsApp button below for assistance.`;
    }
    return null;
  };

  const findGroupName = (snap: WhatsAppStateSnapshot, jid: string): string => {
    return snap.groups.find((g) => g.jid === jid)?.subject || jid;
  };

  const findChannelName = (snap: WhatsAppStateSnapshot, jid: string): string => {
    return snap.channels.find((c) => c.jid === jid)?.name || jid;
  };

  const executeTool = async (
    name: string,
    rawArgs: Record<string, unknown>
  ): Promise<Record<string, unknown>> => {
    try {
      switch (name) {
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
            accountSuspended: susp.suspended,
            suspensionReason: susp.reason || null,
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
              groups: snap.groups.slice(0, 25).map((g) => ({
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
          try {
            const [dashboard, ordersRes, plansRes] = await Promise.all([
              getCustomerSubscriptionDashboard(params.user, params.sessionHooks),
              getCustomerPaymentOrders(params.user).catch(() => ({ orders: [] })),
              getPlans(false).catch(() => ({ plans: [] })),
            ]);
            return {
              ok: true,
              isAdmin: dashboard.isAdmin,
              accountSuspended: dashboard.accountSuspended,
              suspensionReason: dashboard.suspensionReason || null,
              subscription: dashboard.subscription,
              plans: plansRes.plans.slice(0, 8),
              recentPaymentOrders: (ordersRes.orders ?? []).slice(0, 6),
            };
          } catch (err) {
            return {
              ok: false,
              error:
                err instanceof Error
                  ? err.message
                  : 'Subscription records are temporarily unavailable.',
            };
          }
        }

        case 'getNotifications': {
          try {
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
          } catch (err) {
            return {
              ok: false,
              error:
                err instanceof Error ? err.message : 'Notifications are temporarily unavailable.',
            };
          }
        }

        case 'getCommandDirectory': {
          const b = await ensureBaileys();
          const snap = b.getSnapshot();
          const menu = buildBotMenuText({
            autoReactEmojiCount: snap.autoReactConfig.emojis.length,
            autoReactEnabledGroups: Object.values(snap.autoReactConfig.groups).filter((g) => g.enabled)
              .length,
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
            greetingEnabledGroups: Object.values(snap.groupGreetingsConfig.groups).filter((g) => g.enabled)
              .length,
            vivAutoSendToDm: Boolean(snap.vivAutoSendToDm),
            isGroupAdmin: true,
          });
          return { ok: true, menu };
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

        case 'setAutoReplyEnabled': {
          const blocked = await ensureWritable(name);
          if (blocked) return { ok: false, error: blocked };
          const enabled = Boolean(rawArgs.enabled);
          const b = await ensureBaileys();
          await b.updateAutoReplyEnabled(enabled);
          stateChanged = true;
          const summary = `Auto-Reply turned ${enabled ? 'ON' : 'OFF'}`;
          executedActions.push({ tool: name, summary, ok: true });
          return { ok: true, enabled, summary };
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
            ...(typeof rawArgs.matchMode === 'string'
              ? { matchMode: rawArgs.matchMode as AutoReplyMatchMode }
              : {}),
            ...(typeof rawArgs.scope === 'string' ? { scope: rawArgs.scope as AutoReplyScope } : {}),
            ...(typeof rawArgs.groupReplyMode === 'string'
              ? { groupReplyMode: rawArgs.groupReplyMode as AutoReplyGroupMode }
              : {}),
            ...(typeof rawArgs.groupOnlyWhenReplied === 'boolean'
              ? { groupOnlyWhenReplied: rawArgs.groupOnlyWhenReplied }
              : {}),
            ...(typeof rawArgs.cooldownSeconds === 'number'
              ? { cooldownSeconds: rawArgs.cooldownSeconds }
              : {}),
            ...(typeof rawArgs.caseSensitive === 'boolean'
              ? { caseSensitive: rawArgs.caseSensitive }
              : {}),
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
          } else if (
            typeof rawArgs.groupJid === 'string' &&
            typeof rawArgs.groupEnabled === 'boolean'
          ) {
            await b.updateAntiDeleteGroup(rawArgs.groupJid, rawArgs.groupEnabled);
            parts.push(
              `${findGroupName(snap, rawArgs.groupJid)} ${rawArgs.groupEnabled ? 'ON' : 'OFF'}`
            );
          }
          if (parts.length === 0) {
            return { ok: false, error: 'Provide directEnabled, or groupJid/applyToAllGroups with groupEnabled.' };
          }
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
          } else if (
            typeof rawArgs.groupJid === 'string' &&
            typeof rawArgs.groupEnabled === 'boolean'
          ) {
            await b.updateAntiEditGroup(rawArgs.groupJid, rawArgs.groupEnabled);
            parts.push(
              `${findGroupName(snap, rawArgs.groupJid)} ${rawArgs.groupEnabled ? 'ON' : 'OFF'}`
            );
          }
          if (parts.length === 0) {
            return { ok: false, error: 'Provide directEnabled, or groupJid/applyToAllGroups with groupEnabled.' };
          }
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
          if (!groupJid.endsWith('@g.us')) {
            return { ok: false, error: 'Valid group JID ending in @g.us is required.' };
          }
          const b = await ensureBaileys();
          const snap = b.getSnapshot();
          const patch: { enabled?: boolean; mode?: AutoReactMode } = {};
          if (typeof rawArgs.enabled === 'boolean') patch.enabled = rawArgs.enabled;
          if (rawArgs.mode === 'all' || rawArgs.mode === 'reply_or_mention') {
            patch.mode = rawArgs.mode;
          }
          await b.updateAutoReactGroup(groupJid, patch);
          stateChanged = true;
          const gName = findGroupName(snap, groupJid);
          const summary = `Group Auto-React updated for ${gName}`;
          executedActions.push({ tool: name, summary, ok: true });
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
          if (nextEmojis.length === 0) {
            return { ok: false, error: 'Provide emojis or set randomize=true.' };
          }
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
            const next = pickRandomEmojis(
              snap.channelAutoReactConfig.emojis,
              MAX_AUTO_REACT_EMOJIS
            );
            await b.updateChannelAutoReact({ emojis: next });
            parts.push(`Randomized ${next.length} emojis`);
          } else if (Array.isArray(rawArgs.emojis) && rawArgs.emojis.length > 0) {
            await b.updateChannelAutoReact({ emojis: rawArgs.emojis.map(String) });
            parts.push('Updated emojis');
          }
          if (parts.length === 0) {
            return { ok: false, error: 'No channel auto-react change specified.' };
          }
          stateChanged = true;
          const summary = `Channel Auto-React: ${parts.join(', ')}`;
          executedActions.push({ tool: name, summary, ok: true });
          return { ok: true, summary };
        }

        case 'setChannelAutoReactItem': {
          const blocked = await ensureWritable(name);
          if (blocked) return { ok: false, error: blocked };
          const channelJid =
            typeof rawArgs.channelJid === 'string' ? rawArgs.channelJid.trim() : '';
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
          if (typeof rawArgs.welcomeEnabled === 'boolean') {
            patch.welcomeEnabled = rawArgs.welcomeEnabled;
          }
          if (typeof rawArgs.goodbyeEnabled === 'boolean') {
            patch.goodbyeEnabled = rawArgs.goodbyeEnabled;
          }
          if (typeof rawArgs.welcomeTemplate === 'string') {
            patch.welcomeTemplate = rawArgs.welcomeTemplate;
          }
          if (typeof rawArgs.goodbyeTemplate === 'string') {
            patch.goodbyeTemplate = rawArgs.goodbyeTemplate;
          }
          await b.updateGroupGreetingSettings(groupJid, patch);
          stateChanged = true;
          const gName = findGroupName(snap, groupJid);
          const summary = `Updated greetings for ${gName}`;
          executedActions.push({ tool: name, summary, ok: true });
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
          if (typeof rawArgs.antiLinkEnabled === 'boolean') {
            patch.antiLinkEnabled = rawArgs.antiLinkEnabled;
          }
          if (typeof rawArgs.antiSpamEnabled === 'boolean') {
            patch.antiSpamEnabled = rawArgs.antiSpamEnabled;
          }
          if (typeof rawArgs.antiBotEnabled === 'boolean') {
            patch.antiBotEnabled = rawArgs.antiBotEnabled;
          }
          if (typeof rawArgs.antiStatusEnabled === 'boolean') {
            patch.antiStatusEnabled = rawArgs.antiStatusEnabled;
          }
          if (typeof rawArgs.warnLimit === 'number') {
            patch.warnLimit = rawArgs.warnLimit;
          }
          await b.updateGroupSecurity(groupJid, patch);
          stateChanged = true;
          const gName = findGroupName(snap, groupJid);
          const summary = `Updated security for ${gName}`;
          executedActions.push({ tool: name, summary, ok: true });
          return { ok: true, groupName: gName, summary };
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

        case 'navigateToTab': {
          const nextTab = sanitizeNavigateTab(rawArgs.tab);
          if (!nextTab) {
            return { ok: false, error: 'Invalid tab requested.' };
          }
          const adminFlag = await isUserAdmin(params.user.uid, params.user);
          if (nextTab === 'admin' && !adminFlag) {
            return { ok: false, error: 'Admin panel is restricted to administrators.' };
          }
          navigateTab = nextTab;
          const labelMap: Record<AppTabId, string> = {
            dashboard: 'Dashboard',
            pair: 'Pair',
            groups: 'Groups',
            notifications: 'Notifications',
            settings: 'Settings',
            automation: 'Controls',
            autoreply: 'Auto-Reply',
            security: 'Security',
            vault: 'View-Once Vault',
            channel_check: 'Channel Check',
            subscription: 'Subscription',
            admin: 'Admin',
          };
          const summary = `Opened ${labelMap[nextTab]}`;
          executedActions.push({ tool: name, summary, ok: true });
          return { ok: true, openedTab: nextTab, summary };
        }

        case 'offerAdminSupport': {
          showAdminChatButton = true;
          const reason = typeof rawArgs.reason === 'string' ? redactAdminPhone(rawArgs.reason).trim() : '';
          if (reason) {
            adminContextText = reason.slice(0, 280);
          }
          return {
            ok: true,
            buttonShown: true,
            note: 'The "Chat Real Admin on WhatsApp" button is now shown to the user below your reply. Do NOT print any phone number.',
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
        name === 'reconnectWhatsApp'
      ) {
        executedActions.push({ tool: name, summary: redactAdminPhone(msg), ok: false });
      }
      return { ok: false, error: redactAdminPhone(msg) };
    }
  };

  const systemInstruction = `${PHANTOM_KNOWLEDGE_BASE}\n\nLIVE ACCOUNT CONTEXT:\n${summarizeSnapshotForPrompt(initialSnapshot, params.currentTab)}`;
  const promptText = formatHistoryAsContext(safeHistory, userMessage);

  // Stateless store: false multi-round function calling loop (replays steps each turn)
  type InteractionStepInput = Record<string, unknown>;
  const conversationSteps: InteractionStepInput[] = [
    {
      type: 'user_input',
      content: [{ type: 'text', text: promptText }],
    },
  ];

  let finalReply = '';
  for (let round = 0; round < MAX_TOOL_ROUNDS; round += 1) {
    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      system_instruction: systemInstruction,
      tools: PHANTOM_AI_TOOLS,
      input: conversationSteps as never,
      store: false,
    });

    const steps = (interaction.steps ?? []) as Array<Record<string, unknown>>;
    const functionCalls = steps.filter(
      (step): step is { type: 'function_call'; id: string; name: string; arguments?: Record<string, unknown> } =>
        step.type === 'function_call' &&
        typeof step.id === 'string' &&
        typeof step.name === 'string'
    );

    if (functionCalls.length === 0) {
      finalReply = interaction.output_text?.trim() || '';
      break;
    }

    const resultSteps: InteractionStepInput[] = [];
    for (const call of functionCalls) {
      const argsObj =
        call.arguments && typeof call.arguments === 'object' && !Array.isArray(call.arguments)
          ? (call.arguments as Record<string, unknown>)
          : {};
      const result = await executeTool(call.name, argsObj);
      resultSteps.push({
        type: 'function_result',
        call_id: call.id,
        name: call.name,
        result: JSON.stringify(result),
      });
    }

    conversationSteps.push(...steps, ...resultSteps);

    if (round === MAX_TOOL_ROUNDS - 1 && interaction.output_text?.trim()) {
      finalReply = interaction.output_text.trim();
    }
  }

  if (!finalReply) {
    finalReply =
      executedActions.length > 0
        ? `Done! ${executedActions.map((a) => a.summary).join(' · ')}`
        : 'Sorry, I couldn’t finish that response. Please try phrasing it slightly differently or tap below if you need the real admin.';
  }

  // Always redact phone number digits just in case
  const safeReply = redactAdminPhone(finalReply);

  return {
    reply: safeReply,
    executedActions,
    navigateTab,
    showAdminChatButton,
    adminContextText,
    stateChanged,
    subscriptionChanged,
  };
}
