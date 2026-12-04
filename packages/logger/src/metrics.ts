/**
 * Minimal Prometheus text-format registry (exposition format 0.0.4), no dependencies.
 * Counters and histograms live in process memory; `collect` callbacks add point-in-time
 * series (queue depth, DB aggregates) when the endpoint is scraped.
 */

export type Labels = Record<string, string>;
export interface Sample {
  labels?: Labels;
  value: number;
  /** Suffix appended to the metric name, e.g. `_sum` or `_count`. */
  suffix?: string;
}
export interface Family {
  name: string;
  help: string;
  type: 'counter' | 'gauge' | 'histogram';
  samples: Sample[];
}

const NAME_RE = /^[a-zA-Z_:][a-zA-Z0-9_:]*$/;
const LABEL_RE = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

const escapeLabel = (v: string) => v.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/"/g, '\\"');
const escapeHelp = (v: string) => v.replace(/\\/g, '\\\\').replace(/\n/g, '\\n');
const fmt = (n: number) => (Number.isNaN(n) ? 'NaN' : n === Infinity ? '+Inf' : n === -Infinity ? '-Inf' : String(n));
const key = (labels: Labels) =>
  Object.keys(labels)
    .sort()
    .map((k) => `${k}=${labels[k]}`)
    .join('\u0000');

function renderLabels(labels: Labels | undefined) {
  const entries = Object.entries(labels ?? {});
  if (!entries.length) return '';
  for (const [k] of entries) if (!LABEL_RE.test(k)) throw new Error(`Invalid label name: ${k}`);
  return `{${entries.map(([k, v]) => `${k}="${escapeLabel(v)}"`).join(',')}}`;
}

export function renderFamilies(families: Family[]): string {
  const out: string[] = [];
  for (const f of families) {
    if (!NAME_RE.test(f.name)) throw new Error(`Invalid metric name: ${f.name}`);
    out.push(`# HELP ${f.name} ${escapeHelp(f.help)}`, `# TYPE ${f.name} ${f.type}`);
    for (const s of f.samples) out.push(`${f.name}${s.suffix ?? ''}${renderLabels(s.labels)} ${fmt(s.value)}`);
  }
  return out.join('\n') + '\n';
}

export class Counter {
  private readonly values = new Map<string, { labels: Labels; value: number }>();
  constructor(
    readonly name: string,
    readonly help: string,
  ) {}
  inc(labels: Labels = {}, by = 1) {
    if (by < 0) throw new Error('Counters only go up');
    const k = key(labels);
    const cur = this.values.get(k);
    if (cur) cur.value += by;
    else this.values.set(k, { labels, value: by });
  }
  family(): Family {
    return { name: this.name, help: this.help, type: 'counter', samples: [...this.values.values()].map((v) => ({ labels: v.labels, value: v.value })) };
  }
}

export class Histogram {
  private readonly series = new Map<string, { labels: Labels; counts: number[]; sum: number; count: number }>();
  constructor(
    readonly name: string,
    readonly help: string,
    readonly buckets: number[] = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
  ) {
    if (buckets.some((b, i) => i > 0 && b <= buckets[i - 1]!)) throw new Error('Buckets must increase');
  }
  observe(labels: Labels, value: number) {
    const k = key(labels);
    let s = this.series.get(k);
    if (!s) this.series.set(k, (s = { labels, counts: this.buckets.map(() => 0), sum: 0, count: 0 }));
    this.buckets.forEach((b, i) => {
      if (value <= b) s.counts[i]!++;
    });
    s.sum += value;
    s.count++;
  }
  family(): Family {
    const samples: Sample[] = [];
    for (const s of this.series.values()) {
      this.buckets.forEach((b, i) => samples.push({ suffix: '_bucket', labels: { ...s.labels, le: fmt(b) }, value: s.counts[i]! }));
      samples.push({ suffix: '_bucket', labels: { ...s.labels, le: '+Inf' }, value: s.count });
      samples.push({ suffix: '_sum', labels: s.labels, value: s.sum });
      samples.push({ suffix: '_count', labels: s.labels, value: s.count });
    }
    return { name: this.name, help: this.help, type: 'histogram', samples };
  }
}

export class MetricsRegistry {
  /** A collector slower than this is reported as failed so one stuck dependency cannot stall the scrape. */
  constructor(private readonly collectTimeoutMs = 5_000) {}
  private readonly metrics: (Counter | Histogram)[] = [];
  private readonly collectors: (() => Promise<Family[]>)[] = [];

  counter(name: string, help: string) {
    const c = new Counter(name, help);
    this.metrics.push(c);
    return c;
  }
  histogram(name: string, help: string, buckets?: number[]) {
    const h = new Histogram(name, help, buckets);
    this.metrics.push(h);
    return h;
  }
  /** Scrape-time series. A failing collector is reported, not fatal, so one outage can't hide the rest. */
  collect(fn: () => Promise<Family[]>) {
    this.collectors.push(fn);
  }

  async render(): Promise<string> {
    const families = this.metrics.map((m) => m.family());
    const errors = new Counter('avs_metrics_collector_errors', 'Collectors that failed during this scrape');
    const results = await Promise.allSettled(this.collectors.map((c) => withTimeout(c(), this.collectTimeoutMs)));
    results.forEach((r, i) => (r.status === 'fulfilled' ? families.push(...r.value) : errors.inc({ collector: String(i) })));
    families.push({ ...errors.family(), type: 'gauge' });
    return renderFamilies(families);
  }
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Collector timed out after ${ms} ms`)), ms);
  });
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
}
