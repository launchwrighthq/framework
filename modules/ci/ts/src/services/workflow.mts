// A GitHub Actions workflow file as the local runner reads it: the parsed document, the keys the
// runner understands, and the audit that lists what it cannot honour.
import { readFile } from 'node:fs/promises';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { parse } from 'yaml';
import { conditionSource, expressionsIn, parseExpression } from './expr.mts';

export interface Step {
  name?: string;
  id?: string;
  if?: unknown;
  uses?: string;
  with?: Record<string, unknown>;
  run?: unknown;
  env?: Record<string, unknown>;
  'working-directory'?: string;
  'continue-on-error'?: boolean;
  'timeout-minutes'?: number;
}

export interface Job {
  name?: string;
  needs?: string | string[];
  if?: unknown;
  env?: Record<string, unknown>;
  outputs?: Record<string, unknown>;
  steps?: Step[];
  uses?: string;
  /** The inputs of the reusable workflow that `uses` names. */
  with?: Record<string, unknown>;
  /** The secrets of the reusable workflow: `inherit`, or a map of expressions. */
  secrets?: unknown;
  strategy?: { matrix?: Record<string, unknown>; 'fail-fast'?: boolean };
}

export interface Workflow {
  path: string;
  name?: string;
  /** The `on:` block as it is. A reusable workflow reads `on.workflow_call` from it. */
  on?: unknown;
  env: Record<string, unknown>;
  jobs: Record<string, Job>;
}

/** Workflow keys the runner reads. `on`, `name`, `permissions` and `concurrency` are read and ignored. */
export const WORKFLOW_KEYS = new Set(['name', 'on', 'env', 'jobs', 'permissions', 'concurrency', 'run-name']);
/** Job keys the runner reads. `runs-on`, `timeout-minutes`, `permissions` and `concurrency` are ignored. */
export const JOB_KEYS = new Set(['name', 'runs-on', 'needs', 'if', 'env', 'outputs', 'steps', 'uses', 'with', 'secrets', 'strategy', 'concurrency', 'permissions', 'timeout-minutes']);
export const STEP_KEYS = new Set(['name', 'id', 'if', 'uses', 'with', 'run', 'env', 'working-directory', 'continue-on-error', 'timeout-minutes']);
const STRATEGY_KEYS = new Set(['matrix', 'fail-fast']);

function isRecord(v: unknown): v is Record<string, unknown> {
  return isMap(v);
}

