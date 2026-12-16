'use client';

import type { JobStatus } from '@uvs/shared-types';
import { useEffect, useRef, useState } from 'react';
import { API_BASE_URL } from '@/lib/api';

export interface Job {
  id: string;
  type: string;
  status: JobStatus;
  progress: number;
  error: string | null;
  updatedAt: string;
}

const ACTIVE: JobStatus[] = ['QUEUED', 'RUNNING'];
export const isActive = (j: Job | null | undefined) => !!j && ACTIVE.includes(j.status);

/**
 * Live job progress over server-sent events; `onDone` runs once when the job ends.
 * EventSource reconnects on its own; callers keep slow query polling as a fallback.
 */
export function useLiveJob(job: Job | null, onDone: () => void): Job | null {
  const [live, setLive] = useState<Job | null>(null);
  const done = useRef(onDone);
  done.current = onDone;
  const jobId = job && isActive(job) ? job.id : null;

  useEffect(() => {
    if (!jobId || typeof EventSource === 'undefined') return;
    const es = new EventSource(`${API_BASE_URL}/jobs/${jobId}/events`, { withCredentials: true });
    es.addEventListener('job', (e) => {
      const next = JSON.parse((e as MessageEvent<string>).data) as Job;
      setLive(next);
      if (!ACTIVE.includes(next.status)) {
        es.close();
        done.current();
      }
    });
    return () => {
      es.close();
    };
  }, [jobId]);

  // A finished status from a fresh query (for example after Stop) wins over the last live event.
  if (!job || !isActive(job)) return job;
  return live?.id === job.id ? live : job;
}
