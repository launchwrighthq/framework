// Reads and writes `contracts/apps.json` for `lw apps contract`, `lw new` and `lw check`. The
// kernel gives the text and the drift reason; it builds for edge runtimes, so it holds no file I/O.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { APPS_CONTRACT_FILE, appsContractDifference, appsContractText, LaunchwrightError, moduleSections, type ResolvedApp } from '@launchwrighthq/kernel';
import { type EnvProbe, markedKey, markedKeys } from '../env-probe.mts';

/** Writes `contracts/apps.json` under `root` and returns its absolute path. `sections` and `environments` as in `appsContract`. */
export async function writeAppsContract(root: string, apps: ResolvedApp[], sections?: Record<string, unknown>, environments?: Record<string, unknown>): Promise<string> {
  const path = join(root, APPS_CONTRACT_FILE);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, appsContractText(apps, sections, environments));
  return path;
}

/**
 * Why `contracts/apps.json` under `root` differs from `apps`, `sections` and `environments`, or
 * undefined when it is current. `sections` undefined compares the apps only and keeps the sections
 * and the environments of the file, as `lw check` does: it runs no project code, so it cannot
 * compute them. `null` expects no sections.
 */
export async function appsContractDrift(
  root: string,
  apps: ResolvedApp[],
  sections?: Record<string, unknown> | null,
  environments?: Record<string, unknown>,
): Promise<string | undefined> {
  const path = join(root, APPS_CONTRACT_FILE);
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return `${APPS_CONTRACT_FILE} is missing`;
    throw new LaunchwrightError('kernel.apps.contract', `cannot read ${path}`, { cause, context: { file: path } });
  }
  if (sections !== undefined) return appsContractDifference(text, apps, sections ?? undefined, environments);
  const kept = fileParts(text);
  return appsContractDifference(text, apps, kept.sections, kept.environments);
}

/** The `sections` and `environments` of a contract text; none of a text that is not JSON. */
function fileParts(text: string): { sections?: Record<string, unknown>; environments?: Record<string, unknown> } {
  let document: unknown;
  try {
    document = JSON.parse(text);
  } catch (cause) {
    // appsContractDifference reports the text that is not JSON.
    if (cause instanceof SyntaxError) return {};
    throw cause;
  }
  if (!isRecord(document)) return {};
  return {
    ...(isRecord(document.sections) ? { sections: document.sections } : {}),
    ...(isRecord(document.environments) ? { environments: document.environments } : {}),
  };
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The sections and overlays for the contract, and one line per value that it leaves out. */
export interface ContractSections {
  /** Undefined when the project has no Python app. */
  sections?: Record<string, unknown>;
  /** The Python sections of each `environments.<env>` overlay. Undefined when the config has no `environments`. */
  environments?: Record<string, unknown>;
  /** A line of a section value starts with its section; a line of an overlay value starts with `environments.`. */
  dropped: string[];
}

const DROP = Symbol('drop');

/** `value` with each whole env marker as `{ "$env": KEY }`. A value that JSON cannot hold, or that holds a marker in other text, is DROP. */
function envValue(value: unknown, at: string, keys: readonly string[], dropped: string[]): unknown {
  if (typeof value === 'string') {
    const marked = markedKey(value, keys);
    if (marked === undefined) return value;
    if (marked.whole) return { $env: marked.key };
    dropped.push(`${at} builds its value from env key ${marked.key}, so Python does not get it. Read the key whole.`);
    return DROP;
  }
  if (typeof value === 'function' || typeof value === 'symbol' || value === undefined) return DROP;
  if (typeof value === 'bigint' || (typeof value === 'number' && !Number.isFinite(value))) {
    dropped.push(`${at} is not a JSON value, so Python does not get it.`);
    return DROP;
  }
  if (Array.isArray(value)) return value.map((v, i) => envValue(v, `${at}.${i}`, keys, dropped)).filter((v) => v !== DROP);
  if (typeof value !== 'object' || value === null) return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    const marked = markedKey(k, keys);
    if (marked !== undefined) {
      dropped.push(`${at} has a key from env key ${marked.key}, so Python does not get it.`);
      continue;
    }
    const filled = envValue(v, `${at}.${k}`, keys, dropped);
    if (filled !== DROP) out[k] = filled;
  }
  return out;
}

