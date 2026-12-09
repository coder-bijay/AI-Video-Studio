'use client';

import { ApiError } from '@uvs/api-client';
import Link from 'next/link';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ErrorState, LoadingState } from '@/components/ui/states';
import {
  type ProjectAccount,
  type SocialPlatform,
  useConnect,
  useLinkAccount,
  usePlatforms,
  useProjectAccounts,
  useSocialAccounts,
  useUnlinkAccount,
} from './api';
import { ACCOUNT_STATUS } from './integrations';

const errText = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);

/**
 * A project's channels (Phase 19): the accounts its videos may be published to. A video can only
 * go to these, so a kids' channel never receives another project's video. The API enforces it.
 */
export function ProjectChannels({
  projectId,
  archived,
  notice,
}: {
  projectId: string;
  archived: boolean;
  notice?: string | null;
}) {
  const linked = useProjectAccounts(projectId);
  const all = useSocialAccounts();
  const platforms = usePlatforms();
  const link = useLinkAccount(projectId);
  const unlink = useUnlinkAccount(projectId);
  const connect = useConnect();

  if (linked.isPending || all.isPending || platforms.isPending)
    return <LoadingState label="Loading channels" />;
  if (linked.isError || all.isError || platforms.isError)
    return (
      <ErrorState
        message="Could not load this project's channels."
        onRetry={() => {
          void linked.refetch();
          void all.refetch();
        }}
      />
    );

  const mine = new Set(linked.data.map((a) => a.id));
  const others = all.data.filter((a) => !mine.has(a.id));
  const label = (p: SocialPlatform) =>
    platforms.data.find((x) => x.platform === p)?.label ?? p.toLowerCase();
  const busy = link.isPending || unlink.isPending;
  const failure = link.error ?? unlink.error ?? connect.error;

  return (
    <section
      id="channels"
      aria-labelledby="channels-heading"
      className="mt-10 max-w-2xl scroll-mt-20 rounded-lg border border-zinc-200 p-4 dark:border-zinc-800"
    >
      <h2 id="channels-heading" className="font-semibold">
        Channels
      </h2>
      <p className="mt-1 text-sm text-zinc-500">
        The social accounts this project publishes to. Videos from this project can only be posted
        here. Ticked accounts are pre-selected when you publish.
      </p>
      {notice ? (
        <p
          role="status"
          className="mt-3 rounded bg-emerald-50 p-2 text-sm text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200"
        >
          Connected {notice} for this project.
        </p>
      ) : null}
      {failure ? (
        <p role="alert" className="mt-3 text-sm text-red-700 dark:text-red-300">
          {errText(failure, 'Something went wrong. Try again.')}
        </p>
      ) : null}

      {linked.data.length ? (
        <ul className="mt-4 space-y-2">
          {linked.data.map((a) => (
            <ChannelRow
              key={a.id}
              account={a}
              platformLabel={label(a.platform)}
              disabled={busy || archived}
              onDefault={(isDefault) => {
                link.mutate({ accountId: a.id, isDefault });
              }}
              onRemove={() => {
                if (window.confirm(`Stop posting this project's videos to ${a.displayName}?`))
                  unlink.mutate(a.id);
              }}
            />
          ))}
        </ul>
      ) : (
        <p className="mt-4 rounded bg-zinc-100 p-3 text-sm dark:bg-zinc-800">
          No channels yet. Connect a new account for this project, or add one you already connected.
        </p>
      )}

      {archived ? (
        <p className="mt-4 text-sm text-zinc-500">Restore the project to change its channels.</p>
      ) : (
        <>
          <h3 className="mt-5 text-sm font-medium">Connect a new account for this project</h3>
          <div className="mt-2 flex flex-wrap gap-2">
            {platforms.data.map((p) =>
              p.configured ? (
                <Button
                  key={p.platform}
                  type="button"
                  variant="secondary"
                  disabled={connect.isPending}
                  onClick={() => {
                    connect.mutate({ platform: p.platform, projectId });
                  }}
                >
                  Connect {p.label}
                </Button>
              ) : (
                <Badge key={p.platform}>{p.label}: not set up on this server</Badge>
              ),
            )}
          </div>

          {others.length ? (
            <>
              <h3 className="mt-5 text-sm font-medium">Add an account you already connected</h3>
              <ul className="mt-2 space-y-1 text-sm">
                {others.map((a) => (
                  <li key={a.id} className="flex flex-wrap items-center gap-2">
                    <span>
                      {label(a.platform)} · <span className="font-medium">{a.displayName}</span>
                      {a.handle ? (
                        <span className="text-zinc-500"> @{a.handle.replace(/^@/, '')}</span>
                      ) : null}
                    </span>
                    {a.projects.length ? (
                      <span
                        className="text-xs text-zinc-500"
                        title={a.projects.map((p) => p.name).join(', ')}
                      >
                        also used by {shortList(a.projects.map((p) => p.name))}
                      </span>
                    ) : null}
                    <Button
                      type="button"
                      variant="ghost"
                      disabled={busy}
                      onClick={() => {
                        link.mutate({ accountId: a.id, isDefault: false });
                      }}
                    >
                      Add to this project
                    </Button>
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </>
      )}
      <p className="mt-4 text-xs text-zinc-500">
        Health checks, reconnecting and disconnecting are on the{' '}
        <Link href="/integrations" className="text-indigo-700 hover:underline dark:text-indigo-300">
          Integrations
        </Link>{' '}
        page.
      </p>
    </section>
  );
}

function ChannelRow({
  account: a,
  platformLabel,
  disabled,
  onDefault,
  onRemove,
}: {
  account: ProjectAccount;
  platformLabel: string;
  disabled: boolean;
  onDefault: (v: boolean) => void;
  onRemove: () => void;
}) {
  const s = ACCOUNT_STATUS[a.status];
  return (
    <li className="flex flex-wrap items-center gap-2 rounded border border-zinc-200 p-2 text-sm dark:border-zinc-800">
      <span className="text-zinc-500">{platformLabel}</span>
      <span className="font-medium">{a.displayName}</span>
      {a.handle ? <span className="text-zinc-500">@{a.handle.replace(/^@/, '')}</span> : null}
      <Badge tone={s.tone}>{s.label}</Badge>
      <span className="ml-auto flex items-center gap-3">
        <label className="flex items-center gap-1 text-xs">
          <input
            type="checkbox"
            checked={a.isDefault}
            disabled={disabled}
            onChange={(e) => {
              onDefault(e.target.checked);
            }}
          />
          Pre-select
        </label>
        <Button type="button" variant="ghost" disabled={disabled} onClick={onRemove}>
          Remove
        </Button>
      </span>
    </li>
  );
}

/** "A, B, C and 4 more": an account can serve many projects. */
function shortList(names: string[], max = 3): string {
  if (names.length <= max) return names.join(', ');
  return `${names.slice(0, max).join(', ')} and ${names.length - max} more`;
}
