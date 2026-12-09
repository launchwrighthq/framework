// The optional peer `observe` of http. It loads through `optionalPeer` with a variable specifier,
// and the interface lists only the members that http reads, so a project without `observe`
// type-checks the http sources. `tests/unit/services/peers.test.mts` assigns the real module.
import { type ObservePeer, optionalPeer, type Token } from '@launchwrighthq/kernel';
import type { RequestVitals } from './metrics.mts';

const OBSERVE_PEER = '@launchwrighthq/observe';

/** The members of `@launchwrighthq/observe` that http reads. */
export interface HttpObservePeer extends ObservePeer {
  readonly VITALS_SINK: Token<RequestVitals>;
}

/** `@launchwrighthq/observe`, or undefined when it is not installed. */
export function observePeer(): Promise<HttpObservePeer | undefined> {
  return optionalPeer<HttpObservePeer>(OBSERVE_PEER, () => import(/* @vite-ignore */ OBSERVE_PEER));
}
