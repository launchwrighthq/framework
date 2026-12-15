import { type Token, token } from '@launchwrighthq/kernel';
import { ACCOUNT_FOLD_HOOKS, type Db, USER_DATA, USER_SEARCH, type UserDataHookRegistry } from '@launchwrighthq/db';
import type { AuthActivity, EventSink } from './services/activity.mts';
import type { AuthService } from './services/auth.mts';
import type { ConsoleKindRegistry } from './services/console-kinds.mts';
import type { ConsoleLinkService } from './services/console-links.mts';
import type { ConsoleSessionService } from './services/console-sessions.mts';
import type { DeviceService } from './services/devices.mts';
import type { FoldHookRegistry } from './services/fold-hooks.mts';
import type { InitDataBotRegistry } from './services/init-data-bots.mts';
import type { LinkTokenService } from './services/link-tokens.mts';
import type { AccountLinker } from './services/linker.mts';
import type { AccountMerger } from './services/merger.mts';
import type { AuthMethodManager } from './services/methods.mts';
import type { SecondFactorManager } from './services/second-factor.mts';
import type { SessionService } from './services/sessions.mts';
import type { TotpService } from './services/totp.mts';
import type { UserCreatedHookRegistry } from './services/user-created-hooks.mts';
import type { UserDataService } from './services/user-data.mts';
import type { UserListFilters, UserRepository } from './services/users.mts';
import type { VisitorService } from './services/visitors.mts';

/** The auth service: sign-in, the second factor, impersonation, passwords. */
export const AUTH = token<AuthService>('auth');

/** The sign-in methods of config `auth.methods`. */
export const AUTH_METHODS = token<AuthMethodManager>('auth.methods');

/** Sessions: create, verify, list, end. */
export const SESSIONS = token<SessionService>('auth.sessions');

/** Users and identities. A project extends `UserRepository` and rebinds this token. */
export const USERS = token<UserRepository>('auth.users');

/**
 * The named filters and the search hooks of the console users list: the `db` token `USER_SEARCH`,
 * typed for `auth`. A module adds a filter in `register()` or `boot()`:
 * `app.get(USER_LIST_FILTERS).register({ name: 'reach', where: (value) => ... })`. A module that
 * cannot depend on `auth` (such as `telegram`) adds a search hook through `USER_SEARCH`.
 */
export const USER_LIST_FILTERS = USER_SEARCH as Token<UserListFilters>;

/** TOTP, recovery codes and trusted browsers. */
export const TOTP = token<TotpService>('auth.totp');

/** The second-factor drivers of config `auth.secondFactor`. */
export const AUTH_SECOND_FACTORS = token<SecondFactorManager>('auth.second-factors');

/** Devices: launch reports, list, rename, forget, and the time zone of a user. */
export const DEVICES = token<DeviceService>('auth.devices');

/** Visitors: the cookie before sign-in, attach at sign-in, the PWA claim. */
export const VISITORS = token<VisitorService>('auth.visitors');

/** One-time link tokens. */
export const LINK_TOKENS = token<LinkTokenService>('auth.link-tokens');

/** Plans and claims of a link between two accounts. */
export const ACCOUNT_LINKER = token<AccountLinker>('auth.linker');

/** The account ledger: merges with fold hooks. */
export const ACCOUNT_MERGER = token<AccountMerger>('auth.merger');

/**
 * The fold hooks of the app: the `db` token `ACCOUNT_FOLD_HOOKS`, typed for `Db`. A module
 * registers its hook in `register()` or `boot()`: `app.get(AUTH_FOLD_HOOKS).register(hook)`. A
 * module that cannot depend on `auth` (such as `payments` or `telegram`) uses `ACCOUNT_FOLD_HOOKS`.
 */
export const AUTH_FOLD_HOOKS = ACCOUNT_FOLD_HOOKS as Token<FoldHookRegistry>;

/** The `auth_events` log and the event sink. */
export const AUTH_ACTIVITY = token<AuthActivity>('auth.activity');

/** Where the kernel events of `auth` go. The provider binds the queue outbox when the app has it. */
export const AUTH_EVENT_SINK = token<EventSink>('auth.event-sink');

/**
 * The user data hooks of the app: the `db` token `USER_DATA`, typed for `Db`. A module registers a
 * hook for data that the `personal` and soft delete markers cannot reach.
 */
export const AUTH_USER_DATA_HOOKS = USER_DATA as Token<UserDataHookRegistry<Db>>;

/**
 * The hooks that run in the transaction of a user that a sign-in creates. A module registers its
 * hook in `boot()`: `app.get(USER_CREATED_HOOKS).register(hook)`.
 */
export const USER_CREATED_HOOKS = token<UserCreatedHookRegistry>('auth.user-created-hooks');

/** User data export, erasure, restore and the purge after the grace period. */
export const USER_DATA_SERVICE = token<UserDataService>('auth.user-data-service');

/**
 * The resolvers of the bots other than the brand bot whose Mini App signs in by Telegram's
 * signature. A module registers one in `register()` or `boot()`:
 * `app.get(INIT_DATA_BOTS).register({ name, allows })`. With `telegram.managed.enabled`, auth
 * registers `telegram.managed`: the bots of the active leases.
 */
export const INIT_DATA_BOTS = token<InitDataBotRegistry>('auth.initdata-bots');

/** The console kinds of the app: `operator`, and each kind that a module registers at register time. */
export const CONSOLE_KINDS = token<ConsoleKindRegistry>('auth.console-kinds');

/** The one-time sign-in links of the console kinds: mint, spend, revoke. */
export const CONSOLE_LINKS = token<ConsoleLinkService>('auth.console-links');

/** The sessions of the console kinds: enter, list, and the end of the access of a principal. */
export const CONSOLE_SESSIONS = token<ConsoleSessionService>('auth.console-sessions');
