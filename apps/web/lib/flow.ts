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
/** The one thing to do next for a video at this stage, and the workspace step that does it. */
const NEXT: Record<string, { cta: string; step: string }> = {
  DRAFT: { cta: 'Open', step: 'idea' },
  CLASSIFIED: { cta: 'Check the facts', step: 'facts' },
  RESEARCHING: { cta: 'See research', step: 'facts' },
  VERIFYING: { cta: 'Review facts', step: 'facts' },
  READY_FOR_SCRIPT: { cta: 'Write the script', step: 'script' },
  SCRIPTED: { cta: 'Make the video', step: 'voice' },
  PRODUCING: { cta: 'See progress', step: 'video' },
  IN_REVIEW: { cta: 'Review the video', step: 'video' },
  APPROVED: { cta: 'Export or post', step: 'export' },
  PUBLISHED: { cta: 'View posts', step: 'post' },
};
export const nextAction = (status: string) => NEXT[status] ?? { cta: 'Open', step: '' };
export const contentHref = (id: string, status: string) => {
  const step = nextAction(status).step;
  return `/content/${id}${step ? `?step=${step}` : ''}`;
};

export const stage = (status: string) => STAGE[status] ?? { label: status.replaceAll('_', ' ').toLowerCase(), tone: 'gray' as const };

/** Video lengths offered when creating or re-creating (seconds). */
export const DURATIONS = [15, 30, 45, 60, 90] as const;

export const fmtSeconds = (s: number | null | undefined) => (s == null ? '—' : s >= 60 ? `${Math.floor(s / 60)}m ${Math.round(s % 60)}s` : `${Math.round(s)}s`);
