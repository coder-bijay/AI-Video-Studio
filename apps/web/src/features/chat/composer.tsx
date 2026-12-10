'use client';

import { ApiError } from '@uvs/api-client';
import type { Language } from '@uvs/shared-types';
import { PROMPT_MAX } from '@uvs/validation';
import { useId, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { LANGUAGE_LABELS } from '@/lib/labels';
import type { SendInput } from './api';

const MAX_FILES = 3;
const MAX_CHARS = 100_000;
const MIME: Record<string, SendInput['attachments'][number]['mimeType']> = {
  txt: 'text/plain',
  md: 'text/markdown',
  csv: 'text/csv',
};

export function Composer({
  languages,
  disabled,
  disabledReason,
  onSend,
}: {
  languages: Language[];
  disabled: boolean;
  disabledReason?: string | undefined;
  onSend: (input: SendInput) => Promise<unknown>;
}) {
  const [content, setContent] = useState('');
  const [language, setLanguage] = useState<Language | ''>('');
  const [duration, setDuration] = useState('');
  const [files, setFiles] = useState<SendInput['attachments']>([]);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const ids = { msg: useId(), lang: useId(), dur: useId(), hint: useId() };

  const durationValid =
    duration === '' || (/^\d+$/.test(duration) && +duration >= 10 && +duration <= 600);

  async function addFiles(list: FileList | null) {
    setError(null);
    for (const f of Array.from(list ?? [])) {
      const ext = f.name.split('.').pop()?.toLowerCase() ?? '';
      const mimeType = MIME[ext];
      if (!mimeType) {
        setError(`${f.name}: only .txt, .md and .csv files can be attached`);
        continue;
      }
      const text = await f.text();
      if (text.length > MAX_CHARS) {
        setError(`${f.name} is too large (max ${String(MAX_CHARS / 1000)}k characters)`);
        continue;
      }
      setFiles((cur) =>
        cur.length >= MAX_FILES
          ? cur
          : [...cur.filter((x) => x.name !== f.name), { name: f.name, mimeType, text }],
      );
    }
    if (fileInput.current) fileInput.current.value = '';
  }

  const tooLong = content.trim().length > PROMPT_MAX;

  async function submit() {
    if (!content.trim() || !durationValid || disabled || tooLong) return;
    setSending(true);
    setError(null);
    try {
      await onSend({
        content: content.trim(),
        attachments: files,
        ...(language ? { language } : {}),
        ...(duration ? { durationSec: Number(duration) } : {}),
      });
      setContent('');
      setFiles([]);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not send the message.');
    } finally {
      setSending(false);
    }
  }

  return (
    <form
      className="border-t border-zinc-200 bg-white p-3 dark:border-zinc-800 dark:bg-zinc-900"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <label htmlFor={ids.msg} className="sr-only">
        Message
      </label>
      <textarea
        id={ids.msg}
        rows={3}
        value={content}
        placeholder="Describe the video you want, e.g. “A 60-second video for kids about why cats purr”"
        aria-describedby={ids.hint}
        onChange={(e) => {
          setContent(e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            void submit();
          }
        }}
        className="w-full resize-y rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/30 dark:border-zinc-700 dark:bg-zinc-900"
      />
      {files.length ? (
        <ul aria-label="Attachments" className="mt-2 flex flex-wrap gap-2">
          {files.map((f) => (
            <li
              key={f.name}
              className="flex items-center gap-1 rounded-full bg-zinc-100 py-0.5 pr-1 pl-2.5 text-xs dark:bg-zinc-800"
            >
              {f.name}
              <button
                type="button"
                aria-label={`Remove ${f.name}`}
                className="rounded-full px-1.5 hover:bg-zinc-200 dark:hover:bg-zinc-700"
                onClick={() => {
                  setFiles(files.filter((x) => x.name !== f.name));
                }}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="mt-2 flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1">
          <label htmlFor={ids.lang} className="text-xs text-zinc-500">
            Language
          </label>
          <select
            id={ids.lang}
            value={language}
            onChange={(e) => {
              setLanguage(e.target.value as Language | '');
            }}
            className="rounded-lg border border-zinc-300 bg-white px-2 py-1.5 text-sm dark:border-zinc-700 dark:bg-zinc-900"
          >
            <option value="">Auto</option>
            {languages.map((l) => (
              <option key={l} value={l}>
                {LANGUAGE_LABELS[l]}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor={ids.dur} className="text-xs text-zinc-500">
            Length (sec)
          </label>
          <input
            id={ids.dur}
            inputMode="numeric"
            placeholder="Auto"
            value={duration}
            aria-invalid={durationValid ? undefined : true}
            onChange={(e) => {
              setDuration(e.target.value);
            }}
            className="w-24 rounded-lg border border-zinc-300 bg-white px-2 py-1.5 text-sm aria-invalid:border-red-500 dark:border-zinc-700 dark:bg-zinc-900"
          />
        </div>
        <input
          ref={fileInput}
          type="file"
          accept=".txt,.md,.csv,text/plain,text/markdown,text/csv"
          multiple
          className="sr-only"
          id={`${ids.msg}-files`}
          onChange={(e) => void addFiles(e.target.files)}
        />
        <label
          htmlFor={`${ids.msg}-files`}
          className="cursor-pointer rounded-md px-2.5 py-1.5 text-sm text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
        >
          Attach text file
        </label>
        <Button
          type="submit"
          className="ml-auto"
          disabled={disabled || sending || !content.trim() || !durationValid || tooLong}
        >
          {sending ? 'Sending…' : 'Send'}
        </Button>
      </div>
      <p id={ids.hint} className="mt-1 flex gap-2 text-xs text-zinc-500">
        <span>
          {disabledReason ??
            (durationValid
              ? 'Ctrl/⌘ + Enter to send. Paste a whole script if you have one. Attachments: up to 3 text files.'
              : 'Length must be 10–600 seconds.')}
        </span>
        {content.length > PROMPT_MAX * 0.75 ? (
          <span
            className={`ml-auto tabular-nums ${tooLong ? 'text-red-600 dark:text-red-400' : ''}`}
          >
            {content.trim().length.toLocaleString('en-US')} / {PROMPT_MAX.toLocaleString('en-US')}
            {tooLong ? ' (too long: shorten it or attach it as a file)' : ''}
          </span>
        ) : null}
      </p>
      {error ? (
        <p role="alert" className="mt-1 text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      ) : null}
    </form>
  );
}
