'use client';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useEffect, useId, useRef, useState } from 'react';
import { Icon } from '@/components/icons';
import { Button, Dialog } from '@/components/ui';
import { api } from '@/lib/api';
import { errorText, useUI } from '@/lib/store';

interface Me {
  id: string;
  email: string;
  name: string | null;
}

/** "Bijay Subedi" → "BS"; "bijay@x.com" → "B". */
export function initials(me: Pick<Me, 'email' | 'name'>) {
  const words = (me.name ?? '').trim().split(/\s+/).filter(Boolean);
  if (words.length) return (words[0]![0]! + (words.length > 1 ? words[words.length - 1]![0]! : '')).toUpperCase();
  return (me.email[0] ?? '?').toUpperCase();
}

/** A colour that stays the same for one person (from their id), picked from readable pairs. */
const AVATAR = ['bg-indigo-600', 'bg-violet-600', 'bg-sky-600', 'bg-emerald-600', 'bg-rose-600', 'bg-amber-600', 'bg-teal-600'];
const avatarTone = (id: string) => AVATAR[[...id].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % AVATAR.length]!;

export function Avatar({ me, size = 'md' }: { me: Me; size?: 'md' | 'lg' }) {
  return (
    <span
      aria-hidden="true"
      className={`flex shrink-0 items-center justify-center rounded-full font-semibold text-white ${avatarTone(me.id)} ${size === 'lg' ? 'h-12 w-12 text-base' : 'h-9 w-9 text-sm'}`}
    >
      {initials(me)}
    </span>
  );
}

/** Sidebar profile: avatar, name and email; opens a menu with profile, settings and sign out. */
export function ProfileMenu({ me, onSignOut, onNavigate }: { me: Me; onSignOut: () => void; onNavigate?: () => void }) {
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const menuId = useId();
  const box = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  // Close on outside click or Escape (focus goes back to the trigger).
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        trigger.current?.focus();
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    box.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const moveFocus = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const items = [...(box.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
    const i = items.indexOf(document.activeElement as HTMLElement);
    items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
  };

  const item =
    'flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-left text-sm text-slate-700 hover:bg-slate-100 focus:bg-slate-100 focus:outline-none';
  return (
    <div ref={box} className="relative">
      {open && (
        <div
          id={menuId}
          role="menu"
          aria-label="Account"
          onKeyDown={moveFocus}
          className="absolute bottom-full left-0 right-0 z-30 mb-2 rounded-xl border border-line bg-white p-1.5 shadow-lg"
        >
          <div className="flex items-center gap-3 px-3 py-2.5">
            <Avatar me={me} size="lg" />
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold">{me.name ?? 'Add your name'}</p>
              <p className="truncate text-xs text-muted">{me.email}</p>
            </div>
          </div>
          <div className="my-1 border-t border-line" />
          <button
            role="menuitem"
            className={item}
            onClick={() => {
              setOpen(false);
              setEditing(true);
            }}
          >
            <Icon name="user" className="h-4 w-4 text-slate-400" /> Edit profile
          </button>
          <Link
            role="menuitem"
            href="/settings"
            className={item}
            onClick={() => {
              setOpen(false);
              onNavigate?.();
            }}
          >
            <Icon name="gear" className="h-4 w-4 text-slate-400" /> Settings
          </Link>
          <div className="my-1 border-t border-line" />
          <button role="menuitem" className={`${item} text-rose-700 hover:bg-rose-50 focus:bg-rose-50`} onClick={onSignOut}>
            <Icon name="out" className="h-4 w-4" /> Sign out
          </button>
        </div>
      )}
      <button
        ref={trigger}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen(!open)}
        className={`flex w-full items-center gap-3 rounded-xl p-2 text-left transition hover:bg-slate-100 ${open ? 'bg-slate-100' : ''}`}
      >
        <Avatar me={me} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-ink">{me.name ?? 'Add your name'}</span>
          <span className="block truncate text-xs text-muted">My profile & settings</span>
        </span>
        <span aria-hidden="true" className="text-xs text-slate-400">
          ⋮
        </span>
        <span className="sr-only">Account menu</span>
      </button>
      {editing && <EditProfile me={me} onClose={() => setEditing(false)} />}
    </div>
  );
}

function EditProfile({ me, onClose }: { me: Me; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useUI((s) => s.toast);
  const [name, setName] = useState(me.name ?? '');
  const inputId = useId();
  const trimmed = name.trim();
  const save = useMutation({
    mutationFn: () => api.patch<Me>('/users/me', { name: trimmed }),
    onSuccess: (u) => {
      qc.setQueryData(['me'], (old: Me | undefined) => ({ ...(old ?? u), name: u.name }));
      toast('success', 'Profile saved');
      onClose();
    },
    onError: (e) => toast('error', errorText(e)),
  });
  return (
    <Dialog
      open
      title="Your profile"
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form={`${inputId}-form`} loading={save.isPending} disabled={!trimmed || trimmed.length > 120 || trimmed === (me.name ?? '')}>
            Save
          </Button>
        </>
      }
    >
      <form
        id={`${inputId}-form`}
        className="mt-4 space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (trimmed && trimmed.length <= 120) save.mutate();
        }}
      >
        <div className="flex items-center gap-3">
          <Avatar me={{ ...me, name: trimmed || null }} size="lg" />
          <p className="text-xs text-muted">Your initials are used as your picture.</p>
        </div>
        <label htmlFor={inputId} className="block">
          <span className="label">Display name</span>
          <input id={inputId} className="input" autoFocus maxLength={120} placeholder="e.g. Alex Rai" value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <div>
          <span className="label">Email</span>
          <p className="text-sm">{me.email}</p>
        </div>
        <p className="text-xs text-muted">
          Password and account deletion are in{' '}
          <Link href="/settings" className="text-brand hover:underline" onClick={onClose}>
            Settings
          </Link>
          .
        </p>
      </form>
    </Dialog>
  );
}
