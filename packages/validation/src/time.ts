/** Time-zone helpers for scheduling (P12-QA-04). Uses the runtime's IANA database via Intl. */

export function isValidTimeZone(tz: string): boolean {
  if (!tz || tz.length > 64) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

const parts = (d: Date, timeZone: string) => {
  const f = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  const o: Record<string, number> = {};
  for (const p of f.formatToParts(d)) if (p.type !== 'literal') o[p.type] = Number(p.value);
  return o as {
    year: number;
    month: number;
    day: number;
    hour: number;
    minute: number;
    second: number;
  };
};

/** Offset of a zone from UTC at an instant, in minutes (Asia/Kathmandu → 345). */
export function zoneOffsetMinutes(instant: Date, timeZone: string): number {
  const p = parts(instant, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return Math.round((asUtc - Math.floor(instant.getTime() / 1000) * 1000) / 60_000);
}

const LOCAL = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/;

export type LocalTimeResult =
  { ok: true; utc: Date; ambiguous: boolean } | { ok: false; reason: 'INVALID' | 'NONEXISTENT' };

/**
 * Converts a wall-clock time in a zone (`2026-12-10T09:00`) to UTC.
 * - A time skipped by a DST jump (02:30 on a spring-forward night) does not exist: NONEXISTENT.
 * - A time that happens twice (fall-back night) is ambiguous: the earlier one is used.
 */
export function localTimeToUtc(local: string, timeZone: string): LocalTimeResult {
  const m = LOCAL.exec(local);
  if (!m || !isValidTimeZone(timeZone)) return { ok: false, reason: 'INVALID' };
  const [y, mo, d, h, mi, s] = m.slice(1).map((x) => Number((x as string | undefined) ?? 0)) as [
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  const wall = Date.UTC(y, mo - 1, d, h, mi, s);
  const check = new Date(wall);
  if (check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d || h > 23 || mi > 59 || s > 59)
    return { ok: false, reason: 'INVALID' };
  // Try the offsets in force a day either side; keep candidates that map back to the same wall time.
  const offsets = new Set([
    zoneOffsetMinutes(new Date(wall - 86_400_000), timeZone),
    zoneOffsetMinutes(new Date(wall), timeZone),
    zoneOffsetMinutes(new Date(wall + 86_400_000), timeZone),
  ]);
  const hits = [...offsets]
    .map((off) => new Date(wall - off * 60_000))
    .filter((u) => {
      const p = parts(u, timeZone);
      return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) === wall;
    })
    .sort((a, b) => a.getTime() - b.getTime());
  const first = hits[0];
  if (!first) return { ok: false, reason: 'NONEXISTENT' };
  return { ok: true, utc: first, ambiguous: hits.length > 1 };
}

/** `2026-12-10 09:00 (Asia/Kathmandu, UTC+05:45)` for logs and confirmations. */
export function formatInZone(instant: Date, timeZone: string): string {
  const p = parts(instant, timeZone);
  const off = zoneOffsetMinutes(instant, timeZone);
  const sign = off < 0 ? '-' : '+';
  const a = Math.abs(off);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${String(p.year)}-${pad(p.month)}-${pad(p.day)} ${pad(p.hour)}:${pad(p.minute)} (${timeZone}, UTC${sign}${pad(Math.floor(a / 60))}:${pad(a % 60)})`;
}
