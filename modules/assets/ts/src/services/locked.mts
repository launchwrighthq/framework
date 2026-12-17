// `lw assets lock` and `verify` of a locked set: hash the files on disk into `assets.lock`, and
// hash them again against it.
import { join } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { pathKind } from '@launchwrighthq/kernel/fs';
import { discoverSet } from './discover.mts';
import { fileDigest } from './hash.mts';
import type { LockedFile, LockedSet } from './lockfile.mts';
import { files, formatBytes, pathLine, type SetReport } from './report.mts';
import { lockedMembers } from './targets.mts';

/** The source of a set of this module in `assets.lock`. */
export function lockSource(store: string): string {
  return `assets:${store}`;
}

/** The locked entry of a set: every file of its folders with its size and SHA-256. A set with no file throws `assets.lock.empty`. */
export async function lockSet(repo: string, name: string, set: { paths: readonly string[]; store: string }, tracked: ReadonlySet<string>): Promise<{ locked: LockedSet; report: SetReport }> {
  const discovery = await discoverSet(repo, set.paths, tracked);
  const locked: LockedFile[] = [];
  for (const entry of discovery.entries) {
    if (entry.kind !== 'file') continue;
    const got = await fileDigest(entry.abs);
    locked.push({ path: entry.path, size: got.size, sha256: got.sha256 });
  }
  const lines = [
    ...discovery.entries.filter((e) => e.kind === 'symlink').map((e) => pathLine('skipped', e.path, 'a locked set holds files only, not symlinks')),
    ...discovery.skipped.map((s) => pathLine('skipped', s.path, s.reason)),
    ...discovery.refused.map((s) => pathLine('refused', s.path, s.reason)),
  ];
  if (locked.length === 0) {
    throw new LaunchwrightError('assets.lock.empty', `set ${name} has no files under ${set.paths.join(', ')}; a locked set needs at least one file`, { context: { set: name } });
  }
  const bytes = locked.reduce((n, f) => n + f.size, 0);
  const report = { set: name, lines, summary: `locked ${files(locked.length)} (${formatBytes(bytes)})`, moves: 0, bytes: 0, problems: discovery.refused.length };
  return { locked: { name, source: lockSource(set.store), files: locked }, report };
}

/** The SHA-256 of the local copy of a locked file, or undefined when there is none. */
export async function localSha(repo: string, file: LockedFile): Promise<string | undefined> {
  const abs = join(repo, file.path);
  return (await pathKind(abs)) === 'file' ? (await fileDigest(abs)).sha256 : undefined;
}

/**
 * `lw assets verify` of a locked set with the folder globs `paths`: each file that is missing,
 * differs from the lock or lies outside the set is a problem.
 */
export async function verifyLocked(repo: string, locked: LockedSet, paths: readonly string[]): Promise<SetReport> {
  const { members, refused } = lockedMembers(locked.files, paths);
  const lines = refused.map((r) => pathLine('refused', r.path, r.reason));
  for (const { file } of members) {
    const sha = await localSha(repo, file);
    if (sha === undefined) lines.push(pathLine('missing', file.path));
    else if (sha !== file.sha256) lines.push(pathLine('differs', file.path, `sha256 ${sha}, the lock pins ${file.sha256}`));
  }
  const ok = locked.files.length - lines.length;
  return { set: locked.name, lines, summary: `${ok} of ${files(locked.files.length)} match assets.lock`, moves: 0, bytes: 0, problems: lines.length };
}

/** The entry of `name` in the lock. None throws `assets.lock.missing`. */
export function lockedEntry(sets: readonly LockedSet[], name: string): LockedSet {
  const found = sets.find((s) => s.name === name);
  if (found === undefined) throw new LaunchwrightError('assets.lock.missing', `assets.lock has no set ${name}; run lw assets lock ${name} first`, { context: { set: name } });
  return found;
}
