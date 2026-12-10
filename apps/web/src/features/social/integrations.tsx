'use client';

import { ApiError } from '@uvs/api-client';
import Link from 'next/link';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Icon, type IconName } from '@/components/ui/icons';
import { ErrorState, LoadingState } from '@/components/ui/states';
import { formatDate } from '@/lib/labels';
import { useSession } from '@/features/auth/session';
import {
  type AccountStatus,
  type AppCredential,
  type PlatformInfo,
  type SocialAccountWithProjects,
  useAppCredentials,
  useCheckAccount,
  useConnect,
  useDeleteAppCredential,
  useDisconnect,
  useSaveAppCredential,
  usePlatforms,
  useSocialAccounts,
  type SocialPlatform,
} from './api';

/** Generic icon and colour per platform (not the platforms' own logos). */
const PLATFORM_ART: Record<SocialPlatform, { icon: IconName; bg: string }> = {
  YOUTUBE: { icon: 'play', bg: 'linear-gradient(135deg,#f87171,#b91c1c)' },
  INSTAGRAM: { icon: 'camera', bg: 'linear-gradient(135deg,#fbbf24,#db2777,#7c3aed)' },
  TIKTOK: { icon: 'music', bg: 'linear-gradient(135deg,#22d3ee,#1a1633,#ff5c8a)' },
};

export const ACCOUNT_STATUS: Record<
  AccountStatus,
  { label: string; tone: 'green' | 'amber' | 'red' | 'neutral' }
> = {
  CONNECTED: { label: 'Connected', tone: 'green' },
  NEEDS_PERMISSIONS: { label: 'Missing permissions', tone: 'amber' },
  EXPIRED: { label: 'Expired — reconnect', tone: 'red' },
  REVOKED: { label: 'Access removed — reconnect', tone: 'red' },
  ERROR: { label: 'Problem', tone: 'red' },
  DISCONNECTED: { label: 'Disconnected', tone: 'neutral' },
};

/** Readable names for the platforms' visibility codes. */
export const PRIVACY_LABELS: Record<string, string> = {
  public: 'Public',
  unlisted: 'Unlisted',
  private: 'Private',
  PUBLIC_TO_EVERYONE: 'Everyone',
  MUTUAL_FOLLOW_FRIENDS: 'Friends',
  FOLLOWER_OF_CREATOR: 'Followers',
  SELF_ONLY: 'Only me',
};
export const privacyLabel = (p: string) => PRIVACY_LABELS[p] ?? p;

const mb = (b: number) =>
  b >= 1024 ** 3
    ? `${String(Math.round(b / 1024 ** 3))} GB`
    : `${String(Math.round(b / 1024 ** 2))} MB`;
/** Server settings each platform's app needs (see docs/SOCIAL-SETUP.md). */
const SETUP_ENV: Record<PlatformInfo['platform'], string[]> = {
  YOUTUBE: ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'],
  INSTAGRAM: ['INSTAGRAM_CLIENT_ID', 'INSTAGRAM_CLIENT_SECRET'],
  TIKTOK: ['TIKTOK_CLIENT_KEY', 'TIKTOK_CLIENT_SECRET'],
};

const dur = (s: number) => (s >= 60 ? `${String(Math.round(s / 60))} min` : `${String(s)} s`);

/** Integrations (PRD §9): connected social accounts, their status and each platform's rules. */
export function Integrations({ notice }: { notice?: string | null }) {
  const platforms = usePlatforms();
  const accounts = useSocialAccounts();
  if (platforms.isPending || accounts.isPending) return <LoadingState label="Loading accounts" />;
  if (platforms.isError || accounts.isError)
    return (
      <ErrorState
        message="Could not load connected accounts."
        onRetry={() => {
          void platforms.refetch();
          void accounts.refetch();
        }}
      />
    );
  return (
    <div className="space-y-6">
      {notice ? (
        <p
          role="status"
          className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200"
        >
          {notice}
        </p>
      ) : null}
      {platforms.data.map((p) => (
        <PlatformCard
          key={p.platform}
          info={p}
          accounts={accounts.data.filter((a) => a.platform === p.platform)}
        />
      ))}
    </div>
  );
}

