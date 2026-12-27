import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  MAX_ANIMATED_STICKER_BYTES,
  MAX_ANIMATED_STICKER_SECONDS,
  MAX_STATIC_STICKER_BYTES,
  MAX_STICKER_SOUND_SECONDS,
  getStickerFpsFromDelays,
  isSupportedStickerAudioBuffer,
} from '../src/utils/stickers.ts';

const execFileRaw = promisify(execFile);
const EXEC_TIMEOUT_MS = 45_000;
const EXEC_MAX_BUFFER = 8 * 1024 * 1024;
const FLATTEN_BG = { r: 11, g: 20, b: 26, alpha: 1 }; // #0b141a

type SharpFn = typeof import('sharp').default;

let cachedSharpPromise: Promise<SharpFn | null> | null = null;
async function getSharp(): Promise<SharpFn | null> {
  if (!cachedSharpPromise) {
    cachedSharpPromise = import('sharp')
      .then((mod) => (mod.default ?? mod) as unknown as SharpFn)
      .catch(() => null);
  }
  return cachedSharpPromise;
}

async function execFileAsync(
  file: string,
  args: string[]
): Promise<{ stdout: string; stderr: string }> {
  const result = await execFileRaw(file, args, {
    timeout: EXEC_TIMEOUT_MS,
    maxBuffer: EXEC_MAX_BUFFER,
  });
  return { stdout: String(result.stdout ?? ''), stderr: String(result.stderr ?? '') };
}

let cachedFfmpegPathPromise: Promise<string> | null = null;
let cachedFfprobePathPromise: Promise<string> | null = null;

async function resolveBundledFfmpeg(): Promise<string> {
  try {
    const mod = await import('ffmpeg-static');
    const candidate = (mod.default ?? mod) as unknown;
    if (typeof candidate === 'string' && candidate && existsSync(candidate)) {
      return candidate;
    }
  } catch {
    // Fall back to system ffmpeg on PATH
  }
  return 'ffmpeg';
}

async function resolveBundledFfprobe(): Promise<string> {
  try {
    const mod = await import('ffprobe-static');
    const pkg = (mod.default ?? mod) as unknown as { path?: string };
    if (typeof pkg?.path === 'string' && pkg.path && existsSync(pkg.path)) {
      return pkg.path;
    }
  } catch {
    // Fall back to system ffprobe on PATH
  }
  return 'ffprobe';
}

export async function getFfmpegBinary(): Promise<string> {
  if (!cachedFfmpegPathPromise) {
    cachedFfmpegPathPromise = resolveBundledFfmpeg();
  }
  return cachedFfmpegPathPromise;
}

export async function getFfprobeBinary(): Promise<string> {
  if (!cachedFfprobePathPromise) {
    cachedFfprobePathPromise = resolveBundledFfprobe();
  }
  return cachedFfprobePathPromise;
}

async function runFfmpeg(args: string[]): Promise<{ stdout: string; stderr: string }> {
  const bin = await getFfmpegBinary();
  try {
    return await execFileAsync(bin, args);
  } catch (err) {
    // If bundled binary unexpectedly failed to spawn, try system PATH ffmpeg once
    if (bin !== 'ffmpeg' && (err as NodeJS.ErrnoException)?.code === 'ENOENT') {
      return execFileAsync('ffmpeg', args);
    }
    throw err;
  }
}

async function runFfprobe(args: string[]): Promise<{ stdout: string; stderr: string }> {
  const bin = await getFfprobeBinary();
  try {
    return await execFileAsync(bin, args);
  } catch (err) {
    if (bin !== 'ffprobe' && (err as NodeJS.ErrnoException)?.code === 'ENOENT') {
      return execFileAsync('ffprobe', args);
    }
    throw err;
  }
}

interface ImageMagickFlavor {
  convertCmd: string;
  convertPrefixArgs: string[];
  identifyCmd: string;
  identifyPrefixArgs: string[];
}

let cachedImFlavorPromise: Promise<ImageMagickFlavor | null> | null = null;

/**
 * Detects ImageMagick 7 (`magick` / `magick identify`) or ImageMagick 6 (`convert` / `identify`).
 * Returns null when neither is installed so callers can fall back cleanly without ENOENT.
 */
export async function detectImageMagickFlavor(
  runner: typeof execFileAsync = execFileAsync
): Promise<ImageMagickFlavor | null> {
  try {
    await runner('magick', ['-version']);
    return {
      convertCmd: 'magick',
      convertPrefixArgs: [],
      identifyCmd: 'magick',
      identifyPrefixArgs: ['identify'],
    };
  } catch {
    // Try ImageMagick 6 binaries below
  }
  try {
    await runner('convert', ['-version']);
    return {
      convertCmd: 'convert',
      convertPrefixArgs: [],
      identifyCmd: 'identify',
      identifyPrefixArgs: [],
    };
  } catch {
    return null;
  }
}

async function getImageMagickFlavor(): Promise<ImageMagickFlavor | null> {
  if (!cachedImFlavorPromise) {
    cachedImFlavorPromise = detectImageMagickFlavor();
  }
  return cachedImFlavorPromise;
}

async function runImageMagickConvert(args: string[]): Promise<{ stdout: string; stderr: string }> {
  const flavor = await getImageMagickFlavor();
  if (!flavor) {
    throw new Error('ImageMagick is not installed (neither magick nor convert found).');
  }
  return execFileAsync(flavor.convertCmd, [...flavor.convertPrefixArgs, ...args]);
}

async function runImageMagickIdentify(args: string[]): Promise<{ stdout: string; stderr: string }> {
  const flavor = await getImageMagickFlavor();
  if (!flavor) {
    throw new Error('ImageMagick is not installed (neither magick nor identify found).');
  }
  return execFileAsync(flavor.identifyCmd, [...flavor.identifyPrefixArgs, ...args]);
}

async function makeTempDir(prefix: string): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), prefix));
}

async function cleanupDir(dir: string): Promise<void> {
  await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
}

interface TrimBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

function computeAlphaTrimBoxFromRgba(
  rgba: Buffer,
  width: number,
  height: number,
  frameCount = 1
): TrimBox | null {
  if (width <= 0 || height <= 0 || frameCount <= 0) return null;
  const frameStride = width * height * 4;
  if (rgba.byteLength < frameStride * frameCount) return null;

  const sampleIdxs = [
    ...new Set([0, Math.floor(frameCount / 2), frameCount - 1]),
  ];

  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (const idx of sampleIdxs) {
    const base = idx * frameStride;
    for (let y = 0; y < height; y++) {
      const rowOffset = base + y * width * 4;
      for (let x = 0; x < width; x++) {
        if (rgba[rowOffset + x * 4 + 3] > 8) {
          if (x < minX) minX = x;
          if (y < minY) minY = y;
          if (x > maxX) maxX = x;
          if (y > maxY) maxY = y;
        }
      }
    }
  }

  if (maxX < minX || maxY < minY) return null;
  const cropW = maxX - minX + 1;
  const cropH = maxY - minY + 1;
  if (cropW < 32 || cropH < 32) return null;
  // Only crop when there actually is transparent padding to remove
  if (cropW >= width - 2 && cropH >= height - 2) return null;
  return { left: minX, top: minY, width: cropW, height: cropH };
}

