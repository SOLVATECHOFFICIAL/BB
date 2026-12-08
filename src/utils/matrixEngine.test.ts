import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_MATRIX_CONFIG,
  clampMatrixConfig,
  createColumns,
  getCharsetCharacters,
  getPaletteColors,
  stepColumn,
} from './matrixEngine';

test('clampMatrixConfig bounds out-of-range values safely', () => {
  const clamped = clampMatrixConfig({
    speed: 99,
    density: 0.01,
    fontSize: 4,
    trailFade: 0.9,
  });

  assert.equal(clamped.speed, 3.0);
  assert.equal(clamped.density, 0.25);
  assert.equal(clamped.fontSize, 12);
  assert.equal(clamped.trailFade, 0.2);
  assert.equal(clamped.charset, DEFAULT_MATRIX_CONFIG.charset);
});

test('getCharsetCharacters returns distinct non-empty glyph sets', () => {
  assert.ok(getCharsetCharacters('classic').length > 20);
  assert.ok(getCharsetCharacters('code').includes('{'));
  assert.deepEqual(getCharsetCharacters('binary'), ['0', '1']);
  assert.equal(getCharsetCharacters('hex').length, 16);
});

test('createColumns initializes requested count with bounded depth and speed', () => {
  let seed = 0.37;
  const rng = () => {
    seed = (seed * 9301 + 49297) % 233280 / 233280;
    return seed;
  };
  const cols = createColumns(40, 30, 0.9, getCharsetCharacters('code'), rng);
  assert.equal(cols.length, 40);
  for (const col of cols) {
    assert.ok(col.depth >= 0.35 && col.depth <= 1.0);
    assert.ok(col.speed > 0);
    assert.ok(col.headGlyph.length === 1);
  }
});

test('stepColumn advances active columns downward and recycles past bottom', () => {
  const chars = getCharsetCharacters('hex');
  const activeCol = {
    y: 10,
    speed: 1,
    depth: 0.8,
    active: true,
    delay: 0,
    headGlyph: 'A',
    glitchTicks: 0,
  };

  const stepped = stepColumn(activeCol, 30, 1.5, 0.85, chars, () => 0.5);
  assert.equal(stepped.y, 11.5);
  assert.equal(stepped.glitchTicks, 1);

  const bottomCol = { ...activeCol, y: 35 };
  const recycled = stepColumn(bottomCol, 30, 1.0, 1.0, chars, () => 0.98);
  assert.ok(recycled.y <= 0);
});

test('getPaletteColors returns valid green phosphor colors for all palettes', () => {
  for (const name of ['matrix', 'phosphor', 'emerald'] as const) {
    const palette = getPaletteColors(name);
    assert.ok(palette.head.startsWith('#'));
    assert.ok(palette.bright.startsWith('#'));
    assert.ok(palette.bgFadeRgb.includes(','));
  }
});
