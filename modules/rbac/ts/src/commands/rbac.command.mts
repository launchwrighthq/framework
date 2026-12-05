// `lw rbac types [out]`: write the `Permission` union of every registered leaf.
// `lw rbac types --python --out <file>`: write the leaves as Python constants.
import { join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { LaunchwrightError, resolveImport, sectionApps } from '@launchwrighthq/kernel';
import { type CommandArgs, parseCommandArgs, UsageError } from '@launchwrighthq/kernel/args';
import { pathKind } from '@launchwrighthq/kernel/fs';
import { rbacPermissions } from '../permissions.mts';
import { createPermissionRegistry, isPermissionSet, type PermissionRegistry } from '../services/registry.mts';
import { writePermissionTypes } from '../services/types.mts';
import { writePythonPermissions } from '../services/types-py.mts';

export interface RbacCommandOptions {
  /** The project folder. */
  cwd: string;
  out: (line: string) => void;
  err: (line: string) => void;
  /**
   * The permission sources: file paths and package specifiers. Every export that
   * `definePermissions` made is registered. Default: `<path>/src/permissions.mts` of each `node` app
   * of config section `apps` (`apps/api` with no section), when it exists.
   * The `roles.*` leaves of `rbac` are always in the registry.
   */
  sources?: string[];
  /** The project config sections. The CLI gives them; section `apps` holds the resolved apps. */
  config?: Record<string, unknown>;
}

export const DEFAULT_TYPES_FILE = 'packages/contract/src/permissions.gen.mts';
const PERMISSIONS_FILE = 'src/permissions.mts';

const USAGE = [
  `usage: lw rbac types [out]                  write the Permission union type to out (default ${DEFAULT_TYPES_FILE})`,
  '       lw rbac types --python --out <file>  write the permission leaves as Python constants to file',
];

interface TypesArgs {
  python: boolean;
  out?: string;
}

/** The arguments of `types`, or null for a usage error. `--python` needs `--out`. */
function parseTypes(args: string[]): TypesArgs | null {
  let parsed: CommandArgs<'out', 'python', never>;
  try {
    parsed = parseCommandArgs({ values: ['out'], switches: ['python'] }, args);
  } catch (cause) {
    if (cause instanceof UsageError) return null;
    throw cause;
  }
  const { positionals, values, switches } = parsed;
  if (positionals.length > 1 || (positionals.length === 1 && values.out !== undefined)) return null;
  const out = values.out ?? positionals[0];
  const python = switches.has('python');
  if (python && out === undefined) return null;
  return out === undefined ? { python } : { python, out };
}

async function sourcesOf(opts: RbacCommandOptions): Promise<string[]> {
  if (opts.sources) return opts.sources;
  const files = sectionApps(opts.config ?? {})
    .filter((app) => app.runtime === 'node')
    .map((app) => join(opts.cwd, app.path, PERMISSIONS_FILE));
  const present: string[] = [];
  for (const file of files) if ((await pathKind(file)) !== 'missing') present.push(file);
  return present;
}

async function load(source: string, cwd: string): Promise<Record<string, unknown>> {
  const local = source.startsWith('.') || source.startsWith('/');
  try {
    const url = local ? pathToFileURL(resolve(cwd, source)).href : pathToFileURL(resolveImport(source, cwd)).href;
    return (await import(url)) as Record<string, unknown>;
  } catch (cause) {
    throw new LaunchwrightError('rbac.types.import', `Cannot import permission source ${source}.`, { cause, context: { source } });
  }
}

/** A registry with the `rbac` leaves and every permission set that the sources export. */
export async function collectPermissions(sources: string[], cwd: string): Promise<PermissionRegistry> {
  const registry = createPermissionRegistry([rbacPermissions]);
  for (const source of sources) {
    for (const value of Object.values(await load(source, cwd))) {
      if (isPermissionSet(value)) registry.register(value);
    }
  }
  return registry;
}

async function run(args: string[], opts: RbacCommandOptions): Promise<number> {
  const [subcommand, ...rest] = args;
  const parsed = subcommand === 'types' ? parseTypes(rest) : null;
  if (parsed === null) {
    for (const line of USAGE) opts.err(line);
    return 2;
  }
  const registry = await collectPermissions(await sourcesOf(opts), opts.cwd);
  const write = parsed.python ? writePythonPermissions : writePermissionTypes;
  const file = await write(registry, resolve(opts.cwd, parsed.out ?? DEFAULT_TYPES_FILE));
  opts.out(`wrote ${relative(opts.cwd, file) || file} (${registry.all().length} permissions)`);
  return 0;
}

/** The command spec. The CLI registers it under its name. `run` returns the exit code. */
export const rbacCommand = {
  name: 'rbac',
  summary: 'Write the Permission union type, or the Python constants, of every registered permission leaf',
  async run(args: string[], opts: RbacCommandOptions): Promise<number> {
    try {
      return await run(args, opts);
    } catch (error) {
      if (!(error instanceof LaunchwrightError)) throw error;
      opts.err(`${error.code}: ${error.message}`);
      return 1;
    }
  },
};

export default rbacCommand;
