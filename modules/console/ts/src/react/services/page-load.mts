// A page that loads by route. Its facts (path, permission, title, sidebar entry) are in the main
// bundle, and its component is in a chunk of its own that the route loads.
import { type ComponentType, lazy } from 'react';
import { ConsoleKitError } from './kit-error.mts';
import type { ConsolePageMeta, ConsolePageModule, PageEntry } from './page.mts';

/** Loads the module of a page file: `() => import('./notes.page.tsx')`. */
export type PageLoad = () => Promise<{ readonly default: ComponentType }>;

/** The page of `meta` whose component loads with `load` the first time its route opens. */
/* @__NO_SIDE_EFFECTS__ */
export function lazyPage(meta: ConsolePageMeta, load: PageLoad): ConsolePageModule {
  return { meta, default: lazy(load) };
}

/** The component of a page whose chunk the build left out. The crash screen of the shell shows its message. */
function leftOutPage(module: string, path: string): ComponentType {
  return function LeftOutPage() {
    throw new ConsoleKitError(
      'console.page.left_out',
      `This console build has no page ${path}: the project config does not enable the module "${module}". Add it to "modules" in launchwright.config.ts, or to the "modules" option of pageDiscovery(), and build again.`,
      { module, path },
    );
  };
}

/**
 * The entry of a page that a module gives, shown when the server lists `module`. Write `module` as
 * a string and `load` as `() => import('<page file>')` at the call: `pageDiscovery()` reads the
 * call, and it puts null in place of `load` when the project does not enable the module.
 */
/* @__NO_SIDE_EFFECTS__ */
export function modulePage(module: string, meta: ConsolePageMeta, load: PageLoad | null): PageEntry {
  return { module, page: load === null ? { meta, default: leftOutPage(module, meta.path) } : lazyPage(meta, load) };
}
