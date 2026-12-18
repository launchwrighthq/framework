// The fixture files of an example: one JSON file per method, path and query of a recorded API answer,
// in the `DemoFixture` shape of `@launchwrighthq/http/demo`, which `demoFetch` reads in the browser.
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { shiftDates } from './dates.mts';
import { type CallChange, callShapes, type FixtureCall, shapeChanges } from './shapes.mts';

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

/** The query of a URL search part in the fixture form: pairs sorted by name, then by value, without `?`. */
export function sortedQuery(search: string): string {
  const pairs = [...new URLSearchParams(search)].sort(([ak, av], [bk, bv]) => (ak === bk ? (av < bv ? -1 : av > bv ? 1 : 0) : ak < bk ? -1 : 1));
  return new URLSearchParams(pairs).toString();
}

/**
 * The fixture files of the JSON captures and of every write, by file name in name order. A write
 * with no JSON answer, such as a 204, keeps a null body, so a demo build can answer it. The dates
 * of all bodies move by one offset so the newest equals `now`. A later capture of the same file wins.
 */
export function fixtureFiles(captures: readonly ApiCapture[], opts: { now: number; fileName: FixtureNamer }): Map<string, string> {
  const json = captures.filter((c) => c.body !== undefined || (c.method !== 'GET' && c.method !== 'HEAD'));
  const bodies = shiftDates(
    json.map((c) => c.body ?? null),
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

function parseJson(file: string, text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch (cause) {
    throw new LaunchwrightError('build.example.fixture', `Fixture ${file} is not JSON. Run lw example record again.`, { cause, context: { file } });
  }
}

/** The fixture of a file text. Throws `build.example.fixture` for text that is not a fixture. */
function parseFixture(file: string, text: string): FixtureCall {
  const value = parseJson(file, text) as Partial<FixtureCall> | null;
  const { method, path, query, status } = value ?? {};
  if (typeof method !== 'string' || typeof path !== 'string' || typeof query !== 'string' || typeof status !== 'number') {
    throw new LaunchwrightError('build.example.fixture', `Fixture ${file} has no method, path, query or status. Run lw example record again.`, { context: { file } });
  }
  return value as FixtureCall;
}

/**
 * The calls of `files` that differ from the `.json` files of `dir`: a call that comes or goes, or a
 * call whose status or answer shape changes. Values, dates in a query and UUIDs do not count.
 */
export async function diffFixtures(dir: string, files: ReadonlyMap<string, string>): Promise<CallChange[]> {
  const committed: FixtureCall[] = [];
  for (const file of await jsonFiles(dir)) committed.push(parseFixture(file, (await readFile(join(dir, file), 'utf8'))));
  const recorded = [...files].map(([file, text]) => parseFixture(file, text));
  return shapeChanges(callShapes(committed), callShapes(recorded));
}
