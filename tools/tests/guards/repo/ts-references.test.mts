// tsc -b checks each package once against the declarations of its references. A workspace
// dependency without its reference loads that package from source again, and a reference without
// the dependency lets a package use types of a package that it does not list.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ROOT } from '../../../repo/framework-config.mts';

interface Manifest {
  name: string;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
}

/** The folders of the packages that `tsc -b` builds: the CLI, the themes and each module with a tsconfig. */
function packages(): string[] {
  const modules = readdirSync(join(ROOT, 'modules')).map((m) => `modules/${m}/ts`);
  const themes = readdirSync(join(ROOT, 'themes')).map((t) => `themes/${t}`);
  return ['cli', ...themes, ...modules].filter((dir) => existsSync(join(ROOT, dir, 'tsconfig.json'))).sort();
}

const readJson = <T,>(file: string): T => JSON.parse(readFileSync(join(ROOT, file), 'utf8')) as T;

describe('TS project references', () => {
  it('references from the root tsconfig every package with a tsconfig', () => {
    const root = readJson<{ references: Array<{ path: string }> }>('tsconfig.json');
    expect(root.references.map((r) => r.path.replace(/^\.\//, '')).sort()).toEqual(packages());
  });

  it('references from each package exactly the workspace packages that it lists', () => {
    const dirs = packages();
    const dirOf = new Map(dirs.map((dir) => [readJson<Manifest>(`${dir}/package.json`).name, dir]));
    const wrong: string[] = [];
    for (const dir of dirs) {
      const pkg = readJson<Manifest>(`${dir}/package.json`);
      const listed = [pkg.dependencies, pkg.devDependencies, pkg.peerDependencies].flatMap((deps) => Object.keys(deps ?? {}));
      const want = [...new Set(listed.flatMap((name) => (name !== pkg.name && dirOf.has(name) ? [relative(join(ROOT, dir), join(ROOT, dirOf.get(name) as string))] : [])))].sort();
      const got = (readJson<{ references?: Array<{ path: string }> }>(`${dir}/tsconfig.json`).references ?? []).map((r) => r.path).sort();
      if (JSON.stringify(got) !== JSON.stringify(want)) wrong.push(`${dir}/tsconfig.json references ${JSON.stringify(got)}, its package.json lists ${JSON.stringify(want)}`);
    }
    expect(wrong).toEqual([]);
  });
});
