// The users search hook contract. `auth` binds the users list, and a module that owns other user
// data adds the users that a search term finds there. The contract lives here, so a module below
// `auth`, such as `telegram`, adds a hook with no dependency on `auth`.
import type { SQL } from 'drizzle-orm';

/**
 * The search hook of one module. `match` gives a condition on the users table of `auth`: `userId`
 * is its id column. `term` comes without a leading `@`.
 */
export interface UserSearchHook {
  module: string;
  match(term: string, scope: { tenantId: string }, userId: SQL): SQL;
}

/** The users search hooks of the app. A second hook of one module throws `auth.user-search.duplicate`. */
export interface UserSearchHooks {
  addSearch(hook: UserSearchHook): unknown;
}
