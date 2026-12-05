import { execFile } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { type CommandArgs, parseCommandArgs, UsageError } from '@launchwrighthq/kernel/args';
import { testingConfig } from '../config.mts';
import { baselineRoot } from '../eslint/services/baseline.mts';
import { importLintPackage } from '../eslint/services/lint-packages.mts';
import { excludeFolders } from '../services/plan.mts';
import { repoPackages, repoTestFiles } from '../services/repo.mts';
import { ancestorWith } from '../services/tiers.mts';
import type { TestCommandOptions, TestSubcommand } from './test.command.mts';

const run = promisify(execFile);
const TS_SOURCE = ['modules/*/ts/src/**/*.{mts,ts,tsx}', 'apps/*/src/**/*.{mts,ts,tsx}'];
const PY_ENTRY = ['run', '--no-sync', 'python', '-m', 'launchwright.testing.services.lint'];
// The Python check of every module and test file takes seconds; a stuck interpreter stops here.
const PY_TIMEOUT_MS = 300_000;

type Out = (text: string) => void;

const USAGE = 'usage: lw test lint [files] | lw test lint --baseline-write';

/**
 * The root of the lint run: the folder of `tests-baseline.json`, else of `launchwright.config.ts`,
 * else the git root. Without a baseline, `directTime` is empty.
 */
export function lintRoot(from: string): string {
  const root = baselineRoot(from) ?? ancestorWith(from, 'launchwright.config.ts') ?? ancestorWith(from, '.git');
  if (root === null) {
    throw new LaunchwrightError('testing.lint', `No project above ${from}: no tests-baseline.json, launchwright.config.ts or git root. Run lw test lint in the project.`);
  }
  return root;
}

/**
 * Runs the Python check. Exit 1 with findings on stdout is a result. Any other failure, also exit 1
 * with an empty stdout (a Python error before the check ran), throws with the end of stderr.
 */
async function python(root: string, args: string[]): Promise<{ code: number; out: string }> {
  try {
    const { stdout } = await run('uv', [...PY_ENTRY, '--root', root, ...args], { cwd: root, maxBuffer: 64 * 1024 * 1024, timeout: PY_TIMEOUT_MS, killSignal: 'SIGKILL' });
    return { code: 0, out: stdout };
  } catch (cause) {
    const failure = cause as { code?: number | string | null; killed?: boolean; stdout?: string; stderr?: string };
    if (failure.killed === true) throw new LaunchwrightError('testing.lint', `The Python lint check ran longer than ${PY_TIMEOUT_MS} ms and was stopped.`, { cause });
    if (failure.code === 1 && (failure.stdout ?? '').trim() !== '') return { code: 1, out: failure.stdout ?? '' };
    const reason = (failure.stderr ?? '').trim().split('\n').slice(-6).join('\n') || 'it printed nothing';
    throw new LaunchwrightError(
      'testing.lint',
      `The Python lint check stopped (exit ${String(failure.code)}): uv ${PY_ENTRY.join(' ')}.\n${reason}\nFix the file it names. When Python cannot import launchwright.testing, run uv sync --all-packages.`,
      { cause },
    );
  }
}

async function eslintDirectTime(root: string): Promise<string[]> {
  const { ESLint } = await importLintPackage('lw test lint', () => import('eslint'));
  const eslint = new ESLint({
    cwd: root,
    errorOnUnmatchedPattern: false,
    overrideConfig: [{ files: TS_SOURCE, rules: { 'lw/no-direct-time': ['error', { ignoreBaseline: true }] } }],
  });
  const results = await eslint.lintFiles(TS_SOURCE);
  return results
    .filter((r) => r.messages.some((m) => m.ruleId === 'lw/no-direct-time'))
    .map((r) => r.filePath.slice(root.length + 1))
    .sort();
}

/** Writes `directTime` of `tests-baseline.json`. A file leaves the list and never joins it. */
async function writeBaseline(root: string, out: Out): Promise<number> {
  const file = join(root, 'tests-baseline.json');
  const current = JSON.parse(readFileSync(file, 'utf8')) as { directTime?: string[] };
  const found = new Set([...(await eslintDirectTime(root)), ...(JSON.parse((await python(root, ['--direct-time'])).out) as string[])]);
  const kept = current.directTime === undefined ? [...found] : current.directTime.filter((p) => found.has(p));
  const rest = { ...current };
  delete rest.directTime;
  writeFileSync(file, JSON.stringify({ directTime: kept.sort(), ...rest }, null, 2) + '\n');
  const py = kept.filter((p) => p.endsWith('.py')).length;
  out(`tests-baseline.json: directTime ${kept.length - py} TS files and ${py} Python files`);
  return 0;
}

/**
 * Every test file of the project, as the plan of `lw test --all` finds it: the tier folders of each
 * workspace package, without the folders of `testing.exclude`. Absolute paths.
 */
export function projectTestFiles(root: string, exclude: string[]): string[] {
  const packages = repoPackages(root);
  const repo = excludeFolders({ packages, files: repoTestFiles(root, packages), changes: { error: 'not read' } }, exclude);
  return repo.files.map((f) => join(root, f.path));
}

async function lintFiles(root: string, files: string[], out: Out): Promise<number> {
  const { ESLint } = await importLintPackage('lw test lint', () => import('eslint'));
  const absolute = files.map((f) => resolve(f));
  const ts = absolute.filter((f) => /\.(mts|ts|tsx)$/.test(f));
  const py = absolute.filter((f) => f.endsWith('.py'));
  let failed = false;
  if (ts.length > 0) {
    const eslint = new ESLint({ cwd: root });
    const results = await eslint.lintFiles(ts);
    const text = await (await eslint.loadFormatter('stylish')).format(results);
    if (results.some((r) => r.errorCount > 0)) failed = true;
    if (text) out(text);
  }
  if (py.length > 0) {
    const result = await python(root, py);
    if (result.code === 1) failed = true;
    if (result.out) out(result.out.replace(/\n$/, ''));
  }
  return failed ? 1 : 0;
}

const lintCommand: TestSubcommand = {
  name: 'lint',
  summary: 'Check test files and module source against the lw-test rules: lw test lint [files] (no file: every project test file), lw test lint --baseline-write',
  async run(args: string[], opts?: TestCommandOptions): Promise<number> {
    let parsed: CommandArgs<never, 'baseline-write', never>;
    try {
      parsed = parseCommandArgs({ switches: ['baseline-write'] as const }, args);
    } catch (error) {
      if (!(error instanceof UsageError)) throw error;
      const err = opts?.err ?? ((text: string) => process.stderr.write(`${text}\n`));
      err(`lw test lint: ${error.message}`);
      err(USAGE);
      return 2;
    }
    const root = lintRoot(opts?.cwd ?? process.cwd());
    const out = opts?.out ?? ((text: string) => process.stdout.write(`${text}\n`));
    if (parsed.switches.has('baseline-write')) return writeBaseline(root, out);
    if (parsed.positionals.length > 0) return lintFiles(root, parsed.positionals, out);
    const section = opts?.config?.testing;
    const cfg = testingConfig.parse(typeof section === 'object' && section !== null ? section : {});
    return lintFiles(root, projectTestFiles(root, cfg.exclude), out);
  },
};

export default lintCommand;
