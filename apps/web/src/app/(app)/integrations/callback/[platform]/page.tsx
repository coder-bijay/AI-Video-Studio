'use client';

import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useRef } from 'react';
import { ApiError } from '@uvs/api-client';
import { LoadingState, PageHeader } from '@/components/ui/states';
import { useFinishConnect } from '@/features/social/api';

/** The platform sends the browser here; the API checks the state and stores the account. */
export default function OAuthCallbackPage() {
  const { platform } = useParams<{ platform: string }>();
  const q = useSearchParams();
  const router = useRouter();
  const finish = useFinishConnect(platform);
  const sent = useRef(false);

  useEffect(() => {
    if (sent.current) return;
    sent.current = true;
    finish.mutate(
      {
        state: q.get('state') ?? '',
        ...(q.get('code') ? { code: q.get('code') ?? '' } : {}),
        ...(q.get('error') ? { error: q.get('error') ?? '' } : {}),
        ...(q.get('error_description')
          ? { errorDescription: q.get('error_description') ?? '' }
          : {}),
      },
      {
        onSuccess: (a) => {
          const name = encodeURIComponent(a.displayName);
          // Started from a project: back to that project's channels, where it is now listed.
          router.replace(
            a.linkedProjectId
              ? `/projects/${a.linkedProjectId}/settings?connected=${name}#channels`
              : `/integrations?connected=${name}`,
          );
        },
      },
    );
  }, [finish, q, router]);

  return (
    <>
      <PageHeader title="Connecting your account" />
      {finish.isError ? (
        <div role="alert" className="space-y-3 text-sm">
          <p className="text-red-700 dark:text-red-300">
            {finish.error instanceof ApiError ? finish.error.message : 'The connection failed.'}
          </p>
          <Link
            href="/integrations"
            className="text-indigo-700 hover:underline dark:text-indigo-300"
          >
            Back to integrations
          </Link>
        </div>
      ) : (
        <LoadingState label="Finishing the connection" />
      )}
    </>
  );
}
