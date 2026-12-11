// The optional peer `analytics` of modals. It loads through `optionalPeer` with a literal
// specifier of `peer-imports.mjs`, and the interfaces list only the members that modals calls, so a project without
// `analytics` type-checks the modals sources. `tests/unit/services/peers.test.mts` assigns the
// real module.
import { optionalPeer, type Token, type z } from '@launchwrighthq/kernel';
import { importAnalytics } from './peer-imports.mjs';

const ANALYTICS_PEER = '@launchwrighthq/analytics';

/** `PropsSchema` of `analytics`: the schema of the props of a tracked event. */
export type PeerPropsSchema = z.ZodType<Record<string, unknown>, Record<string, unknown>>;

/** The part of a `TrackedEvent` of `analytics` that modals calls. */
export interface PeerTrackedEvent<T> {
  track(props: T, actor: { tenantId: string; userId: string }): Promise<unknown>;
}

/** The part of the analytics service behind `ANALYTICS` that modals calls. */
export interface PeerAnalytics {
  defineTrackedEvent<S extends PeerPropsSchema>(name: string, schema: S, opts?: { dims?: string[] }): PeerTrackedEvent<z.input<S>>;
}

/** The members of `@launchwrighthq/analytics` that modals reads. */
export interface AnalyticsPeer {
  readonly ANALYTICS: Token<PeerAnalytics>;
}

/** `@launchwrighthq/analytics`, or undefined when it is not installed. */
export function analyticsPeer(): Promise<AnalyticsPeer | undefined> {
  return optionalPeer<AnalyticsPeer>(ANALYTICS_PEER, importAnalytics);
}
