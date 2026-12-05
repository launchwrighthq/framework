// The module catalogue: the manifests, env.toml files, stubs and driver names that `lw new`,
// `lw add` and `lw check` read as data. In the framework repo it is `modules/` itself. A published
// CLI carries a copy in `dist/catalogue/`, written by `scripts/catalogue.mjs` at build time.
import { readdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDir, isFile } from './files.mts';
import { findFrameworkRoot } from './project.mts';
import { CliError, defaultRequires, readModuleManifest, type ModuleManifest } from './registry.mts';

export interface CatalogueModule {
  name: string;
  dir: string;
  manifest: ModuleManifest;
  /** Driver names per driver kind, without `contract` and `fake`. */
  drivers: Record<string, string[]>;
  /** `<dir>/env.toml` when the module has one. */
  envToml: string | null;
  /** The stub folder when the module has one. */
  stubsDir: string | null;
}

export interface Catalogue {
  /** The folder that holds `modules/` and `skeleton/`. */
  root: string;
  skeletonDir: string;
  codemodsDir: string;
  modules: Map<string, CatalogueModule>;
}

/** Modules that every project has; `lw new` adds them and `lw remove` refuses them. */
export const CORE_MODULES = ['kernel'];

/**
 * The catalogue root: `explicit`, else the framework repo that holds this CLI, else the
 * `catalogue/` folder next to the built CLI. Throws CliError when there is none.
 */
export async function catalogueRoot(explicit?: string): Promise<string> {
  if (explicit) return explicit;
  const here = dirname(fileURLToPath(import.meta.url));
  const framework = findFrameworkRoot(here);
  if (framework !== null) return framework;
  for (const candidate of [join(here, 'catalogue'), join(here, '..', 'catalogue')]) {
    if (await isFile(join(candidate, 'modules', 'kernel', 'module.toml'))) return candidate;
  }
  throw new CliError(`no module catalogue found from ${here}; reinstall @launchwrighthq/cli`, { exitCode: 1 });
}

async function driversOf(dir: string): Promise<Record<string, string[]>> {
  const listed = join(dir, 'drivers.json');
  if (await isFile(listed)) return JSON.parse(await readFile(listed, 'utf8')) as Record<string, string[]>;
  const root = join(dir, 'ts', 'src', 'drivers');
  if (!(await isDir(root))) return {};
  const out: Record<string, string[]> = {};
  for (const kind of (await readdir(root, { withFileTypes: true })).filter((e) => e.isDirectory())) {
    out[kind.name] = (await readdir(join(root, kind.name)))
      .filter((f) => f.endsWith('.mts'))
      .map((f) => f.slice(0, -'.mts'.length))
      .filter((n) => n !== 'contract' && n !== 'fake')
      .sort();
  }
  return out;
}

/** Reads every `modules/<m>/module.toml` under `root`. */
export async function loadCatalogue(root: string): Promise<Catalogue> {
  const modulesDir = join(root, 'modules');
  if (!(await isDir(modulesDir))) throw new CliError(`${modulesDir} does not exist`, { exitCode: 1 });
  const modules = new Map<string, CatalogueModule>();
  const names = (await readdir(modulesDir, { withFileTypes: true }))
    .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
    .map((e) => e.name)
    .sort();
  for (const name of names) {
    const dir = join(modulesDir, name);
    if (!(await isFile(join(dir, 'module.toml')))) continue;
    const manifest = await readModuleManifest(dir);
    const stubsName = typeof manifest.contributes?.stubs === 'string' ? manifest.contributes.stubs : 'stubs';
    modules.set(manifest.name, {
      name: manifest.name,
      dir,
      manifest,
      drivers: await driversOf(dir),
      envToml: (await isFile(join(dir, 'env.toml'))) ? join(dir, 'env.toml') : null,
      stubsDir: (await isDir(join(dir, stubsName))) ? join(dir, stubsName) : null,
    });
  }
  return { root, skeletonDir: join(root, 'skeleton'), codemodsDir: join(root, 'codemods'), modules };
}

/**
 * `names` plus every module they require, in `requires` order (a module after its requirements).
 * Throws CliError that names every unknown module before anything else happens.
 */
export function resolveModules(catalogue: Catalogue, names: string[]): string[] {
  const unknown = names.filter((n) => !catalogue.modules.has(n));
  if (unknown.length > 0) {
    const known = [...catalogue.modules.keys()].join(', ');
    throw new CliError(`unknown module${unknown.length > 1 ? 's' : ''} ${unknown.join(', ')}; known modules: ${known}`);
  }
  const out: string[] = [];
  const visiting = new Set<string>();
  const visit = (name: string, from: string | null): void => {
    if (out.includes(name)) return;
    const mod = catalogue.modules.get(name);
    if (!mod) throw new CliError(`module ${from} requires ${name}, which is not in the catalogue`);
    if (visiting.has(name)) throw new CliError(`module cycle through ${name}`);
    visiting.add(name);
    for (const dep of defaultRequires(mod.manifest)) visit(dep, name);
    visiting.delete(name);
    out.push(name);
  };
  for (const name of [...CORE_MODULES, ...names]) visit(name, null);
  return out;
}

/** The values that replace the placeholders in skeleton and stub files. */
export function placeholders(catalogue: Catalogue, modules: string[], name: string): Record<string, string> {
  const values: Record<string, string> = {};
  for (const m of modules) {
    const own = catalogue.modules.get(m)?.manifest.contributes?.stub_values;
    if (typeof own === 'object' && own !== null) {
      for (const [k, v] of Object.entries(own)) if (typeof v === 'string') values[k] = v;
    }
  }
  values.__NAME__ = name;
  return values;
}
