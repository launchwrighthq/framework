// `lw assets push` and `pull` of a locked set: blobs by SHA-256 at `<prefix>/sha256/<hex>`, never
// overwritten, and the shared blob cache of the main checkout on pull.
import { join } from 'node:path';
import { LaunchwrightError, messageOf } from '@launchwrighthq/kernel';
import { blobKey, ensureBlob, placeBlob } from './blob-cache.mts';
import { localSha } from './locked.mts';
import type { LockedFile, LockedSet } from './lockfile.mts';
import { files, formatBytes, pathLine, type SetReport } from './report.mts';
import type { StoreHandle } from './stores.mts';
import { lockedMembers, symlinkOnPath, symlinkReason } from './targets.mts';
import { eachLimited, MAX_TRANSFERS, uploadBody } from './transfer.mts';

export interface LockedRun {
  repo: string;
  /** The main checkout, whose `.lw/assets/blobs/` every worktree shares. */
  main: string;
  store: StoreHandle;
  /** The folder globs of the set. A lock path outside them is refused. */
  paths: readonly string[];
  /** The files that git tracks in the set folders. A pull never writes one. */
  tracked: ReadonlySet<string>;
  apply: boolean;
  force: boolean;
}

/** Each blob once, by SHA-256, with the local file that holds it when one does. */
async function blobsOf(repo: string, locked: readonly LockedFile[]): Promise<{ blobs: Map<string, { file: LockedFile; local: boolean }>; differ: string[] }> {
  const blobs = new Map<string, { file: LockedFile; local: boolean }>();
  const differ: string[] = [];
  for (const file of locked) {
    const sha = await localSha(repo, file);
    if (sha !== undefined && sha !== file.sha256) differ.push(file.path);
    const seen = blobs.get(file.sha256);
    if (seen === undefined || (!seen.local && sha === file.sha256)) blobs.set(file.sha256, { file, local: sha === file.sha256 });
  }
  return { blobs, differ };
}

/** `lw assets push` of a locked set: uploads each blob that the store lacks, one `head` per blob. */
export async function pushLocked(locked: LockedSet, run: LockedRun): Promise<SetReport> {
  const { members, refused } = lockedMembers(locked.files, run.paths);
  const refusedLines = refused.map((r) => pathLine('refused', r.path, r.reason));
  const { blobs, differ } = await blobsOf(run.repo, members.map((m) => m.file));
  if (differ.length > 0) {
    const lines = [...refusedLines, ...differ.map((path) => pathLine('differs', path, 'the local file differs from assets.lock'))];
    return { set: locked.name, lines, summary: `refused: ${files(differ.length)} differ from assets.lock; run lw assets lock ${locked.name} first`, moves: 0, bytes: 0, problems: differ.length + refused.length };
  }
  const lacking: Array<{ file: LockedFile; local: boolean }> = [];
  const headFailures = await eachLimited([...blobs.values()], MAX_TRANSFERS, async (blob) => {
    if ((await run.store.driver.head(blobKey(run.store.prefix, blob.file.sha256))) === null) lacking.push(blob);
  });
  if (headFailures.length > 0) throw new LaunchwrightError('assets.store', `cannot read the store ${run.store.name}: ${messageOf(headFailures[0]?.error)}`, { cause: headFailures[0]?.error, context: { store: run.store.name } });
  const lines = [...refusedLines, ...lacking.filter((b) => !b.local).map((b) => pathLine('missing', b.file.path, 'no local copy, and the store lacks the blob'))];
  const sending = lacking.filter((b) => b.local).sort((a, b) => (a.file.path < b.file.path ? -1 : 1));
  lines.push(...sending.map((b) => pathLine('upload', b.file.path, `sha256/${b.file.sha256.slice(0, 12)}, ${formatBytes(b.file.size)}`)));
  const missing = lacking.length - sending.length;
  const failures = run.apply ? await eachLimited(sending, MAX_TRANSFERS, (b) => uploadBody(run.store, blobKey(run.store.prefix, b.file.sha256), { file: join(run.repo, b.file.path) }, b.file.sha256)) : [];
  lines.push(...failures.map((f) => pathLine('failed', f.item.file.path, messageOf(f.error))));
  const done = sending.filter((b) => !failures.some((f) => f.item === b));
  const bytes = done.reduce((n, b) => n + b.file.size, 0);
  const verb = run.apply ? 'uploaded' : 'to upload';
  return { set: locked.name, lines, summary: `${files(done.length)} ${verb} (${formatBytes(bytes)}), ${blobs.size - lacking.length} in the store, ${missing} missing`, moves: done.length, bytes, problems: missing + failures.length + refused.length };
}

