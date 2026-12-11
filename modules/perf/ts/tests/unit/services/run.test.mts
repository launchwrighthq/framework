import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fakeClock, tmpDir } from '@launchwrighthq/kernel/testing';
import { describe, expect, it } from 'vitest';
import { LIGHTHOUSE_VERSION, type MeasuredPage, type PerfRunDeps, perfConfig, runIdOf, runPerf, pageStem, type ServedProcess } from '../../../src/index.mts';
import { fakeRunner, type FakeRunner, makeReport } from '../../support/reports.mts';

const START = '2026-12-07T03:08:54Z';

function deps(runner: FakeRunner, started: string[] = []): PerfRunDeps & { stopped: () => number } {
  let stopped = 0;
  const proc: ServedProcess = { exited: new Promise(() => undefined), tail: () => '', stop: async () => void (stopped += 1) };
  return {
    runner: async () => runner,
    serve: { start: (command) => (started.push(command), proc), probe: async () => (started.length === 0 ? 0 : 200), clock: fakeClock(START) },
    clock: fakeClock(START),
    host: 'devbox-1',
    stopped: () => stopped,
  };
}

describe('runPerf', () => {
  it('writes the reports, the median HTML report and summary.json with versions, host, date and spreads', async () => {
    const root = await tmpDir();
    const runner = fakeRunner([makeReport({ score: 90, lcpMs: 1500 }), makeReport({ score: 70, lcpMs: 2500 }), makeReport({ score: 80, lcpMs: 2000 })]);
    const cfg = perfConfig.parse({ url: 'http://127.0.0.1:4000/' });
    const { summary, dir, exitCode } = await runPerf(root, cfg, {}, deps(runner));
    expect(exitCode).toBe(0);
    expect(dir).toBe(join(root, '.lw', 'perf', runIdOf(new Date(START))));
    expect(summary).toMatchObject({ origin: 'http://127.0.0.1:4000', form: 'mobile', runs: cfg.runs, lighthouse: LIGHTHOUSE_VERSION, chromium: '145.0.7632.6', host: 'devbox-1', date: new Date(START).toISOString() });
    const page = summary.pages[0] as MeasuredPage;
    expect(page.median).toMatchObject({ run: 3, metrics: { score: 80, lcpMs: 2000 } });
    expect(page.spread.score).toEqual({ min: 70, max: 90 });
    expect(page.findings.length).toBeGreaterThan(0);
    expect(JSON.parse(await readFile(join(dir, 'summary.json'), 'utf8'))).toEqual(summary);
    expect(await readFile(join(dir, page.html), 'utf8')).toBe(`<html>${makeReport().requestedUrl ?? ''}</html>`);
    expect(JSON.parse(await readFile(join(dir, `${pageStem('/', 0)}.run-2.json`), 'utf8')).categories.performance.score).toBe(0.7);
    expect(await readFile(join(root, '.lw', 'perf', '.gitignore'), 'utf8')).toBe('*\n');
  });

  it('adds every category to run 1 only when the request has all', async () => {
    const runner = fakeRunner([makeReport({ allCategories: true }), makeReport(), makeReport()]);
    const { summary } = await runPerf(await tmpDir(), perfConfig.parse({ url: 'http://127.0.0.1:4000' }), { all: true, pages: ['/pricing'], form: 'desktop' }, deps(runner));
    expect(runner.requests.map((r) => r.categories)).toEqual(['all', 'performance', 'performance']);
    expect(runner.requests.map((r) => `${r.form} ${r.url}`)).toEqual(Array(3).fill('desktop http://127.0.0.1:4000/pricing'));
    expect(Object.keys((summary.pages[0] as MeasuredPage).categories)).toContain('accessibility');
  });

  it('exits 2 and records the error when a page does not load', async () => {
    const runner = fakeRunner([makeReport({ runtimeError: { code: 'ERRORED_DOCUMENT_REQUEST', message: 'status code 500' } }), makeReport(), makeReport(), makeReport()]);
    const cfg = perfConfig.parse({ url: 'http://127.0.0.1:4000', pages: ['/broken', '/'] });
    const { summary, exitCode } = await runPerf(await tmpDir(), cfg, {}, deps(runner));
    expect(exitCode).toBe(2);
    expect(summary.pages[0]).toMatchObject({ page: '/broken', ok: false, error: 'run 1: ERRORED_DOCUMENT_REQUEST: status code 500' });
    expect(summary.pages[1]).toMatchObject({ page: '/', ok: true });
  });

  it('exits 2 when Lighthouse throws for a page', async () => {
    const runner = fakeRunner([new Error('Unable to reach the page')]);
    const { summary, exitCode } = await runPerf(await tmpDir(), perfConfig.parse({ url: 'http://127.0.0.1:4000', runs: 1 }), {}, deps(runner));
    expect(exitCode).toBe(2);
    expect(summary.pages[0]).toMatchObject({ ok: false, error: 'run 1: Unable to reach the page' });
  });

  it('exits 1 with each breach when a median breaks a budget', async () => {
    const runner = fakeRunner([makeReport({ score: 70, lcpMs: 3000 })]);
    const cfg = perfConfig.parse({ url: 'http://127.0.0.1:4000', runs: 1, budgets: { default: { score: 90 }, '/': { lcpMs: 2500 } } });
    const { summary, exitCode } = await runPerf(await tmpDir(), cfg, {}, deps(runner));
    expect(exitCode).toBe(1);
    expect(summary.budgets).toEqual([
      { page: '/', metric: 'score', median: 70, limit: 90 },
      { page: '/', metric: 'lcpMs', median: 3000, limit: 2500 },
    ]);
  });

  it('starts perf.serve, measures the origin of its ready address and stops it at the end', async () => {
    const started: string[] = [];
    const runner = fakeRunner([makeReport()]);
    const d = deps(runner, started);
    const cfg = perfConfig.parse({ runs: 1, serve: { command: 'pnpm start', ready: 'http://127.0.0.1:4173/health' } });
    const { summary } = await runPerf(await tmpDir(), cfg, {}, d);
    expect(started).toEqual(['pnpm start']);
    expect(runner.requests[0]?.url).toBe('http://127.0.0.1:4173/');
    expect(summary.origin).toBe('http://127.0.0.1:4173');
    expect(d.stopped()).toBe(1);
  });

  it('keeps the run and writes summary.json when a failed audit is not in the catalogue', async () => {
    const report = makeReport();
    report.audits['new-insight'] = { id: 'new-insight', title: 'New', score: 0, scoreDisplayMode: 'numeric' };
    report.categories.performance?.auditRefs.push({ id: 'new-insight', group: 'insights' });
    const { summary, dir, exitCode } = await runPerf(await tmpDir(), perfConfig.parse({ url: 'http://127.0.0.1:4000', runs: 1 }), {}, deps(fakeRunner([report])));
    expect(exitCode).toBe(0);
    expect((summary.pages[0] as MeasuredPage).findings).toContainEqual(expect.objectContaining({ audit: 'new-insight', hint: 'info', uncatalogued: true }));
    expect(JSON.parse(await readFile(join(dir, 'summary.json'), 'utf8'))).toEqual(summary);
  });

  it('measures the origin of a --url that ends in a slash', async () => {
    const runner = fakeRunner([makeReport()]);
    const { summary } = await runPerf(await tmpDir(), perfConfig.parse({ runs: 1, pages: ['/pricing'] }), { url: 'https://x.test/' }, deps(runner));
    expect(summary.origin).toBe('https://x.test');
    expect(runner.requests[0]?.url).toBe('https://x.test/pricing');
  });

  it('refuses a run with no address and no serve command', async () => {
    await expect(runPerf(await tmpDir(), perfConfig.parse({}), {}, deps(fakeRunner([])))).rejects.toMatchObject({ code: 'perf.target.missing' });
  });

  it('writes into the out folder of the request', async () => {
    const root = await tmpDir();
    const { dir } = await runPerf(root, perfConfig.parse({ url: 'http://127.0.0.1:4000', runs: 1 }), { out: 'perf-out' }, deps(fakeRunner([makeReport()])));
    expect(dir).toBe(join(root, 'perf-out'));
    expect(JSON.parse(await readFile(join(dir, 'summary.json'), 'utf8')).runs).toBe(1);
  });
});

describe('pageStem', () => {
  it('names the file stem of a page by its place and its path', () => {
    expect(pageStem('/', 0)).toBe('1-home');
    expect(pageStem('/pricing/pro?x=1', 1)).toBe('2-pricing-pro-x-1');
  });
});
