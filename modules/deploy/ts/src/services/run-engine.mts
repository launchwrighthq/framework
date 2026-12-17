// The engine of `lw deploy run`: the key check, the lock, then plan and apply of each step in order.
import { type Clock, LaunchwrightError, messageOf } from '@launchwrighthq/kernel';
import { KEEP_RUNS } from '../drivers/run-store/contract.mts';
import type { DeployStep, EarlierStep, RollbackTo, RunContext, StepOutputs, StepPlan, StepResult, StepState } from '../drivers/step/contract.mts';
import type { Environment, StepEntry } from './environments.mts';
import { LiveRun, type LiveSettings } from './live-run.mts';
import { type GrowingMasker, type Masker, growingMasker, maskDeep } from './mask.mts';
import { MILESTONE_PREFIX, milestoneLines, progressText, recordedMilestone } from './progress.mts';
import { LOCK_TIMEOUT_MS, rollbackRun, type RunCi, type RunRecord, type RunStore, type StepProgress, type StepRecord } from './run-record.mts';
import { endSummary, stepLine, type StepTexts, stepTexts } from './step-lines.mts';

/** The step kinds of a rollback run. */
const ROLLBACK_KINDS = new Set(['release', 'verify']);

/** `--only`, `--skip` and `--from`: step names. */
export interface StepSelection {
  only?: string[];
  skip?: string[];
  from?: string;
}

/** The keys of a run: every value, and the keys whose values the run masks. */
export interface RunKeys {
  values: Readonly<Record<string, string>>;
  operatorKeys: readonly string[];
}

export interface RunInput {
  environment: Environment;
  /** Builds the step of an entry, for example `DeployStepManager.forStep`. */
  buildStep(entry: StepEntry): DeployStep;
  keys: RunKeys;
  /** Keys that the target drivers of the environment need, besides the keys of the steps. */
  targetKeys?: readonly string[];
  apply: boolean;
  select?: StepSelection;
  /** A rollback run: `to` is a run id, else the run that `rollbackRun` picks. */
  rollback?: { to?: string };
  commit: string;
  allowUnpushed?: boolean;
  host: string;
  ci: boolean;
  /** The CI run that runs this deploy, for the `ci` block of the record. */
  ciRun?: RunCi;
  root: string;
  runId: string;
  clock: Clock;
  /** The lock, the log and the live record. Required for an apply run. */
  store?: RunStore;
  /** The live write intervals and the runs that the store keeps. Default: the `deploy.runStore` defaults. */
  live?: Partial<LiveSettings>;
  breakLock?: boolean;
  lockTimeoutMs?: number;
  /** `--allow-empty-state`: each step plan passes the empty-primary guard of a Terraform state. */
  allowEmptyState?: boolean;
  /** One step line, or one line of step output. */
  out(line: string): void;
  err(line: string): void;
}

export interface RunOutcome {
  /** 0 when every step passed, 1 when a step failed. */
  code: number;
  record: RunRecord;
}

/** The entries that the selection keeps, in file order. Throws `deploy.run.select` for an unknown name. */
export function selectSteps(steps: readonly StepEntry[], select: StepSelection = {}): StepEntry[] {
  const names = steps.map((s) => s.name);
  const known = (flag: string, list: readonly string[]): void => {
    const unknown = list.filter((n) => !names.includes(n));
    if (unknown.length > 0) throw new LaunchwrightError('deploy.run.select', `${flag} names ${unknown.join(', ')}, which is not a step (steps: ${names.join(', ')})`, { context: { flag, unknown } });
  };
  known('--only', select.only ?? []);
  known('--skip', select.skip ?? []);
  known('--from', select.from === undefined ? [] : [select.from]);
  const start = select.from === undefined ? 0 : names.indexOf(select.from);
  return steps.slice(start).filter((s) => (select.only === undefined || select.only.includes(s.name)) && !(select.skip ?? []).includes(s.name));
}

