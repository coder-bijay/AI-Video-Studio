import { describe, expect, it } from 'vitest';
import { createMediaAdapters } from '../media/factory.js';
import { encodePng } from '../media/png.js';
import { probe } from './ffmpeg.js';
import { FreeMotionAdapter, livingStillFilter } from './free-motion.js';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

describe('FreeMotionAdapter', () => {
  it('turns a still into a portrait clip of whole seconds, with no key', async () => {
    const a = new FreeMotionAdapter();
    const r = await a.animate({
      image: encodePng(90, 160, (x, y) => [(x * 2) % 255, (y * 3) % 255, 120]),
      mimeType: 'image/png',
      prompt: 'pan to the right across the village',
      durationSec: 1.4,
    });
    expect(r).toMatchObject({ mimeType: 'video/mp4', extension: 'mp4', durationSec: 2 });
    const dir = await mkdtemp(join(tmpdir(), 'uvs-free-test-'));
    try {
      const f = join(dir, 'c.mp4');
      await writeFile(f, r.video);
      const p = await probe(f);
      const v = p.streams.find((s) => s.codec_type === 'video');
      expect(v?.width).toBe(720);
      expect(v?.height).toBe(1280);
      expect(Number(p.format.duration)).toBeCloseTo(2, 0);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 60_000);

  it('follows the scene camera move and adds the living-picture touches', () => {
    const f = livingStillFilter('pan-left', 48);
    expect(f).toContain('(0.9-0.8*');
    expect(f).toMatch(/rotate=/);
    expect(f).toMatch(/eq=brightness=/);
  });

  it('is chosen with MOTION_PROVIDER=free', () => {
    expect(createMediaAdapters({ MOTION_PROVIDER: 'free' }).motion?.provider).toBe('free');
  });
});
