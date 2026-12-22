// The files, folders and symbolic links of a commit, as a Docker build finds the source of a COPY in them.
import { posix } from 'node:path';
import { copyPattern } from '@launchwrighthq/kernel';
import type { CommitTree } from './commit-tree.mts';

/** The most links that one path can go through. Linux refuses a longer chain with `ELOOP`. */
const MAX_LINKS = 40;
const GLOB = /[*?[\\]/;

export interface CommitPaths {
  files: ReadonlyMap<string, string>;
  folders: ReadonlySet<string>;
  /** Each symbolic link and its target text. */
  links: ReadonlyMap<string, string>;
}

/** What a path of the commit stands for. */
export interface ReachedPath {
  path: string;
  /** The links that the path goes through, in order. */
  links: string[];
  /** The file or folder at the end of the links, '' for the repository root. Absent when the commit has none. */
  target?: string;
  /** True when a link points outside the repository. */
  outside: boolean;
}

export async function commitPaths(tree: CommitTree): Promise<CommitPaths> {
  const folders = new Set<string>();
  for (const path of tree.files.keys()) {
    for (let folder = posix.dirname(path); folder !== '.' && !folders.has(folder); folder = posix.dirname(folder)) folders.add(folder);
  }
  const links = new Map<string, string>();
  for (const path of tree.links ?? []) links.set(path, await tree.read(path));
  return { files: tree.files, folders, links };
}

/** Follows each link in `path`: a link to a file, a link to a folder in the middle of the path, and a chain of links. */
export function reachPath(commit: CommitPaths, path: string): ReachedPath {
  const links: string[] = [];
  const at: string[] = [];
  const pending = path.split('/');
  for (let segment = pending.shift(); segment !== undefined; segment = pending.shift()) {
    if (segment === '' || segment === '.') continue;
    if (segment === '..') {
      if (at.pop() === undefined) return { path, links, outside: true };
      continue;
    }
    at.push(segment);
    const link = at.join('/');
    const target = commit.links.get(link);
    if (target === undefined) continue;
    if (links.length === MAX_LINKS) return { path, links: [...new Set(links)], outside: false };
    links.push(link);
    if (posix.isAbsolute(target)) return { path, links, outside: true };
    at.pop();
    pending.unshift(...target.split('/'));
  }
  const end = at.join('/');
  const found = end === '' || commit.files.has(end) || commit.folders.has(end);
  return { path, links: [...new Set(links)], outside: false, ...(found ? { target: end } : {}) };
}

/** The shortest files and folders under folder `base` that `glob` matches. A matched folder stands for all its files. */
function matchedUnder(commit: CommitPaths, base: string, glob: string): string[] | undefined {
  const pattern = copyPattern(glob);
  if (pattern === undefined) return undefined;
  const prefix = base === '' ? '' : `${base}/`;
  const out = new Set<string>();
  for (const path of commit.files.keys()) {
    if (!path.startsWith(prefix)) continue;
    const segments = path.slice(prefix.length).split('/');
    const found = segments.map((_, i) => segments.slice(0, i + 1).join('/')).find((start) => pattern.test(start));
    if (found !== undefined) out.add(found);
  }
  return [...out];
}

/**
 * What `source`, a plain path or a glob from the repository root, matches. A source with no match
 * gives an empty list, or its links when they end at no file. Undefined for a wrong glob. The walk
 * of a glob starts at the end of the links before its first pattern, and enters no other link.
 */
export function matchPaths(commit: CommitPaths, source: string): ReachedPath[] | undefined {
  const plain = reachPath(commit, source);
  if (!GLOB.test(source)) return plain.target !== undefined || plain.links.length > 0 ? [plain] : [];
  // A path with a bracket in its name can stand in a COPY as it is.
  const literal = plain.target === undefined ? [] : [plain];
  const segments = source.split('/');
  const first = segments.findIndex((segment) => GLOB.test(segment));
  const base = reachPath(commit, segments.slice(0, first).join('/'));
  const names = matchedUnder(commit, base.target ?? '', segments.slice(first).join('/'));
  if (names === undefined) return undefined;
  if (base.target === undefined) return base.links.length > 0 ? [base] : literal;
  const found = names.map((name) => {
    const end = reachPath(commit, posix.join(base.target ?? '', name));
    return { ...end, path: posix.join(base.path, name), links: [...new Set([...base.links, ...end.links])] };
  });
  return [...literal, ...found];
}
