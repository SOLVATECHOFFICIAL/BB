import { execFile } from 'node:child_process';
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

async function makeTempDir(prefix: string): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), prefix));
}

async function cleanupDir(dir: string): Promise<void> {
  await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
}

export async function convertImageToFullSticker(
  inputBuffer: Buffer,
  ext = 'jpg'
): Promise<Buffer> {
  if (!inputBuffer || inputBuffer.byteLength === 0) {
    throw new Error('Image data is empty or unreadable.');
  }
  const dir = await makeTempDir('cb-stk-img-');
  const safeExt = ext.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'jpg';
  const inputPath = path.join(dir, `in.${safeExt}`);
  const outputPath = path.join(dir, 'out.webp');
  try {
    await fs.writeFile(inputPath, inputBuffer);
    // Full square 512x512 edge-to-edge sticker matching WhatsApp's sticker spec.
    // Step down quality if needed so static stickers reliably fit within 100 KB.
    const qualityLadder = [84, 72, 60, 48, 36];
    let best: Buffer = Buffer.alloc(0);
    for (const q of qualityLadder) {
      await execFileAsync('ffmpeg', [
        '-y',
        '-i',
        inputPath,
        '-vf',
        'scale=512:512:force_original_aspect_ratio=increase,crop=512:512,setsar=1',
        '-vcodec',
        'libwebp',
        '-lossless',
        '0',
        '-compression_level',
        '6',
        '-q:v',
        String(q),
        '-preset',
        'picture',
        '-an',
        '-vsync',
        '0',
        outputPath,
      ]);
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
    const { stdout } = await execFileAsync('ffprobe', [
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
    const { stdout } = await execFileAsync('ffprobe', [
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
  const safeDuration = Math.min(MAX_STICKER_SOUND_SECONDS, Math.max(0.1, durationSec));
  const encodeAt = async (bitrate: string) => {
    await execFileAsync('ffmpeg', [
      '-y',
      '-i',
      inputPath,
      '-vn',
      '-t',
      safeDuration.toFixed(3),
      '-c:a',
      'libopus',
      '-b:a',
      bitrate,
      '-vbr',
      'on',
      '-ac',
      '1',
      '-ar',
      '48000',
      outputPath,
    ]);
    return fs.readFile(outputPath);
  };

  try {
    let audio = await encodeAt('48k');
    // Baileys / WA Web limit is 1,000,000 bytes for sticker audio
    if (audio.byteLength > 950_000) {
      audio = await encodeAt('32k');
    }
    if (audio.byteLength > 950_000) {
      audio = await encodeAt('24k');
    }
    const formatCheck = isSupportedStickerAudioBuffer(audio);
    if (!formatCheck.supported || audio.byteLength > 995_000 || audio.byteLength === 0) {
      return undefined;
    }
    return audio;
  } catch {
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

    const runPass = async (durationSec: number, fps: number, quality: number) => {
      await execFileAsync('ffmpeg', [
        '-y',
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
        '6',
        '-q:v',
        String(quality),
        '-loop',
        '0',
        '-preset',
        'default',
        '-an',
        '-vsync',
        '0',
        outputPath,
      ]);
      return fs.readFile(outputPath);
    };

    // Duration-first ladder: preserve full clip (up to 10s) by tuning fps/quality before shortening
    const attempts: Array<{ dur: number; fps: number; q: number }> = [
      { dur: maxStickerDur, fps: 12, q: 58 },
      { dur: maxStickerDur, fps: 10, q: 48 },
      { dur: maxStickerDur, fps: 10, q: 32 },
      { dur: maxStickerDur, fps: 8, q: 24 },
      { dur: maxStickerDur, fps: 7, q: 16 },
      { dur: maxStickerDur, fps: 6, q: 12 },
      ...(maxStickerDur > 8 ? [{ dur: 8, fps: 8, q: 22 }] : []),
      ...(maxStickerDur > 6 ? [{ dur: 6, fps: 8, q: 20 }] : []),
      ...(maxStickerDur > 5 ? [{ dur: 5, fps: 6, q: 16 }] : []),
      ...(maxStickerDur > 3 ? [{ dur: 3, fps: 6, q: 14 }] : []),
    ];

    let durationSec = maxStickerDur;
    let webp: Buffer = Buffer.alloc(0);
    for (const attempt of attempts) {
      durationSec = attempt.dur;
      webp = await runPass(attempt.dur, attempt.fps, attempt.q);
      if (webp.byteLength > 0 && webp.byteLength <= MAX_ANIMATED_STICKER_BYTES) {
        break;
      }
    }

    if (webp.byteLength === 0) {
      throw new Error('Could not encode this video/GIF into an animated WhatsApp sticker.');
    }
    if (webp.byteLength > 500 * 1024) {
      throw new Error(
        'Clip could not be compressed under WhatsApp’s 500 KB animated sticker limit. Try a shorter clip.'
      );
    }

    const soundOgg = hadAudio
      ? await extractOggOpusSound(inputPath, soundPath, maxSoundDur)
      : undefined;

    return {
      webp,
      hadAudio,
      soundOgg,
      durationSec,
      soundDurationSec: soundOgg ? maxSoundDur : 0,
      sourceDurationSec,
    };
  } finally {
    await cleanupDir(dir);
  }
}

/**
 * Re-encodes an existing animated or static WebP sticker into a WhatsApp-compatible
 * 512x512 WebP sticker. Coalesces animated frames via ImageMagick because FFmpeg 4.4
 * cannot decode animated WebP ANIM/ANMF chunks directly.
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
      try {
        await execFileAsync('ffmpeg', ['-y', '-i', inWebp, tmpPng]);
      } catch {
        await execFileAsync('convert', [inWebp, tmpPng]);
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

async function detectAlphaTrimGeometry(
  framePaths: string[],
  canvasW = 512,
  canvasH = 512
): Promise<string | null> {
  if (framePaths.length === 0) return null;
  const sampleIdxs = [
    ...new Set([0, Math.floor(framePaths.length / 2), framePaths.length - 1]),
  ];

  let minX = canvasW;
  let minY = canvasH;
  let maxX = 0;
  let maxY = 0;
  let validSamples = 0;

  for (const idx of sampleIdxs) {
    try {
      const { stdout } = await execFileAsync('convert', [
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
  // Only crop when there actually is transparent padding to remove
  if (cropW >= canvasW - 2 && cropH >= canvasH - 2) return null;
  return `${cropW}x${cropH}+${minX}+${minY}`;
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
      // Extract static frame first preserving alpha, then trim transparent padding back to original aspect ratio
      try {
        await execFileAsync('ffmpeg', ['-y', '-i', inputPath, rawPng]);
      } catch {
        await execFileAsync('convert', [inputPath, rawPng]);
      }
      const trimGeom = await detectAlphaTrimGeometry([rawPng]);

      if (!hasSoundInput) {
        if (trimGeom) {
          await execFileAsync('convert', [rawPng, '-crop', trimGeom, '+repage', outputPng]);
        } else {
          await fs.copyFile(rawPng, outputPng);
        }
        return {
          buffer: await fs.readFile(outputPng),
          type: 'image',
          mimetype: 'image/png',
          hasSound: false,
        };
      }

      // Static sticker WITH sound -> crisp H.264 MP4 in the original trimmed aspect ratio + audio
      const flattenArgs = trimGeom
        ? [rawPng, '-crop', trimGeom, '+repage', '-background', '#0b141a', '-alpha', 'remove', '-alpha', 'off', cleanPng]
        : [rawPng, '-background', '#0b141a', '-alpha', 'remove', '-alpha', 'off', cleanPng];
      await execFileAsync('convert', flattenArgs);

      const targetSec = Math.min(MAX_STICKER_SOUND_SECONDS, Math.max(0.5, soundDurationSec ?? 5));
      await execFileAsync('ffmpeg', [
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

    // Animated WebP: ffmpeg 4.4 cannot decode ANIM/ANMF chunks directly.
    // Step 1: Coalesce frames preserving original alpha so we can trim transparent padding back to original aspect ratio.
    await execFileAsync('convert', [
      inputPath,
      '-coalesce',
      path.join(dir, 'raw_%04d.png'),
    ]);

    const rawFiles = (await fs.readdir(dir))
      .filter((f) => /^raw_\d+\.png$/.test(f))
      .sort()
      .map((f) => path.join(dir, f));

    if (rawFiles.length <= 1 && !hasSoundInput) {
      const singleSrc = rawFiles[0] || inputPath;
      const trimGeom = rawFiles[0] ? await detectAlphaTrimGeometry([rawFiles[0]]) : null;
      if (trimGeom) {
        await execFileAsync('convert', [singleSrc, '-crop', trimGeom, '+repage', outputPng]);
      } else {
        await execFileAsync('convert', [singleSrc, outputPng]);
      }
      return {
        buffer: await fs.readFile(outputPng),
        type: 'image',
        mimetype: 'image/png',
        hasSound: false,
      };
    }

    let canvasW = 512;
    let canvasH = 512;
    if (rawFiles[0]) {
      try {
        const { stdout } = await execFileAsync('identify', ['-format', '%w %h', rawFiles[0]]);
        const [w, h] = stdout.trim().split(/\s+/).map(Number);
        if (w > 0 && h > 0) {
          canvasW = w;
          canvasH = h;
        }
      } catch {
        // Keep 512x512 default
      }
    }

    const trimGeom = await detectAlphaTrimGeometry(rawFiles, canvasW, canvasH);

    // Step 2: Single ImageMagick pass to trim transparent borders (restoring portrait/landscape shape!) and flatten onto #0b141a
    const flattenCmdArgs = trimGeom
      ? [
          inputPath,
          '-coalesce',
          '-crop',
          trimGeom,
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
    await execFileAsync('convert', flattenCmdArgs);

    const files = (await fs.readdir(dir))
      .filter((f) => /^frame_\d+\.png$/.test(f))
      .sort();

    let delaysCs: number[] = [];
    try {
      const { stdout } = await execFileAsync('identify', ['-format', '%T\n', inputPath]);
      delaysCs = stdout
        .split(/\s+/)
        .map((s) => Number(s))
        .filter((n) => Number.isFinite(n) && n > 0);
    } catch {
      delaysCs = [];
    }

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
          'medium',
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
          'medium',
          '-pix_fmt',
          'yuv420p',
          '-movflags',
          '+faststart',
          outputMp4,
        ];

    await execFileAsync('ffmpeg', ffmpegArgs);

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
