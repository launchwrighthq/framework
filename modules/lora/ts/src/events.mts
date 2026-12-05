// The events of `lora`. `LoraService` emits each one through the kernel event bus after the
// change. With the `queue` outbox, the relay delivers it. contracts/events/lora.json lists them.
import { defineEvent } from '@launchwrighthq/kernel';
import type { LoraOwnerKind, LoraReviewStatus } from './services/types.mts';

export interface LoraChangedPayload {
  loraId: string;
  tenantId: string;
  ownerKind: LoraOwnerKind;
  ownerId: string;
  name: string;
  version: number;
  reviewStatus: LoraReviewStatus;
}

/** A new version entered the catalog as `pending`. */
export const loraRegistered = defineEvent<LoraChangedPayload>('lora.lora_registered');
/** A review set the status to `approved` or `rejected`. */
export const loraReviewed = defineEvent<LoraChangedPayload>('lora.lora_reviewed');
