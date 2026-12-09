'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, getCsrfToken } from '@/lib/api';

export interface UserProfile {
  id: string;
  email: string;
  displayName: string;
  createdAt: string;
  /** May change server-wide settings (the platforms' app keys). */
  isAdmin?: boolean;
}

export const sessionQueryKey = ['session', 'me'] as const;

export function useSession() {
  return useQuery({
    queryKey: sessionQueryKey,
    queryFn: () => api.get<{ user: UserProfile }>('/auth/me').then((r) => r.user),
    retry: false,
    staleTime: 60_000,
  });
}

export function useLogout() {
  const qc = useQueryClient();
  return async () => {
    try {
      const token = await getCsrfToken();
      await fetch('/api/v1/auth/logout', {
        method: 'POST',
        credentials: 'include',
        headers: token ? { 'X-CSRF-Token': token } : {},
      });
    } finally {
      qc.clear();
      window.location.assign('/login');
    }
  };
}
