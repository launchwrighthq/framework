import { mkdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';

/** Each file of the test project: its place in this folder, and its place in a copy. */
const FILES: Array<[string, string]> = [
  ['auth-schema.mts', 'auth-schema.mts'],
  ['project-files/schema/articles.mts', 'project/packages/db/src/schema/articles.mts'],
  ['project-files/extend/auth.mts', 'project/packages/db/src/extend/auth.mts'],
];

/**
 * Writes the test project into `dir`, so that `lw db` can write into it, and gives the project
 * folder. The module schema sits beside the project. A relative import of a copied file points at
 * the copy; any other relative import becomes an absolute path, so the copy works outside the repo.
 */
export async function writeProject(dir: string): Promise<string> {
  const copies = new Map(FILES.map(([from, to]) => [resolve(import.meta.dirname, from), join(dir, to)]));
  for (const [from, to] of copies) {
    const text = (await readFile(from, 'utf8')).replace(/from '(\.{1,2}\/[^']+)'/g, (_match, spec: string) => {
      const target = resolve(dirname(from), spec);
      const copy = copies.get(target);
      if (copy === undefined) return `from '${target}'`;
      const rel = relative(dirname(to), copy);
      return `from '${rel.startsWith('.') ? rel : `./${rel}`}'`;
    });
    await mkdir(dirname(to), { recursive: true });
    await writeFile(to, text);
  }
  return join(dir, 'project');
}

/** Makes `@launchwrighthq/db` resolve in the project `cwd`, as in a project that installs the package. */
export async function linkPackage(cwd: string): Promise<void> {
  await mkdir(join(cwd, 'node_modules', '@launchwrighthq'), { recursive: true });
  await symlink(resolve(import.meta.dirname, '..', '..'), join(cwd, 'node_modules', '@launchwrighthq', 'db'), 'dir');
}
