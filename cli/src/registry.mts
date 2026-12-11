import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { HostFacts } from '@launchwrighthq/dev';
import { pathKind } from '@launchwrighthq/kernel/fs';
import type { Command } from 'commander';
import { parse, TomlError } from 'smol-toml';

/** An error that `lw` prints as one line, with no stack, and exits with `exitCode`. */
export class CliError extends Error {
  readonly exitCode: number;
  constructor(message: string, options: { exitCode?: number; cause?: unknown } = {}) {
    super(message, { cause: options.cause });
    this.name = 'CliError';
    this.exitCode = options.exitCode ?? 2;
  }
}

/** Where a command runs. Tests replace `cwd`, `home` and `configDir`. */
export interface CliContext {
  cwd: string;
  home: string;
  /** The machine-wide state folder of `lw dev`. Default: `LW_CONFIG_DIR`, else `~/.config/launchwright`. */
  configDir?: string;
  /** The machine facts of `lw dev`: WSL and the Windows drives. Default: read from the machine. */
  host?: HostFacts;
}

export interface CommandArgument {
  name: string;
  summary: string;
  required?: boolean;
  variadic?: boolean;
  choices?: () => Promise<string[]>;
}

export interface CommandSpec {
  /** Space-separated words, for example `module check`. */
  name: string;
  summary: string;
  options?: Array<{ flags: string; summary: string; choices?: () => Promise<string[]> }>;
  /** Positional arguments. `run` gets their values flattened into `args`. */
  args?: CommandArgument[];
  /** Pass every later word and option to `run` as is. Module commands parse their own flags. */
  passthrough?: boolean;
  /** Left out of `lw --help` and of shell completion, but it runs: an old name, such as `lw ps`. */
  hidden?: boolean;
  run(args: string[], opts: Record<string, unknown>): Promise<number>;
}

const results = new WeakMap<Command, number>();

/** The exit code of the command that `program` ran last, or undefined when none ran. */
export function commandResult(program: Command): number | undefined {
  return results.get(program);
}

function argumentSyntax(arg: CommandArgument): string {
  const name = arg.variadic ? `${arg.name}...` : arg.name;
  return arg.required ? `<${name}>` : `[${name}]`;
}

/** The subcommand `word` of `parent`, made when it is missing. A hidden spec makes a hidden one. */
function child(parent: Command, word: string, hidden: boolean): Command {
  return parent.commands.find((c) => c.name() === word) ?? parent.command(word, { hidden }).description(`${word} commands`);
}

/**
 * Adds each spec to `program`. A spec named `a b` becomes subcommand `b` of group `a`. A spec `a`
 * with a spec `a b` is a command with subcommands: the first word after `a` that names a
 * subcommand runs it, and the options of `a` count only before that word.
 */
export function registerCommands(program: Command, specs: CommandSpec[]): void {
  const leaves = new Set<Command>();
  for (const spec of specs) {
    const words = spec.name.split(' ').filter((w) => w !== '');
    const leafName = words.pop();
    if (leafName === undefined) throw new CliError(`command spec has an empty name: ${JSON.stringify(spec.name)}`);
    let parent = program;
    for (const word of words) parent = child(parent, word, spec.hidden === true);
    const command = child(parent, leafName, spec.hidden === true).description(spec.summary);
    if (leaves.has(command)) throw new CliError(`two command specs are named ${JSON.stringify(spec.name)}`);
    leaves.add(command);
    for (const arg of spec.args ?? []) command.argument(argumentSyntax(arg), arg.summary);
    for (const option of spec.options ?? []) command.option(option.flags, option.summary);
    if (spec.passthrough) command.allowUnknownOption().allowExcessArguments().helpOption(false);
    command.action(async (...actionArgs: unknown[]) => {
      const self = actionArgs.at(-1) as Command;
      const positional = self.processedArgs.flatMap((value: unknown) =>
        value === undefined ? [] : Array.isArray(value) ? value.map(String) : [String(value)],
      );
      results.set(program, await spec.run(positional, self.opts()));
    });
  }
  // Commander passes `lw dev stop -e x` to `stop` only when `dev` and each command above it parse positional options.
  for (const leaf of leaves) {
    if (leaf.commands.length === 0) continue;
    for (let c: Command | null = leaf; c !== null; c = c.parent) c.enablePositionalOptions();
  }
}

/** Which language owns a framework module. `shared` is full in both languages. */
export type ModuleRole = 'shared' | 'ts' | 'py';

