'use client';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useId, useState } from 'react';
import { Button, Dialog } from '@/components/ui';
import { api } from '@/lib/api';
import { errorText, useUI } from '@/lib/store';

interface Result {
  deleted: true;
  revisions: number;
  files: number;
}

/**
 * Deletes one video for good: its research, facts, scripts, every rendered revision (MP4,
 * captions, voice, thumbnail), approvals and posting history. Library photos and clips stay.
 */
export function DeleteVideoDialog({
  open,
  onClose,
  video,
  redirectTo,
}: {
  open: boolean;
  onClose: () => void;
  video: { id: string; title: string };
  /** Where to go afterwards (the deleted video's page no longer exists); stay when omitted. */
  redirectTo?: string;
}) {
  const router = useRouter();
  const qc = useQueryClient();
  const toast = useUI((s) => s.toast);
  const [sure, setSure] = useState(false);
  const bodyId = useId();
  const close = () => {
    setSure(false);
    onClose();
  };
  const remove = useMutation({
    mutationFn: () => api.del<Result>(`/content-items/${video.id}/permanent`, { confirm: true }),
    onSuccess: (r) => {
      toast('success', `“${video.title}” deleted${r.revisions ? ` with ${r.revisions} rendered version${r.revisions === 1 ? '' : 's'}` : ''}.`);
      void qc.invalidateQueries({ queryKey: ['library'] });
      void qc.invalidateQueries({ queryKey: ['projects'] });
      void qc.invalidateQueries({ queryKey: ['project'] });
      void qc.invalidateQueries({ queryKey: ['items'] });
      qc.removeQueries({ queryKey: ['item', video.id] });
      setSure(false);
      onClose();
      if (redirectTo) router.push(redirectTo);
    },
    onError: (e) => toast('error', errorText(e)),
  });

  return (
    <Dialog
      open={open}
      title="Delete this video permanently?"
      onClose={close}
      describedBy={bodyId}
      footer={
        <>
          <Button variant="secondary" onClick={close} autoFocus>
            Cancel
          </Button>
          <Button variant="danger" disabled={!sure} loading={remove.isPending} onClick={() => remove.mutate()}>
            Delete forever
          </Button>
        </>
      }
    >
      <div className="mt-3 space-y-3 text-sm">
        <div id={bodyId} className="space-y-2 text-muted">
          <p>
            This erases <strong className="text-ink">{video.title}</strong>: its research and facts, scripts, every rendered version (video, captions, voice and
            thumbnail), approvals and posting history. <strong className="text-ink">This cannot be undone.</strong>
          </p>
          <p>Your photos and clips stay in your media library. Posts already on YouTube, Instagram or TikTok stay there; remove them on the platform.</p>
        </div>
        <label className="flex items-start gap-2">
          <input type="checkbox" className="mt-0.5" checked={sure} onChange={(e) => setSure(e.target.checked)} />
          <span>I understand this video is deleted for good.</span>
        </label>
      </div>
    </Dialog>
  );
}
