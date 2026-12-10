'use client';

import { useSearchParams } from 'next/navigation';
import { PageHeader } from '@/components/ui/states';
import { Integrations } from '@/features/social/integrations';

export default function IntegrationsPage() {
  const connected = useSearchParams().get('connected');
  return (
    <>
      <PageHeader
        title="Integrations"
        icon="plug"
        description="Each project connects its own social accounts from its settings. Here you can see them all, and set up each platform. We only ask for the permissions publishing needs, and keep access tokens encrypted."
      />
      <Integrations notice={connected ? `Connected ${connected}.` : null} />
    </>
  );
}
