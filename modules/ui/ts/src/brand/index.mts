// @launchwrighthq/ui/brand: the Node-only build side of themes. `lw theme new` and `lw theme build`
// use it. The brand files (wordmark, icons, og base) moved to the `brand` module
// (`@launchwrighthq/brand/build`); `lw theme brand` is an alias that calls it.
export { loadThemePackage, syncThemeFiles, THEME_CSS, THEME_KIT, THEME_TAILWIND, themeFiles } from './services/files.mts';
export type { SyncResult } from './services/files.mts';
export { themeSkeleton } from './services/skeleton.mts';
export type { ThemeSkeletonInput } from './services/skeleton.mts';
