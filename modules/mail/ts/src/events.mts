// The events of `mail`. `MailSuppressions` and `TemplateVersions` emit each one through the kernel
// event bus after the change. With the `queue` outbox, the relay delivers it.
// contracts/events/mail.json lists them.
import { defineEvent } from '@launchwrighthq/kernel';
import type { SuppressionReason } from './schema.mts';

export interface AddressSuppressedPayload {
  /** The address in lower case. */
  address: string;
  /** The reason that the row holds after the change. */
  reason: SuppressionReason;
  source: string | null;
}

export interface AddressUnsuppressedPayload {
  address: string;
}

export interface TemplateVersionPayload {
  templateId: string;
  /** null: the override applies in every tenant. */
  tenantId: string | null;
  version: number;
  active: boolean;
}

export const addressSuppressed = defineEvent<AddressSuppressedPayload>('mail.address_suppressed');
export const addressUnsuppressed = defineEvent<AddressUnsuppressedPayload>('mail.address_unsuppressed');
export const templatePublished = defineEvent<TemplateVersionPayload>('mail.template_published');
/** One version of an override was turned on or off. */
export const templateToggled = defineEvent<TemplateVersionPayload>('mail.template_toggled');
