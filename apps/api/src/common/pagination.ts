/** Cursor pagination: query take+1 rows, return `take` and the next cursor. */
export function page<T extends { id: string }>(rows: T[], take: number) {
  const items = rows.slice(0, take);
  return { items, nextCursor: rows.length > take ? (items[items.length - 1]?.id ?? null) : null };
}
