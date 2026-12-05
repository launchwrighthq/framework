// `lw db seed`: the seed files of a project, `packages/db/seeds/<name>.mts`, run in name order.
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { LaunchwrightError, messageOf } from '@launchwrighthq/kernel';
import type { Db } from './client.mts';

/** What a seed gets: the database in the transaction of the seed, and a line writer. */
export interface SeedContext {
  db: Db;
  out: (line: string) => void;
}

/** A seed file exports this function as default. */
export type Seed = (ctx: SeedContext) => Promise<void>;

const SEED_FILE = /^[a-z0-9][a-z0-9_-]*\.mts$/;

/** The seed names in `dir` (file names without `.mts`), sorted. A missing folder has none. */
export async function seedNames(dir: string): Promise<string[]> {
  let names: string[];
  try {
    names = await readdir(dir);
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw new LaunchwrightError('db.seed.read', `Cannot read seed folder ${dir}.`, { cause, context: { dir } });
  }
  return names
    .filter((n) => SEED_FILE.test(n))
    .map((n) => n.slice(0, -'.mts'.length))
    .sort();
}

/**
 * Runs the seeds `names` of `dir` in order, each in its own transaction, so a failed seed leaves
 * no half of its rows. Throws `db.seed.unknown` for a name without a file before any seed runs.
 */
export async function runSeeds(db: Db, dir: string, names: string[], out: (line: string) => void): Promise<string[]> {
  const known = await seedNames(dir);
  const unknown = names.filter((n) => !known.includes(n));
  if (unknown.length > 0) {
    throw new LaunchwrightError('db.seed.unknown', `No seed ${unknown.join(', ')} in ${dir}; seeds: ${known.join(', ') || 'none'}.`, { context: { unknown } });
  }
  const ran: string[] = [];
  for (const name of names) {
    const file = join(dir, `${name}.mts`);
    let mod: { default?: unknown };
    try {
      mod = (await import(pathToFileURL(file).href)) as { default?: unknown };
    } catch (cause) {
      throw new LaunchwrightError('db.seed.load', `Cannot load seed ${file}.`, { cause, context: { seed: name } });
    }
    if (typeof mod.default !== 'function') {
      throw new LaunchwrightError('db.seed.shape', `Seed ${file} has no default export function.`, { context: { seed: name } });
    }
    const seed = mod.default as Seed;
    try {
      await db.transaction(async (tx) => seed({ db: tx, out }));
    } catch (cause) {
      throw new LaunchwrightError('db.seed.failed', `Seed ${name} failed: ${messageOf(cause)}`, { cause, context: { seed: name } });
    }
    ran.push(name);
  }
  return ran;
}
