// Rollups: event counts per tenant, name, hour or day, and dims, written with one upsert per group.
import { type Db, scopedQuery, tenantScope } from '@launchwrighthq/db';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { and, asc, eq, gte, lt, type SQL, sql } from 'drizzle-orm';
import { analyticsEvents as ev, analyticsRollups as ru } from '../schema/index.mts';
import type { Bucket, RollupResult, SeriesPoint, SeriesQuery } from './types.mts';

const BUCKET_MS: Record<Bucket, number> = { hour: 3_600_000, day: 86_400_000 };

function checkBucket(bucket: Bucket): void {
  if (!Object.hasOwn(BUCKET_MS, bucket)) {
    throw new LaunchwrightError('analytics.rollup.bucket', `Rollup bucket "${String(bucket)}" is not "hour" or "day".`, { context: { bucket } });
  }
}

function checkRange(from: Date, to: Date): void {
  const ok = (d: Date) => d instanceof Date && !Number.isNaN(d.getTime());
  if (!ok(from) || !ok(to) || from.getTime() >= to.getTime()) {
    throw new LaunchwrightError('analytics.rollup.range', 'A rollup range needs valid dates with from before to.', {
      context: { from: String(from), to: String(to) },
    });
  }
}

/** The UTC start of the bucket that holds `at`. */
export function bucketStart(at: Date, bucket: Bucket): Date {
  const ms = BUCKET_MS[bucket];
  return new Date(Math.floor(at.getTime() / ms) * ms);
}

/** The UTC start of the first bucket at or after `at`. */
export function bucketCeil(at: Date, bucket: Bucket): Date {
  const ms = BUCKET_MS[bucket];
  return new Date(Math.ceil(at.getTime() / ms) * ms);
}

const id = (name: string) => sql.identifier(name);

/** The dims of a total row. */
const TOTAL = sql`'{}'::jsonb`;

/**
 * Recounts the events of `[from, to)`, widened to whole buckets, into `analytics_rollups`. The
 * upsert sets the count, so a second run over the same range writes the same rows. Each event name
 * gets a total row with `dims` `{}`. `dimmed` names the events that also get one row per value of
 * their dims. A total never sums dim rows, so two processes with other dims cannot count twice.
 */
export async function runRollup(
  db: Db,
  from: Date,
  to: Date,
  bucket: Bucket,
  dimmed: Array<{ name: string; dims: readonly string[] }>,
  opts: { tenantId?: string } = {},
): Promise<RollupResult> {
  checkBucket(bucket);
  checkRange(from, to);
  const start = bucketStart(from, bucket);
  const end = bucketCeil(to, bucket);
  const tenant = opts.tenantId === undefined ? undefined : tenantScope(opts.tenantId).of(ev);
  const window = and(gte(ev.at, start), lt(ev.at, end), tenant);

  const groups: Array<{ where: SQL | undefined; dims: SQL }> = [{ where: window, dims: TOTAL }];
  for (const d of dimmed) {
    groups.push({
      where: and(window, eq(ev.name, d.name)),
      dims: sql`jsonb_build_object(${sql.join(
        d.dims.map((k) => sql`${k}::text, ${ev.props} -> ${k}::text`),
        sql`, `,
      )})`,
    });
  }

  const target = id(db.tableName('analytics', 'rollups'));
  const truncated = sql`date_trunc(${bucket}::text, ${ev.at} at time zone 'UTC') at time zone 'UTC'`;
  let rows = 0;
  await db.transaction(async (tx) => {
    for (const g of groups) {
      const result = await tx.execute(sql`
        insert into ${target} (${id(ru.id.name)}, ${id(ru.tenantId.name)}, ${id(ru.name.name)}, ${id(ru.bucket.name)},
          ${id(ru.bucketStart.name)}, ${id(ru.dimsHash.name)}, ${id(ru.dims.name)}, ${id(ru.count.name)}, ${id(ru.updatedAt.name)})
        select gen_random_uuid(), s.tenant_id, s.name, ${bucket}::text, s.bucket_start, md5(s.dims::text), s.dims, count(*), now()
        from (
          select ${ev.tenantId} as tenant_id, ${ev.name} as name, ${truncated} as bucket_start, ${g.dims} as dims
          from ${ev} where ${g.where}
        ) s
        group by s.tenant_id, s.name, s.bucket_start, s.dims
        on conflict (${id(ru.tenantId.name)}, ${id(ru.name.name)}, ${id(ru.bucket.name)}, ${id(ru.bucketStart.name)}, ${id(ru.dimsHash.name)})
        do update set ${id(ru.count.name)} = excluded.${id(ru.count.name)}, ${id(ru.dims.name)} = excluded.${id(ru.dims.name)}, ${id(ru.updatedAt.name)} = now()
        returning 1
      `);
      rows += (result as { rows: unknown[] }).rows.length;
    }
  });
  return { bucket, from: start, to: end, rows };
}

/**
 * The rollup counts of one event name per bucket in `[from, to)`. Without `dims` (or with `{}`):
 * the total rows. With `dims`: the sum of the dim rows that hold those values.
 */
export async function readSeries(db: Db, q: SeriesQuery): Promise<SeriesPoint[]> {
  checkBucket(q.bucket);
  checkRange(q.from, q.to);
  const where = scopedQuery(db, ru, tenantScope(q.tenantId)).where(
    eq(ru.name, q.name),
    eq(ru.bucket, q.bucket),
    gte(ru.bucketStart, q.from),
    lt(ru.bucketStart, q.to),
    q.dims === undefined || Object.keys(q.dims).length === 0
      ? sql`${ru.dims} = ${TOTAL}`
      : and(sql`${ru.dims} @> ${JSON.stringify(q.dims)}::jsonb`, sql`${ru.dims} <> ${TOTAL}`),
  );
  const rows = await db
    .select({ bucketStart: ru.bucketStart, count: sql<string>`sum(${ru.count})` })
    .from(ru)
    .where(where)
    .groupBy(ru.bucketStart)
    .orderBy(asc(ru.bucketStart));
  return rows.map((r) => ({ bucketStart: r.bucketStart, count: Number(r.count) }));
}
