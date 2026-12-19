// Distinct people of the `postgres` stats driver: exact distinct subjects per fact over the stored
// person rows of whole covered days plus the live person projection of the other days, in one
// statement.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { type SQL, sql } from 'drizzle-orm';
import { statsPersonDays } from '../../schema/index.mts';
import { DAY_MS, floorDay, type PeopleAnswer, type PeopleQuery, type StatSource, type StatWindow, windowsOf } from '../../services/types.mts';
import type { ReadContext } from './contract.mts';
import { listOf, named, ordered, type Part, type Side, sideOf, unknownName } from './postgres-read.mts';
import { ceilDay, inWindows, prefixOf, resultRows } from './postgres-write.mts';

type Raw = Record<string, unknown>;

/** The parts of `window`: the stored rows of whole covered days, the live projection of the rest. */
export function planPeople(side: Side, window: StatWindow, covered: StatWindow | null): Part[] {
  if (covered === null) return [{ side, kind: 'live', window }];
  const from = new Date(Math.max(window.from.getTime(), ceilDay(covered.from).getTime()));
  const to = new Date(Math.min(window.to.getTime(), floorDay(covered.to).getTime()));
  if (from >= to) return [{ side, kind: 'live', window }];
  const parts: Part[] = [{ side, kind: 'day', window: { from, to } }];
  if (window.from < from) parts.push({ side, kind: 'live', window: { from: window.from, to: from } });
  if (to < window.to) parts.push({ side, kind: 'live', window: { from: to, to: window.to } });
  return parts;
}

function checkRange(source: StatSource, windows: readonly StatWindow[]): void {
  for (const w of windows) {
    if (w.from.getTime() % DAY_MS !== 0 || w.to.getTime() % DAY_MS !== 0 || w.from >= w.to) {
      throw new LaunchwrightError('stats.people.range', `A people read of "${source.key}" needs UTC midnights with from before to.`, {
        context: { source: source.key, from: w.from.toISOString(), to: w.to.toISOString() },
      });
    }
  }
}

/** The group expression of each dim: the column of the dim on each requested fact, `''` on a fact without it. */
function groupExpressions(source: StatSource, facts: readonly string[], groupBy: readonly string[]): SQL[] {
  return groupBy.map((dim) => {
    const cases = facts.flatMap((fact) => {
      const i = (source.factDims[fact] ?? []).indexOf(dim);
      return i < 0 ? [] : [sql`when b.fact = ${fact}::text then b.${sql.raw(`d${i + 1}`)}`];
    });
    if (cases.length === 0) throw unknownName('stats.people.unknown', source, `dim "${dim}" on the facts ${facts.join(', ')}`);
    return sql`case ${sql.join(cases, sql` `)} else '' end`;
  });
}

const ROW = sql.raw(`null::text as side, null::text as fact, null::text as subject, ''::text as d1, ''::text as d2`);

function unionOf(ctx: ReadContext, source: StatSource, q: PeopleQuery, sides: ReadonlyArray<{ side: Side; window: StatWindow }>): SQL {
  const prefix = prefixOf(source);
  const branches: SQL[] = [sql`select ${ROW} where false`];
  for (const { side, window } of sides) {
    const parts = planPeople(side, window, ctx.covered);
    const days = parts.filter((p) => p.kind === 'day').map((p) => p.window);
    if (days.length > 0) {
      branches.push(sql`select ${sideOf(side)}, substr(fact, ${prefix.length + 1}::int), subject, d1, d2 from ${statsPersonDays}
        where tenant_id = ${q.tenantId}::uuid and fact in (${listOf(q.facts.map((f) => `${prefix}${f}`))}) and ${inWindows(sql`day`, days)}`);
    }
    for (const part of parts.filter((p) => p.kind === 'live')) {
      const live = ctx.livePeople(part.window);
      if (live === null) continue;
      branches.push(sql`select ${sideOf(side)}, l.fact::text, l.subject::text, coalesce(l.d1::text, ''), coalesce(l.d2::text, '') from (${live}) as l
        where l.tenant_id::uuid = ${q.tenantId}::uuid and l.fact::text in (${listOf(q.facts)}) and l.subject is not null
        and l.at >= ${part.window.from} and l.at < ${part.window.to}`);
    }
    // An ungrouped answer has one row per window, zero when no row counts.
    if ((q.groupBy ?? []).length === 0) branches.push(sql`select ${sideOf(side)}, null::text, null::text, '', ''`);
  }
  return sql.join(
    branches.map((b) => sql`(${b})`),
    sql` union all `,
  );
}

/** Exact distinct subjects per fact over the stored person rows plus `ctx.livePeople` outside `ctx.covered`. */
export async function readPeople(ctx: ReadContext, source: StatSource, q: PeopleQuery): Promise<PeopleAnswer> {
  if (q.facts.length === 0) throw unknownName('stats.people.unknown', source, 'fact in an empty list');
  for (const f of q.facts) if (!source.facts.includes(f)) throw unknownName('stats.people.unknown', source, `fact "${f}"`);
  const groupBy = q.groupBy ?? [];
  const groups = groupExpressions(source, q.facts, groupBy);
  const { current, previous } = windowsOf(q);
  checkRange(source, previous === null ? [current] : [current, previous]);
  const sides: Array<{ side: Side; window: StatWindow }> = [{ side: 'c', window: current }];
  if (previous !== null) sides.push({ side: 'p', window: previous });

  const keys = groups.map((g, i) => sql`${g} as ${sql.raw(`g${i}`)}`);
  const counts = sides.flatMap(({ side }) =>
    q.facts.map((f, i) => sql`count(distinct b.subject) filter (where b.side = ${sideOf(side)} and b.fact = ${f}::text)::int as ${sql.raw(`${side}${i}`)}`),
  );
  const present = sql.raw(`count(*) filter (where b.side = 'c')::int as n_c, count(*) filter (where b.side = 'p')::int as n_p`);
  const grouped = keys.length === 0 ? sql`` : sql.raw(` group by ${keys.map((_, i) => i + 1).join(', ')}`);
  const statement = sql`${named(`stats.people.${source.key}`)}select now() as as_of, r.* from (values (1)) as one(x) left join (
    select ${sql.join([...keys, ...counts, present], sql`, `)} from (${unionOf(ctx, source, q, sides)}) as b${grouped}
  ) as r on true`;
  const rows = resultRows<Raw>(await ctx.db.execute(statement));
  const asOf = new Date(rows[0]?.as_of as string | Date);
  const answer = (side: Side): PeopleAnswer['current'] => {
    const out = rows
      .filter((r) => Number(r[`n_${side}`] ?? 0) > 0)
      .map((r) => ({
        ...Object.fromEntries(groupBy.map((g, i) => [g, String(r[`g${i}`])])),
        ...Object.fromEntries(q.facts.map((f, i) => [f, Number(r[`${side}${i}`])])),
      }));
    return ordered(out, groupBy) as PeopleAnswer['current'];
  };
  return { asOf, current: answer('c'), ...(previous === null ? {} : { previous: answer('p') }) };
}