interface Writing {
  file: LockedFile;
  overwrite: boolean;
}

/** What a locked pull does: the files it writes, the lines so far, and the counts of conflicts and refusals. */
interface PullPlan {
  lines: string[];
  writing: Writing[];
  conflicts: number;
  refused: number;
}

/**
 * The files whose local bytes differ from the lock. A lock path outside the set, or one under a
 * symlink below its set folder, is refused. A path that git tracks is skipped.
 */
async function planPull(locked: LockedSet, run: LockedRun): Promise<PullPlan> {
  const { members, refused } = lockedMembers(locked.files, run.paths);
  const plan: PullPlan = { lines: refused.map((r) => pathLine('refused', r.path, r.reason)), writing: [], conflicts: 0, refused: refused.length };
  for (const { file, folder } of members) {
    if (run.tracked.has(file.path)) {
      plan.lines.push(pathLine('skipped', file.path, 'git tracks this path'));
      continue;
    }
    const link = await symlinkOnPath(run.repo, folder, file.path, { lastMayLink: false });
    if (link !== undefined) {
      plan.refused += 1;
      plan.lines.push(pathLine('refused', file.path, symlinkReason(link)));
      continue;
    }
    const sha = await localSha(run.repo, file);
    if (sha === file.sha256) continue;
    if (sha !== undefined && !run.force) {
      plan.conflicts += 1;
      plan.lines.push(pathLine('conflict', file.path, 'the local file differs from assets.lock; --force replaces it'));
    } else plan.writing.push({ file, overwrite: sha !== undefined });
  }
  plan.lines.push(...plan.writing.map((w) => pathLine(w.overwrite ? 'overwrite' : 'write', w.file.path, formatBytes(w.file.size))));
  return plan;
}

function refusedNote(plan: PullPlan): string {
  return plan.refused > 0 ? `, ${plan.refused} refused` : '';
}

/** `lw assets pull` of a locked set: writes each file whose local bytes differ from the lock, from the blob cache. */
export async function pullLocked(locked: LockedSet, run: LockedRun): Promise<SetReport> {
  const plan = await planPull(locked, run);
  if (!run.apply) {
    const bytes = plan.writing.reduce((n, w) => n + w.file.size, 0);
    const summary = `${files(plan.writing.length)} to write (${formatBytes(bytes)}), ${plan.conflicts} in conflict${refusedNote(plan)}`;
    return { set: locked.name, lines: plan.lines, summary, moves: plan.writing.length, bytes, problems: plan.conflicts + plan.refused };
  }
  return pullApply(locked, run, plan);
}

async function pullApply(locked: LockedSet, run: LockedRun, plan: PullPlan): Promise<SetReport> {
  const writing = plan.writing;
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
  const lines = [...plan.lines, ...failed.map((f) => pathLine('failed', f.item.file.path, messageOf(f.error)))];
  lines.push(...missing.map((f) => pathLine('missing', f.item.file.path, `the store lacks the blob sha256/${f.item.file.sha256}`)));
  const done = writing.filter((w) => !failures.some((f) => f.item === w));
  const bytes = done.reduce((n, w) => n + w.file.size, 0);
  const summary = `${files(done.length)} written (${formatBytes(bytes)}, ${fetched} downloaded, the rest from the cache), ${plan.conflicts} in conflict, ${missing.length} missing, ${failed.length} failed${refusedNote(plan)}`;
  return { set: locked.name, lines, summary, moves: done.length, bytes, problems: plan.conflicts + plan.refused + failures.length };
}
