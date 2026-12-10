import type { ReactNode } from 'react';
import { Icon, type IconName } from './icons';

export function Spinner({ label = 'Loading' }: { label?: string }) {
  return (
    <span role="status" className="inline-flex items-center gap-2 text-sm text-zinc-500">
      <span
        aria-hidden
        className="size-4 animate-spin rounded-full border-2 border-zinc-300 border-t-indigo-600"
      />
      <span>{label}…</span>
    </span>
  );
}

export function LoadingState({ label }: { label?: string }) {
  return (
    <div className="flex min-h-40 items-center justify-center">
      <Spinner {...(label ? { label } : {})} />
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
  icon = 'sparkles',
}: {
  title: string;
  description?: string;
  action?: ReactNode;
  icon?: IconName;
}) {
  return (
    <div className="relative flex flex-col items-center justify-center gap-2 overflow-hidden rounded-2xl border border-dashed border-zinc-300 bg-white/70 px-6 py-12 text-center dark:border-zinc-700 dark:bg-zinc-900/40">
      <span
        aria-hidden
        className="pointer-events-none absolute -top-16 left-1/2 size-48 -translate-x-1/2 rounded-full bg-[radial-gradient(circle,rgb(99_102_241/0.14),transparent_70%)]"
      />
      <span className="relative mb-2 grid size-12 place-items-center rounded-2xl bg-gradient-to-br from-indigo-500 to-spark text-white shadow-[0_10px_24px_-10px_rgb(99_102_241/0.8)]">
        <Icon name={icon} className="size-6" />
      </span>
      <h3 className="relative font-display text-base font-bold">{title}</h3>
      {description ? (
        <p className="relative max-w-sm text-sm text-zinc-500">{description}</p>
      ) : null}
      {action ? <div className="relative mt-3">{action}</div> : null}
    </div>
  );
}

export function ErrorState({
  title = 'Something went wrong',
  message,
  onRetry,
}: {
  title?: string;
  message?: string;
  onRetry?: () => void;
}) {
  return (
    <div
      role="alert"
      className="flex flex-col gap-2 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200"
    >
      <p className="font-semibold">{title}</p>
      {message ? <p>{message}</p> : null}
      {onRetry ? (
        <button type="button" onClick={onRetry} className="self-start font-medium underline">
          Try again
        </button>
      ) : null}
    </div>
  );
}

export function PageHeader({
  title,
  description,
  actions,
  icon,
}: {
  title: string;
  description?: string | undefined;
  actions?: ReactNode;
  icon?: IconName;
}) {
  return (
    <div className="mb-7 flex flex-wrap items-start justify-between gap-4">
      <div className="flex min-w-0 items-start gap-3.5">
        {icon ? (
          <span className="mt-0.5 grid size-11 shrink-0 place-items-center rounded-xl bg-ink-900 text-white shadow-[0_8px_20px_-10px_rgb(16_13_34/0.8)] dark:bg-indigo-600">
            <Icon name={icon} className="size-5" />
          </span>
        ) : null}
        <div className="min-w-0">
          <h1 className="font-display text-3xl font-bold tracking-tight">{title}</h1>
          {description ? (
            <p className="mt-1 max-w-2xl text-sm text-zinc-500">{description}</p>
          ) : null}
        </div>
      </div>
      {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
    </div>
  );
}

/** Short heading for a studio page inside a video's tabs (the video's own header is above). */
export function StudioIntro({ title, description }: { title: string; description: string }) {
  return (
    <div className="mb-5">
      <h2 className="font-display text-xl font-bold">{title}</h2>
      <p className="mt-0.5 max-w-2xl text-sm text-zinc-500">{description}</p>
    </div>
  );
}
