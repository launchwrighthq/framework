// Project names that tab completion offers: surfaces, project commands and env names. Tab never
// runs project code, so `lw` writes the surface names and the `cli.commands` of the config to
// `.lw/complete.json` each time it loads the project config, and reads the env names from
// `env.toml` as TOML.
import { statSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { readTextOrNull } from '@launchwrighthq/kernel/fs';
import { parse, TomlError } from 'smol-toml';
import { parseCliSection, type ConfigCommand } from './cli-section.mts';
import { PROJECT_MARKER } from './project.mts';

export const COMPLETE_FILE = '.lw/complete.json';

export interface CompletionData {
  surfaces: string[];
  /** The pools of the GPU fleet plan, for `lw dev --rent`. */
  pools?: string[];
  commands: ConfigCommand[];
  /** The change time and size of `launchwright.config.ts` at the load that wrote the file. */
  config: string;
}

/** The change time and size of `<root>/launchwright.config.ts`, or `-` when it is missing. */
export function configStamp(root: string): string {
  const s = statSync(join(root, PROJECT_MARKER), { throwIfNoEntry: false });
  return s === undefined ? '-' : `${s.mtimeMs}:${s.size}`;
}

/** Writes `.lw/complete.json` from a loaded config, only when its content changes. */
export async function writeCompletionData(root: string, config: Record<string, unknown>): Promise<void> {
  const dev = config.dev as { surfaces?: Record<string, unknown> } | undefined;
  const data: CompletionData = { surfaces: Object.keys(dev?.surfaces ?? {}).sort(), pools: await planPools(root, config), commands: parseCliSection(config.cli), config: configStamp(root) };
  const file = join(root, COMPLETE_FILE);
  const text = `${JSON.stringify(data, null, 2)}\n`;
  if ((await readTextOrNull(file)) === text) return;
  await mkdir(join(root, '.lw'), { recursive: true });
  await writeFile(file, text);
}

function table(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/** The pool names of section `gpu` (or `modules.gpu`): its inline `plan.pools` and the pools of `planFile`. A broken plan file gives none of its pools. */
async function planPools(root: string, config: Record<string, unknown>): Promise<string[]> {
  const gpu = { ...table(table(config.modules).gpu), ...table(config.gpu) };
  const names = new Set(Object.keys(table(table(gpu.plan).pools)));
  if (typeof gpu.planFile === 'string') {
    const text = await readTextOrNull(join(root, gpu.planFile));
    try {
      if (text !== null) for (const name of Object.keys(table((parse(text) as { pools?: unknown }).pools))) names.add(name);
    } catch (error) {
      if (!(error instanceof TomlError)) throw error;
    }
  }
  return [...names].sort();
}

/** The data of the last config load, or null when there is none. A broken cache file gives null. */
async function readData(root: string): Promise<Partial<CompletionData> | null> {
  const text = await readTextOrNull(join(root, COMPLETE_FILE));
  if (text === null) return null;
  try {
    return JSON.parse(text) as Partial<CompletionData>;
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}

/** The surface names of the last config load, or none. */
export async function surfaceNames(root: string): Promise<string[]> {
  const data = await readData(root);
  return Array.isArray(data?.surfaces) ? data.surfaces.filter((s) => typeof s === 'string') : [];
}

/** The pool names of the GPU fleet plan of the last config load, or none. */
export async function poolNames(root: string): Promise<string[]> {
  const data = await readData(root);
  return Array.isArray(data?.pools) ? data.pools.filter((p) => typeof p === 'string') : [];
}

function isCommand(value: unknown): value is ConfigCommand {
  const c = value as Partial<ConfigCommand> | null;
  return typeof c?.name === 'string' && typeof c.app === 'string' && (typeof c.command === 'string' || Array.isArray(c.command));
}

/**
 * The `cli.commands` of the last config load. `fresh` is false when no load wrote them or when the
 * config file changed after that load.
 */
export async function cachedCommands(root: string): Promise<{ fresh: boolean; commands: ConfigCommand[] }> {
  const data = await readData(root);
  const commands = Array.isArray(data?.commands) ? data.commands.filter(isCommand) : [];
  return { fresh: data?.config === configStamp(root), commands };
}

/** The environment names in `env.toml` (`[environments.<name>]`), sorted. A broken file gives none. */
export async function envNames(root: string): Promise<string[]> {
  const text = await readTextOrNull(join(root, 'env.toml'));
  if (text === null) return [];
  try {
    const data = parse(text) as { environments?: Record<string, unknown> };
    return Object.keys(data.environments ?? {}).sort();
  } catch (error) {
    if (error instanceof TomlError) return [];
    throw error;
  }
}
