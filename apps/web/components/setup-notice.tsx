'use client';
import { setupGaps, useGlobalSettings, type SetupGap } from '@/lib/setup';

/** One amber box listing what the server is missing, so failures later are not a surprise. */
export function SetupNotice({ only }: { only?: SetupGap['key'][] }) {
  const g = useGlobalSettings();
  const gaps = setupGaps(g.data).filter((x) => !only || only.includes(x.key));
  if (!gaps.length) return null;
  return (
    <div role="note" className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
      <p className="font-medium">Some features are not set up on the server yet</p>
      <ul className="mt-1.5 space-y-1">
        {gaps.map((x) => (
          <li key={x.key}>
            <b>{x.title}.</b> {x.effect} <span className="text-amber-800/80">{x.fix}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
