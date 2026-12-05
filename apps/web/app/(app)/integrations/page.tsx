'use client';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { ChannelsManager, PLATFORMS, useChannels, type PlatformId } from '@/components/channels';
import { PlatformSetup, type PlatformApp } from '@/components/platform-setup';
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
  platform: PlatformId;
  channelId: string | null;
  displayName: string;
  status: string;
  scopes: string[];
  expiresAt: string | null;
}

const NAMES: Record<string, string> = { YOUTUBE: 'YouTube', INSTAGRAM: 'Instagram', TIKTOK: 'TikTok' };
const STATUS_TEXT: Record<string, string> = {
  connected: 'connected. You can now post from the Post step.',
  denied: 'sign-in was cancelled or permission was refused.',
  invalid_state: 'the sign-in link was not recognised. Start again with Connect.',
  expired: 'the sign-in took longer than 10 minutes. Start again with Connect.',
  encryption_key_missing: 'the server has no ENCRYPTION_KEY, so the account could not be stored safely.',
  exchange_failed:
    'the platform refused the sign-in. Check that the app keys are right, the redirect URL in its console matches exactly, and your account is added as a tester.',
};

/** Phase 11 — connected accounts, capabilities, OAuth connect/disconnect. */
function Integrations() {
  const toast = useUI((s) => s.toast);
  const params = useSearchParams();
  const caps = useQuery({ queryKey: ['platforms'], queryFn: () => api.get<Capability[]>('/platforms') });
  const accounts = useQuery({ queryKey: ['accounts'], queryFn: () => api.get<Account[]>('/social-accounts') });
  const channels = useChannels();
  const channelName = (id: string | null) => channels.data?.find((c) => c.id === id)?.name;
  const apps = useQuery({ queryKey: ['platform-apps'], queryFn: () => api.get<PlatformApp[]>('/platform-apps') });
  const appOf = (p: string) => apps.data?.find((a) => a.platform === p);
  // Connectable = keys present and the platform accepts this site's address.
  const ready = (p: string) => !!caps.data?.find((c) => c.platform === p)?.configured && appOf(p)?.redirectAllowed !== false;
  const configured = Object.fromEntries(PLATFORMS.map((p) => [p, ready(p)]));

  const connect = useMutation({
    mutationFn: (p: string) => api.post<{ authorizeUrl: string }>(`/social-accounts/${p.toLowerCase()}/connect`),
    onSuccess: (r) => {
      window.location.href = r.authorizeUrl;
    },
    onError: (e) => toast('error', errorText(e)),
  });
  const disconnect = useMutation({
    mutationFn: (id: string) => api.del(`/social-accounts/${id}`),
    onSuccess: () => void Promise.all([accounts.refetch(), channels.refetch()]),
  });

  const status = params.get('status');
  if (caps.isLoading || apps.isLoading) return <Loading />;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Social accounts</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted">
          Optional. Connect an account to post straight from the studio. You don&apos;t need any of this to make videos: the Export step gives you the MP4 plus
          a ready caption and hashtags to upload yourself.
        </p>
      </div>
      {status && (
        <p className={`rounded-lg p-3 text-sm ${status === 'connected' ? 'bg-emerald-50 text-emerald-800' : 'bg-rose-50 text-rose-700'}`}>
          {NAMES[params.get('platform') ?? ''] ?? params.get('platform')}: {STATUS_TEXT[status] ?? status.replaceAll('_', ' ')}
        </p>
      )}
      <ChannelsManager accounts={accounts.data ?? []} configured={configured} />
      <h2 className="text-lg font-semibold">All accounts</h2>
      <div className="grid gap-6 lg:grid-cols-3">
        {caps.data?.map((c) => {
          const accts = accounts.data?.filter((a) => a.platform === c.platform) ?? [];
          const app = appOf(c.platform);
          const missing = (a: Account) => c.requiredScopes.filter((s) => !a.scopes.includes(s));
          return (
            <Card
              key={c.platform}
              title={NAMES[c.platform] ?? c.platform}
              actions={<Badge tone={c.configured ? 'green' : 'gray'}>{c.configured ? 'Set up' : 'Not set up'}</Badge>}
            >
              <p className="mb-3 text-sm text-muted">
                {ready(c.platform)
                  ? accts.length
                    ? 'Connected. Pick it in the Post step of any approved video.'
                    : 'Ready to connect. You will sign in on the platform and come back here.'
                  : c.configured
                    ? 'Keys saved. Connect from your hosted (https) site.'
                    : 'Add your app keys below (one time), then connect.'}{' '}
                {c.supportsScheduling ? 'Posts can be scheduled.' : 'Posts go out right away.'}
              </p>
              {app && <PlatformSetup app={app} name={NAMES[c.platform] ?? c.platform} />}
              {accts.map((a) => (
                <div key={a.id} className="mb-2 rounded-lg border border-line p-2.5 text-sm">
                  <div className="flex items-center justify-between">
                    <span className="font-medium">{a.displayName}</span>
                    <Badge>{a.status}</Badge>
                  </div>
                  <p className="text-xs text-muted">{a.channelId ? `Channel: ${channelName(a.channelId) ?? '…'}` : 'Not in a channel'}</p>
                  {a.expiresAt && <p className="text-xs text-muted">Sign-in valid until {fmtDate(a.expiresAt)}</p>}
                  {missing(a).length > 0 && <p className="text-xs text-amber-700">Some permissions are missing; reconnect and allow all of them.</p>}
                  {a.status !== 'REVOKED' && (
                    <Button
                      variant="ghost"
                      className="-ml-3"
                      loading={disconnect.isPending && disconnect.variables === a.id}
                      onClick={() => disconnect.mutate(a.id)}
                    >
                      Disconnect
                    </Button>
                  )}
                </div>
              ))}
              <Button
                className="w-full"
                variant={ready(c.platform) ? 'primary' : 'secondary'}
                disabled={!ready(c.platform)}
                title={ready(c.platform) ? undefined : 'Add the app keys first (see the setup above)'}
                loading={connect.isPending && connect.variables === c.platform}
                onClick={() => connect.mutate(c.platform)}
              >
                {ready(c.platform) ? (accts.length ? 'Connect another account' : `Connect ${NAMES[c.platform] ?? c.platform}`) : 'Set up first'}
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
