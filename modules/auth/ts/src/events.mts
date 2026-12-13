// The events of `auth`. Each one is an outbox row of `queue`, written in the
// transaction of the change, when the app has the queue outbox. Without it, the kernel event bus
// gets the event after the change. Listen with `outbox.on(deviceNew, handler)`.
//
// The outbox takes `<module>.<event>` in snake case only, so the spec names with a second dot
// (`auth.device.new`) are written with an underscore (`auth.device_new`).
import { defineEvent } from '@launchwrighthq/kernel';
import type { Place } from './schema/index.mts';

export interface UserCreatedPayload {
  userId: string;
  tenantId: string;
  /** The provider of the first identity, for example `email`. */
  how: string;
}

export interface SignedInPayload {
  userId: string;
  sessionId: string;
  deviceId: string | null;
  method: string;
  newDevice: boolean;
}

export interface DeviceNewPayload {
  userId: string;
  deviceId: string;
  place: Place;
}

export interface SessionEndedPayload {
  userId: string;
  sessionId: string;
  reason: string;
  /** The device of the session, or null. Notify drops the user's push rows of this device. */
  deviceId: string | null;
}

export interface IdentityPayload {
  userId: string;
  provider: string;
}

export interface AccountMergedPayload {
  fromUserId: string;
  intoUserId: string;
  mergeId: string;
}

export interface VisitorAttachedPayload {
  visitorId: string;
  userId: string;
}

export interface UserActivePayload {
  userId: string;
  tenantId: string;
  /** The UTC day, `YYYY-MM-DD`. */
  day: string;
  /** The request time, ISO 8601. */
  at: string;
}

export const userCreated = defineEvent<UserCreatedPayload>('auth.user_created');
/** The first request of a user on a UTC day: the request that moved `last_seen_at` to a new day. */
export const userActive = defineEvent<UserActivePayload>('auth.user_active');
export const signedIn = defineEvent<SignedInPayload>('auth.signed_in');
/** A known user signed in on a device that the user did not have. The first device of a new user sends nothing. */
export const deviceNew = defineEvent<DeviceNewPayload>('auth.device_new');
export const sessionEnded = defineEvent<SessionEndedPayload>('auth.session_ended');
export const identityLinked = defineEvent<IdentityPayload>('auth.identity_linked');
export const identityUnlinked = defineEvent<IdentityPayload>('auth.identity_unlinked');
export const accountMerged = defineEvent<AccountMergedPayload>('auth.account_merged');
export const visitorAttached = defineEvent<VisitorAttachedPayload>('auth.visitor_attached');
