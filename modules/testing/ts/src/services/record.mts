import { LaunchwrightError, z } from '@launchwrighthq/kernel';
import { TIERS, type Tier } from './tiers.mts';
import type { WorkerReport } from './workers.mts';

/** The result of one test file in a run. The Vitest reporter writes a list of these. */
export interface FileResult {
  /** The path from the repository root. */
  path: string;
  runner: 'vitest' | 'pytest' | 'playwright';
  /**
   * null: a file outside the tier folders, such as a `conftest.py` that fails to import, or a file
   * that a Vitest project outside the preset ran.
   */
  tier: Tier | null;
  /**
   * `crash`: the file failed without a failed test, for example an import error. `unfinished`: the
   * run stopped before the file ended, so it has no result.
   */
  status: 'pass' | 'fail' | 'crash' | 'unfinished';
  durationMs: number;
  tests: number;
  /** The full names of the failed tests. */
  failures: string[];
}

export interface PlannedPackage {
  name: string;
  dir: string;
  languages: ('ts' | 'py')[];
  /** Why the plan holds the package, for example `changed` or `depends on @launchwrighthq/kernel`. */
  why: string;
}

export interface Plan {
  reason: string;
  full: boolean;
  packages: PlannedPackage[];
  tiers: Tier[];
  files: string[];
}

/** One runner pass of a run: its exit code, wall time, and the last output lines when it failed. */
export interface RunnerReport {
  runner: 'vitest' | 'pytest' | 'playwright';
  /** The `-m` marker expression of a pytest pass of `testing.workerCaps`. */
  marker?: string;
  /** The worker count of that pass. */
  workers?: number;
  exitCode: number;
  durationMs: number;
  /** The last 40 lines of its output when the exit code is not 0, else empty. */
  tail: string[];
}

/** The exit code of a run that SIGTERM stopped, as a shell reports a SIGTERM death. */
export const STOPPED_CODE = 143;

/**
 * The file in `LW_TEST_RECORD_DIR` where a runner appends one `FileResult` line as each file ends,
 * so a stopped run keeps the files that finished.
 */
export const PROGRESS_FILES = { vitest: 'vitest-progress.jsonl', pytest: 'pytest-progress.jsonl' } as const;

/** One `lw test` run. `lw test` writes it to `.lw/test-runs/<timestamp>.json`. */
export interface RunRecord {
  id: string;
  /** The id the remote machine gave the run. `lw test` saves a remote record under a local id. */
  remoteId?: string;
  started: string;
  commit: string;
  dirty: boolean;
  seed: number;
  target: string;
  machine: string;
  plan: Plan;
  workers: WorkerReport;
  files: FileResult[];
  skips: number;
  xfails: { test: string; reason: string }[];
  warnings: string[];
  /** `stopped`: SIGTERM ended the run, and the files that did not end are `unfinished`. */
  status: 'green' | 'red' | 'error' | 'crash' | 'stopped';
  exitCode: 0 | 1 | 2 | 3 | typeof STOPPED_CODE;
  /** The wall time of the run. */
  durationMs?: number;
  /** One entry per runner pass, in run order. */
  runners?: RunnerReport[];
}

// A record can come from another machine (a remote target prints it), so every field is checked
// before `lw test` writes it to disk or prints it: names are short and hold no control character,
// texts and lists have a size limit.

/** A record id: the file name of the record in `.lw/test-runs/`, without `.json`. */
const RECORD_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const CONTROL = /[\u0000-\u001f\u007f]/;
const NAME_MAX = 256;
const TEXT_MAX = 65_536;
const LIST_MAX = 100_000;

function safeId(id: string): boolean {
  return RECORD_ID.test(id) && !id.includes('..');
}

/** The id when it is a safe file name in `.lw/test-runs/`, else LaunchwrightError `testing.record`. */
export function checkRecordId(id: string): string {
  if (!safeId(id)) {
    const shown = JSON.stringify(id.slice(0, 140));
    throw new LaunchwrightError('testing.record', `the run record id ${shown} is no safe file name: use letters, digits, ".", "_" and "-", at most 128 characters, no "..".`, {
      context: { id: id.slice(0, 140) },
    });
  }
  return id;
}

const name = z
  .string()
  .max(NAME_MAX)
  .refine((s) => !CONTROL.test(s), 'holds a control character');
/** The text with each control character but the tab replaced by U+FFFD, so printing it moves no cursor. */
export function printable(s: string): string {
  return s.replace(/[\u0000-\u0008\u000a-\u001f\u007f]/g, '�');
}

/** True for a path from the checkout root that stays inside it: relative, no `..` segment, no control character. */
export function insidePath(p: string): boolean {
  if (p === '' || CONTROL.test(p) || p.startsWith('/') || p.startsWith('\\') || /^[A-Za-z]:/.test(p)) return false;
  return !p.split(/[\\/]/).includes('..');
}

const text = z.string().max(TEXT_MAX).transform(printable);
const texts = z.array(text).max(LIST_MAX);
const path = z.string().max(TEXT_MAX).refine(insidePath, 'is no relative path inside the checkout');
const count = z.number().finite().nonnegative();

const runRecordSchema = z.object({
  id: z.string().refine(safeId, 'is no safe file name'),
  remoteId: z.string().refine(safeId, 'is no safe file name').optional(),
  started: name,
  commit: name,
  dirty: z.boolean(),
  seed: z.number().int(),
  target: name,
  machine: name,
  plan: z.object({
    reason: text,
    full: z.boolean(),
    packages: z.array(z.object({ name: text, dir: text, languages: z.array(z.enum(['ts', 'py'])).max(2), why: text })).max(LIST_MAX),
    tiers: z.array(z.enum(TIERS)).max(TIERS.length),
    files: z.array(path).max(LIST_MAX),
  }),
  workers: z.object({ workers: count, cpus: count, memory: count, cap: z.literal(16), env: count.nullable(), devbox: count.nullable() }),
  files: z
    .array(
      z.object({
        path,
        runner: z.enum(['vitest', 'pytest', 'playwright']),
        tier: z.enum(TIERS).nullable(),
        status: z.enum(['pass', 'fail', 'crash', 'unfinished']),
        durationMs: count,
        tests: count,
        failures: texts,
      }),
    )
    .max(LIST_MAX),
  skips: count,
  xfails: z.array(z.object({ test: text, reason: text })).max(LIST_MAX),
  warnings: texts,
  status: z.enum(['green', 'red', 'error', 'crash', 'stopped']),
  exitCode: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3), z.literal(STOPPED_CODE)]),
  durationMs: count.optional(),
  runners: z
    .array(
      z.object({
        runner: z.enum(['vitest', 'pytest', 'playwright']),
        marker: name.optional(),
        workers: count.optional(),
        exitCode: z.number().int(),
        durationMs: count,
        tail: texts,
      }),
    )
    .max(LIST_MAX)
    .optional(),
});

/** The record when every field has its type and size, else LaunchwrightError `testing.record` that names the field. */
export function parseRunRecord(value: unknown): RunRecord {
  const r = runRecordSchema.safeParse(value);
  if (r.success) return r.data as RunRecord;
  const issue = r.error.issues[0];
  const field = (issue?.path ?? []).map(String).join('.') || 'the record';
  throw new LaunchwrightError('testing.record', `the run record is not valid: ${field} ${issue?.message ?? 'is invalid'}.`, { cause: r.error, context: { field } });
}
