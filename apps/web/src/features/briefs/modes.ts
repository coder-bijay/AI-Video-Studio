import type { VideoMode } from '@uvs/shared-types';
import type { MusicMood } from '@uvs/validation';

export const MODE_INFO: Record<VideoMode, { label: string; hint: string; needs: string | null }> = {
  IDEA: {
    label: 'Just an idea',
    hint: 'One line is enough. The studio writes the script, picks visuals, voice, music and effects.',
    needs: null,
  },
  BRIEF: {
    label: 'My brief',
    hint: 'Your content, steps and assets lead; the studio fills the gaps and suggests what is missing.',
    needs: null,
  },
  FOOTAGE: {
    label: 'My photos or clips',
    hint: 'Turn your images and footage into a video with transitions, motion, shades and a script.',
    needs: 'At least one image or clip',
  },
  KIDS_RHYME: {
    label: 'Kids rhyme',
    hint: 'An original sing-along with a friendly mascot, bright visuals and playful music.',
    needs: null,
  },
  EXACT_BRIEF: {
    label: 'Follow my script exactly',
    hint: 'Every word you write is kept, in order. Nothing is added to the narration.',
    needs: 'Your script',
  },
  PRODUCT: {
    label: 'Product video',
    hint: 'A bike, a car, an app… Features you give, a matching voice and music, and a clear CTA.',
    needs: 'Product details',
  },
};

export const MUSIC_LABELS: Record<MusicMood, string> = {
  AUTO: 'Pick for me',
  NONE: 'No music',
  CALM: 'Calm',
  UPBEAT: 'Upbeat',
  PLAYFUL: 'Playful',
  EPIC: 'Epic',
  CORPORATE: 'Corporate',
};
