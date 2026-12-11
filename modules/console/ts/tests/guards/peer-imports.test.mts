// An optional peer of console loads through the literal specifiers of `src/services/peer-imports.mjs`.
// A variable specifier skips the loader of a bundled app, which can then load a second copy of the
// peer whose tokens the app never bound.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = fileURLToPath(new URL('../../src/', import.meta.url));

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? sources(join(dir, e.name)) : /\.(mts|tsx|mjs)$/.test(e.name) ? [join(dir, e.name)] : []));
}

describe('the optional peers of console', () => {
  it('load with a literal specifier in every source file', () => {
    const variable = sources(SRC).filter((f) => /import\(\s*\/\*\s*@vite-ignore/.test(readFileSync(f, 'utf8')));
    expect(variable.map((f) => relative(SRC, f))).toEqual([]);
    expect(readFileSync(join(SRC, 'services', 'peer-imports.mjs'), 'utf8')).toMatch(/import\('@launchwrighthq\/[a-z-]+(\/[a-z-]+)?'\)/);
  });
});
