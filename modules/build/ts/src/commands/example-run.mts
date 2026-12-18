// The subcommands of `lw example`: record, build and list, on the entries of config `build.examples`.
import { writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { type Clock, systemClock } from '@launchwrighthq/kernel';
import { parseCommandArgs, UsageError } from '@launchwrighthq/kernel/args';
import { BASE_PATH, EXAMPLE_NAME } from '../config.mts';
import { actionsPath, loadActions, loadReads } from '../services/examples/actions.mts';
import { type ExampleAdapter, loadExampleAdapter } from '../services/examples/adapter.mts';
import { buildExample, type BuildExampleOptions } from '../services/examples/build-example.mts';
import { launchChromium, loadFixtureNamer } from '../services/examples/chromium.mts';
import { type ExampleEntry, exampleEntries, exampleEntry } from '../services/examples/entries.mts';
import { diffFixtures, type FixtureNamer, writeFixtures } from '../services/examples/fixtures.mts';
import { recordExample, type RecorderBrowser } from '../services/examples/recorder.mts';
import type { CallChange } from '../services/examples/shapes.mts';
import { type ExampleServer, startExampleServer, type StartServerOptions } from '../services/examples/server.mts';

export interface ExampleCommandOptions {
  /** The project root. */
  cwd: string;
  out: (line: string) => void;
  err: (line: string) => void;
  /** The config sections of the project. */
  config?: Record<string, unknown>;
  /** The parts that a test replaces. Each default is the real one. */
  parts?: Partial<ExampleParts>;
}

/** The outside parts of the subcommands. */
export interface ExampleParts {
  adapter(root: string, entry: ExampleEntry): Promise<ExampleAdapter>;
  startServer(opts: Pick<StartServerOptions, 'command' | 'cwd' | 'readyPath'>): Promise<ExampleServer>;
  launchBrowser(root: string): Promise<RecorderBrowser>;
  fileName(root: string, entry: ExampleEntry): Promise<FixtureNamer>;
  /** The Vite build call. Default: Vite `build`. */
  build?: BuildExampleOptions['build'];
  clock: Clock;
}

/** The time an example server has to answer its ready path, in ms. */
const EXAMPLE_READY_MS = 600_000;

const DEFAULT_PARTS: ExampleParts = {
  adapter: loadExampleAdapter,
  // An example server seeds its data before it answers, which takes minutes on a slow host.
  startServer: (opts) => startExampleServer({ ...opts, env: process.env, readyMs: EXAMPLE_READY_MS }),
  launchBrowser: launchChromium,
  fileName: loadFixtureNamer,
  clock: systemClock,
};

function partsOf(opts: ExampleCommandOptions): ExampleParts {
  return { ...DEFAULT_PARTS, ...opts.parts };
}

/** The one example name of `args`, checked. Throws UsageError. */
function nameOf(positionals: readonly string[], sub: string): string {
  if (positionals.length !== 1) throw new UsageError(`lw example ${sub} takes one example name, got ${positionals.length}`);
  const name = positionals[0] as string;
  if (!EXAMPLE_NAME.test(name)) throw new UsageError(`${name} is not an example name: lowercase letters, digits and -`);
  return name;
}

/** The unique routes of the adapter, then of the entry, in that order. */
export async function exampleRoutes(root: string, entry: ExampleEntry, adapter: ExampleAdapter): Promise<string[]> {
  return [...new Set([...(await adapter.routes({ root, entry })), ...entry.routes])];
}

/** The file of the screenshot of an example: `screenshot.png` beside its fixture folder. */
export function screenshotFile(root: string, entry: ExampleEntry): string {
  return join(dirname(resolve(root, entry.fixtures)), 'screenshot.png');
}

function changeLine(c: CallChange): string {
  return c.change === 'changed' ? `  changed ${c.call}: ${c.was ?? ''} became ${c.now ?? ''}` : `  ${c.change} ${c.call}`;
}

/** `lw example record <name> [--check]`. The reads and the primary actions come from `actions.json` beside the fixture folder. */
export async function runRecord(args: string[], opts: ExampleCommandOptions): Promise<number> {
  const parsed = parseCommandArgs({ switches: ['check'] }, args);
  const entry = exampleEntry(opts.config ?? {}, nameOf(parsed.positionals, 'record'));
  const parts = partsOf(opts);
  const root = opts.cwd;
  const adapter = await parts.adapter(root, entry);
  const { files, screenshot } = await recordExample({
    root,
    entry,
    routes: await exampleRoutes(root, entry, adapter),
    reads: await loadReads(actionsPath(root, entry)),
    actions: await loadActions(actionsPath(root, entry)),
    startServer: parts.startServer,
    launchBrowser: () => parts.launchBrowser(root),
    fileName: await parts.fileName(root, entry),
    clock: parts.clock,
  });
  const dir = resolve(root, entry.fixtures);
  if (parsed.switches.has('check')) {
    const changes = await diffFixtures(dir, files);
    if (changes.length === 0) {
      opts.out(`fixtures of ${entry.name} match: ${files.size} files in ${entry.fixtures}`);
      return 0;
    }
    opts.err(`fixtures of ${entry.name} differ from ${entry.fixtures}; run lw example record ${entry.name}:`);
    for (const c of changes) opts.err(changeLine(c));
    return 1;
  }
  const removed = await writeFixtures(dir, files);
  await writeFile(screenshotFile(root, entry), screenshot);
  opts.out(`recorded ${entry.name}: ${files.size} files in ${entry.fixtures}${removed.length === 0 ? '' : `, removed ${removed.length}`}`);
  return 0;
}

/** A base path flag, checked: it starts and ends with `/`. */
function baseFlag(value: string | undefined): string | undefined {
  if (value !== undefined && !BASE_PATH.test(value)) throw new UsageError(`--base ${value} must start and end with /`);
  return value;
}

/** `lw example build <name> [--out <dir>] [--base <path>]`. */
export async function runBuild(args: string[], opts: ExampleCommandOptions): Promise<number> {
  const parsed = parseCommandArgs({ values: ['out', 'base'] }, args);
  const entry = exampleEntry(opts.config ?? {}, nameOf(parsed.positionals, 'build'));
  const parts = partsOf(opts);
  const base = baseFlag(parsed.values.base);
  const outDir = await buildExample({
    root: opts.cwd,
    entry,
    adapter: await parts.adapter(opts.cwd, entry),
    ...(parts.build === undefined ? {} : { build: parts.build }),
    ...(parsed.values.out === undefined ? {} : { out: parsed.values.out }),
    ...(base === undefined ? {} : { base }),
  });
  opts.out(`built example ${entry.name}: ${relative(opts.cwd, outDir) || outDir}`);
  return 0;
}

/** `lw example list [--json]`. */
export async function runList(args: string[], opts: ExampleCommandOptions): Promise<number> {
  const parsed = parseCommandArgs({ switches: ['json'] }, args);
  if (parsed.positionals.length > 0) throw new UsageError('lw example list takes no name');
  const entries = exampleEntries(opts.config ?? {});
  if (parsed.switches.has('json')) {
    opts.out(JSON.stringify(entries, null, 2));
    return 0;
  }
  if (entries.length === 0) opts.out('no example in config build.examples');
  for (const e of entries) opts.out(`${e.name}  ${e.kind}  ${e.app}  ${e.title}`);
  return 0;
}
