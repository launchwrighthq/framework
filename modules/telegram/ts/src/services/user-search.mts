// The Telegram handle in the users search of `auth`. The provider adds it through `USER_SEARCH` of
// `db`, because `telegram` cannot depend on `auth`: auth gives the id column of its users table.
import { likeContains, type UserSearchHook } from '@launchwrighthq/db';
import { type SQL, sql } from 'drizzle-orm';
import { botUsers } from '../schema.mts';

/**
 * The users of the tenant with a linked `telegram.users` row whose username holds `term`, with no
 * case. `term` comes without the `@`. `userId` is the id column of the app users table.
 */
export const telegramUserSearch: UserSearchHook = {
  module: 'telegram',
  match(term: string, scope: { tenantId: string }, userId: SQL): SQL {
    return sql`exists (select 1 from ${botUsers} where ${botUsers.tenantId} = ${scope.tenantId} and ${botUsers.userId} = ${userId}::text and ${botUsers.username} ilike ${likeContains(term)})`;
  },
};
