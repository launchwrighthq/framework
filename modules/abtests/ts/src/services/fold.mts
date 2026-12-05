// The account fold hook of `abtests`. A person counts in the group of the first
// exposure, so a merge keeps the earlier exposure per test: when the two users saw two groups of
// one test, the rows of the user whose first exposure is later go. A sign-in gives the visitor's
// exposures and actions to the user.
import type { AccountFoldHook, Db } from '@launchwrighthq/db';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { abtestsEvents as ev } from '../schema.mts';

function rowsOf<T>(result: unknown): T[] {
  return (result as { rows: T[] }).rows;
}

/** The first exposure per test of one user: its group and time. */
async function firsts(tx: Db, tenantId: string, userId: string): Promise<Map<string, { group: string; at: number }>> {
  const rows = rowsOf<{ test: string; group_name: string; at: string | Date }>(
    await tx.execute(sql`select distinct on (test) test, group_name, at from ${ev} where tenant_id = ${tenantId} and user_id = ${userId} and kind = 'exposed' order by test, at, id`),
  );
  return new Map(rows.map((r) => [r.test, { group: r.group_name, at: new Date(r.at).getTime() }]));
}

/** Moves the rows of `from` to `into`, keeping per test the user with the earlier first exposure. Safe to run twice. */
export async function foldEvents(tx: Db, tenantId: string, from: string, into: string): Promise<void> {
  const a = await firsts(tx, tenantId, from);
  const b = await firsts(tx, tenantId, into);
  const dropFrom: string[] = [];
  const dropInto: string[] = [];
  for (const [test, f] of a) {
    const k = b.get(test);
    if (k === undefined || k.group === f.group) continue;
    if (k.at <= f.at) dropFrom.push(test);
    else dropInto.push(test);
  }
  if (dropFrom.length > 0) await tx.delete(ev).where(and(eq(ev.tenantId, tenantId), eq(ev.userId, from), inArray(ev.test, dropFrom)));
  if (dropInto.length > 0) await tx.delete(ev).where(and(eq(ev.tenantId, tenantId), eq(ev.userId, into), inArray(ev.test, dropInto)));
  await tx.update(ev).set({ userId: into }).where(and(eq(ev.tenantId, tenantId), eq(ev.userId, from)));
}

/** Gives every row of the visitor to the user. */
export async function adoptVisitorEvents(tx: Db, tenantId: string, visitorId: string, userId: string): Promise<void> {
  await tx.update(ev).set({ userId, visitorId: null }).where(and(eq(ev.tenantId, tenantId), eq(ev.visitorId, visitorId)));
}

/** The hook that the provider registers in `ACCOUNT_FOLD_HOOKS` of `db`. Order 60. */
export const abtestsFoldHook: AccountFoldHook<Db> = {
  module: 'abtests',
  order: 60,
  refuse: async () => null,
  rank: async () => null,
  fold: (ctx) => foldEvents(ctx.tx, ctx.tenantId, ctx.from, ctx.into),
  adoptVisitor: (ctx) => adoptVisitorEvents(ctx.tx, ctx.tenantId, ctx.visitorId, ctx.userId),
};