/** The same check as isRecord, without narrowing a typed value. */
function isMap(v: unknown): boolean {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Parses a workflow from its YAML text. Throws LaunchwrightError `ci.workflow.invalid`. */
export function parseWorkflow(text: string, path: string): Workflow {
  let doc: unknown;
  try {
    doc = parse(text);
  } catch (err) {
    throw new LaunchwrightError('ci.workflow.invalid', `${path} is not valid YAML`, { cause: err, context: { path } });
  }
  if (!isRecord(doc) || !isRecord(doc.jobs)) {
    throw new LaunchwrightError('ci.workflow.invalid', `${path} has no jobs map`, { context: { path } });
  }
  for (const k of Object.keys(doc)) {
    if (!WORKFLOW_KEYS.has(k)) throw new LaunchwrightError('ci.workflow.invalid', `${path}: unknown workflow key ${k}`, { context: { path, key: k } });
  }
  return {
    path,
    ...(typeof doc.name === 'string' ? { name: doc.name } : {}),
    ...(doc.on !== undefined ? { on: doc.on } : {}),
    env: isRecord(doc.env) ? doc.env : {},
    jobs: doc.jobs as Record<string, Job>,
  };
}

/** Reads and parses a workflow file. */
export async function loadWorkflow(path: string): Promise<Workflow> {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (err) {
    throw new LaunchwrightError('ci.workflow.read', `cannot read workflow ${path}`, { cause: err, context: { path } });
  }
  return parseWorkflow(text, path);
}

export function needsOf(job: Job): string[] {
  return job.needs === undefined ? [] : Array.isArray(job.needs) ? job.needs : [job.needs];
}

/** Job ids in an order that satisfies `needs`, in file order otherwise. */
export function jobOrder(jobs: Record<string, Job>): string[] {
  const ids = Object.keys(jobs);
  const done = new Set<string>();
  const order: string[] = [];
  while (order.length < ids.length) {
    const next = ids.find((id) => !done.has(id) && needsOf(jobs[id] as Job).every((n) => done.has(n)));
    if (!next) {
      throw new LaunchwrightError('ci.workflow.needs', `needs cycle or unknown job among: ${ids.filter((id) => !done.has(id)).join(', ')}`);
    }
    done.add(next);
    order.push(next);
  }
  return order;
}

/** Every job that `id` waits on, directly or through another job. */
export function transitiveNeeds(jobs: Record<string, Job>, id: string): Set<string> {
  const seen = new Set<string>();
  const walk = (j: string): void => {
    for (const n of needsOf(jobs[j] as Job)) {
      if (seen.has(n)) continue;
      seen.add(n);
      walk(n);
    }
  };
  walk(id);
  return seen;
}

/** Every string value in a parsed node, comments excluded. */
export function stringsIn(node: unknown, out: string[] = []): string[] {
  if (typeof node === 'string') out.push(node);
  else if (node && typeof node === 'object') for (const v of Object.values(node)) stringsIn(v, out);
  return out;
}

const CONTEXT_NAME = { secrets: /\bsecrets\.([A-Za-z_][A-Za-z0-9_]*)/g, vars: /\bvars\.([A-Za-z_][A-Za-z0-9_]*)/g };

/** The `<context>.X` names that the given jobs read, sorted. */
function contextNames(wf: Workflow, jobIds: string[], context: keyof typeof CONTEXT_NAME): string[] {
  const text = stringsIn([wf.env, ...jobIds.map((id) => wf.jobs[id])]).join('\n');
  return [...new Set([...text.matchAll(CONTEXT_NAME[context])].map((m) => m[1] as string))].sort();
}

/** The `secrets.X` names that the given jobs read, sorted. */
export function secretNames(wf: Workflow, jobIds: string[]): string[] {
  return contextNames(wf, jobIds, 'secrets');
}

/** The `vars.X` names that the given jobs read, sorted: the repository variables of Actions. */
export function varNames(wf: Workflow, jobIds: string[]): string[] {
  return contextNames(wf, jobIds, 'vars');
}

/**
 * The path of a local reusable workflow, relative to the project root, or null for any other
 * `uses:`. `./.github/workflows/build.yml` gives `.github/workflows/build.yml`.
 */
export function reusablePath(uses: string): string | null {
  return /^\.\/[^@\s]+\.ya?ml$/.test(uses) ? uses.slice(2) : null;
}

export interface WorkflowCall {
  inputs: Record<string, Record<string, unknown>>;
  outputs: Record<string, Record<string, unknown>>;
}

/** The `on.workflow_call` block of a reusable workflow, or null when the workflow has none. */
export function workflowCall(wf: Workflow): WorkflowCall | null {
  const on = wf.on;
  if (!isRecord(on) || !Object.hasOwn(on, 'workflow_call')) return null;
  const call = isRecord(on.workflow_call) ? on.workflow_call : {};
  const map = (v: unknown): Record<string, Record<string, unknown>> =>
    isRecord(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, isRecord(x) ? x : {}])) : {};
  return { inputs: map(call.inputs), outputs: map(call.outputs) };
}

/** The action name of a `uses:` value without its ref: `actions/checkout@v4` is `actions/checkout`. */
export function actionName(uses: string): string {
  const at = uses.indexOf('@');
  return at === -1 ? uses : uses.slice(0, at);
}

/**
 * What a workflow uses that the local runner cannot honour. Empty means the file can run here.
 * `shims` names the actions the runner replaces, without a ref.
 */
