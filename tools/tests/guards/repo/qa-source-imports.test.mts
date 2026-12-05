// No file under tools/ imports a source path of the qa module. tools/ is a private package and the qa module is
// published, so tools/ reads the spec renderer through the package export
// `@launchwrighthq/qa-adapter/render`.
import { mkdir, writeFile } from 'node:fs/promises';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, posix, relative, resolve, sep } from 'node:path';
import { tmpDir } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { ROOT } from '../../../repo/framework-config.mts';

const QA_SRC = ['modules', 'qa', 'ts', 'src'];
// `.lw` is the ignored output folder: the release pack tests write packed copies there and delete
// them while this guard walks, and a packed copy is a build output, not a source file.
const SKIP = new Set(['node_modules', 'dist', '.lw']);
const SOURCE = /\.(?:mts|cts|ts|tsx|mjs|cjs|js)$/;
/** The specifier of a static import or export, a side-effect import and a dynamic import. */
const SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(?\s*)(['"])([^'"\n]+)\1/g;

/** Each `<file> -> <specifier>` under `<root>/tools` whose relative specifier resolves into the qa sources. */
function qaSourceImports(root: string): string[] {
  const qa = join(root, ...QA_SRC);
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP.has(entry.name)) walk(path);
        continue;
      }
      if (!SOURCE.test(entry.name)) continue;
      for (const match of readFileSync(path, 'utf8').matchAll(SPECIFIER)) {
        const specifier = match[2] as string;
        if (!specifier.startsWith('.')) continue;
        const target = resolve(dirname(path), specifier);
        if (target === qa || target.startsWith(qa + sep)) out.push(`${relative(root, path)} -> ${specifier}`);
      }
    }
  };
  walk(join(root, 'tools'));
  return out.sort();
}

describe('qaSourceImports', () => {
  it('finds no import of a qa source path under tools', () => {
    expect(qaSourceImports(ROOT)).toEqual([]);
  });

  it('reports a planted static and dynamic import of a qa source path', async () => {
    const root = await tmpDir();
    const page = posix.join('..', '..', ...QA_SRC, 'render', 'index.mts');
    const report = posix.join('..', '..', ...QA_SRC, 'services', 'report.mts');
    await mkdir(join(root, 'tools', 'docs'), { recursive: true });
    await writeFile(
      join(root, 'tools', 'docs', 'planted.mts'),
      [
        `import { render } from '${page}';`,
        "import { domainOf } from '@launchwrighthq/qa-adapter/render';",
        `export const load = () => import("${report}");`,
        '',
      ].join('\n'),
    );
    expect(qaSourceImports(root)).toEqual([`tools/docs/planted.mts -> ${page}`, `tools/docs/planted.mts -> ${report}`]);
  });

  it('skips the ignored output folder that the release pack tests write and delete', async () => {
    const root = await tmpDir();
    const packed = join(root, 'tools', '.lw', 'pack-fixtures-x', 'npm', 'qa', 'src');
    await mkdir(packed, { recursive: true });
    await writeFile(join(packed, 'index.mts'), `export * from '${posix.join('..', '..', '..', '..', '..', '..', ...QA_SRC, 'index.mts')}';\n`);
    expect(qaSourceImports(root)).toEqual([]);
  });
});
