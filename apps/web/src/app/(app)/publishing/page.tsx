'use client';

import { useSearchParams } from 'next/navigation';
import { PageHeader } from '@/components/ui/states';
import { PublishingHistory } from '@/features/publishing/publishing-history';

export default function PublishingPage() {
  const videoId = useSearchParams().get('videoId') ?? undefined;
  return (
    <>
      <PageHeader
        title="Publishing"
        description="Every post and scheduled post, per account. Failed posts can be retried; scheduled ones can be cancelled until they are sent."
      />
      <PublishingHistory key={videoId ?? 'all'} videoId={videoId} />
    </>
  );
}
