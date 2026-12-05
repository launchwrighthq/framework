// The addresses that `auth` knows for `notify`: the email of a user and the Telegram chat id of a
// `telegram` identity. `authProvider` binds it into `RECIPIENTS` of `notify` when notify is installed.
import { and, eq, inArray } from 'drizzle-orm';
import type { Db } from '@launchwrighthq/db';
import { identities, users } from '../schema/index.mts';

/** The profile shape of `RecipientProfile` of `notify`. */
export interface AuthRecipient {
  userId: string;
  locale?: string;
  addresses?: Record<string, string[]>;
}

/** The resolver shape of `RecipientResolver` of `notify`. */
export interface AuthRecipientResolver {
  resolve(userIds: string[], ctx: { tenantId: string | null; channels: string[] }): Promise<AuthRecipient[]>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Gives one profile per known user: the locale, `email` (the user's email) and `telegram` (the
 * subject of the `telegram` identity: the Telegram user id, which is the chat id of the private
 * chat with the bot). With a tenant, only users of that tenant count. An id that is not a user id
 * of `auth` (for example `ops`) is left out, so another resolver can give it.
 */
export function authRecipients(db: Db): AuthRecipientResolver {
  return {
    async resolve(userIds, ctx) {
      const ids = [...new Set(userIds.filter((id) => UUID.test(id)))];
      if (ids.length === 0) return [];
      const rows = await db
        .select({ id: users.id, email: users.email, locale: users.locale })
        .from(users)
        .where(ctx.tenantId === null ? inArray(users.id, ids) : and(inArray(users.id, ids), eq(users.tenantId, ctx.tenantId)));
      if (rows.length === 0) return [];
      const chats = new Map<string, string[]>();
      if (ctx.channels.includes('telegram')) {
        const found = await db
          .select({ userId: identities.userId, subject: identities.subject })
          .from(identities)
          .where(and(inArray(identities.userId, rows.map((r) => r.id)), eq(identities.provider, 'telegram')));
        for (const f of found) chats.set(f.userId, [...(chats.get(f.userId) ?? []), f.subject]);
      }
      return rows.map((r) => {
        const addresses: Record<string, string[]> = {};
        if (r.email) addresses.email = [r.email];
        const chat = chats.get(r.id);
        if (chat) addresses.telegram = chat;
        return { userId: r.id, ...(r.locale ? { locale: r.locale } : {}), ...(Object.keys(addresses).length > 0 ? { addresses } : {}) };
      });
    },
  };
}
