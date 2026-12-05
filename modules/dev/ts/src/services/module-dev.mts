// The `[dev]` tables of the installed modules: module processes and module
// services, and the fleet hook of `[contributes.dev_fleet]`.
import { readFile } from 'node:fs/promises';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { parse } from 'smol-toml';
import { type ModuleDevTable, moduleDevTable, type ModuleFleetHook, moduleFleetHook } from '../config.mts';
import { appFolders, manifestFinder, type ModuleManifestFinder, type PackagesSource } from './app-packages.mts';
import { installedModules } from './project.mts';

/** The parts of one module manifest that a run reads. */
export interface ModuleDevManifest {
  requires: string[];
  dev: ModuleDevTable;
  fleet?: ModuleFleetHook;
}

/**
 * An installed module with processes or services in its `[dev]` table, or a fleet hook.
 * `requires` holds every module it requires, at any depth.
 */
export interface ModuleDev {
  module: string;
  requires: string[];
  dev: ModuleDevTable;
  fleet?: ModuleFleetHook;
}

function manifestError(file: string, message: string, cause?: unknown): LaunchwrightError {
  return new LaunchwrightError('dev.module.manifest', `${file}: ${message}`, { ...(cause === undefined ? {} : { cause }), context: { file } });
}

/** The fleet hook of `[contributes.dev_fleet]`, or undefined. Throws `dev.module.manifest`. */
function fleetHookOf(file: string, contributes: unknown): ModuleFleetHook | undefined {
  const table = typeof contributes === 'object' && contributes !== null ? (contributes as Record<string, unknown>).dev_fleet : undefined;
  if (table === undefined) return undefined;
  const result = moduleFleetHook.safeParse(table);
  if (result.success) return result.data;
  const keys = result.error.issues.map((i) => `contributes.dev_fleet.${i.path.map(String).join('.')} ${i.message}`);
  throw manifestError(file, `the fleet hook is invalid: ${keys.join('; ')}`, result.error);
}

/** Reads `requires`, the `[dev]` table and the fleet hook of a module.toml. Throws `dev.module.manifest` that names the file and each bad key. */
export async function readModuleDev(file: string): Promise<ModuleDevManifest> {
  let data: Record<string, unknown>;
  try {
    data = parse(await readFile(file, 'utf8'));
  } catch (cause) {
    throw manifestError(file, 'cannot read the module manifest', cause);
  }
  const requires = data.requires ?? [];
  if (!Array.isArray(requires) || requires.some((r) => typeof r !== 'string')) throw manifestError(file, 'requires must be a list of module names');
  const result = moduleDevTable.safeParse(data.dev ?? {});
  if (!result.success) {
    const keys = result.error.issues.map((i) => `dev.${i.path.map(String).join('.')} ${i.message}`);
    throw manifestError(file, `the [dev] table is invalid: ${keys.join('; ')}`, result.error);
  }
  const fleet = fleetHookOf(file, data.contributes);
  return { requires: requires as string[], dev: result.data, ...(fleet ? { fleet } : {}) };
}

/** Reads each manifest once: the first one that `find` gives from the folders, in order. */
function manifestCache(folders: string[], find: ModuleManifestFinder): (module: string) => Promise<ModuleDevManifest | null> {
  const cache = new Map<string, Promise<ModuleDevManifest | null>>();
  const load = async (module: string): Promise<ModuleDevManifest | null> => {
    for (const dir of folders) {
      const file = await find(module, dir);
      if (file !== null) return readModuleDev(file);
    }
    return null;
  };
  return (module) => {
    if (!cache.has(module)) cache.set(module, load(module));
    return cache.get(module)!;
  };
}

/** Every module that `module` requires, at any depth, nearest first. A module with no manifest adds no further module. */
async function requiresOf(module: string, first: string[], read: (m: string) => Promise<ModuleDevManifest | null>): Promise<string[]> {
  const out: string[] = [];
  const queue = [...first];
  while (queue.length > 0) {
    const next = queue.shift()!;
    if (next === module || out.includes(next)) continue;
    out.push(next);
    queue.push(...((await read(next))?.requires ?? []));
  }
  return out;
}

/**
 * The installed modules (section `modules`, in config order) whose manifest declares dev processes,
 * dev services or a fleet hook. A run finds a manifest through `node_modules`, from the project root first, then
 * from each app folder. A module with no manifest declares nothing.
 */
export async function projectModules(root: string, config: Record<string, unknown>, find: ModuleManifestFinder = manifestFinder(root)): Promise<ModuleDev[]> {
  const folders = appFolders(root, config as PackagesSource);
  const read = manifestCache([root, ...folders.filter((f) => f !== root)], find);
  const out: ModuleDev[] = [];
  for (const module of installedModules(config)) {
    const manifest = await read(module);
    if (manifest === null) continue;
    const { processes, services } = manifest.dev;
    if (Object.keys(processes).length === 0 && Object.keys(services).length === 0 && !manifest.fleet) continue;
    out.push({ module, requires: await requiresOf(module, manifest.requires, read), dev: manifest.dev, ...(manifest.fleet ? { fleet: manifest.fleet } : {}) });
  }
  return out;
}
