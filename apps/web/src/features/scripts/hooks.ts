import type { ScriptContent } from './api';

/**
 * A/B hooks: swap hook option `i` in. The opening scene (the first HOOK scene, else the first
 * scene when it says the old hook) speaks the new line, and the old hook becomes an option, so
 * the swap can be undone by swapping back. On-screen text that was the old hook follows too.
 */
export function swapHook(c: ScriptContent, i: number): ScriptContent {
  const next = c.hookVariants[i];
  if (next === undefined) return c;
  const old = c.hook;
  let at = c.scenes.findIndex((s) => s.kind === 'HOOK');
  if (at < 0 && c.scenes[0]?.narration.trim() === old.trim()) at = 0;
  return {
    ...c,
    hook: next,
    hookVariants: c.hookVariants.map((v, n) => (n === i ? old : v)).filter((v) => v.trim()),
    scenes: c.scenes.map((s, n) =>
      n === at
        ? {
            ...s,
            narration: next,
            onScreenText: s.onScreenText.trim() === old.trim() ? next : s.onScreenText,
          }
        : s,
    ),
  };
}