function trimBoxToImGeom(box: TrimBox | null): string | null {
  if (!box) return null;
  return `${box.width}x${box.height}+${box.left}+${box.top}`;
}

export async function convertImageToFullSticker(
  inputBuffer: Buffer,
  ext = 'jpg'
): Promise<Buffer> {
  if (!inputBuffer || inputBuffer.byteLength === 0) {
    throw new Error('Image data is empty or unreadable.');
  }

  // Full square 512x512 edge-to-edge sticker matching WhatsApp's sticker spec.
  // Step down quality if needed so static stickers reliably fit within 100 KB.
  const qualityLadder = [82, 70, 58, 46, 36, 26];
  let best: Buffer = Buffer.alloc(0);

  // Primary: in-process sharp (20–60ms, zero subprocess overhead, respects EXIF rotation)
  const sharp = await getSharp();
  if (sharp) {
    try {
      for (const q of qualityLadder) {
        const candidate = await sharp(inputBuffer, { failOn: 'none' })
          .rotate()
          .resize(512, 512, { fit: 'cover', position: 'centre' })
          .webp({ quality: q, effort: 3 })
          .toBuffer();
        if (candidate.byteLength === 0) continue;
        if (best.byteLength === 0 || candidate.byteLength < best.byteLength) {
          best = candidate;
        }
        if (candidate.byteLength <= MAX_STATIC_STICKER_BYTES) {
          return candidate;
        }
      }
      if (best.byteLength > 0 && best.byteLength <= MAX_ANIMATED_STICKER_BYTES) {
        return best;
      }
    } catch {
      // Fall through to ffmpeg for exotic/corrupt inputs
    }
  }

  const dir = await makeTempDir('cb-stk-img-');
  const safeExt = ext.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'jpg';
  const inputPath = path.join(dir, `in.${safeExt}`);
  const outputPath = path.join(dir, 'out.webp');
  try {
    await fs.writeFile(inputPath, inputBuffer);
    for (const q of qualityLadder) {
      try {
        await runFfmpeg([
          '-y',
          '-nostdin',
          '-threads',
          '2',
          '-i',
          inputPath,
          '-vf',
          'scale=512:512:force_original_aspect_ratio=increase,crop=512:512,setsar=1',
          '-vcodec',
          'libwebp',
          '-lossless',
          '0',
          '-compression_level',
          '3',
          '-q:v',
          String(q),
          '-preset',
          'picture',
          '-an',
          outputPath,
        ]);
      } catch {
        break;
      }
      const candidate = await fs.readFile(outputPath);
      if (candidate.byteLength === 0) continue;
      if (best.byteLength === 0 || candidate.byteLength < best.byteLength) {
        best = candidate;
      }
      if (candidate.byteLength <= MAX_STATIC_STICKER_BYTES) {
        return candidate;
      }
    }

    if (best.byteLength === 0) {
      throw new Error('Could not convert this image into a WhatsApp WebP sticker.');
    }
    if (best.byteLength > MAX_ANIMATED_STICKER_BYTES) {
      throw new Error('Image is too large even after compression to fit WhatsApp sticker limits.');
    }
    return best;
  } finally {
    await cleanupDir(dir);
  }
}

async function videoHasAudioStream(inputPath: string): Promise<boolean> {
  try {
    const { stdout } = await runFfprobe([
      '-v',
      'error',
      '-select_streams',
      'a',
      '-show_entries',
      'stream=codec_type',
      '-of',
      'csv=p=0',
      inputPath,
    ]);
    return stdout.trim().length > 0;
  } catch {
    return false;
  }
}

async function probeDurationSec(inputPath: string): Promise<number | null> {
  try {
    const { stdout } = await runFfprobe([
      '-v',
      'error',
      '-show_entries',
      'format=duration',
      '-of',
      'default=noprint_wrappers=1:nokey=1',
      inputPath,
    ]);
    const parsed = Number(stdout.trim());
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  } catch {
    return null;
  }
}

async function extractOggOpusSound(
  inputPath: string,
  outputPath: string,
  durationSec: number
): Promise<Buffer | undefined> {
  // Leave 0.5s headroom under 30s so Opus packet framing never pushes a 30s clip past Baileys' strict <= 30s limit
  const safeDuration = Math.min(MAX_STICKER_SOUND_SECONDS - 0.5, Math.max(0.2, durationSec));
  const encodeAt = async (bitrate: string, application: 'audio' | 'voip' = 'audio') => {
    await runFfmpeg([
      '-y',
      '-nostdin',
      '-threads',
      '2',
      '-fflags',
      '+genpts+discardcorrupt',
      '-i',
      inputPath,
      '-map',
      '0:a:0?',
      '-vn',
      '-sn',
      '-dn',
      '-map_metadata',
      '-1',
      '-t',
      safeDuration.toFixed(3),
      '-avoid_negative_ts',
      'make_zero',
      '-c:a',
      'libopus',
      '-application',
      application,
      '-b:a',
      bitrate,
      '-vbr',
      'on',
      '-ac',
      '1',
      '-ar',
      '48000',
      '-page_duration',
      '20000',
      '-f',
      'ogg',
      outputPath,
    ]);
    return fs.readFile(outputPath);
  };

  try {
    let audio = await encodeAt('48k', 'audio');
    // Baileys / WA Web limit is 1,000,000 bytes for sticker audio
    if (audio.byteLength > 950_000) {
      audio = await encodeAt('32k', 'audio');
    }
    if (audio.byteLength > 950_000) {
      audio = await encodeAt('24k', 'voip');
    }
    if (audio.byteLength > 950_000) {
      audio = await encodeAt('16k', 'voip');
    }
    const formatCheck = isSupportedStickerAudioBuffer(audio);
    if (!formatCheck.supported || audio.byteLength > 995_000 || audio.byteLength === 0) {
      console.warn('[mediaConverter] extracted sticker sound failed validation:', {
        supported: formatCheck.supported,
        bytes: audio.byteLength,
      });
      return undefined;
    }
    return audio;
  } catch (err) {
    console.warn(
      '[mediaConverter] sticker sound extraction failed:',
      err instanceof Error ? err.message : String(err)
    );
    return undefined;
  }
}

