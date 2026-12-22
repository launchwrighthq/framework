// Theme packages on disk: load the theme a package exports, and write or check its generated CSS.
// The brand files of a theme moved to the `brand` module (`syncBrandFiles` in `@launchwrighthq/brand/build`).
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { ThemeAliases } from '../../services/aliases.mts';
import { isTheme, themeCss, type Theme } from '../../services/theme.mts';

/** The generated CSS files of a theme package, relative to its folder. */
export const THEME_CSS = 'css/theme.css';
export const THEME_KIT = 'css/kit.css';
export const THEME_TAILWIND = 'css/tailwind.css';

/** The files that `lw theme build` writes for `theme`, by path relative to the package folder. */
export function themeFiles(theme: Theme): Array<{ path: string; text: string }> {
  const { css, kit, tailwind } = themeCss(theme);
  return [
    { path: THEME_CSS, text: css },
    { path: THEME_KIT, text: kit },
    { path: THEME_TAILWIND, text: tailwind },
  ];
}

function entryOf(pkg: { exports?: unknown; main?: unknown }): string | undefined {
  const root = typeof pkg.exports === 'object' && pkg.exports !== null ? (pkg.exports as Record<string, unknown>)['.'] : pkg.exports;
  if (typeof root === 'string') return root;
  if (typeof root === 'object' && root !== null) {
    const conditions = root as Record<string, unknown>;
    const target = conditions.import ?? conditions.default;
    if (typeof target === 'string') return target;
  }
  return typeof pkg.main === 'string' ? pkg.main : undefined;
}

/**
 * Imports the theme package in `dir` and returns the theme it exports: the default export, or the
 * one named export that is a theme. Throws LaunchwrightError `ui.theme.package` otherwise.
 */
export async function loadThemePackage(dir: string): Promise<Theme> {
  const root = resolve(dir);
  const pkgPath = join(root, 'package.json');
  let pkg: { name?: string; exports?: unknown; main?: unknown };
  try {
    pkg = JSON.parse(await readFile(pkgPath, 'utf8')) as typeof pkg;
  } catch (cause) {
    throw new LaunchwrightError('ui.theme.package', `cannot read ${pkgPath}`, { cause, context: { dir: root } });
  }
  const entry = entryOf(pkg);
  if (entry === undefined) throw new LaunchwrightError('ui.theme.package', `${pkgPath} has no "exports" "." entry`, { context: { dir: root } });
  const mod = (await import(pathToFileURL(join(root, entry)).href)) as Record<string, unknown>;
  if (isTheme(mod.default)) return mod.default;
  const themes = Object.values(mod).filter(isTheme);
  const [only] = themes;
  if (themes.length === 1 && only !== undefined) return only;
  throw new LaunchwrightError(
    'ui.theme.package',
    `${join(root, entry)} must export one theme from defineTheme() (as the default export, or as its only theme); it exports ${themes.length}`,
    { context: { dir: root, entry } },
  );
}

/** The result of a write or a check: the paths written, and the paths that differ (with the reason). */
export interface SyncResult {
  written: string[];
  stale: Array<{ path: string; reason: string }>;
}

/** The settings of a theme package that its theme object does not hold. */
export const THEME_JSON = 'theme.json';

/** The `aliases` of the `theme.json` in `dir`. A package without the file has none. */
async function readAliases(dir: string): Promise<ThemeAliases> {
  const path = join(dir, THEME_JSON);
  if (!existsSync(path)) return {};
  let settings: unknown;
  try {
    settings = JSON.parse(await readFile(path, 'utf8'));
  } catch (cause) {
    throw new LaunchwrightError('ui.theme.package', `cannot read ${path}`, { cause, context: { dir } });
  }
  const aliases = typeof settings === 'object' && settings !== null ? ((settings as { aliases?: unknown }).aliases ?? {}) : null;
  if (typeof aliases !== 'object' || aliases === null || Array.isArray(aliases)) {
    throw new LaunchwrightError('ui.theme.package', `${path} must hold an object whose "aliases" maps a product variable to a kit variable`, { context: { dir } });
  }
  return aliases as ThemeAliases;
}

/** Writes the CSS of `theme`, with the aliases of its `theme.json`, into `dir`, or with `check` lists the files that differ from a fresh build. */
export async function syncThemeFiles(dir: string, theme: Theme, opts: { check?: boolean } = {}): Promise<SyncResult> {
  const result: SyncResult = { written: [], stale: [] };
  const aliases = { ...theme.aliases, ...(await readAliases(dir)) };
  for (const file of themeFiles({ ...theme, aliases })) {
    const path = join(dir, file.path);
    if (opts.check) {
      const current = existsSync(path) ? await readFile(path, 'utf8') : null;
      if (current !== file.text) result.stale.push({ path: file.path, reason: current === null ? 'missing' : 'differs' });
      continue;
    }
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, file.text);
    result.written.push(file.path);
  }
  return result;
}