/** The required keys that the key set lacks or holds empty, sorted. */
export function missingRunKeys(steps: readonly DeployStep[], targetKeys: readonly string[], values: Readonly<Record<string, string>>): string[] {
  const required = new Set([...steps.flatMap((s) => s.requires()), ...targetKeys]);
  return [...required].filter((k) => (values[k] ?? '') === '').sort();
}

interface Prepared {
  entries: StepEntry[];
  steps: DeployStep[];
  rollback?: RollbackTo;
}

/** Throws `deploy.run.keys` that names the missing keys, when there are any. */
function refuseMissingKeys(missing: readonly string[], mask: Masker): void {
  if (missing.length === 0) return;
  throw new LaunchwrightError('deploy.run.keys', mask(`missing keys: ${missing.join(', ')}. Set them in .env.ci, the --env-file, LW_CI_SECRETS or the shell.`), { context: { keys: missing } });
}

async function prepare(input: RunInput, mask: Masker): Promise<Prepared> {
  let entries: StepEntry[];
  let rollback: RollbackTo | undefined;
  // Only an apply run and a rollback use the store, so only they need its keys.
  const storeKeys = input.store !== undefined && (input.apply || input.rollback !== undefined) ? input.store.requires() : [];
  if (input.rollback) {
    // A rollback reads the store before the steps are known, so the store keys come first.
    refuseMissingKeys(missingRunKeys([], storeKeys, input.keys.values), mask);
    if (input.store === undefined) throw new LaunchwrightError('deploy.run.store', 'a rollback reads the run log, and this run has no log store');
    const to = rollbackRun(await input.store.log.read(input.environment.name), input.rollback.to);
    if (to === undefined) {
      const which = input.rollback.to === undefined ? 'no good run before the newest one' : `no good run ${input.rollback.to}`;
      throw new LaunchwrightError('deploy.run.rollback', `the log of ${input.environment.name} holds ${which}`, { context: { environment: input.environment.name } });
    }
    const inputs = to.steps.find((s) => s.kind === 'release')?.inputs as RollbackTo['inputs'] | undefined;
    rollback = { run: to.run, releases: to.releases, ...(inputs ? { inputs } : {}) };
    entries = input.environment.steps.filter((s) => ROLLBACK_KINDS.has(s.kind));
  } else {
    entries = selectSteps(input.environment.steps, input.select);
  }
  if (entries.length === 0) throw new LaunchwrightError('deploy.run.select', `the selection leaves no step of ${input.environment.name} to run`);
  const steps = entries.map((e) => input.buildStep(e));
  refuseMissingKeys(missingRunKeys(steps, [...(input.targetKeys ?? []), ...storeKeys], input.keys.values), mask);
  return { entries, steps, ...(rollback ? { rollback } : {}) };
}

/** Runs the steps. Pre-step refusals throw a `deploy.run.*` error; a failed step gives code 1. */
export async function runEnvironment(input: RunInput): Promise<RunOutcome> {
  const operatorValues = new Set(input.keys.operatorKeys.map((k) => input.keys.values[k]).filter((v): v is string => v !== undefined));
  const mask = growingMasker(operatorValues);
  const prepared = await prepare(input, mask);
  const apply = input.apply || prepared.rollback !== undefined;
  const record = newRecord(input, prepared, apply, mask);
  const store = apply ? lockStore(input) : undefined;
  if (store) await takeLock(input, store, record);
  const live = store ? new LiveRun({ store, record, mask, clock: input.clock, ...input.live, err: input.err }) : undefined;
  live?.start();
  let ended = false;
  // A GitHub Actions log folds each step between its start and end lines.
  const groups = input.keys.values.GITHUB_ACTIONS === 'true';
  try {
    await runSteps(input, prepared, { apply, record, mask, groups, ...(live ? { live } : {}) });
    ended = true;
  } finally {
    endRecord(record, input.clock, ended);
    if (store && live) await closeRun(input, { store, live, record, mask });
  }
  return { code: record.result === 'ok' ? 0 : 1, record: maskDeep(record, mask) };
}

