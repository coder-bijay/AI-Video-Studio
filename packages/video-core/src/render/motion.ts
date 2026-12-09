export type MotionPreset = 'zoom-in' | 'zoom-out' | 'pan-left' | 'pan-right' | 'still';

/** Read a camera move from the script's free-text motion prompt. */
export function motionFor(prompt: string): MotionPreset {
  const p = prompt.toLowerCase();
  if (/\b(static|still|no motion|hold)\b/.test(p)) return 'still';
  if (/zoom(ing)?\s*out|pull(s|ing)?\s*back|widen/.test(p)) return 'zoom-out';
  if (/pan(s|ning)?\s*(to the\s*)?left/.test(p)) return 'pan-left';
  if (/pan(s|ning)?\s*(to the\s*)?right|track(s|ing)?\s*(sideways|across)/.test(p))
    return 'pan-right';
  return 'zoom-in';
}

const even = (n: number) => Math.round(n / 2) * 2;

/**
 * Ken Burns move over a still, as an FFmpeg filter chain. The image is first scaled to cover a
 * frame 1.5× the output (so zooming never shows soft edges or borders), then zoompan renders
 * exactly `frames` frames at the output size.
 */
export function kenBurnsFilter(
  preset: MotionPreset,
  width: number,
  height: number,
  fps: number,
  frames: number,
): string {
  const W = even(width * 1.5);
  const H = even(height * 1.5);
  const t = `(on/${String(Math.max(1, frames - 1))})`;
  const center = { x: '(iw-iw/zoom)/2', y: '(ih-ih/zoom)/2' };
  const m = {
    'zoom-in': { z: `1+0.12*${t}`, ...center },
    'zoom-out': { z: `1.12-0.12*${t}`, ...center },
    'pan-right': { z: '1.12', x: `(iw-iw/zoom)*${t}`, y: center.y },
    'pan-left': { z: '1.12', x: `(iw-iw/zoom)*(1-${t})`, y: center.y },
    still: { z: '1', ...center },
  }[preset];
  return [
    `scale=${String(W)}:${String(H)}:force_original_aspect_ratio=increase`,
    `crop=${String(W)}:${String(H)}`,
    'setsar=1',
    `zoompan=z='${m.z}':x='${m.x}':y='${m.y}':d=${String(frames)}:s=${String(width)}x${String(height)}:fps=${String(fps)}`,
    'format=yuv420p',
  ].join(',');
}
