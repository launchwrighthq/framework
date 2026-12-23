/**
 * The TypeScript projects of the repository: the `references` of the root tsconfig.json, and the
 * files that a type check of one project reads.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

interface Tsconfig {
  include?: string[];
  references?: { path: string }[];
}

function tsconfig(root: string, dir: string): Tsconfig {
  const file = join(root, dir, 'tsconfig.json');
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as Tsconfig;
  } catch (cause) {
    throw new Error(`cannot read ${file}`, { cause });
  }
}

/** The folders of the projects that `dir` references, from the repository root, sorted. */
function references(root: string, dir: string): string[] {
  return (tsconfig(root, dir).references ?? []).map(({ path }) => join(dir, path).replace(/\/$/, '')).sort();
}

/** The folder of every project, sorted. */
export function projectDirs(root: string): string[] {
  return references(root, '');
}

/** `dir` and every project it references, directly or through another, each after its own references. */
export function buildOrder(root: string, dir: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const visit = (project: string): void => {
    if (seen.has(project)) return;
    seen.add(project);
    for (const reference of references(root, project)) visit(reference);
    out.push(project);
  };
  visit(dir);
  return out;
}

/** The direct references of `dir` that no other direct reference reaches. A step waits for these only. */
export function nearestReferences(root: string, dir: string): string[] {
  const direct = references(root, dir);
  const reached = new Set(direct.flatMap((reference) => buildOrder(root, reference).slice(0, -1)));
  return direct.filter((reference) => !reached.has(reference));
}

/** The short name of a package folder: `modules/db/ts` gives `db`, `themes/default` gives `theme-default`. */
export function labelOf(dir: string): string {
  return dir.replace(/^modules\/([^/]+)\/ts$/, '$1').replace(/^themes\//, 'theme-');
}

/** The globs of the files in `include` of `dir`, from the repository root. `src/**\/*.mts` gives the folder `src/`, so a JSON file that a source imports counts too. */
function included(root: string, dir: string): string[] {
  return (tsconfig(root, dir).include ?? []).map((glob) => join(dir, glob.replace(/\/[^/]*\*.*$/, '/**')));
}

/**
 * The globs of the files that the type check of `dir` reads. A project reads the declarations of
 * its references, which come from the files outside `tests/`, so an edit of a test changes the
 * inputs of one project. `typecheck.mts` compares the files that tsc read with this list.
 */
export function typecheckInputs(root: string, dir: string): string[] {
  const references = buildOrder(root, dir).slice(0, -1);
  const others = references.flatMap((reference) => [
    ...included(root, reference).filter((glob) => !glob.startsWith(`${reference}/tests/`)),
    `${reference}/package.json`,
    `${reference}/tsconfig.json`,
  ]);
  const globs = [`${dir}/**`, ...included(root, dir), ...others, 'tsconfig.base.json', 'pnpm-lock.yaml', 'tools/repo/build-record.mts', 'tools/repo/projects.mts', 'tools/repo/typecheck.mts'];
  return [...new Set(globs)].filter((glob) => glob === `${dir}/**` || !glob.startsWith(`${dir}/`));
}
