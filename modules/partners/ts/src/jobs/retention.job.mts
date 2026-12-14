// The retention task of delivery attempts: once a day under its leader lock, it clears the request
// and the answer of each attempt older than 30 days. The attempt rows stay, so the Deliveries page
// still counts and dates every try.
import type { DeliveryService } from '../services/deliveries.mts';
import { ATTEMPT_BODY_DAYS } from '../services/deliveries.mts';

export const RETENTION_TASK = 'partners.deliveries.retention';
export const RETENTION_EVERY_MS = 86_400_000;

/** One run: the count of attempt rows that lost their bodies. */
export function runRetention(deliveries: DeliveryService, days = ATTEMPT_BODY_DAYS): Promise<number> {
  return deliveries.clearOldBodies(days);
}
