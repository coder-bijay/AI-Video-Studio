import type { VideoMode } from '@uvs/shared-types';
import type { IconName } from '@/components/ui/icons';
import type { VideoBriefInput } from '@uvs/validation';

/**
 * Ready-made starting points (P24-06). Choosing one fills the form with an example the user then
 * edits: a mode, a title, a prompt and the brief fields that kind of video needs. The examples are
 * the user's to change; nothing in them is published as-is.
 */
export interface VideoTemplate {
  id: string;
  name: string;
  description: string;
  mode: VideoMode;
  title: string;
  prompt: string;
  brief: VideoBriefInput;
}

export const VIDEO_TEMPLATES: readonly VideoTemplate[] = [
  {
    id: 'how-to',
    name: 'How-to in steps',
    description: 'A clear routine, one scene per step.',
    mode: 'BRIEF',
    title: 'Three-minute desk stretch',
    prompt: 'A gentle stretch routine for people who sit all day.',
    brief: {
      durationSec: 40,
      steps: ['Slow neck rolls', 'Shoulder shrugs', 'Seated twist to each side', 'Forward fold'],
      cta: 'Save this for your next break',
    },
  },
  {
    id: 'top-five',
    name: 'Top 5 list',
    description: 'Five items, one scene each, with a hook and a call to action.',
    mode: 'BRIEF',
    title: 'Five habits of calm people',
    prompt:
      'Content only: five calm habits - pause before replying, walk daily, single-task, sleep on a schedule, write things down.',
    brief: { durationSec: 40, cta: 'Follow for more calm habits' },
  },
  {
    id: 'explainer',
    name: 'Quick explainer',
    description: 'A little knowledge, explained simply. Facts are checked before the script.',
    mode: 'BRIEF',
    title: 'Why the sky turns orange',
    prompt:
      'A little knowledge: at sunset light travels through more air, so blue light scatters away and reds and oranges are left.',
    brief: { durationSec: 30 },
  },
  {
    id: 'bedtime-story',
    name: 'Bedtime story',
    description: 'One idea, expanded into a short original story.',
    mode: 'IDEA',
    title: 'The lighthouse cat',
    prompt: 'A cozy story about a cat who keeps a lighthouse lamp burning',
    brief: { music: 'CALM' },
  },
  {
    id: 'kids-song',
    name: 'Kids sing-along',
    description: 'A rhyme with an original mascot, playful music and big captions.',
    mode: 'KIDS_RHYME',
    title: 'Brush your teeth song',
    prompt: 'A sing-along rhyme for toddlers about brushing teeth',
    brief: {
      character: {
        name: 'Pip the Penguin',
        description: 'a small round penguin with a blue toothbrush',
      },
    },
  },
  {
    id: 'announcement',
    name: 'Announcement',
    description: 'Your words exactly as written, with music and captions.',
    mode: 'EXACT_BRIEF',
    title: 'Shop opening notice',
    prompt: 'Our announcement',
    brief: {
      script:
        'We are opening our new bakery on Saturday.\n\nFresh bread from seven in the morning.\n\nCome say hello and taste something warm.',
    },
  },
  {
    id: 'product-launch',
    name: 'Product launch',
    description: 'Name, highlights, price and a link. Highlights are checked before they are said.',
    mode: 'PRODUCT',
    title: 'Trail X walkaround',
    prompt: 'Launch video for our adventure bike',
    brief: {
      durationSec: 30,
      product: {
        name: 'Trail X',
        brand: 'Ridgeway',
        highlights: ['Adjustable seat height', 'Tubeless spoked wheels', 'Two riding modes'],
        price: '',
        ctaUrl: null,
      },
      cta: 'Book a test ride this weekend',
    },
  },
  {
    id: 'photo-memories',
    name: 'Photo memories',
    description: 'Your photos and clips in order, with music. Add your media below.',
    mode: 'FOOTAGE',
    title: 'Our weekend in pictures',
    prompt: 'Turn my photos into a short memory video',
    brief: { music: 'CALM' },
  },
];

/** Picture and colours for each template card; unknown ids fall back to their mode's look. */
export const TEMPLATE_ART: Partial<Record<string, { icon: IconName; from: string; to: string }>> = {
  'how-to': { icon: 'steps', from: '#38bdf8', to: '#2563eb' },
  'top-five': { icon: 'trophy', from: '#fbbf24', to: '#d97706' },
  explainer: { icon: 'bulb', from: '#a3e635', to: '#15803d' },
  'bedtime-story': { icon: 'moon', from: '#818cf8', to: '#312e81' },
  'kids-song': { icon: 'music', from: '#fcd34d', to: '#f97316' },
  announcement: { icon: 'megaphone', from: '#94a3b8', to: '#334155' },
  'product-launch': { icon: 'rocket', from: '#fb7185', to: '#be123c' },
  'photo-memories': { icon: 'camera', from: '#2dd4bf', to: '#0e7490' },
};
