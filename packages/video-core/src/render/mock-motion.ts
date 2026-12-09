import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { MotionAdapter } from '../media/types.js';
import { ffmpeg } from './ffmpeg.js';

/**
 * Stand-in for an image-to-video model: a short clip with a slow rotate-and-zoom over the still,
 * made locally with FFmpeg. Lets the AI-animation path run end to end without a provider.
 */
export class FfmpegMockMotionAdapter implements MotionAdapter {
  readonly provider = 'mock';
  readonly model = 'mock-motion-1';

  async animate(
    input: { image: Uint8Array; mimeType: string; prompt: string; durationSec: number },
    signal?: AbortSignal,
  ) {
    const dir = await mkdtemp(join(tmpdir(), 'uvs-motion-'));
    try {
      const src = join(dir, `${randomUUID()}.img`);
      const out = join(dir, 'clip.mp4');
      await writeFile(src, input.image);
      const d = Math.min(8, Math.max(2, input.durationSec));
      const frames = Math.round(d * 24);
      await ffmpeg(
        [
          '-i',
          src,
          '-vf',
          `scale=720:1280:force_original_aspect_ratio=increase,crop=720:1280,setsar=1,zoompan=z='1.05+0.1*on/${String(frames)}':x='(iw-iw/zoom)/2+sin(on/12)*12':y='(ih-ih/zoom)/2+cos(on/15)*10':d=${String(frames)}:s=720x1280:fps=24,rotate='0.02*sin(2*PI*t/${String(d)})':fillcolor=black,format=yuv420p`,
          '-frames:v',
          String(frames),
          '-c:v',
          'libx264',
          '-preset',
          'veryfast',
          '-crf',
          '22',
          '-an',
          out,
        ],
        { signal },
      );
      return {
        video: new Uint8Array(await readFile(out)),
        mimeType: 'video/mp4',
        extension: 'mp4',
        durationSec: d,
      };
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
}
