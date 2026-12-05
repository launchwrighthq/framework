// The standalone QA library keeps the npm name @launchwrighthq/qa, and the framework module
// publishes as @launchwrighthq/qa-adapter. A framework app reaches the library only through the
// adapter, so no source file and no package.json of the repo names @launchwrighthq/qa. The
// adapter takes the library under the alias @launchwrighthq/qa-engine.
import { mkdir, writeFile } from 'node:fs/promises';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { tmpDir } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { ROOT } from '../../../repo/framework-config.mts';

// Built from parts, so the planted lines of this file do not match the scan of this file.
const LIBRARY = ['@launchwrighthq', 'qa'].join('/');
const ROOTS = ['cli', 'modules', 'playground', 'skeleton', 'themes', 'tools'];
const SKIP = new Set(['node_modules', 'dist', '.lw', '.claude', '.venv']);
const SOURCE = /\.(?:mts|cts|ts|tsx|mjs|cjs|js)$/;
/** The specifier of a static import or export, a side-effect import and a dynamic import. */
const SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(?\s*)(['"])(@launchwrighthq\/qa(?:\/[^'"\n]*)?)\1/g;

/** Each `<file> -> <name>` under `root` that imports or depends on the library package by its own name. */
function libraryNames(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP.has(entry.name)) walk(path);
        continue;
      }
      const text = SOURCE.test(entry.name) || entry.name === 'package.json' ? readFileSync(path, 'utf8') : '';
      for (const match of text.matchAll(SPECIFIER)) out.push(`${relative(root, path)} -> ${match[2]}`);
      if (entry.name !== 'package.json' || text === '') continue;
      const pkg = JSON.parse(text) as Record<string, Record<string, string> | undefined>;
      for (const field of ['dependencies', 'devDependencies', 'peerDependencies']) {
        if (pkg[field]?.['@launchwrighthq/qa'] !== undefined) out.push(`${relative(root, path)} -> ${field} @launchwrighthq/qa`);
      }
    }
  };
  for (const dir of ROOTS) if (readdirSync(root).includes(dir)) walk(join(root, dir));
  return out.sort();
}

describe('libraryNames', () => {
  it('finds no import of and no dependency on @launchwrighthq/qa in the repo', () => {
    expect(libraryNames(ROOT)).toEqual([]);
  });

  it('reports a planted import of the library and a planted dependency on it', async () => {
    const root = await tmpDir();
    await mkdir(join(root, 'playground', 'apps', 'api', 'src'), { recursive: true });
    await writeFile(
      join(root, 'playground', 'apps', 'api', 'src', 'main.mts'),
      [`import { qaProvider } from '${LIBRARY}';`, `import { defineWorld } from '${LIBRARY}/world';`, `import { qaRoutes } from '${LIBRARY}-adapter/routes';`, ''].join('\n'),
    );
    await writeFile(join(root, 'playground', 'package.json'), `${JSON.stringify({ dependencies: { [LIBRARY]: 'workspace:*' } })}\n`);
    expect(libraryNames(root)).toEqual([
      'playground/apps/api/src/main.mts -> @launchwrighthq/qa',
      'playground/apps/api/src/main.mts -> @launchwrighthq/qa/world',
      'playground/package.json -> dependencies @launchwrighthq/qa',
    ]);
  });
});
