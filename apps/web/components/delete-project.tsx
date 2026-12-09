'use client';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useId, useState } from 'react';
import { Button, Dialog, Field } from '@/components/ui';
import { api } from '@/lib/api';
import { errorText, useUI } from '@/lib/store';

interface Result {
  deleted: true;
  videos: number;
  files: number;
  keptMedia: number;
}

/** Permanent project deletion. The owner types the project's name; nothing is removed until they do. */
export function DeleteProjectDialog({
  open,
  onClose,
  project,
  videoCount,
}: {
  open: boolean;
  onClose: () => void;
  project: { id: string; name: string };
  videoCount: number;
}) {
  const router = useRouter();
  const qc = useQueryClient();
  const toast = useUI((s) => s.toast);
  const [typed, setTyped] = useState('');
  const bodyId = useId();
  const matches = typed.trim() === project.name.trim();
  const close = () => {
    setTyped('');
    onClose();
  };

  const remove = useMutation({
    mutationFn: () => api.del<Result>(`/projects/${project.id}/permanent`, { confirmName: typed }),
    onSuccess: (r) => {
      const kept = r.keptMedia ? ` ${r.keptMedia} photo(s) or clip(s) used by other projects were kept in your media library.` : '';
      toast('success', `“${project.name}” deleted.${kept}`);
      void qc.invalidateQueries({ queryKey: ['projects'] });
      void qc.invalidateQueries({ queryKey: ['library'] });
      qc.removeQueries({ queryKey: ['project', project.id] });
      router.push('/projects');
    },
    onError: (e) => toast('error', errorText(e)),
  });

  return (
    <Dialog
      open={open}
      title="Delete project permanently?"
      onClose={close}
      describedBy={bodyId}
      footer={
        <>
          <Button variant="secondary" onClick={close} autoFocus>
            Cancel
          </Button>
          <Button type="submit" form={`${bodyId}-form`} variant="danger" disabled={!matches} loading={remove.isPending}>
            Delete forever
          </Button>
        </>
      }
    >
      <form
        id={`${bodyId}-form`}
        className="mt-3 space-y-3 text-sm"
        onSubmit={(e) => {
          e.preventDefault();
          if (matches) remove.mutate();
        }}
      >
        <div id={bodyId} className="space-y-2 text-muted">
          <p>
            This erases <strong className="text-ink">{project.name}</strong> and its {videoCount} video idea{videoCount === 1 ? '' : 's'}: research, facts,
            scripts, voice, rendered videos, approvals and posting history, plus the photos and clips uploaded to it.{' '}
            <strong className="text-ink">This cannot be undone.</strong>
          </p>
          <p>Posts already on YouTube, Instagram or TikTok stay there; remove them on the platform. Media another project still uses is kept.</p>
          <p>Only want to hide it? Use Archive instead: nothing is lost.</p>
        </div>
        <p className="text-ink">
          Type <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs">{project.name}</span> to confirm (exact spelling and capitals).
        </p>
        <Field label="Project name">
          <input className="input" autoComplete="off" spellCheck={false} value={typed} onChange={(e) => setTyped(e.target.value)} aria-describedby={bodyId} />
        </Field>
      </form>
    </Dialog>
  );
}
