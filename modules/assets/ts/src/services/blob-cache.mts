// The blob cache of locked sets: `<main checkout>/.lw/assets/blobs/sha256/<hex>`, shared by every
// worktree. A set path gets a hard link to its blob, or a copy across file systems.
import { copyFile, link, mkdir, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { pathKind } from '@launchwrighthq/kernel/fs';
import { PART_SUFFIX } from './discover.mts';
import { fileDigest } from './hash.mts';
import type { LockedFile } from './lockfile.mts';
import { objectKey } from './paths.mts';
import type { StoreHandle } from './stores.mts';
import { downloadTo } from './transfer.mts';

export const BLOB_DIR = '.lw/assets/blobs/sha256';

/** The cache file of a blob. */
export function blobPath(main: string, sha256: string): string {
  return join(main, BLOB_DIR, sha256);
}

/** The store key of a blob: `<prefix>/sha256/<hex>`, the layout of the weights mirror. */
export function blobKey(prefix: string, sha256: string): string {
  return objectKey(prefix, `sha256/${sha256}`);
}

/** The cache file of `file` when the cache holds it with the right hash. A blob is hashed before it is trusted. */
export async function cachedBlob(main: string, file: LockedFile): Promise<string | undefined> {
  const path = blobPath(main, file.sha256);
  if ((await pathKind(path)) !== 'file') return undefined;
  return (await fileDigest(path)).sha256 === file.sha256 ? path : undefined;
}

/**
 * The cache file of `file`: the cached blob, else a download into the cache. A cached blob with the
 * wrong hash is fetched again. Returns whether the store was read.
 */
export async function ensureBlob(main: string, store: StoreHandle, file: LockedFile): Promise<{ path: string; fetched: boolean }> {
  const cached = await cachedBlob(main, file);
  if (cached !== undefined) return { path: cached, fetched: false };
  const path = blobPath(main, file.sha256);
  await downloadTo(store.driver, blobKey(store.prefix, file.sha256), path, file.sha256);
  return { path, fetched: true };
}

/** Puts `blob` at `target` through `<target>.part`: a hard link, or a copy when the link crosses file systems. */
export async function placeBlob(blob: string, target: string): Promise<'link' | 'copy'> {
  const part = `${target}${PART_SUFFIX}`;
  await mkdir(dirname(target), { recursive: true });
  await rm(part, { force: true });
  let how: 'link' | 'copy' = 'link';
  try {
    await link(blob, part);
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code !== 'EXDEV') throw new LaunchwrightError('assets.write', `cannot link ${target} to the cache`, { cause, context: { target } });
    await copyFile(blob, part);
    how = 'copy';
  }
  await rename(part, target);
  return how;
}
