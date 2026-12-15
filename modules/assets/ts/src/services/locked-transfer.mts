// `lw assets push` and `pull` of a locked set: blobs by SHA-256 at `<prefix>/sha256/<hex>`, never
// overwritten, and the shared blob cache of the main checkout on pull.
import { join } from 'node:path';
import { LaunchwrightError, messageOf } from '@launchwrighthq/kernel';
import { blobKey, ensureBlob, placeBlob } from './blob-cache.mts';
import { localSha } from './locked.mts';
import type { LockedFile, LockedSet } from './lockfile.mts';
import { files, formatBytes, pathLine, type SetReport } from './report.mts';
import type { StoreHandle } from './stores.mts';
import { eachLimited, MAX_TRANSFERS, uploadBody } from './transfer.mts';

export interface LockedRun {
  repo: string;
  /** The main checkout, whose `.lw/assets/blobs/` every worktree shares. */
  main: string;
  store: StoreHandle;
  apply: boolean;
  force: boolean;
}

/** Each blob once, by SHA-256, with the local file that holds it when one does. */
async function blobsOf(repo: string, locked: LockedSet): Promise<{ blobs: Map<string, { file: LockedFile; local: boolean }>; differ: string[] }> {
  const blobs = new Map<string, { file: LockedFile; local: boolean }>();
  const differ: string[] = [];
  for (const file of locked.files) {
    const sha = await localSha(repo, file);
    if (sha !== undefined && sha !== file.sha256) differ.push(file.path);
    const seen = blobs.get(file.sha256);
    if (seen === undefined || (!seen.local && sha === file.sha256)) blobs.set(file.sha256, { file, local: sha === file.sha256 });
  }
  return { blobs, differ };
}

/** `lw assets push` of a locked set: uploads each blob that the store lacks, one `head` per blob. */
export async function pushLocked(locked: LockedSet, run: LockedRun): Promise<SetReport> {
  const { blobs, differ } = await blobsOf(run.repo, locked);
  if (differ.length > 0) {
    const lines = differ.map((path) => pathLine('differs', path, 'the local file differs from assets.lock'));
    return { set: locked.name, lines, summary: `refused: ${files(differ.length)} differ from assets.lock; run lw assets lock ${locked.name} first`, moves: 0, bytes: 0, problems: differ.length };
  }
  const lacking: Array<{ file: LockedFile; local: boolean }> = [];
  const headFailures = await eachLimited([...blobs.values()], MAX_TRANSFERS, async (blob) => {
    if ((await run.store.driver.head(blobKey(run.store.prefix, blob.file.sha256))) === null) lacking.push(blob);
  });
  if (headFailures.length > 0) throw new LaunchwrightError('assets.store', `cannot read the store ${run.store.name}: ${messageOf(headFailures[0]?.error)}`, { cause: headFailures[0]?.error, context: { store: run.store.name } });
  const lines = lacking.filter((b) => !b.local).map((b) => pathLine('missing', b.file.path, 'no local copy, and the store lacks the blob'));
  const sending = lacking.filter((b) => b.local).sort((a, b) => (a.file.path < b.file.path ? -1 : 1));
  lines.push(...sending.map((b) => pathLine('upload', b.file.path, `sha256/${b.file.sha256.slice(0, 12)}, ${formatBytes(b.file.size)}`)));
  const missing = lacking.length - sending.length;
  const failures = run.apply ? await eachLimited(sending, MAX_TRANSFERS, (b) => uploadBody(run.store.driver, blobKey(run.store.prefix, b.file.sha256), { file: join(run.repo, b.file.path) }, b.file.sha256)) : [];
  lines.push(...failures.map((f) => pathLine('failed', f.item.file.path, messageOf(f.error))));
  const done = sending.filter((b) => !failures.some((f) => f.item === b));
  const bytes = done.reduce((n, b) => n + b.file.size, 0);
  const verb = run.apply ? 'uploaded' : 'to upload';
  return { set: locked.name, lines, summary: `${files(done.length)} ${verb} (${formatBytes(bytes)}), ${blobs.size - lacking.length} in the store, ${missing} missing`, moves: done.length, bytes, problems: missing + failures.length };
}

interface Writing {
  file: LockedFile;
  overwrite: boolean;
}

/** `lw assets pull` of a locked set: writes each file whose local bytes differ from the lock, from the blob cache. */
export async function pullLocked(locked: LockedSet, run: LockedRun): Promise<SetReport> {
  const lines: string[] = [];
  const writing: Writing[] = [];
  let conflicts = 0;
  for (const file of locked.files) {
    const sha = await localSha(run.repo, file);
    if (sha === file.sha256) continue;
    if (sha !== undefined && !run.force) {
      conflicts += 1;
      lines.push(pathLine('conflict', file.path, 'the local file differs from assets.lock; --force replaces it'));
    } else writing.push({ file, overwrite: sha !== undefined });
  }
  lines.push(...writing.map((w) => pathLine(w.overwrite ? 'overwrite' : 'write', w.file.path, formatBytes(w.file.size))));
  if (!run.apply) {
    const bytes = writing.reduce((n, w) => n + w.file.size, 0);
    return { set: locked.name, lines, summary: `${files(writing.length)} to write (${formatBytes(bytes)}), ${conflicts} in conflict`, moves: writing.length, bytes, problems: conflicts };
  }
  return pullApply(locked, run, writing, { lines, conflicts });
}

async function pullApply(locked: LockedSet, run: LockedRun, writing: Writing[], sofar: { lines: string[]; conflicts: number }): Promise<SetReport> {
  let fetched = 0;
  // Two paths of one blob share one fetch, so no two downloads write the same cache part file.
  const blobs = new Map<string, ReturnType<typeof ensureBlob>>();
  const failures = await eachLimited(writing, MAX_TRANSFERS, async (w) => {
    let pending = blobs.get(w.file.sha256);
    if (pending === undefined) {
      pending = ensureBlob(run.main, run.store, w.file);
      blobs.set(w.file.sha256, pending);
      if ((await pending).fetched) fetched += 1;
    }
    await placeBlob((await pending).path, join(run.repo, w.file.path));
  });
  const missing = failures.filter((f) => f.error instanceof LaunchwrightError && f.error.code === 'assets.blob.missing');
  const failed = failures.filter((f) => !missing.includes(f));
  const lines = [...sofar.lines, ...failed.map((f) => pathLine('failed', f.item.file.path, messageOf(f.error)))];
  lines.push(...missing.map((f) => pathLine('missing', f.item.file.path, `the store lacks the blob sha256/${f.item.file.sha256}`)));
  const done = writing.filter((w) => !failures.some((f) => f.item === w));
  const bytes = done.reduce((n, w) => n + w.file.size, 0);
  const summary = `${files(done.length)} written (${formatBytes(bytes)}, ${fetched} downloaded, the rest from the cache), ${sofar.conflicts} in conflict, ${missing.length} missing, ${failed.length} failed`;
  return { set: locked.name, lines, summary, moves: done.length, bytes, problems: sofar.conflicts + failures.length };
}