export async function convertVideoToAnimatedSticker(
  inputBuffer: Buffer,
  ext = 'mp4'
): Promise<{
  webp: Buffer;
  hadAudio: boolean;
  soundOgg?: Buffer;
  durationSec: number;
  soundDurationSec: number;
  sourceDurationSec: number | null;
}> {
  if (!inputBuffer || inputBuffer.byteLength === 0) {
    throw new Error('Video or GIF data is empty or unreadable.');
  }
  const dir = await makeTempDir('cb-stk-vid-');
  const safeExt = ext.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'mp4';
  const inputPath = path.join(dir, `in.${safeExt}`);
  const outputPath = path.join(dir, 'out.webp');
  const soundPath = path.join(dir, 'sound.ogg');

  try {
    await fs.writeFile(inputPath, inputBuffer);
    const [hadAudio, sourceDurationSec] = await Promise.all([
      videoHasAudioStream(inputPath),
      probeDurationSec(inputPath),
    ]);

    // Maximize duration to WhatsApp's real limits:
    // - Animated WebP sticker: up to 10s (under 500 KB)
    // - Sound Sticker audio track: up to 30s (under 1 MB)
    const maxStickerDur = sourceDurationSec
      ? Math.min(MAX_ANIMATED_STICKER_SECONDS, sourceDurationSec)
      : MAX_ANIMATED_STICKER_SECONDS;
    const maxSoundDur = sourceDurationSec
      ? Math.min(MAX_STICKER_SOUND_SECONDS, sourceDurationSec)
      : MAX_STICKER_SOUND_SECONDS;

    // Kick off audio extraction IN PARALLEL with WebP video encoding
    const soundPromise = hadAudio
      ? extractOggOpusSound(inputPath, soundPath, maxSoundDur)
      : Promise.resolve(undefined);

    const runPass = async (
      durationSec: number,
      fps: number,
      quality: number,
      compressionLevel: number
    ) => {
      await runFfmpeg([
        '-y',
        '-nostdin',
        '-threads',
        '2',
        '-fflags',
        '+genpts+discardcorrupt',
        '-i',
        inputPath,
        '-t',
        durationSec.toFixed(3),
        '-vf',
        `scale=512:512:force_original_aspect_ratio=increase,crop=512:512,setsar=1,fps=${fps}`,
        '-vcodec',
        'libwebp',
        '-lossless',
        '0',
        '-compression_level',
        String(compressionLevel),
        '-q:v',
        String(quality),
        '-loop',
        '0',
        '-preset',
        'default',
        '-an',
        outputPath,
      ]);
      return fs.readFile(outputPath);
    };

    // Fast, adaptive size-targeted ladder (most clips finish in 1–3 passes instead of 10).
    const candidates: Array<{ dur: number; fps: number; q: number; cl: number }> = [
      maxStickerDur <= 4
        ? { dur: maxStickerDur, fps: 10, q: 50, cl: 2 }
        : maxStickerDur <= 7
          ? { dur: maxStickerDur, fps: 10, q: 44, cl: 2 }
          : { dur: maxStickerDur, fps: 8, q: 40, cl: 2 },
      { dur: maxStickerDur, fps: 8, q: 26, cl: 2 },
      { dur: maxStickerDur, fps: 6, q: 16, cl: 2 },
      ...(maxStickerDur > 7 ? [{ dur: 7, fps: 7, q: 20, cl: 2 }] : []),
      ...(maxStickerDur > 5 ? [{ dur: 5, fps: 6, q: 16, cl: 2 }] : []),
      ...(maxStickerDur > 3.5 ? [{ dur: 3.5, fps: 6, q: 12, cl: 1 }] : []),
      ...(maxStickerDur > 2.5 ? [{ dur: 2.5, fps: 5, q: 8, cl: 1 }] : []),
      { dur: Math.min(maxStickerDur, 2), fps: 4, q: 6, cl: 1 },
    ];

    const estimateSize = (
      prev: { dur: number; fps: number; q: number },
      prevBytes: number,
      next: { dur: number; fps: number; q: number }
    ) => {
      const durRatio = next.dur / Math.max(0.1, prev.dur);
      const fpsRatio = next.fps / Math.max(1, prev.fps);
      const qRatio = (next.q + 18) / (prev.q + 18);
      return prevBytes * durRatio * Math.pow(fpsRatio, 0.85) * qRatio;
    };

    let durationSec = candidates[0].dur;
    let bestWebp: Buffer = Buffer.alloc(0);
    let bestDur = durationSec;
    let lastAttempt: { dur: number; fps: number; q: number } | null = null;
    let lastBytes = 0;
    let passesRun = 0;
    const MAX_PASSES = 4;

    for (let i = 0; i < candidates.length && passesRun < MAX_PASSES; i++) {
      const attempt = candidates[i];
      const isLastCandidate = i === candidates.length - 1;
      // Skip intermediate passes whose estimated size is still well over budget
      if (
        lastAttempt &&
        lastBytes > MAX_ANIMATED_STICKER_BYTES &&
        !isLastCandidate &&
        passesRun < MAX_PASSES - 1
      ) {
        const est = estimateSize(lastAttempt, lastBytes, attempt);
        if (est > MAX_ANIMATED_STICKER_BYTES * 1.12) {
          continue;
        }
      }

      passesRun += 1;
      durationSec = attempt.dur;
      const webp = await runPass(attempt.dur, attempt.fps, attempt.q, attempt.cl);
      lastAttempt = attempt;
      lastBytes = webp.byteLength;

      if (webp.byteLength > 0 && (bestWebp.byteLength === 0 || webp.byteLength < bestWebp.byteLength)) {
        bestWebp = webp;
        bestDur = attempt.dur;
      }
      if (webp.byteLength > 0 && webp.byteLength <= MAX_ANIMATED_STICKER_BYTES) {
        bestWebp = webp;
        bestDur = attempt.dur;
        break;
      }
    }

    const soundOgg = await soundPromise;

    if (bestWebp.byteLength === 0) {
      throw new Error('Could not encode this video/GIF into an animated WhatsApp sticker.');
    }
    if (bestWebp.byteLength > 500 * 1024) {
      throw new Error(
        'Clip could not be compressed under WhatsApp’s 500 KB animated sticker limit. Try a shorter clip.'
      );
    }

    return {
      webp: bestWebp,
      hadAudio,
      soundOgg,
      durationSec: bestDur,
      soundDurationSec: soundOgg ? maxSoundDur : 0,
      sourceDurationSec,
    };
  } finally {
    await cleanupDir(dir);
  }
}

