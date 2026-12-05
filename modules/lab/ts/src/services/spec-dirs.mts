import { join } from 'node:path';
import { pathKind, readTomlOrNull } from '@launchwrighthq/kernel/fs';
import { REL_PATH_RE } from './names.mts';

const DEFAULT_SPEC_DIRS = ['docs/specs/'];

/** The spec folders: `specs.dirs` of `.agents/harness.toml`, else `docs/specs/`. Each ends in `/`. */
export async function specDirs(root: string): Promise<string[]> {
  const toml = await readTomlOrNull(join(root, '.agents', 'harness.toml'));
  const specs = toml?.specs as { dirs?: unknown } | undefined;
  const dirs = Array.isArray(specs?.dirs) ? specs.dirs.filter((d): d is string => typeof d === 'string' && d !== '') : [];
  return (dirs.length > 0 ? dirs : DEFAULT_SPEC_DIRS).map((d) => (d.endsWith('/') ? d : `${d}/`));
}

/** Why `spec` is not a spec file of the project, or null when it is one. */
export async function specProblem(root: string, spec: string): Promise<string | null> {
  if (!REL_PATH_RE.test(spec)) return `spec ${spec} is not a repository path such as docs/specs/<file>.md`;
  const dirs = await specDirs(root);
  if (!dirs.some((d) => spec.startsWith(d))) return `spec ${spec} is not in a spec folder (${dirs.join(', ')})`;
  if ((await pathKind(join(root, spec))) !== 'file') return `spec ${spec} does not exist`;
  return null;
}