/**
 * The path in `contracts/apps.json` of a path of `dropped` or `markerPaths`. No section is named
 * `environments`: `moduleSections` keeps the project key out of the sections.
 */
export const contractPath = (at: string): string => (at.startsWith('environments.') ? at : `sections.${at}`);

/** `entries` with each value as `envValue` gives it, keyed by name. `prefix` starts the path of a dropped line. */
function envSections(entries: [string, unknown][], prefix: string, keys: readonly string[], dropped: string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [name, section] of entries) {
    const filled = envValue(section, `${prefix}${name}`, keys, dropped);
    if (filled !== DROP) out[name] = filled;
  }
  return out;
}

/**
 * The module sections that Python `load_settings` reads from `contracts/apps.json`:
 * sections `kernel`, `env` and each module of a Python app, from the config of `probe`, each
 * merged over `modules.<name>`. A value that reads one declared env key whole becomes
 * `{ "$env": KEY }`. The probe reads an undeclared key as unset, so the file holds no value of the
 * process environment. A value that holds a key inside other text, or that JSON cannot hold, is
 * left out and named in `dropped`. A function is left out. `environments` holds the same sections
 * of each `environments.<env>` overlay of the config, with the same rules.
 */
export function contractSections(probe: EnvProbe, apps: ResolvedApp[]): ContractSections {
  const dropped: string[] = [];
  const python = pythonSections(probe, apps);
  if (python === undefined) return { dropped };
  const sections = envSections(python.sections, '', probe.keys, dropped);
  if (python.environments === undefined) return { sections, dropped };
  const environments: Record<string, unknown> = {};
  for (const [env, entries] of python.environments) environments[env] = envSections(entries, `environments.${env}.`, probe.keys, dropped);
  return { sections, environments, dropped };
}

/** The Python sections of a config, and of each overlay of its `environments` key when it has one. */
interface PythonSections {
  sections: [string, unknown][];
  environments?: [string, [string, unknown][]][];
}

/** Sections `kernel`, `env` and each module of a Python app, and the same of each overlay, or undefined without a Python app. */
function pythonSections(probe: EnvProbe, apps: ResolvedApp[]): PythonSections | undefined {
  const python = apps.filter((a) => a.runtime === 'python');
  if (python.length === 0) return undefined;
  const names = new Set(['kernel', 'env', ...python.flatMap((a) => a.modules)]);
  const sections = Object.entries(moduleSections(probe.config)).filter(([name]) => names.has(name));
  const overlays = probe.config.environments;
  if (!isRecord(overlays)) return { sections };
  const environments = Object.entries(overlays).map(([env, overlay]): [string, [string, unknown][]] => [
    env,
    isRecord(overlay) ? Object.entries(overlay).filter(([name]) => names.has(name)) : [],
  ]);
  return { sections, environments };
}

/**
 * The paths in the sections of `contractSections` where a marker of a key of `keys` lands, by
 * key, such as `queue.token`, or `environments.production.queue.token` in an overlay. `probe` reads each key of `keys` as a marker (`probeProjectEnv`).
 */
export function markerPaths(probe: EnvProbe, apps: ResolvedApp[], keys: readonly string[]): Map<string, string[]> {
  const found = new Map<string, string[]>();
  const add = (text: string, at: string): void => {
    for (const key of markedKeys(text, probe.keys)) {
      const paths = found.get(key) ?? [];
      if (keys.includes(key) && !paths.includes(at)) found.set(key, [...paths, at]);
    }
  };
  const walk = (value: unknown, at: string): void => {
    if (typeof value === 'string') add(value, at);
    else if (Array.isArray(value)) value.forEach((v, i) => walk(v, `${at}.${i}`));
    else if (isRecord(value)) {
      for (const [k, v] of Object.entries(value)) {
        add(k, at);
        walk(v, `${at}.${k}`);
      }
    }
  };
  const python = pythonSections(probe, apps);
  for (const [name, section] of python?.sections ?? []) walk(section, name);
  for (const [env, entries] of python?.environments ?? []) for (const [name, section] of entries) walk(section, `environments.${env}.${name}`);
  return found;
}
