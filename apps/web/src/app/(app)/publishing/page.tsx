'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { PageHeader } from '@/components/ui/states';
import { PublishingCalendar } from '@/features/publishing/publishing-calendar';
import { PublishingHistory } from '@/features/publishing/publishing-history';
import { StatsSummary } from '@/features/publishing/stats-summary';

const tab = (on: boolean) =>
  `rounded-md px-3 py-1.5 text-sm font-medium ${on ? 'bg-white shadow-sm dark:bg-zinc-800' : 'text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200'}`;

export default function PublishingPage() {
  const params = useSearchParams();
  const videoId = params.get('videoId') ?? undefined;
  const status = params.get('status') ?? undefined;
  const calendar = params.get('view') === 'calendar' && !videoId;
  return (
    <>
      <PageHeader
        title="Publishing"
        icon="send"
        description="Every post and scheduled post, per account. Failed posts can be retried; scheduled ones can be cancelled until they are sent."
      />
      {videoId ? null : <StatsSummary />}
      {videoId ? null : (
        <nav
          aria-label="View"
          className="mb-4 inline-flex gap-1 rounded-lg bg-zinc-100 p-1 dark:bg-zinc-900"
        >
          <Link href="/publishing" className={tab(!calendar)} aria-current={!calendar}>
            List
          </Link>
          <Link href="/publishing?view=calendar" className={tab(calendar)} aria-current={calendar}>
            Calendar
          </Link>
        </nav>
      )}
      {calendar ? (
        <PublishingCalendar />
      ) : (
        <PublishingHistory
          key={`${videoId ?? 'all'}-${status ?? ''}`}
          videoId={videoId}
          status={status}
        />
      )}
    </>
  );
}
