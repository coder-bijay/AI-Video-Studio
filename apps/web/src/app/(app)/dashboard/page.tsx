'use client';

import { PageHeader } from '@/components/ui/states';
import { useSession } from '@/features/auth/session';
import { DashboardView } from '@/features/operations/dashboard';

export default function DashboardPage() {
  const { data: user } = useSession();
  return (
    <>
      <PageHeader
        title={user ? `Welcome, ${user.displayName}` : 'Dashboard'}
        description="What needs your attention, what is running, and what went out."
      />
      <DashboardView />
    </>
  );
}
