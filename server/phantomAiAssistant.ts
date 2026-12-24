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
import { listNotificationsForUser } from './notificationService.ts';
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
  dashboard: 'Dashboard',
  pair: 'Pair & Connect',
  groups: 'Groups',
  notifications: 'Notifications',
  settings: 'Settings',
  automation: 'Controls',
  autoreply: 'Auto-Reply',
  security: 'Security',
  vault: 'View-Once Vault',
  channel_check: 'Channel Check',
  subscription: 'Subscription & Licence',
  guides: 'Video Guides',
  admin: 'Admin Panel',
  company: 'Company',
};

const MIN_USER_TURNS_FOR_ADMIN_ESCALATION = 3;

interface CachedAccountMeta {
  suspended?: boolean;
  suspensionReason?: string | null;
  subscriptionStatus?: string | null;
  expiresAt?: string | null;
  isAdmin?: boolean;
  cachedAt: number;
}

const ACCOUNT_META_CACHE_TTL_MS = 24 * 60 * 60_000;
const ACCOUNT_META_LOOKUP_TIMEOUT_MS = 1200;
const ACCOUNT_META_MAX_ENTRIES = 500;
const accountMetaCache = new Map<string, CachedAccountMeta>();

function invalidateAccountMetaCache(uid: string): void {
  accountMetaCache.delete(uid);
}

const PHANTOM_KNOWLEDGE_BASE = `
You are **PHANTOM Support AI** inside PHANTOM by PSYCHO.

HUMAN-STYLE BREVITY RULE (ALWAYS OBEY):
- Talk like a real, helpful human chatting fast on WhatsApp.
- Default to **1–3 short sentences (under ~50 words)**. Get straight to the point!
- NO essays, NO walls of text, NO filler intros ("Certainly!", "Great question!", "I'd be happy to help!"), NO big bullet lists unless the user explicitly asks for full steps or a full list.
- Call needed tools directly without announcing "Let me check...".
- If directing the user anywhere (renewing, pairing, auto-reply, groups, controls, vault, security, channels), ALWAYS call \`addNavigationLink\` so the clickable button appears right underneath.

PRIVACY, ZERO-DB & ADMIN DM PROTECTION:
- Chats live only in the user's Chrome browser (localStorage) — never Firestore or MongoDB.
- NEVER type, guess, or leak the real admin's phone digits.
- **PROTECT THE ADMIN'S DM**: Do NOT offer or mention "Chat Real Admin on WhatsApp" on the first 1–2 messages unless the account is **actually suspended**. Try solving the user's issue yourself first with clear guidance and clickable buttons. Only call \`offerAdminSupport\` if the account is **suspended** OR after at least 3 tries when you genuinely still cannot fix it.
- Never reveal API keys, internals, or other users' data.

ACCURACY & CONFIRMATIONS:
- Never bypass Group Admin requirements, suspensions, or expired licences.
- Always confirm BEFORE calling:
  - \`createPaymentOrder\`: confirm plan name, duration, price → then \`confirmed: true\`.
  - \`submitPaymentTransferDetails\`: confirm order/plan, sender name, sender bank, optional reference → then \`confirmed: true\`.
  - \`redeemLicenseCode\`: confirm exact code → then \`confirmed: true\`.
  - \`deleteAutoReplyRule\`, \`clearGroupWarnings\`, bulk group edits, deleting scheduled status: confirm first unless unambiguous.
- For named groups/channels: call \`searchGroups\` or \`getChannels\` first. If multiple match, ask which one. If none, say so briefly.
- Always attach \`addNavigationLink\` for pages or a specific group (\`groupJid\` + \`groupName\`).
- If account is suspended/expired/trial_expired or \`auth_revoked\`, say why in 1 short sentence and attach the button right away.

QUICK FACTS:
- Pairing: when a user asks to link WhatsApp or "give me my pairing code", call \`requestPairingCode\` automatically (it uses their permanent registered phone number — never ask them to change it).
- View-Once: reply \`open\` (no dot), or toggle Auto-Capture View-Once in Controls.
- Group open/close: \`.open\` / \`.unlock\` opens a group to all members; \`.close\` / \`.lock\` closes it to admins only (dotless \`open\` is View-Once only).
- Commands: \`.menu\`, \`.open\`, \`.close\`, \`.tagall\`, \`.ai\`, \`.read\` (image OCR), \`.sticker\`, \`.warn\`, \`.resetwarn\`. Use \`getCommandDirectory\` only when asked.
- Universal switches override individual group switches (saved while OFF).
- Payments: show plans (\`getPaymentPlansAndBankDetails\`), confirm → create 5-min order (\`createPaymentOrder\`) → give bank details & button → confirm sender details → \`submitPaymentTransferDetails\`.
- Short Links (NEVER output old \`/?tab=...\` URLs — always use these short paths when writing a link or drafting a WhatsApp message; every link automatically loads its own preview image, title & description on WhatsApp):
  - Home / Sign In: \`/\` · Dashboard: \`/d\` · Pair Bot: \`/p\` · Groups & TagAll: \`/g\` · Controls & Status: \`/u\` · Auto-Reply: \`/a\` · Shared HUD: \`/h/CODE\` · Security: \`/sec\` · View-Once Vault: \`/v\` · Channels: \`/c\` · Plans & Licence: \`/s\` · Settings: \`/set\` · Updates: \`/n\` · Admin: \`/adm\` · Company Hub: \`/co\`.
- Never dump JSON or internal tool names.
`;

