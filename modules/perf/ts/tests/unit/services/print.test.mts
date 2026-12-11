import { describe, expect, it } from 'vitest';
import { type Comparison, compareLines, LIGHTHOUSE_VERSION, measuredPage, runLines, SUMMARY_SCHEMA, type Summary } from '../../../src/index.mts';
import { makeReport } from '../../support/reports.mts';

function summaryOf(lighthouse: string): Summary {
  const report = makeReport();
  report.audits['new-insight'] = { id: 'new-insight', title: 'New', score: 0, scoreDisplayMode: 'numeric' };
  report.categories.performance?.auditRefs.push({ id: 'new-insight', group: 'insights' });
  return {
    schema: SUMMARY_SCHEMA,
    runId: 'a',
    app: null,
    origin: 'http://127.0.0.1:4000',
    form: 'mobile',
    runs: 1,
    lighthouse,
    chromium: '145.0.7632.6',
    host: 'devbox-1',
    date: '2026-12-07T03:00:00.000Z',
    pages: [measuredPage('/', 'http://127.0.0.1:4000/', [report], { reports: [], html: 'x.html' })],
    budgets: [],
  };
}

describe('runLines', () => {
  it('prints a warning that names an uncatalogued audit and both Lighthouse versions', () => {
    expect(runLines(summaryOf('13.8.0'))).toContain(`  warning: audit new-insight is not in the hint catalogue of Lighthouse ${LIGHTHOUSE_VERSION}; the report comes from Lighthouse 13.8.0`);
  });
});

describe('compareLines', () => {
  it('prints no spread in place of a verdict for runs of one sample', () => {
    const c: Comparison = { a: 'a', b: 'b', rows: [{ page: '/', metric: 'lcpMs', a: 1000, b: 1001, change: 1, spread: 0, verdict: 'no-spread' }], onlyA: [], onlyB: [] };
    expect(compareLines(c)[2]).toMatch(/no spread \(1 run\)$/);
  });
});
