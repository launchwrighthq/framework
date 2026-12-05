// The run folder `runs/<run id>/`: `run.json`, the ledger `records.jsonl`, `out/` and the `stop`
// marker. A ledger line is one finished unit, so a unit in the ledger never runs again in that run.
// The Python twin is `launchwright/lab/services/ledger.py`; both keep one layout.
import { appendFile, mkdir, readFile, rename, truncate, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { LaunchwrightError, messageOf } from '@launchwrighthq/kernel';
import { hashFile, pathKind, readTextOrNull } from '@launchwrighthq/kernel/fs';
import { namesIn } from './folder.mts';
import { type RunRecord, runRecord } from './run.mts';
import { walkFiles } from './walk.mts';

export const RUNS_DIR = 'runs';
export const RUN_FILE = 'run.json';
export const RECORDS_FILE = 'records.jsonl';
export const STOP_FILE = 'stop';
export const OUT_DIR = 'out';
const INPUT_FILES = ['input.json', 'cases.jsonl', 'variants.json', 'task.py', 'rubric.md', 'score.py'];
const INPUT_DIRS = ['input', 'variants'];

export type LedgerRecord = Record<string, unknown> & { unit: string };

const hidden = (rel: string): boolean => rel.split('/').some((part) => part.startsWith('.') || part === '__pycache__');

/** The sha256 of each input and code file of the experiment, by path in the folder. */
export async function hashInputs(dir: string): Promise<Record<string, string>> {
  const paths: string[] = [];
  for (const name of INPUT_FILES) if ((await pathKind(join(dir, name))) === 'file') paths.push(name);
  for (const name of INPUT_DIRS) {
    if ((await pathKind(join(dir, name))) !== 'dir') continue;
    const files = await walkFiles(join(dir, name), hidden);
    paths.push(...files.filter((rel) => !hidden(rel)).map((rel) => `${name}/${rel}`));
  }
  const out: Record<string, string> = {};
  for (const rel of paths.sort()) out[rel] = await hashFile(join(dir, rel));
  return out;
}

/** The run folder of `id` in the experiment folder `dir`. */
export function runDir(dir: string, id: string): string {
  return join(dir, RUNS_DIR, id);
}

/** `run.json` of a run folder, checked by the run schema. */
export async function readRunFile(run: string): Promise<RunRecord> {
  const path = join(run, RUN_FILE);
  let raw: unknown;
  try {
    raw = JSON.parse(await readFile(path, 'utf8'));
  } catch (cause) {
    throw new LaunchwrightError('lab.run.invalid', `${path} is not readable JSON: ${messageOf(cause)}`, { cause, context: { path } });
  }
  const parsed = runRecord.safeParse(raw);
  if (!parsed.success) throw new LaunchwrightError('lab.run.invalid', `${path} breaks the run schema: ${parsed.error.message}`, { context: { path } });
  return parsed.data;
}

/** Checks `run` by the run schema and replaces `run.json` in one rename. */
export async function writeRunFile(run: string, doc: RunRecord): Promise<void> {
  const parsed = runRecord.safeParse(doc);
  if (!parsed.success) throw new LaunchwrightError('lab.run.invalid', `run ${doc.id} breaks the run schema: ${parsed.error.message}`, { context: { run } });
  const tmp = join(run, `.${RUN_FILE}.tmp`);
  await writeFile(tmp, `${JSON.stringify(doc, null, 2)}\n`);
  await rename(tmp, join(run, RUN_FILE));
}

/** The finished units. A last line without its newline is a torn write and does not count. */
export async function readRecords(run: string): Promise<LedgerRecord[]> {
  const text = await readTextOrNull(join(run, RECORDS_FILE));
  if (text === null) return [];
  const lines = text.split('\n').slice(0, -1);
  return lines.map((line, i) => {
    try {
      return JSON.parse(line) as LedgerRecord;
    } catch (cause) {
      throw new LaunchwrightError('lab.ledger.invalid', `${join(run, RECORDS_FILE)} line ${i + 1} is not JSON: ${messageOf(cause)}`, { cause });
    }
  });
}

/** Cuts a torn last line of the ledger, so the next append starts on a line of its own. */
export async function repairRecords(run: string): Promise<void> {
  const text = await readTextOrNull(join(run, RECORDS_FILE));
  if (text === null || text === '' || text.endsWith('\n')) return;
  await truncate(join(run, RECORDS_FILE), Buffer.byteLength(text.slice(0, text.lastIndexOf('\n') + 1)));
}

export async function appendRecord(run: string, record: LedgerRecord): Promise<void> {
  await appendFile(join(run, RECORDS_FILE), `${JSON.stringify(record)}\n`);
}

export async function stopRequested(run: string): Promise<boolean> {
  return (await pathKind(join(run, STOP_FILE))) !== 'missing';
}

/** The runs of the experiment folder `dir` with their `run.json`, newest first by start time. */
export async function runsOf(dir: string): Promise<Array<{ dir: string; run: RunRecord }>> {
  const ids = await namesIn(join(dir, RUNS_DIR), 'dir');
  const found: Array<{ dir: string; run: RunRecord }> = [];
  for (const id of ids) {
    if ((await pathKind(join(runDir(dir, id), RUN_FILE))) === 'file') found.push({ dir: runDir(dir, id), run: await readRunFile(runDir(dir, id)) });
  }
  return found.sort((a, b) => (b.run.startedAt + b.run.id).localeCompare(a.run.startedAt + a.run.id));
}

export async function newestUnfinished(dir: string): Promise<{ dir: string; run: RunRecord } | null> {
  return (await runsOf(dir)).find((r) => r.run.finishedAt === undefined) ?? null;
}

const pad = (n: number, width = 2): string => String(n).padStart(width, '0');

/** The start minute and the commit, or the start second when the minute is taken. */
export async function newRunId(dir: string, at: Date, commit: string): Promise<string> {
  const day = `${at.getUTCFullYear()}${pad(at.getUTCMonth() + 1)}${pad(at.getUTCDate())}`;
  const minute = `${day}-${pad(at.getUTCHours())}${pad(at.getUTCMinutes())}`;
  for (const stamp of [minute, `${minute}${pad(at.getUTCSeconds())}`]) {
    if ((await pathKind(runDir(dir, `${stamp}-${commit}`))) === 'missing') return `${stamp}-${commit}`;
  }
  throw new LaunchwrightError('lab.run.exists', `a run of commit ${commit} started this second; start the run again`, { context: { dir } });
}

export interface OpenRun {
  dir: string;
  run: RunRecord;
  resumed: boolean;
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/**
 * The newest unfinished run when its commit, variants and inputs match, else a new run. A resumed
 * run takes `flags` and loses its stop marker.
 */
export async function openRun(dir: string, opts: { commit: string; variants: string[]; flags: RunRecord['flags']; at: Date }): Promise<OpenRun> {
  const inputs = await hashInputs(dir);
  const last = await newestUnfinished(dir);
  if (last && last.run.commit === opts.commit && same(last.run.variants, opts.variants) && same(last.run.inputs, inputs)) {
    await repairRecords(last.dir);
    await unlink(join(last.dir, STOP_FILE)).catch((cause: NodeJS.ErrnoException) => {
      if (cause.code !== 'ENOENT') throw cause;
    });
    const run = { ...last.run, flags: opts.flags };
    await writeRunFile(last.dir, run);
    return { dir: last.dir, run, resumed: true };
  }
  const id = await newRunId(dir, opts.at, opts.commit);
  const run: RunRecord = { id, commit: opts.commit, startedAt: opts.at.toISOString(), variants: opts.variants, inputs, flags: opts.flags, result: { variants: {}, totalUsd: 0 } };
  await mkdir(join(runDir(dir, id), OUT_DIR), { recursive: true });
  await writeRunFile(runDir(dir, id), run);
  return { dir: runDir(dir, id), run, resumed: false };
}

/** Writes the `stop` marker into the newest unfinished run of `dir` and gives its id. */
export async function requestStop(dir: string): Promise<string> {
  const last = await newestUnfinished(dir);
  if (last === null) throw new LaunchwrightError('lab.run.none', `${dir} has no unfinished run to stop`, { context: { dir } });
  await writeFile(join(last.dir, STOP_FILE), '');
  return last.run.id;
}
