export type Transition = 'CUT' | 'FADE' | 'SLIDE' | 'ZOOM' | 'NONE';

/** Seconds each transition overlaps the two scenes it joins. */
export const TRANSITION_SECONDS: Record<Transition, number> = {
  CUT: 0,
  NONE: 0,
  FADE: 0.5,
  SLIDE: 0.4,
  ZOOM: 0.5,
};
export const XFADE: Record<Transition, string | null> = {
  CUT: null,
  NONE: null,
  FADE: 'fade',
  SLIDE: 'slideleft',
  ZOOM: 'zoomin',
};

export interface TimelineSceneInput {
  /** Planned length from the script. */
  durationSec: number;
  /** Narration length; the scene is stretched so narration is never cut. */
  voiceDurationSec: number | null;
  /** Transition into this scene (ignored for the first). */
  transition: Transition;
}

export interface TimelineScene {
  index: number;
  start: number;
  duration: number;
  /** Exact length in frames; `duration` is this divided by the frame rate, rounded for display. */
  frames: number;
  transitionIn: { type: Transition; duration: number };
  /** When this scene's narration starts, after the transition into it has finished. */
  narrationStart: number;
}

export interface Timeline {
  scenes: TimelineScene[];
  total: number;
  fps: number;
}

/** Breathing room after narration before the next transition begins. */
export const NARRATION_TAIL_SEC = 0.35;
const r3 = (n: number) => Math.round(n * 1000) / 1000;

/**
 * Scene starts, lengths and narration offsets. Transitions overlap neighbouring scenes, so each
 * scene is long enough for its incoming transition, its narration, a short pause and the outgoing
 * transition. Lengths are whole frames so audio and video stay in sync.
 */
export function planTimeline(input: TimelineSceneInput[], fps: number): Timeline {
  const tIn = input.map((s, i) => (i === 0 ? 0 : TRANSITION_SECONDS[s.transition]));
  const out: TimelineScene[] = [];
  let cursor = 0;
  for (const [i, s] of input.entries()) {
    const tOut = tIn[i + 1] ?? 0;
    const need =
      (tIn[i] ?? 0) +
      (s.voiceDurationSec ?? 0) +
      (s.voiceDurationSec ? NARRATION_TAIL_SEC : 0) +
      tOut;
    const frameCount = Math.ceil(
      Math.max(s.durationSec, need, (tIn[i] ?? 0) + tOut + 0.5) * fps - 1e-9,
    );
    const duration = frameCount / fps;
    const start = i === 0 ? 0 : cursor - (tIn[i] ?? 0);
    out.push({
      index: i,
      start: r3(start),
      duration: r3(duration),
      frames: frameCount,
      transitionIn: { type: i === 0 ? 'CUT' : s.transition, duration: tIn[i] ?? 0 },
      narrationStart: r3(start + (tIn[i] ?? 0)),
    });
    cursor = start + duration;
  }
  return { scenes: out, total: r3(cursor), fps };
}
