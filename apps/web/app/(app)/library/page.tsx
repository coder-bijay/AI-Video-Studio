'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { LIBRARY_FILTERS, VideoLibrary } from '@/components/video-library';

/** Phase 2 — every video idea in one place: filter by project or stage, open it, or re-create it with changes. */
export default function LibraryPage() {
  const [initial, setInitial] = useState<{ status: string; projectId: string } | null>(null);

  // Links from the home page (/library?status=IN_REVIEW) or a project (/library?project=…) open with that filter on.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const status = params.get('status') ?? '';
    setInitial({
      status: LIBRARY_FILTERS.some((f) => f.status === status) ? status : '',
      projectId: params.get('project') ?? '',
    });
  }, []);

  const keepInUrl = (projectId: string) => {
    const url = new URL(window.location.href);
    if (projectId) url.searchParams.set('project', projectId);
    else url.searchParams.delete('project');
    window.history.replaceState(null, '', url);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">My videos</h1>
          <p className="text-sm text-muted">
            Every video from all your projects. Pick a project to see only its videos; open one to edit it, or re-create it as a new version.
          </p>
        </div>
        <Link href="/create" className="rounded-lg bg-brand px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700">
          + New video
        </Link>
      </div>
      {initial && (
        <VideoLibrary initialStatus={initial.status} initialProjectId={initial.projectId} onProjectChange={keepInUrl} />
      )}
    </div>
  );
}
