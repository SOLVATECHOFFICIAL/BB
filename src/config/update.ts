/**
 * ============================================================================
 * PHANTOM — CENTRAL SEASONAL UPDATE FILE
 * ============================================================================
 * This is the SINGLE file that controls EVERYTHING for the active seasonal
 * theme: color palette, celebration lights, fireworks bursts, golden confetti
 * sparkles, global Lagos countdown banner, and flat plan discount.
 *
 * How it works:
 * - Toggle Season ON in the Admin Console → the ENTIRE New Year 2027
 *   experience activates live across every screen + checkout prices apply
 *   the flat 25% discount + New Year Auto-Wish becomes active (default ON).
 * - Toggle Season OFF in the Admin Console → website returns instantly to
 *   the normal PHANTOM look, untouched base plan prices, and pauses Auto-Wish.
 * - For any future season (Easter, World Cup, Ramadan, Black Friday, etc.),
 *   simply replace ACTIVE_SEASON_UPDATE below.
 * ============================================================================
 */

export type SeasonThemeStyle = 'newyear' | 'easter' | 'worldcup' | 'promo' | 'custom';

export interface SeasonThemePalette {
  /** Primary button / active tab / accent color */
  primary: string;
  /** Hover shade for primary buttons */
  primaryHover: string;
  /** Deeper secondary accent shade */
  secondary: string;
  /** Lighter readable text accent shade on dark backgrounds */
  light: string;
  /** Festive highlight accent (champagne gold for New Year 2027) */
  accent: string;
  /** Complementary festive accent (ice sparkle cyan for New Year 2027) */
  tertiary: string;
  /** Soft RGB values used for atmospheric glows and rings */
  glowRgb: string;
  secondaryGlowRgb: string;
  tertiaryGlowRgb: string;
  /** Elevated card tint when highlighted */
  elevatedTint: string;
}

export interface SeasonDecorationsConfig {
  enabled: boolean;
  /** Glowing curved champagne/gold celebration lights across top & sides */
  showLightRope: boolean;
  /** Color palette used on lights, fireworks, confetti, and banners */
  bulbColors: string[];
  /** Number of lights along the top viewport strip */
  ropeBulbCount: number;
  /** Legacy flag kept false for non-tree themes */
  showTrees: boolean;
  /** Subtle animated corner firework bursts on desktop & mobile */
  showFireworks: boolean;
  /** Animated golden sparkles and confetti particles */
  showParticles: boolean;
  /** Total floating animated pieces */
  floatingCount: number;
  /** Twinkling background sparkle stars */
  twinkleStarCount: number;
}

export interface SeasonUpdateConfig {
  /** Used as html[data-season="..."] for instant CSS theme switching */
  id: string;
  style: SeasonThemeStyle;
  /** Human-readable name shown in Admin Dashboard */
  name: string;
  /** Compact label for badges and toggle cards */
  shortLabel: string;
  /** Short promo text shown on plan headers & banners */
  badgeText: string;
  /** Banner headline */
  bannerTitle: string;
  /** Short banner description */
  bannerSubtitle: string;
  /** Extra festive tagline strip shown inside the banner */
  bannerTagline: string;
  /** Percentage discount applied to all paid plans while ON (0 = no discount) */
  discountPercent: number;
  /** Color palette applied while Season switch is ON */
  theme: SeasonThemePalette;
  /** Rich animated decorations shown while Season switch is ON */
  decorations: SeasonDecorationsConfig;
}

export interface SeasonUpdatePublicStatus {
  enabled: boolean;
  updatedAt: string | null;
  activeUpdate: SeasonUpdateConfig;
}

/** Global New Year 2027 target locked to Lagos, Nigeria (WAT = UTC+1, no DST). */
export const NEW_YEAR_TARGET_YEAR = 2027;
export const NEW_YEAR_TARGET_ISO = '2027-01-01T00:00:00+01:00';
export const NEW_YEAR_TARGET_MS = Date.parse(NEW_YEAR_TARGET_ISO);
export const NEW_YEAR_TIMEZONE_LABEL = 'Lagos time (WAT)';
const LAGOS_OFFSET_MS = 60 * 60 * 1000;

