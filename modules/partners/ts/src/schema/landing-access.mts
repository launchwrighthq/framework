// The landing access of a partner that the operator sets: the doors that its landing links may open
// and the templates that its builder may take. A partner without a row has every door and every
// template.
import { col, table } from '@launchwrighthq/db';
import { uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import type { LandingDoor } from '../schema.mts';

export const landingAccess = table(
  'partners',
  'landing_access',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    partnerId: uuid().notNull(),
    /** The doors of the landing links of the partner: `web`, `pwa`, `telegram`. */
    doors: col.json<LandingDoor[]>().default(['web', 'pwa', 'telegram']),
    /** The template names of the builder. NULL: every template, also one that the product adds later. */
    templates: col.json<string[]>().nullable(),
    updatedAt: col.updatedAt(),
  },
  (t) => [uniqueIndex('partners_landing_access_partner').on(t.partnerId)],
);

export type LandingAccessRow = typeof landingAccess.$inferSelect;

/** The tables of the landing access. */
export const landingAccessTables = [landingAccess];
