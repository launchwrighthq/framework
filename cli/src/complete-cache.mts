// The completion cache of a project: `.lw/complete-tree.json`. A tab press loads the small entry
// file only. It answers from the cache when its key matches, so it skips the CLI bundle, the
// module manifests and the choice lists. The key holds the size and the change time of each file
// that the completion tree comes from, and of the `lw` entry file, so a change to one of them
// makes the full CLI build the tree again and write a new cache.
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { complete } from './complete.mts';
import { nodeAppPath } from './config-literal.mts';
import { findProjectRoot } from './project.mts';
import { CliError, type CommandSpec } from './registry.mts';

export const TREE_FILE = '.lw/complete-tree.json';

/** The files and folders of a project that the completion tree comes from. */
const SOURCES = [
  'package.json',
  'pyproject.toml',
  'env.toml',
  '.lw/complete.json',
  'launchwright.config.ts',
  'node_modules/.modules.yaml',
  'node_modules/.package-lock.json',
];

interface CachedSpec {
  name: string;
  summary: string;
  options: Array<{ flags: string; summary: string; choices: string[] }>;
  args: Array<{ name: string; summary: string; variadic: boolean; choices: string[] }>;
}

interface TreeFile {
  key: string;
  specs: CachedSpec[];
}

function stamp(path: string): string {
  const s = statSync(path, { throwIfNoEntry: false });
  return s === undefined ? '-' : `${s.mtimeMs}:${s.size}`;
}

/** The cache key of `root` for the `lw` entry file `entry`. */
export function treeKey(root: string, entry: string): string {
  return [stamp(entry), ...SOURCES.map((p) => stamp(join(root, p))), stamp(join(root, commandsDir(root)))].join('|');
}

/** The project commands folder: `<node app>/src/commands`, from section `apps` of the config text. */
function commandsDir(root: string): string {
  const file = join(root, 'launchwright.config.ts');
  return `${existsSync(file) ? nodeAppPath(readFileSync(file, 'utf8')) : 'apps/api'}/src/commands`;
}

/** Resolves every choice list of `specs` and writes the cache of `root`. */
export async function writeTree(root: string, key: string, specs: CommandSpec[]): Promise<void> {
  const cached: CachedSpec[] = [];
  for (const spec of specs) {
    const options: CachedSpec['options'] = [];
    for (const o of spec.options ?? []) options.push({ flags: o.flags, summary: o.summary, choices: o.choices ? await o.choices() : [] });
    const args: CachedSpec['args'] = [];
    for (const a of spec.args ?? []) args.push({ name: a.name, summary: a.summary, variadic: a.variadic ?? false, choices: a.choices ? await a.choices() : [] });
    cached.push({ name: spec.name, summary: spec.summary, options, args });
  }
  const file: TreeFile = { key, specs: cached };
  mkdirSync(join(root, '.lw'), { recursive: true });
  writeFileSync(join(root, TREE_FILE), `${JSON.stringify(file)}\n`);
}

/** The cached specs of `root` when the cache exists and its key is `key`, else null. */
export function readTree(root: string, key: string): CommandSpec[] | null {
  const path = join(root, TREE_FILE);
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw new CliError(`cannot read ${path}`, { cause, exitCode: 1 });
  }
  let file: Partial<TreeFile>;
  try {
    file = JSON.parse(text) as Partial<TreeFile>;
  } catch (cause) {
    // A broken cache is rebuilt: the full CLI writes a new one on this same key press.
    if (cause instanceof SyntaxError) return null;
    throw cause;
  }
  if (file.key !== key || !Array.isArray(file.specs)) return null;
  return file.specs.map((s) => ({
    name: s.name,
    summary: s.summary,
    options: s.options.map((o) => ({ flags: o.flags, summary: o.summary, choices: async () => o.choices })),
    args: s.args.map((a) => ({ name: a.name, summary: a.summary, variadic: a.variadic, choices: async () => a.choices })),
    run: async () => 0,
  }));
}

/**
 * The answer to `lw __complete <words>` from the cache of the project around `cwd`, or null when
 * there is no project or no matching cache. `argv` are the words after `__complete`.
 */
export async function completeFromCache(argv: string[], cwd: string, entry: string): Promise<string | null> {
  const root = findProjectRoot(cwd);
  if (root === null) return null;
  const specs = readTree(root, treeKey(root, entry));
  if (specs === null) return null;
  return complete(specs, argv[0] === '--' ? argv.slice(1) : argv);
}
