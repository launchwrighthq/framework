// The custom sources of audience on `STATS`: new users and active days, by source and channel.
// Source keys take no dot, so the keys are `audience-acquisitions` and `audience-active-days`.
import { analyticsEvents as ev } from '@launchwrighthq/analytics';
import type { Db } from '@launchwrighthq/db';
import { defineSource, statRow } from '@launchwrighthq/stats';
import { and, eq, gte, lt, sql } from 'drizzle-orm';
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
export const acquisitionsSource = defineSource({
  key: ACQUISITIONS_SOURCE,
  version: 1,
  dims: ['source', 'channel'],
  measures: ['new'],
  rows: (db, w) =>
    db
      .select(statRow({ tenantId: acq.tenantId, at: acq.createdAt, measure: 'new', dims: [acq.source, acq.channel] }))
      .from(acq)
      .where(and(gte(acq.createdAt, w.from), lt(acq.createdAt, w.to))),
  first: async (db: Db) => firstOf(await db.execute(sql`select min(${acq.createdAt}) as first from ${acq}`)),
});

/**
 * Measure `active`: one per `auth.user.active` event, so one per user and UTC day, by the
 * acquisition of the user. A user with no record counts under `unknown`.
 */
export const activeDaysSource = defineSource({
  key: ACTIVE_DAYS_SOURCE,
  version: 1,
  dims: ['source', 'channel'],
  measures: ['active'],
  rows: (db, w) =>
    db
      .select(statRow({ tenantId: ev.tenantId, at: ev.at, measure: 'active', dims: [sql`coalesce(${acq.source}, 'unknown')`, sql`coalesce(${acq.channel}, 'unknown')`] }))
      .from(ev)
      .leftJoin(acq, sql`${acq.userId}::text = ${ev.actorId}`)
      .where(and(eq(ev.name, ACTIVE_EVENT), gte(ev.at, w.from), lt(ev.at, w.to))),
  first: async (db: Db) => firstOf(await db.execute(sql`select min(${ev.at}) as first from ${ev} where ${ev.name} = ${ACTIVE_EVENT}`)),
});
