// The events of `notify`. `addressGone` goes to the outbox in the transaction of the send. The
// preference, quiet window, mute and subscription events go through the kernel event bus after the
// change. Read them with `outbox.on(event, handler)` of the queue module.
// contracts/events/notify.json lists them.
import { defineEvent } from '@launchwrighthq/kernel';
import type { DeliveryMode } from './schema.mts';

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

export interface PreferenceChangedPayload {
  userId: string;
  /** The tenant of the row: `DEFAULT_TENANT_ID` for a system notification. */
  tenantId: string;
  type: string;
  channel: string;
  /** null: the row was reset, so the default of the definition applies. */
  mode: DeliveryMode | null;
}

export interface QuietWindowChangedPayload {
  userId: string;
  /** null: the window was cleared. */
  window: { timezone: string; start: string; end: string } | null;
}

export interface MutePayload {
  muteId: string;
  userId: string;
  type: string;
  /** `''` mutes the whole type. */
  subject: string;
  /** The end of the mute as an ISO time, or null for good. */
  until: string | null;
}

export interface SubscriptionPayload {
  subscriptionId: string;
  userId: string | null;
  visitorId: string | null;
  tenantId: string | null;
  channel: string;
}

export const preferenceChanged = defineEvent<PreferenceChangedPayload>('notify.preference_changed');
export const quietWindowChanged = defineEvent<QuietWindowChangedPayload>('notify.quiet_window_changed');
/** A new mute, or a new end time of the mute of one type and subject. */
export const muteSaved = defineEvent<MutePayload>('notify.mute_saved');
export const muteRemoved = defineEvent<MutePayload>('notify.mute_removed');
/** A device was added, refreshed or moved to another owner. The payload holds no address. */
export const subscriptionSaved = defineEvent<SubscriptionPayload>('notify.subscription_saved');
export const subscriptionRemoved = defineEvent<SubscriptionPayload>('notify.subscription_removed');
