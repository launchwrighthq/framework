// What the services of `userbots` share: the database, the sealed box, the settings and the link.
import type { Db } from '@launchwrighthq/db';
import type { Clock, EventBus, Logger } from '@launchwrighthq/kernel';
import type { ConnectLink, PasswordProof } from '@launchwrighthq/telegram/mtproto';
import type { UserbotsConfig } from '../config.mts';
import type { Exits } from './exits.mts';

/** Opens the connections. Without a part, the real one of `@launchwrighthq/telegram/mtproto` runs. */
export interface UserbotsTransport {
  connect?: ConnectLink;
  passwordProof?: PasswordProof;
}

/** The part of the sealed box of `secrets` that this module calls. */
export interface SecretBox {
  seal(plain: string, aad: string): string;
  open(sealed: string, aad: string): string;
}

export interface UserbotsDeps {
  db: () => Db;
  box: () => SecretBox;
  settings: UserbotsConfig;
  transport: () => UserbotsTransport;
  exits: () => Exits;
  events: Pick<EventBus, 'emit'>;
  clock: Clock;
  log?: Logger;
  /** Gives 0 to 1. Default: `Math.random`. Tests pass a fixed one. */
  random?: () => number;
}

/** The text that binds a sealed value to its column and its row. */
export const aadOf = (table: 'accounts' | 'logins', column: 'session' | 'phone' | 'code_hash', id: string): string => `userbots.${table}.${column}:${id}`;
