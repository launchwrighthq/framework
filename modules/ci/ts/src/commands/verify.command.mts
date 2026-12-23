// `lw verify [--local | --devbox | --target <name>] [--all] [--base <ref>] [--no-test]`: the gate. It
// runs the steps of config `ci.gate`, then the steps of `moduleSteps` (`lw check` first), then
// `lw test --gate` on a test target as the last step unless `--no-test` is given (the gate workflow
// runs `lw test` in shards). When that step is `devbox verify`, devbox runs the `ci.gate` steps of
// `.devbox/steps`, and `lw verify` leaves them out. A step with `on: 'target'` runs on the target
// through `lw test exec`. The target is the one a flag names, else `local` with `CI=true`, else
// `testing.targets.full`.
import { type App, CLOCK, CONFIG, type ConfigStore, LaunchwrightError } from '@launchwrighthq/kernel';
import { UsageError } from '@launchwrighthq/kernel/args';
import { type TestingConfig, testingConfig } from '@launchwrighthq/testing';
import { gateResultLine, gateStepsHere, HUNG_CODE, parseGateResultLine, pickTarget, placeOf, placeWords, runsVerify, staleSteps, type StepFailure, unattributed } from '@launchwrighthq/testing/commands';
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

const USAGE = [
  'usage: lw verify [--local | --devbox | --target <name>] [--all] [--base <ref>] [--no-test] [--retry-failed]',
  '  --local    run the lw test step on this machine, --devbox on a devbox host, --target <name> on another test target',
  '             (default: this machine with CI=true, else testing.targets.full)',
  '  --all      run every step here, also one whose when globs match no change; devbox still carries a step whose inputs did not change',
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

/** The last gate step: `lw test --gate`, with `--all` and `--base` as `lw verify` got them, and the words that name its place. */
export function testStep(lw: string[], all: boolean, base: string, place: readonly string[]): GateStep {
  return { name: TEST_STEP, cmd: [...lw, 'test', '--gate', ...(all ? ['--all'] : []), '--base', base, ...place].map(shellWord).join(' ') };
}

/** `step` as it runs: a step with `on: 'target'` becomes `lw test exec <target words> <cmd>`. */
export function placedStep(lw: string[], step: GateStep, target: string): GateStep {
  if (step.on !== 'target') return step;
  return { ...step, cmd: [...lw, 'test', 'exec', ...placeWords(target), step.cmd].map(shellWord).join(' ') };
}

/** `gate` without the steps that `devbox verify` runs. A step that stays waits only for steps that stay. */
function stepsHere(root: string, gate: readonly GateStep[]): GateStep[] {
  const kept = gateStepsHere(root, gate);
  const names = new Set(kept.map((s) => s.name));
  return kept.map((s) => (s.after === undefined ? s : { ...s, after: s.after.filter((name) => names.has(name)) }));
}

/** The target that the flags of `lw verify` name, or undefined. */
function placeFlag(flags: Record<string, string | true>): string | undefined {
  return placeOf({ local: flags.local === true, devbox: flags.devbox === true, target: typeof flags.target === 'string' ? flags.target : undefined });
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
 * Runs the steps of `ci.gate` here with budgets, then `lw test` on the test target. A `lw test` step
 * that runs `devbox verify` has no budget: a kill would lose the ledger from which devbox resumes.
 * Returns the exit code.
 */
export async function gateCommand(args: string[], opts: VerifyCommandOptions): Promise<number> {
  const parsed = parseFlags(args, ['base', 'target'], ['all', 'no-test', 'retry-failed', 'local', 'devbox']);
  if (typeof parsed === 'string') return usage(opts, parsed);
  if (parsed.rest.length > 0) return usage(opts, `unknown argument ${parsed.rest[0]}`);
  const { all, base } = parsed.flags;
  let flag: string | undefined;
  try {
    flag = placeFlag(parsed.flags);
  } catch (err) {
    if (!(err instanceof UsageError)) throw err;
    return usage(opts, err.message);
  }
  const noTest = parsed.flags['no-test'] === true;
  if (noTest && flag !== undefined) return usage(opts, `${placeWords(flag)[0]} names the place of the lw test step; --no-test leaves that step out`);
  const config = opts.app.get(CONFIG);
  const cfg = config.section<CiConfig>('ci');
  const env = typeof opts.env === 'object' ? opts.env : process.env;
  const ci = env.CI === 'true';
  const testing = testingOf(config);
  const target = pickTarget({ cfg: testing, ci, use: 'gate', flag });
  // A CI job runs its tests in full, with no selection by devbox, unless a flag names the place.
  const onDevbox = !noTest && !(ci && flag === undefined) && runsVerify(target, opts.cwd);
  if (onDevbox && (await staleSteps(opts.cwd, testing, cfg.gate))) {
    opts.err('.devbox/steps differs from ci.gate, the test folders or the testing config, so devbox would run old steps. Run lw test targets sync and commit the file.');
    return 1;
  }
  const place = target === 'local' && flag === undefined && !onDevbox ? ['--direct'] : placeWords(target);
  const ref = typeof base === 'string' ? base : cfg.base;
  const lw = opts.lw ?? thisLw();
  const here = onDevbox ? stepsHere(opts.cwd, cfg.gate) : cfg.gate;
  const steps = [...here, ...moduleSteps(lw, opts.modules ?? [], cfg.gate)].map((s) => placedStep(lw, s, target));
  let retry: GateRecord | undefined;
  if (parsed.flags['retry-failed'] === true) {
    const record = await readRecord(opts.cwd);
    if (record === null) return usage(opts, `--retry-failed needs the record of an earlier lw verify in ${RECORD_FILE}; run lw verify first`);
    retry = record;
  }
  if (onDevbox) opts.out(`verify: ${TEST_STEP} runs devbox verify on ${target} with no budget kill`);
  const left = cfg.gate.filter((g) => !here.some((s) => s.name === g.name)).map((g) => g.name);
  if (left.length > 0) opts.out(`verify: devbox runs ${left.join(', ')} from .devbox/steps`);
  const report = await runGate({
    root: opts.cwd,
    steps: noTest ? steps : [...steps, testStep(lw, all === true, ref, place)],
    base: ref,
    budgetMs: cfg.budgetMs,
    ...(onDevbox ? { unbudgeted: new Set([TEST_STEP]) } : {}),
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
