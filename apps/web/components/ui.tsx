'use client';
import {
  cloneElement,
  isValidElement,
  useEffect,
  useId,
  useRef,
  type ButtonHTMLAttributes,
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
} from 'react';
import { useUI } from '@/lib/store';
import type { JobState } from '@/lib/api';
import { humanize } from '@/lib/labels';

export function Button({
  variant = 'primary',
  loading,
  className = '',
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' | 'danger' | 'ghost'; loading?: boolean }) {
  // A second click right after the first (a double click, an impatient re-click) is ignored, and
  // so is any click while the action is still running.
  const lastClick = useRef(0);
  const onClick = rest.onClick;
  const guarded: ButtonHTMLAttributes<HTMLButtonElement>['onClick'] = onClick
    ? (e) => {
        const now = Date.now();
        if (loading || now - lastClick.current < 800) {
          e.preventDefault();
          return;
        }
        lastClick.current = now;
        onClick(e);
      }
    : undefined;
  const styles = {
    primary: 'bg-brand text-white hover:bg-indigo-700',
    secondary: 'border border-line bg-white text-ink hover:bg-slate-50',
    danger: 'bg-rose-600 text-white hover:bg-rose-700',
    ghost: 'text-muted hover:bg-slate-100',
  }[variant];
  return (
    <button
      {...rest}
      onClick={guarded}
      aria-busy={loading || undefined}
      disabled={rest.disabled || loading}
      className={`inline-flex items-center justify-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-50 ${styles} ${className}`}
    >
      {loading && <Spinner small />}
      {children}
    </button>
  );
}

export function Card({ title, actions, children, className = '' }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-xl border border-line bg-white p-5 shadow-sm ${className}`}>
      {(title || actions) && (
        <header className="mb-4 flex items-center justify-between gap-3">
          {title && <h2 className="text-base font-semibold">{title}</h2>}
          {actions}
        </header>
      )}
      {children}
    </section>
  );
}

export function Spinner({ small }: { small?: boolean }) {
  return (
    <span
      role="status"
      aria-label="Loading"
      className={`inline-block animate-spin rounded-full border-2 border-current border-t-transparent ${small ? 'h-3.5 w-3.5' : 'h-6 w-6 text-brand'}`}
    />
  );
}

export function Loading() {
  return (
    <div className="flex justify-center py-16">
      <Spinner />
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed border-line px-6 py-12 text-center">
      <p className="font-medium">{title}</p>
      {children && <div className="mt-2 text-sm text-muted">{children}</div>}
    </div>
  );
}

export function ErrorBox({ error }: { error: unknown }) {
  return (
    <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
      {error instanceof Error ? error.message : 'Something went wrong'}
    </div>
  );
}

const TONES: Record<string, string> = {
  green: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  amber: 'bg-amber-50 text-amber-800 ring-amber-200',
  red: 'bg-rose-50 text-rose-700 ring-rose-200',
  blue: 'bg-indigo-50 text-indigo-700 ring-indigo-200',
  gray: 'bg-slate-100 text-slate-600 ring-slate-200',
};
const STATUS_TONE: Record<string, keyof typeof TONES> = {
  VERIFIED: 'green',
  NOT_APPLICABLE: 'gray',
  PARTIALLY_VERIFIED: 'amber',
  UNVERIFIED: 'amber',
  OUTDATED: 'amber',
  NEEDS_HUMAN_REVIEW: 'blue',
  CONTRADICTED: 'red',
  COMPLETED: 'green',
  READY: 'green',
  PUBLISHED: 'green',
  APPROVED: 'green',
  FINALIZED: 'green',
  CONNECTED: 'green',
  SCHEDULED: 'blue',
  FAILED: 'red',
  REJECTED: 'red',
  REVOKED: 'red',
  EXPIRED: 'amber',
  CANCELLED: 'gray',
  RUNNING: 'blue',
  QUEUED: 'gray',
  PENDING: 'gray',
  RENDERING: 'blue',
  GENERATING_ASSETS: 'blue',
  VALIDATING: 'blue',
  UPLOADING: 'blue',
  AWAITING_REVIEW: 'amber',
  HIGH: 'red',
  MEDIUM: 'amber',
  LOW: 'green',
};
export function Badge({ children, tone }: { children: ReactNode; tone?: keyof typeof TONES }) {
  const raw = String(children);
  const t = tone ?? STATUS_TONE[raw] ?? 'gray';
  return (
    <span
      className={`inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${TONES[t]}`}
      title={raw !== humanize(raw) ? raw : undefined}
    >
      {humanize(raw)}
    </span>
  );
}

export function Progress({ job }: { job: JobState | null }) {
  if (!job) return null;
  return (
    <div className="space-y-1">
      <div className="flex justify-between text-xs text-muted" aria-live="polite">
        <span>{job.message ?? job.status}</span>
        <Badge>{job.status}</Badge>
      </div>
      <div
        className="h-1.5 overflow-hidden rounded-full bg-slate-100"
        role="progressbar"
        aria-label={job.message ?? 'Progress'}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(job.progress)}
      >
        <div className={`h-full transition-all ${job.status === 'FAILED' ? 'bg-rose-500' : 'bg-brand'}`} style={{ width: `${job.progress}%` }} />
      </div>
      {job.error && (
        <p role="alert" className="text-xs text-rose-700">
          {job.error}
        </p>
      )}
    </div>
  );
}

export function Toasts() {
  const { toasts, dismiss } = useUI();
  const toast = (t: (typeof toasts)[number]) => (
    <button
      key={t.id}
      onClick={() => dismiss(t.id)}
      aria-label={`${t.text} (dismiss)`}
      className={`block max-w-sm rounded-lg px-4 py-3 text-left text-sm text-white shadow-lg ${t.kind === 'error' ? 'bg-rose-700' : t.kind === 'success' ? 'bg-emerald-700' : 'bg-slate-800'}`}
    >
      {t.text}
    </button>
  );
  // Errors interrupt a screen reader; everything else waits for a pause. Both regions always exist so announcements are not lost.
  return (
    <div className="fixed bottom-4 right-4 z-50 space-y-2">
      <div role="alert" aria-live="assertive" className="space-y-2">
        {toasts.filter((t) => t.kind === 'error').map(toast)}
      </div>
      <div role="status" aria-live="polite" className="space-y-2">
        {toasts.filter((t) => t.kind !== 'error').map(toast)}
      </div>
    </div>
  );
}

/** A labelled control. An error is announced and tied to the control (aria-invalid + aria-describedby). */
export function Field({ label, error, children }: { label: string; error?: string; children: ReactNode }) {
  const errorId = useId();
  const control =
    error && isValidElement(children)
      ? cloneElement(children as ReactElement<Record<string, unknown>>, { 'aria-invalid': true, 'aria-describedby': errorId })
      : children;
  return (
    <label className="block">
      <span className="label">{label}</span>
      {control}
      {error && (
        <span id={errorId} role="alert" className="mt-1 block text-xs text-rose-700">
          {error}
        </span>
      )}
    </label>
  );
}

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Accessible modal: Tab stays inside, Escape closes, focus returns to the opener. */
export function Dialog({
  open,
  title,
  onClose,
  children,
  footer,
  size = 'md',
  describedBy,
}: {
  open: boolean;
  title: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  size?: 'md' | 'xl';
  describedBy?: string;
}) {
  const titleId = useId();
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    return () => opener?.focus();
  }, [open]);
  if (!open) return null;
  const trap = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      onClose();
      return;
    }
    if (e.key !== 'Tab' || !panel.current) return;
    const items = [...panel.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
    if (!items.length) return;
    const first = items[0]!;
    const last = items[items.length - 1]!;
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };
  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={describedBy}
      onKeyDown={trap}
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div ref={panel} className={`max-h-[92vh] w-full overflow-y-auto rounded-xl bg-white p-6 shadow-xl ${size === 'xl' ? 'max-w-4xl' : 'max-w-md'}`}>
        <h3 id={titleId} className="text-lg font-semibold">
          {title}
        </h3>
        {children}
        {footer && <div className="mt-6 flex flex-wrap justify-end gap-2">{footer}</div>}
      </div>
    </div>
  );
}

/** Accessible confirmation dialog: modal, focus starts on Cancel, Tab stays inside, Escape closes, focus returns to the opener. */
export function ConfirmDialog({
  open,
  title,
  children,
  confirmLabel,
  onConfirm,
  onClose,
  loading,
  danger,
}: {
  open: boolean;
  title: string;
  children: ReactNode;
  confirmLabel: string;
  onConfirm: () => void;
  onClose: () => void;
  loading?: boolean;
  danger?: boolean;
}) {
  const bodyId = useId();
  return (
    <Dialog
      open={open}
      title={title}
      onClose={onClose}
      describedBy={bodyId}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} autoFocus>
            Cancel
          </Button>
          <Button variant={danger ? 'danger' : 'primary'} onClick={onConfirm} loading={loading}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div id={bodyId} className="mt-3 text-sm text-muted">
        {children}
      </div>
    </Dialog>
  );
}
