import type { VariantMetrics } from '../compare/metric-names.mts';
import type { AnswerResults, RunDetail, RunCase } from '../types.mts';

export const CASE_FILTERS = [
  { value: 'all', label: 'All' },
  { value: 'failed', label: 'Failed in a variant' },
  { value: 'changed', label: 'Changed from baseline' },
];

/** The cases that a filter keeps: all, the ones that fail in some variant, or the ones that regressed from the baseline. */
export function filterCases(detail: RunDetail, filter: string): RunCase[] {
  const cases = detail.cases ?? [];
  if (filter === 'failed') return cases.filter((c) => Object.values(c.outputs).some((out) => out.passed === false));
  if (filter === 'changed') {
    const regressed = new Set((detail.run.result.baseline?.regressed ?? []).map((r) => r.case));
    return cases.filter((c) => regressed.has(c.id));
  }
  return cases;
}

/** The open case: the one the query names among the filtered cases, else the first of them. */
export function openCase(detail: RunDetail | undefined, query: URLSearchParams): RunCase | undefined {
  if (!detail) return undefined;
  const cases = filterCases(detail, query.get('cases') ?? 'all');
  return cases.find((c) => c.id === query.get('case')) ?? cases[0];
}

const PREFERRED = ['score', 'passRate', 'failRate', 'latencyP50Ms', 'latencyP95Ms', 'tokens', 'usdPerCall', 'totalUsd'];

/** The summary columns: the usual model metrics first, then every other metric of the run. */
export function summaryColumns(names: readonly string[]): string[] {
  const known = PREFERRED.filter((name) => names.includes(name));
  return [...known, ...names.filter((name) => !PREFERRED.includes(name))];
}

/** The metrics of each variant, plus `peopleChose` from the answers when people answered. */
export function summaryMetrics(detail: RunDetail, results: AnswerResults | null): VariantMetrics {
  const metrics = detail.run.result.variants;
  if (!results) return metrics;
  return Object.fromEntries(detail.run.variants.map((id) => [id, { ...metrics[id], peopleChose: results.perVariant[id]?.count ?? 0 }]));
}
