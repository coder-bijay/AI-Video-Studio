/** Plain-language names for where a video is in the flow (ContentItem.status). */
export const STAGE: Record<string, { label: string; tone: 'gray' | 'blue' | 'amber' | 'green' | 'red' }> = {
  DRAFT: { label: 'Understanding idea', tone: 'gray' },
  CLASSIFIED: { label: 'Idea ready', tone: 'blue' },
  RESEARCHING: { label: 'Researching', tone: 'amber' },
  VERIFYING: { label: 'Fact-checking', tone: 'amber' },
  READY_FOR_SCRIPT: { label: 'Ready for script', tone: 'blue' },
  SCRIPTED: { label: 'Script ready', tone: 'blue' },
  PRODUCING: { label: 'Making video', tone: 'amber' },
  IN_REVIEW: { label: 'Needs your review', tone: 'amber' },
  APPROVED: { label: 'Ready to export', tone: 'green' },
  PUBLISHED: { label: 'Published', tone: 'green' },
};
export const stage = (status: string) => STAGE[status] ?? { label: status.replaceAll('_', ' ').toLowerCase(), tone: 'gray' as const };

/** Video lengths offered when creating or re-creating (seconds). */
export const DURATIONS = [15, 30, 45, 60, 90] as const;

export const fmtSeconds = (s: number | null | undefined) => (s == null ? '—' : s >= 60 ? `${Math.floor(s / 60)}m ${Math.round(s % 60)}s` : `${Math.round(s)}s`);
