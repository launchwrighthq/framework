// The env slice of a module process: the keys that the env.toml of its module and of
// the modules it requires declare.
import { type EnvRegistry, findModuleEnv, loadEnvRegistry, type ModuleEnvFinder, moduleKeys, sliceEnv } from '@launchwrighthq/env';
import type { ModuleProcess } from './module-processes.mts';

/** The values of the env file that a module surface gets. */
export type ModuleSlice = (surface: string, values: Record<string, string>) => Record<string, string>;

/**
 * Loads the env.toml of each module of the module processes and of the modules they require,
 * found from the project root. Gives the slice of each module surface: every key or family member
 * that one of those files declares. A module without an env.toml adds no key.
 */
export async function moduleSlices(root: string, processes: ModuleProcess[], find: ModuleEnvFinder = (m, dir) => findModuleEnv(root, m, dir)): Promise<ModuleSlice> {
  const registries = new Map<string, EnvRegistry | null>();
  for (const m of new Set(processes.flatMap((p) => [p.module, ...p.requires]))) {
    const file = await find(m, root);
    registries.set(m, file === null ? null : await loadEnvRegistry([file]));
  }
  const bySurface = new Map(processes.map((p) => [p.surface, p]));
  return (surface, values) => {
    const proc = bySurface.get(surface);
    const slice: Record<string, string> = {};
    for (const m of proc === undefined ? [] : [proc.module, ...proc.requires]) {
      const reg = registries.get(m);
      if (reg) Object.assign(slice, sliceEnv(reg, m, values, { moduleKeys: moduleKeys([reg]) }));
    }
    return slice;
  };
}
