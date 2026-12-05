// Resolves a Python import to project files. An absolute import searches the `src/` folder of
// each host; a relative one starts at the package of the importing file.
import { posix } from 'node:path';
import type { PyImport } from '../imports.mts';
import type { ProjectFiles } from './project-files.mts';

export type PyResolve = (from: string, imp: PyImport) => string[];

/** The file of a module path, as Python finds it: a package `__init__.py`, a `.py` file, or a namespace folder. */
function moduleFile(files: ProjectFiles, dirs: Set<string>, path: string): string | undefined {
  if (files.all.has(`${path}/__init__.py`)) return `${path}/__init__.py`;
  if (files.all.has(`${path}.py`)) return `${path}.py`;
  return dirs.has(path) ? path : undefined;
}

/** Every folder that holds a Python file. */
function pythonDirs(files: ProjectFiles): Set<string> {
  const out = new Set<string>();
  for (const file of files.py) {
    for (let dir = posix.dirname(file); dir !== '.' && !out.has(dir); dir = posix.dirname(dir)) out.add(dir);
  }
  return out;
}

export function pyResolver(files: ProjectFiles): PyResolve {
  const dirs = pythonDirs(files);
  const roots = files.hosts.map((h) => `${h}/src`);
  const base = (from: string, imp: PyImport): string | undefined => {
    const tail = imp.module === '' ? '' : `/${imp.module.replaceAll('.', '/')}`;
    if (imp.level > 0) {
      let dir = posix.dirname(from);
      for (let i = 1; i < imp.level; i += 1) dir = posix.dirname(dir);
      return `${dir}${tail}`;
    }
    const top = imp.module.split('.')[0] as string;
    const root = roots.find((r) => moduleFile(files, dirs, `${r}/${top}`) !== undefined);
    return root === undefined ? undefined : `${root}${tail}`;
  };
  return (from, imp) => {
    const path = base(from, imp);
    if (path === undefined) return [];
    const out = new Set<string>();
    for (const name of imp.names) {
      const sub = name === '*' ? undefined : moduleFile(files, dirs, `${path}/${name}`);
      if (sub !== undefined) out.add(sub);
    }
    if (out.size < imp.names.length || imp.names.length === 0) {
      const own = moduleFile(files, dirs, path);
      if (own !== undefined) out.add(own);
    }
    return [...out];
  };
}
