'use client';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ErrorBox, Loading } from '@/components/ui';
import type { Video } from '@/components/workspace/types';
import { VideoPanel } from '@/components/workspace/video';
import { api } from '@/lib/api';

/** Direct review link used by notifications. */
export default function VideoReviewPage() {
  const { id } = useParams<{ id: string }>();
  const v = useQuery({ queryKey: ['video', id], queryFn: () => api.get<Video & { scriptVersion: { id: string } }>(`/videos/${id}`) });
  const sv = useQuery({
    queryKey: ['sv', v.data?.scriptVersionId],
    queryFn: () => api.get<{ script: { contentItem: { id: string; projectId: string; topic: string | null } } }>(`/script-versions/${v.data!.scriptVersionId}`),
    enabled: !!v.data,
  });
  if (v.isLoading || sv.isLoading) return <Loading />;
  if (v.error) return <ErrorBox error={v.error} />;
  const item = sv.data?.script.contentItem;
  return (
    <div className="space-y-4">
      {item && (
        <Link href={`/content/${item.id}`} className="text-sm text-muted">
          ← {item.topic ?? 'Content workspace'}
        </Link>
      )}
      <h1 className="text-2xl font-semibold">Review video</h1>
      <VideoPanel
        scriptVersionId={v.data!.scriptVersionId}
        projectId={item?.projectId ?? ''}
        initial={{ videoId: id, jobId: '' }}
        onChange={() => void v.refetch()}
      />
    </div>
  );
}
