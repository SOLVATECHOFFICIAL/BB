import { useEffect, useRef } from 'react';
import {
  type MatrixConfig,
  type PulseWave,
  type RainColumn,
  createColumns,
  getCharsetCharacters,
  getPaletteColors,
  pickRandomGlyph,
  stepColumn,
} from '../utils/matrixEngine';

interface MatrixRainCanvasProps {
  config: MatrixConfig;
  interactiveSurface?: boolean;
}

export function MatrixRainCanvas({ config, interactiveSurface = true }: MatrixRainCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const configRef = useRef<MatrixConfig>(config);
  const pointerRef = useRef<{ x: number; y: number; active: boolean }>({
    x: -9999,
    y: -9999,
    active: false,
  });
  const pulsesRef = useRef<PulseWave[]>([]);

  useEffect(() => {
    configRef.current = config;
  }, [config]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let animationId = 0;
    let width = window.innerWidth;
    let height = window.innerHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);
    let currentFontSize = configRef.current.fontSize;
    let columns: RainColumn[] = [];
    let frameTick = 0;

    const rebuildGrid = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      currentFontSize = configRef.current.fontSize;

      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = '#020603';
      ctx.fillRect(0, 0, width, height);

      const colCount = Math.max(12, Math.ceil(width / currentFontSize));
      const rowCount = Math.max(10, Math.ceil(height / currentFontSize));
      const chars = getCharsetCharacters(configRef.current.charset);
      columns = createColumns(colCount, rowCount, configRef.current.density, chars);
    };

    rebuildGrid();

    const handleResize = () => {
      rebuildGrid();
    };

    const handlePointerMove = (e: PointerEvent) => {
      if (!configRef.current.interactivePointer) return;
      pointerRef.current = { x: e.clientX, y: e.clientY, active: true };
    };

    const handlePointerLeave = () => {
      pointerRef.current.active = false;
    };

    const handlePointerDown = (e: PointerEvent) => {
      if (!configRef.current.interactivePointer) return;
      const target = e.target as HTMLElement | null;
      if (target && target.closest('button, input, textarea, select, a')) {
        return;
      }
      pulsesRef.current.push({
        x: e.clientX,
        y: e.clientY,
        radius: 8,
        maxRadius: Math.min(width, height) * 0.42,
        alpha: 0.7,
      });
    };

    window.addEventListener('resize', handleResize);
    if (interactiveSurface) {
      window.addEventListener('pointermove', handlePointerMove, { passive: true });
      window.addEventListener('pointerleave', handlePointerLeave);
      window.addEventListener('pointerdown', handlePointerDown);
    }

    let lastTime = performance.now();

    const renderFrame = (now: number) => {
      animationId = requestAnimationFrame(renderFrame);
      const elapsed = now - lastTime;
      // Target ~30-45 step cadence for crisp readable glyph trails
      if (elapsed < 28) return;
      lastTime = now;

      const cfg = configRef.current;
      if (cfg.fontSize !== currentFontSize) {
        rebuildGrid();
      }

      if (cfg.paused) {
        return;
      }

      frameTick += 1;
      const palette = getPaletteColors(cfg.palette);
      const chars = getCharsetCharacters(cfg.charset);
      const rowCount = Math.max(10, Math.ceil(height / cfg.fontSize));

      // Fade previous frame to create trailing phosphor code rain
      ctx.fillStyle = `rgba(${palette.bgFadeRgb}, ${cfg.trailFade})`;
      ctx.fillRect(0, 0, width, height);

      ctx.font = `600 ${cfg.fontSize}px "JetBrains Mono", monospace`;
      ctx.textBaseline = 'top';

      // Advance active click shockwaves
      const activePulses = pulsesRef.current;
      for (let p = activePulses.length - 1; p >= 0; p--) {
        const pulse = activePulses[p];
        pulse.radius += 11;
        pulse.alpha *= 0.94;
        if (pulse.radius >= pulse.maxRadius || pulse.alpha < 0.04) {
          activePulses.splice(p, 1);
        }
      }

      const pointer = pointerRef.current;

      for (let i = 0; i < columns.length; i++) {
        const prevCol = columns[i];
        const nextCol = stepColumn(
          prevCol,
          rowCount,
          cfg.speed,
          cfg.density,
          chars
        );
        columns[i] = nextCol;

        if (!nextCol.active || nextCol.y < 0) continue;

        const prevRow = Math.floor(prevCol.y);
        const nextRow = Math.floor(nextCol.y);
        if (nextRow === prevRow && prevCol.active) {
          continue;
        }

        const x = i * cfg.fontSize;
        const y = nextRow * cfg.fontSize;
        if (y > height + cfg.fontSize) continue;

        let nearPointer = false;
        let nearPulse = false;

        if (cfg.interactivePointer && pointer.active) {
          const dx = x - pointer.x;
          const dy = y - pointer.y;
          if (dx * dx + dy * dy < 130 * 130) {
            nearPointer = true;
          }
        }

        if (activePulses.length > 0) {
          for (let p = 0; p < activePulses.length; p++) {
            const pulse = activePulses[p];
            const dist = Math.hypot(x - pulse.x, y - pulse.y);
            if (Math.abs(dist - pulse.radius) < cfg.fontSize * 2.4) {
              nearPulse = true;
              break;
            }
          }
        }

        // Convert previous head row into crisp green trail glyph
        const trailY = y - cfg.fontSize;
        if (trailY >= 0) {
          ctx.fillStyle = `rgb(${palette.bgFadeRgb})`;
          ctx.fillRect(x, trailY, cfg.fontSize, cfg.fontSize);
          const trailGlyph = pickRandomGlyph(chars);
          ctx.fillStyle =
            nextCol.depth > 0.72
              ? palette.bright
              : nextCol.depth > 0.5
              ? palette.mid
              : palette.dim;
          ctx.fillText(trailGlyph, x, trailY);
        }

        // Clear target cell and draw luminous leading head glyph
        ctx.fillStyle = `rgb(${palette.bgFadeRgb})`;
        ctx.fillRect(x, y, cfg.fontSize, cfg.fontSize);

        if (nearPointer || nearPulse) {
          ctx.shadowColor = palette.bright;
          ctx.shadowBlur = 10;
          ctx.fillStyle = '#FFFFFF';
        } else if (nextCol.depth > 0.78) {
          ctx.shadowColor = palette.bright;
          ctx.shadowBlur = 7;
          ctx.fillStyle = palette.head;
        } else {
          ctx.shadowBlur = 0;
          ctx.fillStyle = nextCol.depth > 0.52 ? palette.bright : palette.mid;
        }

        ctx.fillText(nextCol.headGlyph, x, y);
        ctx.shadowBlur = 0;
      }

      // Draw subtle expanding pulse rings if user clicked the rain
      if (activePulses.length > 0) {
        for (let p = 0; p < activePulses.length; p++) {
          const pulse = activePulses[p];
          ctx.beginPath();
          ctx.arc(pulse.x, pulse.y, pulse.radius, 0, Math.PI * 2);
          ctx.strokeStyle = `rgba(74, 222, 128, ${pulse.alpha * 0.45})`;
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }
      }

      if (frameTick % 15 === 0) {
        canvas.setAttribute('data-frame-tick', String(frameTick));
      }
    };

    animationId = requestAnimationFrame(renderFrame);

    return () => {
      cancelAnimationFrame(animationId);
      window.removeEventListener('resize', handleResize);
      if (interactiveSurface) {
        window.removeEventListener('pointermove', handlePointerMove);
        window.removeEventListener('pointerleave', handlePointerLeave);
        window.removeEventListener('pointerdown', handlePointerDown);
      }
    };
  }, [interactiveSurface]);

  return (
    <canvas
      ref={canvasRef}
      data-testid="matrix-canvas"
      data-matrix-running={String(!config.paused)}
      data-matrix-charset={config.charset}
      data-matrix-palette={config.palette}
      aria-hidden="true"
      className="fixed inset-0 z-0 pointer-events-none block w-full h-full"
    />
  );
}
