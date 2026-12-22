import { fileURLToPath } from 'node:url';
import { tmpDir } from '@launchwrighthq/kernel/testing';
import { build, type Plugin } from 'vite';
import { describe, expect, it } from 'vitest';
import { COMPONENTS, KIT_CSS, KIT_LAYER, layeredCss } from '../../../src/index.mts';
import { defineTheme, themeCss } from '../../../src/services/theme-entry.mts';
import { KIT_CSS_PARTS } from '../../../src/services/kit-css.mts';
import { kitCssFile } from '../../../src/services/kit-css/shared.mts';
import kitPlugins from '../../vitest.plugins.mts';

const REDUCED = '@media (prefers-reduced-motion: reduce) {';

/** The kit components that the classes of `css` name: the block of each `.lw-<block>__part--modifier`. */
function blocksOf(css: string): Set<string> {
  const rules = css.replace(/\/\*[\s\S]*?\*\//g, '');
  return new Set([...rules.matchAll(/\.lw-([a-z]+(?:-[a-z0-9]+)*)/g)].map((m) => m[1] ?? ''));
}

describe('KIT_CSS_PARTS', () => {
  it('joins every part, in order, into the text of KIT_CSS', () => {
    const joined = KIT_CSS_PARTS.map((part) => part.css).join('\n');
    expect(KIT_CSS.endsWith(joined)).toBe(true);
    expect(KIT_CSS.slice(0, -joined.length)).toMatch(/^\/\* [^\n]* \*\/\n$/);
  });

  it('gives every kit component to exactly one part', () => {
    const owned = KIT_CSS_PARTS.flatMap((part) => part.components);
    expect([...owned].sort()).toEqual([...COMPONENTS].sort());
  });

  it('names only the classes of its own components and its declared contexts in each part', () => {
    const foreign = KIT_CSS_PARTS.flatMap((part) => {
      const allowed = new Set<string>([...part.components, ...part.contexts]);
      return [...blocksOf(part.css)].filter((block) => !allowed.has(block)).map((block) => `${part.name}: lw-${block}`);
    });
    expect(foreign).toEqual([]);
  });

  it('keeps every dialog rule out of the part of the button', () => {
    const button = KIT_CSS_PARTS.find((part) => part.components.includes('button'));
    expect(button?.css).toContain('.lw-button {');
    expect(button?.css).not.toContain('lw-dialog');
  });

  it('puts the rules of each part file in the kit layer, under a generated header', () => {
    for (const part of KIT_CSS_PARTS) {
      const [header, ...body] = kitCssFile(part).split('\n');
      expect(header).toMatch(/^\/\* GENERATED .* Do not edit\. \*\/$/);
      expect(body.join('\n')).toBe(layeredCss(KIT_LAYER, part.css));
    }
  });

  it('ends each part that moves with its reduced-motion block, so the block wins at equal specificity', () => {
    const moving = KIT_CSS_PARTS.filter((part) => /transition: (?!none)|animation: lw-/.test(part.css));
    expect(moving.length).toBeGreaterThan(0);
    const late = moving.filter((part) => {
      const block = part.css.slice(part.css.lastIndexOf(REDUCED));
      return !block.startsWith(REDUCED) || block.indexOf('\n}\n') !== block.length - 3;
    });
    expect(late.map((part) => part.name)).toEqual([]);
  });
});

describe('the Solid kit in a bundle', () => {
  it('ships the theme variables, the CSS of the button module and no dialog rule for a page with one Button', async () => {
    // The kit modules are free of side effects except their CSS imports (`sideEffects` of the
    // package), so the bundler drops the overlays module and its CSS.
    const kit = fileURLToPath(new URL('../../../src/solid/index.mts', import.meta.url));
    const theme = themeCss(defineTheme({ name: 'acme', seed: '#3b5bdb', variant: 'TonalSpot' })).css;
    const page: Plugin = {
      name: 'button-page',
      resolveId: (id) => (id === 'button-page' ? '\0button-page' : id === 'theme.css' ? '\0theme.css' : null),
      load: (id) => (id === '\0theme.css' ? theme : id === '\0button-page' ? `import 'theme.css';\nimport { Button } from ${JSON.stringify(kit)};\ndocument.body.append(Button({ children: 'Save' }));\n` : null),
    };
    const root = await tmpDir();
    const result = await build({
      root,
      envDir: root,
      configFile: false,
      logLevel: 'silent',
      plugins: [...(kitPlugins('dom').plugins ?? []), page],
      build: { write: false, minify: false, cssMinify: false, rollupOptions: { input: 'button-page' } },
    });
    const outputs = (Array.isArray(result) ? result : [result]).flatMap((r) => ('output' in r ? r.output : []));
    const css = outputs
      .filter((o) => o.type === 'asset' && o.fileName.endsWith('.css'))
      .map((o) => (o.type === 'asset' ? String(o.source) : ''))
      .join('\n');
    expect(css).toContain('.lw-button {');
    expect(css).toContain('--lw-color-primary:');
    expect(css).toContain('@layer components.lw-kit');
    expect(css).not.toContain('lw-dialog');
  });
});
