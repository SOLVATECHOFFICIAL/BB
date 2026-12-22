/**
 * ============================================================================
 * PHANTOM — CENTRAL SEASONAL UPDATE FILE
 * ============================================================================
 * This is the SINGLE file that controls EVERYTHING for the active seasonal
 * theme: color palette, glowing rope lights, Christmas trees, hanging garlands,
 * ornaments, snowfall/particles, animated promo banner, and plan discount.
 *
 * How it works:
 * - Toggle Season ON in the Admin Console → the ENTIRE festive experience
 *   activates live across every screen + checkout prices apply the discount.
 * - Toggle Season OFF in the Admin Console → website returns instantly to
 *   the normal PHANTOM look and untouched base plan prices.
 * - For any future season (Easter, World Cup, Ramadan, Black Friday, etc.),
 *   simply replace ACTIVE_SEASON_UPDATE below.
 * ============================================================================
 */

export type SeasonThemeStyle = 'christmas' | 'easter' | 'worldcup' | 'promo' | 'custom';

export interface SeasonThemePalette {
  /** Primary button / active tab / accent color */
  primary: string;
  /** Hover shade for primary buttons */
  primaryHover: string;
  /** Deeper secondary accent shade */
  secondary: string;
  /** Lighter readable text accent shade on dark backgrounds */
  light: string;
  /** Festive highlight accent (e.g., gold for Christmas) */
  accent: string;
  /** Complementary festive accent (e.g., holly emerald green for Christmas) */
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
  /** Glowing curved fairy-light rope across the top edge of the screen */
  showLightRope: boolean;
  /** Multicolor bulb colors used on ropes, trees, and banners */
  bulbColors: string[];
  /** Number of bulbs along the top viewport rope */
  ropeBulbCount: number;
  /** Glowing layered Christmas trees with lights, stars, and gifts */
  showTrees: boolean;
  /** Hanging corner ornament garlands gently swaying on gold threads */
  showHangingGarlands: boolean;
  /** Animated falling snow / sparkling seasonal particles */
  showParticles: boolean;
  /** Total falling animated pieces */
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
  /** Short promo pill text shown on plan headers & banners */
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

export const ACTIVE_SEASON_UPDATE: SeasonUpdateConfig = {
  id: 'christmas',
  style: 'christmas',
  name: 'Merry Christmas Update',
  shortLabel: 'Merry Christmas',
  badgeText: 'Christmas Special · 20% Off',
  bannerTitle: 'Merry Christmas & Happy Holidays!',
  bannerSubtitle: 'Enjoy 20% off every plan while the lights are on this festive season.',
  bannerTagline: 'Limited Holiday Promo · Instant Discount Applied Automatically',
  discountPercent: 20,
  theme: {
    primary: '#EF4444',
    primaryHover: '#DC2626',
    secondary: '#10B981',
    light: '#FECACA',
    accent: '#FBBF24',
    tertiary: '#22C55E',
    glowRgb: '239, 68, 68',
    secondaryGlowRgb: '251, 191, 36',
    tertiaryGlowRgb: '16, 185, 129',
    elevatedTint: '#261116',
  },
  decorations: {
    enabled: true,
    showLightRope: true,
    bulbColors: [
      '#FF2E4C', // Bright Christmas Crimson
      '#FFD93D', // Glowing Warm Gold
      '#22E57A', // Emerald Tree Green
      '#38BDF8', // Ice Fairy Cyan
      '#FF69B4', // Candy Magenta
      '#C084FC', // Festive Amethyst
      '#FFF3C4', // Warm Fairy White
    ],
    ropeBulbCount: 26,
    showTrees: true,
    showHangingGarlands: true,
    showParticles: true,
    floatingCount: 22,
    twinkleStarCount: 16,
  },
};

export interface DiscountedPriceResult {
  basePrice: number;
  finalPrice: number;
  discountAmount: number;
  discountPercent: number;
  hasDiscount: boolean;
}

/**
 * Computes the effective price for a plan without ever mutating its base price.
 * Example: basePrice 200 with 20% off => finalPrice 160 (discountAmount 40).
 */
export function computeSeasonalPrice(
  basePrice: number,
  seasonEnabled: boolean,
  config: SeasonUpdateConfig = ACTIVE_SEASON_UPDATE
): DiscountedPriceResult {
  const safeBase = Number.isFinite(basePrice) && basePrice > 0 ? basePrice : 0;
  const pct =
    seasonEnabled && Number.isFinite(config.discountPercent)
      ? Math.max(0, Math.min(90, Math.round(config.discountPercent)))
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
