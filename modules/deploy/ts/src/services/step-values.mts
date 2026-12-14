// Step values: the `{steps.<step>.<key>}` and `{node.<path>}` placeholders of step settings.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { EarlierStep, StepOutputs } from '../drivers/step/contract.mts';

/** The node that a value is for: its name, its index from 1, and its output entry when `nodesFrom` gave it. */
export interface NodeScope {
  name: string;
  index: number;
  entry?: Readonly<Record<string, unknown>>;
}

/** What a placeholder reads: the earlier steps of the run, and the node when the value is for one node. */
export interface StepValuesScope {
  earlier: readonly EarlierStep[];
  /** Without it, `{node.*}` placeholders stay as they are for a later fill. */
  node?: NodeScope;
  /** True: a `{steps.*}` placeholder that reads a secret output of its step throws `deploy.step.secret_output`. */
  refuseSecrets?: boolean;
}

/** A filled text. `waits` names each `<step>.<output>` that only a later apply gives; its placeholder stays in `value`. */
export interface FilledValue {
  value: string;
  waits: string[];
}

/** `{steps.<path>}` or `{node.<path>}`, with an optional `:<format>`. Other placeholders, such as `{dir}`, do not match. */
const PLACEHOLDER = /\{(steps|node)\.([^{}:\s]+)(?::([a-z]+))?\}/g;

type Format = 'scalar' | 'json' | 'words';

function valuesError(message: string, context: Record<string, unknown>): LaunchwrightError {
  return new LaunchwrightError('deploy.step.values', message, { context });
}

/** The value at `path` under `value`: object keys, and list indexes from 0. Undefined when a segment is absent. */
export function walkPath(value: unknown, path: readonly string[]): unknown {
  let at = value;
  for (const seg of path) {
    if (Array.isArray(at) && /^\d+$/.test(seg)) at = at[Number(seg)];
    else if (at !== null && typeof at === 'object' && !Array.isArray(at) && Object.hasOwn(at, seg)) at = (at as Record<string, unknown>)[seg];
    else return undefined;
  }
  return at;
}

/**
 * The value of `path` in the outputs of one step. The longest leading part of the path that names
 * an output key wins: as it is, or with the step name or kind in front (the `infra` step keys its
 * outputs `infra.<root>.<output>`). The rest of the path walks into that output.
 */
function stepOutput(step: EarlierStep, path: readonly string[]): { found: true; value: unknown; key: string } | { found: false; key?: string } {
  for (let k = path.length; k > 0; k--) {
    const head = path.slice(0, k).join('.');
    for (const key of [head, `${step.name}.${head}`, `${step.kind}.${head}`]) {
      if (!Object.hasOwn(step.outputs, key)) continue;
      const value = walkPath(step.outputs[key], path.slice(k));
      return value === undefined ? { found: false, key } : { found: true, value, key };
    }
  }
  return { found: false };
}

/** The pending output of `step` that `path` starts with, or undefined. A pending `*` makes every output of the step wait. */
function pendingName(step: EarlierStep, path: readonly string[]): string | undefined {
  for (let k = path.length; k > 0; k--) {
    const head = path.slice(0, k).join('.');
    if (step.pending?.includes(head)) return head;
  }
  return step.pending?.includes('*') ? path[0] : undefined;
}

/** The known output keys of a step, for an error message. */
function knownKeys(outputs: StepOutputs): string {
  return Object.keys(outputs).join(', ') || 'none';
}

/**
 * The value of an output reference: `<step>.<key>[.<path>]` names the step first, else the
 * reference is an output key of any earlier step, the newest first, such as
 * `infra.production.mail_gateways`. Throws `deploy.step.values` when no step gives it.
 */
export function readOutput(earlier: readonly EarlierStep[], ref: string): unknown {
  const path = ref.split('.');
  const [name, ...rest] = path;
  const step = earlier.findLast((s) => s.name === name);
  if (step !== undefined && rest.length > 0) {
    const got = stepOutput(step, rest);
    if (got.found) return got.value;
  }
  for (const s of [...earlier].reverse()) {
    const got = stepOutput(s, path);
    if (got.found) return got.value;
  }
  throw valuesError(`no earlier step of this run gives the output ${ref}`, { ref });
}

/**
 * The `<step>.<output>` that an output reference `<step>.<key>[.<path>]` waits for, when that step
 * declared the output pending. Undefined when the reference names no waiting output.
 */
export function pendingOutput(earlier: readonly EarlierStep[], ref: string): string | undefined {
  const [name, ...rest] = ref.split('.');
  const step = earlier.findLast((s) => s.name === name);
  if (step === undefined || rest.length === 0) return undefined;
  const pending = pendingName(step, rest);
  return pending === undefined ? undefined : `${step.name}.${pending}`;
}

/** Throws `deploy.step.secret_output` when `key` is a secret output of `step`. */
function refuseSecret(step: EarlierStep, key: string, placeholder: string): void {
  if (!step.secretOutputs?.includes(key)) return;
  throw new LaunchwrightError(
    'deploy.step.secret_output',
    `${placeholder}: output ${key} of step ${step.name} is in its secretOutputs, and a secret never goes into a host script env or args: they travel on the command line of the node`,
    { context: { placeholder, step: step.name, output: key } },
  );
}

