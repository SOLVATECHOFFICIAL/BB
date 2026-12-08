export type MatrixCharset = 'classic' | 'code' | 'hex' | 'binary';
export type MatrixPalette = 'matrix' | 'phosphor' | 'emerald';

export interface MatrixConfig {
  speed: number;
  density: number;
  fontSize: number;
  trailFade: number;
  charset: MatrixCharset;
  palette: MatrixPalette;
  interactivePointer: boolean;
  paused: boolean;
}

export interface RainColumn {
  y: number;
  speed: number;
  depth: number;
  active: boolean;
  delay: number;
  headGlyph: string;
  glitchTicks: number;
}

export interface PulseWave {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  alpha: number;
}

export const DEFAULT_MATRIX_CONFIG: MatrixConfig = {
  speed: 1.15,
  density: 0.85,
  fontSize: 16,
  trailFade: 0.065,
  charset: 'classic',
  palette: 'matrix',
  interactivePointer: true,
  paused: false,
};

const KATAKANA_CHARS =
  'ｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾛﾜﾝ0123456789Z:・."=*+-<>¦｜';
const CODE_CHARS =
  '{}[]()<>;:=+-*/&|!?~^%$#@_0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const HEX_CHARS = '0123456789ABCDEF';
const BINARY_CHARS = '01';

const CHARSET_MAP: Record<MatrixCharset, string[]> = {
  classic: Array.from(KATAKANA_CHARS),
  code: Array.from(CODE_CHARS),
  hex: Array.from(HEX_CHARS),
  binary: Array.from(BINARY_CHARS),
};

export function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

export function clampMatrixConfig(
  partial: Partial<MatrixConfig>,
  base: MatrixConfig = DEFAULT_MATRIX_CONFIG
): MatrixConfig {
  const merged = { ...base, ...partial };
  return {
    speed: clampNumber(merged.speed, 0.25, 3.0),
    density: clampNumber(merged.density, 0.25, 1.0),
    fontSize: Math.round(clampNumber(merged.fontSize, 12, 24)),
    trailFade: clampNumber(merged.trailFade, 0.025, 0.2),
    charset: merged.charset in CHARSET_MAP ? merged.charset : base.charset,
    palette:
      merged.palette === 'matrix' ||
      merged.palette === 'phosphor' ||
      merged.palette === 'emerald'
        ? merged.palette
        : base.palette,
    interactivePointer: Boolean(merged.interactivePointer),
    paused: Boolean(merged.paused),
  };
}

export function getCharsetCharacters(charset: MatrixCharset): string[] {
  return CHARSET_MAP[charset] ?? CHARSET_MAP.classic;
}

export function pickRandomGlyph(
  chars: string[],
  rng: () => number = Math.random
): string {
  if (chars.length === 0) return '0';
  const index = Math.floor(rng() * chars.length);
  return chars[Math.min(chars.length - 1, Math.max(0, index))];
}

export function createColumns(
  columnCount: number,
  viewportRows: number,
  density: number,
  chars: string[] = CHARSET_MAP.classic,
  rng: () => number = Math.random
): RainColumn[] {
  const count = Math.max(0, Math.floor(columnCount));
  const rows = Math.max(1, Math.floor(viewportRows));
  const clampedDensity = clampNumber(density, 0.25, 1.0);
  const columns: RainColumn[] = [];

  for (let i = 0; i < count; i++) {
    const depth = 0.35 + rng() * 0.65;
    const active = rng() <= clampedDensity;
    columns.push({
      y: Math.floor(-rng() * rows * 1.2),
      speed: (0.45 + rng() * 0.85) * depth,
      depth,
      active,
      delay: active ? 0 : Math.floor(rng() * 40),
      headGlyph: pickRandomGlyph(chars, rng),
      glitchTicks: Math.floor(rng() * 12),
    });
  }

  return columns;
}

export function stepColumn(
  col: RainColumn,
  viewportRows: number,
  speedMultiplier: number,
  density: number,
  chars: string[],
  rng: () => number = Math.random
): RainColumn {
  const rows = Math.max(1, Math.floor(viewportRows));
  const clampedDensity = clampNumber(density, 0.25, 1.0);

  if (!col.active) {
    if (col.delay > 0) {
      return { ...col, delay: col.delay - 1 };
    }
    const shouldActivate = rng() <= clampedDensity * 0.35;
    if (!shouldActivate) {
      return { ...col, delay: 8 + Math.floor(rng() * 20) };
    }
    const depth = 0.35 + rng() * 0.65;
    return {
      y: 0,
      speed: (0.45 + rng() * 0.85) * depth,
      depth,
      active: true,
      delay: 0,
      headGlyph: pickRandomGlyph(chars, rng),
      glitchTicks: 0,
    };
  }

  const nextY = col.y + col.speed * speedMultiplier;
  if (nextY > rows + 2 && rng() > 0.94) {
    const stayActive = rng() <= clampedDensity;
    const depth = 0.35 + rng() * 0.65;
    return {
      y: stayActive ? -Math.floor(rng() * 10) : -5,
      speed: (0.45 + rng() * 0.85) * depth,
      depth,
      active: stayActive,
      delay: stayActive ? 0 : Math.floor(rng() * 25),
      headGlyph: pickRandomGlyph(chars, rng),
      glitchTicks: 0,
    };
  }

  return {
    ...col,
    y: nextY,
    headGlyph: pickRandomGlyph(chars, rng),
    glitchTicks: col.glitchTicks + 1,
  };
}

export interface PaletteColors {
  head: string;
  bright: string;
  mid: string;
  dim: string;
  bgFadeRgb: string;
}

export function getPaletteColors(palette: MatrixPalette): PaletteColors {
  switch (palette) {
    case 'phosphor':
      return {
        head: '#ECFDF5',
        bright: '#4ADE80',
        mid: '#22C55E',
        dim: '#14532D',
        bgFadeRgb: '3, 7, 4',
      };
    case 'emerald':
      return {
        head: '#D1FAE5',
        bright: '#34D399',
        mid: '#10B981',
        dim: '#064E3B',
        bgFadeRgb: '2, 8, 6',
      };
    case 'matrix':
    default:
      return {
        head: '#E2FFE8',
        bright: '#00FF41',
        mid: '#00C832',
        dim: '#003B0F',
        bgFadeRgb: '2, 6, 3',
      };
  }
}
