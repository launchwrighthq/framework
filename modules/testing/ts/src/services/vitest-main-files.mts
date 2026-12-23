// `DEVBOX_VITEST_MAIN_FILES`: the files that the Vitest main process loads. No trace of a test file
// holds those reads, so devbox reads the files itself: a lock file edit runs a Vitest step in full
// only when one of them imports a changed package. The scan reads the text of the configs and runs
// none, because a config that calls `lwVitest` takes a run lane and sets env variables.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { workspacePackages } from '../vitest/services/projects.mts';
import { isInside } from './tiers.mts';

/** The config names of a folder that Vitest searches, in its order. */
const CONFIG_NAMES = ['ts', 'mts', 'cts', 'js', 'mjs', 'cjs'].map((ext) => `vitest.config.${ext}`);
const WORKSPACE_NAMES = ['ts', 'mts', 'cts', 'js', 'mjs', 'cjs'].map((ext) => `vitest.workspace.${ext}`);

/** The preset loads this file of each package through a computed path, which no scan can follow. */
const PRESET_PLUGINS = '**/tests/vitest.plugins.mts';

const LOCAL_IMPORT = /\b(?:from|import|tsImport|require|URL)\s*\(?\s*(['"])(\.{1,2}\/[^'"\n]+)\1/g;
const SETUP_KEY = /\b(?:setupFiles|globalSetup)\s*:\s*(\[[^\]]*\]|(['"])[^'"\n]+\2)/g;
const STRING = /(['"])([^'"\n]+)\1/g;
const SCRIPT = /\.[cm]?[jt]sx?$/;

/** The script that `specifier` names from the folder `dir`, or null for a package or a missing file. */
function scriptAt(dir: string, specifier: string): string | null {
  const path = resolve(dir, specifier);
  const typed = path.replace(/\.([cm]?)js$/, '.$1ts');
  const found = [path, typed, `${path}.ts`, `${path}.mts`, `${path}.js`, `${path}.mjs`].find((file) => existsSync(file) && statSync(file).isFile());
  return found !== undefined && SCRIPT.test(found) ? found : null;
}

/** The scripts that the text of `file` imports, and the files of its `setupFiles` and `globalSetup` keys. */
function namedBy(file: string): string[] {
  const text = readFileSync(file, 'utf8');
  const imports = [...text.matchAll(LOCAL_IMPORT)].map((m) => m[2] as string);
  const setups = [...text.matchAll(SETUP_KEY)].flatMap((m) => [...(m[1] as string).matchAll(STRING)].map((s) => s[2] as string));
  return [...imports, ...setups].map((specifier) => scriptAt(dirname(file), specifier)).filter((found) => found !== null);
}

/** The first Vitest config file of `dir`, by name, or null. */
export function vitestConfigOf(dir: string): string | null {
  return CONFIG_NAMES.find((name) => existsSync(join(dir, name))) ?? null;
}

/**
 * The paths from `root` of the Vitest configs of the project and its packages, their local
 * imports, setup files and global setup files, then the pattern of the preset's plugin files.
 */
export function vitestMainFiles(root: string): string[] {
  const folders = [...new Set([root, ...workspacePackages(root).map((p) => p.dir)])];
  const configs = folders.flatMap((dir) => [vitestConfigOf(dir), ...WORKSPACE_NAMES.filter((name) => existsSync(join(dir, name)))].filter((name) => name !== null).map((name) => join(dir, name)));
  const seen = new Set<string>();
  const queue = [...configs];
  for (let file = queue.pop(); file !== undefined; file = queue.pop()) {
    if (seen.has(file) || !isInside(file, root) || relative(root, file).split(sep).includes('node_modules')) continue;
    seen.add(file);
    queue.push(...namedBy(file));
  }
  return [...[...seen].map((file) => relative(root, file).split(sep).join('/')).sort(), PRESET_PLUGINS];
}
