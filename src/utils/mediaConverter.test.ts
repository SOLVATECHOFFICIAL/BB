import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  MAX_STATUS_VOICE_DURATION_SEC,
  convertAudioForStatusVoiceNote,
  convertImageToFullSticker,
  convertStickerToMedia,
  convertVideoToAnimatedSticker,
  detectImageMagickFlavor,
  getFfmpegBinary,
  getFfprobeBinary,
  repackStickerWebp,
} from '../../server/mediaConverter.ts';
import { isSupportedStickerAudioBuffer } from './stickers.ts';

const execFileAsync = promisify(execFile);

test('detectImageMagickFlavor handles IM7 (magick), IM6 (convert), and missing ImageMagick', async () => {
  const im7 = await detectImageMagickFlavor(async (cmd) => {
    if (cmd === 'magick') return { stdout: 'Version: ImageMagick 7.1', stderr: '' };
    throw new Error('ENOENT');
  });
  assert.deepEqual(im7, {
    convertCmd: 'magick',
    convertPrefixArgs: [],
    identifyCmd: 'magick',
    identifyPrefixArgs: ['identify'],
  });

  const im6 = await detectImageMagickFlavor(async (cmd) => {
    if (cmd === 'convert') return { stdout: 'Version: ImageMagick 6.9', stderr: '' };
    throw new Error('ENOENT');
  });
  assert.deepEqual(im6, {
    convertCmd: 'convert',
    convertPrefixArgs: [],
    identifyCmd: 'identify',
    identifyPrefixArgs: [],
  });

  const none = await detectImageMagickFlavor(async () => {
    const err = new Error('spawn ENOENT') as NodeJS.ErrnoException;
    err.code = 'ENOENT';
    throw err;
  });
  assert.equal(none, null);
});

