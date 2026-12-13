import { describe, expect, it } from 'vitest';
import { evidenceExcerpts, extractMetadata, htmlToText, specExcerpts } from './extract.js';
import { FetchFailedError, type FetchedPage } from './net/safe-fetch.js';
import { normalizeUrl } from './net/url.js';
import { buildResearchPlan } from './plan.js';
import { runResearch, USER_LINK } from './pipeline.js';
import { StaticSearchAdapter } from './search/static.js';

const rules = { minSourcesPerClaim: 1, minIndependentSourcesHighRisk: 2, maxSourceAgeDays: null };
const html = (title: string, body: string, published?: string) =>
  `<html lang="en"><head><title>${title}</title><meta property="og:site_name" content="${title} Site">${
    published ? `<meta property="article:published_time" content="${published}">` : ''
  }<script>var x = "cats purr secret";</script></head><body><nav>Menu</nav><p>${body}</p></body></html>`;

const pages: Record<string, FetchedPage> = {};
const page = (url: string, body: string, contentType = 'text/html'): void => {
  pages[normalizeUrl(url)] = {
    url,
    finalUrl: url,
    status: 200,
    contentType,
    body,
    redirects: [url],
  };
};
const fetchPage = (url: string) => {
  const p = pages[normalizeUrl(url)];
  return p ? Promise.resolve(p) : Promise.reject(new FetchFailedError('HTTP 404', 404));
};

describe('buildResearchPlan (P05-BE-03, P05-QA-02)', () => {
  it('scales source counts and independence with risk', () => {
    const low = buildResearchPlan({
      topic: 'why cats purr',
      category: 'ANIMALS_NATURE',
      contentType: 'FACTUAL',
      riskLevel: 'LOW',
      rules,
    });
    const high = buildResearchPlan({
      topic: 'vitamin c and colds',
      category: 'SCIENCE_TECHNOLOGY',
      contentType: 'FACTUAL',
      riskLevel: 'HIGH',
      rules,
      riskSignals: ['HEALTH_MEDICAL'],
    });
    expect(low).toMatchObject({ minSources: 1, minIndependentSites: 1, maxSourceAgeDays: null });
    expect(high).toMatchObject({ minSources: 3, minIndependentSites: 2, maxSourceAgeDays: 1825 });
    expect(high.preferredDomains).toContain('nih.gov');
  });

  it('never goes below the project rules', () => {
    const p = buildResearchPlan({
      topic: 'x',
      category: 'OTHER',
      contentType: 'FACTUAL',
      riskLevel: 'LOW',
      rules: { minSourcesPerClaim: 4, minIndependentSourcesHighRisk: 2, maxSourceAgeDays: 90 },
      riskSignals: ['BREAKING_NEWS'],
    });
    expect(p).toMatchObject({ minSources: 4, maxSourceAgeDays: 30 });
  });

  it('prefers category-appropriate sources and excludes social platforms', () => {
    const p = buildResearchPlan({
      topic: 'Classic 350 mileage',
      category: 'AUTOMOTIVE_PRODUCTS',
      contentType: 'OPINION',
      riskLevel: 'MEDIUM',
      rules,
      entities: ['Royal Enfield'],
    });
    expect(p.preferredSourceTypes[0]).toContain('manufacturer');
    expect(p.excludedDomains).toContain('youtube.com');
    expect(p.queries).toContain('Royal Enfield Classic 350 mileage');
    expect(p.maxSourceAgeDays).toBe(1095);
  });
});

