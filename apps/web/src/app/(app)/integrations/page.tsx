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
        description="Connect the accounts you publish to. We only ask for the permissions publishing needs, and keep access tokens encrypted."
      />
      <Integrations notice={connected ? `Connected ${connected}.` : null} />
    </>
  );
}
