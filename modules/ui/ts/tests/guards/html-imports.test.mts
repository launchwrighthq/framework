// `@launchwrighthq/ui/html` runs on a page with no UI library. No file that its entry loads imports
// React, Solid, their icon packages or the kernel. The guard follows each import of the source.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = fileURLToPath(new URL('../../src', import.meta.url));
/** The one package that places a floating panel. */
const ALLOWED = ['@floating-ui/dom'];
const FROM = /^(?:import|export)\s+(?!type\b)(?:[^'"]*?\bfrom\s+)?['"]([^'"]+)['"]/gm;

/** The files that `entry` loads at run time, and the packages that they import. */
function loaded(entry: string): { files: string[]; packages: string[] } {
  const files = [entry];
  const packages = new Set<string>();
  for (const file of files) {
    for (const [, specifier = ''] of readFileSync(file, 'utf8').matchAll(FROM)) {
      if (!specifier.startsWith('.')) packages.add(specifier);
      else if (!files.includes(join(dirname(file), specifier))) files.push(join(dirname(file), specifier));
    }
  }
  return { files: files.map((file) => file.slice(SRC.length + 1)), packages: [...packages].sort() };
}

describe('the imports of the HTML binding', () => {
  it('finds the UI library of the React kit', () => {
    expect(loaded(join(SRC, 'react', 'index.mts')).packages).toContain('react');
  });

  it('loads the shared machines and no UI library, no kernel and no file of a kit', () => {
    const { files, packages } = loaded(join(SRC, 'html', 'index.mts'));
    expect(packages).toEqual(ALLOWED);
    expect(files).toEqual(expect.arrayContaining(['services/machines/menu.mts', 'services/machines/date-range.mts', 'services/machines/toaster.mts']));
    expect(files.filter((file) => /^(?:react|solid)\/|\.(?:tsx|css)$/.test(file))).toEqual([]);
  });
});
