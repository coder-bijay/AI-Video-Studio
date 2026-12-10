'use client';

import { PageHeader } from '@/components/ui/states';
import { Operations } from '@/features/operations/operations';

export default function OperationsPage() {
  return (
    <>
      <PageHeader
        title="Operations"
        icon="pulse"
        description="Background queues, job times and failures, dead letters, and what providers cost."
      />
      <Operations />
    </>
  );
}
