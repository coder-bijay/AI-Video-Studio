import type { VideoMode } from '@uvs/shared-types';
import type { MusicMood } from '@uvs/validation';
import type { IconName } from '@/components/ui/icons';

export const MODE_INFO: Record<
  VideoMode,
  { label: string; hint: string; needs: string | null; icon: IconName; from: string; to: string }
> = {
  IDEA: {
    label: 'Just an idea',
    hint: 'One line is enough. The studio writes the script, picks visuals, voice, music and effects.',
    needs: null,
    icon: 'sparkles',
    from: '#a78bfa',
    to: '#6d28d9',
  },
  BRIEF: {
    label: 'My brief',
    hint: 'Your content, steps and assets lead; the studio fills the gaps and suggests what is missing.',
    needs: null,
    icon: 'clipboard',
    from: '#60a5fa',
    to: '#2563eb',
  },
  FOOTAGE: {
    label: 'My photos or clips',
    hint: 'Turn your images and footage into a video with transitions, motion, shades and a script.',
    needs: 'At least one image or clip',
    icon: 'photos',
    from: '#2dd4bf',
    to: '#0e7490',
  },
  KIDS_RHYME: {
    label: 'Kids rhyme',
    hint: 'An original sing-along with a friendly mascot, bright visuals and playful music.',
    needs: null,
    icon: 'music',
    from: '#fcd34d',
    to: '#f97316',
  },
  EXACT_BRIEF: {
    label: 'Follow my script exactly',
    hint: 'Every word you write is kept, in order. Nothing is added to the narration.',
    needs: 'Your script',
    icon: 'quote',
    from: '#94a3b8',
    to: '#334155',
  },
  PRODUCT: {
    label: 'Product video',
    hint: 'A bike, a car, an app… Features you give, a matching voice and music, and a clear CTA.',
    needs: 'Product details',
    icon: 'box',
    from: '#fb7185',
    to: '#be123c',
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
  NURSERY: 'Nursery (ukulele and claps)',
};