describe('extraction', () => {
  it('reads metadata and visible text only', () => {
    const h = html(
      'Cats',
      'Cats purr at a frequency of 25 to 150 hertz when content.',
      '2024-05-01T00:00:00Z',
    );
    expect(extractMetadata(h)).toMatchObject({
      title: 'Cats',
      publisher: 'Cats Site',
      publishedAt: '2024-05-01T00:00:00.000Z',
      language: 'en',
    });
    const text = htmlToText(h);
    expect(text).not.toContain('secret');
    expect(text).not.toContain('Menu');
  });

  it('drops footnote markers and the gaps inline markup leaves before punctuation', () => {
    const text = htmlToText(
      '<p>He studied the <a href="/s">sky</a>, and its <b>blue hue</b> .' +
        '<sup class="reference"><a href="#c4">[4]</a></sup> It scatters light.' +
        '<sup>[<i>citation needed</i>]</sup> A list [1, 2] stays.</p>',
    );
    expect(text).toBe(
      'He studied the sky, and its blue hue. It scatters light. A list [1, 2] stays.',
    );
  });

  it('quotes source sentences verbatim and never invents one', () => {
    const text =
      'Cats purr by vibrating their laryngeal muscles very quickly. The weather was nice today in town. Purring in cats may also help with healing bones.';
    const ex = evidenceExcerpts(text, 'why do cats purr');
    expect(ex.length).toBeGreaterThan(0);
    for (const e of ex) expect(text).toContain(e);
    expect(ex.join(' ')).not.toContain('weather');
    expect(
      evidenceExcerpts('Totally unrelated content about the stock market and bonds.', 'cats purr'),
    ).toEqual([]);
  });
});

describe('specExcerpts (spec-sheet evidence)', () => {
  // A dealer page: two models, upper-case labels run straight into their values.
  const dealer = htmlToText(
    '<html><body>' +
      '<nav><a>KTM 250 Adventure</a></nav>' +
      '<h3><span>KTM</span> 250 Adventure</h3><h2>#DARE2ADV</h2><ul>' +
      '<li><span>ENGINE CAPACITY </span>249.07 cc</li>' +
      '<li><span>POWER </span>31 PS @ 9250</li>' +
      '<li><span>RIDER AIDS </span>Offroad ABS, Ride-by-wire</li>' +
      '<li><span>KERB WEIGHT </span>177 Kg</li></ul>' +
      '<p>Booking Form</p>' +
      '<h3><span>KTM</span> 390 Adventure</h3><h2>GO ADVENTURE</h2><ul>' +
      '<li><span>ENGINE CAPACITY </span>398.63 cc</li>' +
      '<li><span>POWER </span>46 PS @ 8500 rpm</li>' +
      '<li><span>KERB WEIGHT </span>182 Kg</li></ul>' +
      '</body></html>',
  );

  it('keeps each row of the subject table, in the page own words', () => {
    const ex = specExcerpts(dealer, 'KTM 250 Adventure review', 'Adventure – KTM Nepal');
    expect(ex).toEqual([
      'KTM 250 Adventure #DARE2ADV – ENGINE CAPACITY: 249.07 cc',
      'KTM 250 Adventure #DARE2ADV – POWER: 31 PS @ 9250',
      'KTM 250 Adventure #DARE2ADV – RIDER AIDS: Offroad ABS, Ride-by-wire',
      'KTM 250 Adventure #DARE2ADV – KERB WEIGHT: 177 Kg',
    ]);
    // Every value is verbatim page text.
    for (const e of ex) expect(dealer).toContain(e.split(': ').slice(1).join(': '));
  });

  it("never lets another model's table support the subject", () => {
    const ex = specExcerpts(dealer, 'KTM 250 Adventure review', null).join('\n');
    expect(ex).not.toContain('398.63');
    expect(ex).not.toContain('182 Kg');
    expect(specExcerpts(dealer, 'KTM 390 Adventure review', null).join('\n')).toContain(
      '398.63 cc',
    );
  });

  it('reads label / value lines and names the subject from the page title', () => {
    const text = htmlToText(
      '<html><body><p>Technical Details</p>' +
        '<div>Displacement</div><div>249.07 cm³</div>' +
        '<div>Power</div><div>31 PS</div>' +
        '<div>Transmission</div><div>6-speed</div></body></html>',
    );
    expect(
      specExcerpts(
        text,
        'KTM 250 Adventure overview',
        '2025 KTM 250 ADVENTURE - ALL ROADS. ALL ACTION | KTM',
      ),
    ).toEqual([
      '2025 KTM 250 ADVENTURE – Displacement: 249.07 cm³',
      '2025 KTM 250 ADVENTURE – Power: 31 PS',
      '2025 KTM 250 ADVENTURE – Transmission: 6-speed',
    ]);
    // Without anything naming the subject, a table is not evidence.
    expect(specExcerpts(text, 'KTM 250 Adventure overview', 'Specs | Some Shop')).toEqual([]);
  });

  it('ignores prose, navigation and short lists', () => {
    const prose = htmlToText(
      '<p>The KTM 250 Adventure is a light adventure bike.</p><p>Price</p><p>2 colours</p>',
    );
    expect(specExcerpts(prose, 'KTM 250 Adventure', 'KTM 250 Adventure')).toEqual([]);
  });
});

