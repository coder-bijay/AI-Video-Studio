/** Small, dependency-free HTML → metadata + text extraction for evidence. */

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  '#39': "'",
  rsquo: '\u2019',
  lsquo: '\u2018',
  rdquo: '\u201d',
  ldquo: '\u201c',
  sbquo: '\u201a',
  bdquo: '\u201e',
  ndash: '\u2013',
  mdash: '\u2014',
  hellip: '\u2026',
  middot: '\u00b7',
  bull: '\u2022',
  times: '\u00d7',
  deg: '\u00b0',
  copy: '\u00a9',
  reg: '\u00ae',
  trade: '\u2122',
  euro: '\u20ac',
  pound: '\u00a3',
  yen: '\u00a5',
  cent: '\u00a2',
  frac12: '\u00bd',
  frac14: '\u00bc',
  frac34: '\u00be',
  shy: '',
  zwj: '\u200d',
  zwnj: '\u200c',
  thinsp: '\u2009',
  ensp: '\u2002',
  emsp: '\u2003',
};

const decodeOnce = (s: string) =>
  s
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z][a-z0-9]*|#39);/gi, (m, n: string) => ENTITIES[n.toLowerCase()] ?? m);

/**
 * Decodes HTML entities. Pages often encode twice ("&amp;rsquo;"), which one pass would leave as
 * "&rsquo;" in a quoted claim, so a second pass runs when the first left an entity behind.
 */
export function decodeEntities(s: string): string {
  const once = decodeOnce(s);
  return /&(?:[a-z][a-z0-9]*|#\d+|#x[0-9a-f]+);/i.test(once) ? decodeOnce(once) : once;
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
  // JSON-LD dateModified: Wikipedia and many news sites only state the last update here.
  const ldModified = /"dateModified"\s*:\s*"([^"]+)"/.exec(html)?.[1] ?? null;
  return {
    title: title || null,
    description: meta(html, ['description', 'og:description']),
    publisher: meta(html, ['og:site_name', 'application-name', 'publisher']),
    author: meta(html, ['author', 'article:author']),
    publishedAt: isoDate(
      meta(html, ['article:published_time', 'datePublished', 'date', 'dc.date', 'pubdate']) ??
        ldDate,
    ),
    modifiedAt: isoDate(
      meta(html, ['article:modified_time', 'dateModified', 'last-modified', 'og:updated_time']) ??
        ldModified,
    ),
    language: /<html[^>]*\slang=["']([a-zA-Z-]+)["']/i.exec(html)?.[1]?.toLowerCase() ?? null,
  };
}

const FOOTNOTE =
  /\[\s*(?:\d{1,3}|[a-z]|note \d{1,3}|citation needed|clarification needed|when\?|who\?|by whom\?|according to whom\?|dubious[^\]]{0,30}|failed verification|better source needed|edit)\s*\]/gi;