/** The value of a `{steps.<step>.<path>}` placeholder, or the name it waits for. */
function stepsValue(scope: StepValuesScope, path: readonly string[], placeholder: string): { value: unknown } | { waits: string } {
  const earlier = scope.earlier;
  const [name, ...rest] = path;
  const step = earlier.findLast((s) => s.name === name);
  if (step === undefined) {
    throw valuesError(`${placeholder}: no earlier step ${name} in this run (steps before: ${earlier.map((s) => s.name).join(', ') || 'none'})`, { placeholder, step: name });
  }
  if (rest.length === 0) throw valuesError(`${placeholder}: name an output of step ${name}`, { placeholder, step: name });
  const got = stepOutput(step, rest);
  const pending = got.found ? undefined : pendingName(step, rest);
  const read = got.found ? got.key : pending;
  if (scope.refuseSecrets && read !== undefined) refuseSecret(step, read, placeholder);
  if (got.found) return { value: got.value };
  if (pending !== undefined) return { waits: `${step.name}.${pending}` };
  const what = got.key === undefined ? `gives no output ${rest.join('.')}` : `output ${got.key} holds no ${rest.join('.')}`;
  throw valuesError(`${placeholder}: step ${name} ${what} (outputs: ${knownKeys(step.outputs)})`, { placeholder, step: name });
}

/** The value of a `{node.<path>}` placeholder. */
function nodeValue(node: NodeScope, path: readonly string[], placeholder: string): unknown {
  const key = path.join('.');
  if (key === 'name') return node.name;
  if (key === 'index') return node.index;
  if (node.entry === undefined) {
    throw valuesError(`${placeholder}: node ${node.name} is a fixed node, and only a node of nodesFrom has an output entry`, { placeholder, node: node.name });
  }
  const value = walkPath(node.entry, path);
  if (value === undefined) throw valuesError(`${placeholder}: the output entry of node ${node.name} holds no ${key}`, { placeholder, node: node.name });
  return value;
}

const isScalar = (v: unknown): v is string | number | boolean => typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean';

/** The text of a value in a format. A step value must be a scalar without a format; a node value may be a list or an object. */
function formatted(value: unknown, format: Format, source: 'steps' | 'node', placeholder: string): string {
  if (format === 'json') return JSON.stringify(value);
  if (format === 'words') {
    if (!Array.isArray(value) || !value.every(isScalar)) throw valuesError(`${placeholder}: :words needs a list of scalars`, { placeholder });
    return value.map(String).join(' ');
  }
  if (isScalar(value)) return String(value);
  if (source === 'node' && value !== null) return JSON.stringify(value);
  throw valuesError(`${placeholder}: the value is ${value === null ? 'null' : 'a list or an object'}; use :json or :words`, { placeholder });
}

function formatOf(raw: string | undefined, placeholder: string): Format {
  if (raw === undefined) return 'scalar';
  if (raw === 'json' || raw === 'words') return raw;
  throw valuesError(`${placeholder}: the format is :json or :words, not :${raw}`, { placeholder });
}

/**
 * Fills the step values of `text`:
 * - `{steps.<step>.<key>}` a scalar output of an earlier step of the run; `:json` gives any output
 *   as compact JSON, `:words` a list of scalars joined by one space. The key may go on as a path
 *   into the output, such as `{steps.infra.production.host0_ipv4s.0}`.
 * - `{node.name}`, `{node.index}` and `{node.<path>}` from `scope.node`, with the same formats. A
 *   list or an object without a format becomes compact JSON.
 * A step output that the step declared pending stays as it is, and `waits` names it. Every other
 * placeholder, such as `{dir}`, stays for the target driver. Throws `deploy.step.values`.
 */
export function fillStepValues(text: string, scope: StepValuesScope): FilledValue {
  const waits: string[] = [];
  const value = text.replace(PLACEHOLDER, (placeholder, source: 'steps' | 'node', rawPath: string, rawFormat: string | undefined) => {
    const format = formatOf(rawFormat, placeholder);
    const path = rawPath.split('.');
    if (source === 'node') return scope.node === undefined ? placeholder : formatted(nodeValue(scope.node, path, placeholder), format, 'node', placeholder);
    const got = stepsValue(scope, path, placeholder);
    if ('waits' in got) {
      if (!waits.includes(got.waits)) waits.push(got.waits);
      return placeholder;
    }
    return formatted(got.value, format, 'steps', placeholder);
  });
  return { value, waits };
}

/** Fills each value of a record with `fillStepValues`. `waits` holds each waiting name once, in order. */
export function fillStepRecord(values: Readonly<Record<string, string>>, scope: StepValuesScope): { values: Record<string, string>; waits: string[] } {
  const out: Record<string, string> = {};
  const waits: string[] = [];
  for (const [key, text] of Object.entries(values)) {
    const filled = fillStepValues(text, scope);
    out[key] = filled.value;
    for (const w of filled.waits) if (!waits.includes(w)) waits.push(w);
  }
  return { values: out, waits };
}
