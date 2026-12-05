// The modules installed in a project, read as data: `package.json`, `node_modules` and each
// package's `module.toml`. Tab completion uses this, so nothing here runs project code.
import { realpath } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { Catalogue } from './catalogue.mts';
import { isFile } from './files.mts';
import { launchwrightDependencies } from './loader.mts';
import { modulePackage, readModuleManifest, type ModuleManifest } from './registry.mts';

export interface InstalledModule {
  name: string;
  packageName: string;
  /** The real folder of the installed package, or null when the package is not installed. */
  packageDir: string | null;
  manifest: ModuleManifest;
}

/** The real folder of `node_modules/<packageName>` in `root` or a parent folder, or null. */
export async function packageDir(root: string, packageName: string): Promise<string | null> {
  let dir = root;
  for (;;) {
    const candidate = join(dir, 'node_modules', packageName);
    if (await isFile(join(candidate, 'package.json'))) return realpath(candidate);
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/**
 * The folder that holds the `module.toml` of a package: the package folder (a published package
 * carries its manifest), else its parent (`modules/<m>/ts` in the framework repo).
 */
export async function manifestDir(pkgDir: string): Promise<string | null> {
  for (const dir of [pkgDir, dirname(pkgDir)]) if (await isFile(join(dir, 'module.toml'))) return dir;
  return null;
}

/**
 * Every `@launchwrighthq/*` dependency of the project that is a module, in `package.json` order.
 * A package that is not installed takes its manifest from `catalogue` when one is given.
 */
export async function installedModules(root: string, catalogue?: Catalogue): Promise<InstalledModule[]> {
  const out: InstalledModule[] = [];
  for (const packageName of await launchwrightDependencies(root)) {
    const dir = await packageDir(root, packageName);
    const mdir = dir === null ? null : await manifestDir(dir);
    if (mdir !== null) {
      const manifest = await readModuleManifest(mdir);
      out.push({ name: manifest.name, packageName, packageDir: dir, manifest });
      continue;
    }
    const known = [...(catalogue?.modules.values() ?? [])].find((m) => modulePackage(m.name, m.manifest) === packageName);
    if (known) out.push({ name: known.name, packageName, packageDir: dir, manifest: known.manifest });
  }
  return out;
}

/** The words after `lw` of each command that a manifest contributes, for example `['db', 'migrate']`. */
export function commandWords(manifest: ModuleManifest): string[][] {
  const list = manifest.contributes?.commands;
  if (!Array.isArray(list)) return [];
  return list
    .filter((c): c is string => typeof c === 'string' && c.startsWith('lw '))
    .map((c) => c.split(' ').slice(1).filter((w) => w !== ''))
    .filter((w) => w.length > 0);
}
