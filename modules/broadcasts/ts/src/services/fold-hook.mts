// The account fold hook of `broadcasts`. A merge moves the campaign
// recipients of the folded user to the kept user, so the stats keep one person per campaign. When
// both users are recipients of one campaign, the row of the kept user stays. The delivery rows are
// in `notify_deliveries`; the notify fold hook moves the pending ones.
import type { AccountFoldHook, Db } from '@launchwrighthq/db';
import { and, eq, inArray } from 'drizzle-orm';
import { recipients } from '../schema.mts';

/** Moves the recipient rows of `from` to `into` in `tx`. Safe to run twice. */
export async function foldRecipients(tx: Db, from: string, into: string): Promise<void> {
  const kept = await tx.select({ campaignId: recipients.campaignId }).from(recipients).where(eq(recipients.userId, into));
  const both = kept.map((r) => r.campaignId);
  if (both.length > 0) {
    await tx.delete(recipients).where(and(eq(recipients.userId, from), inArray(recipients.campaignId, both)));
  }
  await tx.update(recipients).set({ userId: into }).where(eq(recipients.userId, from));
}

/** The `broadcasts` hook (order 75): it never refuses and gives no keeper weight. */
export const broadcastsFoldHook: AccountFoldHook<Db> = {
  module: 'broadcasts',
  order: 75,
  async refuse() {
    return null;
  },
  async rank() {
    return null;
  },
  async fold(ctx) {
    await foldRecipients(ctx.tx, ctx.from, ctx.into);
  },
};
