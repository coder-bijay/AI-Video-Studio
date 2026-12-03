'use client';
import { createApiClient } from '@avs/api-client';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

/** Same-origin: Next rewrites /api/v1 to the API service. */
export const api = createApiClient('/api/v1');

export interface JobState {
  status: string;
  progress: number;
  message?: string | null;
  error?: string | null;
}

/** Live job progress over SSE, with a polling fallback. */
export function useJob(jobId: string | null | undefined, onDone?: (s: JobState) => void) {
  const [state, setState] = useState<JobState | null>(null);
  useEffect(() => {
    if (!jobId) return;
    setState({ status: 'QUEUED', progress: 0 });
    let finished = false;
    const done = (s: JobState) => {
      setState(s);
      if (!finished && ['COMPLETED', 'FAILED', 'CANCELLED'].includes(s.status)) {
        finished = true;
        onDone?.(s);
      }
    };
    const stop = api.jobEvents(jobId, done);
    const poll = setInterval(
      () =>
        void api
          .get<JobState>(`/jobs/${jobId}`)
          .then(done)
          .catch(() => undefined),
      4000,
    );
    return () => {
      stop();
      clearInterval(poll);
    };
  }, [jobId]);
  return state;
}

export function useMe() {
  return useQuery({ queryKey: ['me'], queryFn: () => api.get<{ id: string; email: string; name: string | null }>('/auth/me'), retry: false });
}

export const fmtDate = (d: string | Date | null | undefined) => (d ? new Date(d).toLocaleString() : '—');
