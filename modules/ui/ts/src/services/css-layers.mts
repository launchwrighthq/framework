// The cascade layers of the generated CSS. The kit and the console sit inside the Tailwind layer
// `components`, so a page with Tailwind 4 has them after `base` and before `utilities`, in either
// load order. A layer name of their own would sort after `utilities` when Tailwind loads first.
// The CSS of a product that is in no layer wins over all of them.

export const KIT_LAYER = 'components.lw-kit';
/** The console rules come after the kit, because they adapt the kit controls. */
export const CONSOLE_LAYER = 'components.lw-console';

/** The order statement. Each generated CSS file starts with it, so the order holds whichever file loads first. */
export const LAYER_ORDER = `@layer theme, base, ${KIT_LAYER}, ${CONSOLE_LAYER}, utilities;`;

/** The rules `css`, which end in a newline, in the cascade layer `layer`, under the order statement. */
export function layeredCss(layer: string, css: string): string {
  return `${LAYER_ORDER}\n@layer ${layer} {\n${css}}\n`;
}
