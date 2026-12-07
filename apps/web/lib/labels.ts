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

/** Markdown a pasted script often carries: links, images, bold, headings, table pipes. */
const plain = (line: string) =>
  line
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/[*_`#|>]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * A heading-sized name for a video: the first readable line of the text, cut at a word near
 * `max` chars. A pasted script can be thousands of characters; it must never become the heading.
 */
export function shortTitle(text: string, max = 70): string {
  const lines = text.split(/\r?\n/).map(plain).filter(Boolean);
  // A pasted script usually names its own title ("Video title: …"); prefer that.
  const named = /\b(?:video )?title:\s*(.+?)(?:\s+(?:learning|description|hashtags)\b.*)?$/i.exec(lines.join(' '));
  const line = (named?.[1] ?? lines[0] ?? '').trim();
  if (!line) return 'New video';
  if (line.length <= max) return line;
  const cut = line.slice(0, max);
  const space = cut.lastIndexOf(' ');
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,.;:–-]+$/, '')}…`;
}