/** The fields of `module.toml` that the CLI reads. */
export interface ModuleManifest {
  name: string;
  /** The npm package of the TS side when it is not `@launchwrighthq/<name>`, such as `@launchwrighthq/qa-adapter` of `qa`. */
  package?: string;
  summary?: string;
  requires?: string[];
  languages?: string[];
  role?: ModuleRole;
  /** The exported names of the package in the other language of a `ts` or `py` module. */
  surface?: { ts?: string[]; py?: string[] };
  submodules?: Record<string, { default?: boolean; requires?: string[] }>;
  contributes?: Record<string, unknown>;
  /** The processes and services that the module adds to a dev run. `lw module check` checks it. */
  dev?: unknown;
}

/**
 * The modules that a project with this module needs: `requires`, then the `requires` of each
 * submodule with `default = true`, such as `store` of `llm`. A name of a submodule of the same
 * manifest is left out.
 */
export function defaultRequires(manifest: ModuleManifest): string[] {
  const subs = manifest.submodules ?? {};
  const out = [...(manifest.requires ?? [])];
  for (const sub of Object.values(subs)) {
    if (sub?.default !== true) continue;
    for (const r of sub.requires ?? []) if (!Object.hasOwn(subs, r) && !out.includes(r)) out.push(r);
  }
  return out;
}

/** The npm package of the TS side of module `name`: `package` of its manifest, else `@launchwrighthq/<name>`. */
export function modulePackage(name: string, manifest?: ModuleManifest): string {
  return manifest?.package ?? `@launchwrighthq/${name}`;
}

/**
 * The import specifiers that may export a provider of `[contributes] providers`: the package
 * root, then `<package>/<submodule>` of each submodule with `default = true`. `serverEntry` gives
 * one more for a package with a `./server` export.
 */
export function providerSpecifiers(packageName: string, manifest: ModuleManifest): string[] {
  const subs = Object.entries(manifest.submodules ?? {}).filter(([, sub]) => sub?.default === true);
  return [packageName, ...subs.map(([name]) => `${packageName}/${name}`)];
}

/** The conditions of an export target that name a file, in the order a source checkout prefers. */
const TARGET_CONDITIONS = ['source', 'import', 'default', 'require', 'node'];

/** The file of an export target: the string itself, or the first file of its conditions, as a compiled package writes them. */
function targetFile(target: unknown): string | undefined {
  if (typeof target === 'string') return target;
  if (typeof target !== 'object' || target === null) return undefined;
  for (const condition of TARGET_CONDITIONS) {
    const file = targetFile((target as Record<string, unknown>)[condition]);
    if (file !== undefined) return file;
  }
  return undefined;
}

/**
 * The `./server` export of the package in `dir`: its import specifier and its file. The target is
 * a path, or an object of conditions as a compiled package writes it. A module with a
 * browser-safe root keeps its provider there. Null when `dir` holds no such export.
 */
export async function serverEntry(dir: string, packageName: string): Promise<{ specifier: string; file: string } | null> {
  const file = join(dir, 'package.json');
  if ((await pathKind(file)) !== 'file') return null;
  const exported = (JSON.parse(await readFile(file, 'utf8')) as { exports?: unknown }).exports;
  const target = typeof exported === 'object' && exported !== null ? targetFile((exported as Record<string, unknown>)['./server']) : undefined;
  return target === undefined ? null : { specifier: `${packageName}/server`, file: join(dir, target) };
}

/** Reads and parses `<dir>/module.toml`. Throws `CliError` when the file is not a valid manifest. */
export async function readModuleManifest(dir: string): Promise<ModuleManifest> {
  const path = join(dir, 'module.toml');
  const text = await readFile(path, 'utf8');
  let data: Record<string, unknown>;
  try {
    data = parse(text);
  } catch (error) {
    if (error instanceof TomlError) {
      throw new CliError(`${path} is not valid TOML: ${error.message.split('\n')[0]}`, { cause: error });
    }
    throw error;
  }
  if (typeof data.name !== 'string' || data.name === '') {
    throw new CliError(`${path} has no "name" string`);
  }
  const submodules = data.submodules;
  if (submodules !== undefined && (typeof submodules !== 'object' || submodules === null || Array.isArray(submodules))) {
    throw new CliError(`${path} "submodules" must be a table`);
  }
  if (data.package !== undefined && (typeof data.package !== 'string' || !/^@launchwrighthq\/[a-z0-9-]+$/.test(data.package))) {
    throw new CliError(`${path} "package" must be an npm name of the form @launchwrighthq/<name>`);
  }
  return data as unknown as ModuleManifest;
}

/** The folder names under `<frameworkRoot>/modules`, sorted. */
export async function listModules(frameworkRoot: string): Promise<string[]> {
  const entries = await readdir(join(frameworkRoot, 'modules'), { withFileTypes: true });
  return entries
    .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
    .map((e) => e.name)
    .sort();
}
