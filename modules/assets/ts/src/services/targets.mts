// Where a set may write: a plain repository path in a folder of the set, with no symlink between
// the set folder and the file.
import { lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { Skipped } from './discover.mts';
import type { LockedFile } from './lockfile.mts';
import { globMatcher, plainPathProblem } from './paths.mts';

/** The set folder of `path`, or the reason why `path` is no path of a set with the folder globs `globs`. */
export function setFolderOf(path: string, globs: readonly string[]): { folder: string } | { problem: string } {
  const plain = plainPathProblem(path);
  if (plain !== undefined) return { problem: `the path ${plain}` };
  for (const glob of globs) {
    const match = globMatcher(glob).exec(path);
    if (match !== null) return { folder: match[1] as string };
  }
  return { problem: `the path lies outside the set paths ${globs.join(', ')}` };
}

/** The files of a locked set that lie in a folder of `globs`, each with its folder, and a refusal for every other file. */
export function lockedMembers(files: readonly LockedFile[], globs: readonly string[]): { members: Array<{ file: LockedFile; folder: string }>; refused: Skipped[] } {
  const members: Array<{ file: LockedFile; folder: string }> = [];
  const refused: Skipped[] = [];
  for (const file of files) {
    const place = setFolderOf(file.path, globs);
    if ('folder' in place) members.push({ file, folder: place.folder });
    else refused.push({ path: file.path, reason: `assets.lock holds a path that no set file may have: ${place.problem}` });
  }
  return { members, refused };
}

async function segmentKind(abs: string): Promise<'symlink' | 'other' | 'missing'> {
  try {
    return (await lstat(abs)).isSymbolicLink() ? 'symlink' : 'other';
  } catch (cause) {
    const code = (cause as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return 'missing';
    throw new LaunchwrightError('assets.read', `cannot read ${abs}`, { cause, context: { path: abs } });
  }
}

/**
 * The first segment of `path` below the set folder `folder` that exists as a symlink, as a
 * repository path, or undefined. With `lastMayLink`, the last segment may be a symlink: a pull
 * replaces it and writes nothing through it.
 */
export async function symlinkOnPath(repo: string, folder: string, path: string, opts: { lastMayLink: boolean }): Promise<string | undefined> {
  const parts = path.slice(folder.length + 1).split('/');
  let at = folder;
  for (const [index, part] of parts.entries()) {
    at = `${at}/${part}`;
    if (index === parts.length - 1 && opts.lastMayLink) return undefined;
    const kind = await segmentKind(join(repo, at));
    if (kind === 'missing') return undefined;
    if (kind === 'symlink') return at;
  }
  return undefined;
}

/** The report reason of a write that `symlinkOnPath` refuses. */
export function symlinkReason(link: string): string {
  return `${link} is a symlink, and a pull writes through no symlink`;
}
