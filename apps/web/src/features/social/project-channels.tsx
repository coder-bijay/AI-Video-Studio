'use client';

import { ApiError } from '@uvs/api-client';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ErrorState, LoadingState } from '@/components/ui/states';
import { formatDate } from '@/lib/labels';
import {
  type SocialAccount,
  useCheckAccount,
  useConnect,
  useDisconnectFromProject,
  usePlatforms,
  useProjectAccounts,
  useSetDefaultAccount,
} from './api';
import { ACCOUNT_STATUS, privacyLabel } from './integrations';

const errText = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);

/**
 * A project's social accounts. Each project connects its own YouTube, Instagram and TikTok
 * accounts, and its videos can only be published to them, so a kids' channel never receives
 * another project's video. The API enforces it.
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
  const accounts = useProjectAccounts(projectId);
  const platforms = usePlatforms();
  const setDefault = useSetDefaultAccount(projectId);
  const connect = useConnect();

  if (accounts.isPending || platforms.isPending)
    return <LoadingState label="Loading social accounts" />;
  if (accounts.isError || platforms.isError)
    return (
      <ErrorState
        message="Could not load this project's social accounts."
        onRetry={() => {
          void accounts.refetch();
          void platforms.refetch();
        }}
      />
    );

  const label = (p: SocialAccount['platform']) =>
    platforms.data.find((x) => x.platform === p)?.label ?? p.toLowerCase();
  const failure = setDefault.error ?? connect.error;

  return (
    <section
      id="channels"
      aria-labelledby="channels-heading"
      className="mt-10 max-w-2xl scroll-mt-20 rounded-xl border border-zinc-200 p-4 dark:border-zinc-800"
    >
      <h2 id="channels-heading" className="font-semibold">
        Social accounts
      </h2>
      <p className="mt-1 text-sm text-zinc-500">
        The accounts connected to this project. Its videos can only be published here, and other
        projects cannot use them. Ticked accounts are pre-selected when you publish.
      </p>
      {notice ? (
        <p
          role="status"
          className="mt-3 rounded bg-emerald-50 p-2 text-sm text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200"
        >
          Connected {notice} to this project.
        </p>
      ) : null}
      {failure ? (
        <p role="alert" className="mt-3 text-sm text-red-700 dark:text-red-300">
          {errText(failure, 'Something went wrong. Try again.')}
        </p>
      ) : null}

      {accounts.data.length ? (
        <ul className="mt-4 space-y-2">
          {accounts.data.map((a) => (
            <AccountRow
              key={a.id}
              projectId={projectId}
              account={a}
              platformLabel={label(a.platform)}
              archived={archived}
              defaultBusy={setDefault.isPending}
              onDefault={(isDefault) => {
                setDefault.mutate({ accountId: a.id, isDefault });
              }}
            />
          ))}
        </ul>
      ) : (
        <p className="mt-4 rounded-lg bg-zinc-100 p-3 text-sm dark:bg-zinc-800">
          No accounts connected yet. Connect the YouTube, Instagram or TikTok account this project
          publishes to.
        </p>
      )}

      {archived ? (
        <p className="mt-4 text-sm text-zinc-500">
          Restore the project to connect or change its accounts.
        </p>
      ) : (
        <>
          <h3 className="mt-5 text-sm font-medium">Connect an account</h3>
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
        </>
      )}
    </section>
  );
}

function AccountRow({
  projectId,
  account: a,
  platformLabel,
  archived,
  defaultBusy,
  onDefault,
}: {
  projectId: string;
  account: SocialAccount;
  platformLabel: string;
  archived: boolean;
  defaultBusy: boolean;
  onDefault: (v: boolean) => void;
}) {
  const check = useCheckAccount();
  const disconnect = useDisconnectFromProject(projectId);
  const connect = useConnect();
  const [confirming, setConfirming] = useState(false);
  const s = ACCOUNT_STATUS[a.status];
  const reconnect =
    a.status === 'EXPIRED' || a.status === 'REVOKED' || a.status === 'NEEDS_PERMISSIONS';
  const error = disconnect.error ?? check.error ?? connect.error;
  return (
    <li className="rounded-xl border border-zinc-200 p-2 text-sm dark:border-zinc-800">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-zinc-500">{platformLabel}</span>
        <span className="font-medium">{a.displayName}</span>
        {a.handle ? <span className="text-zinc-500">@{a.handle.replace(/^@/, '')}</span> : null}
        <Badge tone={s.tone}>{s.label}</Badge>
        <label className="ml-auto flex items-center gap-1 text-xs">
          <input
            type="checkbox"
            checked={a.isDefault}
            disabled={archived || defaultBusy}
            onChange={(e) => {
              onDefault(e.target.checked);
            }}
          />
          Pre-select
        </label>
      </div>
      {a.missingScopes.length ? (
        <p className="mt-1 text-amber-800 dark:text-amber-300">
          Missing permission{a.missingScopes.length > 1 ? 's' : ''}:{' '}
          {a.missingScopes.map((m) => m.label).join(', ')}. Reconnect and allow{' '}
          {a.missingScopes.length > 1 ? 'them' : 'it'} to publish.
        </p>
      ) : null}
      {a.lastError ? <p className="mt-1 text-red-700 dark:text-red-300">{a.lastError}</p> : null}
      {check.data?.limits?.privacy?.length ? (
        <p className="mt-1 text-xs text-zinc-500">
          Visibility options now: {check.data.limits.privacy.map(privacyLabel).join(', ')}
        </p>
      ) : null}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <span className="mr-auto text-xs text-zinc-500">
          Connected {formatDate(a.connectedAt)}
          {a.lastCheckedAt ? ` · checked ${formatDate(a.lastCheckedAt)}` : ''}
        </span>
        {reconnect && !archived ? (
          <Button
            type="button"
            disabled={connect.isPending}
            onClick={() => {
              connect.mutate({ platform: a.platform, projectId });
            }}
          >
            Reconnect
          </Button>
        ) : null}
        <Button
          type="button"
          variant="secondary"
          disabled={check.isPending}
          onClick={() => {
            check.mutate(a.id);
          }}
        >
          {check.isPending ? 'Checking…' : 'Check now'}
        </Button>
        {confirming ? (
          <>
            <Button
              type="button"
              variant="danger"
              disabled={disconnect.isPending}
              onClick={() => {
                disconnect.mutate(a.id, {
                  onSettled: () => {
                    setConfirming(false);
                  },
                });
              }}
            >
              Confirm disconnect
            </Button>
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setConfirming(false);
              }}
            >
              Keep
            </Button>
          </>
        ) : (
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              setConfirming(true);
            }}
          >
            Disconnect
          </Button>
        )}
      </div>
      {error ? (
        <p role="alert" className="mt-1 text-red-700 dark:text-red-300">
          {errText(error, 'Something went wrong. Try again.')}
        </p>
      ) : null}
    </li>
  );
}
