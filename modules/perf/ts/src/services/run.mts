// `lw perf run`: reaches or serves the app, runs Lighthouse N times per page, and writes each
// report, the HTML report of each median run and `summary.json` into the run folder.
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { type Clock, LaunchwrightError, messageOf } from '@launchwrighthq/kernel';
import type { PerfConfig, PerfForm } from '../config.mts';
import { budgetOf, checkBudget } from './budgets.mts';
import { LIGHTHOUSE_VERSION } from './hints.mts';
import type { LighthouseRunner } from './lighthouse.mts';
import { type Lhr, loadError } from './report.mts';
import { type Served, type ServeDeps, startServer } from './serve.mts';
import { type MeasuredPage, measuredPage, type PageSummary, SUMMARY_SCHEMA, type Summary } from './summary.mts';

/** What one `lw perf run` measures. An unset field takes the value of the `perf` section. */
export interface PerfRunRequest {
  app?: string;
  url?: string;
  pages?: string[];
  form?: PerfForm;
  runs?: number;
  /** Adds every Lighthouse category to run 1 of each page. */
  all?: boolean;
  /** The run folder, relative to the project root. Default `.lw/perf/<run id>/`. */
  out?: string;
}

export interface PerfRunDeps {
  /** Makes the Lighthouse runner. It finds Chromium first, so a missing browser fails before a server starts. */
  runner(): Promise<LighthouseRunner>;
  serve: ServeDeps;
  clock: Clock;
  /** The host name that `summary.json` records. */
  host: string;
}

export interface PerfRunResult {
  summary: Summary;
  dir: string;
  /** 0: every budget holds. 1: a budget breaks. 2: a page did not load. */
  exitCode: 0 | 1 | 2;
}

/** The folder of every run and of the journal, relative to the project root. */
export const PERF_DIR = join('.lw', 'perf');

/** The run id of a start time: `YYYYMMDD-HHMMSS` in UTC. */
export function runIdOf(date: Date): string {
  const iso = date.toISOString();
  return `${iso.slice(0, 10).replaceAll('-', '')}-${iso.slice(11, 19).replaceAll(':', '')}`;
}

/** The file stem of a page: its 1-based place and its path in letters and digits, such as `2-pricing`. */
export function pageStem(page: string, index: number): string {
  const words = page.replace(/^\//, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return `${index + 1}-${words === '' ? 'home' : words}`;
}

/** The origin to measure: `--url`, else `perf.url`, else the server that `perf.serve` starts. */
async function target(root: string, cfg: PerfConfig, req: PerfRunRequest, deps: PerfRunDeps): Promise<{ origin: string; served: Served | null }> {
  const url = req.url ?? cfg.url;
  if (url !== undefined) return { origin: url.replace(/\/+$/, ''), served: null };
  if (cfg.serve !== undefined) {
    const served = await startServer(cfg.serve, root, deps.serve);
    return { origin: served.origin, served };
  }
  throw new LaunchwrightError('perf.target.missing', 'perf.target.missing: nothing to measure; pass --url <origin>, or set perf.url or perf.serve in the project config', {});
}

interface PageJob {
  page: string;
  index: number;
  origin: string;
  form: PerfForm;
  runs: number;
  all: boolean;
  dir: string;
}

/** Runs Lighthouse `job.runs` times on one page and writes its reports. The first failed load ends the page. */
async function measure(job: PageJob, runner: LighthouseRunner): Promise<{ page: PageSummary; lighthouse?: string | undefined }> {
  const url = `${job.origin}${job.page}`;
  const stem = pageStem(job.page, job.index);
  const reports: Lhr[] = [];
  const files: string[] = [];
  for (let n = 1; n <= job.runs; n++) {
    let lhr: Lhr;
    try {
      lhr = await runner.run({ url, form: job.form, categories: job.all && n === 1 ? 'all' : 'performance' });
    } catch (cause) {
      // Lighthouse throws its own error type for a page that does not answer; the summary records it as a failed load.
      return { page: { page: job.page, url, ok: false, error: `run ${n}: ${messageOf(cause)}`, reports: files } };
    }
    const file = `${stem}.run-${n}.json`;
    await writeFile(join(job.dir, file), `${JSON.stringify(lhr, null, 2)}\n`);
    files.push(file);
    const error = loadError(lhr);
    if (error !== undefined) return { page: { page: job.page, url, ok: false, error: `run ${n}: ${error}`, reports: files }, lighthouse: lhr.lighthouseVersion };
    reports.push(lhr);
  }
  const html = `${stem}.median.html`;
  const page = measuredPage(job.page, url, reports, { reports: [...files, html], html });
  await writeFile(join(job.dir, html), await runner.html(reports[page.median.run - 1] as Lhr));
  return { page, lighthouse: reports[0]?.lighthouseVersion };
}

/** Runs the measurement of `req` and writes the run folder. */
export async function runPerf(root: string, cfg: PerfConfig, req: PerfRunRequest, deps: PerfRunDeps): Promise<PerfRunResult> {
  const runner = await deps.runner();
  const chromium = await runner.chromium();
  const started = deps.clock.date();
  const runId = runIdOf(started);
  const dir = req.out === undefined ? join(root, PERF_DIR, runId) : resolve(root, req.out);
  const { origin, served } = await target(root, cfg, req, deps);
  const pages: PageSummary[] = [];
  let lighthouse: string | undefined;
  const form = req.form ?? cfg.form;
  const runs = req.runs ?? cfg.runs;
  try {
    await mkdir(dir, { recursive: true });
    await mkdir(join(root, PERF_DIR), { recursive: true });
    await writeFile(join(root, PERF_DIR, '.gitignore'), '*\n');
    for (const [index, page] of (req.pages ?? cfg.pages).entries()) {
      const done = await measure({ page, index, origin, form, runs, all: req.all === true, dir }, runner);
      pages.push(done.page);
      lighthouse ??= done.lighthouse;
    }
  } finally {
    await served?.stop();
  }
  const measured = pages.filter((p): p is MeasuredPage => p.ok);
  const budgets = measured.flatMap((p) => checkBudget(p.page, p.median.metrics, budgetOf(cfg.budgets, p.page)));
  const summary: Summary = {
    schema: SUMMARY_SCHEMA,
    runId,
    app: req.app ?? null,
    origin,
    form,
    runs,
    lighthouse: lighthouse ?? LIGHTHOUSE_VERSION,
    chromium,
    host: deps.host,
    date: started.toISOString(),
    pages,
    budgets,
  };
  await writeFile(join(dir, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`);
  return { summary, dir, exitCode: measured.length < pages.length ? 2 : budgets.length > 0 ? 1 : 0 };
}
