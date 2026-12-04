'use client';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button, Card, Field } from '@/components/ui';
import { api } from '@/lib/api';
import { errorText, useUI } from '@/lib/store';

export const CONFIRM_PHRASE = 'DELETE MY ACCOUNT';

/** Phase 14 — permanent account deletion. Needs the password and the typed phrase; no browser dialogs. */
export function DeleteAccount() {
  const router = useRouter();
  const qc = useQueryClient();
  const toast = useUI((s) => s.toast);
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [phrase, setPhrase] = useState('');

  const remove = useMutation({
    mutationFn: () => api.del<{ jobId: string }>('/users/me', { password, confirm: phrase }),
    onSuccess: () => {
      qc.clear();
      toast('success', 'Your account is being deleted. You have been signed out.');
      router.replace('/login');
    },
    onError: (e) => toast('error', errorText(e)),
  });

  return (
    <Card title="Delete account">
      <div className="space-y-3 text-sm">
        <p className="text-muted">
          Permanently erases your projects, scripts, research, uploads, rendered videos, connected accounts and usage history. You are signed out everywhere at
          once. Videos already published to YouTube or other platforms stay there; remove them on the platform. This cannot be undone.
        </p>
        {!open ? (
          <Button variant="secondary" onClick={() => setOpen(true)}>
            Delete my account…
          </Button>
        ) : (
          <form
            className="grid max-w-md gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              remove.mutate();
            }}
          >
            <Field label="Current password">
              <input className="input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
            </Field>
            <Field label={`Type ${CONFIRM_PHRASE} to confirm`}>
              <input className="input font-mono" autoComplete="off" spellCheck={false} value={phrase} onChange={(e) => setPhrase(e.target.value)} />
            </Field>
            <div className="flex gap-2">
              <Button type="submit" variant="danger" disabled={!password || phrase !== CONFIRM_PHRASE} loading={remove.isPending}>
                Permanently delete
              </Button>
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setOpen(false);
                  setPassword('');
                  setPhrase('');
                }}
              >
                Cancel
              </Button>
            </div>
          </form>
        )}
      </div>
    </Card>
  );
}
