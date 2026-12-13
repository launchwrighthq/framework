// The named filters that audience adds to the users page of `auth`, for "See who":
// `reach=<channel>` and `telegram=<state>`. Each gives a condition on the `auth.users` table. The
// `telegram` filter also adds the Telegram handle to the search box of the users page.
import type { UserListFilter, UserListScope } from '@launchwrighthq/auth';
import { users } from '@launchwrighthq/auth/schema';
import { likeContains } from '@launchwrighthq/db';
import { type SQL, sql } from 'drizzle-orm';
import { REACH_CHANNELS, type ReachOn, reachCondition, TELEGRAM_STATES, telegramCondition, type UserColumns } from './reach-figures.mts';

const COLUMNS: UserColumns = { id: sql`${users.id}`, email: sql`${users.email}` };

/**
 * The users of `scope` with a Telegram handle that holds `term`, with no case. `term` comes without
 * the `@`. The table `telegram.users` is read by its default name, as the reach rows read it.
 */
function telegramHandleCondition(term: string, on: ReachOn, scope: UserListScope): SQL {
  if (!on.telegram) return sql`false`;
  return sql`exists (select 1 from telegram_users t where t.tenant_id = ${scope.tenantId} and t.user_id = ${COLUMNS.id}::text and t.username ilike ${likeContains(term)})`;
}

const known = <T extends string>(list: readonly T[], value: string): value is T => (list as readonly string[]).includes(value);

/** The `reach` and `telegram` filters. Their values are those of the modules that are on; any other value matches nobody. */
export function audienceUserFilters(on: () => ReachOn): UserListFilter[] {
  const orNone = (condition: SQL | null): SQL => condition ?? sql`false`;
  return [
    {
      name: 'reach',
      get values() {
        return REACH_CHANNELS.filter((c) => reachCondition(c, on(), COLUMNS) !== null);
      },
      where: (value) => orNone(known(REACH_CHANNELS, value) ? reachCondition(value, on(), COLUMNS) : null),
    },
    {
      name: 'telegram',
      get values() {
        return on().telegram ? TELEGRAM_STATES : [];
      },
      where: (value) => orNone(known(TELEGRAM_STATES, value) ? telegramCondition(value, on(), COLUMNS) : null),
      search: (term, scope) => telegramHandleCondition(term, on(), scope),
    },
  ];
}
