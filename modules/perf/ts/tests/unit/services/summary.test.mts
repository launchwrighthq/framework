import { describe, expect, it } from 'vitest';
import { measuredPage, medianIndex, type RunMetrics, spreads } from '../../../src/index.mts';
import { makeReport } from '../../support/reports.mts';

const metrics = (score: number, lcpMs = 1000): RunMetrics => ({ score, lcpMs, fcpMs: 800, siMs: 900, tbtMs: 50, cls: 0, ttfbMs: 20, bytesKb: 100, thirdPartyMs: 0 });

describe('medianIndex', () => {
  it('picks the run with the median performance score', () => {
    expect(medianIndex([metrics(80), metrics(60), metrics(90)])).toBe(0);
    expect(medianIndex([metrics(95)])).toBe(0);
  });

  it('takes the lower middle score for an even run count and keeps run order on a tie', () => {
    expect(medianIndex([metrics(70), metrics(90), metrics(80), metrics(60)])).toBe(0);
    expect(medianIndex([metrics(80), metrics(80), metrics(80)])).toBe(1);
  });
});

describe('spreads', () => {
  it('gives the lowest and highest value of each metric', () => {
    const s = spreads([metrics(80, 1200), metrics(60, 1500), metrics(90, 1100)]);
    expect(s.score).toEqual({ min: 60, max: 90 });
    expect(s.lcpMs).toEqual({ min: 1100, max: 1500 });
    expect(s.cls).toEqual({ min: 0, max: 0 });
  });
});

describe('measuredPage', () => {
  it('summarises the median run of a page with its findings and spreads', () => {
    const reports = [makeReport({ score: 90, lcpMs: 1500 }), makeReport({ score: 70, lcpMs: 2500 }), makeReport({ score: 80, lcpMs: 2000 })];
    const page = measuredPage('/', 'http://127.0.0.1:4000/', reports, { reports: ['a.json'], html: 'a.html' });
    expect(page.median.run).toBe(3);
    expect(page.median.metrics.lcpMs).toBe(2000);
    expect(page.spread.lcpMs).toEqual({ min: 1500, max: 2500 });
    expect(page.findings.map((f) => f.hint)).toContain('render-blocking');
    expect(page.categories).toEqual({ performance: 90 });
  });
});
