// The events of `partners`. Each one goes through the kernel event bus in the transaction of the
// change. contracts/events/partners.json lists them. The outbox takes `<module>.<event>` with one dot.
import { defineEvent } from '@launchwrighthq/kernel';
import type { PartnerStatus } from './schema.mts';

export interface PartnerPayload {
  partnerId: string;
  tenantId: string;
  slug: string;
  ownerId: string;
  actorId: string;
}

export interface PartnerStatePayload extends PartnerPayload {
  from: PartnerStatus;
  to: PartnerStatus;
}

export interface MemberPayload {
  memberId: string;
  partnerId: string;
  tenantId: string;
  userId: string;
  permissions: string[];
  actorId: string;
}

/** A new partner. */
export const partnerCreated = defineEvent<PartnerPayload>('partners.created');
/** A partner moved between `active`, `inactive` and `removed`. */
export const partnerStateChanged = defineEvent<PartnerStatePayload>('partners.state_changed');
/** A member joined a partner. */
export const memberAdded = defineEvent<MemberPayload>('partners.member_added');
/** A member left a partner, by removal or with the partner. */
export const memberRemoved = defineEvent<MemberPayload>('partners.member_removed');
