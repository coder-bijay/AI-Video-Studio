'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Badge, Button, Card, ConfirmDialog, Empty } from '@/components/ui';
import { api } from '@/lib/api';
import { errorText, useUI } from '@/lib/store';

export const PLATFORMS = ['YOUTUBE', 'INSTAGRAM', 'TIKTOK'] as const;
export type PlatformId = (typeof PLATFORMS)[number];
export const PLATFORM_NAMES: Record<PlatformId, string> = { YOUTUBE: 'YouTube', INSTAGRAM: 'Instagram', TIKTOK: 'TikTok' };

export interface ChannelAccount {
  id: string;
  platform: PlatformId;
  displayName: string;
  status: string;
  channelId?: string | null;
}
export interface Channel {
  id: string;
  name: string;
  accounts: ChannelAccount[];
}

export function useChannels() {
  return useQuery({ queryKey: ['channels'], queryFn: () => api.get<Channel[]>('/channels') });
}

/**
 * Channels: one brand ("motoupdates") = its YouTube, Instagram and TikTok accounts, set up once
 * and picked as a whole in the Post step. Each slot links a connected account or connects a new one.
 */
export function ChannelsManager({ accounts, configured }: { accounts: ChannelAccount[]; configured: Partial<Record<PlatformId, boolean>> }) {
  const toast = useUI((s) => s.toast);
  const qc = useQueryClient();
  const channels = useChannels();
  const [name, setName] = useState('');
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const [deleting, setDeleting] = useState<Channel | null>(null);
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: ['channels'] }), qc.invalidateQueries({ queryKey: ['accounts'] })]);
  const onError = (e: unknown) => toast('error', errorText(e));

  const create = useMutation({
    mutationFn: () => api.post<Channel>('/channels', { name: name.trim() }),
    onSuccess: (c) => {
      setName('');
      toast('success', `Channel “${c.name}” added. Link its accounts below.`);
      void refresh();
    },
    onError,
  });
  const rename = useMutation({
    mutationFn: (v: { id: string; name: string }) => api.patch(`/channels/${v.id}`, { name: v.name.trim() }),
    onSuccess: () => {
      setEditing(null);
      void refresh();
    },
    onError,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.del(`/channels/${id}`),
    onSuccess: () => {
      setDeleting(null);
      void refresh();
    },
    onError,
  });
  const assign = useMutation({
    mutationFn: (v: { accountId: string; channelId: string | null }) => api.put(`/social-accounts/${v.accountId}/channel`, { channelId: v.channelId }),
    onSuccess: () => void refresh(),
    onError,
  });
  const connect = useMutation({
    mutationFn: (v: { platform: PlatformId; channelId: string }) =>
      api.post<{ authorizeUrl: string }>(`/social-accounts/${v.platform.toLowerCase()}/connect`, { channelId: v.channelId }),
    onSuccess: (r) => {
      window.location.href = r.authorizeUrl;
    },
    onError,
  });

  return (
    <Card title="Channels">
      <p className="mb-4 max-w-3xl text-sm text-muted">
        A channel is one brand with its own YouTube, Instagram and TikTok, for example <b>motoupdates</b>. Set each channel up once; when you post a video you
        pick the channel and it goes to all of its accounts.
      </p>
      <form
        className="mb-5 flex max-w-md gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) create.mutate();
        }}
      >
        <input
          className="input"
          aria-label="New channel name"
          placeholder="Channel name, e.g. motoupdates"
          maxLength={60}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <Button type="submit" className="shrink-0 whitespace-nowrap" disabled={!name.trim()} loading={create.isPending}>
          Add channel
        </Button>
      </form>

      {!channels.data?.length ? (
        <Empty title="No channels yet">Add one above, then link or connect its accounts.</Empty>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {channels.data.map((c) => (
            <div key={c.id} className="rounded-xl border border-line p-4">
              <div className="mb-3 flex items-center justify-between gap-2">
                {editing?.id === c.id ? (
                  <form
                    className="flex flex-1 gap-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (editing.name.trim()) rename.mutate(editing);
                    }}
                  >
                    <input
                      className="input"
                      aria-label="Channel name"
                      maxLength={60}
                      value={editing.name}
                      onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                      autoFocus
                    />
                    <Button type="submit" loading={rename.isPending}>
                      Save
                    </Button>
                    <Button type="button" variant="ghost" onClick={() => setEditing(null)}>
                      Cancel
                    </Button>
                  </form>
                ) : (
                  <>
                    <h3 className="font-semibold">{c.name}</h3>
                    <div className="flex gap-1">
                      <Button variant="ghost" onClick={() => setEditing({ id: c.id, name: c.name })}>
                        Rename
                      </Button>
                      <Button variant="ghost" onClick={() => setDeleting(c)}>
                        Delete
                      </Button>
                    </div>
                  </>
                )}
              </div>
              <ul className="space-y-2">
                {PLATFORMS.map((p) => {
                  const linked = c.accounts.find((a) => a.platform === p);
                  const free = accounts.filter((a) => a.platform === p && a.status === 'CONNECTED' && !a.channelId);
                  return (
                    <li key={p} className="flex flex-wrap items-center gap-2 rounded-lg bg-slate-50 px-3 py-2 text-sm">
                      <span className="w-20 font-medium">{PLATFORM_NAMES[p]}</span>
                      {linked ? (
                        <>
                          <span className="flex-1 truncate">{linked.displayName}</span>
                          <Badge tone={linked.status === 'CONNECTED' ? 'green' : 'amber'}>{linked.status === 'CONNECTED' ? 'Linked' : 'Reconnect'}</Badge>
                          <Button variant="ghost" disabled={assign.isPending} onClick={() => assign.mutate({ accountId: linked.id, channelId: null })}>
                            Unlink
                          </Button>
                        </>
                      ) : (
                        <>
                          <span className="flex-1 text-muted">Not linked</span>
                          {free.length > 0 && (
                            <select
                              className="input w-auto py-1 text-sm"
                              aria-label={`Link a connected ${PLATFORM_NAMES[p]} account to ${c.name}`}
                              value=""
                              disabled={assign.isPending}
                              onChange={(e) => e.target.value && assign.mutate({ accountId: e.target.value, channelId: c.id })}
                            >
                              <option value="">Use connected…</option>
                              {free.map((a) => (
                                <option key={a.id} value={a.id}>
                                  {a.displayName}
                                </option>
                              ))}
                            </select>
                          )}
                          <Button
                            variant="secondary"
                            disabled={!configured[p]}
                            title={configured[p] ? undefined : `${PLATFORM_NAMES[p]} needs its developer app set up first (see below)`}
                            loading={connect.isPending && connect.variables?.platform === p && connect.variables.channelId === c.id}
                            onClick={() => connect.mutate({ platform: p, channelId: c.id })}
                          >
                            Connect
                          </Button>
                        </>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      )}

      <ConfirmDialog
        open={!!deleting}
        title="Delete channel"
        confirmLabel="Delete channel"
        danger
        loading={remove.isPending}
        onClose={() => setDeleting(null)}
        onConfirm={() => deleting && remove.mutate(deleting.id)}
      >
        <p>
          Delete <b>{deleting?.name}</b>? Its accounts stay connected and can be linked to another channel. Videos already posted are not affected.
        </p>
      </ConfirmDialog>
    </Card>
  );
}
