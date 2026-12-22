// `lw verify [--target <name>] [--all] [--base <ref>] [--no-test]`: the gate. It runs
// the steps of config `ci.gate`, then the steps of `moduleSteps` (`lw check` first), then
// `lw test --gate` on a test target as the last step unless
// `--no-test` is given (the gate workflow runs `lw test` in shards). A step with `on: 'target'` runs
// on that target through `lw test exec`. The target is `--target`, else `local` with `CI=true`,
// else `testing.targets.full`.
import { type App, CLOCK, CONFIG, type ConfigStore, LaunchwrightError } from '@launchwrighthq/kernel';
import { type TestingConfig, testingConfig } from '@launchwrighthq/testing';
import { gateResultLine, HUNG_CODE, parseGateResultLine, pickTarget, type StepFailure, unattributed } from '@launchwrighthq/testing/commands';
import type { CiConfig, GateStep } from '../config.mts';
import { parseFlags } from '../services/flags.mts';
import { runGate, type StepReport } from '../services/gate.mts';
import { type GateRecord, RECORD_FILE, readRecord } from '../services/record.mts';

export interface VerifyCommandOptions {
  /** The project's app, booted with the ci provider. */
  app: App;
  /** The project root. */
  cwd: string;
  out: (line: string) => void;
  err: (line: string) => void;
  /** The command that starts `lw` for the `lw test` step. Default: this process's Node and script. */
  lw?: string[];
  /** The names of the installed modules. The CLI passes them. */
  modules?: string[];
  /** `CI` comes from here. The CLI gives the name of the project environment, a string; then the process env applies. */
  env?: Record<string, string | undefined> | string;
}

/**
 * Tells an `lw` step to evaluate the config with the shell only, as `lw verify` does, and to leave the
 * local env file out. `cli/src/env-file.mts` reads it.
 */
const STEP_ENV = { LW_SHELL_CONFIG: '1' };

/** The name of the last gate step, and its key in the result record. */
const TEST_STEP = 'lw test';

/**
 * The test targets that run `lw test --gate` as `devbox verify`: the drivers `devbox-ssh` and
 * `devbox-runpod` of the testing module. The devbox watchdog limits that run and resumes it from
 * its ledger, so a budget kill here would only lose the ledger.
 */
const DEVBOX_TARGETS: ReadonlySet<string> = new Set(['devbox-ssh', 'devbox-runpod']);

const USAGE = [
  'usage: lw verify [--target <name>] [--all] [--base <ref>] [--no-test] [--retry-failed]',
  '  --target   the test target of the lw test step (default: local with CI=true, else testing.targets.full)',
  '  --all      run every step and lw test --all, without test impact',
  '  --base     the branch to compare with for test impact (default: ci.base)',
  '  --no-test  run the steps of ci.gate without the lw test step',
  '  --retry-failed  carry the steps that passed in the last run, unless a file changed since then touches them',
];

function usage(opts: VerifyCommandOptions, problem?: string): number {
  if (problem) opts.err(problem);
  for (const line of USAGE) opts.err(line);
  return 2;
}

/** A word for `bash -c`: as it is when it holds only safe characters, else in single quotes. */
function shellWord(word: string): string {
  return /^[A-Za-z0-9_@%+=:,./-]+$/.test(word) ? word : `'${word.replaceAll("'", "'\\''")}'`;
}

/**
 * The last gate step: `lw test --gate` on `target`, with `--all` and `--base` as `lw verify` got
 * them. `--gate` makes a devbox target run `devbox verify`.
 */
export function testStep(lw: string[], all: boolean, base: string, target: string): GateStep {
  return { name: TEST_STEP, cmd: [...lw, 'test', '--gate', ...(all ? ['--all'] : []), '--base', base, '--target', target].map(shellWord).join(' ') };
}

/** `step` as it runs: a step with `on: 'target'` becomes `lw test exec --target <target> <cmd>`. */
export function placedStep(lw: string[], step: GateStep, target: string): GateStep {
  if (step.on !== 'target') return step;
  return { ...step, cmd: [...lw, 'test', 'exec', '--target', target, step.cmd].map(shellWord).join(' ') };
}

/**
 * The gate steps that run after the steps of `ci.gate`: `lw check` in every project,
 * `lw contract --check` when the `api` module is installed, and `lw qa check` when the `qa` module
 * is installed. A step that `ci.gate` already has, by name or by command, is not added twice.
 */
export function moduleSteps(lw: string[], modules: readonly string[], gate: readonly GateStep[]): GateStep[] {
  const steps: string[][] = [['check']];
  if (modules.includes('api')) steps.push(['contract', '--check']);
  if (modules.includes('qa')) steps.push(['qa', 'check']);
  return steps
    .map((args) => ({ name: ['lw', ...args].join(' '), cmd: [...lw, ...args].map(shellWord).join(' ') }))
    .filter((s) => !gate.some((g) => g.name === s.name || g.cmd.trim() === s.name));
}

