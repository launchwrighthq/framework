// The rollup sources of audience on `STATS`: new users and active days, by source and channel.
// Rollup keys take no dot, so the keys are `audience-acquisitions` and `audience-active-days`.
import { analyticsEvents as ev, type RollupSource } from '@launchwrighthq/analytics';
import type { Db } from '@launchwrighthq/db';
import { sql } from 'drizzle-orm';
import { audienceAcquisitions as acq } from '../schema.mts';

/** The analytics event of one active day of a user. */
export const ACTIVE_EVENT = 'auth.user.active';
export const ACQUISITIONS_SOURCE = 'audience-acquisitions';
export const ACTIVE_DAYS_SOURCE = 'audience-active-days';

function firstOf(rows: unknown): Date | null {
  const first = (rows as { rows: Array<{ first: string | Date | null }> }).rows[0]?.first ?? null;
  return first === null ? null : new Date(first);
}

/** Measure `new`: one per acquisition record at the creation time of its user. Dims `source`, `channel`. */
export const acquisitionsSource: RollupSource = {
  key: ACQUISITIONS_SOURCE,
  version: 1,
  dims: ['source', 'channel'],
  measures: ['new'],
  rows: (_db, w) =>
    sql`select ${acq.tenantId} as tenant_id, date_trunc('hour', ${acq.createdAt}) as hour, 'new'::text as measure, ${acq.source}::text as d1, ${acq.channel}::text as d2, ''::text as d3, ''::text as d4, 1::bigint as value from ${acq} where ${acq.createdAt} >= ${w.from} and ${acq.createdAt} < ${w.to}`,
  first: async (db: Db) => firstOf(await db.execute(sql`select min(${acq.createdAt}) as first from ${acq}`)),
};

/**
 * Measure `active`: one per `auth.user.active` event, so one per user and UTC day, by the
 * acquisition of the user. A user with no record counts under `unknown`.
 */
export const activeDaysSource: RollupSource = {
  key: ACTIVE_DAYS_SOURCE,
  version: 1,
  dims: ['source', 'channel'],
  measures: ['active'],
  rows: (_db, w) =>
    sql`select ${ev.tenantId} as tenant_id, date_trunc('hour', ${ev.at}) as hour, 'active'::text as measure, coalesce(a.source, 'unknown')::text as d1, coalesce(a.channel, 'unknown')::text as d2, ''::text as d3, ''::text as d4, 1::bigint as value from ${ev} left join ${acq} a on a.user_id::text = ${ev.actorId} where ${ev.name} = ${ACTIVE_EVENT} and ${ev.at} >= ${w.from} and ${ev.at} < ${w.to}`,
  first: async (db: Db) => firstOf(await db.execute(sql`select min(${ev.at}) as first from ${ev} where ${ev.name} = ${ACTIVE_EVENT}`)),
};
