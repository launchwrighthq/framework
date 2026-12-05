// The events that `webhooks` writes to the outbox.
import { defineEvent } from '@launchwrighthq/kernel';

export interface EndpointFailingPayload {
  endpointId: string;
  tenantId: string;
  /** The consecutive failed attempts when the mark was set. */
  consecutiveFailures: number;
}

/**
 * An endpoint got `failing`: it failed `webhooks.failingAfter` attempts in a row. The row goes to
 * the outbox in the transaction of the mark. Listen with `outbox.on(endpointFailing, fn)`.
 */
export const endpointFailing = defineEvent<EndpointFailingPayload>('webhooks.endpoint_failing');
