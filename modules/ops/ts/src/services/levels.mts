// The level of a probe reading: its balance against the two floors, and its read result.
import type { Severity } from '../drivers/alerts/contract.mts';
import { toMajor } from './money.mts';
import type { StatusResult } from './monitor.mts';

/** `ok`, or the severity of the fault. */
export type ProbeLevel = 'ok' | Severity;

/** The floors of one probe in major units. `ownFloor` makes them replace the floor of the driver. */
export interface ProbeFloors {
  warnBelow?: number;
  criticalBelow?: number;
  ownFloor: boolean;
}

/**
 * The two levels of a probe and the count of failed reads in a row. `balance` covers a reading
 * that carries a balance. `read` covers a probe that could not read the account, and an account
 * state that needs a person, such as a locked server.
 */
export interface ProbeLevels {
  balance: ProbeLevel;
  read: ProbeLevel;
  failRuns: number;
}

/** The probe errors that mean a person must act now: the key or the payment. */
export const CRITICAL_ERRORS: ReadonlySet<string> = new Set(['ops.status.auth', 'ops.status.billing']);

/** Other failed reads stay `info` until this many runs in a row fail, then they are `warning`. */
export const FAIL_RUNS_TO_WARN = 3;

const RANK: Record<ProbeLevel, number> = { ok: 0, info: 1, warning: 2, critical: 3 };

/** The higher of two levels. */
export const worse = (a: ProbeLevel, b: ProbeLevel): ProbeLevel => (RANK[a] >= RANK[b] ? a : b);

/** The level of a balance against the floors. A driver that reads not ok counts unless `ownFloor`. */
function balanceLevel(r: StatusResult, floors: ProbeFloors): ProbeLevel {
  if (r.balance === undefined) return 'ok';
  const major = toMajor(r.balance);
  if (floors.criticalBelow !== undefined && major < floors.criticalBelow) return 'critical';
  if (floors.warnBelow !== undefined && major < floors.warnBelow) return 'warning';
  return r.ok || floors.ownFloor ? 'ok' : 'warning';
}

/**
 * The levels after one reading. A failed read keeps the balance level of `before`, because it
 * says nothing new about the balance. A rejected key or payment is `critical` at once.
 */
export function nextLevels(r: StatusResult, floors: ProbeFloors, before?: ProbeLevels): ProbeLevels {
  if (r.error !== undefined) {
    const failRuns = (before?.failRuns ?? 0) + 1;
    const read: ProbeLevel = CRITICAL_ERRORS.has(r.error) ? 'critical' : failRuns >= FAIL_RUNS_TO_WARN ? 'warning' : 'info';
    return { balance: before?.balance ?? 'ok', read, failRuns };
  }
  return { balance: balanceLevel(r, floors), read: r.ok || r.balance !== undefined ? 'ok' : 'warning', failRuns: 0 };
}
