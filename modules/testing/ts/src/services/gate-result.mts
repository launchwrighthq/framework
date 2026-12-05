// The gate result record: the one stdout line `verify: failures <json>` of a red `lw test`,
// `lw verify` or gate. `ah land-results` of the agent harness reads the last such line of a gate
// log, and the land command runs the probe on the failed files of the attributable steps.
import { insidePath, type RunRecord } from './record.mts';

export const GATE_RESULT_PREFIX = 'verify: failures ';

/** The exit code of a step that ran past its time budget, as `timeout(1)` reports it. */
export const HUNG_CODE = 124;

/** One failed step of a gate. */
export interface StepFailure {
  /** The exit code of the step. */
  code: number;
  /** True when `failedFiles` name every failure of the step, so a run of those files alone repeats it. */
  attributable: boolean;
  /** The failed test files, as paths from the project root. Empty when the step is not attributable. */
  failedFiles: string[];
}

/** The record line of the failed steps, by step name. A green run prints no record, so `steps` holds one entry or more. */
export function gateResultLine(steps: Record<string, StepFailure>): string {
  return `${GATE_RESULT_PREFIX}${JSON.stringify(steps)}`;
}

function isStepFailure(v: unknown): v is StepFailure {
  if (typeof v !== 'object' || v === null) return false;
  const s = v as Record<string, unknown>;
  return typeof s.code === 'number' && typeof s.attributable === 'boolean' && Array.isArray(s.failedFiles) && s.failedFiles.every((f) => typeof f === 'string');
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

/**
 * The entry of a `lw test` run that exited `code` (not 0). Only a red run (exit 1) is
 * attributable: each runner wrote its results, and every failure is a failed test of a listed
 * file. An error (2: a guard, a plan or a service error, or a target that failed as
 * infrastructure) and a crash (3) name no file, because a run of the files alone does not
 * repeat them with exit 1.
 */
export function testFailure(record: RunRecord | null, code: number): StepFailure {
  if (code !== 1 || record?.status !== 'red') return unattributed(code);
  const failed = record.files.filter((f) => f.status !== 'pass').map((f) => f.path);
  if (failed.length === 0 || !failed.every(insidePath)) return unattributed(code);
  return { code, attributable: true, failedFiles: [...new Set(failed)].sort() };
}
