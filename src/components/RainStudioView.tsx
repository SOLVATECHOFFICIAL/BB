import { Pause, Play, RotateCcw } from 'lucide-react';
import {
  DEFAULT_MATRIX_CONFIG,
  type MatrixCharset,
  type MatrixConfig,
  type MatrixPalette,
} from '../utils/matrixEngine';

interface RainStudioViewProps {
  config: MatrixConfig;
  onChange: (patch: Partial<MatrixConfig>) => void;
  onReset: () => void;
}

const CHARSET_OPTIONS: { id: MatrixCharset; label: string; sample: string }[] = [
  { id: 'classic', label: 'Classic Katakana', sample: 'ｱｲｳｴｵ019Z' },
  { id: 'code', label: 'Source Code', sample: '{}=>;const' },
  { id: 'hex', label: 'Hex Stream', sample: '0F4A9C2E' },
  { id: 'binary', label: 'Binary Cascade', sample: '01011001' },
];

const PALETTE_OPTIONS: { id: MatrixPalette; label: string; swatch: string }[] = [
  { id: 'matrix', label: 'Matrix Green', swatch: '#00FF41' },
  { id: 'phosphor', label: 'CRT Phosphor', swatch: '#4ADE80' },
  { id: 'emerald', label: 'Deep Emerald', swatch: '#10B981' },
];

