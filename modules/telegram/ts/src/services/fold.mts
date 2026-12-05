// The account fold hook of `telegram`. It uses the contract of `db`, because
// `telegram` cannot depend on `auth`: `auth` loads the Mini App check of `telegram`.
import type { AccountFoldHook, Db } from '@launchwrighthq/db';
import { and, eq } from 'drizzle-orm';
import { botUsers } from '../schema.mts';

/**
 * The hook (`order` 40):
 * - `refuse` never refuses.
 * - `rank` gives `identityWeight` to a user with a Telegram identity: a `telegram.users` row that
 *   names the user. Else null.
 * - `fold` sets `telegram.users.user_id` from `from` to `into`. A second run finds no row of `from`.
 */
export function telegramFoldHook(opts: { identityWeight: number }): AccountFoldHook<Db> {
  return {
    module: 'telegram',
    order: 40,
    refuse: async () => null,
    async rank(q) {
      if (opts.identityWeight === 0) return null;
      const [row] = await q.db
        .select({ id: botUsers.id })
        .from(botUsers)
        .where(and(eq(botUsers.tenantId, q.tenantId), eq(botUsers.userId, q.userId)))
        .limit(1);
      return row === undefined ? null : opts.identityWeight;
    },
    async fold(ctx) {
      if (ctx.from === ctx.into) return;
      await ctx.tx
        .update(botUsers)
        .set({ userId: ctx.into })
        .where(and(eq(botUsers.tenantId, ctx.tenantId), eq(botUsers.userId, ctx.from)));
    },
  };
}