describe('runResearch (P05-BE-02/04/05, P05-QA-01)', () => {
  const plan = buildResearchPlan({
    topic: 'why cats purr',
    category: 'ANIMALS_NATURE',
    contentType: 'FACTUAL',
    riskLevel: 'MEDIUM',
    rules: { ...rules, maxSourceAgeDays: 3650 },
  });
  const purr =
    'Cats purr using their laryngeal muscles, and scientists think cats purr to communicate and to self-soothe.';
  page('https://en.wikipedia.org/wiki/Purr', html('Purr', purr, '2025-01-01T00:00:00Z'));
  page(
    'https://www.si.edu/cats',
    html(
      'Smithsonian',
      `Research shows cats purr at low frequencies. ${purr}`,
      '2024-06-01T00:00:00Z',
    ),
  );
  page('https://mirror.example.net/purr', html('Purr', purr, '2025-01-01T00:00:00Z')); // same content as Wikipedia
  page(
    'https://old.example.org/cats',
    html('Old', purr.replace('scientists', 'early naturalists'), '2001-01-01T00:00:00Z'),
  );
  page(
    'https://offtopic.example.com/',
    html('Stocks', 'Bond yields rose sharply this quarter across most markets.'),
  );
  const search = new StaticSearchAdapter({
    cats: [
      { url: 'https://offtopic.example.com/', title: 'Stocks', snippet: '' },
      { url: 'https://en.wikipedia.org/wiki/Purr?utm_source=x', title: 'Purr', snippet: '' },
      { url: 'https://en.wikipedia.org/wiki/Purr#Mechanism', title: 'Purr (dup)', snippet: '' },
      { url: 'https://mirror.example.net/purr', title: 'Mirror', snippet: '' },
      { url: 'https://www.si.edu/cats', title: 'Smithsonian', snippet: '' },
      { url: 'https://old.example.org/cats', title: 'Old', snippet: '' },
      { url: 'https://dead.example.com/page', title: 'Dead link', snippet: '' },
      { url: 'https://www.youtube.com/watch?v=abc', title: 'Video', snippet: '' },
    ],
  });

  it("reads the user's own links first, with the same checks as search results", async () => {
    page(
      'https://ridgeway.example.com/trail-x',
      html('Trail X', 'Cats purr using their laryngeal muscles, says the Trail X team.'),
    );
    const out = await runResearch(
      {
        ...plan,
        maxSourcesToFetch: 1,
        sourceUrls: [
          'https://ridgeway.example.com/trail-x',
          'https://gone.example.com/page',
          'https://www.youtube.com/watch?v=mine',
        ],
      },
      { search, fetchPage, now: () => new Date('2026-12-01T00:00:00Z') },
    );
    const linked = out.sources.filter((s) => s.query === USER_LINK);
    expect(linked.map((s) => [s.site, s.status, s.provider])).toEqual([
      ['example.com', 'OK', 'user-link'],
      ['example.com', 'INACCESSIBLE', 'user-link'],
      ['youtube.com', 'BLOCKED', 'user-link'],
    ]);
    expect(linked[0]?.excerpts.join(' ')).toMatch(/laryngeal/);
    // The user's links do not use up the search budget.
    expect(out.sources.some((s) => s.query !== USER_LINK)).toBe(true);
  });

  it('collects sources with full provenance and classifies problems', async () => {
    const out = await runResearch(plan, {
      search,
      fetchPage,
      now: () => new Date('2026-12-01T00:00:00Z'),
    });
    const by = (site: string) => out.sources.find((s) => s.site === site);

    expect(by('wikipedia.org')).toMatchObject({
      status: 'OK',
      publisher: 'Purr Site',
      publishedAt: '2025-01-01T00:00:00.000Z',
      httpStatus: 200,
      provider: 'static',
      preferred: true,
    });
    const wiki = by('wikipedia.org');
    expect(wiki?.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(wiki?.contentHash).toMatch(/^[0-9a-f]{64}$/);
    expect(wiki?.retrievedAt).toBe('2026-12-01T00:00:00.000Z');
    // URL duplicate (fragment/tracking) and content duplicate (mirror) are merged, not counted twice.
    expect(wiki?.duplicates).toEqual(
      expect.arrayContaining(['en.wikipedia.org/wiki/Purr', 'mirror.example.net/purr']),
    );
    expect(out.sources.filter((s) => s.site === 'example.net')).toHaveLength(0);

    expect(by('example.org')).toMatchObject({ status: 'STALE' });
    expect(by('example.com')?.status).toBe('NO_EVIDENCE');
    const dead = out.sources.find((s) => s.url.includes('dead.example.com'));
    expect(dead).toMatchObject({ status: 'INACCESSIBLE', httpStatus: 404, excerpts: [] });
    expect(by('youtube.com')).toMatchObject({ status: 'BLOCKED', excerpts: [] });

    expect(out).toMatchObject({ usable: 2, independentSites: 2, meetsPlan: true });
  });

  it('reports gaps instead of padding with weak sources', async () => {
    const strict = { ...plan, minSources: 4, minIndependentSites: 3 };
    const out = await runResearch(strict, {
      search,
      fetchPage,
      now: () => new Date('2026-12-01T00:00:00Z'),
    });
    expect(out.meetsPlan).toBe(false);
    expect(out.gaps).toEqual([
      'Only 2 usable source(s); 4 needed',
      'Only 2 independent site(s); 3 needed',
    ]);
  });

  it('every excerpt is quoted from the fetched page', async () => {
    const out = await runResearch(plan, {
      search,
      fetchPage,
      now: () => new Date('2026-12-01T00:00:00Z'),
    });
    for (const s of out.sources)
      for (const e of s.excerpts) expect(pages[normalizeUrl(s.url)]?.body).toContain(e);
  });

  it('survives a failing search provider', async () => {
    const broken = { provider: 'broken', search: () => Promise.reject(new Error('down')) };
    const out = await runResearch(plan, { search: broken, fetchPage });
    expect(out).toMatchObject({ usable: 0, meetsPlan: false });
  });
});

describe('research fixes (live test, Dec 2026)', () => {
  it('decodes curly quotes and double-encoded entities', async () => {
    const { decodeEntities } = await import('./extract.js');
    expect(decodeEntities('brand&rsquo;s')).toBe('brand’s');
    expect(decodeEntities('brand&amp;rsquo;s')).toBe('brand’s');
    expect(decodeEntities('A &amp; B')).toBe('A & B');
  });
  it('reads dateModified from JSON-LD', async () => {
    const { extractMetadata } = await import('./extract.js');
    const m = extractMetadata(
      '<script type="application/ld+json">{"datePublished":"2005-09-04T00:00:00Z","dateModified":"2026-11-30T10:00:00Z"}</script>',
    );
    expect(m.modifiedAt).toBe('2026-11-30T10:00:00.000Z');
  });
  it('ignores framing words and years when matching the topic', async () => {
    const { keywords, evidenceExcerpts } = await import('./extract.js');
    expect(keywords("Hero Xpulse 210 Nepal 2026 buyer's guide")).toEqual([
      'hero',
      'xpulse',
      '210',
      'nepal',
    ]);
    const text = 'The Hero Xpulse 210 has a 210cc liquid-cooled engine and a six-speed gearbox.';
    expect(evidenceExcerpts(text, "Hero Xpulse 210 Nepal 2026 buyer's guide")).toEqual([text]);
  });
  it('searches with a cleaned video title', async () => {
    const { searchableTitle } = await import('./plan.js');
    expect(searchableTitle('Xpulse 210 Nepal 2026: Price, Mileage, Pros & Cons (Auto)')).toBe(
      'Xpulse 210 Nepal 2026 Price, Mileage, Pros & Cons',
    );
  });
  it('merges search providers and survives one failing', async () => {
    const { CombinedSearchAdapter } = await import('./search/brave.js');
    const s = new CombinedSearchAdapter([
      { provider: 'a', search: () => Promise.reject(new Error('quota')) },
      {
        provider: 'b',
        search: () =>
          Promise.resolve([
            { url: 'https://x.com/p', title: 'P', snippet: '' },
            { url: 'https://x.com/p/', title: 'P again', snippet: '' },
          ]),
      },
    ]);
    expect((await s.search('q')).map((r) => r.title)).toEqual(['P']);
  });
});
