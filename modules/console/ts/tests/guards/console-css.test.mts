// Each console module imports the CSS file of every part whose class it names, and each file is current.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { APP_CSS_PARTS, CONSOLE_CSS_PARTS } from '../../src/react/services/css.mts';
import { syncConsoleCss } from '../../src/react/services/css/sync.mts';

const SRC = fileURLToPath(new URL('../../src', import.meta.url));
const FOLDERS = ['react/services', 'console/shared', 'console/platform'];
const CLASS = /\.(lw-console(?:-[a-z0-9]+)+)/g;

/** The classes on the element that each selector of `css` styles: its last compound. */
function subjects(css: string): string[] {
  const selectors = [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{/g)].map((m) => (m[1] ?? '').trim());
  return selectors
    .filter((selector) => !selector.startsWith('@'))
    .flatMap((selector) => selector.split(/,(?![^(]*\))/))
    .flatMap((one) => [...(one.trim().split(/[\s>+~]+(?![^([]*[)\]])/).at(-1) ?? '').matchAll(CLASS)].map((m) => m[1] ?? ''));
}

/** The part that owns each class: the first one that styles it, else the first one that names it. */
function owners(): Map<string, string> {
  const owner = new Map<string, string>();
  const own = (name: string, part: string): void => void (owner.has(name) || owner.set(name, part));
  for (const part of CONSOLE_CSS_PARTS) for (const name of subjects(part.css)) own(name, part.name);
  const inApp = (part: { name: string }): boolean => APP_CSS_PARTS.includes(part.name);
  const named = [...CONSOLE_CSS_PARTS.filter((part) => !inApp(part)), ...CONSOLE_CSS_PARTS.filter(inApp)];
  for (const part of named) for (const [, name = ''] of part.css.matchAll(CLASS)) own(name, part.name);
  return owner;
}

const importedParts = (source: string): string[] => [...source.matchAll(/^import '[./a-z-]*css\/([a-z-]+)\.css';$/gm)].map((m) => m[1] ?? '');

describe('the console CSS files', () => {
  it('match the parts they come from; pnpm --filter @launchwrighthq/console console-css writes them', () => {
    expect(syncConsoleCss(CONSOLE_CSS_PARTS, { check: true })).toEqual([]);
  });

  it('are imported by ConsoleApp for the parts that every page may use', () => {
    expect(importedParts(readFileSync(join(SRC, 'react/services/app.tsx'), 'utf8'))).toEqual(APP_CSS_PARTS);
  });

  it('are imported by each module that names a class of another part', () => {
    const owner = owners();
    const missing = FOLDERS.flatMap((folder) =>
      readdirSync(join(SRC, folder))
        .filter((file) => file.endsWith('.tsx'))
        .flatMap((file) => {
          const source = readFileSync(join(SRC, folder, file), 'utf8');
          const code = source.replace(/^\s*(\/\/|\*|\/\*).*$/gm, '');
          const used = [...code.matchAll(/lw-console(?:-[a-z0-9]+)+/g)].map((m) => owner.get(m[0]) ?? '');
          const imported = importedParts(source);
          return [...new Set(used)].filter((part) => part !== '' && !APP_CSS_PARTS.includes(part) && !imported.includes(part)).map((part) => `${folder}/${file}: ${part}`);
        }),
    );
    expect(missing).toEqual([]);
  });
});
