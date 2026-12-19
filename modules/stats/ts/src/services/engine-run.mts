// One run of one source, inside the transaction of the caller: reset on a new version or
// fingerprint, count the trailing hours, the marked and touched hours and a backfill step again,
// hand the projection to the driver, then write the state.
import type { Db } from '@launchwrighthq/db';
import { type Clock, LaunchwrightError } from '@launchwrighthq/kernel';
import { type SQL, type SQLWrapper, sql } from 'drizzle-orm';
import type { StatsDriver } from '../drivers/stats/contract.mts';
import { daySpans, resultRows } from '../drivers/stats/postgres-write.mts';
import { DAY_MS, floorHour, type StatSource, type StatWindow } from './types.mts';
import { dimWarnings, dropMarks, fingerprintOf, isCurrent, type Mark, oldestOpenStart, readMarks, readState, type StateRow, triggerStateOf, writeState } from './engine-state.mts';
import { afterCut, earliest, hourWindows, latest, retentionCut, trailingStart } from './engine-windows.mts';

/** How far before the last run's oldest open transaction a `touched` query starts. */
const TOUCHED_MARGIN_MS = 60_000;

export interface RunEnv {
  clock: Clock;
  driver: StatsDriver;
  maxDimValues: number;
}

export interface RunReport {
  source: string;
  rows: number;
  complete: boolean;
  coveredFrom: Date;
  ms: number;
}

/** What one run counts again, and the coverage after it. */
interface Span {
  /** The start of the trailing window. */
  start: Date;
  coveredFrom: Date;
  complete: boolean;
}

/** The projection of every window, one UNION ALL. */
export function unionOf(windows: readonly StatWindow[], part: (w: StatWindow) => SQLWrapper | null): SQL | null {
  const parts = windows.flatMap((w) => {
    const q = part(w);
    return q === null ? [] : [sql`(${q})`];
  });
  return parts.length === 0 ? null : sql.join(parts, sql` union all `);
}

/** Throws `stats.trigger.missing` or `stats.trigger.stale` for a declared rollup whose trigger is not current. */
async function checkTrigger(tx: Db, source: StatSource): Promise<void> {
  const state = await triggerStateOf(tx, source);
  if (state === 'ok' || state === 'none') return;
  throw new LaunchwrightError(`stats.trigger.${state}`, `Rollup "${source.key}": its trigger is ${state}. Run \`lw stats triggers\`, then \`lw db migrate\`.`, {
    context: { source: source.key, trigger: state },
  });
}

/** The span before the backfill. A reset with buckets kept before the cut counts again from the cut, so the coverage stays one span. */
function spanOf(now: Date, source: StatSource, current: StateRow | null, stored: StateRow | null, cut: Date | null, open: Date | null): Span {
  const trail = trailingStart(now, source.trailingHours, earliest(open, stored?.touchedFrom ?? null));
  if (current !== null) {
    const start = latest(current.coveredTo < trail ? floorHour(current.coveredTo) : trail, cut);
    return { start, coveredFrom: earliest(current.coveredFrom, start) as Date, complete: current.complete };
  }
  if (cut !== null && stored !== null && stored.coveredFrom < cut && stored.coveredTo >= cut) {
    return { start: earliest(trail, cut) as Date, coveredFrom: stored.coveredFrom, complete: false };
  }
  const start = latest(trail, cut);
  return { start, coveredFrom: start, complete: false };
}

/** The marked and touched hours inside the coverage, after the cut and before the trailing window. */
async function lateWindows(tx: Db, source: StatSource, current: StateRow | null, marks: readonly Mark[], span: Span, cut: Date | null, now: Date): Promise<StatWindow[]> {
  const from = latest(span.coveredFrom, cut);
  const hours = marks.map((m) => m.hour);
  if (source.touched !== undefined && current !== null) {
    const since = new Date(current.touchedFrom.getTime() - TOUCHED_MARGIN_MS);
    const result = await tx.execute(sql`select distinct t.hour as hour from (${source.touched(tx, since, now)}) as t where t.hour is not null`);
    hours.push(...resultRows<{ hour: Date | string }>(result).map((r) => new Date(r.hour)));
  }
  return hourWindows(hours, from, span.start);
}

/** One backfill step of `backfillDays` before the coverage, down to the first fact or the cut. */
async function backfill(tx: Db, source: StatSource, span: Span, cut: Date | null): Promise<{ window: StatWindow | null; coveredFrom: Date; complete: boolean }> {
  if (span.complete) return { window: null, coveredFrom: span.coveredFrom, complete: true };
  const first = await source.first(tx);
  const floor = latest(first === null ? span.coveredFrom : floorHour(first), cut);
  const step = latest(new Date(span.coveredFrom.getTime() - source.backfillDays * DAY_MS), floor);
  if (step >= span.coveredFrom) return { window: null, coveredFrom: span.coveredFrom, complete: span.coveredFrom <= floor };
  return { window: { from: step, to: span.coveredFrom }, coveredFrom: step, complete: step <= floor };
}

/** Hands the projection of `windows` and the person rows of their whole UTC days to the driver. Gives the rows it wrote. */
async function recount(env: RunEnv, tx: Db, source: StatSource, windows: readonly StatWindow[], rows: SQL): Promise<number> {
  let written = await env.driver.apply(tx, source, windows, rows);
  const days = daySpans(windows);
  const people = unionOf(days, (d) => source.peopleRows(tx, d));
  if (people !== null) written += await env.driver.applyPeople(tx, source, days, people);
  return written;
}

/** One run of `source` in the transaction `tx`. */
export async function runSource(env: RunEnv, tx: Db, source: StatSource): Promise<RunReport> {
  const started = env.clock.now();
  const now = env.clock.date();
  await checkTrigger(tx, source);
  const fingerprint = await fingerprintOf(source);
  const stored = await readState(tx, source.key);
  const current = isCurrent(stored, source, fingerprint) ? stored : null;
  const cut = retentionCut(now, source.retainedDays);
  if (current === null) await env.driver.reset(tx, source, cut === null ? {} : { keepBefore: cut });
  const open = await oldestOpenStart(tx);
  const span = spanOf(now, source, current, stored, cut, open);
  const marks = await readMarks(tx, source.key);
  const late = await lateWindows(tx, source, current, marks, span, cut, now);
  const step = await backfill(tx, source, span, cut);
  const windows = afterCut([{ from: span.start, to: now }, ...late, ...(step.window === null ? [] : [step.window])], cut);
  const rows = unionOf(windows, (w) => source.rows(tx, w)) as SQL;
  const written = await recount(env, tx, source, windows, rows);
  const warnings = await dimWarnings(tx, source, rows, env.maxDimValues);
  await dropMarks(tx, source.key, marks, now, cut);
  const ms = env.clock.now() - started;
  await writeState(tx, {
    source: source.key,
    kind: source.kind,
    version: source.version,
    fingerprint,
    coveredFrom: step.coveredFrom,
    coveredTo: now,
    complete: step.complete,
    touchedFrom: earliest(open, now) as Date,
    lastRunAt: now,
    lastRows: written,
    lastMs: ms,
    warnings,
  });
  return { source: source.key, rows: written, complete: step.complete, coveredFrom: step.coveredFrom, ms };
}
