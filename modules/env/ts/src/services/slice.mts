// Env slices per app, and a value read from an env file that never prints the value.
import { readFile } from 'node:fs/promises';
import { EnvFileError, parseEnvText } from './envfile.mts';
import { declaredKey, type EnvKey, type EnvRegistry, scopeOf } from './registry.mts';

/**
 * The slice of one process. With `process` or `moduleKeys`, a key
 * reaches the process only when a module of its app declares it or its `apps` names the app or
 * `<app>.<process>`. Every other key is absent.
 */
export interface SliceOptions {
  /** The process of the app. A key whose `apps` names `<app>.<process>` reaches it. */
  process?: string;
  /** The key and family names that the modules of the app declare (`moduleKeys`). Absent: none. */
  moduleKeys?: ReadonlySet<string>;
}

/**
 * True when the key `name` with the apps list `apps` reaches `app` (and its process). A slice of
 * an app with no process and no module keys keeps the rule of `env.toml` before apps: a key
 * without `apps` reaches every app.
 */
function reaches(name: string, apps: string[] | undefined, app: string, opts: SliceOptions): boolean {
  if (opts.moduleKeys?.has(name)) return true;
  if (apps === undefined) return opts.moduleKeys === undefined && opts.process === undefined;
  return apps.includes(app) || (opts.process !== undefined && apps.includes(`${app}.${opts.process}`));
}

/** True when the key is in the slice of `app`. A key of scope `tool` is in no slice. */
function sliced(key: EnvKey, app: string, opts: SliceOptions): boolean {
  return scopeOf(key) !== 'tool' && reaches(key.family ?? key.name, key.apps, app, opts);
}

/**
 * The values that `app` gets, in registry order, then the members of a family that no `members`
 * list names (such as `BOT_TOKEN_EAST`), sorted. A key reaches the app when its `apps` names the
 * app or `<app>.<process>`, or when a module of the app declares it (`opts.moduleKeys`). A key of
 * scope `tool` never reaches an app. A value whose key the registry does not declare, as a key or
 * as a family member, is dropped. Missing values are not filled from defaults: the config layer
 * applies defaults.
 */
export function sliceEnv(reg: EnvRegistry, app: string, values: Record<string, string>, opts: SliceOptions = {}): Record<string, string> {
  const slice: Record<string, string> = {};
  const listed = new Set<string>();
  for (const key of reg.keys) {
    listed.add(key.name);
    if (!sliced(key, app, opts)) continue;
    if (Object.hasOwn(values, key.name)) slice[key.name] = values[key.name]!;
  }
  for (const name of Object.keys(values).filter((n) => !listed.has(n)).sort()) {
    const key = declaredKey(reg, name);
    if (key?.family === undefined || !sliced(key, app, opts)) continue;
    slice[name] = values[name]!;
  }
  return slice;
}

/** The key names and family names that the registries of the modules of an app declare. */
export function moduleKeys(registries: EnvRegistry[]): Set<string> {
  const out = new Set<string>();
  for (const reg of registries) {
    for (const key of reg.keys) out.add(key.family ?? key.name);
    for (const family of reg.families ?? []) out.add(family.name);
  }
  return out;
}

/**
 * The value of `key` in an env file: the last `KEY=value` line of that key, or undefined. It never
 * writes to stdout, stderr or a log. On a read error, the message names the file only.
 */
export async function readValue(file: string, key: string): Promise<string | undefined> {
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch (error) {
    throw new EnvFileError(`cannot read env file ${file}`, { cause: error, context: { file } });
  }
  const values = parseEnvText(text);
  return Object.hasOwn(values, key) ? values[key] : undefined;
}
