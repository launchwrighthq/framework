// The summary of a `lw perf run`: per page the median run, the spread of each metric and the
// findings of the median run. `summary.json` holds it, and `lw perf compare` reads it back.
import type { PerfForm } from '../config.mts';
import type { BudgetBreach } from './budgets.mts';
import { categoryScores, type Finding, type LcpFacts, type Lhr, lcpFacts, METRICS, type MetricName, type RunMetrics, findings, runMetrics } from './report.mts';

/** The version of the `summary.json` layout. */
export const SUMMARY_SCHEMA = 1;

/** The lowest and the highest value of one metric over the runs of a page. */
export interface Spread {
  min: number;
  max: number;
}

export interface MeasuredPage {
  page: string;
  url: string;
  ok: true;
  /** The 1-based number of the median run, and its metrics. */
  median: { run: number; metrics: RunMetrics };
  spread: Record<MetricName, Spread>;
  /** The metrics of each run, in run order. */
  runs: RunMetrics[];
  lcp: LcpFacts | null;
  findings: Finding[];
  /** The category scores of run 1, with every category when the run had `--all`. */
  categories: Record<string, number>;
  /** The file names of the JSON reports, then the HTML report of the median run, in the run folder. */
  reports: string[];
  html: string;
}

export interface FailedPage {
  page: string;
  url: string;
  ok: false;
  error: string;
  reports: string[];
}

export type PageSummary = MeasuredPage | FailedPage;

export interface Summary {
  schema: typeof SUMMARY_SCHEMA;
  runId: string;
  app: string | null;
  origin: string;
  form: PerfForm;
  runs: number;
  lighthouse: string;
  chromium: string;
  host: string;
  /** The start of the run, ISO 8601 in UTC. */
  date: string;
  pages: PageSummary[];
  budgets: BudgetBreach[];
}

/**
 * The index of the median run: the run with the median performance score. With an even count it
 * takes the lower of the two middle scores. A tie keeps run order.
 */
export function medianIndex(runs: readonly RunMetrics[]): number {
  const order = runs.map((r, i) => ({ score: r.score, i })).sort((a, b) => a.score - b.score || a.i - b.i);
  return (order[Math.floor((order.length - 1) / 2)] as { i: number }).i;
}

/** The lowest and highest value of each metric over the runs. */
export function spreads(runs: readonly RunMetrics[]): Record<MetricName, Spread> {
  const out = {} as Record<MetricName, Spread>;
  for (const m of METRICS) {
    const values = runs.map((r) => r[m]);
    out[m] = { min: Math.min(...values), max: Math.max(...values) };
  }
  return out;
}

/** The summary of one page from its reports in run order. Every report must hold a performance score. */
export function measuredPage(page: string, url: string, reports: readonly Lhr[], files: { reports: string[]; html: string }): MeasuredPage {
  const runs = reports.map(runMetrics);
  const index = medianIndex(runs);
  const median = reports[index] as Lhr;
  return {
    page,
    url,
    ok: true,
    median: { run: index + 1, metrics: runs[index] as RunMetrics },
    spread: spreads(runs),
    runs,
    lcp: lcpFacts(median),
    findings: findings(median),
    categories: categoryScores(reports[0] as Lhr),
    reports: files.reports,
    html: files.html,
  };
}