/** The record at the start: result `running` and every selected step `queued`, with its title. */
function newRecord(input: RunInput, prepared: Prepared, apply: boolean, mask: Masker): RunRecord {
  return {
    run: input.runId,
    environment: input.environment.name,
    commit: input.commit,
    host: input.host,
    result: 'running',
    apply,
    startedAt: input.clock.date().toISOString(),
    ...(input.ciRun ? { ci: input.ciRun } : {}),
    steps: prepared.entries.map((e, i) => ({ name: e.name, kind: e.kind, state: 'queued' as const, ms: 0, title: stepTexts(e, prepared.steps[i] as DeployStep, mask).title })),
    releases: {},
    ...(input.allowUnpushed ? { allowUnpushed: true as const } : {}),
    ...(prepared.rollback ? { rollback: prepared.rollback.run } : {}),
  };
}

async function takeLock(input: RunInput, store: RunStore, record: RunRecord): Promise<void> {
  if (input.breakLock) {
    const old = await store.lock.break(input.environment.name, input.lockTimeoutMs ?? LOCK_TIMEOUT_MS, new Date(record.startedAt));
    if (old) input.err(`broke the lock of run ${old.run} on ${old.host} since ${old.startedAt}`);
  }
  await store.lock.acquire(input.environment.name, { run: record.run, host: record.host, commit: record.commit, startedAt: record.startedAt });
}

/**
 * The final record: the result, the end time, and only the steps that ended or were skipped. A run
 * that stopped on an error between the steps is `failed`.
 */
function endRecord(record: RunRecord, clock: Clock, ended: boolean): void {
  record.steps = record.steps.filter((s) => s.state !== 'queued' && s.state !== 'running');
  if (record.result === 'running') record.result = ended ? 'ok' : 'failed';
  record.finishedAt = clock.date().toISOString();
}

/** The last live write, the log record and the prune of old runs, then the lock release. */
async function closeRun(input: RunInput, run: { store: RunStore; live: LiveRun; record: RunRecord; mask: Masker }): Promise<void> {
  const { store, live, record, mask } = run;
  try {
    await live.finish();
    await store.log.append(input.environment.name, maskDeep(record, mask));
    try {
      await store.prune(input.environment.name, input.live?.keepRuns ?? KEEP_RUNS);
    } catch (e) {
      input.err(`deploy: old runs not pruned: ${mask(messageOf(e))}`);
    }
  } finally {
    await store.lock.release(input.environment.name, record.run);
  }
}

function lockStore(input: RunInput): RunStore {
  if (input.store === undefined) throw new LaunchwrightError('deploy.run.store', 'an apply run takes the lock of its environment, and this run has no lock store');
  return input.store;
}

/** The state of one run that the step loop changes. `live` is set in an apply run. */
interface Running {
  apply: boolean;
  record: RunRecord;
  mask: GrowingMasker;
  /** True in a GitHub Actions job: each step prints between `::group::` and `::endgroup::`. */
  groups: boolean;
  live?: LiveRun;
}

/** What a step reported while it ran: its latest milestone. */
interface Reported {
  latest?: StepProgress;
}

/** Prints a line of a step and keeps it in the step log. */
function stepPrint(input: RunInput, run: Running, step: string, line: string): void {
  input.out(line);
  run.live?.log(step, line);
}