export const ACTIVE_SEASON_UPDATE: SeasonUpdateConfig = {
  id: 'newyear',
  style: 'newyear',
  name: 'Happy New Year 2027 Update',
  shortLabel: 'New Year 2027',
  badgeText: 'New Year 2027 · 25% Off',
  bannerTitle: 'Happy New Year 2027!',
  bannerSubtitle: 'Enjoy 25% off every plan while the New Year celebration lights are shining.',
  bannerTagline: 'New Year 2027 Special · Flat 25% Discount Applied Automatically',
  discountPercent: 25,
  theme: {
    primary: '#EAB308',
    primaryHover: '#CA8A04',
    secondary: '#A855F7',
    light: '#FDE68A',
    accent: '#F5D06B',
    tertiary: '#2DD4BF',
    glowRgb: '245, 208, 107',
    secondaryGlowRgb: '168, 85, 247',
    tertiaryGlowRgb: '56, 189, 248',
    elevatedTint: '#161124',
  },
  decorations: {
    enabled: true,
    showLightRope: true,
    bulbColors: [
      '#F5D06B', // Champagne Gold
      '#F472B6', // Rose Gold Shimmer
      '#A855F7', // Gala Violet
      '#38BDF8', // Sapphire Cyan
      '#2DD4BF', // Emerald Teal
      '#F8FAFC', // Pearl Diamond
      '#FBBF24', // Glimmering Gold
    ],
    ropeBulbCount: 24,
    showTrees: false,
    showFireworks: true,
    showParticles: true,
    floatingCount: 22,
    twinkleStarCount: 20,
  },
};

export interface NewYearCountdown {
  reached: boolean;
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
  targetIso: string;
  targetYear: number;
  timezoneLabel: string;
  formatted: string;
}

function pad2(n: number): string {
  return String(Math.max(0, Math.floor(n))).padStart(2, '0');
}

/**
 * Computes the global countdown strictly to Jan 1, 2027 00:00:00 Africa/Lagos (WAT / UTC+1).
 */
export function getNewYearCountdown(nowMs: number = Date.now()): NewYearCountdown {
  const safeNow = Number.isFinite(nowMs) ? nowMs : Date.now();
  const remainingMs = Math.max(0, NEW_YEAR_TARGET_MS - safeNow);
  if (remainingMs <= 0) {
    return {
      reached: true,
      days: 0,
      hours: 0,
      minutes: 0,
      seconds: 0,
      targetIso: NEW_YEAR_TARGET_ISO,
      targetYear: NEW_YEAR_TARGET_YEAR,
      timezoneLabel: NEW_YEAR_TIMEZONE_LABEL,
      formatted: '00 : 00 : 00 : 00',
    };
  }

  const totalSeconds = Math.floor(remainingMs / 1000);
  const days = Math.floor(totalSeconds / 86_400);
  const hours = Math.floor((totalSeconds % 86_400) / 3_600);
  const minutes = Math.floor((totalSeconds % 3_600) / 60);
  const seconds = totalSeconds % 60;

  return {
    reached: false,
    days,
    hours,
    minutes,
    seconds,
    targetIso: NEW_YEAR_TARGET_ISO,
    targetYear: NEW_YEAR_TARGET_YEAR,
    timezoneLabel: NEW_YEAR_TIMEZONE_LABEL,
    formatted: `${pad2(days)} : ${pad2(hours)} : ${pad2(minutes)} : ${pad2(seconds)}`,
  };
}

export interface NewYearPhaseInfo {
  phase: 'countdown' | 'day' | 'celebration';
  badgeText: string;
  bannerTitle: string;
  bannerSubtitle: string;
  bannerTagline: string;
  discountPercent: number;
  isNewYearDay: boolean;
  reached: boolean;
}

/**
 * Resolves live New Year 2027 copy & flat discount using global Lagos time (WAT / UTC+1):
 * - Before Jan 1, 2027 00:00 WAT: live countdown to 2027 (flat 25% off)
 * - Jan 1, 2027 00:00–23:59 WAT: "Happy New Year 2027!" celebration day (flat 25% off)
 * - Jan 2, 2027+ WAT: "Welcome to 2027!" (stays active with 25% off until Admin turns switch OFF)
 */
