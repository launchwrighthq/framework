// The framework packages that a server bundle and the dev SSR server keep outside. A second copy
// of a package brings its own container tokens and its own request scope, which the serving node
// app does not know. The JSX kits (`solid/` and `react/` folders, and each `.tsx` or `.jsx` file)
// stay inside, because a Node process cannot load JSX source: the build compiles them for the server.
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, relative } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { Plugin } from 'vite';

const SCOPE = '@launchwrighthq';
const FRAMEWORK_SOURCE = /\/(?:modules\/[^/]+\/ts|node_modules\/@launchwrighthq\/[^/]+)\/src\//;
const JSX_SOURCE = /\/src\/(?:[^/]+\/)*(?:solid|react)\/|\.[jt]sx$/;
const JSX_SUBPATH = /\/(?:solid|react)(?:\/|$)/;

/** True for a resolved file of a framework package outside a JSX kit. */
export function isFrameworkSource(file: string): boolean {
  const path = file.replaceAll('\\', '/');
  return FRAMEWORK_SOURCE.test(path) && !JSX_SOURCE.test(path);
}

/**
 * The `external` function of the server build. It keeps a framework file outside once it is
 * resolved, so an alias still applies to a bare import, and a relative import between two files
 * of one package keeps one copy too.
 */
// eslint-disable-next-line lw/no-boolean-switch -- Rollup calls external(id, importer, isResolved).
export function frameworkExternal(id: string, _importer: string | undefined, isResolved: boolean): boolean {
  return isResolved && isFrameworkSource(id);
}

/** The import path of `file` from a chunk in `dir`: relative, with a leading `./` or `../`. */
export function relativeImport(dir: string, file: string): string {
  const path = relative(dir, file).replaceAll('\\', '/');
  return path.startsWith('../') ? path : `./${path}`;
}

/**
 * Writes each framework import of a server chunk as a path relative to the output folder, so the
 * bundle loads the files that the project tree holds next to it. The rolldown option
 * `makeAbsoluteExternalsRelative` makes the path relative to the working folder instead.
 */
export function frameworkImportPaths(): Plugin {
  return {
    name: 'lw:framework-import-paths',
    outputOptions(options) {
      const dir = options.dir;
      if (dir === undefined) return null;
      return { ...options, paths: (id: string) => (isAbsolute(id) && isFrameworkSource(id) ? relativeImport(dir, id) : id) };
    },
  };
}

/** The `node_modules/@launchwrighthq` folders on the path from `dir` to the file system root. */
function scopeFolders(dir: string): string[] {
  const out: string[] = [];
  for (let at = dir; ; at = dirname(at)) {
    const folder = join(at, 'node_modules', SCOPE);
    if (existsSync(folder)) out.push(folder);
    if (dirname(at) === at) return out;
  }
}

function readManifest(file: string): { name?: string; exports?: unknown } {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as { name?: string; exports?: unknown };
  } catch (cause) {
    throw new LaunchwrightError('build.externals.manifest', `${file} is not a readable package manifest.`, { cause, context: { file } });
  }
}

/** The import names of one package: the package name and each export subpath outside a JSX kit. */
function packageSpecifiers(name: string, exportsField: unknown): string[] {
  const keys = typeof exportsField === 'object' && exportsField !== null && !Array.isArray(exportsField) ? Object.keys(exportsField) : ['.'];
  const subpaths = keys.some((key) => key.startsWith('.')) ? keys : ['.'];
  return subpaths.filter((key) => !JSX_SUBPATH.test(key) && !key.includes('*')).map((key) => (key === '.' ? name : `${name}/${key.slice(2)}`));
}

/**
 * Every framework import name that the packages of `root` reach, outside the JSX kits. The dev
 * SSR server takes them as exact `resolve.external` names: Vite keeps a linked package inside
 * unless its name is listed.
 */
export function frameworkSpecifiers(root: string): string[] {
  const names = new Set<string>();
  const packages = new Set<string>();
  const folders = new Set<string>();
  const queue: string[] = [];
  const enqueue = (dir: string): void => {
    for (const folder of scopeFolders(dir)) {
      if (folders.has(folder)) continue;
      folders.add(folder);
      queue.push(folder);
    }
  };
  enqueue(root);
  for (let folder = queue.shift(); folder !== undefined; folder = queue.shift()) {
    for (const entry of readdirSync(folder)) {
      // A link whose package is gone (a removed workspace package) names nothing to import.
      if (!existsSync(join(folder, entry))) continue;
      const dir = realpathSync(join(folder, entry));
      const file = join(dir, 'package.json');
      if (packages.has(dir) || !existsSync(file)) continue;
      packages.add(dir);
      const manifest = readManifest(file);
      for (const name of packageSpecifiers(manifest.name ?? `${SCOPE}/${entry}`, manifest.exports)) names.add(name);
      enqueue(dir);
    }
  }
  return [...names].sort();
}
