'use client';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { Badge, Button, Card, Loading } from '@/components/ui';
import { api, fmtDate } from '@/lib/api';
import { errorText, useUI } from '@/lib/store';

interface Capability {
  platform: string;
  configured: boolean;
  supportsScheduling: boolean;
  requiredScopes: string[];
  requirements: string[];
}
interface Account {
  id: string;
  platform: string;
  displayName: string;
  status: string;
  scopes: string[];
  expiresAt: string | null;
}

/** Phase 11 — connected accounts, capabilities, OAuth connect/disconnect. */
function Integrations() {
  const toast = useUI((s) => s.toast);
  const params = useSearchParams();
  const caps = useQuery({ queryKey: ['platforms'], queryFn: () => api.get<Capability[]>('/platforms') });
  const accounts = useQuery({ queryKey: ['accounts'], queryFn: () => api.get<Account[]>('/social-accounts') });

  const connect = useMutation({
    mutationFn: (p: string) => api.post<{ authorizeUrl: string }>(`/social-accounts/${p.toLowerCase()}/connect`),
    onSuccess: (r) => {
      window.location.href = r.authorizeUrl;
    },
    onError: (e) => toast('error', errorText(e)),
  });
  const disconnect = useMutation({ mutationFn: (id: string) => api.del(`/social-accounts/${id}`), onSuccess: () => void accounts.refetch() });

  const status = params.get('status');
  if (caps.isLoading) return <Loading />;

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">Integrations</h1>
      {status && (
        <p className={`rounded-lg p-3 text-sm ${status === 'connected' ? 'bg-emerald-50 text-emerald-800' : 'bg-rose-50 text-rose-700'}`}>
          {params.get('platform')}: {status.replaceAll('_', ' ')}
        </p>
      )}
      <div className="grid gap-6 lg:grid-cols-3">
        {caps.data?.map((c) => {
          const accts = accounts.data?.filter((a) => a.platform === c.platform) ?? [];
          const missing = (a: Account) => c.requiredScopes.filter((s) => !a.scopes.includes(s));
          return (
            <Card
              key={c.platform}
              title={c.platform}
              actions={<Badge tone={c.configured ? 'green' : 'gray'}>{c.configured ? 'CONFIGURED' : 'NOT CONFIGURED'}</Badge>}
            >
              <ul className="mb-4 list-disc space-y-1 pl-5 text-xs text-muted">
                {c.requirements.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
              <p className="mb-3 text-xs">Scheduling: {c.supportsScheduling ? 'supported' : 'publish-now only'}</p>
              {accts.map((a) => (
                <div key={a.id} className="mb-2 rounded-lg border border-line p-2.5 text-sm">
                  <div className="flex items-center justify-between">
                    <span className="font-medium">{a.displayName}</span>
                    <Badge>{a.status}</Badge>
                  </div>
                  <p className="text-xs text-muted">Token expires {fmtDate(a.expiresAt)}</p>
                  {missing(a).length > 0 && <p className="text-xs text-amber-700">Missing permissions: {missing(a).join(', ')}</p>}
                  {a.status !== 'REVOKED' && (
                    <Button variant="ghost" className="-ml-3" onClick={() => disconnect.mutate(a.id)}>
                      Disconnect
                    </Button>
                  )}
                </div>
              ))}
              <Button
                className="w-full"
                disabled={!c.configured}
                loading={connect.isPending && connect.variables === c.platform}
                onClick={() => connect.mutate(c.platform)}
              >
                Connect account
              </Button>
            </Card>
          );
        })}
      </div>
    </div>
  );
}

export default function IntegrationsPage() {
  return (
    <Suspense fallback={<Loading />}>
      <Integrations />
    </Suspense>
  );
}
