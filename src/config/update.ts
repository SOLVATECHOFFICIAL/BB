/**
 * ============================================================================
 * PHANTOM — CENTRAL SEASONAL UPDATE FILE
 * ============================================================================
 * This is the SINGLE file that controls the active seasonal theme, floating
 * decorations, promo banner, and optional discount across the entire website.
 *
 * How it works:
 * - Toggle Season ON in the Admin Dashboard → everything below activates live
 *   across the website AND checkout prices apply the discount automatically.
 * - Toggle Season OFF in the Admin Dashboard → website returns instantly to
 *   the normal PHANTOM look and normal base plan prices (base prices never change).
 * - To launch a future season (Easter, World Cup, Black Friday, etc.), simply
 *   replace ACTIVE_SEASON_UPDATE below.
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
  /** Optional festive highlight accent (e.g., gold for Christmas) */
  accent: string;
  /** Soft RGB values used for atmospheric glows and rings */
  glowRgb: string;
  secondaryGlowRgb: string;
  /** Elevated card tint when highlighted */
  elevatedTint: string;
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
  /** Percentage discount applied to all paid plans while ON (0 = no discount) */
  discountPercent: number;
  /** Color palette applied while Season switch is ON */
  theme: SeasonThemePalette;
  /** Floating festive decorative icons shown softly around the viewport */
  decorations: {
    enabled: boolean;
    floatingCount: number;
  };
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
  bannerTitle: 'Merry Christmas!',
  bannerSubtitle: 'Enjoy 20% off every plan this festive season.',
  discountPercent: 20,
  theme: {
    primary: '#DC2626',
    primaryHover: '#B91C1C',
    secondary: '#991B1B',
    light: '#FCA5A5',
    accent: '#F59E0B',
    glowRgb: '220, 38, 38',
    secondaryGlowRgb: '185, 28, 28',
    elevatedTint: '#241215',
  },
  decorations: {
    enabled: true,
    floatingCount: 22,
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
