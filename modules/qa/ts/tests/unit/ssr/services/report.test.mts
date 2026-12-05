import { describe, expect, it } from 'vitest';
import { parityReport, reportLines } from '../../../../src/ssr/services/report.mts';
import type { UrlResult } from '../../../../src/ssr/services/run.mts';

function result(over: Partial<UrlResult>): UrlResult {
  return {
    url: '/',
    page: 'home',
    width: 390,
    pass: true,
    reasons: [],
    diffRatio: 0,
    removedNodes: 0,
    removedSamples: [],
    consoleErrors: [],
    resized: [],
    notes: [],
    screenshots: { a: '01-root-390-a.png', b: '01-root-390-b.png' },
    ...over,
  };
}

const targets = [
  { page: 'home', route: '/', status: 'visit' as const, urls: ['/'] },
  { page: 'tag', route: '/tags/:tag', status: 'skipped' as const, urls: [] },
];

describe('parityReport', () => {
  it('fails the report when one URL fails and lists the routes it did not visit', () => {
    const report = parityReport({ app: 'web', origin: 'http://x', mini: false, widths: [390], results: [result({}), result({ pass: false, url: '/b' })], targets });
    expect(report.passed).toBe(false);
    expect(report.listed).toEqual([{ page: 'tag', route: '/tags/:tag', status: 'skipped' }]);
  });
});

describe('reportLines', () => {
  it('prints one row per URL and width, the failure reasons and the routes not visited', () => {
    const failed = result({ url: '/b', width: 1440, pass: false, reasons: ['hydration removed 1 node(s) from #app'], removedNodes: 1 });
    const lines = reportLines(parityReport({ app: 'web', origin: 'http://x', mini: false, widths: [390, 1440], results: [result({}), failed], targets }));
    expect(lines[1]).toMatch(/^pass\s+390\s+\/\s+0\.000%\s+0\s+0\s+01-root-390-a\.png 01-root-390-b\.png$/);
    expect(lines[2]).toMatch(/^FAIL\s+1440\s+\/b\s/);
    expect(lines.slice(3)).toEqual(['  /b at 1440: hydration removed 1 node(s) from #app', 'skipped tag (/tags/:tag)', '1 of 2 passed, 1 not visited']);
  });
});
