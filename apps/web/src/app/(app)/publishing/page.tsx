'use client';

import { useSearchParams } from 'next/navigation';
import { PageHeader } from '@/components/ui/states';
import { PublishingHistory } from '@/features/publishing/publishing-history';

export default function PublishingPage() {
  const params = useSearchParams();
  const videoId = params.get('videoId') ?? undefined;
  const status = params.get('status') ?? undefined;
  return (
    <>
      <PageHeader
        title="Publishing"
        icon="send"
        description="Every post and scheduled post, per account. Failed posts can be retried; scheduled ones can be cancelled until they are sent."
      />
      <PublishingHistory
        key={`${videoId ?? 'all'}-${status ?? ''}`}
        videoId={videoId}
        status={status}
      />
    </>
  );
}
