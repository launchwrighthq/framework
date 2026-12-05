// Finds a source file outside `lab/` that imports a file inside it. An experiment may import the
// product, but the product never depends on an experiment.
import { readFile } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import type { CheckFailure } from './check-types.mts';
import { LAB_DIR } from './folder.mts';
import { walkFiles } from './walk.mts';

const SOURCE = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;
const SKIP_DIRS = new Set(['node_modules', 'dist']);
/** The specifier of `from 'x'`, `import 'x'`, `import('x')` and `require('x')`. */
const SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)(['"])([^'"\n]+)\1/g;

function skipDir(rel: string): boolean {
  const name = rel.slice(rel.lastIndexOf('/') + 1);
  return rel === LAB_DIR || name.startsWith('.') || SKIP_DIRS.has(name);
}

/** The repository path that a relative or root-relative specifier names, or null for a package. */
function target(root: string, file: string, specifier: string): string | null {
  if (specifier.startsWith('.')) return relative(root, resolve(root, dirname(file), specifier)).split(sep).join('/');
  if (specifier.startsWith('/')) return relative(root, join(root, specifier)).split(sep).join('/');
  return null;
}

export async function labImportFailures(root: string): Promise<CheckFailure[]> {
  const out: CheckFailure[] = [];
  for (const file of (await walkFiles(root, skipDir)).filter((f) => SOURCE.test(f))) {
    const text = await readFile(join(root, file), 'utf8');
    for (const match of text.matchAll(SPECIFIER)) {
      const specifier = match[2] as string;
      const path = target(root, file, specifier);
      if (path === null || (path !== LAB_DIR && !path.startsWith(`${LAB_DIR}/`))) continue;
      out.push({
        slug: path.split('/')[1] ?? '',
        message: `${file} imports ${specifier}, a file inside lab/`,
        fix: 'Move the shared code into the product and import it from there. Nothing outside lab/ imports an experiment.',
      });
    }
  }
  return out;
}
