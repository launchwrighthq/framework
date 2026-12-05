// The events of `webhooks`. `endpointFailing` goes to the outbox in the transaction of the mark. The
// endpoint events go through the kernel event bus after the change commits. contracts/events/webhooks.json
// lists them.
import { defineEvent } from '@launchwrighthq/kernel';

export interface EndpointFailingPayload {
  endpointId: string;
  tenantId: string;
  /** The consecutive failed attempts when the mark was set. */
  consecutiveFailures: number;
}

/** An endpoint as its events carry it. No payload holds the signing secret. */
export interface EndpointChangedPayload {
  endpointId: string;
  tenantId: string;
  url: string;
  events: string[];
  active: boolean;
}

/**
 * An endpoint got `failing`: it failed `webhooks.failingAfter` attempts in a row. The row goes to
 * the outbox in the transaction of the mark. Listen with `outbox.on(endpointFailing, fn)`.
 */
export const endpointFailing = defineEvent<EndpointFailingPayload>('webhooks.endpoint_failing');
export const endpointCreated = defineEvent<EndpointChangedPayload>('webhooks.endpoint_created');
export const endpointUpdated = defineEvent<EndpointChangedPayload>('webhooks.endpoint_updated');
export const endpointDeleted = defineEvent<EndpointChangedPayload>('webhooks.endpoint_deleted');
/** A new signing secret. The old secret stops at once. */
export const secretRotated = defineEvent<EndpointChangedPayload>('webhooks.secret_rotated');
