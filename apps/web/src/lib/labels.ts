import type { ContentCategory, Language } from '@uvs/shared-types';

export const CATEGORY_LABELS: Record<ContentCategory, string> = {
  AUTOMOTIVE_PRODUCTS: 'Automotive & products',
  ANIMALS_NATURE: 'Animals & nature',
  CHILDRENS_EDUCATION: "Children's education",
  SCIENCE_TECHNOLOGY: 'Science & technology',
  HISTORY_CULTURE: 'History & culture',
  ENTERTAINMENT_LIFESTYLE: 'Entertainment & lifestyle',
  FICTION_STORYTELLING: 'Fiction & storytelling',
  OTHER: 'Other',
};

export const LANGUAGE_LABELS: Record<Language, string> = { en: 'English', ne: 'Nepali (नेपाली)' };

export const STATUS_LABELS: Record<string, string> = {
  DRAFT: 'Draft',
  CLASSIFYING: 'Classifying',
  NEEDS_CLARIFICATION: 'Needs clarification',
  RESEARCHING: 'Researching',
  VERIFYING: 'Verifying',
  SCRIPTING: 'Scripting',
  PRODUCING: 'Producing',
  IN_REVIEW: 'In review',
  APPROVED: 'Approved',
  PUBLISHED: 'Published',
  ARCHIVED: 'Archived',
  ACTIVE: 'Active',
};

export function formatDate(iso: string): string {
  return new Intl.DateTimeFormat('en', { dateStyle: 'medium' }).format(new Date(iso));
}
