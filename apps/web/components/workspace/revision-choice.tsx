'use client';
import { Button, Dialog } from '@/components/ui';
import type { Video } from './types';

export type RenderTarget = 'same' | 'new';

const BUSY = new Set(['QUEUED', 'GENERATING_ASSETS', 'RENDERING', 'VALIDATING']);

/**
 * Why a revision cannot be rendered again in place (same rule as the API), or null when it can:
 * approved or posted revisions stay exactly as they are; a running render must finish first.
 */
export function sameBlockedReason(v: Pick<Video, 'revision' | 'renderStatus' | 'approvals' | '_count'>): string | null {
  if (v.approvals.some((a) => a.revision === v.revision && a.decision === 'APPROVED'))
    return `Revision ${v.revision} is approved, so it stays exactly as approved.`;
  if ((v._count?.publishJobs ?? 0) > 0) return `Revision ${v.revision} was posted, so it stays as posted.`;
  if (BUSY.has(v.renderStatus)) return `Revision ${v.revision} is still rendering.`;
  return null;
}

/** Asks whether changes replace the current revision or become a new one. */
export function RevisionChoice({
  open,
  current,
  nextRevision,
  loading,
  onChoose,
  onClose,
}: {
  open: boolean;
  /** The revision the changes start from (null when there is none yet). */
  current: Pick<Video, 'revision' | 'renderStatus' | 'approvals' | '_count'> | null;
  nextRevision: number;
  loading?: boolean;
  onChoose: (target: RenderTarget) => void;
  onClose: () => void;
}) {
  const blocked = current ? sameBlockedReason(current) : 'There is no revision yet.';
  return (
    <Dialog
      open={open}
      title="Save these changes how?"
      onClose={onClose}
      footer={
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
      }
    >
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <button
          type="button"
          disabled={!!blocked || loading}
          onClick={() => onChoose('same')}
          className="rounded-xl border border-brand bg-brand-soft p-4 text-left disabled:cursor-not-allowed disabled:border-line disabled:bg-slate-50 disabled:opacity-60"
        >
          <span className="block font-medium">Update revision {current?.revision ?? '—'}</span>
          <span className="mt-1 block text-sm text-muted">
            {blocked ?? 'Replaces it with the new render. Keeps your list short. Recommended while you are still fixing things.'}
          </span>
        </button>
        <button
          type="button"
          disabled={loading}
          onClick={() => onChoose('new')}
          className="rounded-xl border border-line p-4 text-left hover:bg-slate-50 disabled:opacity-60"
        >
          <span className="block font-medium">Save as revision {nextRevision}</span>
          <span className="mt-1 block text-sm text-muted">
            Keeps revision {current?.revision ?? 'the current one'} as it is, so you can compare. The new one needs its own approval.
          </span>
        </button>
      </div>
    </Dialog>
  );
}
