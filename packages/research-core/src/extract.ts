/** Small, dependency-free HTML → metadata + text extraction for evidence. */

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  '#39': "'",
};

export function decodeEntities(s: string): string {
  return s
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+|#39);/gi, (m, n: string) => ENTITIES[n.toLowerCase()] ?? m);
}

const meta = (html: string, names: string[]): string | null => {
  for (const name of names) {
    const re = new RegExp(
      `<meta[^>]+(?:name|property|itemprop)=["']${name.replace(/[.:]/g, '\\$&')}["'][^>]*content=["']([^"']+)["']|<meta[^>]+content=["']([^"']+)["'][^>]*(?:name|property|itemprop)=["']${name.replace(/[.:]/g, '\\$&')}["']`,
      'i',
    );
    const m = re.exec(html);
    const v = m?.[1] ?? m?.[2];
    if (v) return decodeEntities(v).trim();
  }
  return null;
};

export interface PageMetadata {
  title: string | null;
  description: string | null;
  publisher: string | null;
  author: string | null;
  publishedAt: string | null;
  modifiedAt: string | null;
  language: string | null;
}

const isoDate = (v: string | null) => {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ||
    d.getFullYear() < 1900 ||
    d.getTime() > Date.now() + 86_400_000
    ? null
    : d.toISOString();
};

export function extractMetadata(html: string): PageMetadata {
  const title =
    meta(html, ['og:title', 'twitter:title']) ??
    decodeEntities(/<title[^>]*>([^<]*)<\/title>/i.exec(html)?.[1] ?? '').trim();
  const ldDate = /"datePublished"\s*:\s*"([^"]+)"/.exec(html)?.[1] ?? null;
  return {
    title: title || null,
    description: meta(html, ['description', 'og:description']),
    publisher: meta(html, ['og:site_name', 'application-name', 'publisher']),
    author: meta(html, ['author', 'article:author']),
    publishedAt: isoDate(
      meta(html, ['article:published_time', 'datePublished', 'date', 'dc.date', 'pubdate']) ??
        ldDate,
    ),
    modifiedAt: isoDate(meta(html, ['article:modified_time', 'dateModified', 'last-modified'])),
    language: /<html[^>]*\slang=["']([a-zA-Z-]+)["']/i.exec(html)?.[1]?.toLowerCase() ?? null,
  };
}

/** Visible text: drops scripts, styles, navigation chrome and markup. */
export function htmlToText(html: string): string {
  return decodeEntities(
    html
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<head\b[\s\S]*?<\/head>/gi, ' ')
      .replace(
        /<(script|style|noscript|svg|nav|header|footer|aside|form|iframe)\b[\s\S]*?<\/\1>/gi,
        ' ',
      )
      .replace(/<\/(p|div|li|h[1-6]|tr|section|article|br)>/gi, '\n')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim();
}

const STOP = new Set(
  'a an the and or of to in on for with is are was were be by at as it its this that from how why what do does'.split(
    ' ',
  ),
);
export const keywords = (s: string) =>
  [...new Set(s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])].filter(
    (w) => w.length > 2 && !STOP.has(w),
  );

/**
 * Extractive evidence summary: the source's own sentences that best match the topic, quoted
 * verbatim. Nothing is paraphrased or generated, so a summary can never invent a fact.
 */
export function evidenceExcerpts(text: string, topic: string, max = 3): string[] {
  const terms = keywords(topic);
  if (!terms.length) return [];
  const sentences = text
    .split(/(?<=[.!?।])\s+|\n/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 40 && s.length <= 400);
  return sentences
    .map((s, i) => {
      const lower = s.toLowerCase();
      return { s, i, score: terms.filter((t) => lower.includes(t)).length / terms.length };
    })
    .filter((x) => x.score >= 0.34)
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .slice(0, max)
    .sort((a, b) => a.i - b.i)
    .map((x) => x.s);
}