/**
 * Re-encodes an existing animated or static WebP sticker into a WhatsApp-compatible
 * 512x512 WebP sticker. Works with sharp (no ImageMagick required), ImageMagick 6/7, or ffmpeg.
 */
export async function repackStickerWebp(
  inputBuffer: Buffer,
  isAnimated: boolean
): Promise<Buffer> {
  if (!isAnimated) {
    const dir = await makeTempDir('cb-stk-repack-static-');
    const inWebp = path.join(dir, 'in.webp');
    const tmpPng = path.join(dir, 'in.png');
    try {
      await fs.writeFile(inWebp, inputBuffer);
      let decoded = false;
      try {
        await runFfmpeg(['-y', '-i', inWebp, tmpPng]);
        decoded = true;
      } catch {
        // Fallback below
      }
      if (!decoded) {
        const sharp = await getSharp();
        if (sharp) {
          try {
            await sharp(inputBuffer).png().toFile(tmpPng);
            decoded = true;
          } catch {
            // Fallback to ImageMagick below
          }
        }
      }
      if (!decoded) {
        await runImageMagickConvert([inWebp, tmpPng]);
      }
      const pngBuf = await fs.readFile(tmpPng);
      return await convertImageToFullSticker(pngBuf, 'png');
    } finally {
      await cleanupDir(dir);
    }
  }

  const converted = await convertStickerToMedia(inputBuffer, true);
  if (converted.type === 'image') {
    return convertImageToFullSticker(converted.buffer, 'png');
  }
  const repacked = await convertVideoToAnimatedSticker(converted.buffer, 'mp4');
  return repacked.webp;
}

async function detectAlphaTrimBox(
  framePaths: string[],
  canvasW = 512,
  canvasH = 512
): Promise<TrimBox | null> {
  if (framePaths.length === 0) return null;
  const sampleIdxs = [
    ...new Set([0, Math.floor(framePaths.length / 2), framePaths.length - 1]),
  ];

  // Primary: in-process sharp alpha scan (zero subprocesses, works without ImageMagick)
  const sharp = await getSharp();
  if (sharp) {
    let minX = canvasW;
    let minY = canvasH;
    let maxX = -1;
    let maxY = -1;
    let validSamples = 0;

    for (const idx of sampleIdxs) {
      try {
        const { data, info } = await sharp(framePaths[idx])
          .ensureAlpha()
          .raw()
          .toBuffer({ resolveWithObject: true });
        const box = computeAlphaTrimBoxFromRgba(data, info.width, info.height, 1);
        if (!box) {
          // Either opaque/full-frame or unreadable; only return null if truly full-frame
          const full = data.byteLength >= info.width * info.height * 4;
          if (full) {
            return null;
          }
          continue;
        }
        minX = Math.min(minX, box.left);
        minY = Math.min(minY, box.top);
        maxX = Math.max(maxX, box.left + box.width - 1);
        maxY = Math.max(maxY, box.top + box.height - 1);
        validSamples++;
      } catch {
        // Ignore single-frame error
      }
    }

    if (validSamples > 0 && maxX >= minX && maxY >= minY) {
      const cropW = maxX - minX + 1;
      const cropH = maxY - minY + 1;
      if (cropW >= 32 && cropH >= 32 && (cropW < canvasW - 2 || cropH < canvasH - 2)) {
        return { left: minX, top: minY, width: cropW, height: cropH };
      }
    }
    return null;
  }

  // Fallback: ImageMagick 6 or 7
  const imFlavor = await getImageMagickFlavor();
  if (!imFlavor) return null;

  let minX = canvasW;
  let minY = canvasH;
  let maxX = 0;
  let maxY = 0;
  let validSamples = 0;

  for (const idx of sampleIdxs) {
    try {
      const { stdout } = await runImageMagickConvert([
        framePaths[idx],
        '-alpha',
        'extract',
        '-trim',
        '-format',
        '%w %h %X %Y',
        'info:',
      ]);
      const nums = stdout
        .trim()
        .split(/\s+/)
        .map((s) => Number(s.replace(/[^0-9-]/g, '')));
      if (nums.length === 4 && nums.every(Number.isFinite) && nums[0] > 0 && nums[1] > 0) {
        const [w, h, x, y] = nums;
        minX = Math.min(minX, Math.max(0, x));
        minY = Math.min(minY, Math.max(0, y));
        maxX = Math.max(maxX, Math.min(canvasW, x + w));
        maxY = Math.max(maxY, Math.min(canvasH, y + h));
        validSamples++;
      }
    } catch {
      // Ignore single-frame inspect failure
    }
  }

  if (validSamples === 0) return null;
  const cropW = maxX - minX;
  const cropH = maxY - minY;
  if (cropW < 32 || cropH < 32) return null;
  if (cropW >= canvasW - 2 && cropH >= canvasH - 2) return null;
  return { left: minX, top: minY, width: cropW, height: cropH };
}

async function extractStaticWebpToPng(
  inputBuffer: Buffer,
  inputPath: string,
  outputPath: string
): Promise<void> {
  try {
    await runFfmpeg(['-y', '-i', inputPath, outputPath]);
    return;
  } catch {
    // Fallback to sharp
  }
  const sharp = await getSharp();
  if (sharp) {
    try {
      await sharp(inputBuffer).ensureAlpha().png().toFile(outputPath);
      return;
    } catch {
      // Fallback to ImageMagick
    }
  }
  await runImageMagickConvert([inputPath, outputPath]);
}

async function writeCroppedOrFlattenedPng(params: {
  inputPng: string;
  outputPng: string;
  trimBox: TrimBox | null;
  flattenBg: boolean;
}): Promise<void> {
  const { inputPng, outputPng, trimBox, flattenBg } = params;
  const sharp = await getSharp();
  if (sharp) {
    let pipe = sharp(inputPng).ensureAlpha();
    if (trimBox) {
      pipe = pipe.extract(trimBox);
    }
    if (flattenBg) {
      pipe = pipe.flatten({ background: FLATTEN_BG });
    }
    await pipe.png().toFile(outputPng);
    return;
  }

  const imFlavor = await getImageMagickFlavor();
  if (imFlavor) {
    const geom = trimBoxToImGeom(trimBox);
    const args = [inputPng];
    if (geom) args.push('-crop', geom, '+repage');
    if (flattenBg) args.push('-background', '#0b141a', '-alpha', 'remove', '-alpha', 'off');
    args.push(outputPng);
    await runImageMagickConvert(args);
    return;
  }

  // Last resort without sharp or ImageMagick: keep original PNG (mux handles background)
  await fs.copyFile(inputPng, outputPng);
}

