// The default `modules` of an app: each installed module with a package for its runtime.
import { dirname, resolve } from 'node:path';
import { findModuleFile } from '@launchwrighthq/env';
import { type AppInput, type AppRuntime, readManifest, type ResolveAppsOptions, type ResolvedApp } from '@launchwrighthq/kernel';
import { devApps } from './app-surfaces.mts';
import type { DevContext } from './context.mts';

/** The module.toml of `module` for an app in the folder `appDir`, or null when it has none. */
export type ModuleManifestFinder = (module: string, appDir: string) => Promise<string | null>;

/** The parts of a raw project config that `modulePackages` reads. */
export interface PackagesSource {
  modules?: Record<string, unknown>;
  apps?: Record<string, AppInput>;
}

const LANGUAGE: Record<AppRuntime, 'ts' | 'py' | null> = { node: 'ts', python: 'py', web: null };

async function languagesOf(module: string, appDirs: string[], find: ModuleManifestFinder): Promise<Set<string>> {
  for (const dir of appDirs) {
    const file = await find(module, dir);
    if (file !== null) return new Set((await readManifest(dirname(file))).languages);
  }
  return new Set();
}

/** The finder of module manifests through `node_modules`, from an app folder up to `root`. */
export function manifestFinder(root: string): ModuleManifestFinder {
  return (m, appDir) => findModuleFile(root, m, appDir, 'module.toml');
}

/** The folder of each app of section `apps`, then the project root. */
export function appFolders(root: string, config: PackagesSource): string[] {
  return [...new Set([...Object.entries(config.apps ?? {}).map(([name, a]) => resolve(root, a.path ?? `apps/${name}`)), root])];
}

/**
 * The `hasPackage` of `resolveApps` for `lw dev`: the `languages` of each module manifest, the rule
 * that the CLI applies through its module catalogue. A module whose manifest no app folder finds
 * has no package. Empty options when every app lists its modules, so no manifest is read.
 */
export async function modulePackages(root: string, config: PackagesSource, find?: ModuleManifestFinder): Promise<ResolveAppsOptions> {
  const apps = Object.entries(config.apps ?? {});
  if (apps.every(([, a]) => a.modules !== undefined || a.runtime === 'web')) return {};
  const lookup = find ?? manifestFinder(root);
  const appDirs = appFolders(root, config);
  const languages = new Map<string, Set<string>>();
  for (const m of Object.keys(config.modules ?? {})) languages.set(m, await languagesOf(m, appDirs, lookup));
  return {
    hasPackage: (m, runtime) => {
      const language = LANGUAGE[runtime];
      return language !== null && (languages.get(m)?.has(language) ?? false);
    },
  };
}

/** The apps of a dev command: `devApps` with `ctx.appPackages`, else with `modulePackages`. */
export async function contextApps(ctx: Pick<DevContext, 'root' | 'appPackages'>, config: Record<string, unknown>): Promise<ResolvedApp[]> {
  return devApps(config, ctx.appPackages ?? (await modulePackages(ctx.root, config as PackagesSource)));
}
