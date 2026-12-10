import type { ContentCategory } from '@uvs/shared-types';
import type { IconName } from '@/components/ui/icons';

/** Icon and colour pair for each category: used on the picker tiles and the project preview. */
export const CATEGORY_ART: Record<ContentCategory, { icon: IconName; from: string; to: string }> = {
  AUTOMOTIVE_PRODUCTS: { icon: 'car', from: '#ff7a45', to: '#e0245e' },
  ANIMALS_NATURE: { icon: 'leaf', from: '#34d399', to: '#0f766e' },
  CHILDRENS_EDUCATION: { icon: 'blocks', from: '#ffc53d', to: '#ff6b6b' },
  SCIENCE_TECHNOLOGY: { icon: 'atom', from: '#38bdf8', to: '#4f46e5' },
  HISTORY_CULTURE: { icon: 'columns', from: '#d9a066', to: '#8c4a2f' },
  ENTERTAINMENT_LIFESTYLE: { icon: 'ticket', from: '#f472b6', to: '#9333ea' },
  FICTION_STORYTELLING: { icon: 'book', from: '#818cf8', to: '#312e81' },
  OTHER: { icon: 'sparkles', from: '#94a3b8', to: '#475569' },
};

export const gradient = (a: { from: string; to: string }) =>
  `linear-gradient(135deg, ${a.from}, ${a.to})`;
