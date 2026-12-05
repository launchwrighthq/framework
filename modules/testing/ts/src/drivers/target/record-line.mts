// The result of a run that prints its record line last: the `local` target, the
// `fake` target, and the log of the `actions` target.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { RunRecord } from '../../services/record.mts';
import { decodeRecordLine, RECORD_LINE_PREFIX } from '../../services/report.mts';
import type { TargetResult } from './contract.mts';

/** True for the record line of a run. */
export function isRecordLine(line: string): boolean {
  return line.includes(RECORD_LINE_PREFIX);
}

/** The record of the last record line in `lines`, or null. A line may carry a prefix, as an Actions log line does. */
export function lastRecordOf(lines: string[]): RunRecord | null {
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i] as string;
    const at = line.indexOf(RECORD_LINE_PREFIX);
    if (at === -1) continue;
    const record = decodeRecordLine(line.slice(at));
    if (record !== null) return record;
  }
  return null;
}

/** `infra bad-record`: the run printed a record that fails the checks of `parseRunRecord`. Nothing is written. */
export function badRecord(err: LaunchwrightError): TargetResult {
  return { kind: 'infra', code: 'bad-record', message: `the run printed a record that lw test refuses: ${err.message}` };
}

/** The last output line that is no record line: the reason a run gave. */
function reasonOf(lines: string[]): string {
  const said = lines.filter((l) => l.trim() !== '' && !isRecordLine(l));
  return said.at(-1)?.trim() ?? 'the run printed nothing';
}

/**
 * The result of a run from its exit code and its output lines. The last record line
 * decides. No record line is `infra no-record`, and a code that differs from the record's code is
 * `infra exit-mismatch`.
 */
export function resultOf(code: number, lines: string[]): TargetResult {
  let record: RunRecord | null;
  try {
    record = lastRecordOf(lines);
  } catch (err) {
    if (err instanceof LaunchwrightError && err.code === 'testing.record') return badRecord(err);
    throw err;
  }
  if (record === null) return { kind: 'infra', code: 'no-record', message: `the run exited ${code} and printed no ${RECORD_LINE_PREFIX} line: ${reasonOf(lines)}` };
  if (code !== record.exitCode) return { kind: 'infra', code: 'exit-mismatch', message: `the run exited ${code}, and its record says ${record.exitCode}` };
  return { kind: 'ran', code: record.exitCode, record };
}

/** The result with the target name in its record: the record of a remote run says `local`. */
export function named(result: TargetResult, target: string): TargetResult {
  return result.kind === 'ran' ? { ...result, record: { ...result.record, target } } : result;
}
