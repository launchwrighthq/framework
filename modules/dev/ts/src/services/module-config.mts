// The `{config}` file of a module process: the config sections of its module and of the
// modules it requires, as JSON in a private file of the run.
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { LaunchwrightError, type Stamp } from '@launchwrighthq/kernel';
import { runDatabaseUrl } from './database.mts';
import type { ModuleProcess } from './module-processes.mts';
import { moduleSection } from './project.mts';

/** `value` without null, undefined and function entries, at any depth, as `lw fleet` writes its config file. */
export function plain(value: unknown): unknown {
  if (Array.isArray(value)) return value.filter((v) => v !== null && v !== undefined).map(plain);
  if (typeof value === 'object' && value !== null && !(value instanceof Date)) {
    return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== null && v !== undefined && typeof v !== 'function').map(([k, v]) => [k, plain(v)]));
  }
  return value;
}

/**
 * The config of a module process: one top-level key per config section of its module and of each
 * module it requires, when the project config holds that section, and `stamp`. A `db` section
 * without `url` gets the URL that `lw dev` uses: `db.url`, else `DATABASE_URL` of the env file.
 */
export function moduleConfig(config: Record<string, unknown>, proc: ModuleProcess, values: Record<string, string>, stamp: Stamp): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const m of [proc.module, ...proc.requires]) {
    const section = moduleSection(config, m);
    if (section !== undefined) out[m] = plain(section);
  }
  if (out.db !== undefined || proc.requires.includes('db')) {
    const db = typeof out.db === 'object' && out.db !== null ? (out.db as Record<string, unknown>) : {};
    const url = runDatabaseUrl({ db }, values);
    if (url !== undefined) out.db = { ...db, url };
  }
  out.stamp = { ...stamp };
  return out;
}

/** Writes the `{config}` file of a surface into the private folder `dir` with mode 0600 and gives its path. */
export async function writeModuleConfig(dir: string, surface: string, config: Record<string, unknown>): Promise<string> {
  const file = join(dir, `${surface}.config.json`);
  try {
    await writeFile(file, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
  } catch (cause) {
    throw new LaunchwrightError('dev.config.write', `Cannot write the config file of surface ${surface}.`, { cause, context: { surface } });
  }
  return file;
}
