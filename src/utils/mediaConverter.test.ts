import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  convertImageToFullSticker,
  convertStickerToMedia,
  convertVideoToAnimatedSticker,
  detectImageMagickFlavor,
  repackStickerWebp,
} from '../../server/mediaConverter.ts';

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

test('stickers and anti-stickers work with zero ImageMagick binaries on PATH', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'phantom-no-im-'));
  try {
    // Create a clean fake bin dir containing only ffmpeg, ffprobe, and node (NO convert/identify/magick)
    const cleanBin = path.join(tmpDir, 'bin');
    await fs.mkdir(cleanBin, { recursive: true });
    for (const tool of ['ffmpeg', 'ffprobe']) {
      const { stdout } = await execFileAsync('which', [tool]);
      await fs.symlink(stdout.trim(), path.join(cleanBin, tool));
    }

    const pngPath = path.join(tmpDir, 'src.png');
    await execFileAsync('ffmpeg', [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'color=c=purple:s=300x200:d=1',
      '-frames:v',
      '1',
      pngPath,
    ]);
    const mp4Path = path.join(tmpDir, 'src.mp4');
    await execFileAsync('ffmpeg', [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'testsrc=duration=1.0:size=200x200:rate=8',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=1.0',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-shortest',
      mp4Path,
    ]);

    const origPath = process.env.PATH;
    process.env.PATH = cleanBin;
    try {
      const pngBuf = await fs.readFile(pngPath);
      const staticWebp = await convertImageToFullSticker(pngBuf, 'png');
      assert.equal(staticWebp.toString('latin1', 8, 12), 'WEBP');

      const staticPng = await convertStickerToMedia(staticWebp, false);
      assert.equal(staticPng.type, 'image');
      assert.equal(staticPng.mimetype, 'image/png');
      assert.equal(staticPng.buffer.subarray(0, 4).toString('hex'), '89504e47');

      const anim = await convertVideoToAnimatedSticker(await fs.readFile(mp4Path), 'mp4');
      assert.equal(anim.webp.toString('latin1', 8, 12), 'WEBP');
      assert.ok(anim.soundOgg && anim.soundOgg.byteLength > 0, 'Expected Ogg Opus sound track');

      // Animated sticker WITHOUT sound -> MP4
      const animMp4 = await convertStickerToMedia(anim.webp, true);
      assert.equal(animMp4.type, 'video');
      assert.equal(animMp4.mimetype, 'video/mp4');
      assert.equal(animMp4.hasSound, false);
      assert.equal(animMp4.buffer.toString('latin1', 4, 8), 'ftyp');

      // Static sticker WITH sound -> MP4 with audio
      const staticSoundMp4 = await convertStickerToMedia(staticWebp, false, anim.soundOgg);
      assert.equal(staticSoundMp4.type, 'video');
      assert.equal(staticSoundMp4.hasSound, true);
      assert.equal(staticSoundMp4.buffer.toString('latin1', 4, 8), 'ftyp');

      // Animated sticker WITH sound -> MP4 with audio
      const animSoundMp4 = await convertStickerToMedia(anim.webp, true, anim.soundOgg);
      assert.equal(animSoundMp4.type, 'video');
      assert.equal(animSoundMp4.hasSound, true);
      assert.equal(animSoundMp4.buffer.toString('latin1', 4, 8), 'ftyp');

      // Repack static and animated sticker with zero ImageMagick
      const repackedStatic = await repackStickerWebp(staticWebp, false);
      assert.equal(repackedStatic.toString('latin1', 8, 12), 'WEBP');

      const repackedAnim = await repackStickerWebp(anim.webp, true);
      assert.equal(repackedAnim.toString('latin1', 8, 12), 'WEBP');
    } finally {
      process.env.PATH = origPath;
    }
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
