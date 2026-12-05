// The harness items of module qa are a copy of the ones that the QA library ships.
// `lw harness sync` reads a module's own folder only, so the copy stays here, and this
// guard fails when it differs from the pinned library. A framework app imports the adapter, so the
// copy names `@launchwrighthq/qa-adapter` where the library names its own package. After a pin
// move, copy `harness.toml` and `harness/` from the library and rewrite those imports.
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const MODULE_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
/** The folder of the installed QA library: its `require` entry is `<package>/dist/index.cjs`. */
const LIBRARY_ROOT = dirname(dirname(createRequire(import.meta.url).resolve('@launchwrighthq/qa-engine')));

/** An import of the library package or a subpath of it, in quotes. */
const LIBRARY_IMPORT = /(['"])@launchwrighthq\/qa(?=['"/])/g;

/** Each file of `harness.toml` and `harness/` under `root`, as `path -> text`. */
function harnessFiles(root: string): Record<string, string> {
  const out: Record<string, string> = { 'harness.toml': readFileSync(join(root, 'harness.toml'), 'utf8') };
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else out[relative(root, path)] = readFileSync(path, 'utf8');
    }
  };
  walk(join(root, 'harness'));
  return out;
}

describe('qa harness items', () => {
  it('match the harness items of the pinned QA library file by file', () => {
    const library = Object.entries(harnessFiles(LIBRARY_ROOT)).map(([file, text]) => [file, text.replace(LIBRARY_IMPORT, '$1@launchwrighthq/qa-adapter')]);
    expect(harnessFiles(MODULE_ROOT)).toEqual(Object.fromEntries(library));
  });
});
