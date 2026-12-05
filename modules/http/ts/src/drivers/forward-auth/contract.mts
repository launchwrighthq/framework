import type { Driver } from '@launchwrighthq/kernel';
import type { Actor } from '../../services/context.mts';

/** The version of the forward auth driver interface. A breaking change bumps it. */
export const FORWARD_AUTH_SPEC_VERSION = '1';

/** One request that a forward route sends to an app process. */
export interface ForwardRequest {
  method: string;
  /** The path with the query, as the request line holds it. */
  path: string;
  /** The actor that the guards of the route set, or undefined for a public route. */
  actor: Actor | undefined;
  /** Milliseconds since the epoch. */
  nowMs: number;
}

/**
 * How a forward route tells the app process who sent the request, and proves that the request
 * passed Node. Config `http.forward.auth` names the driver; the default `hmac` signs the actor.
 */
export interface ForwardAuthDriver extends Driver {
  /** The request headers that the driver sets. The forward step drops each one that the client sent. */
  readonly owned: readonly string[];
  /** The headers for one request. A request with no actor still gets the proof. */
  headers(req: ForwardRequest): Record<string, string>;
}
