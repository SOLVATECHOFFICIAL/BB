import { CloudRain, Pause, Play, RotateCcw } from 'lucide-react';
import {
  DEFAULT_MATRIX_CONFIG,
  type MatrixCharset,
  type MatrixConfig,
  type MatrixPalette,
} from '../utils/matrixEngine';

interface RainStudioViewProps {
  config: MatrixConfig;
  rainEnabled?: boolean;
  onToggleRain?: () => void;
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
  rainEnabled,
  onToggleRain,
  onChange,
  onReset,
}: RainStudioViewProps) {
  return (
    <div className="space-y-4 phantom-view-enter">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-100">
            Rain Studio
          </h1>
          <p className="text-xs text-slate-400">
            Customize the live Matrix falling code animation behind PHANTOM panels.
          </p>
        </div>

        {onToggleRain && (
          <button
            type="button"
            onClick={onToggleRain}
            aria-pressed={rainEnabled}
            className={`min-h-[40px] inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-xl border transition-colors whitespace-nowrap self-start sm:self-auto ${
              rainEnabled
                ? 'bg-emerald-500 hover:bg-emerald-400 text-[#022C1D] border-emerald-400'
                : 'bg-[#10161E] hover:bg-[#17212E] text-slate-200 border-slate-700'
            }`}
          >
            <CloudRain className="w-3.5 h-3.5" aria-hidden="true" />
            Backdrop: {rainEnabled ? 'Visible' : 'Hidden'}
          </button>
        )}
      </div>

      <section
        aria-label="Matrix Live Background Studio"
        className="rounded-2xl phantom-panel-glow p-5 sm:p-6 space-y-6"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-800/80">
          <div>
            <h2 className="text-base font-semibold text-slate-100">
              Live Glyph Physics
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Tune falling glyph velocity, character sets, trail fade, and pointer reactivity in real time.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onChange({ paused: !config.paused })}
              className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-xl bg-[#10161E] hover:bg-[#17212E] text-slate-100 border border-slate-700/80 transition-colors whitespace-nowrap"
            >
              {config.paused ? (
                <>
                  <Play className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" /> Resume Rain
                </>
              ) : (
                <>
                  <Pause className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" /> Pause Rain
                </>
              )}
            </button>

            <button
              type="button"
              onClick={onReset}
              className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-xl bg-transparent hover:bg-[#10161E] text-slate-300 border border-slate-800 transition-colors whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" /> Reset Defaults
            </button>
          </div>
        </div>

        {/* Charset & Palette Selectors */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="space-y-2.5">
            <span className="block text-xs font-medium text-slate-300">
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
                    className={`text-left px-3.5 py-3 rounded-xl border transition-colors ${
                      active
                        ? 'bg-emerald-500/14 border-emerald-500/45 text-emerald-100 shadow-[0_0_20px_rgba(16,185,129,0.12)]'
                        : 'phantom-inset text-slate-300 hover:border-slate-600'
                    }`}
                  >
                    <span className="block text-xs font-semibold">{option.label}</span>
                    <span className="block text-[11px] font-mono text-emerald-400 mt-0.5">
                      {option.sample}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-2.5">
            <span className="block text-xs font-medium text-slate-300">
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
                    className={`flex items-center gap-2.5 px-3.5 py-3 rounded-xl border transition-colors ${
                      active
                        ? 'bg-emerald-500/14 border-emerald-500/45 text-emerald-100 shadow-[0_0_20px_rgba(16,185,129,0.12)]'
                        : 'phantom-inset text-slate-300 hover:border-slate-600'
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
              <label className="flex items-center justify-between gap-4 px-4 py-3 rounded-xl phantom-inset cursor-pointer">
                <div>
                  <span className="block text-xs font-semibold text-slate-100">
                    Interactive Pointer Field
                  </span>
                  <span className="block text-[11px] text-slate-400 mt-0.5">
                    Hover to illuminate falling streams; click the background for pulse waves.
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
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5 pt-4 border-t border-slate-800/80">
          <div>
            <div className="flex items-center justify-between text-xs mb-2">
              <label htmlFor="rain-speed" className="font-medium text-slate-300">
                Fall Speed
              </label>
              <span className="font-mono text-emerald-400 tabular-nums">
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
              <label htmlFor="rain-density" className="font-medium text-slate-300">
                Stream Density
              </label>
              <span className="font-mono text-emerald-400 tabular-nums">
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
              <label htmlFor="rain-size" className="font-medium text-slate-300">
                Glyph Size
              </label>
              <span className="font-mono text-emerald-400 tabular-nums">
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
              <label htmlFor="rain-fade" className="font-medium text-slate-300">
                Trail Fade
              </label>
              <span className="font-mono text-emerald-400 tabular-nums">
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

        <p className="text-xs font-mono text-slate-500 tabular-nums">
          Default preset: {DEFAULT_MATRIX_CONFIG.speed.toFixed(2)}x speed ·{' '}
          {Math.round(DEFAULT_MATRIX_CONFIG.density * 100)}% density ·{' '}
          {DEFAULT_MATRIX_CONFIG.fontSize}px glyphs
        </p>
      </section>
    </div>
  );
}
