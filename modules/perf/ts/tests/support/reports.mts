// Reports for the perf tests: the Lighthouse 13.7.0 report that was recorded once against a small
// static page, and copies of it with chosen metrics. A fake runner returns them, so no test starts
// a browser.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { LighthouseRequest, LighthouseRunner, Lhr } from '../../src/index.mts';

export const FIXTURES = join(import.meta.dirname, '..', '..', '..', 'fixtures');
export const RECORDED_REPORT = join(FIXTURES, 'lighthouse', 'static-page.json');

const recorded = readFileSync(RECORDED_REPORT, 'utf8');

/** A fresh copy of the recorded report, with every category. */
export function recordedReport(): Lhr {
  return JSON.parse(recorded) as Lhr;
}

export interface ReportOverrides {
  /** Performance score, 0 to 100. */
  score?: number;
  lcpMs?: number;
  fcpMs?: number;
  tbtMs?: number;
  cls?: number;
  bytes?: number;
  /** Keeps every category, as run 1 of `--all` does. Default: the performance category only. */
  allCategories?: boolean;
  runtimeError?: { code: string; message: string };
}

const METRIC_AUDITS = { lcpMs: 'largest-contentful-paint', fcpMs: 'first-contentful-paint', tbtMs: 'total-blocking-time', cls: 'cumulative-layout-shift', bytes: 'total-byte-weight' } as const;

/** A copy of the recorded report with the given values. */
export function makeReport(overrides: ReportOverrides = {}): Lhr {
  const lhr = recordedReport();
  if (overrides.allCategories !== true) {
    const keep = new Set((lhr.categories.performance?.auditRefs ?? []).map((r) => r.id));
    lhr.categories = { performance: lhr.categories.performance as Lhr['categories'][string] };
    lhr.audits = Object.fromEntries(Object.entries(lhr.audits).filter(([id]) => keep.has(id)));
  }
  const perf = lhr.categories.performance as Lhr['categories'][string];
  if (overrides.score !== undefined) perf.score = overrides.score / 100;
  for (const [key, id] of Object.entries(METRIC_AUDITS)) {
    const value = overrides[key as keyof typeof METRIC_AUDITS];
    if (value !== undefined) (lhr.audits[id] as { numericValue?: number }).numericValue = value;
  }
  if (overrides.runtimeError !== undefined) {
    lhr.runtimeError = overrides.runtimeError;
    perf.score = null;
  }
  return lhr;
}

export interface FakeRunner extends LighthouseRunner {
  requests: LighthouseRequest[];
}

/** A runner that returns `results` in order, or throws the ones that are errors. */
export function fakeRunner(results: Array<Lhr | Error>, chromium = '145.0.7632.6'): FakeRunner {
  const queue = [...results];
  const requests: LighthouseRequest[] = [];
  return {
    requests,
    chromium: async () => chromium,
    async run(req) {
      requests.push(req);
      const next = queue.shift();
      if (next === undefined) throw new RangeError(`the fake runner has no report left for ${req.url}`);
      if (next instanceof Error) throw next;
      return next;
    },
    html: async (lhr) => `<html>${lhr.requestedUrl ?? ''}</html>`,
  };
}
