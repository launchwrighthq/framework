// The subcommands of `lw assets`. Each one selects its sets, runs the mirror or the locked service
// per set, prints the reports and returns the exit code.
import { lockSet, lockedEntry, verifyLocked } from '../services/locked.mts';
import { pullLocked, pushLocked } from '../services/locked-transfer.mts';
import { mergeSets, readLock, writeLock } from '../services/lockfile.mts';
import { mirrorStatus, mirrorTransfer } from '../services/mirror.mts';
import { type SetReport, totalLine } from '../services/report.mts';
import { writeState } from '../services/state.mts';
import { type AssetsCommandOptions, checkoutState, openStores, prepare, printReports } from './assets-context.mts';

/**
 * `lw assets status [set ...]`: reads only. A mirror set compares both ways. A locked set checks the
 * lock and opens no store, so it needs no credentials.
 */
export async function runStatus(args: string[], opts: AssetsCommandOptions): Promise<number> {
  const run = await prepare(args, opts, { transfer: false });
  const stores = await openStores(run, opts, run.sets.filter((s) => s.set.mode === 'mirror'));
  const state = await checkoutState(run);
  const lock = await readLock(run.checkout.root);
  const reports: SetReport[] = [];
  for (const { name, set } of run.sets) {
    if (set.mode === 'locked') {
      const entry = lock.find((s) => s.name === name);
      const report = entry === undefined ? { set: name, lines: [], summary: `not in assets.lock; run lw assets lock ${name}`, moves: 0, bytes: 0, problems: 0 } : await verifyLocked(run.checkout.root, entry, set.paths);
      reports.push({ ...report, problems: 0 });
    } else {
      reports.push(await mirrorStatus(name, set.paths, { repo: run.checkout.root, store: stores.get(set.store)!, state, tracked: run.tracked, apply: false, force: false }));
    }
  }
  printReports(reports, run, opts);
  return 0;
}

async function transfer(command: 'push' | 'pull', args: string[], opts: AssetsCommandOptions): Promise<number> {
  const run = await prepare(args, opts, { transfer: true });
  const stores = await openStores(run, opts);
  const state = await checkoutState(run);
  const lock = run.sets.some((s) => s.set.mode === 'locked') ? await readLock(run.checkout.root) : [];
  const reports: SetReport[] = [];
  try {
    for (const { name, set } of run.sets) {
      const store = stores.get(set.store)!;
      const repo = run.checkout.root;
      if (set.mode === 'mirror') {
        reports.push(await mirrorTransfer(name, set.paths, command, { repo, store, state, tracked: run.tracked, apply: run.apply, force: run.force }));
      } else {
        const locked = { repo, main: run.checkout.main, store, paths: set.paths, tracked: run.tracked, apply: run.apply, force: run.force };
        reports.push(await (command === 'push' ? pushLocked : pullLocked)(lockedEntry(lock, name), locked));
      }
    }
  } finally {
    if (run.apply) await writeState(run.checkout.root, state);
  }
  const code = printReports(reports, run, opts);
  opts.out(totalLine(reports, { apply: run.apply }));
  return code;
}

/** `lw assets push [set ...] [--apply] [--force]`. */
export function runPush(args: string[], opts: AssetsCommandOptions): Promise<number> {
  return transfer('push', args, opts);
}

/** `lw assets pull [set ...] [--apply] [--force]`. */
export function runPull(args: string[], opts: AssetsCommandOptions): Promise<number> {
  return transfer('pull', args, opts);
}

/** `lw assets lock [set ...]`: hashes the files of the locked sets into `assets.lock` and keeps the other entries. */
export async function runLock(args: string[], opts: AssetsCommandOptions): Promise<number> {
  const run = await prepare(args, opts, { mode: 'locked', transfer: false });
  const fresh = [];
  const reports: SetReport[] = [];
  for (const { name, set } of run.sets) {
    const { locked, report } = await lockSet(run.checkout.root, name, set, run.tracked);
    fresh.push(locked);
    reports.push(report);
  }
  await writeLock(run.checkout.root, mergeSets(await readLock(run.checkout.root), fresh));
  return printReports(reports, run, opts);
}

/** `lw assets verify [set ...]`: hashes each file of the locked sets against `assets.lock`. */
export async function runVerify(args: string[], opts: AssetsCommandOptions): Promise<number> {
  const run = await prepare(args, opts, { mode: 'locked', transfer: false });
  const lock = await readLock(run.checkout.root);
  const reports: SetReport[] = [];
  for (const { name, set } of run.sets) reports.push(await verifyLocked(run.checkout.root, lockedEntry(lock, name), set.paths));
  return printReports(reports, run, opts);
}
