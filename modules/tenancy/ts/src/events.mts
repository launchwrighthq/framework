// The events of `tenancy`. `TenantService` and `DomainService` emit each one through the kernel
// event bus after the change commits. With the `queue` outbox, the relay delivers it.
// contracts/events/tenancy.json lists them.
import { defineEvent } from '@launchwrighthq/kernel';
import type { DomainState, TenantStatus } from './schema.mts';

export interface TenantChangedPayload {
  tenantId: string;
  slug: string;
  name: string;
  status: TenantStatus;
}

export interface DomainChangedPayload {
  domainId: string;
  tenantId: string;
  hostname: string;
  state: DomainState;
}

export interface DomainStateChangedPayload extends DomainChangedPayload {
  /** The state before the check. */
  from: DomainState;
}

export const tenantCreated = defineEvent<TenantChangedPayload>('tenancy.tenant_created');
/** A rename, a suspend or a resume. */
export const tenantUpdated = defineEvent<TenantChangedPayload>('tenancy.tenant_updated');
export const domainAdded = defineEvent<DomainChangedPayload>('tenancy.domain_added');
export const domainRemoved = defineEvent<DomainChangedPayload>('tenancy.domain_removed');
/** A DNS check moved the domain to `verified`, `pending` or `failed`. */
export const domainStateChanged = defineEvent<DomainStateChangedPayload>('tenancy.domain_state_changed');
