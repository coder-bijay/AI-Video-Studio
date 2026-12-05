'use client';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { Badge, ErrorBox, Loading } from '@/components/ui';
import { ChatPanel } from '@/components/workspace/chat';
import { ExportPanel } from '@/components/workspace/export';
import { ItemMedia } from '@/components/workspace/item-media';
import { PublishPanel } from '@/components/workspace/publish';
import { ResearchPanel } from '@/components/workspace/research';
import { ScriptPanel } from '@/components/workspace/script';
import type { ContentItem, Video } from '@/components/workspace/types';
import { VerificationPanel } from '@/components/workspace/verification';
import { VideoPanel } from '@/components/workspace/video';
import { VoicePicker } from '@/components/voice-picker';
import { api } from '@/lib/api';

const TABS = ['Chat', 'Research', 'Verification', 'Script', 'Video & Review', 'Export & Publish'] as const;
type Tab = (typeof TABS)[number];

function Workspace() {
  const { id } = useParams<{ id: string }>();
  const search = useSearchParams();
  const [tab, setTab] = useState<Tab>('Chat');
  const [rendering, setRendering] = useState<{ videoId: string; jobId: string } | null>(null);
  const item = useQuery({ queryKey: ['item', id], queryFn: () => api.get<ContentItem>(`/content-items/${id}`), refetchInterval: 8000 });

  const latestScript = item.data?.scripts[0]?.versions[0] ?? null;
  const videos = useQuery({
    queryKey: ['videos', latestScript?.id],
    queryFn: () => api.get<Video[]>(`/script-versions/${latestScript!.id}/videos`),
    enabled: !!latestScript,
  });

  if (item.isLoading) return <Loading />;
  if (item.error) return <ErrorBox error={item.error} />;
  const it = item.data!;
  const reportId = it.researchReports[0]?.id ?? null;
  const refetch = () => void item.refetch();

  return (
    <div className="space-y-6">
      <div>
        <Link href={`/projects/${it.projectId}`} className="text-sm text-muted">
          ← {it.project.name}
        </Link>
        <h1 className="text-2xl font-semibold">{it.topic ?? it.prompt}</h1>
        <div className="mt-2 flex flex-wrap gap-2">
          <Badge tone="blue">{it.status}</Badge>
          {it.contentType && <Badge tone="gray">{it.contentType}</Badge>}
        </div>
      </div>

      <div role="tablist" aria-label="Workspace" className="flex gap-1 overflow-x-auto border-b border-line">
        {TABS.map((t) => (
          <button
            key={t}
            role="tab"
            aria-selected={tab === t}
            onClick={() => setTab(t)}
            className={`whitespace-nowrap border-b-2 px-4 py-2 text-sm ${tab === t ? 'border-brand font-medium text-brand' : 'border-transparent text-muted hover:text-ink'}`}
          >
            {t}
          </button>
        ))}
      </div>

      <div role="tabpanel">
        {tab === 'Chat' && <ChatPanel item={it} jobId={search.get('job')} onChange={refetch} />}
        {tab === 'Research' && <ResearchPanel reportId={reportId} onChange={refetch} />}
        {tab === 'Verification' && <VerificationPanel item={it} reportId={reportId} onChange={refetch} />}
        {tab === 'Script' && (
          <ScriptPanel
            item={it}
            onChange={refetch}
            onVideo={(videoId, jobId) => {
              setRendering({ videoId, jobId });
              setTab('Video & Review');
            }}
          />
        )}
        {tab === 'Video & Review' && (
          <div className="space-y-6">
            <VoicePicker scope="item" id={it.id} projectId={it.projectId} languages={it.languages} />
            <ItemMedia item={it} onChange={refetch} />
            <VideoPanel
              scriptVersionId={latestScript?.id ?? null}
              projectId={it.projectId}
              initial={rendering}
              onChange={() => {
                refetch();
                void videos.refetch();
              }}
            />
          </div>
        )}
        {tab === 'Export & Publish' && (
          <div className="space-y-6">
            <ExportPanel video={videos.data?.[0] ?? null} />
            <PublishPanel video={videos.data?.[0] ?? null} script={latestScript?.content ?? null} projectId={it.projectId} />
          </div>
        )}
      </div>
    </div>
  );
}

export default function ContentPage() {
  return (
    <Suspense fallback={<Loading />}>
      <Workspace />
    </Suspense>
  );
}