/**
 * Extracts coalesced animated WebP frames + per-frame delays in-process using sharp/libvips.
 * Works on Railway/Linux containers even when ImageMagick (`convert`/`magick`) is absent.
 */
async function extractAnimatedWebpWithSharp(
  inputBuffer: Buffer,
  dir: string,
  hasSoundInput: boolean
): Promise<
  | { kind: 'single'; pngBuffer: Buffer }
  | { kind: 'frames'; files: string[]; delaysCs: number[] }
  | null
> {
  const sharp = await getSharp();
  if (!sharp) return null;

  try {
    const meta = await sharp(inputBuffer, { animated: true }).metadata();
    const pages = meta.pages && meta.pages > 0 ? meta.pages : 1;
    const width = meta.width && meta.width > 0 ? meta.width : 512;
    const pageH =
      meta.pageHeight && meta.pageHeight > 0
        ? meta.pageHeight
        : meta.height && meta.height > 0
          ? Math.round(meta.height / pages)
          : 512;
    const delaysMs = Array.isArray(meta.delay) ? meta.delay : [];
    const delaysCs = delaysMs
      .map((ms) => Math.max(2, Math.round(ms / 10)))
      .filter((n) => Number.isFinite(n) && n > 0);

    const { data, info } = await sharp(inputBuffer, { animated: true })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });

    const actualW = info.width || width;
    const actualH = info.height || pageH * pages;
    const actualPages = Math.max(1, Math.min(pages, Math.floor(actualH / Math.max(1, pageH)) || 1));
    const actualPageH = Math.floor(actualH / actualPages);
    const frameStride = actualW * actualPageH * 4;

    const trimBox = computeAlphaTrimBoxFromRgba(data, actualW, actualPageH, actualPages);

    if (actualPages <= 1 && !hasSoundInput) {
      let pipe = sharp(data, {
        raw: { width: actualW, height: actualPageH, channels: 4 },
      });
      if (trimBox) pipe = pipe.extract(trimBox);
      return { kind: 'single', pngBuffer: await pipe.png().toBuffer() };
    }

    const files: string[] = [];
    for (let i = 0; i < actualPages; i++) {
      const start = i * frameStride;
      const frameBuf = data.subarray(start, start + frameStride);
      let pipe = sharp(frameBuf, {
        raw: { width: actualW, height: actualPageH, channels: 4 },
      });
      if (trimBox) pipe = pipe.extract(trimBox);
      pipe = pipe.flatten({ background: FLATTEN_BG });
      const fileName = `frame_${String(i).padStart(4, '0')}.png`;
      await pipe.png().toFile(path.join(dir, fileName));
      files.push(fileName);
    }

    return { kind: 'frames', files, delaysCs };
  } catch {
    return null;
  }
}

async function extractAnimatedWebpWithImageMagick(
  inputPath: string,
  dir: string,
  hasSoundInput: boolean
): Promise<
  | { kind: 'single'; pngBuffer: Buffer }
  | { kind: 'frames'; files: string[]; delaysCs: number[] }
  | null
> {
  const imFlavor = await getImageMagickFlavor();
  if (!imFlavor) return null;

  try {
    await runImageMagickConvert([inputPath, '-coalesce', path.join(dir, 'raw_%04d.png')]);
    const rawFiles = (await fs.readdir(dir))
      .filter((f) => /^raw_\d+\.png$/.test(f))
      .sort()
      .map((f) => path.join(dir, f));

    if (rawFiles.length === 0) return null;

    if (rawFiles.length <= 1 && !hasSoundInput) {
      const singleSrc = rawFiles[0];
      const trimBox = await detectAlphaTrimBox([singleSrc]);
      const outPng = path.join(dir, 'single_out.png');
      await writeCroppedOrFlattenedPng({
        inputPng: singleSrc,
        outputPng: outPng,
        trimBox,
        flattenBg: false,
      });
      return { kind: 'single', pngBuffer: await fs.readFile(outPng) };
    }

    let canvasW = 512;
    let canvasH = 512;
    try {
      const { stdout } = await runImageMagickIdentify(['-format', '%w %h', rawFiles[0]]);
      const [w, h] = stdout.trim().split(/\s+/).map(Number);
      if (w > 0 && h > 0) {
        canvasW = w;
        canvasH = h;
      }
    } catch {
      // Keep 512x512 default
    }

    const trimBox = await detectAlphaTrimBox(rawFiles, canvasW, canvasH);
    const geom = trimBoxToImGeom(trimBox);
    const flattenCmdArgs = geom
      ? [
          inputPath,
          '-coalesce',
          '-crop',
          geom,
          '+repage',
          '-background',
          '#0b141a',
          '-alpha',
          'remove',
          '-alpha',
          'off',
          path.join(dir, 'frame_%04d.png'),
        ]
      : [
          inputPath,
          '-coalesce',
          '-background',
          '#0b141a',
          '-alpha',
          'remove',
          '-alpha',
          'off',
          path.join(dir, 'frame_%04d.png'),
        ];
    await runImageMagickConvert(flattenCmdArgs);

    const files = (await fs.readdir(dir))
      .filter((f) => /^frame_\d+\.png$/.test(f))
      .sort();

    let delaysCs: number[] = [];
    try {
      const { stdout } = await runImageMagickIdentify(['-format', '%T\n', inputPath]);
      delaysCs = stdout
        .split(/\s+/)
        .map((s) => Number(s))
        .filter((n) => Number.isFinite(n) && n > 0);
    } catch {
      delaysCs = [];
    }

    return { kind: 'frames', files, delaysCs };
  } catch {
    return null;
  }
}