function PlatformCard({
  info,
  accounts,
}: {
  info: PlatformInfo;
  accounts: SocialAccountWithProjects[];
}) {
  const connect = useConnect();
  const c = info.capabilities;
  return (
    <section
      aria-labelledby={`p-${info.platform}`}
      className="rounded-2xl border border-zinc-200/80 bg-white p-5 shadow-[0_1px_2px_rgb(16_13_34/0.04)] dark:border-zinc-800 dark:bg-zinc-900"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <span
            className="grid size-11 shrink-0 place-items-center rounded-xl text-white"
            style={{ background: PLATFORM_ART[info.platform].bg }}
          >
            <Icon name={PLATFORM_ART[info.platform].icon} className="size-5" />
          </span>
          <div>
            <h2
              id={`p-${info.platform}`}
              className="flex items-center gap-2 font-display text-lg font-bold"
            >
              {info.label} {info.mode === 'mock' ? <Badge tone="amber">test mode</Badge> : null}
            </h2>
            <p className="text-xs text-zinc-500">{info.api}</p>
          </div>
        </div>
        {info.configured ? (
          <Button
            type="button"
            variant={accounts.length ? 'secondary' : 'primary'}
            disabled={connect.isPending}
            onClick={() => {
              connect.mutate({ platform: info.platform });
            }}
          >
            {accounts.length ? 'Connect another account' : `Connect ${info.label}`}
          </Button>
        ) : (
          <Badge>Not set up on this server</Badge>
        )}
      </div>
      {connect.isError ? (
        <p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-300">
          {connect.error instanceof ApiError
            ? connect.error.message
            : 'Could not start connecting.'}
        </p>
      ) : null}

      <AppKeys info={info} />

      <details className="mt-3 text-sm" open={!info.configured}>
        <summary className="cursor-pointer font-medium">Developer app setup</summary>
        <div className="mt-2 space-y-1 text-xs text-zinc-600 dark:text-zinc-400">
          <p>
            Register this exact redirect address in the {info.label} developer console:{' '}
            <code className="rounded-lg bg-zinc-100 px-1 break-all dark:bg-zinc-800">
              {info.redirectUri}
            </code>
          </p>
          <p>
            Then set{' '}
            {SETUP_ENV[info.platform].map((e, i) => (
              <span key={e}>
                {i ? ' and ' : ''}
                <code className="rounded-lg bg-zinc-100 px-1 dark:bg-zinc-800">{e}</code>
              </span>
            ))}{' '}
            on the API and publishing worker, plus{' '}
            <code className="rounded-lg bg-zinc-100 px-1 dark:bg-zinc-800">ENCRYPTION_KEY</code>, or
            have an admin paste the keys under App keys above. Step-by-step guide:{' '}
            <code>docs/SOCIAL-SETUP.md</code>.
          </p>
          <p>
            {info.configured
              ? info.mode === 'mock'
                ? 'Status: test mode (stand-in accounts, nothing is posted).'
                : 'Status: set up.'
              : 'Status: not set up yet.'}
          </p>
        </div>
      </details>

      {accounts.length ? (
        <ul className="mt-4 space-y-2">
          {accounts.map((a) => (
            <AccountRow key={a.id} account={a} />
          ))}
        </ul>
      ) : null}

      <div className="mt-4 grid gap-4 text-sm md:grid-cols-2">
        <div>
          <h3 className="mb-1 font-medium">What you can publish</h3>
          <ul className="space-y-0.5 text-xs text-zinc-600 dark:text-zinc-400">
            <li>
              Length {dur(c.minDurationSec)}–{dur(c.maxDurationSec)}, up to {mb(c.maxSizeBytes)}
            </li>
            {c.titleMax ? <li>Title up to {c.titleMax} characters</li> : null}
            <li>
              Caption up to {c.captionMax} characters, {c.hashtagsMax} hashtags
            </li>
            <li>
              {c.privacy.length
                ? `Visibility: ${c.privacy.map(privacyLabel).join(', ')}`
                : info.platform === 'TIKTOK'
                  ? 'Visibility options come from your account each time'
                  : 'No visibility setting'}
            </li>
            <li>
              {c.nativeScheduling
                ? 'Scheduling: held by the platform'
                : 'Scheduling: we send it at the chosen time'}
            </li>
            <li>
              {c.customThumbnail
                ? 'Custom thumbnail'
                : c.coverFrame
                  ? 'Cover chosen from a frame'
                  : 'Thumbnail chosen by the platform'}
            </li>
          </ul>
        </div>
        <div>
          <h3 className="mb-1 font-medium">Requirements</h3>
          <ul className="list-disc space-y-0.5 pl-4 text-xs text-zinc-600 dark:text-zinc-400">
            {info.requirements.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
          <p className="mt-1 text-xs">
            Permissions asked: {info.requiredScopes.map((s) => info.scopeLabels[s] ?? s).join(', ')}{' '}
            ·{' '}
            <a
              href={info.docsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="text-indigo-700 hover:underline dark:text-indigo-300"
            >
              Platform docs
            </a>
          </p>
        </div>
      </div>
    </section>
  );
}

function AccountRow({ account: a }: { account: SocialAccountWithProjects }) {
  const check = useCheckAccount();
  const disconnect = useDisconnect();
  const connect = useConnect();
  const [confirming, setConfirming] = useState(false);
  const [allProjects, setAllProjects] = useState(false);
  const shownProjects = allProjects ? a.projects : a.projects.slice(0, 5);
  const s = ACCOUNT_STATUS[a.status];
  const reconnect =
    a.status === 'EXPIRED' || a.status === 'REVOKED' || a.status === 'NEEDS_PERMISSIONS';
  return (
    <li className="rounded-xl border border-zinc-200 p-3 text-sm dark:border-zinc-800">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{a.displayName}</span>
        {a.handle ? <span className="text-zinc-500">@{a.handle.replace(/^@/, '')}</span> : null}
        {a.accountType ? (
          <span className="text-xs text-zinc-500">{a.accountType.toLowerCase()}</span>
        ) : null}
        <Badge tone={s.tone}>{s.label}</Badge>
        <span className="ml-auto flex flex-wrap gap-2">
          {reconnect ? (
            <Button
              type="button"
              onClick={() => {
                connect.mutate({ platform: a.platform });
              }}
              disabled={connect.isPending}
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
                  disconnect.mutate(a.id);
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
        </span>
      </div>
      {a.missingScopes.length ? (
        <p className="mt-2 text-amber-800 dark:text-amber-300">
          Missing permission{a.missingScopes.length > 1 ? 's' : ''}:{' '}
          {a.missingScopes.map((m) => m.label).join(', ')}. Reconnect and allow{' '}
          {a.missingScopes.length > 1 ? 'them' : 'it'} to publish.
        </p>
      ) : null}
      {a.lastError ? <p className="mt-1 text-red-700 dark:text-red-300">{a.lastError}</p> : null}
      <p className="mt-1 text-xs">
        {a.projects.length ? (
          <>
            Posts for:{' '}
            {shownProjects.map((p, i) => (
              <span key={p.id}>
                {i ? ', ' : ''}
                <Link
                  href={`/projects/${p.id}/settings#channels`}
                  className="text-indigo-700 hover:underline dark:text-indigo-300"
                >
                  {p.name}
                </Link>
                {p.archived ? ' (archived)' : ''}
              </span>
            ))}
            {a.projects.length > shownProjects.length ? (
              <button
                type="button"
                className="ml-1 text-indigo-700 hover:underline dark:text-indigo-300"
                onClick={() => {
                  setAllProjects(true);
                }}
              >
                and {a.projects.length - shownProjects.length} more
              </button>
            ) : null}
          </>
        ) : (
          <span className="text-amber-800 dark:text-amber-300">
            Not used by any project yet. Add it in a project&apos;s settings under Channels.
          </span>
        )}
      </p>
      <p className="mt-1 text-xs text-zinc-500">
        Connected {formatDate(a.connectedAt)}
        {a.lastCheckedAt ? ` · checked ${formatDate(a.lastCheckedAt)}` : ''}
        {a.tokenExpiresAt ? ` · access renews before ${formatDate(a.tokenExpiresAt)}` : ''}
      </p>
      {check.data?.limits?.privacy?.length ? (
        <p className="mt-1 text-xs text-zinc-500">
          Visibility options now: {check.data.limits.privacy.map(privacyLabel).join(', ')}
          {check.data.limits.maxDurationSec
            ? ` · max ${dur(check.data.limits.maxDurationSec)}`
            : ''}
        </p>
      ) : null}
      {disconnect.isError || check.isError ? (
        <p role="alert" className="mt-1 text-red-700 dark:text-red-300">
          Something went wrong. Try again.
        </p>
      ) : null}
    </li>
  );
}

/** Where to create each platform's developer app. */
const CONSOLE_URL: Record<PlatformInfo['platform'], string> = {
  YOUTUBE: 'https://console.cloud.google.com/apis/credentials',
  INSTAGRAM: 'https://developers.facebook.com/apps',
  TIKTOK: 'https://developers.tiktok.com/apps',
};

/**
 * Admins enter a platform's app keys here once (Phase 24): saved encrypted on the server and used by
 * every service within half a minute. After that anyone can connect accounts with one click.
 */
function AppKeys({ info }: { info: PlatformInfo }) {
  const session = useSession();
  const isAdmin = !!session.data?.isAdmin;
  const creds = useAppCredentials(isAdmin);
  const save = useSaveAppCredential();
  const remove = useDeleteAppCredential();
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  if (!isAdmin || info.mode === 'mock') return null;
  const c: AppCredential | undefined = creds.data?.find((x) => x.platform === info.platform);
  if (!c) return null;
  const input =
    'mt-1 w-full rounded border border-zinc-300 px-2 py-1 text-sm dark:border-zinc-700 dark:bg-zinc-900';
  return (
    <div className="mt-3 rounded-xl border border-zinc-200 p-3 text-sm dark:border-zinc-800">
      <p className="font-medium">App keys (admin)</p>
      {c.source === 'env' ? (
        <p className="mt-1 text-xs text-zinc-600 dark:text-zinc-400">
          Set in the server&apos;s environment (<code>{c.envNames.join(', ')}</code>), which takes
          priority. Client ID: <code>{c.clientId}</code>
        </p>
      ) : (
        <form
          className="mt-2 space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate(
              { platform: info.platform, clientId, clientSecret },
              {
                onSuccess: () => {
                  setClientSecret('');
                },
              },
            );
          }}
        >
          <ol className="list-decimal space-y-1 pl-5 text-xs text-zinc-600 dark:text-zinc-400">
            <li>
              Create an app at{' '}
              <a
                className="underline"
                href={CONSOLE_URL[info.platform]}
                target="_blank"
                rel="noreferrer"
              >
                the {info.label} developer console
              </a>
              .
            </li>
            <li>
              Add this redirect address:{' '}
              <code className="rounded-lg bg-zinc-100 px-1 break-all dark:bg-zinc-800">
                {c.redirectUri}
              </code>{' '}
              <button
                type="button"
                className="underline"
                onClick={() => void navigator.clipboard.writeText(c.redirectUri)}
              >
                Copy
              </button>
            </li>
            <li>Paste its client ID and secret below. They are stored encrypted.</li>
          </ol>
          {c.source === 'saved' ? (
            <p className="text-xs text-emerald-700 dark:text-emerald-300">
              Saved{c.updatedAt ? ` ${formatDate(c.updatedAt)}` : ''}. Client ID:{' '}
              <code>{c.clientId}</code>. Enter both fields again to replace them.
            </p>
          ) : null}
          <label className="block text-xs text-zinc-500">
            {info.platform === 'TIKTOK' ? 'Client key' : 'Client ID'}
            <input
              className={input}
              value={clientId}
              autoComplete="off"
              onChange={(e) => {
                setClientId(e.target.value);
              }}
            />
          </label>
          <label className="block text-xs text-zinc-500">
            Client secret
            <input
              className={input}
              type="password"
              value={clientSecret}
              autoComplete="new-password"
              onChange={(e) => {
                setClientSecret(e.target.value);
              }}
            />
          </label>
          <div className="flex gap-2">
            <Button type="submit" disabled={save.isPending || !clientId || !clientSecret}>
              {save.isPending ? 'Saving…' : 'Save keys'}
            </Button>
            {c.source === 'saved' ? (
              <Button
                type="button"
                variant="secondary"
                disabled={remove.isPending}
                onClick={() => {
                  if (window.confirm(`Remove the ${info.label} app keys?`))
                    remove.mutate(info.platform);
                }}
              >
                Remove
              </Button>
            ) : null}
          </div>
          {save.isError ? (
            <p role="alert" className="text-xs text-red-700 dark:text-red-300">
              {save.error instanceof ApiError ? save.error.message : 'Could not save the keys.'}
            </p>
          ) : null}
          {save.isSuccess ? (
            <p role="status" className="text-xs text-emerald-700 dark:text-emerald-300">
              Saved. Connecting works within half a minute.
            </p>
          ) : null}
        </form>
      )}
    </div>
  );
}
