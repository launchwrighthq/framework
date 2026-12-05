import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';

export interface TestsBaseline {
  root: string;
  directTime: Set<string>;
}

const cache = new Map<string, TestsBaseline>();

/** The nearest folder at or above `from` that holds `tests-baseline.json`, else null. */
export function baselineRoot(from: string): string | null {
  let dir = resolve(from);
  for (;;) {
    if (existsSync(join(dir, 'tests-baseline.json'))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/** Reads `tests-baseline.json` above `from`. Gives null when no such file exists. */
export function loadBaseline(from: string): TestsBaseline | null {
  const root = baselineRoot(from);
  if (root === null) return null;
  const hit = cache.get(root);
  if (hit !== undefined) return hit;
  const raw = JSON.parse(readFileSync(join(root, 'tests-baseline.json'), 'utf8')) as {
    directTime?: string[];
  };
  const baseline: TestsBaseline = {
    root,
    directTime: new Set(raw.directTime ?? []),
  };
  cache.set(root, baseline);
  return baseline;
}

/** The path of `file` relative to the baseline root, with forward slashes. */
export function baselinePath(root: string, file: string): string {
  return relative(root, file).split(sep).join('/');
}
