// The user data hook of `telegram`. It uses the contract of `db`, because `telegram` cannot depend
// on `auth`. A `telegram.users` row links a Telegram user to an app user; the roles, the blocked
// chats and the bound chats name the Telegram user or the app user in other columns.
import type { Db, UserDataHook } from '@launchwrighthq/db';
import { and, eq, inArray, notExists } from 'drizzle-orm';
import { blocked, botUsers, chats, links, roles } from '../schema.mts';

/** True when no `telegram.users` row of the tenant names the Telegram user of `column` any more. */
function noLongerLinked(tx: Db, tenantId: string, column: typeof roles.tgUserId | typeof roles.grantedBy) {
  return notExists(
    tx
      .select({ id: botUsers.id })
      .from(botUsers)
      .where(and(eq(botUsers.tenantId, tenantId), eq(botUsers.tgUserId, column))),
  );
}

async function linkedTelegramUsers(tx: Db, tenantId: string, userId: string): Promise<number[]> {
  const rows = await tx
    .select({ tgUserId: botUsers.tgUserId })
    .from(botUsers)
    .where(and(eq(botUsers.tenantId, tenantId), eq(botUsers.userId, userId)));
  return [...new Set(rows.map((r) => r.tgUserId))];
}

/** Forgets the Telegram users of the app user: their roles, and their names on the roles they gave. */
async function forgetRoles(tx: Db, tenantId: string, tgUsers: number[]): Promise<void> {
  if (tgUsers.length === 0) return;
  const inTenant = eq(roles.tenantId, tenantId);
  await tx.delete(roles).where(and(inTenant, inArray(roles.tgUserId, tgUsers), noLongerLinked(tx, tenantId, roles.tgUserId)));
  await tx
    .update(roles)
    .set({ grantedBy: null })
    .where(and(inTenant, inArray(roles.grantedBy, tgUsers), noLongerLinked(tx, tenantId, roles.grantedBy)));
}

/**
 * The hook (`order` 50):
 * - `export` gives the roles of the linked Telegram users and the chats bound to the user. The
 *   `telegram.users` and `telegram.links` rows come with the tables of the export.
 * - `erase` deletes the `telegram.users` rows of the user, the blocked entry of each private chat,
 *   the deep link tokens, and each role whose Telegram user no other row of the tenant names. A
 *   chat bound to the user loses its binding: other members share the chat.
 * - No `restore`: the next message to the bot writes the user row again.
 */
export const telegramUserDataHook: UserDataHook<Db> = {
  module: 'telegram',
  order: 50,
  async export({ tx, tenantId, userId }) {
    const tgUsers = await linkedTelegramUsers(tx, tenantId, userId);
    return {
      roles: tgUsers.length === 0 ? [] : await tx.select().from(roles).where(and(eq(roles.tenantId, tenantId), inArray(roles.tgUserId, tgUsers))),
      chats: await tx
        .select()
        .from(chats)
        .where(and(eq(chats.tenantId, tenantId), eq(chats.subjectType, 'user'), eq(chats.subjectId, userId))),
    };
  },
  async erase({ tx, tenantId, userId }) {
    const gone = await tx
      .delete(botUsers)
      .where(and(eq(botUsers.tenantId, tenantId), eq(botUsers.userId, userId)))
      .returning({ botId: botUsers.botId, chatId: botUsers.chatId, tgUserId: botUsers.tgUserId });
    for (const row of gone) await tx.delete(blocked).where(and(eq(blocked.botId, row.botId), eq(blocked.chatId, row.chatId)));
    await forgetRoles(tx, tenantId, [...new Set(gone.map((r) => r.tgUserId))]);
    await tx.delete(links).where(and(eq(links.tenantId, tenantId), eq(links.userId, userId)));
    await tx
      .update(chats)
      .set({ subjectType: null, subjectId: null, boundAt: null })
      .where(and(eq(chats.tenantId, tenantId), eq(chats.subjectType, 'user'), eq(chats.subjectId, userId)));
  },
};
