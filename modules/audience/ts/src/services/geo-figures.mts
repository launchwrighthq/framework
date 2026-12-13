// The Geo card: users by the country of their first device. `new` counts the users created in the
// range; `paying` the users with a settled payment in it; `revenue` the net received minus refunded
// in minor units of one currency. `paying` and `revenue` read the tables of `payments` by their
// default names; the Db renames them under a table map.
import { devices, users } from '@launchwrighthq/auth/schema';
import type { Db } from '@launchwrighthq/db';
import { type SQL, sql } from 'drizzle-orm';
import { type FigureRow, rankRows } from './acquisition-figures.mts';
import type { RangeWindow } from './ranges.mts';
import { inTenants } from './tenant-scope.mts';

export const GEO_METRICS = ['new', 'paying', 'revenue'] as const;
export type GeoMetric = (typeof GEO_METRICS)[number];

/** The country of a user with no first place. */
export const UNKNOWN_COUNTRY = 'unknown';

export interface GeoFigures {
  metric: GeoMetric;
  /** The currency of `revenue`, else null. */
  currency: string | null;
  /** The currencies with revenue in the range, largest first, for a currency switch. */
  currencies: string[];
  total: number;
  rows: FigureRow[];
}

/** The ISO country of the first device of `u`, or `unknown`. */
const countryOf = sql`coalesce(nullif(upper(fd.first_place->>'country'), ''), ${UNKNOWN_COUNTRY})`;
const firstDevice = sql`left join lateral (select y.first_place from ${devices} y where y.user_id = u.id order by y.first_seen_at limit 1) fd on true`;
const SETTLED = sql`('succeeded', 'partially_refunded', 'refunded')`;

function rowsOf<T>(result: unknown): T[] {
  return (result as { rows: T[] }).rows;
}

async function counted(db: Db, query: SQL): Promise<Map<string, number>> {
  return new Map(rowsOf<{ key: string; n: string | number }>(await db.execute(query)).map((r) => [r.key, Number(r.n)]));
}

/** The Geo figures of `metric` over `tenantIds` in `window`. `currency` picks the revenue currency; default the largest. */
export async function geoFigures(db: Db, q: { metric: GeoMetric; window: RangeWindow; tenantIds: readonly string[]; currency?: string }): Promise<GeoFigures> {
  const { from, to } = q.window;
  const tenants = inTenants(sql`u.tenant_id`, q.tenantIds);
  if (q.metric === 'new') {
    const values = await counted(
      db,
      sql`select ${countryOf} as key, count(*) as n from ${users} u ${firstDevice} where ${tenants} and u.status <> 'merged' and u.created_at >= ${from} and u.created_at < ${to} group by 1`,
    );
    return { metric: q.metric, currency: null, currencies: [], ...rankRows(values) };
  }
  const paid = sql`from payments_payments p join payments_orders o on o.id = p.order_id join ${users} u on o.subject_type = 'user' and u.id::text = o.subject_id ${firstDevice} where ${tenants} and p.state in ${SETTLED} and p.settled_at >= ${from} and p.settled_at < ${to}`;
  if (q.metric === 'paying') {
    const values = await counted(db, sql`select ${countryOf} as key, count(distinct u.id) as n ${paid} group by 1`);
    return { metric: q.metric, currency: null, currencies: [], ...rankRows(values) };
  }
  const sums = rowsOf<{ key: string; currency: string; n: string | number }>(
    await db.execute(sql`select ${countryOf} as key, p.currency as currency, sum(coalesce(p.received, p.amount) - p.refunded) as n ${paid} group by 1, 2`),
  );
  const byCurrency = new Map<string, number>();
  for (const s of sums) byCurrency.set(s.currency, (byCurrency.get(s.currency) ?? 0) + Number(s.n));
  const currencies = [...byCurrency.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([c]) => c);
  const currency = q.currency ?? currencies[0] ?? null;
  const values = new Map(sums.filter((s) => s.currency === currency).map((s) => [s.key, Number(s.n)]));
  return { metric: q.metric, currency, currencies, ...rankRows(values) };
}
