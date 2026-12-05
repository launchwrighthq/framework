// The account fold hook of `analytics`. A merge moves the events of the folded
// user to the kept user in a queued job, because the events table can be large. A sign-in moves
// the events of the visitor to the user at once.
import type { AccountFoldHook, Db } from '@launchwrighthq/db';
import { z } from '@launchwrighthq/kernel';
import { and, eq } from 'drizzle-orm';
import { analyticsEvents as ev } from '../schema/index.mts';

/** The payload of job `analytics.fold`: the events of `from` in the tenant get the actor `into`. */
export const foldPayload = z.object({ tenantId: z.uuid(), from: z.string().min(1), into: z.string().min(1) });
export type FoldPayload = z.infer<typeof foldPayload>;

/** Gives every event of actor `from` in the tenant the actor `into`. Safe to run twice. Gives the rows moved. */
export async function moveEvents(db: Db, p: FoldPayload): Promise<number> {
  const moved = await db
    .update(ev)
    .set({ actorId: p.into })
    .where(and(eq(ev.tenantId, p.tenantId), eq(ev.actorId, p.from)))
    .returning({ id: ev.id });
  return moved.length;
}

export interface FoldHookOptions {
  /**
   * Queues job `analytics.fold` in the transaction of the merge. The provider passes it when the
   * app has the `queue` module. Without it, `fold` moves the events in the merge transaction.
   */
  dispatch?: (tx: Db, payload: FoldPayload) => Promise<unknown>;
}

/** The hook that the provider registers in `ACCOUNT_FOLD_HOOKS`. Order 70: after money and ledgers. */
export function analyticsFoldHook(opts: FoldHookOptions = {}): AccountFoldHook<Db> {
  return {
    module: 'analytics',
    order: 70,
    refuse: async () => null,
    rank: async () => null,
    async fold(ctx) {
      const payload = { tenantId: ctx.tenantId, from: ctx.from, into: ctx.into };
      if (opts.dispatch !== undefined) await opts.dispatch(ctx.tx, payload);
      else await moveEvents(ctx.tx, payload);
    },
    async adoptVisitor(ctx) {
      await moveEvents(ctx.tx, { tenantId: ctx.tenantId, from: ctx.visitorId, into: ctx.userId });
    },
  };
}
