// Runs the jobs of a GitHub Actions workflow on this machine: the same `needs` graph, `if:` gates,
// `env:`, matrix, `run:` text and outputs as Actions. Each `run:` step runs with bash in a temp
// workspace. It runs the subset the ci workflow stubs use.
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Clock, LaunchwrightError, messageOf, systemClock } from '@launchwrighthq/kernel';
import type { RunLimits } from '../config.mts';
import { conditionSource, evaluate, expressionsIn, interpolate, mentionsStatusFunction, parseExpression, type Scope, toText, truthy } from './expr.mts';
import { runProcess } from './process.mts';
import { type Shim, SHIMS } from './shims.mts';
import {
  actionName,
  auditWorkflow,
  type Job,
  jobOrder,
  loadWorkflow,
  needsOf,
  parseKeyFile,
  reusablePath,
  secretNames,
  type Step,
  transitiveNeeds,
  varNames,
  type Workflow,
  workflowCall,
} from './workflow.mts';

/** Where `secrets.*` come from: the secrets module's store driver fits this shape. */
export interface SecretSource {
  get(key: string): Promise<string | undefined>;
}

/** Where `vars.*` come from: the repository variables of Actions, by name. */
export interface VarSource {
  list(): Promise<Record<string, string>>;
}

/** GitHub nests reusable workflows at most 4 levels deep. The runner keeps the same limit. */
const MAX_CALL_DEPTH = 4;

export type Result = 'success' | 'failure' | 'skipped';

export interface JobResult {
  result: Result;
  outputs: Record<string, string>;
  seconds: number;
}

export interface RunOptions {
  /** The project root. The checkout shim copies from it. */
  projectRoot: string;
  /** The `github` context. `workspace` is set by the runner. */
  github: Record<string, unknown>;
  /** Runs only this job and the jobs it needs. */
  job?: string;
  /** The source of every `secrets.X` the selected jobs read. */
  secrets?: SecretSource;
  /** The source of every `vars.X` the selected jobs read. An unset variable is empty, as on Actions. */
  vars?: VarSource;
  /** The base env of each bash step. The default is this process's env. */
  env?: NodeJS.ProcessEnv;
  /** The temp folder for workspaces. The default is the OS temp folder. */
  tempRoot?: string;
  /** Keeps the temp workspace after the run, to inspect it. */
  keep?: boolean;
  shims?: Readonly<Record<string, Shim>>;
  log: (line: string) => void;
  /** The time source of the job durations. Default: `systemClock`. */
  clock?: Clock;
  /** The budgets of the shims and of the kill of a step. Default: the defaults of config section `ci`. */
  limits?: RunLimits;
}

/** The budget of a step without `timeout-minutes`: 360 minutes, the default of Actions. */
const STEP_TIMEOUT_MINUTES = 360;

export interface RunReport {
  jobs: Record<string, JobResult>;
  ok: boolean;
  /** The temp workspace. It is gone after the run unless `keep` was set. */
  workspace: string;
}

/** Replaces every secret value in a line with `***`, as Actions masks its log. */
export function masker(values: string[]): (line: string) => string {
  const secrets = values.filter((v) => v.length > 0).sort((a, b) => b.length - a.length);
  if (secrets.length === 0) return (line) => line;
  return (line) => secrets.reduce((out, s) => out.split(s).join('***'), line);
}

interface StatusOver {
  success(): boolean;
  failure(): boolean;
}

/** A job's `success()` needs every ancestor green. A step's needs no earlier step red. */
function statusOver(results: Result[], skippedIsFailure: boolean): StatusOver {
  return {
    success: () => results.every((r) => r === 'success' || (!skippedIsFailure && r === 'skipped')),
    failure: () => results.some((r) => r === 'failure'),
  };
}

/** An absent `if:` is `success()`. A present one without a status function gets `success() &&`. */
function gate(ifSrc: unknown, scope: Scope): boolean {
  if (ifSrc === undefined) return scope.status.success();
  const src = conditionSource(ifSrc);
  const value = truthy(evaluate(parseExpression(src), scope));
  return mentionsStatusFunction(src) ? value : scope.status.success() && value;
}

function evalMap(map: Record<string, unknown> | undefined, scope: Scope): Record<string, string> {
  return Object.fromEntries(Object.entries(map ?? {}).map(([k, v]) => [k, interpolate(toText(v), scope)]));
}

