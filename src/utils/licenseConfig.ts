export interface LicensePlan {
  id: string;
  name: string;
  durationDays: number;
  priceLabel: string;
  features: string;
}

export interface LicenseConfig {
  /** 'local' now; ready to switch to 'firebase' once Firebase licensing is connected */
  source: 'local' | 'firebase';
  active: boolean;
  planName: string;
  licenseKey: string;
  expiresAt: string | null;
  isLifetime?: boolean;
  ownerName: string;
  ownerContact: string;
  ownerWebsite: string;
  paymentNote: string;
  plans: LicensePlan[];
}

export interface SpamSettings {
  /** Strictly clamped between 1ms and 100ms */
  delayMs: number;
  maxCount: number;
}

export interface SpamStatusSnapshot {
  running: boolean;
  sent: number;
  total: number;
  chatJid: string | null;
  delayMs: number;
}

export const MIN_SPAM_DELAY_MS = 1;
export const MAX_SPAM_DELAY_MS = 100;

export const DEFAULT_SPAM_SETTINGS: SpamSettings = {
  delayMs: 25,
  maxCount: 200,
};

export function clampSpamDelayMs(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_SPAM_SETTINGS.delayMs;
  return Math.max(MIN_SPAM_DELAY_MS, Math.min(MAX_SPAM_DELAY_MS, Math.round(value)));
}

export const DEFAULT_LICENSE_CONFIG: LicenseConfig = {
  source: 'local',
  active: true,
  planName: 'Owner Preview',
  licenseKey: '',
  expiresAt: null,
  ownerName: 'PSYCHO',
  ownerContact: '',
  ownerWebsite: '',
  paymentNote: 'Manage plans and OPay transfer payments inside the PHANTOM Subscription tab.',
  plans: [
    {
      id: 'starter_30d',
      name: 'Monthly',
      durationDays: 30,
      priceLabel: '30 days',
      features: 'All commands, 24h backup, Status Scheduler, Gemini AI & OCR',
    },
    {
      id: 'pro_90d',
      name: 'Quarterly',
      durationDays: 90,
      priceLabel: '90 days',
      features: 'Priority reconnect, full security suite, Status Scheduler',
    },
    {
      id: 'annual_365d',
      name: 'Yearly',
      durationDays: 365,
      priceLabel: '365 days',
      features: 'Full access for a full year with all future upgrades',
    },
  ],
};

export function sanitizeLicenseConfig(
  raw: Partial<LicenseConfig> | null | undefined
): LicenseConfig {
  const plans = Array.isArray(raw?.plans)
    ? raw.plans
        .filter((p): p is LicensePlan => Boolean(p && typeof p.name === 'string'))
        .slice(0, 6)
        .map((p, idx) => ({
          id: typeof p.id === 'string' && p.id.trim() ? p.id.trim() : `plan_${idx}`,
          name: p.name.trim(),
          durationDays: Math.max(1, Math.floor(Number(p.durationDays) || 30)),
          priceLabel: typeof p.priceLabel === 'string' ? p.priceLabel.trim() : 'Custom',
          features: typeof p.features === 'string' ? p.features.trim() : '',
        }))
    : DEFAULT_LICENSE_CONFIG.plans;

  return {
    source: raw?.source === 'firebase' ? 'firebase' : 'local',
    active: typeof raw?.active === 'boolean' ? raw.active : true,
    planName:
      typeof raw?.planName === 'string' && raw.planName.trim()
        ? raw.planName.trim()
        : DEFAULT_LICENSE_CONFIG.planName,
    licenseKey: typeof raw?.licenseKey === 'string' ? raw.licenseKey.trim() : '',
    expiresAt: typeof raw?.expiresAt === 'string' && raw.expiresAt.trim() ? raw.expiresAt.trim() : null,
    ...(typeof raw?.isLifetime === 'boolean' ? { isLifetime: raw.isLifetime } : {}),
    ownerName:
      typeof raw?.ownerName === 'string' && raw.ownerName.trim()
        ? raw.ownerName.trim()
        : DEFAULT_LICENSE_CONFIG.ownerName,
    ownerContact: typeof raw?.ownerContact === 'string' ? raw.ownerContact.trim() : '',
    ownerWebsite: typeof raw?.ownerWebsite === 'string' ? raw.ownerWebsite.trim() : '',
    paymentNote:
      typeof raw?.paymentNote === 'string'
        ? raw.paymentNote.trim()
        : DEFAULT_LICENSE_CONFIG.paymentNote,
    plans: plans.length > 0 ? plans : DEFAULT_LICENSE_CONFIG.plans,
  };
}
