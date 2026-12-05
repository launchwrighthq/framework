// The outbox events of `notify`. Read them with `outbox.on(event, handler)` of the queue module.
import { defineEvent } from '@launchwrighthq/kernel';

/** A recipient as `notify()` stores it in the route job: a user id, or a user id with inline data. */
export interface StoredRecipient {
  userId: string;
  locale?: string;
  timezone?: string;
  addresses?: Record<string, string[]>;
}

/**
 * A channel said that an address no longer exists (`gone: true`), for example a blocked bot or a
 * deleted webhook. Subscription addresses (webpush, expo) are already deleted. Another module can
 * mark its own address as unreachable. Read the address from the delivery row.
 */
export const addressGone = defineEvent<{ userId: string; channel: string; deliveryId: string }>('notify.address_gone');
