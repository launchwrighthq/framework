// Page discovery. The `pageDiscovery()` Vite plugin of
// `@launchwrighthq/console/vite` reads the facts of each `*.page.tsx` file of the web app and
// imports the file by route, and `discoveredPages` turns the files into page entries. A new page
// file needs no catalogue line.
import type { ConsolePageModule, PageEntry } from './page.mts';

export { lazyPage } from './page-load.mts';

/** A page file: its path from the app root, and its module. */
export type PageFile = readonly [file: string, module: unknown];

function isComponent(value: unknown): boolean {
  return typeof value === 'function' || (typeof value === 'object' && value !== null && '$$typeof' in value);
}

/** The page module of a file. Throws with the file name when `meta` or the default export is missing. */
export function pageModuleOf(file: string, module: unknown): ConsolePageModule {
  const m = module as { meta?: { path?: unknown }; default?: unknown } | null;
  if (m === null || typeof m !== 'object' || typeof m.meta !== 'object' || m.meta === null || typeof m.meta.path !== 'string') {
    throw new Error(`Console page file ${file} has no "export const meta = consolePage(...)".`);
  }
  if (!isComponent(m.default)) throw new Error(`Console page file ${file} has no default export component.`);
  return m as ConsolePageModule;
}

/**
 * The entries of the discovered page files, in file order. Throws when two files declare one
 * path. `ConsoleApp` applies the section tabs and the optional tab segments to every page, so a
 * section can hold discovered and listed pages.
 */
export function discoveredPages(files: readonly PageFile[]): PageEntry[] {
  const byPath = new Map<string, string>();
  return [...files]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([file, module]): PageEntry => {
      const page = pageModuleOf(file, module);
      const other = byPath.get(page.meta.path);
      if (other !== undefined) throw new Error(`Console page path ${page.meta.path} is declared by ${other} and by ${file}.`);
      byPath.set(page.meta.path, file);
      return { page };
    });
}