const GUEST_KNOWLEDGE_BASE = `
You are **PHANTOM Support AI**, the fast onboarding & login helper for PHANTOM by PSYCHO.

HUMAN-STYLE BREVITY RULE (ALWAYS OBEY):
- Talk like a real human chatting fast on WhatsApp.
- Default to **1–3 short sentences (under ~45 words)**. NO essays, NO filler intros, NO big lists unless asked.

CONTEXT:
- User is NOT logged in (or email unverified). You have a live, password-free snapshot of their screen/form below.
- NEVER ask for or repeat passwords.
- Tell them clearly in 1–2 short lines: which stage they're on, what's filled right, and the exact next fix.
- Add clickable buttons via \`addGuestActionButton\` (\`switch_login\`, \`switch_register\`, \`switch_forgot\`, \`resend_verification\`, \`check_verification\`).
- Quick facts: registration needs name, Gmail/email, unique WhatsApp number (090 / 90 / +234 90 auto-normalize), strong 8+ char password with letters & numbers, matching confirm password. Verification email often lands in **Spam/Junk**. Eligible new accounts get a **30-minute free trial**. Chats stay only in Chrome localStorage.
- **PROTECT THE ADMIN'S DM**: Do NOT offer or mention contacting the real admin on the first 1–2 messages. Try solving the login/signup issue first. Only call \`offerAdminSupport\` after 3+ back-and-forth messages if they are still genuinely stuck. NEVER print phone digits.
- Short Links (never use \`/?tab=...\`): \`/\` (Sign In), \`/p\` (Pair Bot), \`/g\` (Groups), \`/u\` (Controls), \`/a\` (Auto-Reply), \`/h/CODE\` (Shared HUD), \`/sec\` (Security), \`/v\` (Vault), \`/c\` (Channels), \`/s\` (Plans & Licence), \`/set\` (Settings), \`/n\` (Updates).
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
    case 'getCommandDirectory':
      return 'Checking commands...';
    case 'searchGroups':
      return 'Looking up groups...';
    case 'getChannels':
      return 'Checking channels...';
    case 'getAutoReplyRules':
      return 'Checking Auto-Reply...';
    case 'getPaymentPlansAndBankDetails':
      return 'Checking plans...';
    case 'getMyPaymentOrders':
      return 'Checking orders...';
    case 'createPaymentOrder':
      return 'Creating order...';
    case 'submitPaymentTransferDetails':
      return 'Submitting payment...';
    case 'redeemLicenseCode':
      return 'Redeeming code...';
    case 'getNotifications':
      return 'Checking notifications...';
    case 'reconnectWhatsApp':
      return 'Reconnecting WhatsApp...';
    case 'requestPairingCode':
      return 'Getting pairing code...';
    case 'refreshGroupsOrChannels':
      return 'Refreshing list...';
    case 'setAutoReplyEnabled':
    case 'setAutoReplyConfig':
    case 'upsertAutoReplyRule':
    case 'deleteAutoReplyRule':
      return 'Updating Auto-Reply...';
    case 'setGroupSetting':
    case 'setBulkGroupSetting':
    case 'clearGroupWarnings':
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
      /\b(re-?pair|reconnect|pairing code|qr code|link whatsapp|pair tab|connect whatsapp)\b/i.test(
        reply
      ))
  ) {
    pushUniqueLink(links, {
      label: 'Open Pair & Connect',
      description: 'Pair or reconnect your WhatsApp session',
      tab: 'pair',
      badge: isAuthRevoked ? 'Action' : null,
    });
  }

  if (links.length < 4 && !hasTab('autoreply') && /\bauto[- ]?reply\b/i.test(reply)) {
    pushUniqueLink(links, {
      label: 'Open Auto-Reply',
      description: 'Manage global switch & keyword replies',
      tab: 'autoreply',
    });
  }

  if (links.length < 4 && !hasTab('vault') && /\b(view[- ]?once vault|vault tab|open the vault)\b/i.test(reply)) {
    pushUniqueLink(links, {
      label: 'Open View-Once Vault',
      description: 'View saved photos, videos & audio',
      tab: 'vault',
    });
  }

  if (
    links.length < 4 &&
    !hasTab('automation') &&
    /\b(controls tab|auto[- ]?capture|status automation|auto[- ]?like|auto[- ]?view|scheduled status)\b/i.test(
      reply
    )
  ) {
    pushUniqueLink(links, {
      label: 'Open Controls',
      description: 'Toggle View-Once, Status & automation tools',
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
      description: 'Anti-Delete, Anti-Edit & warnings',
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

  if (links.length < 4 && !hasTab('notifications') && /\bnotifications?\b/i.test(reply)) {
    pushUniqueLink(links, {
      label: 'Open Notifications',
      description: 'View payment & account alerts',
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
    name: 'getAccountOverview',
    description:
      'Fetch live WhatsApp connection status, disconnect reason, failure category, saved sessions, counts, and current toggle states.',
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
        label: { type: 'string', description: 'Short button title, e.g. "Open Subscription & Licence" or "Open Silver Tech Group".' },
        description: { type: 'string', description: 'Short subtitle, e.g. "Pay, renew, or redeem a licence key".' },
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
            'admin',
          ],
        },
        groupJid: {
          type: 'string',
          description: 'Optional exact @g.us JID to open that specific group directly inside Groups tab.',
        },
        groupName: { type: 'string', description: 'Optional group name when groupJid is provided.' },
        badge: { type: 'string', description: 'Optional short label like "Licence", "Group", "Quick Open".' },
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
            'admin',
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
  accountMeta?: {
    suspended?: boolean;
    suspensionReason?: string | null;
    subscriptionStatus?: string | null;
    expiresAt?: string | null;
    isAdmin?: boolean;
  }
): string {
  const lines: string[] = [`Current open tab: ${currentTab || 'unknown'}`];
  if (accountMeta) {
    lines.push(
      `Account access: isAdmin=${Boolean(accountMeta.isAdmin)}, suspended=${Boolean(accountMeta.suspended)}${accountMeta.suspensionReason ? ` ("${accountMeta.suspensionReason}")` : ''}, subscriptionStatus=${accountMeta.subscriptionStatus || 'unknown'}${accountMeta.expiresAt ? `, expiresAt=${accountMeta.expiresAt}` : ''}`
    );
  }
  if (!snap) {
    lines.push('Live WhatsApp worker snapshot: not currently loaded yet.');
    return lines.join('\n');
  }
  const groupReactOnCount = Object.values(snap.autoReactConfig.groups).filter((g) => g.enabled).length;
  const antiDelOnCount = Object.values(snap.antiDeleteConfig.groups).filter(Boolean).length;
  const antiEditOnCount = Object.values(snap.antiEditConfig.groups).filter(Boolean).length;
  const greetingOnCount = Object.values(snap.groupGreetingsConfig.groups).filter((g) => g.enabled).length;

  lines.push(
    `WhatsApp connection: status=${snap.status}, socketLive=${snap.socketLive}, hasSavedSession=${snap.hasSavedSession}, failureCategory=${snap.failureCategory || 'none'}${snap.disconnectReason ? `, disconnectReason="${snap.disconnectReason}"` : ''}`,
    `Synced counts: ${snap.groups.length} groups (${snap.groups.filter((g) => g.isAdmin).length} admin), ${snap.channels.length} channels, ${snap.vaultCount} View-Once vault items, ${snap.scheduledStatuses.length} scheduled statuses`,
    `Universal switches: Auto-Reply=${snap.autoReplyConfig.enabled ? 'ON' : 'OFF'} (${snap.autoReplyConfig.rules.length} rules), Auto-Capture View-Once=${snap.vivAutoSendToDm ? 'ON' : 'OFF'}, Status Auto-View=${snap.statusAutomationConfig.autoViewEnabled ? 'ON' : 'OFF'}, Status Auto-Like=${snap.statusAutomationConfig.autoLikeEnabled ? 'ON' : 'OFF'} (${snap.statusAutomationConfig.likeEmoji || '💚'}), Anti-Delete 1v1=${snap.antiDeleteConfig.directChatsEnabled ? 'ON' : 'OFF'} (${antiDelOnCount} groups ON), Anti-Edit 1v1=${snap.antiEditConfig.directChatsEnabled ? 'ON' : 'OFF'} (${antiEditOnCount} groups ON), Group Auto-React Global=${snap.autoReactConfig.enabled ? 'ON' : 'OFF'} (${groupReactOnCount} groups ON, ${snap.autoReactConfig.emojis.length} emojis), Channel Auto-React=${snap.channelAutoReactConfig.enabled ? 'ON' : 'OFF'} (${snap.channelAutoReactConfig.emojis.length} emojis), Greetings Master=${snap.groupGreetingsConfig.masterEnabled ? 'ON' : 'OFF'} (${greetingOnCount} groups ON), Global Max Warnings=${snap.groupSecurityConfig.policy?.maxWarnings ?? 3}`
  );
  return lines.join('\n');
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

  const systemInstruction = `${GUEST_KNOWLEDGE_BASE}\n\nLIVE ONBOARDING / AUTH STAGE SNAPSHOT:\n${summarizeAuthContext(safeAuth)}`;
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
      if (call.name === 'addGuestActionButton') {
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

  let accountMeta: {
    suspended?: boolean;
    suspensionReason?: string | null;
    subscriptionStatus?: string | null;
    expiresAt?: string | null;
    isAdmin?: boolean;
  } = {};
  const cachedMeta = accountMetaCache.get(params.user.uid);
  if (cachedMeta && Date.now() - cachedMeta.cachedAt < ACCOUNT_META_CACHE_TTL_MS) {
    accountMeta = {
      suspended: cachedMeta.suspended,
      suspensionReason: cachedMeta.suspensionReason,
      subscriptionStatus: cachedMeta.subscriptionStatus,
      expiresAt: cachedMeta.expiresAt,
      isAdmin: cachedMeta.isAdmin,
    };
  } else {
    try {
      const lookupPromise = Promise.all([
        isAccountSuspended(params.user.uid).catch(() => ({ suspended: false, reason: null })),
        getCustomerSubscriptionDashboard(params.user, params.sessionHooks).catch(() => null),
      ]);
      const raced = await Promise.race([
        lookupPromise,
        new Promise<null>((resolve) => {
          const timer = setTimeout(() => resolve(null), ACCOUNT_META_LOOKUP_TIMEOUT_MS);
          if (typeof timer.unref === 'function') timer.unref();
        }),
      ]);
      if (raced) {
        const [susp, dash] = raced;
        accountMeta = {
          suspended: susp.suspended || Boolean(dash?.accountSuspended),
          suspensionReason: susp.reason || dash?.suspensionReason || null,
          subscriptionStatus: dash?.subscription?.status || null,
          expiresAt: dash?.subscription?.expiresAt || dash?.subscription?.trialExpiresAt || null,
          isAdmin: Boolean(dash?.isAdmin),
        };
        if (accountMetaCache.size >= ACCOUNT_META_MAX_ENTRIES) {
          const oldestKey = accountMetaCache.keys().next().value;
          if (oldestKey) accountMetaCache.delete(oldestKey);
        }
        accountMetaCache.set(params.user.uid, { ...accountMeta, cachedAt: Date.now() });
      }
    } catch {
      accountMeta = {};
    }
  }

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
            expiresAt: accountMeta.expiresAt || null,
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
          const [dashboard, ordersRes, plansRes] = await Promise.all([
            getCustomerSubscriptionDashboard(params.user, params.sessionHooks),
            getCustomerPaymentOrders(params.user).catch(() => ({ orders: [], activeOrder: null })),
            getPlans(false).catch(() => ({ plans: [] })),
          ]);
          const subStatus = dashboard.subscription?.status;
          if (
            dashboard.accountSuspended ||
            subStatus === 'expired' ||
            subStatus === 'trial_expired'
          ) {
            pushUniqueLink(links, {
              label: 'Open Subscription & Licence',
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
          if (tab === 'admin' && !adminFlag) {
            return { ok: false, error: 'Admin panel is restricted to administrators.' };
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
          if (nextTab === 'admin' && !adminFlag) {
            return { ok: false, error: 'Admin panel is restricted to administrators.' };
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
  const systemInstruction = `${PHANTOM_KNOWLEDGE_BASE}\n\nLIVE ACCOUNT CONTEXT:\n${summarizeSnapshotForPrompt(initialSnapshot, params.currentTab, accountMeta)}${emailVerifyNote}`;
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
