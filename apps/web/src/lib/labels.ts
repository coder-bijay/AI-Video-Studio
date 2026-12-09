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

export const CONTENT_TYPE_LABELS: Record<string, string> = {
  FACTUAL: 'Factual',
  FICTIONAL: 'Fiction',
  MIXED: 'Story with facts',
  OPINION: 'Opinion / review',
  INSTRUCTIONAL: 'How-to',
};

export const RISK_LABELS: Record<string, string> = {
  LOW: 'Low risk',
  MEDIUM: 'Medium risk',
  HIGH: 'High risk',
  CRITICAL: 'Critical risk',
};

export const RISK_TONES: Record<string, 'neutral' | 'green' | 'amber' | 'red'> = {
  LOW: 'green',
  MEDIUM: 'amber',
  HIGH: 'red',
  CRITICAL: 'red',
};

/** "HEALTH_MEDICAL" → "Health medical". */
export const humanize = (s: string) => s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, ' ');
