/**
 * Plain-language names for the status codes the API returns. The codes stay the source of truth
 * (tone, logic); only what a person reads changes. Unknown ALL_CAPS codes become sentence case.
 */
const LABELS: Record<string, string> = {
  // claims
  VERIFIED: 'Verified',
  PARTIALLY_VERIFIED: 'Partly backed',
  UNVERIFIED: 'Needs a source',
  CONTRADICTED: 'Contradicted',
  OUTDATED: 'Out of date',
  NEEDS_HUMAN_REVIEW: 'Needs your review',
  NOT_APPLICABLE: 'No check needed',
  MANDATORY: 'Must check',
  SUPPORTS: 'Supports',
  CONTRADICTS: 'Contradicts',
  // content types
  FACTUAL: 'Facts',
  FICTIONAL: 'Story',
  MIXED: 'Facts + story',
  OPINION: 'Opinion',
  INSTRUCTIONAL: 'How-to',
  // risk
  HIGH: 'High risk',
  MEDIUM: 'Medium risk',
  LOW: 'Low risk',
  // scenes
  TEMPLATE_MOTION: 'Animated text',
  USER_ASSET: 'Your photo/clip',
  STOCK_ASSET: 'Stock image',
  AI_IMAGE: 'AI image',
  AI_ANIMATION: 'AI animation',
  // jobs and renders
  QUEUED: 'Waiting',
  RUNNING: 'Working…',
  COMPLETED: 'Done',
  FAILED: 'Failed',
  CANCELLED: 'Cancelled',
  PENDING: 'Waiting',
  RENDERING: 'Rendering…',
  GENERATING_ASSETS: 'Preparing…',
  VALIDATING: 'Checking…',
  UPLOADING: 'Uploading…',
  READY: 'Ready',
  AWAITING_REVIEW: 'Needs your review',
  // gate and approvals
  OPEN: 'Ready',
  BLOCKED: 'Not ready yet',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  // integrations
  CONFIGURED: 'Available',
  NOT_CONFIGURED: 'Not set up',
  CONNECTED: 'Connected',
  REVOKED: 'Disconnected',
  EXPIRED: 'Expired',
};

export function humanize(code: string): string {
  const key = code.trim().replaceAll(' ', '_');
  if (LABELS[key]) return LABELS[key];
  if (/^[A-Z0-9_ ]+$/.test(code) && /[A-Z]/.test(code)) {
    const words = code.toLowerCase().replaceAll('_', ' ');
    return words.charAt(0).toUpperCase() + words.slice(1);
  }
  return code;
}
