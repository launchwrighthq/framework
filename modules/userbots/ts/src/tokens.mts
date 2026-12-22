import { token } from '@launchwrighthq/kernel';
import type { UserbotAccounts } from './services/accounts.mts';
import type { UserbotsTransport } from './services/deps.mts';
import type { Exits } from './services/exits.mts';
import type { Userbots } from './services/pool.mts';
import type { UserbotSignIn } from './services/sign-in.mts';

/** The pool of accounts: `run`, `lookup` and `room`. */
export const USERBOTS = token<Userbots>('userbots');

/** The accounts for an operator: the list, the figures, limits, enable, disable, test and remove. */
export const USERBOT_ACCOUNTS = token<UserbotAccounts>('userbots.accounts');

/** The sign-in of an account by phone. */
export const USERBOT_SIGN_IN = token<UserbotSignIn>('userbots.sign-in');

/** Opens the connections. Bind the transport of a fake in a test: `app.instance(USERBOTS_TRANSPORT, fake.transport)`. */
export const USERBOTS_TRANSPORT = token<UserbotsTransport>('userbots.transport');

/** The proxy exits of the accounts. Boot binds it over `proxy` when config `userbots.proxy` is on. */
export const USERBOTS_EXITS = token<Exits>('userbots.exits');
