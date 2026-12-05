import type { Clock } from '@launchwrighthq/kernel';
import type { DbVitalsSink, VitalsPoolGauge, VitalsRole, VitalsSqlFamily } from '../../src/index.mts';

/** A vitals sink that keeps each note. */
export interface RecordingSink extends DbVitalsSink {
  readonly sql: Array<{ role: VitalsRole; family: VitalsSqlFamily; ms: number }>;
  readonly waits: Array<{ role: VitalsRole; ms: number }>;
  readonly pools: Map<VitalsRole, () => VitalsPoolGauge>;
}

export function recordingSink(): RecordingSink {
  const sql: RecordingSink['sql'] = [];
  const waits: RecordingSink['waits'] = [];
  const pools: RecordingSink['pools'] = new Map();
  return {
    sql,
    waits,
    pools,
    noteSql: (role, family, ms) => void sql.push({ role, family, ms }),
    noteCheckoutWait: (role, ms) => void waits.push({ role, ms }),
    registerPool: (role, reader) => void pools.set(role, reader),
  };
}

/**
 * A clock that moves `stepMs` on each read, so each timed call takes `stepMs`. The db package sits
 * below `@launchwrighthq/testing`, so it cannot import `fakeClock`.
 */
export function steppingClock(stepMs: number): Clock {
  let now = 0;
  return {
    now: () => (now += stepMs) - stepMs,
    date: () => new Date(now),
    sleep: () => Promise.resolve(),
  };
}
