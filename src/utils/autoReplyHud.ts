import type { AutoReplyRule } from './autoReply.ts';

export type HudVisibility = 'public' | 'private';

export interface AutoReplyHudVersion {
  code: string;
  enabled: boolean;
  rules: AutoReplyRule[];
  savedAt: string;
}

export interface AutoReplyHudSnapshot {
  uid: string;
  visibility: HudVisibility;
  /** The user's active saved HUD version (slot 0). */
  current: AutoReplyHudVersion | null;
  /** Only the single previous saved HUD version (slot 1) — older keys are permanently deleted. */
  previous: AutoReplyHudVersion | null;
  /** Which slot (current or previous) is currently active in the user's live bot config. */
  activeSlot: 'current' | 'previous';
  updatedAt: string;
}

export interface AutoReplyHudPreview {
  code: string;
  ownerLabel: string;
  ruleCount: number;
  enabled: boolean;
  savedAt: string;
  rules: AutoReplyRule[];
}

export type HudImportMode = 'merge' | 'replace';

export const HUD_CODE_REGEX = /^[A-Z0-9]{6,12}$/;
export const HUD_CODE_LENGTH = 8;
export const HUD_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function normalizeHudCode(raw: string): string {
  return String(raw ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .trim();
}

export function isValidHudCode(raw: string): boolean {
  return HUD_CODE_REGEX.test(normalizeHudCode(raw));
}

export function buildHudShareUrl(code: string, baseOrigin?: string): string {
  const cleanCode = normalizeHudCode(code);
  const origin =
    (baseOrigin && baseOrigin.trim()) ||
    (typeof window !== 'undefined' && window.location?.origin ? window.location.origin : '');
  const path = cleanCode ? `/h/${encodeURIComponent(cleanCode)}` : '/a';
  return origin ? `${origin.replace(/\/+$/, '')}${path}` : path;
}

export function buildHudShareMessage(params: {
  code: string;
  ruleCount: number;
  baseOrigin?: string;
}): string {
  const cleanCode = normalizeHudCode(params.code);
  const url = buildHudShareUrl(cleanCode, params.baseOrigin);
  return [
    `Try my PHANTOM Auto-Reply HUD (${params.ruleCount} rule${params.ruleCount === 1 ? '' : 's'})!`,
    `HUD Code: *${cleanCode}*`,
    `Tap to preview & import: ${url}`,
  ].join('\n');
}

export function mergeAutoReplyRules(
  existing: AutoReplyRule[],
  incoming: AutoReplyRule[],
  mode: HudImportMode
): AutoReplyRule[] {
  if (mode === 'replace') {
    return incoming.map((rule, idx) => ({
      ...rule,
      id: rule.id || `hud_${Date.now()}_${idx}`,
    }));
  }

  const normalizedExistingKeys = new Set(
    existing.map((r) => `${r.scope}:${r.matchMode}:${r.trigger.trim().toLowerCase()}`)
  );
  const merged = [...existing];
  incoming.forEach((rule, idx) => {
    const key = `${rule.scope}:${rule.matchMode}:${rule.trigger.trim().toLowerCase()}`;
    if (!normalizedExistingKeys.has(key)) {
      normalizedExistingKeys.add(key);
      merged.push({
        ...rule,
        id: `hud_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
      });
    }
  });
  return merged;
}

export const LEGACY_AUTOREPLY_DRAFT_KEY = 'phantom_autoreply_draft_v1';

export function getAutoReplyLiveCacheKey(uid: string): string {
  return `phantom_autoreply_live_v2:${uid}`;
}

export function getAutoReplyDraftStorageKey(uid: string): string {
  return `phantom_autoreply_draft_v2:${uid}`;
}

export function getActiveHudVersion(
  hud: AutoReplyHudSnapshot | null | undefined
): AutoReplyHudVersion | null {
  if (!hud) return null;
  if (hud.activeSlot === 'previous' && hud.previous) {
    return hud.previous;
  }
  return hud.current ?? hud.previous ?? null;
}

export function canonicalizeAutoReplyRuleForCompare(rule: Partial<AutoReplyRule>) {
  return {
    id: typeof rule.id === 'string' ? rule.id.trim() : '',
    enabled: rule.enabled !== false,
    trigger: typeof rule.trigger === 'string' ? rule.trigger : '',
    matchMode: rule.matchMode ?? 'contains',
    similarityPercent:
      typeof rule.similarityPercent === 'number' && Number.isFinite(rule.similarityPercent)
        ? Math.round(rule.similarityPercent)
        : 50,
    reply: typeof rule.reply === 'string' ? rule.reply : '',
    scope: rule.scope ?? 'all',
    groupReplyMode: rule.groupReplyMode ?? '',
    groupOnlyWhenTagged: Boolean(rule.groupOnlyWhenTagged),
    groupOnlyWhenReplied: Boolean(rule.groupOnlyWhenReplied),
    cooldownSeconds:
      typeof rule.cooldownSeconds === 'number' && Number.isFinite(rule.cooldownSeconds)
        ? Math.round(rule.cooldownSeconds)
        : 10,
    caseSensitive: Boolean(rule.caseSensitive),
  };
}

export function areAutoReplyConfigsEqual(
  a: { enabled: boolean; rules: Partial<AutoReplyRule>[] },
  b: { enabled: boolean; rules: Partial<AutoReplyRule>[] }
): boolean {
  if (Boolean(a.enabled) !== Boolean(b.enabled)) return false;
  const rulesA = Array.isArray(a.rules) ? a.rules : [];
  const rulesB = Array.isArray(b.rules) ? b.rules : [];
  if (rulesA.length !== rulesB.length) return false;
  for (let i = 0; i < rulesA.length; i += 1) {
    const ca = canonicalizeAutoReplyRuleForCompare(rulesA[i]);
    const cb = canonicalizeAutoReplyRuleForCompare(rulesB[i]);
    if (
      ca.id !== cb.id ||
      ca.enabled !== cb.enabled ||
      ca.trigger !== cb.trigger ||
      ca.matchMode !== cb.matchMode ||
      ca.similarityPercent !== cb.similarityPercent ||
      ca.reply !== cb.reply ||
      ca.scope !== cb.scope ||
      ca.groupReplyMode !== cb.groupReplyMode ||
      ca.groupOnlyWhenTagged !== cb.groupOnlyWhenTagged ||
      ca.groupOnlyWhenReplied !== cb.groupOnlyWhenReplied ||
      ca.cooldownSeconds !== cb.cooldownSeconds ||
      ca.caseSensitive !== cb.caseSensitive
    ) {
      return false;
    }
  }
  return true;
}

