// The trigger SQL of a declared rollup. Three statement-level triggers on the rollup's table insert
// the old hours that a statement changes into the mark log. A trigger with transition tables takes
// one event, so each event gets its own function.
import { createHash } from 'node:crypto';
import { type Db, LW_TABLE, STATEMENT_BREAKPOINT, type TableIdentity } from '@launchwrighthq/db';
import { getTableName } from 'drizzle-orm';
import { getTableConfig, type PgTable } from 'drizzle-orm/pg-core';
import type { TriggerSql } from '../types.mts';
import type { RollupPlan } from './projection.mts';

/** Postgres keeps 63 bytes of an identifier. */
const MAX_NAME = 63;
const EVENTS = ['ins', 'upd', 'del'] as const;
type Event = (typeof EVENTS)[number];

const quote = (name: string): string => `"${name.replaceAll('"', '""')}"`;
const sha12 = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 12);

/** The physical name of `table` under the map of `db`, quoted, with its Postgres schema when it has one. */
export function physicalTable(db: Db, table: PgTable): string {
  const identity = (table as unknown as Partial<Record<typeof LW_TABLE, TableIdentity>>)[LW_TABLE];
  const name = identity === undefined ? getTableName(table) : db.tableName(identity.module, identity.key);
  const schema = getTableConfig(table).schema;
  return schema === undefined ? quote(name) : `${quote(schema)}.${quote(name)}`;
}

/** `stats_mark_<key>_<event>`. A long key is cut and gets a hash, so the three names stay apart. */
export function triggerName(key: string, event: Event): string {
  const base = `stats_mark_${key.replaceAll('-', '_')}`;
  if (base.length + 4 <= MAX_NAME) return `${base}_${event}`;
  return `${base.slice(0, MAX_NAME - 4 - 9)}_${sha12(key).slice(0, 8)}_${event}`;
}

const hourOf = (alias: string, plan: RollupPlan): string => `date_trunc('hour', ${alias}.${quote(plan.at.name)} at time zone 'UTC') at time zone 'UTC'`;

/** The marks of the hours in `from`, older than the trailing window that every run counts again. */
function markBody(plan: RollupPlan, marks: string, hours: string, from: string, where = 'true'): string {
  const cut = `(date_trunc('hour', now() at time zone 'UTC') at time zone 'UTC') - interval '${plan.trailingHours - 1} hours'`;
  return [
    `  insert into ${marks} ("source", "hour", "until")`,
    `  select distinct '${plan.key}', stats_h.hour, now()`,
    `  from ${from}`,
    `  cross join lateral (values ${hours}) as stats_h(hour)`,
    `  where ${where} and stats_h.hour < ${cut};`,
  ].join('\n');
}

function functionSql(plan: RollupPlan, marks: string, event: Event): string {
  const tuple = (alias: string) => `row(${plan.reads.map((c) => `${alias}.${quote(c.name)}`).join(', ')})`;
  const pairs = plan.primaryKey.map((c) => `o.${quote(c.name)} = n.${quote(c.name)}`).join(' and ');
  const body =
    event === 'ins'
      ? markBody(plan, marks, `(${hourOf('n', plan)})`, 'stats_new n')
      : event === 'del'
        ? markBody(plan, marks, `(${hourOf('o', plan)})`, 'stats_old o')
        : markBody(plan, marks, `(${hourOf('o', plan)}), (${hourOf('n', plan)})`, `stats_old o full join stats_new n on ${pairs}`, `${tuple('o')} is distinct from ${tuple('n')}`);
  return [
    `create or replace function ${triggerName(plan.key, event)}() returns trigger language plpgsql set search_path from current as $stats$`,
    'begin',
    body,
    '  return null;',
    'end',
    '$stats$',
  ].join('\n');
}

function triggerStatements(plan: RollupPlan, target: string, event: Event): string[] {
  const name = triggerName(plan.key, event);
  const on = { ins: 'insert', upd: 'update', del: 'delete' }[event];
  const tables = { ins: 'new table as stats_new', upd: 'old table as stats_old new table as stats_new', del: 'old table as stats_old' }[event];
  return [`drop trigger if exists ${name} on ${target}`, `create trigger ${name} after ${on} on ${target} referencing ${tables} for each statement execute function ${name}()`];
}

/**
 * The trigger SQL of `plan` under the table map of `db`. The statements of `install` and `drop` are
 * separated by the migration breakpoint. `hash` covers `install` without its comment statements.
 */
export function rollupTriggerSql(db: Db, plan: RollupPlan): TriggerSql {
  const target = physicalTable(db, plan.table);
  const marks = quote(db.tableName('stats', 'marks'));
  const functions = EVENTS.map((e) => triggerName(plan.key, e));
  const statements = EVENTS.flatMap((e) => [functionSql(plan, marks, e), ...triggerStatements(plan, target, e)]);
  const join = (lines: string[]) => lines.join(`;\n${STATEMENT_BREAKPOINT}\n`);
  const hash = sha12(join(statements));
  const comments = functions.map((f) => `comment on function ${f}() is 'stats:${plan.key}:${hash}'`);
  const drop = functions.flatMap((f) => [`drop trigger if exists ${f} on ${target}`, `drop function if exists ${f}()`]);
  return { hash, functions, install: `${join([...statements, ...comments])};`, drop: `${join(drop)};` };
}
