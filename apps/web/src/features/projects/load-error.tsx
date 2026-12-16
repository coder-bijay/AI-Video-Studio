'use client';

import { ApiError } from '@uvs/api-client';
import { ErrorState } from '@/components/ui/states';

/** "Not found" for a missing or someone else's record; otherwise the usual error with Retry. */
export function LoadError({
  error,
  what,
  onRetry,
}: {
  error: unknown;
  what: string;
  onRetry: () => void;
}) {
  if (error instanceof ApiError && error.status === 404)
    return (
      <ErrorState
        title="Not found"
        message={`This ${what} does not exist, was deleted, or belongs to another account.`}
      />
    );
  return <ErrorState message={`Could not load this ${what}.`} onRetry={onRetry} />;
}