/** The run context of one step. Its milestones go to the screen, the step log and `reported`. */
function runContext(input: RunInput, prepared: Prepared, run: Running, entry: StepEntry, earlier: readonly EarlierStep[], reported: Reported): RunContext {
  const { apply, mask, live } = run;
  const progress = (text: string): void => {
    for (const line of milestoneLines(mask(text))) {
      stepPrint(input, run, entry.name, `${MILESTONE_PREFIX}${line}`);
      reported.latest = { text: recordedMilestone(line), at: input.clock.date().toISOString() };
      live?.progress(entry.name, reported.latest);
    }
  };
  return {
    environment: input.environment.name,
    commit: input.commit,
    apply,
    ci: input.ci,
    root: input.root,
    env: input.keys.values,
    targets: stepScope(input.environment, entry, prepared.rollback !== undefined),
    earlier: [...earlier],
    ...(prepared.rollback ? { rollback: prepared.rollback } : {}),
    run: input.runId,
    ...(input.allowEmptyState === true ? { allowEmptyState: true } : {}),
    log: (line) => {
      const text = progressText(line);
      if (text !== undefined) {
        progress(text);
        return;
      }
      const masked = mask(line);
      input.out(`  ${masked}`);
      // One more space keeps an output line that looks like a milestone out of the milestone reader.
      live?.log(entry.name, masked.startsWith(MILESTONE_PREFIX) ? ` ${masked}` : masked);
    },
    progress,
    addSecrets: (values) => mask.add(values),
  };
}

/** Opens the group of a step in a GitHub Actions job, then prints its start line. */
function printStart(input: RunInput, run: Running, entry: StepEntry, texts: StepTexts): void {
  if (run.groups) input.out(`::group::${entry.name}: ${texts.title}`);
  stepPrint(input, run, entry.name, stepLine(entry.name, 'started', null, texts.start));
}

async function runSteps(input: RunInput, prepared: Prepared, run: Running): Promise<void> {
  const started: Array<{ name: string; step: DeployStep; ctx: RunContext }> = [];
  try {
    await stepsInOrder(input, prepared, run, started);
  } finally {
    await finishSteps(input, started, run.mask);
  }
}

/** Calls `finish` of each started step, the last one first. A failed finish prints its error and keeps the result. */
async function finishSteps(input: RunInput, started: ReadonlyArray<{ name: string; step: DeployStep; ctx: RunContext }>, mask: Masker): Promise<void> {
  for (const { name, step, ctx } of [...started].reverse()) {
    if (step.finish === undefined) continue;
    try {
      await step.finish(ctx);
    } catch (e) {
      input.err(`step ${name} could not finish: ${mask(errorText(e))}`);
    }
  }
}

async function stepsInOrder(input: RunInput, prepared: Prepared, run: Running, started: Array<{ name: string; step: DeployStep; ctx: RunContext }>): Promise<void> {
  const { apply, record, mask, live } = run;
  const earlier: EarlierStep[] = [];
  let failed = false;
  for (const [i, entry] of prepared.entries.entries()) {
    const step = prepared.steps[i] as DeployStep;
    const texts = stepTexts(entry, step, mask);
    if (failed) {
      record.steps[i] = { name: entry.name, kind: entry.kind, state: 'skipped', ms: 0, title: texts.title };
      input.out(stepLine(entry.name, 'skipped', null));
      continue;
    }
    const reported: Reported = {};
    const ctx = runContext(input, prepared, run, entry, earlier, reported);
    started.push({ name: entry.name, step, ctx });
    record.steps[i] = { name: entry.name, kind: entry.kind, state: 'running', ms: 0, title: texts.title };
    live?.stepStarted(entry.name);
    printStart(input, run, entry, texts);
    const t0 = input.clock.now();
    const done = waitsForInfra(await runStep(step, ctx, apply), apply, earlier);
    const ms = input.clock.now() - t0;
    const entryRecord: StepRecord = {
      ...done.record,
      name: entry.name,
      kind: entry.kind,
      state: done.state,
      ms,
      title: texts.title,
      ...(done.summary ? { summary: mask(done.summary) } : {}),
      ...(reported.latest ? { progress: reported.latest } : {}),
      ...(done.state === 'changed' && texts.done !== undefined ? { done: texts.done } : {}),
    };
    if (done.error !== undefined) {
      failed = true;
      record.result = 'failed';
      entryRecord.error = mask(done.error);
    }
    record.steps[i] = entryRecord;
    Object.assign(record.releases, done.releases ?? {});
    const endLine = mask(stepLine(entry.name, done.state, ms, endSummary(texts, done.state, entryRecord.summary, entryRecord.error)));
    live?.log(entry.name, endLine);
    live?.stepEnded();
    earlier.push({
      name: entry.name,
      kind: entry.kind,
      state: done.state,
      outputs: done.outputs,
      ...(done.pending ? { pending: done.pending } : {}),
      ...(done.secretOutputs ? { secretOutputs: done.secretOutputs } : {}),
    });
    if (run.groups) input.out('::endgroup::');
    input.out(endLine);
    if (done.error !== undefined) input.err(`step ${entry.name} failed: ${entryRecord.error}`);
  }
}

