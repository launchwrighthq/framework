import { token } from '@launchwrighthq/kernel';
import type { FoldHookRegistry } from './services/account-fold.mts';
import type { Db } from './services/client.mts';
import type { TableMap } from './services/names.mts';
import type { TenantScope } from './services/tenant.mts';
import type { UserDataHookRegistry } from './services/user-data.mts';
import type { UserSearchHooks } from './services/user-search.mts';

/** The project database. */
export const DB = token<Db>('db');

/** The table map of the app (config `db.tables`). `DB` names each table under it. */
export const TABLE_MAP = token<TableMap>('db.tableMap');

/**
 * The tenant of the current request or job. Bind it in each scope:
 * `scope.instance(TENANT_SCOPE, tenantScope(id))`. Without a binding, `get` throws `db.tenant.missing`,
 * unless config `db.defaultTenant` is true. It does not follow the ambient tenant of the queries:
 * `bindRequestTenant(container, id)` sets both.
 */
export const TENANT_SCOPE = token<TenantScope>('db.tenantScope');

/** The ambient tenant of the app outside a bound tenant (config `db.defaultTenant`), null for none. */
export const DEFAULT_TENANT = token<string | null>('db.defaultTenant');

/**
 * The account fold hooks. The `auth` provider binds it, and `auth` names it
 * `AUTH_FOLD_HOOKS`. A module registers its hook in `boot()` when the app has it:
 * `if (app.has(ACCOUNT_FOLD_HOOKS)) app.get(ACCOUNT_FOLD_HOOKS).register(hook)`.
 */
export const ACCOUNT_FOLD_HOOKS = token<FoldHookRegistry>('auth.fold-hooks');

/**
 * The user data hooks. The `auth` provider binds it. A module registers its hook in `boot()` when
 * the app has it: `if (app.has(USER_DATA)) app.get(USER_DATA).register(hook)`.
 */
export const USER_DATA = token<UserDataHookRegistry>('auth.user-data');

/**
 * The users search hooks: the users list of `auth`, which binds it. A module adds its hook in
 * `boot()` when the app has it: `if (app.has(USER_SEARCH)) app.get(USER_SEARCH).addSearch(hook)`.
 */
export const USER_SEARCH = token<UserSearchHooks>('auth.user-list-filters');
