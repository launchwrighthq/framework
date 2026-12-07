import { describe, expect, it } from 'vitest';
import { budgetLine, budgetOf, checkBudget, type RunMetrics } from '../../../src/index.mts';

const median: RunMetrics = { score: 71, lcpMs: 3120, fcpMs: 1500, siMs: 2000, tbtMs: 180, cls: 0.12, ttfbMs: 40, bytesKb: 512.5, thirdPartyMs: 90 };

describe('budgetOf', () => {
  it('takes the default budget and overrides the keys that the page sets', () => {
    expect(budgetOf({ default: { score: 90, lcpMs: 2500 }, '/pricing': { lcpMs: 4000 } }, '/pricing')).toEqual({ score: 90, lcpMs: 4000 });
    expect(budgetOf({ default: { score: 90 } }, '/')).toEqual({ score: 90 });
    expect(budgetOf({}, '/')).toEqual({});
  });
});

describe('checkBudget', () => {
  it('breaks score below its limit and every other key above it', () => {
    const budget = { score: 90, lcpMs: 2500, tbtMs: 200, cls: 0.1, fcpMs: 1500, bytesKb: 500 };
    expect(checkBudget('/', median, budget)).toEqual([
      { page: '/', metric: 'score', median: median.score, limit: budget.score },
      { page: '/', metric: 'lcpMs', median: median.lcpMs, limit: budget.lcpMs },
      { page: '/', metric: 'cls', median: median.cls, limit: budget.cls },
      { page: '/', metric: 'bytesKb', median: median.bytesKb, limit: budget.bytesKb },
    ]);
  });

  it('holds a budget whose limit equals the median', () => {
    expect(checkBudget('/', median, { score: median.score, lcpMs: median.lcpMs })).toEqual([]);
  });
});

describe('budgetLine', () => {
  it('prints the page, the metric, the median and the limit', () => {
    expect(budgetLine({ page: '/pricing', metric: 'lcpMs', median: 3120, limit: 2500 })).toBe('budget /pricing lcpMs 3120 > 2500');
    expect(budgetLine({ page: '/', metric: 'score', median: 71, limit: 90 })).toBe('budget / score 71 < 90');
  });
});
