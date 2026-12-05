import { chmod, mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { pathKind, readTextOrNull } from '@launchwrighthq/kernel/fs';
import { checkPaths } from './bundle.mts';

/** The list of files the last write put in a stack folder, so the next write removes the ones that went away. */
export const MANIFEST = '.lw-files';

/**
 * Writes `files` under `dir` and removes each file that the previous write listed and this one
 * does not, so a rule file of a component that was turned off does not stay behind.
 * Returns the paths written, sorted.
 */
export async function writeTree(dir: string, files: Record<string, string>): Promise<string[]> {
  const paths = checkPaths(files);
  const root = resolve(dir);
  try {
    await mkdir(root, { recursive: true });
    const manifest = join(root, MANIFEST);
    const before = ((await readTextOrNull(manifest)) ?? '').split('\n').filter((l) => l !== '');
    for (const p of paths) {
      const target = join(root, p);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, files[p] as string, { mode: 0o644 });
    }
    const keep = new Set(paths);
    for (const old of before) {
      if (keep.has(old)) continue;
      checkPaths({ [old]: '' });
      await rm(join(root, old), { force: true });
    }
    await writeFile(manifest, `${paths.join('\n')}\n`, { mode: 0o644 });
  } catch (e) {
    if (e instanceof LaunchwrightError) throw e;
    throw new LaunchwrightError('monitoring.files.write', `Cannot write the stack files to ${root}`, { cause: e, context: { dir: root } });
  }
  return paths;
}

/** Writes `text` to `path`, readable and writable by its owner only, also when the file already exists. */
export async function writePrivate(path: string, text: string): Promise<void> {
  try {
    await writeFile(path, text, { mode: 0o600 });
    await chmod(path, 0o600);
  } catch (e) {
    throw new LaunchwrightError('monitoring.files.write', `Cannot write ${path}`, { cause: e, context: { path } });
  }
}

/** The work tree root that holds `dir`, or null. A secret must never be written inside one. */
export async function gitTreeOf(dir: string): Promise<string | null> {
  let current = resolve(dir);
  for (;;) {
    if ((await pathKind(join(current, '.git'))) !== 'missing') return current;
    const parent = dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}