function expandMatrix(job: Job, scope: Scope): Array<Record<string, unknown>> {
  if (!job.strategy?.matrix) return [{}];
  let combos: Array<Record<string, unknown>> = [{}];
  for (const [key, raw] of Object.entries(job.strategy.matrix)) {
    const values = typeof raw === 'string' ? evaluate(parseExpression(conditionSource(raw)), scope) : raw;
    if (!Array.isArray(values)) throw new LaunchwrightError('ci.workflow.matrix', `matrix ${key} is not a list`);
    combos = combos.flatMap((c) => values.map((v: unknown) => ({ ...c, [key]: v })));
  }
  return combos;
}

/** The jobs to run: all, or one job plus every job it needs. */
function selectJobs(wf: Workflow, job: string | undefined): string[] {
  const order = jobOrder(wf.jobs);
  if (job === undefined) return order;
  if (!Object.hasOwn(wf.jobs, job)) {
    throw new LaunchwrightError('ci.run.job', `${wf.path} has no job ${job}; jobs: ${order.join(', ')}`, { context: { job } });
  }
  const wanted = transitiveNeeds(wf.jobs, job).add(job);
  return order.filter((id) => wanted.has(id));
}

async function resolveSecrets(names: string[], source: SecretSource | undefined): Promise<Record<string, string>> {
  if (names.length === 0) return {};
  if (!source) {
    throw new LaunchwrightError('ci.run.secrets', `the workflow reads secrets ${names.join(', ')}, and no secret store is set; install the secrets module`, {
      context: { keys: names },
    });
  }
  const out: Record<string, string> = {};
  const missing: string[] = [];
  for (const name of names) {
    const value = await source.get(name);
    if (value === undefined) missing.push(name);
    else out[name] = value;
  }
  if (missing.length > 0) {
    throw new LaunchwrightError('ci.run.secrets', `the secret store has no ${missing.join(', ')}`, { context: { keys: missing } });
  }
  return out;
}

/**
 * The values of the `vars.X` names the jobs read. A name the source does not hold is empty, as on
 * Actions, and the log says so.
 */
async function resolveVars(names: string[], source: VarSource | undefined, log: (line: string) => void): Promise<Record<string, string>> {
  if (names.length === 0) return {};
  if (!source) {
    throw new LaunchwrightError('ci.run.vars', `the workflow reads vars ${names.join(', ')}, and no variable source is set`, { context: { keys: names } });
  }
  const all = await source.list();
  const unset = names.filter((n) => !Object.hasOwn(all, n));
  if (unset.length > 0) log(`vars: ${unset.join(', ')} not set, empty here`);
  return Object.fromEntries(names.map((n) => [n, all[n] ?? '']));
}

/** The reusable workflows that the jobs call, by path, loaded and audited, and the ones they call. */
async function loadCallees(wf: Workflow, ids: string[], root: string, shims: ReadonlySet<string>, out: Map<string, Workflow>, depth = 1): Promise<void> {
  for (const id of ids) {
    const uses = wf.jobs[id]?.uses;
    const path = uses === undefined ? null : reusablePath(uses);
    if (path === null || out.has(path)) continue;
    if (depth > MAX_CALL_DEPTH) throw new LaunchwrightError('ci.run.audit', `${wf.path}: ${id} calls ${path} past ${MAX_CALL_DEPTH} levels of reusable workflows`, { context: { job: id } });
    const callee = await loadWorkflow(join(root, path));
    if (workflowCall(callee) === null) throw new LaunchwrightError('ci.run.audit', `${path} has no on.workflow_call, so ${id} cannot call it`, { context: { job: id, path } });
    const problems = auditWorkflow(callee, shims);
    if (problems.length > 0) throw new LaunchwrightError('ci.run.audit', `${path} cannot run here:\n  ${problems.join('\n  ')}`, { context: { problems } });
    out.set(path, callee);
    await loadCallees(callee, Object.keys(callee.jobs), root, shims, out, depth + 1);
  }
}

/**
 * The names that the jobs read, and the names that the reusable workflows they call read. For
 * secrets, a callee counts only with `secrets: inherit`: a map of secrets names its own values.
 */
function namesRead(wf: Workflow, ids: string[], callees: Map<string, Workflow>, context: 'secrets' | 'vars'): string[] {
  const read = context === 'secrets' ? secretNames : varNames;
  const names = new Set(read(wf, ids));
  for (const id of ids) {
    const job = wf.jobs[id] as Job;
    const path = reusablePath(job.uses ?? '');
    const callee = path === null ? undefined : callees.get(path);
    if (!callee || (context === 'secrets' && job.secrets !== 'inherit')) continue;
    for (const n of namesRead(callee, Object.keys(callee.jobs), callees, context)) names.add(n);
  }
  return [...names].sort();
}

