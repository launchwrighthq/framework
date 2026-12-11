import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpDir } from '@launchwrighthq/kernel/testing';
import { describe, expect, it } from 'vitest';
import { compareSummaries, measuredPage, readSummary, SUMMARY_SCHEMA, type Summary, verdict } from '../../../src/index.mts';
import { makeReport } from '../../support/reports.mts';

function summary(runId: string, pages: Record<string, number[]>): Summary {
  return {
    schema: SUMMARY_SCHEMA,
    runId,
    app: null,
    origin: 'http://127.0.0.1:4000',
    form: 'mobile',
    runs: 3,
    lighthouse: '13.7.0',
    chromium: '145.0.7632.6',
    host: 'devbox-1',
    date: '2026-12-07T03:00:00.000Z',
    pages: Object.entries(pages).map(([page, lcps]) => measuredPage(page, `http://127.0.0.1:4000${page}`, lcps.map((lcpMs) => makeReport({ score: 80, lcpMs })), { reports: [], html: 'x.html' })),
    budgets: [],
  };
}

describe('verdict', () => {
  it('marks a change inside the spread as noise and a zero change as noise', () => {
    expect(verdict('lcpMs', 90, 100)).toBe('noise');
    expect(verdict('lcpMs', 0, 0)).toBe('noise');
  });

  it('marks a change outside the spread as better or worse in the direction of the metric', () => {
    expect(verdict('lcpMs', -300, 100)).toBe('better');
    expect(verdict('lcpMs', 300, 100)).toBe('worse');
    expect(verdict('score', 12, 5)).toBe('better');
    expect(verdict('score', -12, 5)).toBe('worse');
  });
});

describe('compareSummaries', () => {
  it('compares each metric of each page that both runs measured', () => {
    // Every run scores 80, so the median run is run 2 of each page.
    const a = summary('a', { '/': [2000, 2100, 2050], '/old': [1000] });
    const b = summary('b', { '/': [1500, 1550, 1520], '/new': [1000] });
    const c = compareSummaries(a, b);
    expect(c.rows.find((r) => r.page === '/' && r.metric === 'lcpMs')).toEqual({ page: '/', metric: 'lcpMs', a: 2100, b: 1550, change: -550, spread: 100, verdict: 'better' });
    expect(c.rows.find((r) => r.page === '/' && r.metric === 'score')?.verdict).toBe('noise');
    expect(c.onlyA).toEqual(['/old']);
    expect(c.onlyB).toEqual(['/new']);
  });

  it('gives no-spread in place of a verdict when both runs measured the page once', () => {
    const c = compareSummaries(summary('a', { '/': [2000] }), summary('b', { '/': [2001] }));
    expect(c.rows.find((r) => r.metric === 'lcpMs')).toMatchObject({ change: 1, spread: 0, verdict: 'no-spread' });
    expect(c.rows.every((r) => r.verdict === 'no-spread')).toBe(true);
  });
});

describe('readSummary', () => {
  it('reads a run folder, a summary file and a run id under .lw/perf', async () => {
    const root = await tmpDir();
    const dir = join(root, '.lw', 'perf', '20261207-030000');
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'summary.json'), JSON.stringify(summary('20261207-030000', { '/': [1000] })));
    expect((await readSummary(root, '20261207-030000')).runId).toBe('20261207-030000');
    expect((await readSummary(root, dir)).runId).toBe('20261207-030000');
    expect((await readSummary(root, join(dir, 'summary.json'))).runId).toBe('20261207-030000');
  });

  it('throws perf.compare.read for a missing run and for a file that is no summary', async () => {
    const root = await tmpDir();
    await expect(readSummary(root, 'nope')).rejects.toMatchObject({ code: 'perf.compare.read' });
    await writeFile(join(root, 'other.json'), '{"pages": 1}');
    await expect(readSummary(root, 'other.json')).rejects.toMatchObject({ code: 'perf.compare.read' });
  });

  it('throws perf.compare.read with the path of a missing field of a cut summary', async () => {
    const root = await tmpDir();
    const cut = summary('a', { '/': [1000] }) as unknown as { pages: Array<{ spread: Record<string, unknown> }> };
    delete cut.pages[0]?.spread.lcpMs;
    await writeFile(join(root, 'cut.json'), JSON.stringify(cut));
    await expect(readSummary(root, 'cut.json')).rejects.toMatchObject({ code: 'perf.compare.read', context: { field: 'pages.0.spread.lcpMs' } });
  });
});
