// The bytes of a guide source for the stale hash. Each release writes the new version into every
// version copy and changes no other byte of it, so the hash reads
// the version of a copy as one fixed value. A release then leaves no page stale.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { copyText, findCopies, type VersionCopy } from '../../modules/release/ts/src/index.mts';

const HASHED_VERSION = '0.0.0';

/** The version copies of the workspace at `root`, by path: the files that a release rewrites. */
export function releaseCopies(root: string): Map<string, VersionCopy> {
  return new Map(findCopies(root).map((copy) => [copy.file, copy]));
}

/** The file as the stale hash reads it: a version copy with its version set to one fixed value. */
export function sourceBytes(root: string, path: string, copies: Map<string, VersionCopy>): Buffer | string {
  const copy = copies.get(path);
  return copy === undefined ? readFileSync(join(root, path)) : copyText(root, copy, HASHED_VERSION);
}
