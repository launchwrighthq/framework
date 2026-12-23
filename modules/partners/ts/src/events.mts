// The events of `partners`. Each one goes through the kernel event bus in the transaction of the
// change. contracts/events/partners.json lists them. The outbox takes `<module>.<event>` with one dot.
import { defineEvent } from '@launchwrighthq/kernel';
import type { LedgerKind, PartnerStatus } from './schema.mts';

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

/** The new ledger line. The base and the rate of the line stay in its row. */
export interface LedgerLinePayload {
  lineId: string;
  partnerId: string;
  tenantId: string;
  kind: LedgerKind;
  /** Negative for a line that takes money out. */
  amountMinor: number;
  currency: string;
  paymentId: string | null;
  goalNumber: number | null;
  userId: string | null;
  payoutId: string | null;
  earnedAt: string;
  availableAt: string;
}

/** The decided payout. The address stays out, as it is personal data. */
export interface PayoutDecidedPayload {
  payoutId: string;
  partnerId: string;
  tenantId: string;
  state: 'paid' | 'rejected';
  amountMinor: number;
  currency: string;
  rail: string;
  txHash: string | null;
  actorId: string;
}

/** The new fact. Its payload stays in its row. */
export interface FactPayload {
  factId: string;
  partnerId: string;
  tenantId: string;
  userId: string | null;
  kind: string;
  subject: string;
  linkId: string | null;
  at: string;
}

/** A new partner. */
export const partnerCreated = defineEvent<PartnerPayload>('partners.created');
/** A partner moved between `active`, `inactive` and `removed`. */
export const partnerStateChanged = defineEvent<PartnerStatePayload>('partners.state_changed');
/** A member joined a partner. */
export const memberAdded = defineEvent<MemberPayload>('partners.member_added');
/** A member left a partner, by removal or with the partner. */
export const memberRemoved = defineEvent<MemberPayload>('partners.member_removed');
/** The ledger of a partner has a new line. */
export const ledgerLineWritten = defineEvent<LedgerLinePayload>('partners.ledger_line');
/** An operator paid or rejected a payout. */
export const payoutDecided = defineEvent<PayoutDecidedPayload>('partners.payout_decided');
/** A partner has a new fact: a click of its link, or what a user of the partner did. */
export const factRecorded = defineEvent<FactPayload>('partners.fact');
