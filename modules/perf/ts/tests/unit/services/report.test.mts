import { describe, expect, it } from 'vitest';
import { categoryScores, findings, lcpFacts, loadError, runMetrics } from '../../../src/index.mts';
import { makeReport, recordedReport } from '../../support/reports.mts';

describe('runMetrics', () => {
  it('reads the score, the timings, the layout shift and the bytes of a report', () => {
    const lhr = recordedReport();
    const value = (id: string): number => lhr.audits[id]?.numericValue ?? Number.NaN;
    expect(runMetrics(lhr)).toEqual({
      score: Math.round((lhr.categories.performance?.score ?? 0) * 100),
      lcpMs: Math.round(value('largest-contentful-paint')),
      fcpMs: Math.round(value('first-contentful-paint')),
      siMs: Math.round(value('speed-index')),
      tbtMs: Math.round(value('total-blocking-time')),
      cls: value('cumulative-layout-shift'),
      ttfbMs: Math.round(value('server-response-time')),
      bytesKb: Math.round((value('total-byte-weight') / 1024) * 10) / 10,
      thirdPartyMs: 0,
    });
  });

  it('sums the main-thread time of the third-party entities', () => {
    const lhr = recordedReport();
    (lhr.audits['third-parties-insight'] as { details: { items: unknown[] } }).details.items = [{ entity: 'Google Tag Manager', mainThreadTime: 120.4 }, { entity: 'Other', mainThreadTime: 30.2 }];
    expect(runMetrics(lhr).thirdPartyMs).toBe(151);
  });

  it('throws perf.report.invalid for a report without a performance score', () => {
    expect(() => runMetrics(makeReport({ runtimeError: { code: 'ERRORED_DOCUMENT_REQUEST', message: 'status code 500' } }))).toThrow(
      expect.objectContaining({ code: 'perf.report.invalid' }),
    );
  });
});

describe('findings', () => {
  it('lists the failed performance audits with a hint id, largest saving first', () => {
    const lhr = recordedReport();
    const blocking = lhr.audits['render-blocking-insight'];
    const list = findings(lhr);
    expect(list[0]).toEqual({
      audit: 'render-blocking-insight',
      title: blocking?.title,
      score: blocking?.score,
      hint: 'render-blocking',
      savingMs: Math.max(blocking?.metricSavings?.LCP ?? 0, blocking?.metricSavings?.FCP ?? 0),
    });
    expect(list.every((f) => f.score < 0.9)).toBe(true);
  });

  it('gives the KiB saving of an audit that counts bytes', () => {
    const lhr = recordedReport();
    const cache = findings(lhr).find((f) => f.audit === 'cache-insight');
    expect(cache).toMatchObject({ hint: 'cache', savingKib: Math.round(((lhr.audits['cache-insight']?.numericValue ?? 0) / 1024) * 10) / 10 });
  });

  it('leaves out the metric and hidden audits even when they score low', () => {
    const lhr = recordedReport();
    expect(lhr.audits['max-potential-fid']?.score).toBeLessThan(0.9);
    expect(findings(lhr).map((f) => f.audit)).not.toContain('max-potential-fid');
  });

  it('marks a failed audit that the catalogue does not know as an uncatalogued info finding', () => {
    const lhr = recordedReport();
    lhr.audits['new-insight'] = { id: 'new-insight', title: 'New', score: 0, scoreDisplayMode: 'numeric' };
    lhr.categories.performance?.auditRefs.push({ id: 'new-insight', group: 'insights' });
    expect(findings(lhr).find((f) => f.audit === 'new-insight')).toEqual({ audit: 'new-insight', title: 'New', score: 0, hint: 'info', uncatalogued: true });
  });
});

describe('lcpFacts', () => {
  it('reads the LCP element and its phases, with null for a phase that the element lacks', () => {
    const lhr = recordedReport();
    const items = lhr.audits['lcp-breakdown-insight']?.details?.items as Array<{ type: string; selector?: string; snippet?: string; nodeLabel?: string; items?: Array<{ subpart: string; duration: number }> }>;
    const node = items.find((i) => i.type === 'node');
    const parts = new Map(items.find((i) => i.type === 'table')?.items?.map((p) => [p.subpart, Math.round(p.duration)]));
    expect(lcpFacts(lhr)).toEqual({
      selector: node?.selector,
      snippet: node?.snippet,
      label: node?.nodeLabel,
      phases: { ttfbMs: parts.get('timeToFirstByte'), loadDelayMs: null, loadTimeMs: null, renderDelayMs: parts.get('elementRenderDelay') },
    });
  });
});

describe('loadError', () => {
  it('names the runtime error of a page that did not load', () => {
    expect(loadError(makeReport({ runtimeError: { code: 'NO_FCP', message: 'The page did not paint any content.' } }))).toBe('NO_FCP: The page did not paint any content.');
    expect(loadError(recordedReport())).toBeUndefined();
  });
});

describe('categoryScores', () => {
  it('gives every category of a run with all categories', () => {
    const lhr = recordedReport();
    expect(categoryScores(lhr)).toEqual(Object.fromEntries(Object.entries(lhr.categories).map(([name, c]) => [name, Math.round((c.score ?? 0) * 100)])));
  });
});
