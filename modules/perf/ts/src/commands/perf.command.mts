// `lw perf run|compare`: Lighthouse on the pages of a production build, and the change between two runs.
import { homedir, hostname } from 'node:os';
import { type Clock, LaunchwrightError, systemClock } from '@launchwrighthq/kernel';
import { parseCommandArgs, UsageError } from '@launchwrighthq/kernel/args';
import { MAX_RUNS, originUrl, PERF_FORMS, type PerfConfig, perfConfig, type PerfForm } from '../config.mts';
import { findChromium } from '../services/chromium.mts';
import { compareSummaries, readSummary } from '../services/compare.mts';
import { lighthouseRunner, type LighthouseRunner } from '../services/lighthouse.mts';
import { compareLines, runLines } from '../services/print.mts';
import { type PerfRunRequest, runPerf } from '../services/run.mts';
import { probeStatus, type ServeDeps, startShell } from '../services/serve.mts';

export interface PerfCommandOptions {
  /** The project root. Runs go to `<cwd>/.lw/perf/`. */
  cwd: string;
  out: (line: string) => void;
  err: (line: string) => void;
  /** The config sections of the project. Section `perf` holds the defaults of `lw perf run`. */
  config?: Record<string, unknown>;
  /** The process environment, for `CHROME_PATH` and `PLAYWRIGHT_BROWSERS_PATH`. Default `process.env`. */
  processEnv?: Readonly<Record<string, string | undefined>>;
  /** The home folder that holds the Playwright browsers. Default: the home folder of the user. */
  home?: string;
  /** The Lighthouse runner. Default: the real Lighthouse with the Chromium that `findChromium` gives. */
  runner?: () => Promise<LighthouseRunner>;
  serve?: ServeDeps;
  clock?: Clock;
  host?: string;
}

const USAGE = [
  'usage: lw perf run [APP] [--url ORIGIN] [--pages /,/pricing] [--form mobile|desktop] [--runs N] [--all] [--out DIR] [--json]',
  '       run Lighthouse N times on each page of a production server and print the median run;',
  '       exit 1 when a median breaks a budget of perf.budgets, 2 when a page does not load',
  '       lw perf compare RUN_A RUN_B [--json]',
  '       print the change of each median between two runs: noise inside the run spread, else better or worse',
];

function positiveInt(value: string, flag: string): number {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > MAX_RUNS) throw new UsageError(`${flag} takes a whole number from 1 to ${MAX_RUNS}, got ${value}`);
  return n;
}

/** The request of `lw perf run` from its arguments. Throws UsageError for a bad flag. */
export function parseRunArgs(args: readonly string[]): PerfRunRequest & { json: boolean } {
  const parsed = parseCommandArgs({ values: ['url', 'pages', 'form', 'runs', 'out'], switches: ['all', 'json'] }, args);
  if (parsed.positionals.length > 1) throw new UsageError(`one app at most, got ${parsed.positionals.join(', ')}`);
  const { url, pages, form, runs, out } = parsed.values;
  if (form !== undefined && !(PERF_FORMS as readonly string[]).includes(form)) throw new UsageError(`--form takes ${PERF_FORMS.join(' or ')}, got ${form}`);
  if (url !== undefined && !originUrl.safeParse(url).success) throw new UsageError(`--url takes an http or https origin with no path, such as https://example.com; got ${url}`);
  const list = pages?.split(',').map((p) => p.trim()).filter((p) => p !== '');
  if (list !== undefined && (list.length === 0 || list.some((p) => !p.startsWith('/')))) throw new UsageError(`--pages takes paths that start with "/", such as /,/pricing; got ${pages}`);
  const [app] = parsed.positionals;
  return {
    json: parsed.switches.has('json'),
    all: parsed.switches.has('all'),
    ...(app === undefined ? {} : { app }),
    ...(url === undefined ? {} : { url }),
    ...(list === undefined ? {} : { pages: list }),
    ...(form === undefined ? {} : { form: form as PerfForm }),
    ...(runs === undefined ? {} : { runs: positiveInt(runs, '--runs') }),
    ...(out === undefined ? {} : { out }),
  };
}

function section(opts: PerfCommandOptions): PerfConfig {
  const parsed = perfConfig.safeParse(opts.config?.perf);
  if (parsed.success) return parsed.data;
  const issues = parsed.error.issues.map((i) => `perf.${i.path.join('.')}: ${i.message}`).join('; ');
  throw new LaunchwrightError('perf.config.invalid', `perf.config.invalid: ${issues}`, { cause: parsed.error });
}

async function realRunner(opts: PerfCommandOptions): Promise<LighthouseRunner> {
  const chromium = await findChromium({ env: opts.processEnv ?? process.env, home: opts.home ?? homedir(), platform: process.platform });
  return lighthouseRunner(chromium);
}

async function run(args: string[], opts: PerfCommandOptions): Promise<number> {
  const { json, ...req } = parseRunArgs(args);
  const clock = opts.clock ?? systemClock;
  const result = await runPerf(opts.cwd, section(opts), req, {
    runner: opts.runner ?? (() => realRunner(opts)),
    serve: opts.serve ?? { start: (command, cwd) => startShell(command, cwd, clock), probe: probeStatus, clock },
    clock,
    host: opts.host ?? hostname(),
  });
  if (json) opts.out(JSON.stringify(result.summary, null, 2));
  else {
    for (const line of runLines(result.summary)) opts.out(line);
    opts.out(`wrote ${result.dir}`);
  }
  return result.exitCode;
}

async function compare(args: string[], opts: PerfCommandOptions): Promise<number> {
  const parsed = parseCommandArgs({ switches: ['json'] }, args);
  if (parsed.positionals.length !== 2) throw new UsageError(`compare takes two runs, got ${parsed.positionals.length}`);
  const [a, b] = parsed.positionals as [string, string];
  const comparison = compareSummaries(await readSummary(opts.cwd, a), await readSummary(opts.cwd, b));
  if (parsed.switches.has('json')) opts.out(JSON.stringify(comparison, null, 2));
  else for (const line of compareLines(comparison)) opts.out(line);
  return 0;
}

/**
 * The command spec. `run` returns the exit code: 0 done, 1 a broken budget, 2 a page that did not
 * load, a usage error, or a run that could not start (no Chromium, no server).
 */
export const perfCommand = {
  name: 'perf',
  summary: 'Measure the pages of a production build with Lighthouse, and compare two runs',
  app: 'none' as const,
  needs: [],
  async run(args: string[], opts: PerfCommandOptions): Promise<number> {
    const [subcommand, ...rest] = args;
    try {
      if (subcommand === 'run') return await run(rest, opts);
      if (subcommand === 'compare') return await compare(rest, opts);
      throw new UsageError(subcommand === undefined ? 'missing subcommand' : `unknown subcommand ${subcommand}`);
    } catch (error) {
      if (error instanceof UsageError) {
        opts.err(`lw perf: ${error.message}`);
        for (const line of USAGE) opts.err(line);
        return 2;
      }
      if (error instanceof LaunchwrightError && error.code.startsWith('perf.')) {
        opts.err(`lw perf: ${error.message}`);
        return 2;
      }
      throw error;
    }
  },
};

export default perfCommand;
