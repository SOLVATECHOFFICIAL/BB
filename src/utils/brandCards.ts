import { DEFAULT_PUBLIC_SITE_URL, PHANTOM_BRAND } from './branding.ts';
import {
  OFFICIAL_SUPPORT_WHATSAPP,
  formatCountdownMMSS,
  formatRemainingTime,
  type SubscriptionPlan,
  type SubscriptionStatus,
} from './subscription.ts';

export function resolvePhantomPublicUrl(): string {
  const configured =
    typeof process !== 'undefined'
      ? (process.env.APP_URL || process.env.PUBLIC_SITE_URL || '').trim().replace(/\/+$/, '')
      : '';
  if (configured && /^https?:\/\//i.test(configured)) {
    return configured;
  }
  return DEFAULT_PUBLIC_SITE_URL;
}

export function formatPlanPrice(plan: Pick<SubscriptionPlan, 'price' | 'currency'>): string {
  const amount = Number(plan.price);
  if (!Number.isFinite(amount) || amount <= 0) return 'Contact support';
  const currency = (plan.currency || 'NGN').toUpperCase();
  const formatted = Math.round(amount).toLocaleString('en-US');
  if (currency === 'NGN') return `₦${formatted}`;
  return `${currency} ${formatted}`;
}

export function formatExpiryDateTime(iso: string | null): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toUTCString().replace(' GMT', ' UTC');
}

export function buildOwnerCardText(params: {
  ownerName: string;
  ownerContact?: string | null;
  ownerWebsite?: string | null;
  planName: string;
  isCloudBacked: boolean;
  siteUrl?: string;
}): string {
  const siteUrl = (params.siteUrl || resolvePhantomPublicUrl()).replace(/\/+$/, '');
  const contact = (params.ownerContact || OFFICIAL_SUPPORT_WHATSAPP).trim();
  const webUrl =
    params.ownerWebsite && /^https?:\/\//i.test(params.ownerWebsite.trim())
      ? params.ownerWebsite.trim()
      : siteUrl;

  return [
    `╭──〔 👑 *${PHANTOM_BRAND.fullBrand}* 〕──╮`,
    '',
    `👤 *Owner:* ${params.ownerName || PHANTOM_BRAND.defaultOwnerName}`,
    contact ? `📞 *Support:* ${contact}` : null,
    `🌐 *Website:* ${webUrl}`,
    `💳 *Plan:* ${params.planName} (${params.isCloudBacked ? 'Verified' : 'Standard'})`,
    '',
    `╰────────────────────────╯`,
  ]
    .filter((line): line is string => Boolean(line !== null))
    .join('\n');
}

export function buildSignatureCardText(params: {
  ownerName: string;
  planName: string;
  isAdmin?: boolean;
  siteUrl?: string;
}): string {
  const siteUrl = (params.siteUrl || resolvePhantomPublicUrl()).replace(/\/+$/, '');
  return [
    `✅ *${PHANTOM_BRAND.fullBrand} Official Signature*`,
    '',
    `• *Owner:* ${params.ownerName || PHANTOM_BRAND.defaultOwnerName}`,
    `• *Edition:* ${params.isAdmin ? '∞ Admin Unlimited' : params.planName}`,
    `• *Engine:* ${PHANTOM_BRAND.engineLabel}`,
    `• *Website:* ${siteUrl}`,
  ].join('\n');
}

export function buildShareCardText(siteUrl?: string): string {
  const url = (siteUrl || resolvePhantomPublicUrl()).replace(/\/+$/, '');
  return [
    `⚡ *${PHANTOM_BRAND.fullBrand} — WhatsApp Automation*`,
    '',
    '• Anti-Delete & Anti-Edit (DM recovery)',
    '• View-Once Vault & Auto-Capture',
    '• Status Auto-View, Auto-Like & Scheduled Status',
    '• Full-quality `.sticker` / `.antisticker`',
    '• Group Security (Anti-Link, Anti-Bot, Anti-Status, Warns)',
    '• `.ai` & `.read` OCR powered by Gemini',
    '• 24h Offline Backup + Instant Reconnect',
    '',
    `🌐 *Launch PHANTOM:*`,
    url,
  ].join('\n');
}

