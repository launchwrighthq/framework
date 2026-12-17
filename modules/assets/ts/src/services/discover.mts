// The local files of a set: the folders that its globs match, and every file and symlink in them.
import type { Dirent } from 'node:fs';
import { readdir, readlink, realpath, stat } from 'node:fs/promises';
import { isAbsolute, join, posix, sep } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { looksSecret, pathKind } from '@launchwrighthq/kernel/fs';
import { folderMatches } from './paths.mts';

/** The suffix of a part file of a download, and of the object that carries a symlink. */
export const PART_SUFFIX = '.part';
export const LINK_SUFFIX = '.symlink';

interface EntryBase {
  /** The repository path, with `/` separators. */
  path: string;
  abs: string;
  /** The set folder that holds the entry, as a repository path. */
  folder: string;
}
export interface LocalFile extends EntryBase {
  kind: 'file';
  size: number;
}
export interface LocalLink extends EntryBase {
  kind: 'symlink';
  target: string;
}
export type LocalEntry = LocalFile | LocalLink;

/** A path that a set leaves out, with the reason. */
export interface Skipped {
  path: string;
  reason: string;
}

export interface Discovery {
  entries: LocalEntry[];
  skipped: Skipped[];
  /** Files whose name looks like a key or a secret. No command uploads one, and push reports each. */
  refused: Skipped[];
}

const SECRET_REASON = 'the name looks like a key or a secret, and push never uploads it';

async function listDir(abs: string): Promise<Dirent[]> {
  try {
    return await readdir(abs, { withFileTypes: true });
  } catch (cause) {
    throw new LaunchwrightError('assets.read', `cannot list ${abs}`, { cause, context: { path: abs } });
  }
}

/** True when the entry is a folder or a symlink to one. */
async function isFolder(abs: string, entry: Dirent): Promise<boolean> {
  if (entry.isDirectory()) return true;
  return entry.isSymbolicLink() && (await pathKind(abs)) === 'dir';
}

async function expand(repo: string, glob: string): Promise<string[]> {
  let found = [''];
  for (const part of glob.split('/')) {
    const next: string[] = [];
    for (const base of found) {
      const dir = join(repo, base);
      if ((await pathKind(dir)) !== 'dir') continue;
      for (const entry of await listDir(dir)) {
        const rel = base === '' ? entry.name : `${base}/${entry.name}`;
        if (!entry.name.startsWith('.') && folderMatches(part, entry.name) && (await isFolder(join(repo, rel), entry))) next.push(rel);
      }
    }
    found = next;
  }
  return found;
}

/** The folders that `glob` matches, as repository paths. A folder whose real path leaves the repository throws `assets.path.outside`. */
export async function matchFolders(repo: string, glob: string): Promise<string[]> {
  const realRepo = await realpath(repo);
  const folders = await expand(repo, glob);
  for (const folder of folders) {
    const real = await realpath(join(repo, folder));
    if (real !== realRepo && !real.startsWith(realRepo + sep)) {
      throw new LaunchwrightError('assets.path.outside', `set path ${glob} matches ${folder}, which leads to ${real} outside the repository`, { context: { glob, folder } });
    }
  }
  return folders.sort();
}

/** True when the relative `target` of the symlink at `path` stays inside `folder`. */
export function linkStaysInside(folder: string, path: string, target: string): boolean {
  if (isAbsolute(target) || target.includes('\\')) return false;
  const resolved = posix.normalize(posix.join(posix.dirname(path), target));
  return resolved.startsWith(`${folder}/`);
}

async function walk(repo: string, folder: string, rel: string, out: Discovery & { tracked: ReadonlySet<string> }): Promise<void> {
  for (const entry of await listDir(join(repo, rel))) {
    const path = `${rel}/${entry.name}`;
    const abs = join(repo, path);
    if (out.tracked.has(path)) continue;
    if (!entry.isDirectory() && looksSecret(path)) out.refused.push({ path, reason: SECRET_REASON });
    else if (entry.name.startsWith('.')) continue;
    else if (entry.name.endsWith(PART_SUFFIX)) out.skipped.push({ path, reason: 'a part file of a download that did not finish' });
    else if (entry.name.endsWith(LINK_SUFFIX)) out.skipped.push({ path, reason: `the suffix ${LINK_SUFFIX} names a symlink object` });
    else if (entry.isSymbolicLink()) await addLink(folder, path, abs, out);
    else if (entry.isDirectory()) await walk(repo, folder, path, out);
    else if (entry.isFile()) out.entries.push({ kind: 'file', path, abs, folder, size: (await stat(abs)).size });
    else out.skipped.push({ path, reason: 'not a file, a folder or a symlink' });
  }
}

async function addLink(folder: string, path: string, abs: string, out: Discovery): Promise<void> {
  const target = await readlink(abs);
  if (linkStaysInside(folder, path, target)) out.entries.push({ kind: 'symlink', path, abs, folder, target });
  else out.skipped.push({ path, reason: `the symlink to ${target} leaves the set folder ${folder}` });
}

/**
 * Every file and symlink of the folders of `globs`. A path that two globs match counts once. A
 * path in `tracked`, a file that git tracks, is no part of the set.
 */
export async function discoverSet(repo: string, globs: readonly string[], tracked: ReadonlySet<string>): Promise<Discovery> {
  const out: Discovery = { entries: [], skipped: [], refused: [] };
  const seen = new Set<string>();
  for (const glob of globs) {
    for (const folder of await matchFolders(repo, glob)) {
      const found = { entries: [] as LocalEntry[], skipped: [] as Skipped[], refused: [] as Skipped[], tracked };
      await walk(repo, folder, folder, found);
      for (const entry of found.entries.filter((e) => !seen.has(e.path))) {
        seen.add(entry.path);
        out.entries.push(entry);
      }
      out.skipped.push(...found.skipped.filter((s) => !out.skipped.some((o) => o.path === s.path)));
      out.refused.push(...found.refused.filter((s) => !out.refused.some((o) => o.path === s.path)));
    }
  }
  out.entries.sort((a, b) => (a.path < b.path ? -1 : 1));
  return out;
}
