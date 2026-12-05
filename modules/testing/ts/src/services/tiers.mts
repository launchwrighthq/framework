import { existsSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';

/** The test tiers. The folder after `tests/` decides the tier of a file. */
export const TIERS = ['unit', 'contract', 'integration', 'guards', 'e2e', 'live'] as const;
export type Tier = (typeof TIERS)[number];

/** The tier of a test file: the path segment after the last `tests` segment, or null. */
export function tierOf(path: string): Tier | null {
  const segments = path.split(/[\\/]/);
  const at = segments.lastIndexOf('tests');
  if (at < 0) return null;
  const next = segments[at + 1];
  return (TIERS as readonly string[]).includes(next ?? '') ? (next as Tier) : null;
}

/** The nearest ancestor folder of `path` that holds `name`, or null. */
export function ancestorWith(path: string, name: string): string | null {
  let dir = resolve(path);
  for (;;) {
    if (existsSync(join(dir, name))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/**
 * The folder that holds the `fixtures/` of a test file: the nearest folder with `module.toml`,
 * else the project root (the nearest folder with `pnpm-workspace.yaml`), else the file's folder.
 */
export function moduleRootOf(testFile: string): string {
  const start = dirname(resolve(testFile));
  return ancestorWith(start, 'module.toml') ?? ancestorWith(start, 'pnpm-workspace.yaml') ?? start;
}

/** True when `path` is `dir` or lies inside it. */
export function isInside(path: string, dir: string): boolean {
  const p = resolve(path);
  const d = resolve(dir);
  return p === d || p.startsWith(d.endsWith(sep) ? d : d + sep);
}
