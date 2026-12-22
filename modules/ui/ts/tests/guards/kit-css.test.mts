// Each kit module imports the CSS file of every part it renders, and each part file is current.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { KIT_CSS_PARTS } from '../../src/services/kit-css.mts';
import { syncKitCss } from '../../src/services/kit-css/sync.mts';

const SRC = fileURLToPath(new URL('../../src', import.meta.url));

/** The kit modules of `kit` with the components they render and the part files they import, in order. */
function kitModules(kit: 'solid' | 'react'): Array<{ file: string; rendered: Set<string>; imported: string[] }> {
  const dir = join(SRC, kit, 'services');
  return readdirSync(dir)
    .filter((file) => file.endsWith('.tsx'))
    .map((file) => {
      const source = readFileSync(join(dir, file), 'utf8');
      const rendered = new Set([...source.matchAll(/useKitClass\('([a-z-]+)'\)/g)].map((m) => m[1] ?? ''));
      const imported = [...source.matchAll(/^import '\.\.\/\.\.\/services\/kit-css\/([a-z-]+)\.css';$/gm)].map((m) => m[1] ?? '');
      return { file: `${kit}/services/${file}`, rendered, imported };
    });
}

describe('the kit CSS files', () => {
  it('match the parts they come from; pnpm --filter @launchwrighthq/ui kit-css writes them', () => {
    expect(syncKitCss({ check: true })).toEqual([]);
  });

  it('are imported by each kit module for every part it renders, in the order of KIT_CSS', () => {
    // The order puts the skeleton before the placeholders, whose sizes override its height.
    const wrong = (['solid', 'react'] as const).flatMap((kit) =>
      kitModules(kit)
        .map(({ file, rendered, imported }) => {
          const expected = KIT_CSS_PARTS.filter((part) => part.components.some((c) => rendered.has(c))).map((part) => part.name);
          return { file, expected, imported };
        })
        .filter(({ expected, imported }) => expected.join() !== imported.join()),
    );
    expect(wrong).toEqual([]);
  });
});