export function auditWorkflow(wf: Workflow, shims: ReadonlySet<string>): string[] {
  const problems: string[] = [];
  const ids = new Set(Object.keys(wf.jobs));
  const supported = [...shims].sort().join(', ');
  for (const [id, job] of Object.entries(wf.jobs)) {
    if (!isMap(job)) {
      problems.push(`${id}: a job must be a map`);
      continue;
    }
    for (const k of Object.keys(job)) if (!JOB_KEYS.has(k)) problems.push(`${id}: unknown job key ${k}`);
    for (const n of needsOf(job)) if (!ids.has(n)) problems.push(`${id}: needs unknown job ${n}`);
    if (job.uses !== undefined) auditCaller(id, job, problems);
    else if (!Array.isArray(job.steps)) problems.push(`${id}: no steps`);
    if (job.uses === undefined && (job.with !== undefined || job.secrets !== undefined)) problems.push(`${id}: with and secrets need a reusable workflow in uses`);
    if (job.strategy !== undefined) auditStrategy(id, job, problems);
    for (const step of job.steps ?? []) auditStep(id, step, shims, supported, problems);
    if (job.if !== undefined) tryParse(conditionSource(job.if), `${id}: if`, problems);
  }
  for (const value of stringsIn([wf.env, wf.jobs])) for (const src of expressionsIn(value)) tryParse(src, 'expression', problems);
  if (/\bsecrets\s*\[/.test(stringsIn([wf.env, wf.jobs]).join('\n'))) problems.push('secrets[...] by value is not supported; name each secret as secrets.NAME');
  try {
    jobOrder(wf.jobs);
  } catch (e) {
    problems.push((e as Error).message);
  }
  return problems;
}

/** A job that calls a reusable workflow: a file of this repository, no steps and no matrix. */
function auditCaller(id: string, job: Job, problems: string[]): void {
  const uses = job.uses as string;
  if (reusablePath(uses) === null) problems.push(`${id}: uses ${uses}: only a reusable workflow of this repository (./.github/workflows/<file>.yml) runs here`);
  if (job.steps !== undefined) problems.push(`${id}: a job has steps or uses, not both`);
  if (job.strategy !== undefined) problems.push(`${id}: a matrix on a reusable workflow job is not supported here`);
  if (job.secrets !== undefined && job.secrets !== 'inherit' && !isMap(job.secrets)) problems.push(`${id}: secrets must be inherit or a map`);
}

function auditStrategy(id: string, job: Job, problems: string[]): void {
  const strategy = job.strategy as Record<string, unknown>;
  for (const k of Object.keys(strategy)) if (!STRATEGY_KEYS.has(k)) problems.push(`${id}: unknown strategy key ${k}`);
  if (!isRecord(strategy.matrix)) {
    problems.push(`${id}: strategy without a matrix map`);
    return;
  }
  for (const k of ['include', 'exclude']) if (k in strategy.matrix) problems.push(`${id}: matrix ${k} is not supported here`);
  if (job.outputs !== undefined) problems.push(`${id}: outputs on a matrix job are ambiguous`);
}

function auditStep(id: string, step: Step, shims: ReadonlySet<string>, supported: string, problems: string[]): void {
  const label = `${id}/${step.id ?? step.name ?? step.uses ?? 'run'}`;
  if (!isMap(step)) {
    problems.push(`${id}: a step must be a map`);
    return;
  }
  for (const k of Object.keys(step)) if (!STEP_KEYS.has(k)) problems.push(`${label}: unknown step key ${k}`);
  if ((step.uses === undefined) === (step.run === undefined)) problems.push(`${label}: a step needs exactly one of uses or run`);
  if (step.uses !== undefined && !shims.has(actionName(step.uses))) {
    problems.push(`${label}: uses ${step.uses}, which has no local shim; lw ci run supports the actions ${supported}`);
  }
  if (step.uses !== undefined && step['working-directory'] !== undefined) problems.push(`${label}: working-directory on an action`);
  if (step.if !== undefined) tryParse(conditionSource(step.if), `${label}: if`, problems);
}

function tryParse(src: string, label: string, problems: string[]): void {
  try {
    parseExpression(src);
  } catch (e) {
    problems.push(`${label}: ${(e as Error).message}`);
  }
}

/** The `$GITHUB_OUTPUT` and `$GITHUB_ENV` file format: `key=value` lines and `key<<DELIM` blocks. */
export function parseKeyFile(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] as string;
    const here = /^([^=<]+)<<(.+)$/.exec(line);
    if (here) {
      const buf: string[] = [];
      for (i += 1; i < lines.length && lines[i] !== here[2]; i += 1) buf.push(lines[i] as string);
      out[(here[1] as string).trim()] = buf.join('\n');
      continue;
    }
    const eq = line.indexOf('=');
    if (eq > 0) out[line.slice(0, eq).trim()] = line.slice(eq + 1);
  }
  return out;
}
