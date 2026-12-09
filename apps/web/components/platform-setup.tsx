'use client';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Button, Field } from '@/components/ui';
import { api } from '@/lib/api';
import { errorText, useUI } from '@/lib/store';

export interface PlatformApp {
  platform: 'YOUTUBE' | 'INSTAGRAM' | 'TIKTOK';
  /** saved = keys entered here; server = keys from the server's .env; null = not set up. */
  source: 'saved' | 'server' | null;
  clientId: string | null;
  redirectUri: string;
  redirectAllowed: boolean;
  setup: { consoleUrl: string; idLabel: string; secretLabel: string; steps: string[]; httpsOnly: boolean };
  requirements: string[];
}

/**
 * One-time developer-app setup for a platform: the steps, the redirect URL to paste into the
 * platform's console, and the two keys. The secret is write-only: it is never shown again.
 */
export function PlatformSetup({ app, name }: { app: PlatformApp; name: string }) {
  const toast = useUI((s) => s.toast);
  const qc = useQueryClient();
  const [open, setOpen] = useState(!app.source);
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const refresh = () => Promise.all(['platform-apps', 'platforms'].map((k) => qc.invalidateQueries({ queryKey: [k] })));

  const save = useMutation({
    mutationFn: () => api.put(`/platform-apps/${app.platform.toLowerCase()}`, { clientId: clientId.trim(), clientSecret: clientSecret.trim() }),
    onSuccess: () => {
      setClientId('');
      setClientSecret('');
      setOpen(false);
      toast('success', `${name} keys saved. You can connect accounts now.`);
      void refresh();
    },
    onError: (e) => toast('error', errorText(e)),
  });
  const remove = useMutation({
    mutationFn: () => api.del(`/platform-apps/${app.platform.toLowerCase()}`),
    onSuccess: () => {
      toast('info', `${name} keys removed`);
      void refresh();
    },
    onError: (e) => toast('error', errorText(e)),
  });
  const copy = () =>
    navigator.clipboard.writeText(app.redirectUri).then(
      () => toast('success', 'Redirect URL copied'),
      () => toast('error', 'Copy failed; select the address and copy it'),
    );

  return (
    <div className="mb-4 rounded-lg border border-line text-sm">
      <button type="button" className="flex w-full items-center justify-between px-3 py-2 text-left" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="font-medium">
          {app.source === 'saved' ? 'App keys saved' : app.source === 'server' ? 'App keys set by the server' : `Set up ${name} (one time)`}
        </span>
        <span className="text-muted">{open ? 'Hide' : app.source ? 'Change' : 'Show'}</span>
      </button>
      {app.source === 'saved' && app.clientId && (
        <p className="px-3 pb-2 text-xs text-muted">
          {app.setup.idLabel}: {short(app.clientId)}
        </p>
      )}

      {open && (
        <div className="space-y-3 border-t border-line px-3 py-3">
          {!app.redirectAllowed && (
            <p className="rounded-md bg-amber-50 p-2 text-xs text-amber-800">
              {name} only accepts https addresses, and this site runs on {new URL(app.redirectUri).origin}. Do this setup on your hosted site instead, so the
              redirect URL starts with https.
            </p>
          )}
          <ol className="list-decimal space-y-1.5 pl-5 text-muted">
            {app.setup.steps.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ol>
          <a className="inline-block text-xs font-medium text-indigo-700 hover:underline" href={app.setup.consoleUrl} target="_blank" rel="noreferrer noopener">
            Open the {name} developer console ↗
          </a>
          <div>
            <span className="label">Redirect URL (paste this into the console)</span>
            <div className="flex gap-2">
              <input className="input font-mono text-xs" readOnly value={app.redirectUri} aria-label="Redirect URL" onFocus={(e) => e.target.select()} />
              <Button type="button" variant="secondary" className="shrink-0" onClick={() => void copy()}>
                Copy
              </Button>
            </div>
          </div>
          <form
            className="space-y-2"
            autoComplete="off"
            onSubmit={(e) => {
              e.preventDefault();
              save.mutate();
            }}
          >
            <Field label={app.setup.idLabel}>
              <input
                className="input"
                value={clientId}
                onChange={(e) => setClientId(e.target.value)}
                autoComplete="off"
                spellCheck={false}
                required
                minLength={4}
              />
            </Field>
            <Field label={app.setup.secretLabel}>
              <input
                className="input"
                type="password"
                value={clientSecret}
                onChange={(e) => setClientSecret(e.target.value)}
                autoComplete="new-password"
                spellCheck={false}
                required
                minLength={4}
              />
            </Field>
            <p className="text-xs text-muted">Stored encrypted. The secret is never shown again; paste it again to change it.</p>
            <div className="flex flex-wrap gap-2">
              <Button type="submit" loading={save.isPending} disabled={!clientId.trim() || !clientSecret.trim()}>
                {app.source === 'saved' ? 'Replace keys' : 'Save keys'}
              </Button>
              {app.source === 'saved' && (
                <Button type="button" variant="ghost" loading={remove.isPending} onClick={() => remove.mutate()}>
                  Remove keys
                </Button>
              )}
            </div>
          </form>
          <details className="text-xs">
            <summary className="cursor-pointer text-muted hover:text-ink">Limits on {name}</summary>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-muted">
              {app.requirements.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          </details>
        </div>
      )}
    </div>
  );
}

const short = (id: string) => (id.length > 24 ? `${id.slice(0, 12)}…${id.slice(-8)}` : id);
