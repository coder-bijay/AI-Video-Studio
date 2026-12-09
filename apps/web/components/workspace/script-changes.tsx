'use client';
import type { StructuredScript } from '@avs/shared-types';

/** Owner's own script: the sentences fact checking took out, so nothing changes silently. */
export function ScriptChanges({ changes }: { changes: StructuredScript['changes'] }) {
  if (!changes?.length) return null;
  return (
    <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900" role="note">
      <p className="font-medium">
        {changes.length === 1 ? '1 sentence was' : `${changes.length} sentences were`} taken out of your script because no source backed them
      </p>
      <ul className="mt-2 space-y-1.5">
        {changes.map((c, i) => (
          <li key={i}>
            <span className="text-amber-800">Scene {c.scene}:</span> <s className="decoration-amber-700/60">{c.removed}</s>
            <span className="block text-xs text-amber-800">{c.reason}</span>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-amber-800">
        To keep one, add a source to that fact in the Fact-check step and write the script again, or type it back in a scene.
      </p>
    </div>
  );
}
