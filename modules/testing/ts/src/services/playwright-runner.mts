// The Playwright part of a run: `npx playwright test <files>` in each package that holds e2e
// files, with the JSON reporter. The runner turns each JSON report into the file results of the record.
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { type ChildOptions, type ChildResult, childEnv, NO_TIMEOUT, runChild } from './process.mts';
import type { FileResult } from './record.mts';
import type { Runner, RunnerResult } from './run.mts';
import { ancestorWith } from './tiers.mts';

/** The config file names that Playwright finds in a package folder. */
export const PLAYWRIGHT_CONFIGS = ['playwright.config.mts', 'playwright.config.ts', 'playwright.config.mjs', 'playwright.config.js', 'playwright.config.cts', 'playwright.config.cjs'];

const TAIL = 40;

export type Exec = (cmd: string, args: string[], opts: ChildOptions) => Promise<ChildResult>;

const POSIX = (p: string): string => p.split(sep).join('/');

/** The e2e files (paths from `root`) by package: the nearest folder with `package.json`, else `root`. */
export function e2ePackages(root: string, files: string[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const file of files) {
    const found = ancestorWith(dirname(resolve(root, file)), 'package.json');
    const dir = found !== null && !relative(resolve(root), found).startsWith('..') ? found : resolve(root);
    out.set(dir, [...(out.get(dir) ?? []), file]);
  }
  return out;
}

/** The command of one package: its files from the package folder, the list reporter and the JSON reporter. */
export function playwrightCommand(pkgDir: string, root: string, files: string[]): string[] {
  return ['npx', 'playwright', 'test', ...files.map((f) => POSIX(relative(pkgDir, resolve(root, f)))), '--reporter=list,json'];
}

/** Fails with `testing.e2e.config` for a package without a Playwright config. */
function checkConfig(pkgDir: string, root: string): void {
  if (PLAYWRIGHT_CONFIGS.some((name) => existsSync(join(pkgDir, name)))) return;
  const where = POSIX(relative(root, pkgDir)) || '.';
  throw new LaunchwrightError(
    'testing.e2e.config',
    `${where} holds e2e tests and no Playwright config. Add ${where}/playwright.config.mts with: export default lwPlaywright(); from @launchwrighthq/testing/playwright.`,
    { context: { package: where } },
  );
}

interface ReportTest {
  status?: string;
  results?: Array<{ duration?: number }>;
}
interface ReportSpec {
  title?: string;
  tests?: ReportTest[];
}
interface ReportSuite {
  title?: string;
  file?: string;
  specs?: ReportSpec[];
  suites?: ReportSuite[];
}
interface Report {
  suites?: ReportSuite[];
  errors?: Array<{ message?: string }>;
}

interface Tally {
  tests: number;
  skips: number;
  durationMs: number;
  failures: string[];
}

function tally(suite: ReportSuite, titles: string[], into: Tally): void {
  for (const spec of suite.specs ?? []) {
    for (const test of spec.tests ?? []) {
      into.tests++;
      into.durationMs += (test.results ?? []).reduce((sum, r) => sum + (r.duration ?? 0), 0);
      if (test.status === 'skipped') into.skips++;
      // `flaky` passed on a retry. The preset sets no retry, so a flaky test is a failure.
      if (test.status === 'unexpected' || test.status === 'flaky') into.failures.push([...titles, spec.title ?? ''].filter((t) => t !== '').join(' > '));
    }
  }
  for (const child of suite.suites ?? []) tally(child, [...titles, child.title ?? ''], into);
}

/** The file results of one package from its JSON report. A planned file that the report lacks crashed. */
export function fileResults(report: Report | null, pkgDir: string, root: string, files: string[]): { files: FileResult[]; skips: number } {
  let skips = 0;
  const error = (report?.errors ?? []).map((e) => (e.message ?? '').split('\n')[0]).find((m) => m !== '') ?? 'Playwright ran no test of this file';
  const results = files.map((path): FileResult => {
    const own = POSIX(relative(pkgDir, resolve(root, path)));
    const suite = (report?.suites ?? []).find((s) => s.file !== undefined && (own === s.file || own.endsWith(`/${s.file}`)));
    if (suite === undefined) return { path, runner: 'playwright', tier: 'e2e', status: 'crash', durationMs: 0, tests: 0, failures: [`${path} > ${error}`] };
    const t: Tally = { tests: 0, skips: 0, durationMs: 0, failures: [] };
    tally(suite, [], t);
    skips += t.skips;
    return { path, runner: 'playwright', tier: 'e2e', status: t.failures.length > 0 ? 'fail' : 'pass', durationMs: Math.round(t.durationMs), tests: t.tests, failures: t.failures.map((f) => `${path} > ${f}`) };
  });
  return { files: results, skips };
}

async function readReport(file: string): Promise<Report | null> {
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(await readFile(file, 'utf8')) as Report;
  } catch (cause) {
    throw new LaunchwrightError('testing.record', `${file} is not valid JSON. Playwright wrote a broken report.`, { cause, context: { file } });
  }
}

/**
 * The Playwright runner. It checks every package for a config before it runs one, then runs the
 * packages one after another and writes `playwright-files.json` and `playwright-summary.json`.
 */
export function playwrightRunner(exec: Exec = runChild): Runner {
  return async (call): Promise<RunnerResult> => {
    const dir = call.env.LW_TEST_RECORD_DIR as string;
    const packages = e2ePackages(call.root, call.files ?? []);
    for (const pkgDir of packages.keys()) checkConfig(pkgDir, call.root);
    await mkdir(dir, { recursive: true });
    const all: FileResult[] = [];
    let skips = 0;
    let code = 0;
    const tail: string[] = [];
    let n = 0;
    for (const [pkgDir, files] of packages) {
      const report = join(dir, `playwright-report-${++n}.json`);
      const [cmd, ...args] = playwrightCommand(pkgDir, call.root, files) as [string, ...string[]];
      // No limit: a run takes as long as its tests, and Playwright stops a hung test after 60 s itself.
      const r = await exec(cmd, args, { cwd: pkgDir, env: childEnv({ ...call.env, PLAYWRIGHT_JSON_OUTPUT_NAME: report }), onLine: call.out, timeoutMs: NO_TIMEOUT, ...(call.signal ? { signal: call.signal } : {}) });
      // A stopped run keeps no Playwright result: its e2e files count as unfinished.
      if (call.signal?.aborted) return { code: r.code, tail: r.tail.slice(-TAIL) };
      if (r.code !== 0) {
        code ||= r.code;
        tail.push(...r.tail);
      }
      const results = fileResults(await readReport(report), pkgDir, call.root, files);
      all.push(...results.files);
      skips += results.skips;
    }
    await writeFile(join(dir, 'playwright-files.json'), JSON.stringify(all));
    await writeFile(join(dir, 'playwright-summary.json'), JSON.stringify({ skips, xfails: [], workers: null }));
    return { code, tail: tail.slice(-TAIL) };
  };
}
