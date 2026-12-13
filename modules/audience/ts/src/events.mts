// The events of `audience`. The kernel event bus gets each one after the write, and the queue
// outbox when the app has it.
import { defineEvent } from '@launchwrighthq/kernel';

export interface UserAcquiredPayload {
  userId: string;
  tenantId: string;
  source: string;
  channel: string;
  rule: string;
}

/** The acquisition record of a user was written or took its first door. */
export const userAcquired = defineEvent<UserAcquiredPayload>('audience.user_acquired');
