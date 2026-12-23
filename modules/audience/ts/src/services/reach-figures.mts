// The Notifications card: how many users each channel reaches now. The rows of `notify` and of
// `telegram` read their tables by default name (the Db renames them under a table map), and only
// when the module is on. The same conditions serve the "See who" filters of the users page.
import { users } from '@launchwrighthq/auth/schema';
import type { Db } from '@launchwrighthq/db';
import { type SQL, sql } from 'drizzle-orm';
import type { NotifyFacts } from './peers.mts';

export const REACH_CHANNELS = ['telegram', 'webpush', 'email', 'all-off'] as const;
export type ReachChannel = (typeof REACH_CHANNELS)[number];
export const TELEGRAM_STATES = ['started', 'allowed', 'none'] as const;
export type TelegramState = (typeof TELEGRAM_STATES)[number];

/** The reach of one tenant. A null part: its module is off. */
export interface ReachCounts {
  channels: Partial<Record<ReachChannel, number>>;
  telegram: Record<TelegramState, number> | null;
  prompt: { asked: number; granted: number; denied: number } | null;
}

export interface ReachOn {
  notify: NotifyFacts | null;
  telegram: boolean;
}

/** The columns of the user that a condition reads: `u.id` and `u.email` in a count, the table columns in a list filter. */
export interface UserColumns {
  id: SQL;
  email: SQL;
}

const U: UserColumns = { id: sql`u.id`, email: sql`u.email` };
/** Write access that came from a message to the bot. */
const STARTED = sql`('message')`;
/** Write access that the user allowed: `write_access_allowed`, the Mini App or a probe. */
const ALLOWED = sql`('write_access_allowed', 'miniapp', 'probe')`;

/** A Telegram row of the user that may receive a message, with `extra` on the row `t`. */
const reachable = (u: UserColumns, extra: SQL = sql``): SQL =>
  sql`exists (select 1 from telegram_users t where t.user_id = ${u.id}::text and t.write_access_at is not null and t.blocked_at is null${extra})`;

/**
 * The user has every cell of `channel` off (of any channel when null). As in `Preferences` of
 * `notify`, the row of a cell wins, and else a switch with type or channel `*` turns the cell off.
 * The subquery does not read `u`, so the database runs it once for all users.
 */
function offEverywhere(u: UserColumns, channel: string | null, facts: NotifyFacts): SQL {
  const cells = facts.matrix.filter((c) => channel === null || c.channel === channel);
  if (cells.length === 0) return sql`false`;
  const values = sql.join(cells.map((c) => sql`(${c.type}::text, ${c.channel}::text)`), sql`, `);
  return sql`${u.id}::text in (
    select m.user_id from (
      select o.user_id, coalesce(max(p.mode) filter (where p.type = c.type and p.channel = c.channel), max(p.mode) filter (where p.mode = 'off'), '') as mode
      from (select distinct user_id from notify_preferences where mode = 'off') o
      cross join (values ${values}) c (type, channel)
      left join notify_preferences p on p.user_id = o.user_id and p.type in (c.type, '*') and p.channel in (c.channel, '*')
      group by o.user_id, c.type, c.channel
    ) m group by m.user_id having bool_and(m.mode = 'off'))`;
}

/** The condition of one reach row on the user, or null when its module is off. */
export function reachCondition(row: ReachChannel, on: ReachOn, u: UserColumns): SQL | null {
  if (row === 'telegram') return on.telegram ? reachable(u) : null;
  const facts = on.notify;
  if (facts === null) return null;
  if (row === 'webpush') return sql`exists (select 1 from notify_subscriptions s where s.user_id = ${u.id}::text and s.channel = 'webpush')`;
  if (row === 'email') return sql`${u.email} is not null and not (${offEverywhere(u, 'email', facts)})`;
  return offEverywhere(u, null, facts);
}

