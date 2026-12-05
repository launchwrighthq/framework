// Payload resolvers: an event whose data the project builds at each attempt from a stored reference.
import { LaunchwrightError } from '@launchwrighthq/kernel';

export interface ResolveContext {
  tenantId: string;
  deliveryId: string;
  event: string;
}

/**
 * Gives the `data` of one attempt from the reference that `publish` or `send` stored. Null or
 * undefined means that the source is gone: the delivery ends with no retry.
 */
export type PayloadResolver = (ref: unknown, ctx: ResolveContext) => Promise<unknown>;

/**
 * The resolvers by event name. The project registers them in code at boot, so each replica holds
 * the same map and no shared state lives here.
 */
export class PayloadResolvers {
  private readonly byEvent = new Map<string, PayloadResolver>();

  /** Adds the resolver of `event`. Throws `webhooks.resolver.duplicate` for an event that has one. */
  register(event: string, resolve: PayloadResolver): void {
    if (this.byEvent.has(event)) {
      throw new LaunchwrightError('webhooks.resolver.duplicate', `Event "${event}" has a payload resolver already.`, { context: { event } });
    }
    this.byEvent.set(event, resolve);
  }

  get(event: string): PayloadResolver | undefined {
    return this.byEvent.get(event);
  }
}
