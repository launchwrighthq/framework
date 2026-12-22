// The optional peers `observe` and `db` of http. Each loads through `optionalPeer` with a variable
// specifier, and its interface lists only the members that http reads, so a project without the peer
// type-checks the http sources. `tests/unit/services/peers.test.mts` assigns the real modules.
import { type Container, type ObservePeer, optionalPeer, type Token } from '@launchwrighthq/kernel';
import type { RequestVitals } from './metrics.mts';

const OBSERVE_PEER = '@launchwrighthq/observe';
const DB_PEER = '@launchwrighthq/db';

/** The members of `@launchwrighthq/observe` that http reads. */
export interface HttpObservePeer extends ObservePeer {
  readonly VITALS_SINK: Token<RequestVitals>;
}

/** `@launchwrighthq/observe`, or undefined when it is not installed. */
export function observePeer(): Promise<HttpObservePeer | undefined> {
  return optionalPeer<HttpObservePeer>(OBSERVE_PEER, () => import(/* @vite-ignore */ OBSERVE_PEER));
}

/** The members of `@launchwrighthq/db` that http reads. */
export interface HttpDbPeer {
  runInAppFrame<T>(container: Pick<Container, 'getOr'>, fn: () => T): T;
}

/** `@launchwrighthq/db`, or undefined when it is not installed. */
export function dbPeer(): Promise<HttpDbPeer | undefined> {
  return optionalPeer<HttpDbPeer>(DB_PEER, () => import(/* @vite-ignore */ DB_PEER));
}
