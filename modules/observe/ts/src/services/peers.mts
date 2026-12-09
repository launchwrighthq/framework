// The optional peer `db` of observe. It loads through `optionalPeer` with a variable specifier, so
// neither `tsc` of a project without `db` nor a browser build resolves it, and the interface lists
// only the members that observe calls. `tests/unit/services/peers.test.mts` assigns the real module.
import { type Clock, optionalPeer, type Token } from '@launchwrighthq/kernel';
import type { VitalsSink } from './vitals.mts';

const DB_PEER = '@launchwrighthq/db';

/** The members of `@launchwrighthq/db` that observe calls. `D` is the `Db` type of `db`. */
export interface DbPeer<D = unknown> {
  readonly DB: Token<D>;
  watchDbVitals(db: D, sink: VitalsSink, clock: Clock): void;
}

/** `@launchwrighthq/db`, or undefined when it is not installed. */
export function dbPeer(): Promise<DbPeer | undefined> {
  return optionalPeer<DbPeer>(DB_PEER, () => import(/* @vite-ignore */ DB_PEER));
}
