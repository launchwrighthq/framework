// The root export loads only the kernel and third-party packages. The
// walk follows every static import and export of each file that `src/index.mts` reaches, type
// imports included, so the type declarations of the root stay free of the store peers too.
import { readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const TS = join(import.meta.dirname, '..', '..');
const SPECIFIER = /(?:\bfrom\s+|\bimport\s+|\bimport\s*\(\s*)['"]([^'"]+)['"]/g;
const STORE_PEERS = /^(?:@launchwrighthq\/(?:db|cache|secrets)|drizzle-orm)(?:\/|$)/;

/** Every file that `entry` reaches through relative imports, and every package specifier it names, with the file that names it. */
function walk(entry: string): { files: string[]; packages: Array<{ file: string; specifier: string }> } {
  const files: string[] = [];
  const packages: Array<{ file: string; specifier: string }> = [];
  const queue = [join(TS, entry)];
  while (queue.length > 0) {
    const file = queue.shift() as string;
    if (files.includes(file)) continue;
    files.push(file);
    for (const match of readFileSync(file, 'utf8').matchAll(SPECIFIER)) {
      const specifier = match[1] as string;
      if (specifier.startsWith('.')) queue.push(join(dirname(file), specifier));
      else packages.push({ file: relative(TS, file), specifier });
    }
  }
  return { files: files.map((f) => relative(TS, f)), packages };
}

describe('the root export of @launchwrighthq/llm', () => {
  it('reaches no db, cache, secrets or drizzle-orm module from src/index.mts', () => {
    const { files, packages } = walk('src/index.mts');
    expect(files).toContain('src/services/manager.mts');
    expect(packages.filter((p) => STORE_PEERS.test(p.specifier))).toEqual([]);
  });

  it('finds the store peers that src/store/index.mts reaches', () => {
    const named = new Set(walk('src/store/index.mts').packages.map((p) => p.specifier.split('/').slice(0, p.specifier.startsWith('@') ? 2 : 1).join('/')));
    expect([...named].filter((s) => STORE_PEERS.test(s)).sort()).toEqual(['@launchwrighthq/cache', '@launchwrighthq/db', '@launchwrighthq/secrets', 'drizzle-orm']);
  });
});
