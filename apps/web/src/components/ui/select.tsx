import { forwardRef, type SelectHTMLAttributes, type TextareaHTMLAttributes, useId } from 'react';

const control =
  'rounded-lg border border-zinc-300 bg-white px-3 py-2.5 text-sm shadow-xs transition outline-none placeholder:text-zinc-400 hover:border-zinc-400 focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/15 aria-invalid:border-red-500 dark:border-zinc-700 dark:bg-zinc-900';

function FieldShell({
  id,
  label,
  error,
  hint,
  children,
}: {
  id: string;
  label: string;
  error?: string | undefined;
  hint?: string | undefined;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      {children}
      {hint && !error ? <p className="text-xs text-zinc-500">{hint}</p> : null}
      {error ? (
        <p id={`${id}-error`} className="text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export const SelectField = forwardRef<
  HTMLSelectElement,
  SelectHTMLAttributes<HTMLSelectElement> & {
    label: string;
    error?: string | undefined;
    hint?: string;
  }
>(function SelectField({ label, error, hint, id, children, ...props }, ref) {
  const auto = useId();
  const sid = id ?? auto;
  return (
    <FieldShell id={sid} label={label} error={error} hint={hint}>
      <select
        ref={ref}
        id={sid}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${sid}-error` : undefined}
        className={control}
        {...props}
      >
        {children}
      </select>
    </FieldShell>
  );
});

export const TextareaField = forwardRef<
  HTMLTextAreaElement,
  TextareaHTMLAttributes<HTMLTextAreaElement> & {
    label: string;
    error?: string | undefined;
    hint?: string;
  }
>(function TextareaField({ label, error, hint, id, ...props }, ref) {
  const auto = useId();
  const tid = id ?? auto;
  return (
    <FieldShell id={tid} label={label} error={error} hint={hint}>
      <textarea
        ref={ref}
        id={tid}
        rows={3}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${tid}-error` : undefined}
        className={control}
        {...props}
      />
    </FieldShell>
  );
});
