// The acquisition cards: users by engine, social network, source or channel, New or Active, with
// one bucket per hour or day. The buckets come from the custom sources of `STATS`.
import { analyticsEvents as ev } from '@launchwrighthq/analytics';
import type { Db } from '@launchwrighthq/db';
import type { ReadRow, StatsEngine } from '@launchwrighthq/stats';
import { sql } from 'drizzle-orm';
import { audienceAcquisitions as acq } from '../schema.mts';
import type { RangeWindow } from './ranges.mts';
import { inTenants } from './tenant-scope.mts';
import { ACQUISITIONS_SOURCE, ACTIVE_DAYS_SOURCE, ACTIVE_EVENT } from './stat-sources.mts';

export const ACQUISITION_BYS = ['engine', 'social', 'source', 'channel'] as const;
export type AcquisitionBy = (typeof ACQUISITION_BYS)[number];
export const ACQUISITION_MODES = ['new', 'active'] as const;
export type AcquisitionMode = (typeof ACQUISITION_MODES)[number];

export interface FigureRow {
  key: string;
  value: number;
  /** `value / total`, 0 with no total. */
  share: number;
}

export interface AcquisitionFigures {
  by: AcquisitionBy;
  mode: AcquisitionMode;
  grain: 'hour' | 'day';
  from: string;
  to: string;
  total: number;
  rows: FigureRow[];
  /** One entry per hour or day of the window, oldest first, with the value of each row key. */
  buckets: Array<{ at: string; values: Record<string, number> }>;
}

/** The dim filter and the grouping dim of each `by`. */
type Dim = 'source' | 'channel';

const SLICES: Record<AcquisitionBy, { where?: Partial<Record<Dim, string>>; dim: Dim }> = {
  engine: { where: { source: 'search' }, dim: 'channel' },
  social: { where: { source: 'social' }, dim: 'channel' },
  source: { dim: 'source' },
  channel: { dim: 'channel' },
};

const STEP_MS = { hour: 3_600_000, day: 86_400_000 } as const;

/** Rows sorted by value, then by key in code point order, with their share of the total. */
export function rankRows(values: ReadonlyMap<string, number>): { total: number; rows: FigureRow[] } {
  const total = [...values.values()].reduce((n, v) => n + v, 0);
  const byKey = (x: string, y: string): number => (x < y ? -1 : x > y ? 1 : 0);
  const rows = [...values.entries()]
    .filter(([, v]) => v > 0)
    .map(([key, value]) => ({ key, value, share: total === 0 ? 0 : Math.round((value / total) * 10_000) / 10_000 }))
    .sort((a, b) => b.value - a.value || byKey(a.key, b.key));
  return { total, rows };
}


/** The figures of one acquisition card over `tenantIds`. */
export async function acquisitionFigures(
  deps: { db: Db; stats: StatsEngine },
  q: { by: AcquisitionBy; mode: AcquisitionMode; window: RangeWindow; tenantIds: readonly string[] },
): Promise<AcquisitionFigures> {
  const slice = SLICES[q.by];
  const { from, to, grain } = q.window;
  const rows: Array<ReadRow<AcquisitionMode, Dim>> = [];
  for (const tenantId of q.tenantIds) {
    const answer = await deps.stats.read<AcquisitionMode, Dim>(q.mode === 'new' ? ACQUISITIONS_SOURCE : ACTIVE_DAYS_SOURCE, {
      tenantId,
      measures: [q.mode],
      from,
      to,
      grain,
      groupBy: [slice.dim],
      ...(slice.where === undefined ? {} : { where: slice.where }),
    });
    rows.push(...answer.current);
  }
  const step = STEP_MS[grain];
  const buckets = new Map<number, Record<string, number>>();
  for (let at = Math.floor(from.getTime() / step) * step; at < to.getTime(); at += step) buckets.set(at, {});
  const summed = new Map<string, number>();
  for (const row of rows) {
    const key = row[slice.dim] ?? '';
    const value = row[q.mode];
    const at = (row.at as Date).getTime();
    const values = buckets.get(at) ?? {};
    values[key] = (values[key] ?? 0) + value;
    buckets.set(at, values);
    summed.set(key, (summed.get(key) ?? 0) + value);
  }
  const ranked = rankRows(q.mode === 'new' ? summed : await activeUsers(deps.db, q.by, from, to, q.tenantIds));
  return {
    by: q.by,
    mode: q.mode,
    grain,
    from: from.toISOString(),
    to: to.toISOString(),
    ...ranked,
    buckets: [...buckets.entries()].sort(([a], [b]) => a - b).map(([at, values]) => ({ at: new Date(at).toISOString(), values })),
  };
}

/**
 * Distinct users with an active day in `[from, to)`, by the key of `by`. A day counts a user once; a
 * range too. The distinct actors come first, so the join and the count read one row per user, not
 * one per active day: on 50 000 users over 90 days, 50 000 rows instead of 350 000.
 */
async function activeUsers(db: Db, by: AcquisitionBy, from: Date, to: Date, tenantIds: readonly string[]): Promise<Map<string, number>> {
  if (tenantIds.length === 0) return new Map();
  const slice = SLICES[by];
  const key = slice.dim === 'source' ? sql`coalesce(a.source, 'unknown')` : sql`coalesce(a.channel, 'unknown')`;
  const only = slice.where === undefined ? sql`` : sql` where a.source = ${slice.where.source}`;
  const result = await db.execute(sql`
    select ${key} as key, count(*)::int as n
    from (select distinct ${ev.actorId} as actor from ${ev}
      where ${ev.name} = ${ACTIVE_EVENT} and ${ev.at} >= ${from} and ${ev.at} < ${to} and ${inTenants(ev.tenantId, tenantIds)}) e
    left join ${acq} a on a.user_id::text = e.actor${only}
    group by 1`);
  return new Map((result as unknown as { rows: Array<{ key: string; n: number }> }).rows.map((r) => [r.key, Number(r.n)]));
}
