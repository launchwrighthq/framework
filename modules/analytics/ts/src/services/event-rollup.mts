// The event rollup: tracked events counted per tenant, UTC hour, name and up to 3 props, as a
// declared rollup of `stats`. `series` reads the rollup that the provider registers.
import { tenantScope } from '@launchwrighthq/db';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { count, type DeclaredRollup, type DimSource, rollupOf, type StatsEngine } from '@launchwrighthq/stats';
import { inArray, sql } from 'drizzle-orm';
import { analyticsEvents as ev } from '../schema/index.mts';
import type { Bucket, SeriesPoint, SeriesQuery } from './types.mts';

/** The key of the event rollup that the provider registers on `STATS`. */
export const EVENTS_ROLLUP = 'analytics-events';

const MAX_PROP_DIMS = 3;
const PROP = /^[A-Za-z_][A-Za-z0-9_]{0,62}$/;
const BUCKET_MS: Record<Bucket, number> = { hour: 3_600_000, day: 86_400_000 };

/**
 * A declared rollup over `analytics_events`: measure `events` (one per event), dim `name` and one
 * dim per prop of `dims` (the text of `props ->> '<prop>'`). `names` keeps only those events.
 * Throws `analytics.rollup.dims` for more than 3 props, a bad prop name or the prop `name`.
 */
export function eventRollup<const P extends string = never>(o: { key: string; names?: readonly string[]; dims?: readonly P[] }): DeclaredRollup<'events', 'name' | P> {
  const props = [...new Set(o.dims ?? [])];
  if (props.length > MAX_PROP_DIMS || props.some((p) => !PROP.test(p) || p === 'name')) {
    throw new LaunchwrightError('analytics.rollup.dims', `Event rollup "${o.key}" has bad dims. Give at most ${MAX_PROP_DIMS} prop names of letters, digits and _, other than "name".`, {
      context: { source: o.key, dims: props },
    });
  }
  const dims: Record<string, DimSource> = { name: ev.name };
  for (const p of props) dims[p] = sql`${ev.props} ->> ${p}`;
  return rollupOf(ev, {
    key: o.key,
    at: ev.at,
    where: o.names === undefined ? undefined : inArray(ev.name, [...o.names]),
    dims: dims as Record<'name' | P, DimSource>,
    measures: { events: count() },
  });
}

function checkBucket(bucket: Bucket): void {
  if (!Object.hasOwn(BUCKET_MS, bucket)) {
    throw new LaunchwrightError('analytics.rollup.bucket', `Series bucket "${String(bucket)}" is not "hour" or "day".`, { context: { bucket } });
  }
}

function checkRange(from: Date, to: Date): void {
  const ok = (d: Date) => d instanceof Date && !Number.isNaN(d.getTime());
  if (!ok(from) || !ok(to) || from.getTime() >= to.getTime()) {
    throw new LaunchwrightError('analytics.rollup.range', 'A series range needs valid dates with from before to.', {
      context: { from: String(from), to: String(to) },
    });
  }
}

/** The UTC start of the first bucket at or after `at`. */
const bucketCeil = (at: Date, bucket: Bucket): Date => new Date(Math.ceil(at.getTime() / BUCKET_MS[bucket]) * BUCKET_MS[bucket]);

/** The dim filter of `dims` as text, the way `props ->> '<prop>'` gives it. Throws `analytics.series.dim` for a prop the rollup does not count by. */
function whereOf(dims: Record<string, unknown>, eventDims: readonly string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [prop, value] of Object.entries(dims)) {
    if (!eventDims.includes(prop) || (value !== null && typeof value === 'object')) {
      throw new LaunchwrightError('analytics.series.dim', `Series dim "${prop}" is not a prop of config analytics.eventDims, or its value is not a string, a number or a boolean.`, {
        context: { dim: prop, eventDims },
      });
    }
    out[prop] = value === null || value === undefined ? '' : String(value);
  }
  return out;
}

/**
 * The event counts of one name per bucket whose start is in `[from, to)`, through `STATS.read` on
 * the rollup `analytics-events`. A bucket with no event gives no point.
 */
export async function eventSeries(stats: StatsEngine, q: SeriesQuery, eventDims: readonly string[]): Promise<SeriesPoint[]> {
  checkBucket(q.bucket);
  checkRange(q.from, q.to);
  tenantScope(q.tenantId);
  const where = { ...whereOf(q.dims ?? {}, eventDims), name: q.name };
  const from = bucketCeil(q.from, q.bucket);
  const to = bucketCeil(q.to, q.bucket);
  if (from.getTime() >= to.getTime()) return [];
  const answer = await stats.read<'events', string>(EVENTS_ROLLUP, { tenantId: q.tenantId, measures: ['events'], from, to, grain: q.bucket, where });
  return answer.current.filter((r) => r.events > 0).map((r) => ({ bucketStart: r.at as Date, count: r.events }));
}