export function resolveNewYearSchedule(
  nowMs: number = Date.now(),
  baseDiscountPercent = 25
): NewYearPhaseInfo {
  const safeBase = Number.isFinite(baseDiscountPercent)
    ? Math.max(0, Math.min(90, Math.round(baseDiscountPercent)))
    : 25;
  const safeNow = Number.isFinite(nowMs) ? nowMs : Date.now();
  const countdown = getNewYearCountdown(safeNow);

  if (!countdown.reached) {
    return {
      phase: 'countdown',
      badgeText: `New Year 2027 · ${safeBase}% Off`,
      bannerTitle: 'Countdown to 2027',
      bannerSubtitle: `Celebrate early with ${safeBase}% off every plan before the midnight fireworks in Lagos.`,
      bannerTagline: 'Global Lagos Midnight Countdown · Flat 25% Discount Applied Automatically',
      discountPercent: safeBase,
      isNewYearDay: false,
      reached: false,
    };
  }

  // Shift UTC ms by +1 hour so getUTC* fields represent Lagos wall clock accurately on any server timezone
  const lagosDate = new Date(safeNow + LAGOS_OFFSET_MS);
  const lagosYear = lagosDate.getUTCFullYear();
  const lagosMonth = lagosDate.getUTCMonth();
  const lagosDay = lagosDate.getUTCDate();

  if (lagosYear === NEW_YEAR_TARGET_YEAR && lagosMonth === 0 && lagosDay === 1) {
    return {
      phase: 'day',
      badgeText: `Happy New Year 2027 · ${safeBase}% Off`,
      bannerTitle: 'Happy New Year 2027!',
      bannerSubtitle: `Cheers to fresh wins in 2027 — enjoy ${safeBase}% off every plan automatically today.`,
      bannerTagline: 'New Year’s Day Celebration · Auto-Wish Active in 1-on-1 Chats',
      discountPercent: safeBase,
      isNewYearDay: true,
      reached: true,
    };
  }

  return {
    phase: 'celebration',
    badgeText: `New Year 2027 · ${safeBase}% Off`,
    bannerTitle: 'Welcome to 2027!',
    bannerSubtitle: `Happy New Year! Enjoy ${safeBase}% off every plan while the celebration stays live.`,
    bannerTagline: 'New Year 2027 Promo · Flat 25% Discount Applied Automatically',
    discountPercent: safeBase,
    isNewYearDay: false,
    reached: true,
  };
}

export function resolveEffectiveSeasonConfig(
  config: SeasonUpdateConfig = ACTIVE_SEASON_UPDATE,
  nowMs: number = Date.now()
): SeasonUpdateConfig {
  if (config.style !== 'newyear') return config;
  const schedule = resolveNewYearSchedule(nowMs, config.discountPercent);
  return {
    ...config,
    badgeText: schedule.badgeText,
    bannerTitle: schedule.bannerTitle,
    bannerSubtitle: schedule.bannerSubtitle,
    bannerTagline: schedule.bannerTagline,
    discountPercent: schedule.discountPercent,
  };
}

export interface DiscountedPriceResult {
  basePrice: number;
  finalPrice: number;
  discountAmount: number;
  discountPercent: number;
  hasDiscount: boolean;
}

/**
 * Computes the effective price for a plan without ever mutating its base price.
 * Applies the active season's flat discountPercent (25% for New Year 2027) while enabled.
 */
export function computeSeasonalPrice(
  basePrice: number,
  seasonEnabled: boolean,
  config: SeasonUpdateConfig = ACTIVE_SEASON_UPDATE,
  nowMs: number = Date.now()
): DiscountedPriceResult {
  const safeBase = Number.isFinite(basePrice) && basePrice > 0 ? basePrice : 0;
  const effectiveConfig = seasonEnabled ? resolveEffectiveSeasonConfig(config, nowMs) : config;
  const pct =
    seasonEnabled && Number.isFinite(effectiveConfig.discountPercent)
      ? Math.max(0, Math.min(90, Math.round(effectiveConfig.discountPercent)))
      : 0;

  if (safeBase <= 0 || pct <= 0) {
    return {
      basePrice: safeBase,
      finalPrice: safeBase,
      discountAmount: 0,
      discountPercent: 0,
      hasDiscount: false,
    };
  }

  const finalPrice = Math.max(1, Math.round(safeBase * (1 - pct / 100)));
  const discountAmount = Math.max(0, safeBase - finalPrice);

  return {
    basePrice: safeBase,
    finalPrice,
    discountAmount,
    discountPercent: pct,
    hasDiscount: discountAmount > 0,
  };
}
