// The statements of the quota store. The Python quota
// runners run the same SQL on the same tables.
import { type SQL, sql } from 'drizzle-orm';
import { quotaReservations as R, quotaWindows as W } from '../schema.mts';

/** One window that a reserve holds in: a quota, a subject, the time zone of its day, a cost and a limit. */
export interface QuotaLine {
  readonly policy: string;
  readonly subject: string;
  readonly tz: string;
  readonly cost: number;
  readonly limit: number;
}

const at = (now: number): SQL => sql`${new Date(now).toISOString()}::timestamptz`;
const dayOf = (now: number, tz: SQL): SQL => sql`(${at(now)} at time zone ${tz})::date`;

/**
 * Inserts the window of each line for the local day of `now`, when it is missing. The rows go in
 * key order, as in `reserveSql`, so two reserves on the same new windows cannot deadlock.
 */
export function ensureWindowsSql(lines: readonly QuotaLine[], now: number): SQL {
  const values = sql.join(
    lines.map((l) => sql`(${l.policy}::text, ${l.subject}::text, ${l.tz}::text)`),
    sql`, `,
  );
  return sql`insert into ${W} (policy, subject, day, ends_at, used, held, updated_at)
    select v.policy, v.subject, ${dayOf(now, sql`v.tz`)}, (${dayOf(now, sql`v.tz`)} + 1)::timestamp at time zone v.tz, 0, 0, ${at(now)}
    from (values ${values}) as v(policy, subject, tz)
    order by 1, 2, 3
    on conflict do nothing`;
}

/**
 * The hold of every line in one statement. `locked` takes the row lock of each window in key
 * order, so it reads the newest `used` and `held`. The update and the insert run only when every
 * window has room. Each output row is one window with `fits`, `ok`, the number of rows held, and the
 * counts before the hold.
 */
export function reserveSql(id: string, owner: string, lines: readonly QuotaLine[], holdSeconds: readonly number[], now: number): SQL {
  const values = sql.join(
    lines.map((l, i) => sql`(${l.policy}::text, ${l.subject}::text, ${l.tz}::text, ${l.cost}::int, ${l.limit}::int, ${holdSeconds[i] ?? 0}::int)`),
    sql`, `,
  );
  return sql`with want as (
      select v.policy, v.subject, ${dayOf(now, sql`v.tz`)} as day, v.cost, v.lim, v.hold
      from (values ${values}) as v(policy, subject, tz, cost, lim, hold)
    ), locked as (
      select w.policy, w.subject, w.day, w.used, w.held, w.ends_at, want.cost, want.lim, want.hold
      from ${W} w join want on w.policy = want.policy and w.subject = want.subject and w.day = want.day
      order by w.policy, w.subject, w.day
      for update of w
    ), verdict as (
      select count(*) = ${lines.length} and coalesce(bool_and(used + held + cost <= lim), false) as ok from locked
    ), moved as (
      update ${W} w set held = w.held + l.cost, updated_at = ${at(now)}
      from locked l, verdict v
      where v.ok and w.policy = l.policy and w.subject = l.subject and w.day = l.day
      returning w.policy, w.subject, w.day, l.cost, l.hold
    ), added as (
      insert into ${R} (id, policy, subject, day, cost, owner, state, created_at, expires_at)
      select ${id}::uuid, m.policy, m.subject, m.day, m.cost, ${owner}, 'held', ${at(now)}, ${at(now)} + make_interval(secs => m.hold)
      from moved m
      returning id
    )
    select l.policy, l.ends_at, l.used + l.held + l.cost <= l.lim as fits, v.ok, (select count(*) from added)::int as added,
      l.subject, l.day::text as day, l.used, l.held, l.cost, l.lim
    from locked l cross join verdict v`;
}

/** The windows of a reservation and the amounts to move: `held` leaves the hold, `used` joins the count. */
function settleSql(id: string, from: readonly string[], to: string, now: number, used: boolean): SQL {
  const states = sql.join(
    from.map((s) => sql`${s}`),
    sql`, `,
  );
  return sql`with old as (
      select r.policy, r.subject, r.day, r.cost, r.state from ${R} r
      where r.id = ${id}::uuid and r.state in (${states})
      for update
    ), moved as (
      update ${R} r set state = ${to}, settled_at = ${at(now)}
      from old where r.id = ${id}::uuid and r.policy = old.policy and r.subject = old.subject and r.day = old.day
      returning old.policy, old.subject, old.day, old.cost, old.state
    ), sums as (
      select policy, subject, day,
        sum(case when state = 'held' then cost else 0 end)::int as held,
        sum(cost)::int as cost
      from moved group by policy, subject, day
    ), windows as (
      update ${W} w set held = greatest(w.held - s.held, 0)${used ? sql`, used = w.used + s.cost` : sql``}, updated_at = ${at(now)}
      from sums s where w.policy = s.policy and w.subject = s.subject and w.day = s.day
      returning 1
    )
    select (select count(*) from moved)::int as moved, (select count(*) from windows)::int as windows`;
}

