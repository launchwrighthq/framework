// The probe states that the status app keeps between runs, and the events of each level change.
import type { Quota } from '../../drivers/status/contract.mts';
import { type ProbeFloors, type ProbeLevel, type ProbeLevels, nextLevels } from '../../services/levels.mts';
import { formatMoney, type Money } from '../../services/money.mts';
import type { StatusResult } from '../../services/monitor.mts';
import type { SupplierState } from '../schema.mts';
import type { StatusEvent } from './event.mts';

/** The last reading of a probe, as the board shows it. */
export interface ProbeReading {
  ok: boolean;
  balance?: Money;
  quota?: Quota;
  detail: string;
  /** The error code of a failed read, for example `ops.status.auth`. */
  error?: string;
}

/**
 * The state of one probe in the `states` column of `ops_status_message`. `ok` and `low` stay for a
 * reader of the older shape: `ok` is a read level of `ok`, `low` a balance level other than `ok`.
 */
export interface ProbeState extends SupplierState, ProbeLevels {
  /** Epoch ms of the last reading. */
  lastReadAt: number;
  reading: ProbeReading;
}

/** The two parts of a probe that each have an event key. */
export const PROBE_PARTS = ['balance', 'read'] as const;
export type ProbePart = (typeof PROBE_PARTS)[number];

/** The event key of one part of a probe, for example `probe.runpod/main.balance`. */
export const probeKey = (name: string, part: ProbePart): string => `probe.${name}.${part}`;

/**
 * The state of a probe as it is stored. A row of the older shape (`ok` and `low` only) becomes a
 * state with no reading time, so the next run probes it.
 */
export function storedState(s: SupplierState | undefined): ProbeState | undefined {
  if (s === undefined) return undefined;
  const p = s as Partial<ProbeState> & SupplierState;
  if (p.reading !== undefined && p.balance !== undefined && p.read !== undefined) return p as ProbeState;
  return {
    ok: s.ok,
    low: s.low,
    balance: s.low ? 'warning' : 'ok',
    read: s.ok ? 'ok' : 'warning',
    failRuns: 0,
    lastReadAt: 0,
    reading: { ok: s.ok, detail: 'not read yet' },
  };
}

/**
 * The state after one result. A failed read keeps the balance of the last good reading, so the
 * board still shows it.
 */
export function nextState(r: StatusResult, floors: ProbeFloors, before: ProbeState | undefined, now: number): ProbeState {
  const levels = nextLevels(r, floors, before);
  const reading: ProbeReading = {
    ok: r.ok,
    detail: r.detail,
    ...(r.balance === undefined ? (r.error !== undefined && before?.reading.balance ? { balance: before.reading.balance } : {}) : { balance: r.balance }),
    ...(r.quota === undefined ? {} : { quota: r.quota }),
    ...(r.error === undefined ? {} : { error: r.error }),
  };
  return { ok: levels.read === 'ok', low: levels.balance !== 'ok', ...levels, lastReadAt: now, reading };
}

const floorOf = (level: ProbeLevel, floors: ProbeFloors): number | undefined => (level === 'critical' ? floors.criticalBelow : floors.warnBelow);

/** The title of a firing event of one part. */
function firingTitle(name: string, part: ProbePart, level: ProbeLevel, s: ProbeState, floors: ProbeFloors): string {
  if (part === 'read') return `${name}: ${s.reading.detail}`;
  const floor = floorOf(level, floors);
  const balance = s.reading.balance ? formatMoney(s.reading.balance) : 'the balance';
  return floor === undefined ? `${name}: ${s.reading.detail}` : `${name}: ${balance} is below ${floor}`;
}

/** The title of a resolved event of one part. */
function resolvedTitle(name: string, part: ProbePart, s: ProbeState): string {
  if (part === 'read') return `${name} reads ok again`;
  return s.reading.balance ? `${name}: balance back to ${formatMoney(s.reading.balance)}` : `${name}: balance ok again`;
}

/**
 * The events of the level changes from `before` to `after`: one per part whose level changed.
 * A new level other than `ok` fires at that severity. A part back at `ok` resolves at the severity
 * it had. A probe with no earlier state counts as `ok`, so a first run reports faults only.
 */
export function probeEvents(name: string, before: ProbeState | undefined, after: ProbeState, floors: ProbeFloors): StatusEvent[] {
  const events: StatusEvent[] = [];
  for (const part of PROBE_PARTS) {
    const was = before?.[part] ?? 'ok';
    const now = after[part];
    if (was === now) continue;
    const base = { source: 'probe', key: probeKey(name, part), body: after.reading.detail, labels: { probe: name } };
    if (now !== 'ok') {
      events.push({ ...base, severity: now, state: 'firing', title: firingTitle(name, part, now, after, floors) });
    } else if (was !== 'ok') {
      events.push({ ...base, severity: was, state: 'resolved', title: resolvedTitle(name, part, after) });
    }
  }
  return events;
}
