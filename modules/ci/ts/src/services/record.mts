// The record of the last `lw verify`: the commit, the content of each changed file, and whether
// each step passed. `lw verify --retry-failed` reads it and runs again only what did not pass, or
// what a file changed since then touches.
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { hashFile, pathKind } from '@launchwrighthq/kernel/fs';
import { type GateStep, PROCESS_LIMITS, type ProcessLimits } from '../config.mts';
import type { StepReport } from './gate.mts';
import { capture } from './process.mts';

/** Where `lw verify` keeps its record, relative to the project root. */
export const RECORD_FILE = '.lw/verify/record.json';

/** The state of the working tree: the commit and the sha256 of each file that differs from it (null: deleted). */
export interface Snapshot {
  commit: string;
  dirty: Record<string, string | null>;
}

export interface StepRecord {
  /** The command the step ran. A changed command runs again. */
  cmd: string;
  /** True when the step ran green, or was carried green from the record before. */
  passed: boolean;
}

export interface GateRecord extends Snapshot {
  version: 1;
  base: string;
  steps: Record<string, StepRecord>;
}

async function hashOf(root: string, file: string): Promise<string | null> {
  const path = join(root, file);
  return (await pathKind(path)) === 'missing' ? null : hashFile(path);
}

/** The files that differ from HEAD, tracked or untracked, sorted. */
async function dirtyFiles(root: string, ref: string, limits: ProcessLimits): Promise<string[]> {
  const diff = await capture('git', ['diff', '--name-only', '-z', '--no-renames', '--relative', ref], root, undefined, limits);
  const untracked = await capture('git', ['ls-files', '--others', '--exclude-standard', '-z'], root, undefined, limits);
  return [...new Set([...diff.split('\0'), ...untracked.split('\0')].filter((f) => f !== '' && !f.startsWith(dirname(RECORD_FILE))))].sort();
}

/** The commit and the content of each changed file of the working tree. */
export async function snapshot(root: string, limits: ProcessLimits = PROCESS_LIMITS): Promise<Snapshot> {
  const commit = await capture('git', ['rev-parse', 'HEAD'], root, undefined, limits);
  const dirty: Record<string, string | null> = {};
  for (const file of await dirtyFiles(root, 'HEAD', limits)) dirty[file] = await hashOf(root, file);
  return { commit, dirty };
}

/** The steps of a gate run as record entries. A skip keeps the earlier verdict of the step. */
export function recordOf(snap: Snapshot, base: string, steps: GateStep[], reports: StepReport[], before: GateRecord | null): GateRecord {
  const out: Record<string, StepRecord> = {};
  for (const step of steps) {
    const r = reports.find((x) => x.name === step.name);
    const carried = r?.state === 'skip' && r.carried === true;
    const earlier = before?.steps[step.name];
    const passed = r?.state === 'ok' || carried || (r?.state === 'skip' && earlier?.cmd === step.cmd && earlier.passed === true);
    out[step.name] = { cmd: step.cmd, passed };
  }
  return { version: 1, ...snap, base, steps: out };
}

/** Writes the record through a temp file, so a reader never sees half of it. */
export async function writeRecord(root: string, record: GateRecord): Promise<void> {
  const path = join(root, RECORD_FILE);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(`${path}.tmp`, `${JSON.stringify(record, null, 2)}\n`);
  await rename(`${path}.tmp`, path);
}

/** The record of the last run, or null when there is none. A broken record throws `ci.verify.record`. */
export async function readRecord(root: string): Promise<GateRecord | null> {
  let text: string;
  try {
    text = await readFile(join(root, RECORD_FILE), 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw new LaunchwrightError('ci.verify.record', `cannot read ${RECORD_FILE}`, { cause: err });
  }
  let value: GateRecord;
  try {
    value = JSON.parse(text) as GateRecord;
  } catch (cause) {
    throw new LaunchwrightError('ci.verify.record', `${RECORD_FILE} is not JSON; delete it and run lw verify`, { cause });
  }
  if (value.version !== 1 || typeof value.commit !== 'string' || typeof value.steps !== 'object' || typeof value.dirty !== 'object') {
    throw new LaunchwrightError('ci.verify.record', `${RECORD_FILE} has an unknown shape; delete it and run lw verify`);
  }
  return value;
}

/**
 * The files that changed since the record: the files that differ from the record's commit, and
 * the files that were dirty then, less each file whose content is the same as it was.
 */
export async function changedSince(root: string, record: GateRecord, limits: ProcessLimits = PROCESS_LIMITS): Promise<string[]> {
  const files = new Set([...(await dirtyFiles(root, record.commit, limits)), ...Object.keys(record.dirty)]);
  for (const [file, hash] of Object.entries(record.dirty)) {
    if ((await hashOf(root, file)) === hash) files.delete(file);
  }
  return [...files].sort();
}