/** A `with:` value: one whole `${{ }}` keeps the type of its value, any other text is interpolated. */
function inputValue(raw: unknown, scope: Scope): unknown {
  if (typeof raw !== 'string') return raw;
  const whole = /^\s*\$\{\{([\s\S]*)\}\}\s*$/.exec(raw);
  if (whole && expressionsIn(raw).length === 1) return evaluate(parseExpression((whole[1] as string).trim()), scope);
  return interpolate(raw, scope);
}

class LocalRun {
  private readonly mask: (line: string) => string;
  private readonly shims: Readonly<Record<string, Shim>>;

  constructor(
    private readonly wf: Workflow,
    private readonly opts: RunOptions,
    private readonly workspace: string,
    private readonly secrets: Record<string, string>,
    private readonly ctx: { vars: Record<string, string>; callees: Map<string, Workflow>; inputs: Record<string, unknown>; masked: string[]; prefix: string },
  ) {
    this.mask = masker(ctx.masked);
    this.shims = opts.shims ?? SHIMS;
  }

  log(line: string): void {
    this.opts.log(this.mask(line));
  }

  private contexts(extra: Record<string, unknown>): Record<string, unknown> {
    return {
      github: { ...this.opts.github, workspace: this.workspace },
      runner: { os: 'Linux', temp: join(this.workspace, '..', 'temp'), environment: 'self-hosted' },
      secrets: this.secrets,
      vars: this.ctx.vars,
      // A local run has no workflow_dispatch input: each `inputs.<name>` is null. A reusable
      // workflow gets the `with:` of its caller.
      inputs: this.ctx.inputs,
      env: {},
      matrix: {},
      steps: {},
      needs: {},
      ...extra,
    };
  }

  async run(ids: string[]): Promise<Record<string, JobResult>> {
    const results: Record<string, JobResult> = {};
    const workflowEnv = evalMap(this.wf.env, { contexts: this.contexts({}), status: statusOver([], false) });
    for (const id of ids) {
      const job = this.wf.jobs[id] as Job;
      const needs = Object.fromEntries(needsOf(job).map((n) => [n, results[n]]));
      const status = statusOver([...transitiveNeeds(this.wf.jobs, id)].map((n) => (results[n] as JobResult).result), true);
      const scope: Scope = { contexts: this.contexts({ needs, env: workflowEnv }), status };
      const label = `${this.ctx.prefix}${id}`;
      if (!gate(job.if, scope)) {
        results[id] = { result: 'skipped', outputs: Object.fromEntries(Object.keys(job.outputs ?? {}).map((k) => [k, ''])), seconds: 0 };
        this.log(`== ${label}: skipped`);
        continue;
      }
      this.log(`== ${label}`);
      const clock = this.opts.clock ?? systemClock;
      const started = clock.now();
      const r = job.uses === undefined ? await this.runJob(id, job, scope, workflowEnv) : await this.callWorkflow(id, job, scope);
      results[id] = { ...r, seconds: Math.round((clock.now() - started) / 100) / 10 };
      this.log(`== ${label}: ${r.result} (${results[id].seconds}s)`);
    }
    return results;
  }

  /**
   * A job with `uses: ./.github/workflows/<file>.yml`: the jobs of that workflow run here in
   * `needs` order, with `inputs` from `with:` and the secrets of `secrets:`. The job's outputs are
   * the `on.workflow_call.outputs` of the callee, read over its `jobs` context.
   */
  private async callWorkflow(id: string, job: Job, scope: Scope): Promise<Omit<JobResult, 'seconds'>> {
    const path = reusablePath(job.uses as string) as string;
    const callee = this.ctx.callees.get(path) as Workflow;
    const call = workflowCall(callee) as NonNullable<ReturnType<typeof workflowCall>>;
    const given = Object.fromEntries(Object.entries(job.with ?? {}).map(([k, v]) => [k, inputValue(v, scope)]));
    const unknown = Object.keys(given).filter((k) => !Object.hasOwn(call.inputs, k));
    if (unknown.length > 0) throw new LaunchwrightError('ci.run.inputs', `${id}: ${path} has no input ${unknown.join(', ')}`, { context: { job: id, inputs: unknown } });
    const inputs: Record<string, unknown> = {};
    for (const [name, spec] of Object.entries(call.inputs)) {
      if (Object.hasOwn(given, name)) inputs[name] = given[name];
      else if (spec.default !== undefined) inputs[name] = spec.default;
      else if (spec.required === true) throw new LaunchwrightError('ci.run.inputs', `${id}: ${path} needs input ${name}`, { context: { job: id, input: name } });
      else inputs[name] = null;
    }
    const secrets = job.secrets === 'inherit' ? this.secrets : evalMap(job.secrets as Record<string, unknown> | undefined, scope);
    const child = new LocalRun(callee, this.opts, this.workspace, secrets, { ...this.ctx, inputs, prefix: `${this.ctx.prefix}${id}/` });
    const jobs = await child.run(jobOrder(callee.jobs));
    const failed = Object.values(jobs).some((j) => j.result === 'failure');
    const jobScope: Scope = { contexts: { ...scope.contexts, inputs, jobs }, status: scope.status };
    const outputs = Object.fromEntries(Object.entries(call.outputs).map(([k, spec]) => [k, interpolate(toText(spec.value), jobScope)]));
    return { result: failed ? 'failure' : 'success', outputs };
  }

