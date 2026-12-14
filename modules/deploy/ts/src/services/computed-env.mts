// The release env keys that the compute steps of a run gave.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { EarlierStep } from '../drivers/step/contract.mts';

/** The step kind whose outputs give computed env keys. */
export const COMPUTE_KIND = 'compute';

const ENV_KEY = /^[A-Za-z_][A-Za-z0-9_]*$/;

function computedError(message: string, context: Record<string, unknown>): LaunchwrightError {
  return new LaunchwrightError('deploy.env.computed', message, { context });
}

/** A key value as text: a string as it is, a number or a boolean as its text. */
function valueText(step: string, key: string, value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  throw computedError(`step ${step} gives env key ${key} as ${value === null ? 'null' : typeof value}, and an env value is a string`, { step, key });
}

/**
 * The env keys of one compute step. Its outputs give a key in one of two shapes:
 * - `outputs['env.<KEY>'] = value`, one output per key;
 * - `outputs.env = { KEY: value }`, one output for all keys.
 */
function stepEnv(step: EarlierStep): Array<[string, string]> {
  const pairs: Array<[string, unknown]> = Object.entries(step.outputs).flatMap(([k, v]) => (k.startsWith('env.') ? [[k.slice(4), v] as [string, unknown]] : []));
  const table = step.outputs.env;
  if (table !== undefined) {
    if (table === null || typeof table !== 'object' || Array.isArray(table)) throw computedError(`step ${step.name} gives output env, which is not a table of keys`, { step: step.name });
    pairs.push(...Object.entries(table as Record<string, unknown>));
  }
  return pairs.map(([key, value]) => {
    if (!ENV_KEY.test(key)) throw computedError(`step ${step.name} gives env key ${key}, which is not an env key name`, { step: step.name, key });
    return [key, valueText(step.name, key, value)];
  });
}

/**
 * The env keys that the compute steps of the run gave, by key. Two steps may give one key only
 * with one value. Throws `deploy.env.computed` for a bad key, a value that is not a scalar, or two
 * values of one key.
 */
export function computedEnv(earlier: readonly EarlierStep[]): Record<string, string> {
  const out: Record<string, string> = {};
  const from: Record<string, string> = {};
  for (const step of earlier.filter((s) => s.kind === COMPUTE_KIND)) {
    for (const [key, value] of stepEnv(step)) {
      if (Object.hasOwn(out, key) && out[key] !== value) throw computedError(`steps ${from[key]} and ${step.name} give env key ${key} two values`, { key, steps: [from[key], step.name] });
      out[key] = value;
      from[key] = step.name;
    }
  }
  return out;
}