test('all photo, silent video, sound video (including 32s -> <=30s), repack, and anti-sticker flows work with EMPTY PATH', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'phantom-empty-path-'));
  const origPath = process.env.PATH;

  try {
    const ffmpegBin = await getFfmpegBinary();
    const ffprobeBin = await getFfprobeBinary();
    assert.ok(ffmpegBin.includes('ffmpeg-static'), `Expected bundled ffmpeg-static, got: ${ffmpegBin}`);
    assert.ok(ffprobeBin.includes('ffprobe-static'), `Expected bundled ffprobe-static, got: ${ffprobeBin}`);

    const pngPath = path.join(tmpDir, 'src.png');
    await execFileAsync(ffmpegBin, [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'color=c=purple:s=300x200:d=1',
      '-frames:v',
      '1',
      pngPath,
    ]);

    // 1. Silent short video (no audio)
    const silentMp4Path = path.join(tmpDir, 'silent.mp4');
    await execFileAsync(ffmpegBin, [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'testsrc=duration=1.5:size=200x200:rate=8',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      silentMp4Path,
    ]);

    // 2. Short video WITH sound
    const soundMp4Path = path.join(tmpDir, 'sound.mp4');
    await execFileAsync(ffmpegBin, [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'testsrc=duration=1.5:size=200x200:rate=8',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=1.5',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-shortest',
      soundMp4Path,
    ]);

    // 3. 32-second video WITH sound (verifies <=10s animation + <=30s Ogg Opus sound cap)
    const longMp4Path = path.join(tmpDir, 'long32.mp4');
    await execFileAsync(ffmpegBin, [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'color=c=black:s=160x160:d=32:r=4',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=330:duration=32',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      '32k',
      '-shortest',
      longMp4Path,
    ]);

    // Wipe PATH completely — zero system ffmpeg, ffprobe, convert, identify, or magick!
    process.env.PATH = '';

    // Static photo -> WebP -> PNG
    const staticWebp = await convertImageToFullSticker(await fs.readFile(pngPath), 'png');
    assert.equal(staticWebp.toString('latin1', 8, 12), 'WEBP');
    const staticPng = await convertStickerToMedia(staticWebp, false);
    assert.equal(staticPng.type, 'image');
    assert.equal(staticPng.mimetype, 'image/png');
    assert.equal(staticPng.buffer.subarray(0, 4).toString('hex'), '89504e47');

    // Silent video -> animated WebP -> MP4
    const silentAnim = await convertVideoToAnimatedSticker(await fs.readFile(silentMp4Path), 'mp4');
    assert.equal(silentAnim.webp.toString('latin1', 8, 12), 'WEBP');
    assert.ok(silentAnim.webp.includes(Buffer.from('ANIM')));
    assert.equal(silentAnim.soundOgg, undefined);
    const silentBackToMp4 = await convertStickerToMedia(silentAnim.webp, true);
    assert.equal(silentBackToMp4.type, 'video');
    assert.equal(silentBackToMp4.hasSound, false);
    assert.equal(silentBackToMp4.buffer.toString('latin1', 4, 8), 'ftyp');

    // Short video WITH sound -> animated WebP + Ogg Opus -> MP4 with audio
    const soundAnim = await convertVideoToAnimatedSticker(await fs.readFile(soundMp4Path), 'mp4');
    assert.equal(soundAnim.webp.toString('latin1', 8, 12), 'WEBP');
    assert.ok(soundAnim.soundOgg && soundAnim.soundOgg.byteLength > 0);
    assert.equal(isSupportedStickerAudioBuffer(soundAnim.soundOgg).supported, true);

    const animSoundMp4 = await convertStickerToMedia(soundAnim.webp, true, soundAnim.soundOgg);
    assert.equal(animSoundMp4.type, 'video');
    assert.equal(animSoundMp4.hasSound, true);
    assert.equal(animSoundMp4.buffer.toString('latin1', 4, 8), 'ftyp');
    const outAnimSoundPath = path.join(tmpDir, 'out_anim_sound.mp4');
    await fs.writeFile(outAnimSoundPath, animSoundMp4.buffer);
    const { stdout: animAudioStreams } = await execFileAsync(ffprobeBin, [
      '-v',
      'error',
      '-select_streams',
      'a',
      '-show_entries',
      'stream=codec_name',
      '-of',
      'csv=p=0',
      outAnimSoundPath,
    ]);
    assert.equal(animAudioStreams.trim(), 'aac');

    // Static sticker WITH sound -> MP4 with AAC audio
    const staticSoundMp4 = await convertStickerToMedia(staticWebp, false, soundAnim.soundOgg);
    assert.equal(staticSoundMp4.type, 'video');
    assert.equal(staticSoundMp4.hasSound, true);
    assert.equal(staticSoundMp4.buffer.toString('latin1', 4, 8), 'ftyp');

    // 32-second video WITH sound -> <=10s WebP + <=30s Ogg Opus (strict Baileys check!)
    const longAnim = await convertVideoToAnimatedSticker(await fs.readFile(longMp4Path), 'mp4');
    assert.equal(longAnim.webp.toString('latin1', 8, 12), 'WEBP');
    assert.ok(longAnim.soundOgg && longAnim.soundOgg.byteLength > 0);
    assert.ok(longAnim.soundOgg.byteLength <= 1_000_000);
    const longSoundPath = path.join(tmpDir, 'long_sound.ogg');
    await fs.writeFile(longSoundPath, longAnim.soundOgg);
    const { stdout: longSoundDurRaw } = await execFileAsync(ffprobeBin, [
      '-v',
      'error',
      '-show_entries',
      'format=duration',
      '-of',
      'default=noprint_wrappers=1:nokey=1',
      longSoundPath,
    ]);
    const longSoundDur = Number(longSoundDurRaw.trim());
    assert.ok(longSoundDur > 28 && longSoundDur <= 30.0, `Expected 28..30s Opus sound, got ${longSoundDur}s`);

    // Repack static & animated stickers with EMPTY PATH
    const repackedStatic = await repackStickerWebp(staticWebp, false);
    assert.equal(repackedStatic.toString('latin1', 8, 12), 'WEBP');
    const repackedAnim = await repackStickerWebp(soundAnim.webp, true);
    assert.equal(repackedAnim.toString('latin1', 8, 12), 'WEBP');
  } finally {
    process.env.PATH = origPath;
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('convertAudioForStatusVoiceNote wraps MP3 and WAV into <=90s PTT Ogg Opus with 64-bar waveform', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'phantom-voice-status-'));
  try {
    const ffmpegBin = await getFfmpegBinary();
    const ffprobeBin = await getFfprobeBinary();

    const shortMp3 = path.join(tmpDir, 'short.mp3');
    await execFileAsync(ffmpegBin, [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=2',
      '-c:a',
      'libmp3lame',
      '-b:a',
      '128k',
      shortMp3,
    ]);
    const shortRes = await convertAudioForStatusVoiceNote(await fs.readFile(shortMp3), 'mp3');
    assert.equal(shortRes.mimetype, 'audio/ogg; codecs=opus');
    assert.equal(shortRes.trimmed, false);
    assert.equal(shortRes.buffer.subarray(0, 4).toString('ascii'), 'OggS');
    assert.equal(shortRes.waveform.length, 64);
    assert.ok(shortRes.waveform.every((v) => v >= 0 && v <= 100));
    assert.ok(shortRes.seconds >= 1 && shortRes.seconds <= 3);

    const shortWav = path.join(tmpDir, 'sample.wav');
    await execFileAsync(ffmpegBin, [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=520:duration=2',
      shortWav,
    ]);
    const wavRes = await convertAudioForStatusVoiceNote(await fs.readFile(shortWav), 'wav');
    assert.equal(wavRes.mimetype, 'audio/ogg; codecs=opus');
    assert.equal(wavRes.trimmed, false);
    assert.equal(wavRes.buffer.subarray(0, 4).toString('ascii'), 'OggS');

    const longMp3 = path.join(tmpDir, 'long95.mp3');
    await execFileAsync(ffmpegBin, [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=330:duration=95',
      '-c:a',
      'libmp3lame',
      '-b:a',
      '64k',
      longMp3,
    ]);
    const longRes = await convertAudioForStatusVoiceNote(await fs.readFile(longMp3), 'audio');
    assert.equal(longRes.mimetype, 'audio/ogg; codecs=opus');
    assert.equal(longRes.trimmed, true);
    assert.equal(longRes.buffer.subarray(0, 4).toString('ascii'), 'OggS');
    assert.equal(longRes.waveform.length, 64);
    assert.ok(longRes.seconds <= MAX_STATUS_VOICE_DURATION_SEC);

    const outPath = path.join(tmpDir, 'long_out.ogg');
    await fs.writeFile(outPath, longRes.buffer);
    const { stdout: durRaw } = await execFileAsync(ffprobeBin, [
      '-v',
      'error',
      '-show_entries',
      'format=duration',
      '-of',
      'default=noprint_wrappers=1:nokey=1',
      outPath,
    ]);
    const dur = Number(durRaw.trim());
    assert.ok(dur > 88 && dur <= 90.0, `Expected 88..90s Ogg Opus voice note, got ${dur}s`);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

