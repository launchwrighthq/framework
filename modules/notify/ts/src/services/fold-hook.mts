// The account fold hook of `notify`. When two users become one, the kept user gets
// the push subscriptions, the inbox, the pending deliveries, the waiting digest items and the
// mutes of the folded user. The kept user's preferences and quiet window win. A visitor's push
// subscriptions move to the user at sign-in, and a forgotten device loses its subscriptions.
import type { AccountFoldHook, Db } from '@launchwrighthq/db';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { deliveries, digestItems, inbox, mutes, preferences, quietWindows, subscriptions } from '../schema.mts';

/**
 * Moves the rows of `from` that wait (`pending` deliveries, digest items without a delivery) to
 * `into`. A row whose key `into` holds already (one request reached both users) is a repeat and
 * goes. The in-app address is the user id, so it moves too.
 */
async function moveWaiting(tx: Db, from: string, into: string): Promise<void> {
  await tx.execute(sql`
    delete from ${deliveries} d
    where d.user_id = ${from} and d.state = 'pending'
      and exists (select 1 from ${deliveries} k where k.user_id = ${into} and k.source = d.source and k.channel = d.channel
        and k.address = case when d.channel = 'in-app' then ${into} else d.address end)`);
  await tx
    .update(deliveries)
    .set({ userId: into, address: sql`case when ${deliveries.channel} = 'in-app' then ${into} else ${deliveries.address} end` })
    .where(and(eq(deliveries.userId, from), eq(deliveries.state, 'pending')));
  await tx.execute(sql`
    delete from ${digestItems} d
    where d.user_id = ${from} and d.delivery_id is null
      and exists (select 1 from ${digestItems} k where k.user_id = ${into} and k.source = d.source and k.channel = d.channel
        and k.address = case when d.channel = 'in-app' then ${into} else d.address end)`);
  await tx
    .update(digestItems)
    .set({ userId: into, address: sql`case when ${digestItems.channel} = 'in-app' then ${into} else ${digestItems.address} end` })
    .where(and(eq(digestItems.userId, from), isNull(digestItems.deliveryId)));
}

/**
 * The kept user's rows win: a row of `from` moves only where `into` has none, and the rest go. A
 * switch of `into` (type or channel `*`) also wins over the cells of `from` that it covers.
 */
async function keepInto(tx: Db, from: string, into: string): Promise<void> {
  await tx.execute(sql`
    insert into ${preferences} (id, tenant_id, user_id, type, channel, mode)
    select gen_random_uuid(), tenant_id, ${into}, type, channel, mode from ${preferences} p where p.user_id = ${from}
      and not exists (select 1 from ${preferences} k where k.user_id = ${into} and k.tenant_id = p.tenant_id
        and ((k.type = '*' and k.channel = p.channel) or (k.type = p.type and k.channel = '*')))
    on conflict do nothing`);
  await tx.delete(preferences).where(eq(preferences.userId, from));
  await tx.execute(sql`
    insert into ${quietWindows} (user_id, timezone, start, "end")
    select ${into}, timezone, start, "end" from ${quietWindows} where user_id = ${from}
    on conflict do nothing`);
  await tx.delete(quietWindows).where(eq(quietWindows.userId, from));
  await tx.execute(sql`
    insert into ${mutes} (id, user_id, type, subject, until)
    select gen_random_uuid(), ${into}, type, subject, until from ${mutes} where user_id = ${from}
    on conflict do nothing`);
  await tx.delete(mutes).where(eq(mutes.userId, from));
}

/** The fold hook of `notify`. `notifyProvider` registers it in `ACCOUNT_FOLD_HOOKS` of `db` when `auth` binds it. */
export const notifyFoldHook: AccountFoldHook<Db> = {
  module: 'notify',
  order: 60,
  refuse: async () => null,
  rank: async () => null,
  async fold({ tx, from, into }) {
    // With `subscriptions.owners: 'many'` both users can hold one address: the kept user's row wins.
    await tx.execute(sql`
      delete from ${subscriptions} s
      where s.user_id = ${from}
        and exists (select 1 from ${subscriptions} k where k.user_id = ${into} and k.channel = s.channel and k.address = s.address)`);
    await tx.update(subscriptions).set({ userId: into }).where(eq(subscriptions.userId, from));
    await tx.update(inbox).set({ userId: into }).where(eq(inbox.userId, from));
    await moveWaiting(tx, from, into);
    await keepInto(tx, from, into);
  },
  async adoptVisitor({ tx, visitorId, userId }) {
    await tx.execute(sql`
      delete from ${subscriptions} s
      where s.visitor_id = ${visitorId} and s.user_id is null
        and exists (select 1 from ${subscriptions} k where k.user_id = ${userId} and k.channel = s.channel and k.address = s.address)`);
    await tx.update(subscriptions).set({ userId, visitorId: null }).where(eq(subscriptions.visitorId, visitorId));
  },
  async forgetDevice({ tx, deviceId }) {
    await tx.delete(subscriptions).where(eq(subscriptions.deviceId, deviceId));
  },
};
