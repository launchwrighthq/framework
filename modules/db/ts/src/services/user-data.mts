// The user data hook contract. `auth` exports and erases a user through the `personal` and soft
// delete markers of every table. A module binds a hook only for data that the markers cannot
// reach, such as a user id in a column that is not named `user_id`. Like the account fold hooks,
// the contract lives here, so a module below `auth` registers a hook with no dependency on `auth`.
import { ModuleHookRegistry } from './module-hooks.mts';

/** What each hook gets. Every write goes through `tx`, the one transaction of the erasure. */
export interface UserDataContext<Tx = unknown> {
  tx: Tx;
  tenantId: string;
  userId: string;
  now: Date;
  /**
   * The email addresses of the user in lower case, read before the marker pass wipes them. A hook
   * reads them to reach rows keyed by an address, not by the user id. Empty or absent: none known.
   */
  emails?: readonly string[];
}

/**
 * The hook of one module.
 * - `order`: lower runs first.
 * - `omits`: the tables, as `<module>.<table>`, that an export leaves out although their rows name the user.
 * - `export`: the data of the user that the markers do not reach, as JSON. It reads only.
 * - `erase`: wipes or deletes that data. It touches only the rows of this user, and is safe to run twice.
 * - `restore`: undoes what `erase` can undo within the grace period.
 */
export interface UserDataHook<Tx = unknown> {
  module: string;
  order: number;
  omits?: readonly string[];
  export?(ctx: UserDataContext<Tx>): Promise<unknown>;
  erase(ctx: UserDataContext<Tx>): Promise<void>;
  restore?(ctx: UserDataContext<Tx>): Promise<void>;
}

/** The user data hooks of the app. The `auth` provider binds it to token `USER_DATA`. A second hook of one module throws `auth.userData.duplicate`. */
export class UserDataHookRegistry<Tx = unknown> extends ModuleHookRegistry<UserDataHook<Tx>> {
  constructor() {
    super('auth.userData.duplicate', 'user data hook');
  }
}
