// `lw perf compare`: the change of each median between two runs, with a change inside the larger
// spread of the two runs marked as noise.
import { join, resolve } from 'node:path';
import { LaunchwrightError, z } from '@launchwrighthq/kernel';
import { pathKind, readJsonOrNull } from '@launchwrighthq/kernel/fs';
import { HIGHER_IS_BETTER, METRICS, type MetricName } from './report.mts';
import type { MeasuredPage, Summary } from './summary.mts';
import { SUMMARY_SCHEMA } from './summary.mts';

const number = z.number();
const spread = z.object({ min: number, max: number });
const metricValues = z.object(Object.fromEntries(METRICS.map((m) => [m, number])) as Record<MetricName, typeof number>);
const metricSpreads = z.object(Object.fromEntries(METRICS.map((m) => [m, spread])) as Record<MetricName, typeof spread>);

/** The fields of `summary.json` that the compare reads. Other fields pass through unchecked. */
const summaryShape = z.looseObject({
  schema: z.literal(SUMMARY_SCHEMA),
  runId: z.string(),
  pages: z.array(
    z.discriminatedUnion('ok', [
      z.looseObject({ ok: z.literal(true), page: z.string(), median: z.looseObject({ metrics: metricValues }), spread: metricSpreads, runs: z.array(z.unknown()) }),
      z.looseObject({ ok: z.literal(false), page: z.string() }),
    ]),
  ),
});

/** `no-spread`: both runs measured the page once, so no spread tells noise from a change. */
export type Verdict = 'noise' | 'better' | 'worse' | 'no-spread';

export interface CompareRow {
  page: string;
  metric: MetricName;
  a: number;
  b: number;
  /** `b - a`. */
  change: number;
  /** The larger spread (max minus min) of the two runs. */
  spread: number;
  verdict: Verdict;
}

export interface Comparison {
  a: string;
  b: string;
  rows: CompareRow[];
  /** Pages that only one of the two runs measured. */
  onlyA: string[];
  onlyB: string[];
}

/** The verdict of one change: noise inside the spread, else better or worse in the direction of the metric. */
export function verdict(metric: MetricName, change: number, spread: number): Verdict {
  if (change === 0 || Math.abs(change) < spread) return 'noise';
  const up = change > 0;
  return up === HIGHER_IS_BETTER.has(metric) ? 'better' : 'worse';
}

const round = (n: number): number => Math.round(n * 1000) / 1000;

/** The rows of every metric of every page that both runs measured. */
export function compareSummaries(a: Summary, b: Summary): Comparison {
  const measured = (s: Summary): Map<string, MeasuredPage> => new Map(s.pages.filter((p): p is MeasuredPage => p.ok).map((p) => [p.page, p]));
  const pagesA = measured(a);
  const pagesB = measured(b);
  const rows: CompareRow[] = [];
  for (const [page, pa] of pagesA) {
    const pb = pagesB.get(page);
    if (pb === undefined) continue;
    const single = pa.runs.length === 1 && pb.runs.length === 1;
    for (const metric of METRICS) {
      const va = pa.median.metrics[metric];
      const vb = pb.median.metrics[metric];
      const spread = round(Math.max(pa.spread[metric].max - pa.spread[metric].min, pb.spread[metric].max - pb.spread[metric].min));
      const change = round(vb - va);
      rows.push({ page, metric, a: va, b: vb, change, spread, verdict: single ? 'no-spread' : verdict(metric, change, spread) });
    }
  }
  return {
    a: a.runId,
    b: b.runId,
    rows,
    onlyA: [...pagesA.keys()].filter((p) => !pagesB.has(p)),
    onlyB: [...pagesB.keys()].filter((p) => !pagesA.has(p)),
  };
}

/**
 * Reads the summary of a run: a `summary.json` file, a run folder, or a run id under
 * `<root>/.lw/perf/`. Throws `perf.compare.read` when none holds a summary.
 */
export async function readSummary(root: string, ref: string): Promise<Summary> {
  const candidates = ref.endsWith('.json') ? [resolve(root, ref)] : [resolve(root, ref, 'summary.json'), join(root, '.lw', 'perf', ref, 'summary.json')];
  for (const file of candidates) {
    if ((await pathKind(file)) !== 'file') continue;
    const parsed = summaryShape.safeParse(await readJsonOrNull(file));
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const field = issue === undefined || issue.path.length === 0 ? '(root)' : issue.path.join('.');
      throw new LaunchwrightError('perf.compare.read', `perf.compare.read: ${file} is not a summary.json of lw perf run; field ${field}: ${issue?.message ?? 'invalid'}`, {
        cause: parsed.error,
        context: { file, field },
      });
    }
    return parsed.data as unknown as Summary;
  }
  throw new LaunchwrightError('perf.compare.read', `perf.compare.read: no summary.json for ${ref}; pass a run folder, its summary.json or a run id of .lw/perf/`, {
    context: { ref, looked: candidates },
  });
}