  private async runJob(id: string, job: Job, scope: Scope, workflowEnv: Record<string, string>): Promise<Omit<JobResult, 'seconds'>> {
    const jobEnv = { ...workflowEnv, ...evalMap(job.env, scope) };
    let failed = false;
    let steps: Record<string, StepRecord> = {};
    for (const matrix of expandMatrix(job, scope)) {
      if (Object.keys(matrix).length > 0) this.log(`  matrix ${JSON.stringify(matrix)}`);
      const outcome = await this.runSteps(id, job, { ...scope.contexts, matrix }, jobEnv);
      failed ||= outcome.failed;
      steps = outcome.steps;
      if (failed && job.strategy?.['fail-fast'] !== false) break;
    }
    const outputs = evalMap(job.outputs, { contexts: { ...scope.contexts, steps }, status: scope.status });
    return { result: failed ? 'failure' : 'success', outputs };
  }

  private async runSteps(jobId: string, job: Job, contexts: Record<string, unknown>, jobEnv: Record<string, string>): Promise<{ failed: boolean; steps: Record<string, StepRecord> }> {
    const steps: Record<string, StepRecord> = {};
    // Every step that ran: after a red one, only an `if:` with a status function runs.
    const conclusions: Result[] = [];
    let env = { ...jobEnv };
    for (const [index, step] of (job.steps ?? []).entries()) {
      const scope: Scope = { contexts: { ...contexts, steps, env }, status: statusOver(conclusions, false) };
      const label = step.name ?? step.id ?? step.uses ?? toText(step.run).split('\n')[0];
      if (!gate(step.if, scope)) {
        this.log(`  -- ${label}: skipped`);
        if (step.id) steps[step.id] = { outcome: 'skipped', conclusion: 'skipped', outputs: {} };
        continue;
      }
      this.log(`  -- ${label}`);
      const stepEnv = { ...env, ...evalMap(step.env, scope) };
      const r = await this.runStep(jobId, index, step, { ...scope, contexts: { ...scope.contexts, env: stepEnv } }, stepEnv);
      env = { ...env, ...r.env };
      const conclusion: Result = r.outcome === 'failure' && step['continue-on-error'] === true ? 'success' : r.outcome;
      if (r.outcome === 'failure') this.log(`  -- ${label}: failed${conclusion === 'success' ? ' (continue-on-error)' : ''}`);
      if (step.id) steps[step.id] = { outcome: r.outcome, conclusion, outputs: r.outputs };
      conclusions.push(conclusion);
    }
    return { failed: conclusions.includes('failure'), steps };
  }

  private async runStep(jobId: string, index: number, step: Step, scope: Scope, env: Record<string, string>): Promise<StepRun> {
    try {
      const inputs = evalMap(step.with, scope);
      if (step.uses !== undefined) {
        const shim = this.shims[actionName(step.uses)];
        if (!shim) throw new LaunchwrightError('ci.run.uses', `uses ${step.uses} has no local shim`);
        const r = await shim({
          with: inputs,
          workspace: this.workspace,
          projectRoot: this.opts.projectRoot,
          env: { ...(this.opts.env ?? process.env), ...env },
          tempDir: join(this.workspace, '..', 'temp'),
          log: (l) => this.log(l),
          ...(this.opts.limits ? { limits: this.opts.limits } : {}),
        });
        return { outcome: 'success', outputs: r.outputs ?? {}, env: {} };
      }
      return await this.runShell(jobId, index, step, interpolate(toText(step.run), scope), env);
    } catch (e) {
      this.log(`  !! ${messageOf(e)}`);
      return { outcome: 'failure', outputs: {}, env: {} };
    }
  }

