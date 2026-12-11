import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { UsageError } from '@launchwrighthq/kernel/args';
import { fakeClock, tmpDir } from '@launchwrighthq/kernel/testing';
import { describe, expect, it } from 'vitest';
import { CHROMIUM_INSTALL, measuredPage, parseRunArgs, perfCommand, type PerfCommandOptions, SUMMARY_SCHEMA, type Summary } from '../../../src/index.mts';
import { fakeRunner, makeReport } from '../../support/reports.mts';

function io(cwd: string, extra: Partial<PerfCommandOptions> = {}): PerfCommandOptions & { lines: string[]; errors: string[] } {
  const lines: string[] = [];
  const errors: string[] = [];
  return { cwd, out: (l) => lines.push(l), err: (l) => errors.push(l), clock: fakeClock('2026-12-07T03:08:54Z'), host: 'devbox-1', lines, errors, ...extra };
}

describe('parseRunArgs', () => {
  it('reads the app, the address, the pages, the form, the runs and the switches', () => {
    expect(parseRunArgs(['web', '--url', 'https://example.com', '--pages', '/, /pricing', '--form', 'desktop', '--runs', '5', '--all', '--out', 'o', '--json'])).toEqual({
      app: 'web',
      url: 'https://example.com',
      pages: ['/', '/pricing'],
      form: 'desktop',
      runs: 5,
      all: true,
      out: 'o',
      json: true,
    });
  });

  it('throws UsageError for a bad form, run count, page or address', () => {
    for (const args of [['--form', 'tablet'], ['--runs', '0'], ['--runs', '2.5'], ['--pages', 'pricing'], ['--url', 'nope'], ['a', 'b']]) {
      expect(() => parseRunArgs(args)).toThrow(UsageError);
    }
  });

  it('throws UsageError for an address that is not an http or https origin', () => {
    for (const url of ['file:///etc', 'chrome://version', 'https://x.test/app?y=1', 'https://x.test/app', 'https://x.test/#top']) {
      expect(() => parseRunArgs(['--url', url])).toThrow(UsageError);
    }
    expect(parseRunArgs(['--url', 'https://x.test/']).url).toBe('https://x.test/');
  });
});

describe('perfCommand', () => {
  it('prints the table, the findings and the budget line, and exits 1 when a median breaks a budget', async () => {
    const o = io(await tmpDir(), { runner: async () => fakeRunner([makeReport({ score: 70 })]), config: { perf: { url: 'http://127.0.0.1:4000', runs: 1, budgets: { default: { score: 90 } } } } });
    expect(await perfCommand.run(['run'], o)).toBe(1);
    expect(o.lines).toContain('budget / score 70 < 90');
    expect(o.lines.some((l) => l.startsWith('Page') && l.includes('Third party'))).toBe(true);
    expect(o.lines.some((l) => l.includes('finding render-blocking-insight') && l.endsWith('hint render-blocking'))).toBe(true);
    expect(o.lines.some((l) => l.startsWith('  LCP phases: time to first byte'))).toBe(true);
  });

  it('prints summary.json alone with --json', async () => {
    const o = io(await tmpDir(), { runner: async () => fakeRunner([makeReport()]), config: { perf: { url: 'http://127.0.0.1:4000', runs: 1 } } });
    expect(await perfCommand.run(['run', '--json'], o)).toBe(0);
    expect(o.lines).toHaveLength(1);
    expect((JSON.parse(o.lines[0] as string) as Summary).host).toBe('devbox-1');
  });

  it('fails with perf.chromium.missing and the install command when no Chromium exists', async () => {
    const empty = await tmpDir();
    const o = io(await tmpDir(), { processEnv: { CHROME_PATH: '', PLAYWRIGHT_BROWSERS_PATH: empty }, home: empty, config: { perf: { url: 'http://127.0.0.1:4000' } } });
    expect(await perfCommand.run(['run'], o)).toBe(2);
    expect(o.errors).toHaveLength(1);
    expect(o.errors[0]).toContain('perf.chromium.missing');
    expect(o.errors[0]).toContain(CHROMIUM_INSTALL);
  });

  it('prints noise for a change inside the spread of two runs', async () => {
    const root = await tmpDir();
    for (const [id, lcps] of [['a', [2000, 2100, 2050]], ['b', [2010, 2080, 2040]]] as const) {
      const summary: Summary = {
        schema: SUMMARY_SCHEMA, runId: id, app: null, origin: 'http://127.0.0.1:4000', form: 'mobile', runs: 3, lighthouse: '13.7.0', chromium: '145.0.7632.6', host: 'h', date: '2026-12-07T03:00:00.000Z',
        pages: [measuredPage('/', 'http://127.0.0.1:4000/', lcps.map((lcpMs) => makeReport({ lcpMs })), { reports: [], html: 'x.html' })],
        budgets: [],
      };
      await mkdir(join(root, '.lw', 'perf', id), { recursive: true });
      await writeFile(join(root, '.lw', 'perf', id, 'summary.json'), JSON.stringify(summary));
    }
    const o = io(root);
    expect(await perfCommand.run(['compare', 'a', 'b'], o)).toBe(0);
    expect(o.lines.find((l) => l.startsWith('/') && l.includes('lcpMs'))?.trim().endsWith('noise')).toBe(true);
  });

  it('prints the usage and exits 2 for an unknown subcommand or a bad config', async () => {
    const o = io(await tmpDir());
    expect(await perfCommand.run(['fix'], o)).toBe(2);
    expect(o.errors[0]).toBe('lw perf: unknown subcommand fix');
    const bad = io(await tmpDir(), { runner: async () => fakeRunner([]), config: { perf: { runs: 0 } } });
    expect(await perfCommand.run(['run'], bad)).toBe(2);
    expect(bad.errors[0]).toContain('perf.config.invalid');
  });
});