/** The condition of one Telegram state on the user, or null when `telegram` is off. */
export function telegramCondition(state: TelegramState, on: ReachOn, u: UserColumns): SQL | null {
  if (!on.telegram) return null;
  if (state === 'started') return reachable(u, sql` and t.write_access_source in ${STARTED}`);
  if (state === 'allowed') return reachable(u, sql` and t.write_access_source in ${ALLOWED}`);
  return sql`not exists (select 1 from telegram_users t where t.user_id = ${u.id}::text and t.blocked_at is null)`;
}

async function perTenant(db: Db, query: SQL): Promise<Map<string, number>> {
  const result = await db.execute(query);
  return new Map((result as unknown as { rows: Array<{ tenant: string; n: number | string }> }).rows.map((r) => [r.tenant, Number(r.n)]));
}

/** Live users per tenant that match `where`. */
const count = (where: SQL): SQL => sql`select u.tenant_id::text as tenant, count(*) as n from ${users} u where u.status = 'active' and ${where} group by 1`;

async function conditionRows<K extends string>(db: Db, keys: readonly K[], condition: (key: K) => SQL | null): Promise<Map<K, Map<string, number>>> {
  const out = new Map<K, Map<string, number>>();
  for (const key of keys) {
    const where = condition(key);
    if (where !== null) out.set(key, await perTenant(db, count(where)));
  }
  return out;
}

type PromptCounts = { asked: number; granted: number; denied: number };

async function promptRows(db: Db): Promise<Map<string, PromptCounts>> {
  const result = await db.execute(
    sql`select tenant_id::text as tenant, count(*)::int as asked, count(*) filter (where outcome = 'granted')::int as granted, count(*) filter (where outcome = 'denied')::int as denied from notify_push_prompts group by 1`,
  );
  const rows = (result as unknown as { rows: Array<{ tenant: string } & PromptCounts> }).rows;
  return new Map(rows.map((r) => [r.tenant, { asked: Number(r.asked), granted: Number(r.granted), denied: Number(r.denied) }]));
}

/** The reach of every tenant that has a user, for a snapshot. */
export async function reachCounts(db: Db, on: ReachOn): Promise<Record<string, ReachCounts>> {
  const tenants = await perTenant(db, sql`select tenant_id::text as tenant, count(*) as n from ${users} group by 1`);
  const rows = await conditionRows(db, REACH_CHANNELS, (row) => reachCondition(row, on, U));
  const states = await conditionRows(db, TELEGRAM_STATES, (state) => telegramCondition(state, on, U));
  const prompts = on.notify === null ? null : await promptRows(db);
  const out: Record<string, ReachCounts> = {};
  for (const tenant of tenants.keys()) {
    const channels: Partial<Record<ReachChannel, number>> = {};
    for (const [channel, values] of rows) channels[channel] = values.get(tenant) ?? 0;
    const state = (key: TelegramState): number => states.get(key)?.get(tenant) ?? 0;
    out[tenant] = {
      channels,
      telegram: on.telegram ? { started: state('started'), allowed: state('allowed'), none: state('none') } : null,
      prompt: prompts === null ? null : (prompts.get(tenant) ?? { asked: 0, granted: 0, denied: 0 }),
    };
  }
  return out;
}

/** The sum of the reach of `tenantIds`. */
export function reachFigures(counts: Record<string, ReachCounts>, on: ReachOn, tenantIds: readonly string[]): ReachCounts {
  const sum = (pick: (c: ReachCounts) => number | undefined): number =>
    tenantIds.reduce((n, t) => {
      const c = counts[t];
      return n + (c === undefined ? 0 : (pick(c) ?? 0));
    }, 0);
  const channels: Partial<Record<ReachChannel, number>> = {};
  for (const channel of REACH_CHANNELS) {
    if (channel === 'telegram' ? on.telegram : on.notify !== null) channels[channel] = sum((c) => c.channels[channel]);
  }
  return {
    channels,
    telegram: on.telegram ? { started: sum((c) => c.telegram?.started), allowed: sum((c) => c.telegram?.allowed), none: sum((c) => c.telegram?.none) } : null,
    prompt: on.notify === null ? null : { asked: sum((c) => c.prompt?.asked), granted: sum((c) => c.prompt?.granted), denied: sum((c) => c.prompt?.denied) },
  };
}
