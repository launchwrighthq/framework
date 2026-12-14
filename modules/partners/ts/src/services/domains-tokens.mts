// The tokens of the domains part of `partners`. `registerDomains` binds both.
import { token } from '@launchwrighthq/kernel';
import type { DomainsDriver } from '../drivers/domains/contract.mts';
import type { DomainService } from './domains.mts';

/** The domains of partner links: add, check, remove, the link choice and the sync job. */
export const PARTNER_DOMAINS = token<DomainService>('partners.domains');

/** The driver of the `partners.domains` kind. A provider that binds it first replaces the one of config. */
export const DOMAINS_DRIVER = token<DomainsDriver>('partners.domains.driver');