/** Moves the holds of a reservation to used. A late commit of a released or expired hold still counts. */
export function commitSql(id: string, now: number): SQL {
  return settleSql(id, ['held', 'released', 'expired'], 'committed', now, true);
}

/** Drops the open holds of a reservation. */
export function releaseSql(id: string, now: number): SQL {
  return settleSql(id, ['held'], 'released', now, false);
}

/**
 * Lowers the cost of a committed reservation and `used` of each of its windows by `cost`, or by all
 * that is left for null. The row lock of `old` makes a second refund wait and read the cost that
 * the first one left, so the sum of the refunds is never above the committed cost.
 */
export function refundQuotaSql(id: string, cost: number | null, now: number): SQL {
  return sql`with old as (
      select r.policy, r.subject, r.day, least(r.cost, coalesce(${cost}::int, r.cost)) as back from ${R} r
      where r.id = ${id}::uuid and r.state = 'committed' and r.cost > 0
      for update
    ), locked as (
      select w.policy, w.subject, w.day, old.back
      from ${W} w join old on w.policy = old.policy and w.subject = old.subject and w.day = old.day
      order by w.policy, w.subject, w.day
      for update of w
    ), moved as (
      update ${R} r set cost = r.cost - old.back
      from old where r.id = ${id}::uuid and r.policy = old.policy and r.subject = old.subject and r.day = old.day
      returning old.back
    ), windows as (
      update ${W} w set used = greatest(w.used - l.back, 0), updated_at = ${at(now)}
      from locked l where w.policy = l.policy and w.subject = l.subject and w.day = l.day
      returning 1
    )
    select count(*)::int as moved, coalesce(max(back), 0)::int as cost, (select count(*) from windows)::int as windows from moved`;
}

/** The states of the rows of a reservation. */
export function statesSql(id: string): SQL {
  return sql`select distinct state from ${R} where id = ${id}::uuid`;
}

/** One row with `present` true when the table `name` exists on the search path. */
export function tableExistsSql(name: string): SQL {
  return sql`select to_regclass(${name}) is not null as present`;
}

/**
 * Settles at most `batch` holds whose `expires_at` has passed (`effects`: the physical name of
 * `queue.effects`, or null). A hold whose owner is an effect in `submitted` or `uncertain` stays.
 * A hold whose owner effect is `confirmed` is committed: a settle path that commits no hold, such
 * as an operator decision on the console, still counts the confirmed call. Any other hold expires.
 */
export function expireSql(now: number, batch: number, effects: string | null): SQL {
  const owned =
    effects === null
      ? sql``
      : sql`and not exists (select 1 from ${sql.identifier(effects)} e where e.id::text = r.owner and e.state in ('submitted', 'uncertain'))`;
  const confirmed =
    effects === null ? sql`false` : sql`exists (select 1 from ${sql.identifier(effects)} e where e.id::text = r.owner and e.state = 'confirmed')`;
  return sql`with due as materialized (
      select r.id, r.policy, r.subject, r.day, ${confirmed} as confirmed from ${R} r
      where r.state = 'held' and r.expires_at <= ${at(now)} ${owned}
      order by r.expires_at limit ${batch}
      for update of r skip locked
    ), moved as (
      update ${R} r set state = case when due.confirmed then 'committed' else 'expired' end, settled_at = ${at(now)}
      from due where r.id = due.id and r.policy = due.policy and r.subject = due.subject and r.day = due.day
      returning r.policy, r.subject, r.day, r.cost, due.confirmed
    ), sums as (
      select policy, subject, day, sum(cost)::int as cost, sum(case when confirmed then cost else 0 end)::int as used
      from moved group by policy, subject, day
    ), windows as (
      update ${W} w set held = greatest(w.held - s.cost, 0), used = w.used + s.used, updated_at = ${at(now)}
      from sums s where w.policy = s.policy and w.subject = s.subject and w.day = s.day
      returning 1
    )
    select (select count(*) from moved)::int as n`;
}

/** Deletes the settled holds and the windows that ended before `before`, at most `batch` of each. */
export function pruneSql(before: number, batch: number): SQL {
  return sql`with gone as (
      delete from ${R} where ctid in (
        select ctid from ${R} where state <> 'held' and expires_at < ${at(before)} limit ${batch}
      ) returning 1
    ), ended as (
      delete from ${W} w where ctid in (
        select ctid from ${W} x where x.ends_at < ${at(before)}
          and not exists (select 1 from ${R} r where r.policy = x.policy and r.subject = x.subject and r.day = x.day and r.state = 'held')
        limit ${batch}
      ) returning 1
    )
    select (select count(*) from gone)::int + (select count(*) from ended)::int as n`;
}

/** One row: the window of a subject for the local day of `now`, with 0 used and held when it has no row. */
export function usageSql(policy: string, subject: string, tz: string, now: number): SQL {
  const zone = sql`${tz}::text`;
  return sql`select d.day::text as day, coalesce(w.used, 0) as used, coalesce(w.held, 0) as held, (d.day + 1)::timestamp at time zone ${zone} as ends_at
    from (select ${dayOf(now, zone)} as day) d
    left join ${W} w on w.policy = ${policy} and w.subject = ${subject} and w.day = d.day`;
}
