import type { Plugin } from 'vite';
import { isBrowserEnvironment } from './output.mts';

/**
 * The oldest browsers a client build supports, for JS and for CSS.
 *
 * The floor tells the minifier what it may not use. Without it, the CSS minifier rewrites
 * `(min-width: 900px)` into range syntax (Chrome 104) and drops a `100vh` line written in front of
 * `100dvh` (Chrome 108). Safari 14.1 is the newest Safari that keeps `padding-inline` and `inset`
 * as written.
 */
export const BROWSER_FLOOR: readonly string[] = ['chrome87', 'edge87', 'firefox78', 'safari14.1'];

/**
 * Sets `build.target` and `build.cssTarget` of each browser environment to the floor. A target that
 * the config already names stays, so `vite build --target` and an explicit override still win.
 * Server environments keep their own target.
 */
export function browserFloor(targets: readonly string[] = BROWSER_FLOOR): Plugin {
  return {
    name: 'lw-build:browser-floor',
    configEnvironment(name, config) {
      if (!isBrowserEnvironment(name, config.consumer)) return;
      config.build ??= {};
      config.build.target ??= [...targets];
      config.build.cssTarget ??= [...targets];
    },
  };
}