  private async runShell(jobId: string, index: number, step: Step, script: string, env: Record<string, string>): Promise<StepRun> {
    const files = join(this.workspace, '..', 'files', `${jobId}-${index}`);
    await mkdir(files, { recursive: true });
    const scriptFile = join(files, 'step.sh');
    const outputFile = join(files, 'output');
    const envFile = join(files, 'env');
    await writeFile(scriptFile, script);
    await writeFile(outputFile, '');
    await writeFile(envFile, '');
    const github = this.opts.github;
    const r = await runProcess('bash', ['--noprofile', '--norc', '-eo', 'pipefail', scriptFile], {
      cwd: step['working-directory'] ? join(this.workspace, step['working-directory']) : this.workspace,
      env: {
        ...(this.opts.env ?? process.env),
        CI: 'true',
        GITHUB_ACTIONS: 'true',
        GITHUB_WORKSPACE: this.workspace,
        GITHUB_OUTPUT: outputFile,
        GITHUB_ENV: envFile,
        GITHUB_SHA: toText(github.sha),
        GITHUB_REF: toText(github.ref),
        GITHUB_REF_NAME: toText(github.ref_name),
        GITHUB_REPOSITORY: toText(github.repository),
        GITHUB_EVENT_NAME: toText(github.event_name),
        GITHUB_ACTOR: toText(github.actor),
        RUNNER_TEMP: join(this.workspace, '..', 'temp'),
        ...env,
      },
      onLine: (line) => this.log(`     ${line}`),
      timeoutMs: (step['timeout-minutes'] ?? STEP_TIMEOUT_MINUTES) * 60_000,
      ...(this.opts.limits ? { killGraceMs: this.opts.limits.killGraceMs } : {}),
    });
    if (r.timedOut) this.log(`  !! the step ran over timeout-minutes ${step['timeout-minutes'] ?? STEP_TIMEOUT_MINUTES}`);
    return {
      outcome: r.code === 0 && !r.timedOut ? 'success' : 'failure',
      outputs: parseKeyFile(await readFile(outputFile, 'utf8')),
      env: parseKeyFile(await readFile(envFile, 'utf8')),
    };
  }
}

interface StepRecord {
  outcome: Result;
  conclusion: Result;
  outputs: Record<string, string>;
}

interface StepRun {
  outcome: 'success' | 'failure';
  outputs: Record<string, string>;
  env: Record<string, string>;
}

/**
 * Runs a workflow on this machine. The audit runs first: a workflow with a construct outside the
 * subset, or a `uses:` without a shim, rejects with LaunchwrightError `ci.run.audit` before any
 * step runs. A missing secret rejects with `ci.run.secrets` and names the key, never a value.
 */
export async function runWorkflow(wf: Workflow, opts: RunOptions): Promise<RunReport> {
  const shims = opts.shims ?? SHIMS;
  const problems = auditWorkflow(wf, new Set(Object.keys(shims)));
  if (problems.length > 0) {
    throw new LaunchwrightError('ci.run.audit', `${wf.path} cannot run here:\n  ${problems.join('\n  ')}`, { context: { problems } });
  }
  const ids = selectJobs(wf, opts.job);
  const callees = new Map<string, Workflow>();
  await loadCallees(wf, ids, opts.projectRoot, new Set(Object.keys(shims)), callees);
  const secrets = await resolveSecrets(namesRead(wf, ids, callees, 'secrets'), opts.secrets);
  const vars = await resolveVars(namesRead(wf, ids, callees, 'vars'), opts.vars, opts.log);
  const root = await mkdtemp(join(opts.tempRoot ?? tmpdir(), 'lw-ci-'));
  const workspace = join(root, 'workspace');
  await mkdir(workspace, { recursive: true });
  await mkdir(join(root, 'temp'), { recursive: true });
  const run = new LocalRun(wf, opts, workspace, secrets, { vars, callees, inputs: {}, masked: Object.values(secrets), prefix: '' });
  try {
    const jobs = await run.run(ids);
    return { jobs, ok: Object.values(jobs).every((j) => j.result !== 'failure'), workspace };
  } finally {
    if (opts.keep) run.log(`workspace kept: ${workspace}`);
    else await rm(root, { recursive: true, force: true });
  }
}
