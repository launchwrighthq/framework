import { describe, expect, it } from 'vitest';
import { CONSOLE_LAYER, KIT_LAYER, layeredCss, LAYER_ORDER } from '../../../src/index.mts';
import { defineTheme, themeCss } from '../../../src/services/theme-entry.mts';

// The two top-level statements of the generated CSS of Tailwind 4: its order, then its rules.
const TAILWIND = '@layer theme, base, components, utilities;\n@layer base { button { padding: 0; } }\n@layer utilities { .p-4 { padding: 1rem; } }\n';

/** The layers of `css` from weakest to strongest: each name in the order of its first use, sublayers under their parent. */
function layerOrder(css: string): string[] {
  const seen: string[] = [];
  for (const [, names = ''] of css.matchAll(/@layer ([^;{]+)[;{]/g)) {
    for (const name of names.split(',').map((n) => n.trim())) {
      const parts = name.split('.');
      parts.forEach((_, i) => {
        const layer = parts.slice(0, i + 1).join('.');
        if (!seen.includes(layer)) seen.push(layer);
      });
    }
  }
  const tops = seen.filter((name) => !name.includes('.'));
  return tops.flatMap((top) => [...seen.filter((name) => name.startsWith(`${top}.`)), top]);
}

describe('the cascade layers', () => {
  const theme = themeCss(defineTheme({ name: 'acme', seed: '#3b5bdb', variant: 'TonalSpot' }));
  const kit = layeredCss(KIT_LAYER, '.lw-button { padding: 8px; }\n');
  const app = layeredCss(CONSOLE_LAYER, '.lw-console-grid { padding: 0; }\n');
  const expected = ['theme', 'base', KIT_LAYER, CONSOLE_LAYER, 'components', 'utilities'];

  it('puts the kit and the console after base and before utilities, in each load order', () => {
    const files = { theme: theme.css, tailwindMap: theme.tailwind, kit, app, tailwind: TAILWIND };
    const orders = [
      [files.theme, files.tailwind, files.kit, files.app],
      [files.tailwind, files.tailwindMap, files.theme, files.app, files.kit],
      [files.app, files.kit, files.tailwind, files.theme],
    ];
    expect(orders.map((order) => layerOrder(order.join('\n')))).toEqual(orders.map(() => expected));
  });

  it('opens each generated file with the order statement, before any layer block', () => {
    for (const css of [theme.css, theme.kit, theme.tailwind, kit, app]) {
      expect(css).toContain(LAYER_ORDER);
      expect(css.indexOf('@layer')).toBe(css.indexOf(LAYER_ORDER));
    }
  });

  it('closes the layer block after the rules', () => {
    expect(kit).toBe(`${LAYER_ORDER}\n@layer components.lw-kit {\n.lw-button { padding: 8px; }\n}\n`);
  });
});
