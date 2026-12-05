// The tables of `tenancy`.
//
// `tenancy_tenants` is the tenant list itself, so it has no `tenant_id`. `tenancy_domains` is
// tenant-scoped: its `tenant_id` is a foreign key to the tenant, so `TenantScope` filters it.
import { col, table } from '@launchwrighthq/db';
import { unique } from 'drizzle-orm/pg-core';

/** The states of a tenant. A `suspended` tenant resolves, but the middleware refuses it. */
export const TENANT_STATUSES = ['active', 'suspended'] as const;
export type TenantStatus = (typeof TENANT_STATUSES)[number];

/** The states of a custom domain. Only a `verified` domain resolves to its tenant. */
export const DOMAIN_STATES = ['pending', 'verified', 'failed'] as const;
export type DomainState = (typeof DOMAIN_STATES)[number];

export const tenants = table('tenancy', 'tenants', {
  id: col.id(),
  /** The URL name of the tenant: the subdomain, the `/t/<slug>` segment and the brand folder. */
  slug: col.text().unique(),
  name: col.text(),
  status: col.text().$type<TenantStatus>().default('active'),
  createdAt: col.createdAt(),
});

export const domains = table(
  'tenancy',
  'domains',
  {
    id: col.id(),
    tenantId: col.ref(() => tenants.id, { onDelete: 'cascade' }),
    /** Lower case, no port, no trailing dot. */
    hostname: col.text(),
    /** The value of the TXT record `_lw-verify.<hostname>` is `lw-verify=<verificationToken>`. */
    verificationToken: col.text(),
    state: col.text().$type<DomainState>().default('pending'),
    /** The time of the last DNS check that gave an answer. NULL: never checked. */
    checkedAt: col.timestamp().nullable(),
    /** The time the domain became `verified` the last time. */
    verifiedAt: col.timestamp().nullable(),
    createdAt: col.createdAt(),
  },
  (t) => [unique().on(t.tenantId, t.hostname)],
);

export type TenantRow = typeof tenants.$inferSelect;
export type DomainRow = typeof domains.$inferSelect;
