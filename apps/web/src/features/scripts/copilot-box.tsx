'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import type { ScriptContent } from './api';
import { COPILOT_EXAMPLES, runCopilot } from './copilot';

/**
 * "Tell the editor": plain instructions become timeline edits, applied together as one undo step.
 * Rule-based (no AI, nothing invented); what it cannot follow is explained, never guessed.
 */
export function TellTheEditor({
  content,
  onApply,
}: {
  content: ScriptContent;
  onApply: (next: ScriptContent) => void;
}) {
  const [text, setText] = useState('');
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const submit = () => {
    const r = runCopilot(content, text);
    if (!r.ok) {
      setResult({ ok: false, message: r.error });
      return;
    }
    onApply(r.content);
    setText('');
    setResult({ ok: true, message: `${r.done.join(' · ')}. Undo brings it back.` });
  };
  return (
    <form
      className="rounded-lg border border-dashed border-zinc-300 p-3 text-sm dark:border-zinc-700"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <label htmlFor="tell-the-editor" className="font-medium">
        Tell the editor
      </label>
      <div className="mt-1 flex gap-2">
        <input
          id="tell-the-editor"
          type="text"
          value={text}
          maxLength={500}
          list="tell-the-editor-examples"
          placeholder="e.g. delete scene 3, make scene 2 6 seconds and use fades"
          onChange={(e) => {
            setText(e.target.value);
            setResult(null);
          }}
          className="min-w-0 flex-1 rounded-lg border border-zinc-300 bg-white px-2 py-1 dark:border-zinc-700 dark:bg-zinc-900"
        />
        <datalist id="tell-the-editor-examples">
          {COPILOT_EXAMPLES.map((ex) => (
            <option key={ex} value={ex} />
          ))}
        </datalist>
        <Button type="submit" variant="secondary" disabled={!text.trim()}>
          Apply
        </Button>
      </div>
      {result ? (
        <p
          role={result.ok ? 'status' : 'alert'}
          className={`mt-1 text-xs ${result.ok ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400'}`}
        >
          {result.message}
        </p>
      ) : (
        <p className="mt-1 text-xs text-zinc-500">
          Scenes, lengths, order, transitions, music, looks, sounds, on-screen text and title.
          Several at once, in order; spoken words never change.
        </p>
      )}
    </form>
  );
}
