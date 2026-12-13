// The report of a `lw test` run and the record line of a remote run.
import { skipLine, workerLine } from '../vitest/services/reporter.mts';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { type FileResult, parseRunRecord, type RunRecord, type RunnerReport, STOPPED_CODE } from './record.mts';

/** A remote run prints its record as the last line: this prefix, then the record JSON in base64. */
export const RECORD_LINE_PREFIX = '::lw-test-record::';

const SLOWEST = 10;

/** The statuses whose run `lw test --failed` repeats: a failed, a crashed or an unfinished file. */
export const RERUN_STATUSES: readonly RunRecord['status'][] = ['red', 'crash', 'stopped'];

function seconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)}s`;
}

function runnerState(files: FileResult[], passes: RunnerReport[]): string {
  if (files.some((f) => f.status === 'unfinished')) return 'stop';
  if (files.some((f) => f.status === 'crash')) return 'crash';
  if (files.some((f) => f.status === 'fail')) return 'fail';
  return passes.some((p) => p.exitCode !== 0) ? 'error' : 'ok';
}

function runnerLines(rec: RunRecord): string[] {
  const out: string[] = [];
  const runners = rec.runners ?? [];
  for (const name of ['vitest', 'pytest', 'playwright'] as const) {
    const passes = runners.filter((r) => r.runner === name);
    const files = rec.files.filter((f) => f.runner === name);
    if (passes.length === 0 && files.length === 0) continue;
    const tests = files.reduce((sum, f) => sum + f.tests, 0);
    const ms = passes.reduce((sum, p) => sum + p.durationMs, 0);
    out.push(`${name.padEnd(8)} ${runnerState(files, passes).padEnd(5)} ${tests} tests  ${files.length} files  ${seconds(ms)}`);
    for (const p of passes.filter((x) => x.marker !== undefined)) out.push(`  pass -m "${p.marker}" with ${p.workers ?? '?'} workers: exit ${p.exitCode}`);
    for (const f of files) {
      if (f.status === 'crash') out.push(`  CRASH ${f.path}: the worker stopped while it ran this file`);
      for (const failure of f.failures) out.push(`  FAIL ${failure.startsWith(f.path) ? failure : `${f.path} > ${failure}`}`);
    }
    const unfinished = files.filter((f) => f.status === 'unfinished').length;
    if (unfinished > 0) out.push(`  UNFINISHED ${unfinished} files: the run stopped before they ended`);
    for (const p of passes) for (const line of p.tail) out.push(`       ${line}`);
  }
  return out;
}

/** The report lines: plan and seed, workers, skips, one line per runner, the slowest files, warnings, verdict. */
export function formatReport(rec: RunRecord): string {
  const dependents = rec.plan.packages.filter((p) => p.why.startsWith('depends on ')).length;
  const slowest = [...rec.files]
    .sort((a, b) => b.durationMs - a.durationMs || (a.path < b.path ? -1 : 1))
    .slice(0, SLOWEST)
    .map((f) => `${f.path} ${seconds(f.durationMs)}`);
  const total = rec.durationMs ?? (rec.runners ?? []).reduce((sum, r) => sum + r.durationMs, 0);
  const rerun = RERUN_STATUSES.includes(rec.status) ? '   re-run: lw test --failed' : '';
  return [
    `lw test: ${rec.plan.reason}; plan ${rec.plan.packages.length} packages${dependents > 0 ? ` (+${dependents} dependents)` : ''}; seed ${rec.seed}`,
    workerLine(rec.workers),
    skipLine({ skips: rec.skips, xfails: rec.xfails, seed: rec.seed, workers: rec.workers }),
    ...runnerLines(rec),
    ...(slowest.length > 0 ? [`slowest files: ${slowest.join(', ')}`] : []),
    ...rec.warnings.map((w) => `warning: ${w}`),
    `lw test: ${rec.status} in ${seconds(total)}${rerun}`,
  ].join('\n');
}

/** The last line of a remote run: the prefix and the record JSON in base64, on one line. */
export function encodeRecordLine(rec: RunRecord): string {
  return `${RECORD_LINE_PREFIX}${Buffer.from(JSON.stringify(rec), 'utf8').toString('base64')}`;
}

function isRecord(v: unknown): v is RunRecord {
  if (typeof v !== 'object' || v === null) return false;
  const r = v as Record<string, unknown>;
  return (
    typeof r.id === 'string' &&
    typeof r.started === 'string' &&
    typeof r.seed === 'number' &&
    typeof r.plan === 'object' &&
    r.plan !== null &&
    Array.isArray(r.files) &&
    typeof r.status === 'string' &&
    [0, 1, 2, 3, STOPPED_CODE].includes(r.exitCode as number)
  );
}

/** The longest record line that `decodeRecordLine` reads: 64 MiB of base64. */
const RECORD_LINE_MAX = 64 * 1024 * 1024;

/**
 * The record of a record line, or null for any other line and for a line that holds no record.
 * A record can come from another machine: a record whose fields fail the checks of
 * `parseRunRecord`, or a line over 64 MiB, throws LaunchwrightError `testing.record`.
 */
export function decodeRecordLine(line: string): RunRecord | null {
  const text = line.trim();
  if (!text.startsWith(RECORD_LINE_PREFIX)) return null;
  if (text.length > RECORD_LINE_MAX) throw new LaunchwrightError('testing.record', `the run record line holds ${text.length} characters, more than ${RECORD_LINE_MAX}.`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(text.slice(RECORD_LINE_PREFIX.length), 'base64').toString('utf8'));
  } catch (cause) {
    if (cause instanceof SyntaxError) return null;
    throw cause;
  }
  return isRecord(parsed) ? parseRunRecord(parsed) : null;
}

/**
 * The record of a record file that `--args-from-env` wrote. `source` names the file in an error.
 * A file over 64 MiB, a file with no JSON, or a record that fails the checks of `parseRunRecord`
 * throws LaunchwrightError `testing.record`.
 */
export function decodeRecordFile(text: string, source: string): RunRecord {
  if (text.length > RECORD_LINE_MAX) throw new LaunchwrightError('testing.record', `${source} holds ${text.length} characters, more than ${RECORD_LINE_MAX}.`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (cause) {
    if (!(cause instanceof SyntaxError)) throw cause;
    throw new LaunchwrightError('testing.record', `${source} is not valid JSON.`, { cause });
  }
  if (!isRecord(parsed)) throw new LaunchwrightError('testing.record', `${source} holds no run record.`);
  return parseRunRecord(parsed);
}
