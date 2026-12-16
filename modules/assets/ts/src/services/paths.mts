// The path rules of a set: folder globs in the config, repository paths, and object keys.

const GLOB_CHARS = /[*?]/;
/** A glob segment: letters, digits, `.`, `_`, `-`, `=`, `+`, `@` and the wildcards `*` and `?`. */
const SEGMENT = /^[A-Za-z0-9_=+@*?-][A-Za-z0-9._=+@*?-]*$/;

/** Why `path` is not a plain repository path, or undefined. Each segment is a name that does not start with `.`. */
export function plainPathProblem(path: string): string | undefined {
  if (path === '') return 'is empty';
  if (path.includes('\\') || path.includes('\0')) return 'holds a backslash or a NUL byte';
  if (path.startsWith('/')) return 'is absolute';
  for (const part of path.split('/')) {
    if (part === '' || part === '.' || part === '..') return 'has an empty, "." or ".." segment';
    if (part.startsWith('.')) return `has the dot segment "${part}"`;
  }
  return undefined;
}

/** Why the set path `glob` is not a repository-relative folder glob, or undefined. */
export function setPathProblem(glob: string): string | undefined {
  const plain = plainPathProblem(glob);
  if (plain !== undefined) return `path "${glob}" ${plain}; a set path stays inside the repository`;
  const bad = glob.split('/').find((part) => !SEGMENT.test(part));
  if (bad !== undefined) return `path "${glob}" has the segment "${bad}"; use letters, digits, ".", "_", "-", "=", "+", "@", "*" and "?"`;
  return undefined;
}

/** The segments of `glob` before its first wildcard segment, joined by `/`. */
export function staticPart(glob: string): string {
  const parts = glob.split('/');
  const first = parts.findIndex((part) => GLOB_CHARS.test(part));
  return (first === -1 ? parts : parts.slice(0, first)).join('/');
}

function segmentPattern(part: string): string {
  return part.replace(/[.+^${}()|[\]\\]/g, '\\$&').replaceAll('*', '[^/]*').replaceAll('?', '[^/]');
}

/** Matches a repository path under a folder of `glob`: group 1 is the folder, group 2 the path in it. */
export function globMatcher(glob: string): RegExp {
  return new RegExp(`^(${glob.split('/').map(segmentPattern).join('/')})/(.+)$`);
}

/** True when the folder `folder` matches `glob` itself. */
export function folderMatches(glob: string, folder: string): boolean {
  return new RegExp(`^${glob.split('/').map(segmentPattern).join('/')}$`).test(folder);
}

/** The object key of repository path `path` under the store prefix. */
export function objectKey(prefix: string, path: string): string {
  return prefix === '' ? path : `${prefix}/${path}`;
}

/** The repository path of `key`, or undefined when the key lies outside the store prefix. */
export function pathOfKey(prefix: string, key: string): string | undefined {
  if (prefix === '') return key;
  return key.startsWith(`${prefix}/`) ? key.slice(prefix.length + 1) : undefined;
}