export function RainStudioView({
  config,
  onChange,
  onReset,
}: RainStudioViewProps) {
  return (
    <section
      aria-label="Matrix Live Background Studio"
      className="rounded-xl bg-[#050b06]/88 backdrop-blur-md border border-emerald-500/25 p-5 sm:p-6 space-y-6"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-emerald-500/20">
        <div>
          <h2 className="text-base font-semibold text-emerald-50">
            Live Matrix Code Rain Studio
          </h2>
          <p className="text-xs text-emerald-300/75 mt-0.5">
            Tune falling glyph physics, code character sets, trail fade, and pointer interactivity in real time.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onChange({ paused: !config.paused })}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-emerald-950/70 hover:bg-emerald-900/70 text-emerald-100 border border-emerald-500/25 transition-colors whitespace-nowrap"
          >
            {config.paused ? (
              <>
                <Play className="w-3.5 h-3.5" aria-hidden="true" /> Resume Rain
              </>
            ) : (
              <>
                <Pause className="w-3.5 h-3.5" aria-hidden="true" /> Pause Rain
              </>
            )}
          </button>

          <button
            type="button"
            onClick={onReset}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-transparent hover:bg-emerald-950/60 text-emerald-300 border border-emerald-500/25 transition-colors whitespace-nowrap"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" /> Reset Defaults
          </button>
        </div>
      </div>

      {/* Charset & Palette Selectors */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="space-y-2.5">
          <span className="block text-xs font-medium text-emerald-200">
            Falling Character Set
          </span>
          <div className="grid grid-cols-2 gap-2.5">
            {CHARSET_OPTIONS.map((option) => {
              const active = config.charset === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  onClick={() => onChange({ charset: option.id })}
                  className={`text-left px-3.5 py-2.5 rounded-lg border transition-colors ${
                    active
                      ? 'bg-emerald-500/20 border-emerald-400 text-emerald-50'
                      : 'bg-[#030704]/70 border-emerald-500/20 text-emerald-200/80 hover:border-emerald-500/45'
                  }`}
                >
                  <span className="block text-xs font-semibold">{option.label}</span>
                  <span className="block text-[11px] font-mono text-emerald-400/80 mt-0.5">
                    {option.sample}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="space-y-2.5">
          <span className="block text-xs font-medium text-emerald-200">
            Phosphor Green Tone
          </span>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            {PALETTE_OPTIONS.map((option) => {
              const active = config.palette === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  onClick={() => onChange({ palette: option.id })}
                  className={`flex items-center gap-2.5 px-3.5 py-2.5 rounded-lg border transition-colors ${
                    active
                      ? 'bg-emerald-500/20 border-emerald-400 text-emerald-50'
                      : 'bg-[#030704]/70 border-emerald-500/20 text-emerald-200/80 hover:border-emerald-500/45'
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className="w-3 h-3 rounded-sm shrink-0"
                    style={{ backgroundColor: option.swatch }}
                  />
                  <span className="text-xs font-medium whitespace-nowrap">{option.label}</span>
                </button>
              );
            })}
          </div>

          <div className="pt-2">
            <label className="flex items-center justify-between gap-4 px-3.5 py-2.5 rounded-lg bg-[#030704]/70 border border-emerald-500/20 cursor-pointer">
              <div>
                <span className="block text-xs font-semibold text-emerald-100">
                  Interactive Pointer Field
                </span>
                <span className="block text-[11px] text-emerald-300/75">
                  Hover to illuminate falling streams; click the background for code pulses.
                </span>
              </div>
              <input
                type="checkbox"
                checked={config.interactivePointer}
                onChange={(e) => onChange({ interactivePointer: e.target.checked })}
                className="w-4 h-4 accent-emerald-500 shrink-0"
              />
            </label>
          </div>
        </div>
      </div>

      {/* Physics Sliders */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5 pt-4 border-t border-emerald-500/20">
        <div>
          <div className="flex items-center justify-between text-xs mb-2">
            <label htmlFor="rain-speed" className="font-medium text-emerald-200">
              Fall Speed
            </label>
            <span className="font-mono text-emerald-300 tabular-nums">
              {config.speed.toFixed(2)}x
            </span>
          </div>
          <input
            id="rain-speed"
            type="range"
            min={0.25}
            max={3.0}
            step={0.05}
            value={config.speed}
            onChange={(e) => onChange({ speed: Number(e.target.value) })}
            className="w-full accent-emerald-500"
          />
        </div>

        <div>
          <div className="flex items-center justify-between text-xs mb-2">
            <label htmlFor="rain-density" className="font-medium text-emerald-200">
              Stream Density
            </label>
            <span className="font-mono text-emerald-300 tabular-nums">
              {Math.round(config.density * 100)}%
            </span>
          </div>
          <input
            id="rain-density"
            type="range"
            min={0.25}
            max={1.0}
            step={0.05}
            value={config.density}
            onChange={(e) => onChange({ density: Number(e.target.value) })}
            className="w-full accent-emerald-500"
          />
        </div>

        <div>
          <div className="flex items-center justify-between text-xs mb-2">
            <label htmlFor="rain-size" className="font-medium text-emerald-200">
              Glyph Size
            </label>
            <span className="font-mono text-emerald-300 tabular-nums">
              {config.fontSize}px
            </span>
          </div>
          <input
            id="rain-size"
            type="range"
            min={12}
            max={24}
            step={1}
            value={config.fontSize}
            onChange={(e) => onChange({ fontSize: Number(e.target.value) })}
            className="w-full accent-emerald-500"
          />
        </div>

        <div>
          <div className="flex items-center justify-between text-xs mb-2">
            <label htmlFor="rain-fade" className="font-medium text-emerald-200">
              Trail Fade
            </label>
            <span className="font-mono text-emerald-300 tabular-nums">
              {config.trailFade.toFixed(3)}
            </span>
          </div>
          <input
            id="rain-fade"
            type="range"
            min={0.025}
            max={0.2}
            step={0.005}
            value={config.trailFade}
            onChange={(e) => onChange({ trailFade: Number(e.target.value) })}
            className="w-full accent-emerald-500"
          />
        </div>
      </div>

      <p className="text-[11px] font-mono text-emerald-400/70">
        Default preset: {DEFAULT_MATRIX_CONFIG.speed.toFixed(2)}x speed ·{' '}
        {Math.round(DEFAULT_MATRIX_CONFIG.density * 100)}% density ·{' '}
        {DEFAULT_MATRIX_CONFIG.fontSize}px glyphs
      </p>
    </section>
  );
}
