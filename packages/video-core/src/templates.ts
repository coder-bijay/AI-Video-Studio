/**
 * Phase 9 — render templates on plain FFmpeg (free tools only; no Remotion).
 *
 * Every filter used here exists in FFmpeg 5.1 (Debian bookworm, the worker image):
 * color, overlay, drawbox, drawtext, fade, afade, ass (libass with HarfBuzz shaping).
 *
 * Transitions are "dip" fades at the scene edges, so every scene keeps its exact duration:
 * subtitles, approvals and the duration check all stay aligned (an xfade would overlap scenes
 * and shorten the video).
 */
import { TEMPLATE_IDS, type TemplateId } from '@avs/shared-types';

export { TEMPLATE_IDS, type TemplateId };
export type TransitionKind = 'cut' | 'fade';

export interface Template {
  id: TemplateId;
  label: string;
  /** Background of scenes without an image or clip, plus a slow sliding accent band. */
  background: { base: string; band: string; bandOpacity: number };
  /**
   * The scene's headline (on-screen text): the biggest, boldest text, in the upper third.
   * fontSize is in 1080-wide design pixels; with box, borderColor is the backing box.
   */
  text: { fontSize: number; color: string; borderColor: string; box: boolean };
  lowerThird: { boxColor: string; titleColor: string; subtitleColor: string };
  transition: { kind: TransitionKind; seconds: number };
  /**
   * libass style for burned-in captions (captionsAss) (colours are &HAABBGGRR). Sizes and margins are in
   * libass script units: the frame is 288 units tall whatever the video size (10 ≈ 67 px line on 1920).
   * Captions are deliberately about half the headline's size: they support it, never compete with it.
   * borderStyle 3 = a translucent box behind each caption (readable on busy pictures).
   */
  captions: { fontSize: number; primary: string; outline: string; borderStyle: 1 | 3; marginV: number };
}

export const TEMPLATES: Record<TemplateId, Template> = {
  clean: {
    id: 'clean',
    label: 'Clean',
    background: { base: '0x111827', band: '0x4F46E5', bandOpacity: 0.35 },
    text: { fontSize: 84, color: 'white', borderColor: 'black@0.45', box: true },
    lowerThird: { boxColor: 'black@0.55', titleColor: 'white', subtitleColor: '0xC7D2FE' },
    transition: { kind: 'fade', seconds: 0.25 },
    captions: { fontSize: 10, primary: '&H00FFFFFF', outline: '&H59000000', borderStyle: 3, marginV: 56 },
  },
  bold: {
    id: 'bold',
    label: 'Bold',
    background: { base: '0x0B0B0B', band: '0xF59E0B', bandOpacity: 0.45 },
    text: { fontSize: 92, color: '0xFDE68A', borderColor: 'black@0.85', box: false },
    lowerThird: { boxColor: '0xF59E0B@0.9', titleColor: 'black', subtitleColor: '0x1F2937' },
    transition: { kind: 'cut', seconds: 0 },
    captions: { fontSize: 11, primary: '&H0000E6FF', outline: '&H00000000', borderStyle: 1, marginV: 56 },
  },
  kids: {
    id: 'kids',
    label: 'Kids',
    background: { base: '0x0EA5E9', band: '0xFDE047', bandOpacity: 0.4 },
    text: { fontSize: 88, color: 'white', borderColor: '0x1E3A8A@0.9', box: true },
    lowerThird: { boxColor: '0x1E3A8A@0.85', titleColor: 'white', subtitleColor: '0xFDE047' },
    transition: { kind: 'fade', seconds: 0.3 },
    captions: { fontSize: 10, primary: '&H00FFFFFF', outline: '&H00803A1E', borderStyle: 3, marginV: 56 },
  },
};

export const DEFAULT_TEMPLATE: TemplateId = 'clean';

export function getTemplate(id: string | null | undefined): Template {
  return TEMPLATES[(TEMPLATE_IDS as readonly string[]).includes(id ?? '') ? (id as TemplateId) : DEFAULT_TEMPLATE];
}

/**
 * Scripts carry free-text transitions from the model ("crossfade", "quick cut", "dissolve").
 * Map them onto what the renderer supports; unknown or empty → the template's default.
 */
export function normalizeTransition(raw: string | null | undefined, template: Template): TransitionKind {
  const t = (raw ?? '').toLowerCase();
  if (/\b(cut|none|hard|jump)\b/.test(t)) return 'cut';
  if (/(fade|dissolve|cross|dip|blend|wipe|slide)/.test(t)) return 'fade';
  return template.transition.kind;
}

/** Shorter than this, a fade would eat too much of the scene: cut instead. */
export const MIN_FADE_SCENE_SEC = 2.5;

/**
 * Auto mode picks each scene's transition into the next: the script's own choice when it names
 * one, else a fade; a cut when this scene or the next is too short to fade. The last scene gets
 * none (the video just ends).
 */
export function autoTransitions<T extends { durationSec: number; transition?: string | null }>(
  scenes: readonly T[],
): (T & { transition: 'fade' | 'cut' | null })[] {
  return scenes.map((s, i) => {
    const next = scenes[i + 1];
    if (!next) return { ...s, transition: null };
    if (s.durationSec < MIN_FADE_SCENE_SEC || next.durationSec < MIN_FADE_SCENE_SEC) return { ...s, transition: 'cut' as const };
    const t = (s.transition ?? '').toLowerCase();
    if (/\b(cut|none|hard|jump)\b/.test(t)) return { ...s, transition: 'cut' as const };
    return { ...s, transition: 'fade' as const };
  });
}
