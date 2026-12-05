// The runs of an experiment. A TS data run runs in this process. A Python data run and every model
// run go to `uv run lw-lab run`. Both write one run folder by the run schema.
import { join } from 'node:path';
import { type Clock, LaunchwrightError, systemClock } from '@launchwrighthq/kernel';
import { pathKind } from '@launchwrighthq/kernel/fs';
import { type RunFlags, costFlagFailures, flagRecord } from './cost.mts';
import { type StorageReader, loadDataInput, stageStoredInput } from './data-input.mts';
import { dataLanguage, dataResult, runTsData } from './data-runner.mts';
import { existingExperiment, loadMeta } from './folder.mts';
import { openRun, readRecords, readRunFile, requestStop, RUN_FILE, runDir, runsOf, writeRunFile } from './ledger.mts';
import { runProcess } from './process.mts';
import { type LineSink, type LineSpawner, runPython, spawnLines } from './python-run.mts';
import { RUN_ID_RE } from './run.mts';
import { type RunView, runView } from './run-view.mts';

export type RunState = 'finished' | 'dry-run' | 'regressed' | 'refused' | 'stopped' | 'failed';

/** The exit codes of `lw-lab`, which a TS run gives too. */
const STATES: Record<number, RunState> = { 0: 'finished', 1: 'regressed', 2: 'refused', 3: 'stopped' };

export interface RunOutcome {
  runId: string | null;
  code: number;
  state: RunState;
}

export interface RunOptions {
  clock?: Clock;
  /** The short commit of the project. Default: `git rev-parse --short=8 HEAD` in the root. */
  commit?: string;
  /** Reads the `input.json` keys of a data run. A Python data run gets their bytes in a temporary folder. */
  readStorage?: StorageReader;
  spawn?: LineSpawner;
  /** What `lw-lab` reads on stdin: the sections `lab`, `llm` and `db`, and `keys`. The run adds `inputFiles`. */
  settings?: Record<string, unknown>;
  out?: LineSink;
  err?: LineSink;
}

async function headCommit(root: string): Promise<string> {
  const got = await runProcess('git', ['rev-parse', '--short=8', 'HEAD'], root);
  if (got.code !== 0) throw new LaunchwrightError('lab.commit.missing', `${root} has no commit: ${got.stderr.trim()}`, { context: { root } });
  return got.stdout.trim();
}

function outcome(runId: string | null, code: number, dryRun: boolean): RunOutcome {
  const state = STATES[code] ?? 'failed';
  return { runId, code, state: dryRun && state === 'finished' ? 'dry-run' : state };
}

async function runTs(root: string, dir: string, ids: string[], flags: RunFlags, opts: RunOptions): Promise<RunOutcome> {
  const out = opts.out ?? console.log;
  if (flags.dryRun) {
    for (const id of ids) out(`variant ${id}: 1 unit, USD 0.0000 (a data run calls no provider)`);
    return outcome(null, 0, true);
  }
  const clock = opts.clock ?? systemClock;
  const input = await loadDataInput(dir, opts.readStorage);
  const commit = opts.commit ?? (await headCommit(root));
  const open = await openRun(dir, { commit, variants: ids, flags: flagRecord(flags), at: clock.date() });
  out(`run ${open.run.id} ${open.resumed ? 'resumed' : 'started'}`);
  const stop = await runTsData(dir, open.dir, ids, input, { clock, out });
  const result = dataResult(await readRecords(open.dir), ids);
  await writeRunFile(open.dir, { ...open.run, result, ...(stop ? {} : { finishedAt: clock.date().toISOString() }) });
  if (stop) out(`run ${open.run.id} stopped at the stop marker`);
  return outcome(open.run.id, stop ? 3 : 0, false);
}

/** Runs `lab/<slug>`. A bad flag, a bad experiment and a mixed data experiment throw before any unit. */
export async function runExperiment(root: string, slug: string, flags: RunFlags, opts: RunOptions = {}): Promise<RunOutcome> {
  const failures = costFlagFailures(flags);
  if (failures.length > 0) throw new LaunchwrightError('lab.run.flags', failures.join('; '), { context: { slug } });
  const { dir, meta } = await loadMeta(root, slug);
  if (meta.type !== 'data' && meta.type !== 'model') throw new LaunchwrightError('lab.run.type', `lab/${slug} has type ${meta.type}, which has no runs`, { context: { slug } });
  const ids = (meta.variants ?? []).map((v) => v.id);
  if (meta.type === 'data' && (await dataLanguage(dir, ids)) === 'ts') return runTs(root, dir, ids, flags, opts);
  const commit = opts.commit ?? (await headCommit(root));
  const staged = meta.type === 'data' && !flags.dryRun && opts.readStorage ? await stageStoredInput(dir, opts.readStorage) : null;
  try {
    const got = await runPython(root, slug, flags, {
      commit,
      settings: { ...opts.settings, ...(staged ? { inputFiles: staged.files } : {}) },
      spawn: opts.spawn ?? spawnLines,
      out: opts.out ?? console.log,
      err: opts.err ?? console.error,
    });
    return outcome(got.runId, got.code, flags.dryRun === true);
  } finally {
    await staged?.remove();
  }
}

/** Writes the stop marker of the newest unfinished run of `lab/<slug>` and gives its id. */
export async function stopExperiment(root: string, slug: string): Promise<string> {
  return requestStop(await existingExperiment(root, slug));
}

export interface RunSummary {
  id: string;
  finished: boolean;
  startedAt: string;
  totalUsd: number;
}

/** The runs of `lab/<slug>`, newest first. */
export async function listRuns(root: string, slug: string): Promise<RunSummary[]> {
  const runs = await runsOf(await existingExperiment(root, slug));
  return runs.map(({ run }) => ({ id: run.id, finished: run.finishedAt !== undefined, startedAt: run.startedAt, totalUsd: run.result.totalUsd }));
}

/** One run with its cases or rows from the ledger. A ledger that git left out gives the run alone. */
export async function readRun(root: string, slug: string, id: string): Promise<RunView> {
  if (!RUN_ID_RE.test(id)) throw new LaunchwrightError('lab.run.id', `"${id}" is not a run id`, { context: { slug, id } });
  const run = runDir(await existingExperiment(root, slug), id);
  if ((await pathKind(join(run, RUN_FILE))) !== 'file') throw new LaunchwrightError('lab.run.missing', `lab/${slug} has no run ${id}`, { context: { slug, id, status: 404 } });
  return runView(await readRunFile(run), await readRecords(run));
}
