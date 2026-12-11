// The `[dev]` table of a module manifest: the processes and the
// services that a module adds to a dev run. `lw module check` reports each bad key.
import { MAX_REPLICAS, SERVICE_KINDS } from '@launchwrighthq/dev';

export interface DevTableFinding {
  rule: 'manifest.dev';
  message: string;
}

type Check = (value: unknown) => string | null;

const NAME = /^[a-z][a-z0-9_-]*$/;
const ENV_KEY = /^[A-Z][A-Z0-9_]*$/;
const PROCESS_WHEN = /^(always|fleet != off|fleet = (off|serve|local|rent)|[a-z][A-Za-z0-9]*(\.[A-Za-z0-9_-]+)* is set)$/;
const SERVICE_WHEN = /^(always|[A-Z][A-Z0-9_]* is loopback)$/;

function isTable(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Date);
}

const text: Check = (v) => (typeof v === 'string' && v.trim() !== '' ? null : 'must be a non-empty string');
const flag: Check = (v) => (typeof v === 'boolean' ? null : 'must be true or false');
const oneOf =
  (...values: string[]): Check =>
  (v) =>
    typeof v === 'string' && values.includes(v) ? null : `must be one of ${values.map((x) => `"${x}"`).join(', ')}`;
const matching =
  (pattern: RegExp, hint: string): Check =>
  (v) =>
    typeof v === 'string' && pattern.test(v) ? null : `must be ${hint}`;

/** A table whose keys match `key` and whose values pass `value`. */
const tableOf =
  (key: RegExp, keyHint: string, value: Check): Check =>
  (v) => {
    if (!isTable(v)) return 'must be a table';
    for (const [k, item] of Object.entries(v)) {
      if (!key.test(k)) return `has key ${k}, which is not ${keyHint}`;
      const problem = value(item);
      if (problem !== null) return `.${k} ${problem}`;
    }
    return null;
  };

const port: Check = (v) => (typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 65535 ? null : 'must be a port from 1 to 65535');
const absolutePath: Check = (v) => (typeof v === 'string' && v.startsWith('/') ? null : 'must be an absolute container path');

const PROCESS_KEYS: Record<string, Check> = {
  runtime: oneOf('node', 'python'),
  command: text,
  port: flag,
  tunnel: oneOf('always', 'required', 'never', 'fleet'),
  tunnelDriver: text,
  when: matching(PROCESS_WHEN, '"always", "fleet != off", "fleet = <mode>" or "<config key> is set"'),
  optional: flag,
  lanes: (v) => (Array.isArray(v) && v.every((l) => text(l) === null) ? null : 'must be a list of lane names'),
  worker: flag,
  count: (v) => (typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= MAX_REPLICAS ? null : `must be a whole number from 1 to ${MAX_REPLICAS}`),
};

const SERVICE_KEYS: Record<string, Check> = {
  image: text,
  ports: tableOf(NAME, 'a port name', port),
  env: tableOf(ENV_KEY, 'an env key', text),
  containerEnv: tableOf(ENV_KEY, 'an env key', (v) => (typeof v === 'string' ? null : 'must be a string')),
  volumes: tableOf(NAME, 'a volume name', absolutePath),
  health: (v) => (isTable(v) && Object.keys(v).every((k) => k === 'cmd') && text(v.cmd) === null ? null : 'must be a table with one key cmd, a non-empty string'),
  when: matching(SERVICE_WHEN, '"always" or "<KEY> is loopback"'),
  optional: flag,
};

/** Checks one entry against `keys`. `required` keys must be present. */
function checkEntry(path: string, entry: unknown, keys: Record<string, Check>, required: string[]): string[] {
  if (!isTable(entry)) return [`${path} must be a table`];
  const problems = required.filter((k) => !(k in entry)).map((k) => `${path} has no ${k}`);
  for (const [key, value] of Object.entries(entry)) {
    const check = keys[key];
    const problem = check === undefined ? `is not a key; use ${Object.keys(keys).join(', ')}` : check(value);
    // A problem of a nested key starts with its path, such as `.smtp must be a port`.
    if (problem !== null) problems.push(`${path}.${key}${problem.startsWith('.') ? '' : ' '}${problem}`);
  }
  return problems;
}

/** Checks each named entry of one sub-table of `[dev]`. */
function checkGroup(group: 'processes' | 'services', value: unknown, check: (path: string, name: string, entry: unknown) => string[]): string[] {
  if (!isTable(value)) return [`[dev.${group}] must be a table`];
  return Object.entries(value).flatMap(([name, entry]) => {
    const path = `[dev.${group}.${name}]`;
    return NAME.test(name) ? check(path, name, entry) : [`${path} has a bad name; use lower case letters, digits, - and _`];
  });
}

/** The findings of the `[dev]` table `dev`, or none when the manifest has no such table. */
export function checkDevTable(dev: unknown): DevTableFinding[] {
  if (dev === undefined) return [];
  if (!isTable(dev)) return [{ rule: 'manifest.dev', message: '[dev] must be a table' }];
  const problems: string[] = [];
  for (const [key, value] of Object.entries(dev)) {
    if (key === 'processes') problems.push(...checkGroup(key, value, (path, _name, entry) => checkEntry(path, entry, PROCESS_KEYS, ['runtime', 'command'])));
    else if (key === 'services') {
      const builtIn = (name: string): boolean => (SERVICE_KINDS as readonly string[]).includes(name);
      problems.push(...checkGroup(key, value, (path, name, entry) => checkEntry(path, entry, SERVICE_KEYS, builtIn(name) ? [] : ['image'])));
    } else problems.push(`[dev] has key ${key}; use processes and services`);
  }
  return problems.map((message) => ({ rule: 'manifest.dev', message }));
}
