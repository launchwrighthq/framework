// The keys that the modules of an app declare. They reach each process of the app.
// `lw dev`, `lw python` and `lw deploy` share this lookup, so they give one slice.
import { realpath } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative } from 'node:path';
import { processModules } from '@launchwrighthq/kernel';
import { pathKind } from '@launchwrighthq/kernel/fs';
import { type EnvKeyScope, type EnvRegistry, loadEnvRegistry } from './registry.mts';
import { moduleKeys } from './slice.mts';

/** The env.toml of `module` for an app in the folder `appDir`, or null when it has none. */
export type ModuleEnvFinder = (module: string, appDir: string) => Promise<string | null>;

/** The fields of an app that the lookup reads. `ResolvedApp` of the kernel and `DeployApp` both fit. */
export interface ModuleEnvApp {
  path: string;
  modules?: string[];
  /** The processes of the app. A process with `modules` starts only those. */
  processes?: { name: string; modules?: string[] | undefined }[];
}

/** `from` and each parent folder up to `root`. A folder outside `root` gives itself and `root`. */
function foldersUp(root: string, from: string): string[] {
  const rel = relative(root, from);
  if (rel.startsWith('..') || isAbsolute(rel)) return [from, root];
  const out = [from];
  for (let dir = from; dir !== root; ) {
    dir = dirname(dir);
    out.push(dir);
  }
  return out;
}

/**
 * The file `name` of the package `@launchwrighthq/<module>` that Node finds from `appDir` up to
 * `root`: in the package folder (a release package carries it), or beside the `ts/` folder of a
 * framework checkout (`modules/<module>/ts`). Null when no folder holds the package, or the package
 * has no such file.
 */
export async function findModuleFile(root: string, module: string, appDir: string, name: string): Promise<string | null> {
  for (const dir of foldersUp(root, appDir)) {
    const link = join(dir, 'node_modules', '@launchwrighthq', module);
    if ((await pathKind(join(link, 'package.json'))) !== 'file') continue;
    const pkg = await realpath(link);
    if ((await pathKind(join(pkg, name))) === 'file') return join(pkg, name);
    if (basename(pkg) === 'ts' && (await pathKind(join(pkg, '..', name))) === 'file') return join(dirname(pkg), name);
    return null;
  }
  return null;
}

/** The env.toml of `module` that `findModuleFile` finds for an app in the folder `appDir`. */
export async function findModuleEnv(root: string, module: string, appDir: string): Promise<string | null> {
  return findModuleFile(root, module, appDir, 'env.toml');
}

/**
 * The key and family names that the env.toml files of the modules of `app` declare. With
 * `process`, the modules of that process when it lists them (`apps.<app>.processes.<p>.modules`).
 */
export async function appModuleKeys(root: string, app: ModuleEnvApp, find: ModuleEnvFinder, process?: string): Promise<Set<string>> {
  return moduleKeys(await appModuleRegistries(root, app, find, process));
}

/**
 * The key and family names that the env.toml files of the modules of `app` give scope `scope`:
 * `operator` by default, or `tool`.
 */
export async function appOperatorKeys(root: string, app: ModuleEnvApp, find: ModuleEnvFinder, scope: EnvKeyScope = 'operator'): Promise<Set<string>> {
  const out = new Set<string>();
  for (const reg of await appModuleRegistries(root, app, find)) {
    for (const key of reg.keys) if (key.scope === scope) out.add(key.family ?? key.name);
    for (const family of reg.families ?? []) if (family.scope === scope) out.add(family.name);
  }
  return out;
}

async function appModuleRegistries(root: string, app: ModuleEnvApp, find: ModuleEnvFinder, process?: string): Promise<EnvRegistry[]> {
  const appDir = isAbsolute(app.path) ? app.path : join(root, app.path);
  const files: string[] = [];
  for (const m of processModules(app, process)) {
    const file = await find(m, appDir);
    if (file !== null) files.push(file);
  }
  return Promise.all(files.map((f) => loadEnvRegistry([f])));
}