export function buildPlansCardText(params: {
  plans: SubscriptionPlan[];
  source: 'firestore' | 'base_templates';
  supportContact?: string | null;
  instructions?: string | null;
  siteUrl?: string;
}): string {
  const url = (params.siteUrl || resolvePhantomPublicUrl()).replace(/\/+$/, '');
  const contact = (params.supportContact || OFFICIAL_SUPPORT_WHATSAPP).trim();
  const activePlans = params.plans.filter((p) => p.active !== false);

  const lines: string[] = [
    `💳 *${PHANTOM_BRAND.productName} Licence Plans*`,
    params.source === 'firestore'
      ? '_Live catalog from server_'
      : '_Standard PHANTOM catalog_',
    '',
  ];

  if (activePlans.length === 0) {
    lines.push('_No active plans are currently published. Contact support or check the website._');
  } else {
    for (const p of activePlans) {
      const durationLabel =
        p.durationDays === null
          ? 'Lifetime'
          : `${p.durationDays} day${p.durationDays === 1 ? '' : 's'}`;
      const priceLabel = formatPlanPrice(p);
      const featureLine = Array.isArray(p.features) && p.features.length > 0
        ? p.features.slice(0, 2).join(' · ')
        : p.description || 'Full PHANTOM bot access';
      lines.push(`• *${p.name}* — *${priceLabel}* (${durationLabel})`);
      lines.push(`  _${featureLine}_`);
    }
  }

  lines.push('');
  if (params.instructions && params.instructions.trim()) {
    lines.push(`ℹ️ ${params.instructions.trim().slice(0, 180)}`);
  } else {
    lines.push('🛒 *Buy / Activate on the website:*');
  }
  lines.push(`${url}/s`);
  if (contact) {
    lines.push(`📞 Support: ${contact}`);
  }
  return lines.join('\n');
}

export interface LiveLicenseCardInput {
  planName: string;
  status: SubscriptionStatus;
  isAdmin: boolean;
  isLifetime: boolean;
  expiresAt: string | null;
  trialExpiresAt: string | null;
  accountSuspended: boolean;
  suspensionReason?: string | null;
  source: 'firestore' | 'local';
  nowMs?: number;
  siteUrl?: string;
}

export function buildExpireCardText(input: LiveLicenseCardInput): string {
  const nowMs = input.nowMs ?? Date.now();
  const url = (input.siteUrl || resolvePhantomPublicUrl()).replace(/\/+$/, '');
  const effectiveExpiryIso =
    input.status === 'trial_active' || input.status === 'trial_expired'
      ? input.trialExpiresAt || input.expiresAt
      : input.expiresAt;
  const expiryMs = effectiveExpiryIso ? Date.parse(effectiveExpiryIso) : NaN;
  const isExpiredByClock = Number.isFinite(expiryMs) && expiryMs <= nowMs;

  let statusLabel = 'Inactive';
  let validityLine = 'No active licence or trial';
  let expiryDateLine: string | null = null;
  let actionLine: string | null = `Renew on website:\n${url}/s`;

  if (input.isAdmin) {
    statusLabel = '∞ Admin Unlimited';
    validityLine = 'Never expires';
    actionLine = null;
  } else if (input.isLifetime) {
    statusLabel = '∞ Lifetime Active';
    validityLine = 'Never expires';
    actionLine = null;
  } else if (input.status === 'trial_active' && !isExpiredByClock && effectiveExpiryIso) {
    statusLabel = input.accountSuspended ? 'Suspended (Trial running)' : 'Free Trial Active';
    const remMs = expiryMs - nowMs;
    validityLine =
      remMs < 60 * 60 * 1000
        ? `${formatCountdownMMSS(effectiveExpiryIso, nowMs)} remaining`
        : formatRemainingTime(effectiveExpiryIso, nowMs);
    expiryDateLine = formatExpiryDateTime(effectiveExpiryIso);
  } else if (input.status === 'active' && !isExpiredByClock && effectiveExpiryIso) {
    statusLabel = input.accountSuspended ? 'Suspended (Time running)' : 'Active';
    validityLine = formatRemainingTime(effectiveExpiryIso, nowMs);
    expiryDateLine = formatExpiryDateTime(effectiveExpiryIso);
  } else if (input.status === 'trial_expired' || (input.status === 'trial_active' && isExpiredByClock)) {
    statusLabel = 'Trial Expired';
    validityLine = 'Expired';
    expiryDateLine = formatExpiryDateTime(effectiveExpiryIso);
  } else if (input.status === 'expired' || (input.status === 'active' && isExpiredByClock)) {
    statusLabel = 'Expired';
    validityLine = 'Expired';
    expiryDateLine = formatExpiryDateTime(effectiveExpiryIso);
  } else if (input.accountSuspended) {
    statusLabel = 'Suspended';
    validityLine = 'Account suspended by admin';
  }

  const lines: string[] = [
    `🔐 *${PHANTOM_BRAND.productName} Licence Status*`,
    '',
    `• *Plan:* ${input.isAdmin ? 'Admin Unlimited' : input.planName || 'None'}`,
    `• *Status:* ${statusLabel}`,
    `• *Remaining:* ${validityLine}`,
  ];

  if (expiryDateLine) {
    lines.push(`• *Ends:* ${expiryDateLine}`);
  }
  if (input.accountSuspended && input.suspensionReason) {
    lines.push(`• *Note:* ${input.suspensionReason}`);
  }
  lines.push(
    `• *Status Source:* ${input.source === 'firestore' ? 'Verified' : 'Standard'}`
  );
  if (actionLine) {
    lines.push('');
    lines.push(actionLine);
  }
  return lines.join('\n');
}
