import type { PerfBudget, PerfConfig } from '../config.mts';
import type { RunMetrics } from './report.mts';

/** One broken budget: the median of the page and the limit of its budget. */
export interface BudgetBreach {
  page: string;
  metric: keyof PerfBudget;
  median: number;
  limit: number;
}

/** The budget keys in the order of the printed lines. */
const BUDGET_KEYS = ['score', 'lcpMs', 'fcpMs', 'tbtMs', 'cls', 'bytesKb'] as const satisfies ReadonlyArray<keyof PerfBudget>;

/** The budget of a page: `default`, then the keys that the page entry sets. */
export function budgetOf(budgets: PerfConfig['budgets'], page: string): PerfBudget {
  return { ...budgets['default'], ...budgets[page] };
}

/** The broken budgets of one page. `score` breaks below its limit, every other key above it. */
export function checkBudget(page: string, median: RunMetrics, budget: PerfBudget): BudgetBreach[] {
  const out: BudgetBreach[] = [];
  for (const metric of BUDGET_KEYS) {
    const limit = budget[metric];
    if (limit === undefined) continue;
    const value = median[metric];
    if (metric === 'score' ? value < limit : value > limit) out.push({ page, metric, median: value, limit });
  }
  return out;
}

/** The printed line of a breach, such as `budget /pricing lcpMs 3120 > 2500` or `budget / score 71 < 90`. */
export function budgetLine(b: BudgetBreach): string {
  return `budget ${b.page} ${b.metric} ${b.median} ${b.metric === 'score' ? '<' : '>'} ${b.limit}`;
}