/** The targets of a step: its own `targets`, else those of the environment, in environment order, last first in a rollback. */
function stepScope(environment: Environment, entry: StepEntry, rollback: boolean): string[] {
  const scope = entry.targets === undefined ? environment.targets : environment.targets.filter((t) => entry.targets?.includes(t));
  return rollback ? [...scope].reverse() : [...scope];
}

/**
 * In a plan run, a step whose plan fails after an `infra` step that plans a change is `planned`:
 * its target can be what that infra step makes, such as the droplet of a fresh environment. The
 * summary keeps the error. An apply run keeps the failure.
 */
function waitsForInfra(done: StepDone, apply: boolean, earlier: readonly EarlierStep[]): StepDone {
  const infra = earlier.find((e) => e.kind === 'infra' && e.state === 'planned');
  if (apply || done.error === undefined || infra === undefined) return done;
  return { state: 'planned', outputs: {}, record: {}, summary: `waits for step ${infra.name}: ${done.error}` };
}

interface StepDone {
  state: StepState;
  summary?: string;
  outputs: StepOutputs;
  record: Record<string, unknown>;
  releases?: Record<string, string>;
  error?: string;
  /** The output names that wait for the apply, from a plan that the run did not apply. */
  pending?: string[];
  /** The output keys whose values are secret. */
  secretOutputs?: string[];
}

async function runStep(step: DeployStep, ctx: RunContext, apply: boolean): Promise<StepDone> {
  let plan: StepPlan;
  try {
    plan = await step.plan(ctx);
  } catch (e) {
    return nodesWait(e, apply) ?? { state: 'failed', outputs: {}, record: {}, error: errorText(e) };
  }
  const planned: StepDone = {
    state: plan.state,
    outputs: plan.outputs ?? {},
    record: plan.record ?? {},
    ...(plan.summary ? { summary: plan.summary } : {}),
    ...(plan.secretOutputs ? { secretOutputs: plan.secretOutputs } : {}),
  };
  if (!apply || plan.state === 'unchanged') return plan.pending && plan.pending.length > 0 ? { ...planned, pending: plan.pending } : planned;
  let result: StepResult;
  try {
    result = await step.apply(plan, ctx);
  } catch (e) {
    return { ...planned, state: 'failed', error: errorText(e) };
  }
  const secretOutputs = result.secretOutputs ?? plan.secretOutputs;
  return {
    state: result.state,
    outputs: result.outputs ?? planned.outputs,
    ...(secretOutputs ? { secretOutputs } : {}),
    record: { ...planned.record, ...(result.record ?? {}) },
    ...((result.summary ?? plan.summary) ? { summary: result.summary ?? plan.summary } : {}),
    ...(result.releases ? { releases: result.releases } : {}),
  };
}

/**
 * In a plan run, a step whose target takes its nodes from an output that an earlier plan only
 * declares pending is `planned`, and every output of it waits too. An apply run keeps the failure.
 */
function nodesWait(e: unknown, apply: boolean): StepDone | undefined {
  if (apply || !(e instanceof LaunchwrightError) || e.code !== 'deploy.target.nodes_from_waits') return undefined;
  const waits = typeof e.context.waits === 'string' ? e.context.waits : 'an earlier step';
  return { state: 'planned', outputs: {}, record: {}, summary: `waits for ${waits}`, pending: ['*'] };
}

function errorText(e: unknown): string {
  return e instanceof LaunchwrightError ? `${e.code}: ${e.message}` : messageOf(e);
}
