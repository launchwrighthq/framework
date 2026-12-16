// The env slice of a module process: the keys that the env.toml of its module and of
// the modules it requires declare.
import { declaredKey, type EnvRegistry, findModuleEnv, loadEnvRegistry, type ModuleEnvFinder, moduleKeys, sliceEnv } from '@launchwrighthq/env';
import type { ModuleProcess } from './module-processes.mts';

/** The values of the env file that a module surface gets. */
export type ModuleSlice = (surface: string, values: Record<string, string>) => Record<string, string>;

/** `reg` with the scope that the project registry gives a key or a family in place of the module scope. */
function withProjectScopes(reg: EnvRegistry, project: EnvRegistry | null): EnvRegistry {
  if (project === null) return reg;
  const keys = reg.keys.map((key) => {
    const scope = declaredKey(project, key.name)?.scope;
    return scope === undefined ? key : { ...key, scope };
  });
  const families = reg.families?.map((family) => {
    const scope = project.families?.find((f) => f.name === family.name)?.scope;
    return scope === undefined ? family : { ...family, scope };
  });
  return families === undefined ? { ...reg, keys } : { ...reg, keys, families };
}

/**
 * Loads the env.toml of each module of the module processes and of the modules they require,
 * found from the project root. Gives the slice of each module surface: every key or family member
 * that one of those files declares. A module without an env.toml adds no key. The scope of a key
 * in `project`, the project registry, wins over the scope of the module.
 */
export async function moduleSlices(
  root: string,
  processes: ModuleProcess[],
  find: ModuleEnvFinder = (m, dir) => findModuleEnv(root, m, dir),
  project: EnvRegistry | null = null,
): Promise<ModuleSlice> {
  const registries = new Map<string, EnvRegistry | null>();
  for (const m of new Set(processes.flatMap((p) => [p.module, ...p.requires]))) {
    const file = await find(m, root);
    registries.set(m, file === null ? null : withProjectScopes(await loadEnvRegistry([file]), project));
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