export async function convertStickerToMedia(
  inputBuffer: Buffer,
  isAnimated: boolean,
  soundBuffer?: Buffer
): Promise<{
  buffer: Buffer;
  type: 'image' | 'video';
  mimetype: string;
  hasSound: boolean;
}> {
  const dir = await makeTempDir('cb-antistk-');
  const inputPath = path.join(dir, 'in.webp');
  const rawPng = path.join(dir, 'raw.png');
  const outputPng = path.join(dir, 'out.png');
  const cleanPng = path.join(dir, 'clean.png');
  const soundPath = path.join(dir, 'sound.audio');
  const concatFile = path.join(dir, 'frames.txt');
  const outputMp4 = path.join(dir, 'out.mp4');

  try {
    await fs.writeFile(inputPath, inputBuffer);

    let soundDurationSec: number | null = null;
    const hasSoundInput = Boolean(soundBuffer && soundBuffer.byteLength > 0);
    if (hasSoundInput && soundBuffer) {
      await fs.writeFile(soundPath, soundBuffer);
      soundDurationSec = await probeDurationSec(soundPath);
    }

    if (!isAnimated) {
      await extractStaticWebpToPng(inputBuffer, inputPath, rawPng);
      const trimBox = await detectAlphaTrimBox([rawPng]);

      if (!hasSoundInput) {
        await writeCroppedOrFlattenedPng({
          inputPng: rawPng,
          outputPng,
          trimBox,
          flattenBg: false,
        });
        return {
          buffer: await fs.readFile(outputPng),
          type: 'image',
          mimetype: 'image/png',
          hasSound: false,
        };
      }

      // Static sticker WITH sound -> crisp H.264 MP4 in the original trimmed aspect ratio + audio
      await writeCroppedOrFlattenedPng({
        inputPng: rawPng,
        outputPng: cleanPng,
        trimBox,
        flattenBg: true,
      });

      const targetSec = Math.min(MAX_STICKER_SOUND_SECONDS, Math.max(0.5, soundDurationSec ?? 5));
      await runFfmpeg([
        '-y',
        '-loop',
        '1',
        '-i',
        cleanPng,
        '-i',
        soundPath,
        '-vf',
        'scale=trunc(iw/2)*2:trunc(ih/2)*2',
        '-c:v',
        'libx264',
        '-tune',
        'stillimage',
        '-profile:v',
        'high',
        '-level',
        '4.0',
        '-crf',
        '20',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-b:a',
        '128k',
        '-ar',
        '48000',
        '-ac',
        '2',
        '-t',
        targetSec.toFixed(3),
        '-movflags',
        '+faststart',
        outputMp4,
      ]);
      return {
        buffer: await fs.readFile(outputMp4),
        type: 'video',
        mimetype: 'video/mp4',
        hasSound: true,
      };
    }

    // Animated WebP: try in-process sharp first (works with zero ImageMagick installed),
    // then ImageMagick 7 (`magick`) or ImageMagick 6 (`convert`/`identify`),
    // then ffmpeg direct decode as a final fallback.
    const extracted =
      (await extractAnimatedWebpWithSharp(inputBuffer, dir, hasSoundInput)) ??
      (await extractAnimatedWebpWithImageMagick(inputPath, dir, hasSoundInput));

    if (extracted?.kind === 'single') {
      return {
        buffer: extracted.pngBuffer,
        type: 'image',
        mimetype: 'image/png',
        hasSound: false,
      };
    }

    if (extracted?.kind === 'frames' && extracted.files.length > 0) {
      const { files, delaysCs } = extracted;
      const defaultDelaySec = 1 / getStickerFpsFromDelays(delaysCs);
      const frameLines: string[] = [];
      for (let i = 0; i < files.length; i++) {
        const rawCs = delaysCs[i] ?? delaysCs[delaysCs.length - 1];
        const delaySec =
          typeof rawCs === 'number' && rawCs > 0
            ? Math.max(0.02, rawCs / 100)
            : defaultDelaySec;
        const safePath = path.join(dir, files[i]).replace(/'/g, "'\\''");
        frameLines.push(`file '${safePath}'`);
        frameLines.push(`duration ${delaySec.toFixed(4)}`);
      }
      const lastSafePath = path
        .join(dir, files[files.length - 1])
        .replace(/'/g, "'\\''");
      frameLines.push(`file '${lastSafePath}'`);
      await fs.writeFile(concatFile, `${frameLines.join('\n')}\n`, 'utf8');

      const ffmpegArgs = hasSoundInput
        ? [
            '-y',
            '-stream_loop',
            '-1',
            '-f',
            'concat',
            '-safe',
            '0',
            '-i',
            concatFile,
            '-i',
            soundPath,
            '-vf',
            'scale=trunc(iw/2)*2:trunc(ih/2)*2',
            '-c:v',
            'libx264',
            '-profile:v',
            'high',
            '-level',
            '4.0',
            '-crf',
            '20',
            '-preset',
            'veryfast',
            '-threads',
            '2',
            '-pix_fmt',
            'yuv420p',
            '-c:a',
            'aac',
            '-b:a',
            '128k',
            '-ar',
            '48000',
            '-ac',
            '2',
            '-t',
            Math.min(MAX_STICKER_SOUND_SECONDS, Math.max(0.5, soundDurationSec ?? 10)).toFixed(3),
            '-movflags',
            '+faststart',
            outputMp4,
          ]
        : [
            '-y',
            '-nostdin',
            '-f',
            'concat',
            '-safe',
            '0',
            '-i',
            concatFile,
            '-vf',
            'scale=trunc(iw/2)*2:trunc(ih/2)*2',
            '-c:v',
            'libx264',
            '-profile:v',
            'high',
            '-level',
            '4.0',
            '-crf',
            '20',
            '-preset',
            'veryfast',
            '-threads',
            '2',
            '-pix_fmt',
            'yuv420p',
            '-movflags',
            '+faststart',
            outputMp4,
          ];

      await runFfmpeg(ffmpegArgs);

      return {
        buffer: await fs.readFile(outputMp4),
        type: 'video',
        mimetype: 'video/mp4',
        hasSound: hasSoundInput,
      };
    }

    // Final fallback: direct ffmpeg decode (works on newer ffmpeg 5+/6+/7+ builds)
    const directArgs = hasSoundInput
      ? [
          '-y',
          '-nostdin',
          '-stream_loop',
          '-1',
          '-i',
          inputPath,
          '-i',
          soundPath,
          '-vf',
          'scale=trunc(iw/2)*2:trunc(ih/2)*2',
          '-c:v',
          'libx264',
          '-profile:v',
          'high',
          '-level',
          '4.0',
          '-crf',
          '20',
          '-preset',
          'veryfast',
          '-threads',
          '2',
          '-pix_fmt',
          'yuv420p',
          '-c:a',
          'aac',
          '-b:a',
          '128k',
          '-ar',
          '48000',
          '-ac',
          '2',
          '-t',
          Math.min(MAX_STICKER_SOUND_SECONDS, Math.max(0.5, soundDurationSec ?? 10)).toFixed(3),
          '-movflags',
          '+faststart',
          outputMp4,
        ]
      : [
          '-y',
          '-nostdin',
          '-i',
          inputPath,
          '-vf',
          'scale=trunc(iw/2)*2:trunc(ih/2)*2',
          '-c:v',
          'libx264',
          '-profile:v',
          'high',
          '-level',
          '4.0',
          '-crf',
          '20',
          '-preset',
          'veryfast',
          '-threads',
          '2',
          '-pix_fmt',
          'yuv420p',
          '-movflags',
          '+faststart',
          outputMp4,
        ];

    try {
      await runFfmpeg(directArgs);
    } catch {
      throw new Error(
        'Could not decode this animated sticker. Ensure sharp or ImageMagick (magick/convert) is available on the server.'
      );
    }

    return {
      buffer: await fs.readFile(outputMp4),
      type: 'video',
      mimetype: 'video/mp4',
      hasSound: hasSoundInput,
    };
  } finally {
    await cleanupDir(dir);
  }
}

export const MAX_STATUS_MEDIA_DURATION_SEC = 90;
/** WhatsApp voice-note and video status maximum duration (90 seconds). */
export const MAX_STATUS_VOICE_DURATION_SEC = 90;

/**
 * Computes a WhatsApp-compatible 64-bar voice-note waveform (0..100 Uint8Array)
 * directly via ffmpeg PCM decode so we never depend on `audio-decode`.
 */
async function extractWaveformFromOgg(oggPath: string, pcmPath: string): Promise<Uint8Array> {
  const bars = 64;
  try {
    await runFfmpeg([
      '-y',
      '-i',
      oggPath,
      '-ac',
      '1',
      '-ar',
      '8000',
      '-f',
      's16le',
      pcmPath,
    ]);
    const pcmBuf = await fs.readFile(pcmPath);
    const sampleCount = Math.floor(pcmBuf.byteLength / 2);
    if (sampleCount < bars) {
      return new Uint8Array(bars).fill(24);
    }
    const blockSize = Math.max(1, Math.floor(sampleCount / bars));
    const raw: number[] = new Array(bars);
    let maxVal = 0;
    for (let i = 0; i < bars; i++) {
      const start = i * blockSize;
      const end = Math.min(sampleCount, start + blockSize);
      let sum = 0;
      let count = 0;
      for (let j = start; j < end; j++) {
        sum += Math.abs(pcmBuf.readInt16LE(j * 2));
        count++;
      }
      const avg = count > 0 ? sum / count : 0;
      raw[i] = avg;
      if (avg > maxVal) maxVal = avg;
    }
    if (maxVal <= 0) {
      return new Uint8Array(bars).fill(10);
    }
    const out = new Uint8Array(bars);
    for (let i = 0; i < bars; i++) {
      out[i] = Math.min(100, Math.max(4, Math.round((raw[i] / maxVal) * 100)));
    }
    return out;
  } catch {
    return new Uint8Array(bars).fill(24);
  }
}

/**
 * Converts ANY audio message, voice note, or music file (MP3, M4A, WAV, AAC, FLAC, WMA, AMR,
 * 3GP, CAF, AIFF, OGG, OPUS, WEBM, MKV/MP4 audio-only, etc.) into a native WhatsApp voice-note
 * status (`audio/ogg; codecs=opus`, mono 48kHz, <= 90s) complete with a real 64-byte waveform
 * so WhatsApp mobile renders and plays it reliably.
 */
async function probeFirstAudioStreamIndex(filePath: string): Promise<string | null> {
  try {
    const { stdout } = await runFfprobe([
      '-v',
      'error',
      '-select_streams',
      'a',
      '-show_entries',
      'stream=index',
      '-of',
      'csv=p=0',
      filePath,
    ]);
    const firstLine = stdout
      .split(/\r?\n/)
      .map((s) => s.trim())
      .find((s) => /^\d+$/.test(s));
    return firstLine ?? null;
  } catch {
    return null;
  }
}

export async function convertAudioForStatusVoiceNote(
  inputBuffer: Buffer,
  ext = 'audio',
  maxSeconds = MAX_STATUS_VOICE_DURATION_SEC
): Promise<{
  buffer: Buffer;
  mimetype: 'audio/ogg; codecs=opus';
  seconds: number;
  waveform: Uint8Array;
  trimmed: boolean;
}> {
  if (!inputBuffer || inputBuffer.byteLength === 0) {
    throw new Error('Audio data is empty or unreadable.');
  }
  const safeMax = Math.max(1, Math.min(MAX_STATUS_VOICE_DURATION_SEC, Math.floor(maxSeconds)));
  const dir = await makeTempDir('cb-st-aud-');
  const safeExt = ext.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'audio';
  const inputPath = path.join(dir, `in.${safeExt}`);
  const fallbackInputPath = path.join(dir, 'in.bin');
  const outputPath = path.join(dir, 'out.ogg');
  const pcmPath = path.join(dir, 'wave.pcm');

  const encodeToVoiceOgg = async (
    srcPath: string,
    durationLimit: number,
    options?: { streamSpec?: string; deepProbe?: boolean }
  ) => {
    // Keep 0.35s headroom when capping at 90s so Opus packet framing never crosses 90.0s
    const encodeDur =
      durationLimit >= safeMax ? Math.max(0.5, safeMax - 0.35) : Math.max(0.5, durationLimit);
    const probeArgs = options?.deepProbe
      ? ['-ignore_unknown', '-analyzeduration', '20M', '-probesize', '20M', '-fflags', '+genpts+discardcorrupt']
      : ['-fflags', '+genpts'];
    const mapSpec = options?.streamSpec ?? '0:a:0';
    await runFfmpeg([
      '-y',
      ...probeArgs,
      '-i',
      srcPath,
      '-map',
      mapSpec,
      '-map_metadata',
      '-1',
      '-vn',
      '-sn',
      '-dn',
      '-t',
      encodeDur.toFixed(3),
      '-c:a',
      'libopus',
      '-b:a',
      '32k',
      '-vbr',
      'on',
      '-compression_level',
      '5',
      '-frame_duration',
      '20',
      '-ac',
      '1',
      '-ar',
      '48000',
      '-application',
      'voip',
      '-page_duration',
      '20000',
      '-avoid_negative_ts',
      'make_zero',
      '-f',
      'ogg',
      outputPath,
    ]);
  };

  try {
    await fs.writeFile(inputPath, inputBuffer);
    let sourcePath = inputPath;
    let sourceDuration = await probeDurationSec(sourcePath);

    try {
      const targetSec = sourceDuration ? Math.max(0.5, Math.min(safeMax, sourceDuration)) : safeMax;
      await encodeToVoiceOgg(sourcePath, targetSec);
    } catch {
      // Retry 1: without a potentially misleading extension (e.g. MP3/M4A/WMA/AMR sent as .ogg or .bin)
      await fs.writeFile(fallbackInputPath, inputBuffer);
      sourcePath = fallbackInputPath;
      sourceDuration = await probeDurationSec(sourcePath);
      const targetSec = sourceDuration ? Math.max(0.5, Math.min(safeMax, sourceDuration)) : safeMax;
      try {
        await encodeToVoiceOgg(sourcePath, targetSec, { deepProbe: true });
      } catch {
        // Retry 2: probe exact audio stream index (handles unusual containers, video-with-audio, or multi-track files)
        const streamIdx = await probeFirstAudioStreamIndex(sourcePath);
        await encodeToVoiceOgg(sourcePath, targetSec, {
          streamSpec: streamIdx ? `0:${streamIdx}` : '0:a?',
          deepProbe: true,
        });
      }
    }

    const trimmed = Boolean(sourceDuration && sourceDuration > safeMax + 0.25);
    const buffer = await fs.readFile(outputPath);
    if (
      buffer.byteLength === 0 ||
      buffer.byteLength < 64 ||
      buffer.subarray(0, 4).toString('ascii') !== 'OggS'
    ) {
      throw new Error('Could not wrap audio into a valid WhatsApp voice note.');
    }
    const finalDur = (await probeDurationSec(outputPath)) ?? sourceDuration ?? safeMax;
    const waveform = await extractWaveformFromOgg(outputPath, pcmPath);
    return {
      buffer,
      mimetype: 'audio/ogg; codecs=opus',
      seconds: Math.max(1, Math.min(safeMax, Math.round(finalDur))),
      waveform,
      trimmed,
    };
  } finally {
    await cleanupDir(dir);
  }
}

async function probeStatusVideoCompatibility(filePath: string): Promise<{
  isWhatsAppCompatible: boolean;
  durationSec: number | null;
}> {
  try {
    const { stdout } = await runFfprobe([
      '-v',
      'error',
      '-show_entries',
      'format=format_name,duration:stream=codec_type,codec_name,pix_fmt',
      '-of',
      'json',
      filePath,
    ]);
    const parsed = JSON.parse(stdout || '{}') as {
      format?: { format_name?: string; duration?: string };
      streams?: Array<{ codec_type?: string; codec_name?: string; pix_fmt?: string }>;
    };
    const fmt = String(parsed.format?.format_name || '').toLowerCase();
    const rawDur = Number(parsed.format?.duration);
    const durationSec = Number.isFinite(rawDur) && rawDur > 0 ? rawDur : null;
    const streams = Array.isArray(parsed.streams) ? parsed.streams : [];
    const videoStream = streams.find((s) => s.codec_type === 'video');
    const audioStream = streams.find((s) => s.codec_type === 'audio');
    const isMp4Container = fmt.includes('mp4') || fmt.includes('isom') || fmt.includes('mov');
    const videoOk =
      Boolean(videoStream) &&
      String(videoStream?.codec_name || '').toLowerCase() === 'h264' &&
      String(videoStream?.pix_fmt || '').toLowerCase() === 'yuv420p';
    const audioOk =
      !audioStream || String(audioStream.codec_name || '').toLowerCase() === 'aac';
    return {
      isWhatsAppCompatible: isMp4Container && videoOk && audioOk,
      durationSec,
    };
  } catch {
    return { isWhatsAppCompatible: false, durationSec: null };
  }
}

/**
 * Enforces WhatsApp's 90-second video status rule AND guarantees H.264/yuv420p/AAC MP4 playback.
 * Returns the original buffer untouched when already <= maxSeconds and WhatsApp-compatible.
 */
export async function trimVideoForStatus(
  inputBuffer: Buffer,
  ext = 'mp4',
  maxSeconds = MAX_STATUS_MEDIA_DURATION_SEC
): Promise<{
  buffer: Buffer;
  mimetype: string;
  seconds: number | undefined;
  trimmed: boolean;
}> {
  if (!inputBuffer || inputBuffer.byteLength === 0) {
    throw new Error('Video data is empty or unreadable.');
  }
  const safeMax = Math.max(1, Math.min(MAX_STATUS_MEDIA_DURATION_SEC, Math.floor(maxSeconds)));
  const dir = await makeTempDir('cb-st-vid-');
  const safeExt = ext.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'mp4';
  const inputPath = path.join(dir, `in.${safeExt}`);
  const outputPath = path.join(dir, 'out.mp4');

  try {
    await fs.writeFile(inputPath, inputBuffer);
    const compat = await probeStatusVideoCompatibility(inputPath);
    const sourceDuration = compat.durationSec ?? (await probeDurationSec(inputPath));
    if (
      compat.isWhatsAppCompatible &&
      sourceDuration !== null &&
      sourceDuration <= safeMax
    ) {
      return {
        buffer: inputBuffer,
        mimetype: 'video/mp4',
        seconds: Math.max(1, Math.round(sourceDuration)),
        trimmed: false,
      };
    }
    const confirmedOverLimit = sourceDuration !== null && sourceDuration > safeMax;

    // Only attempt fast lossless stream copy if codecs/pixel format are already WhatsApp-compatible
    if (compat.isWhatsAppCompatible) {
      try {
        await runFfmpeg([
          '-y',
          '-i',
          inputPath,
          '-t',
          safeMax.toFixed(3),
          '-c',
          'copy',
          '-movflags',
          '+faststart',
          outputPath,
        ]);
        const probeOut = await fs.readFile(outputPath);
        if (probeOut.byteLength > 0) {
          const outDuration = await probeDurationSec(outputPath);
          return {
            buffer: probeOut,
            mimetype: 'video/mp4',
            seconds: outDuration
              ? Math.max(1, Math.min(safeMax, Math.round(outDuration)))
              : safeMax,
            trimmed:
              confirmedOverLimit ||
              Boolean(outDuration !== null && outDuration >= safeMax - 0.5),
          };
        }
      } catch {
        // Fall through to full H.264/AAC re-encode below
      }
    }

    await runFfmpeg([
      '-y',
      '-i',
      inputPath,
      '-map_metadata',
      '-1',
      '-fflags',
      '+genpts',
      '-t',
      safeMax.toFixed(3),
      '-c:v',
      'libx264',
      '-profile:v',
      'main',
      '-preset',
      'veryfast',
      '-crf',
      '24',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      '128k',
      '-movflags',
      '+faststart',
      outputPath,
    ]);

    const out = await fs.readFile(outputPath);
    if (out.byteLength === 0) {
      throw new Error('Could not trim video for WhatsApp Status.');
    }
    const outDuration = await probeDurationSec(outputPath);
    return {
      buffer: out,
      mimetype: 'video/mp4',
      seconds: outDuration
        ? Math.max(1, Math.min(safeMax, Math.round(outDuration)))
        : sourceDuration
        ? Math.max(1, Math.min(safeMax, Math.round(sourceDuration)))
        : safeMax,
      trimmed: confirmedOverLimit,
    };
  } finally {
    await cleanupDir(dir);
  }
}

