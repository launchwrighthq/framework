// The events of `ratelimit`. `Quotas` emits each one through the kernel event bus after the change
// of a quota window commits. The Python `QuotaHolder` emits the same names with the same payload
// keys. contracts/events/ratelimit.json lists them.
import { defineEvent } from '@launchwrighthq/kernel';

export interface QuotaReservedPayload {
  reservationId: string;
  owner: string;
  /** The items of the reserve. The holds of their parent quotas are not listed. */
  items: Array<{ policy: string; subject: string; cost: number }>;
}

export interface QuotaSettledPayload {
  reservationId: string;
}

export interface QuotaRefundedPayload {
  reservationId: string;
  /** The most that went back to one window of the reservation. */
  cost: number;
}

export const quotaReserved = defineEvent<QuotaReservedPayload>('ratelimit.quota_reserved');
export const quotaCommitted = defineEvent<QuotaSettledPayload>('ratelimit.quota_committed');
export const quotaReleased = defineEvent<QuotaSettledPayload>('ratelimit.quota_released');
export const quotaRefunded = defineEvent<QuotaRefundedPayload>('ratelimit.quota_refunded');
