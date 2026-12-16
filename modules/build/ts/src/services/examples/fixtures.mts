// The fixture files of an example: one JSON file per method, path and query of a recorded API answer,
// in the `DemoFixture` shape of `@launchwrighthq/http/demo`, which `demoFetch` reads in the browser.
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { readTextOrNull } from '@launchwrighthq/kernel/fs';
import { normaliseDates, shiftDates } from './dates.mts';

/** One API answer that the recorder saw. `body` is undefined for an answer that is not JSON. */
export interface ApiCapture {
  method: string;
  path: string;
  /** The query without `?`, its pairs sorted by name, then by value. Empty for none. */
  query: string;
  status: number;
  body: unknown;
  /** The app route that the browser showed when the answer came. */
  route: string;
}

/** The file name of one fixture: `fixtureFileName` of `@launchwrighthq/http/demo`. */
export type FixtureNamer = (method: string, path: string, query: string) => string;

/** A fixture file that differs from the committed folder. */
export interface FixtureChange {
  file: string;
  change: 'added' | 'removed' | 'changed';
}

/** The query of a URL search part in the fixture form: pairs sorted by name, then by value, without `?`. */
export function sortedQuery(search: string): string {
  const pairs = [...new URLSearchParams(search)].sort(([ak, av], [bk, bv]) => (ak === bk ? (av < bv ? -1 : av > bv ? 1 : 0) : ak < bk ? -1 : 1));
  return new URLSearchParams(pairs).toString();
}

/**
 * The fixture files of the JSON captures, by file name in name order. The dates of all bodies move
 * by one offset so the newest equals `now`. A later capture of the same file wins.
 */
export function fixtureFiles(captures: readonly ApiCapture[], opts: { now: number; fileName: FixtureNamer }): Map<string, string> {
  const json = captures.filter((c) => c.body !== undefined);
  const bodies = shiftDates(
    json.map((c) => c.body),
    opts.now,
  );
  const files = new Map<string, string>();
  json.forEach((c, i) => {
    const fixture = { method: c.method, path: c.path, query: c.query, status: c.status, body: bodies[i] };
    files.set(opts.fileName(c.method, c.path, c.query), `${JSON.stringify(fixture, null, 2)}\n`);
  });
  return new Map([...files].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

/** The `.json` files of `dir`, or none when the folder does not exist. */
async function jsonFiles(dir: string): Promise<string[]> {
  try {
    return (await readdir(dir)).filter((f) => f.endsWith('.json')).sort();
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw cause;
  }
}

/** Writes `files` into `dir` and deletes each other `.json` file there. Gives the deleted names. */
export async function writeFixtures(dir: string, files: ReadonlyMap<string, string>): Promise<string[]> {
  await mkdir(dir, { recursive: true });
  const stale = (await jsonFiles(dir)).filter((f) => !files.has(f));
  await Promise.all(stale.map((f) => rm(join(dir, f))));
  for (const [name, text] of files) await writeFile(join(dir, name), text);
  return stale;
}

/** The JSON text with each date-time replaced, or the raw text when it is not JSON. */
function comparable(text: string): string {
  try {
    return JSON.stringify(normaliseDates(JSON.parse(text)));
  } catch (cause) {
    if (cause instanceof SyntaxError) return text;
    throw cause;
  }
}

/** The files of `files` that differ from the `.json` files of `dir`, with each date-time ignored. */
export async function diffFixtures(dir: string, files: ReadonlyMap<string, string>): Promise<FixtureChange[]> {
  const committed = await jsonFiles(dir);
  const changes: FixtureChange[] = committed.filter((f) => !files.has(f)).map((file) => ({ file, change: 'removed' }));
  for (const [file, text] of files) {
    const old = await readTextOrNull(join(dir, file));
    if (old === null) changes.push({ file, change: 'added' });
    else if (comparable(old) !== comparable(text)) changes.push({ file, change: 'changed' });
  }
  return changes.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
}