/**
 * The entries of the result record: one per failed or hung step, by step name. The step `lw test`
 * takes `attributable` and `failedFiles` from the record that `lw test` printed. Each other step
 * names no file. A hung step has the code `HUNG_CODE`.
 */
export function failuresOf(steps: readonly StepReport[]): Record<string, StepFailure> {
  const failures: Record<string, StepFailure> = {};
  for (const step of steps) {
    if (step.state !== 'fail' && step.state !== 'hung') continue;
    const code = step.state === 'hung' ? HUNG_CODE : (step.code ?? 1);
    const test = step.name === TEST_STEP && step.resultLine !== undefined ? parseGateResultLine(step.resultLine)?.test : undefined;
    failures[step.name] = test ? { ...test, code } : unattributed(code);
  }
  return failures;
}

/** The `lw` of this process: Node and the `lw` script it runs. */
function thisLw(): string[] {
  const script = process.argv[1];
  if (script === undefined) throw new LaunchwrightError('ci.verify', 'cannot tell which lw runs this command: process.argv has no script');
  return [process.execPath, script];
}

/**
 * Config section `testing`. An app without the testing provider has no parsed section: then the
 * raw section, or none, goes through the testing schema, which gives the defaults.
 */
function testingOf(config: ConfigStore): TestingConfig {
  try {
    return testingConfig.parse(config.section('testing'));
  } catch (err) {
    if (!(err instanceof LaunchwrightError) || err.code !== 'kernel.config.missing') throw err;
    return testingConfig.parse({});
  }
}

/**
 * Runs the steps of `ci.gate` here with budgets, then `lw test` on the test target. On a devbox
 * target the `lw test` step has no budget. Returns the exit code.
 */
export async function gateCommand(args: string[], opts: VerifyCommandOptions): Promise<number> {
  const parsed = parseFlags(args, ['base', 'target'], ['all', 'no-test', 'retry-failed']);
  if (typeof parsed === 'string') return usage(opts, parsed);
  if (parsed.rest.length > 0) return usage(opts, `unknown argument ${parsed.rest[0]}`);
  const { all, base, target: flag } = parsed.flags;
  const noTest = parsed.flags['no-test'] === true;
  if (noTest && typeof flag === 'string') return usage(opts, '--target sends the lw test step to a target; --no-test leaves that step out');
  const config = opts.app.get(CONFIG);
  const cfg = config.section<CiConfig>('ci');
  const env = typeof opts.env === 'object' ? opts.env : process.env;
  const target = pickTarget({ cfg: testingOf(config), ci: env.CI === 'true', selected: false, flag: typeof flag === 'string' ? flag : undefined });
  const ref = typeof base === 'string' ? base : cfg.base;
  const lw = opts.lw ?? thisLw();
  const steps = [...cfg.gate, ...moduleSteps(lw, opts.modules ?? [], cfg.gate)].map((s) => placedStep(lw, s, target));
  let retry: GateRecord | undefined;
  if (parsed.flags['retry-failed'] === true) {
    const record = await readRecord(opts.cwd);
    if (record === null) return usage(opts, `--retry-failed needs the record of an earlier lw verify in ${RECORD_FILE}; run lw verify first`);
    retry = record;
  }
  const watched = !noTest && DEVBOX_TARGETS.has(target);
  if (watched) opts.out(`verify: ${TEST_STEP} runs on ${target} with no budget kill: the devbox watchdog owns its limit`);
  const report = await runGate({
    root: opts.cwd,
    steps: noTest ? steps : [...steps, testStep(lw, all === true, ref, target)],
    base: ref,
    budgetMs: cfg.budgetMs,
    ...(watched ? { unbudgeted: new Set([TEST_STEP]) } : {}),
    parallel: cfg.parallel,
    all: all === true,
    record: true,
    env: { ...process.env, ...STEP_ENV },
    ...(retry ? { retryFailed: retry } : {}),
    out: opts.out,
    err: opts.err,
    clock: opts.app.get(CLOCK),
    limits: cfg,
  });
  if (report.ok) return 0;
  opts.out(gateResultLine(failuresOf(report.steps)));
  return 1;
}

/** The command spec. The CLI registers it under its name. `run` returns the exit code. */
export const verifyCommand = {
  name: 'verify',
  summary: 'Run the gate: the steps of ci.gate here with time budgets, then lw test on a test target',
  app: 'boot' as const,
  needs: [{ need: 'installedModules', as: 'modules' }],
  run(args: string[], opts: VerifyCommandOptions): Promise<number> {
    return gateCommand(args, opts);
  },
};

export default verifyCommand;
