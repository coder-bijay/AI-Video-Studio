import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { encodePng } from '../media/png.js';
import { probe } from './ffmpeg.js';
import { renderThumbnail, thumbnailAss, thumbnailSize } from './thumbnail.js';

describe('thumbnail layout', () => {
  it('keeps the frame shape, caps the long side at 1280 and uses even sides', () => {
    expect(thumbnailSize(1920, 1080)).toEqual({ width: 1280, height: 720 });
    expect(thumbnailSize(1080, 1920)).toEqual({ width: 720, height: 1280 });
    expect(thumbnailSize(1080, 1350)).toEqual({ width: 1024, height: 1280 });
    expect(thumbnailSize(640, 360)).toEqual({ width: 640, height: 360 });
  });

  it('sets the headline as plain text in capitals', () => {
    const ass = thumbnailAss({ width: 1280, height: 720, text: 'Why {\\b0}cats purr' });
    expect(ass).toContain('PlayResX: 1280');
    expect(ass).toMatch(/,Head,,0,0,0,,WHY B0CATS PURR$/m);
    expect(ass).not.toContain('{\\b0}');
  });
  it('draws the headline in warm yellow, or in the brand accent', () => {
    expect(thumbnailAss({ width: 720, height: 1280, text: 'x' })).toContain(
      'Style: Head,Noto Sans,61,&H0040F0FF,',
    );
    expect(thumbnailAss({ width: 720, height: 1280, text: 'x', color: '#E91E63' })).toContain(
      'Style: Head,Noto Sans,61,&H00631EE9,',
    );
  });
});

describe('renderThumbnail (real FFmpeg)', () => {
  let dir: string;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'uvs-thumb-'));
    await writeFile(
      join(dir, 'frame.png'),
      encodePng(64, 36, (x) => [x * 4, 90, 160]),
    );
  });
  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('writes a JPEG of the thumbnail size, with and without a headline', async () => {
    for (const [out, text] of [
      ['with.jpg', 'Why cats purr'],
      ['plain.jpg', ''],
    ] as const) {
      await renderThumbnail({ frame: 'frame.png', out, dir, width: 1920, height: 1080, text });
      const p = await probe(join(dir, out));
      expect(p.streams[0]).toMatchObject({ codec_name: 'mjpeg', width: 1280, height: 720 });
    }
    // The headline changes the picture.
    const a = await readFile(join(dir, 'with.jpg'));
    const b = await readFile(join(dir, 'plain.jpg'));
    expect(a.equals(b)).toBe(false);
  });
});
