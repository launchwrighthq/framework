// The gate result record: the one stdout line `verify: failures <json>` of a red `lw test`,
// `lw verify` or gate. `ah land-results` of the agent harness reads the last such line of a gate
// log, and the land command runs the probe on the failed files of the attributable steps.
import { insidePath, type RunRecord, STOPPED_CODE } from './record.mts';

export const GATE_RESULT_PREFIX = 'verify: failures ';

/** The exit code of a step that ran past its time budget, as `timeout(1)` reports it. */
export const HUNG_CODE = 124;

/** One failed step of a gate. */
export interface StepFailure {
  /** The exit code of the step. */
  code: number;
  /** True when `failedFiles` name every failure of the step, so a run of those files alone repeats it. */
  attributable: boolean;
  /** The failed test files, as paths from the project root. Empty when the step is not attributable, except for a stopped run. */
  failedFiles: string[];
  /** The test files that a stopped run did not finish. Absent for a run that ended by itself. */
  unfinishedFiles?: string[];
}

/** The record line of the failed steps, by step name. A green run prints no record, so `steps` holds one entry or more. */
export function gateResultLine(steps: Record<string, StepFailure>): string {
  return `${GATE_RESULT_PREFIX}${JSON.stringify(steps)}`;
}

function isPathList(v: unknown): v is string[] {
  return Array.isArray(v) && v.every((f) => typeof f === 'string');
}

function isStepFailure(v: unknown): v is StepFailure {
  if (typeof v !== 'object' || v === null) return false;
  const s = v as Record<string, unknown>;
  return typeof s.code === 'number' && typeof s.attributable === 'boolean' && isPathList(s.failedFiles) && (s.unfinishedFiles === undefined || isPathList(s.unfinishedFiles));
}

/** The steps of a record line, or null for any other line and for a line whose JSON is no record. */
export function parseGateResultLine(line: string): Record<string, StepFailure> | null {
  if (!line.startsWith(GATE_RESULT_PREFIX)) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(line.slice(GATE_RESULT_PREFIX.length));
  } catch (cause) {
    if (cause instanceof SyntaxError) return null;
    throw cause;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
  return Object.values(parsed).every(isStepFailure) ? (parsed as Record<string, StepFailure>) : null;
}

/** A failed step whose failures no file names: an infrastructure failure, a check with no test files, a hung step. */
export function unattributed(code: number): StepFailure {
  return { code, attributable: false, failedFiles: [] };
}

function pathsWith(record: RunRecord, statuses: RunRecord['files'][number]['status'][]): string[] {
  return [...new Set(record.files.filter((f) => statuses.includes(f.status)).map((f) => f.path))].sort();
}

/**
 * True when the record names the file of each crash: a file crashed, and each runner pass that
 * exited with a code other than 0 has a failed or crashed file of its own. A pytest marker pass
 * that selects no test (exit 5) is no failure.
 */
function crashNamed(record: RunRecord): boolean {
  if (!record.files.some((f) => f.status === 'crash')) return false;
  const named = new Set(record.files.filter((f) => f.status === 'fail' || f.status === 'crash').map((f) => f.runner));
  return (record.runners ?? []).every((r) => r.exitCode === 0 || (r.marker !== undefined && r.exitCode === 5) || named.has(r.runner));
}

/**
 * The entry of a `lw test` run that exited `code` (not 0). A red run (exit 1) is attributable:
 * each runner wrote its results, and every failure is a failed test of a listed file. A crash
 * (exit 3) is attributable when the record names the file of each crash (`crashNamed`), and its
 * `failedFiles` hold the crashed and the failed files. An error (2: a guard, a plan or a service
 * error, or a target that failed as infrastructure) and a crash that names no file are not,
 * because a run of the files alone does not repeat them. A stopped run (143) lists its failed and
 * its unfinished files and is not attributable: the unfinished files have no result yet.
 */
export function testFailure(record: RunRecord | null, code: number): StepFailure {
  if (code === STOPPED_CODE && record?.status === 'stopped') {
    const listed = [...pathsWith(record, ['fail', 'crash']), ...pathsWith(record, ['unfinished'])];
    if (!listed.every(insidePath)) return unattributed(code);
    return { code, attributable: false, failedFiles: pathsWith(record, ['fail', 'crash']), unfinishedFiles: pathsWith(record, ['unfinished']) };
  }
  const named = (code === 1 && record?.status === 'red') || (code === 3 && record?.status === 'crash' && crashNamed(record));
  if (!named || record === null) return unattributed(code);
  const failed = pathsWith(record, ['fail', 'crash']);
  if (failed.length === 0 || !failed.every(insidePath)) return unattributed(code);
  return { code, attributable: true, failedFiles: failed };
}