/** Visible text: drops scripts, styles, navigation chrome and markup. */
export function htmlToText(html: string): string {
  return (
    decodeEntities(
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
      // Footnote markers ("[4]", "[citation needed]", "[a]") are page furniture, not the claim.
      .replace(FOOTNOTE, ' ')
      .replace(/[ \t\f\v]+/g, ' ')
      // Inline markup leaves a space before punctuation ("blue hue , and"); close it up.
      .replace(/ ([,.;:!?)\]])/g, '$1')
      .replace(/([([]) /g, '$1')
      .replace(/\n\s*\n+/g, '\n')
      .trim()
  );
}

const STOP = new Set(
  'a an the and or of to in on for with is are was were be by at as it its this that from how why what do does'.split(
    ' ',
  ),
);
/**
 * Framing words in a video title ("buyer's guide", "honest review", "2026") that a source about
 * the subject rarely repeats. Matching on them made a maker's own product page score "no
 * passage matches the topic".
 */
const FRAMING = new Set(
  'guide guides buyer buyers buying review reviews honest complete ultimate full explained everything need know latest update updated vs versus worth should skip buy auto manual video'.split(
    ' ',
  ),
);
export const keywords = (s: string) =>
  [...new Set(s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])].filter(
    (w) => w.length > 2 && !STOP.has(w) && !FRAMING.has(w) && !/^(19|20)\d\d$/.test(w),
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

// Spec sheets are label/value rows ("ENGINE CAPACITY" / "249.07 cc"), not sentences, so the
// sentence extractor above never sees them. These helpers keep the rows, verbatim.
const LABEL = /^[\p{L}][\p{L}\p{N} ()/&.'’+-]{0,38}:?$/u;
const isLabel = (s: string) =>
  LABEL.test(s) && s.split(/\s+/).length <= 5 && !/[.!?]\s/.test(s) && !/\d{3,}/.test(s);
const isValue = (s: string) => s.length <= 120 && !/[.!?]\s+\p{Lu}/u.test(s);
const hasDigit = (s: string) => /\d/.test(s);

interface SpecRow {
  line: number;
  /** Last line the row uses (the value line, for two-line rows). */
  end: number;
  label: string;
  value: string;
}

const CAPS_WORD = /^[\p{Lu}(][\p{Lu}()&/+-]*\)?$/u;
/** "ENGINE CAPACITY 249.07 cc": an upper-case label run straight into its value. */
function capsRow(line: string): { label: string; value: string } | null {
  const words = line.split(/\s+/);
  let n = 0;
  while (n < Math.min(4, words.length - 1) && CAPS_WORD.test(words[n] ?? '')) n++;
  const label = words.slice(0, n).join(' ');
  const value = words.slice(n).join(' ');
  if (!n || label.replace(/[^\p{L}]/gu, '').length < 3 || !value || !isValue(value)) return null;
  return /[\p{Ll}\d]/u.test(words[n] ?? '') ? { label, value } : null;
}

/**
 * Rows as pages write them: "Label: value" (or "Label | value") on one line, "LABEL value" with
 * an upper-case label, or a short label line followed by a value line that starts with a number.
 */
function specRows(lines: string[]): SpecRow[] {
  const rows: SpecRow[] = [];
  for (let i = 0; i < lines.length; i++) {
    const inline = /^([^:|]{2,40})\s*[:|]\s+(.{1,120})$/.exec(lines[i] ?? '');
    if (inline?.[1] && inline[2] && isLabel(inline[1].trim()) && isValue(inline[2])) {
      rows.push({ line: i, end: i, label: inline[1].trim(), value: inline[2].trim() });
      continue;
    }
    const caps = capsRow(lines[i] ?? '');
    if (caps) {
      rows.push({ line: i, end: i, ...caps });
      continue;
    }
    const label = lines[i] ?? '';
    const value = lines[i + 1];
    if (value !== undefined && isLabel(label) && isValue(value) && /^\d/.test(value)) {
      rows.push({ line: i, end: i + 1, label: label.replace(/:$/, ''), value });
      i += 1;
    } else if (
      value !== undefined &&
      isLabel(label) &&
      label === label.toUpperCase() &&
      /\p{Lu}/u.test(label) &&
      isValue(value) &&
      value.includes(',') &&
      value !== value.toUpperCase()
    ) {
      // ALL-CAPS label with a listed value ("RIDER AIDS" / "Offroad ABS, Ride-by-wire").
      rows.push({ line: i, end: i + 1, label: label.replace(/:$/, ''), value });
      i += 1;
    }
  }
  return rows;
}

/**
 * Spec-table evidence: each row of a specification table that belongs to the topic's subject,
 * written as "<heading> – <label>: <value>" where heading, label and value are the page's own
 * words. Rows are grouped into tables (3+ consecutive rows); a table counts only when the text
 * just above it (or, failing that, the page title) names the subject, including any model
 * number in the topic, so a "390" table on the same page never supports a "250" claim.
 */
export function specExcerpts(
  text: string,
  topic: string,
  title: string | null,
  max = 24,
): string[] {
  const terms = keywords(topic);
  const numeric = terms.filter((t) => /\d/.test(t));
  const names = (s: string) => {
    const lower = s.toLowerCase();
    const words = new Set(lower.match(/[\p{L}\p{N}]+/gu) ?? []);
    const hit = terms.filter((t) => words.has(t)).length;
    return (
      hit >= Math.min(2, terms.length) &&
      hit / terms.length >= 0.34 &&
      numeric.every((n) => words.has(n))
    );
  };
  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  // A "row" that names the subject ("KTM 250 Adventure") is the table's heading, not a spec.
  const rows = specRows(lines).filter((r) => !names(`${r.label} ${r.value}`));
  const tables: SpecRow[][] = [];
  for (const r of rows) {
    const t = tables.at(-1);
    const last = t?.at(-1);
    if (t && last && r.line === last.end + 1) t.push(r);
    else tables.push([r]);
  }
  const out: string[] = [];
  const seen = new Set<string>();
  let floor = 0;
  for (const t of tables) {
    const first = t[0];
    const top = floor;
    floor = (t.at(-1)?.end ?? 0) + 1;
    if (t.length < 3 || !first || t.filter((r) => hasDigit(r.value)).length < 2) continue;
    // The heading: short lines right above the table (never inside an earlier one), up to 6 back.
    const above = lines
      .slice(Math.max(top, first.line - 6), first.line)
      .filter((l) => l.length <= 60 && !l.startsWith('-'));
    let heading = '';
    for (let k = above.length; k > 0; k--) {
      const candidate = above.slice(above.length - k).join(' ');
      if (names(candidate)) {
        // Trim leading lines that do not help name the subject.
        let start = above.length - k;
        while (start < above.length - 1 && names(above.slice(start + 1).join(' '))) start++;
        heading = above.slice(start).join(' ');
        break;
      }
    }
    // Else the page title, cut to the part that names the subject ("2025 KTM 250 ADVENTURE").
    if (!heading && title) heading = title.split(/\s+[|–—-]\s+/).find((p) => names(p)) ?? '';
    if (!heading) continue;
    for (const r of t) {
      const s = `${heading} – ${r.label}: ${r.value}`;
      if (s.length > 400 || seen.has(s)) continue;
      seen.add(s);
      out.push(s);
      if (out.length >= max) return out;
    }
  }
  return out;
}
