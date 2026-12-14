// The domains service of one replica on a database, over the fake domains driver, with a recording
// audit log and a list of the partners whose twin answers were stamped.
import type { AuditLog } from '@launchwrighthq/audit';
import type { Db } from '@launchwrighthq/db';
import { snapshotDb } from '@launchwrighthq/db/testing';
import { fakeClock, type FakeClock } from '@launchwrighthq/kernel/testing';
import { eq } from 'drizzle-orm';
import { FakeDomainsDriver } from '../../src/drivers/domains/fake.mts';
import { links } from '../../src/schema.mts';
import { DomainService } from '../../src/services/domains.mts';
import { tables } from './integrations.mts';

export interface DomainsWorld {
  db: Db;
  clock: FakeClock;
  driver: FakeDomainsDriver;
  domains: DomainService;
  audits: Array<Record<string, unknown>>;
  stamped: string[];
}

/** The service of one replica on `db`. Two replicas on one database share the driver only when given one. */
export function domainsOn(db: Db, opts: { driver?: FakeDomainsDriver; clock?: FakeClock; reserved?: string[] } = {}): DomainsWorld {
  const audits: Array<Record<string, unknown>> = [];
  const stamped: string[] = [];
  const audit = { record: (e: Record<string, unknown>) => Promise.resolve(audits.push(e)) } as unknown as AuditLog;
  const driver = opts.driver ?? new FakeDomainsDriver();
  const clock = opts.clock ?? fakeClock('2026-12-14T10:00:00Z');
  const domains = new DomainService(db, {
    driver: () => driver,
    audit: () => audit,
    clock,
    stamp: (id) => Promise.resolve(void stamped.push(id)),
    reserved: opts.reserved ?? ['partners.example.com'],
  });
  return { db, clock, driver, domains, audits, stamped };
}

/** A fresh PGlite database with the referrals and partners tables, and the service on it. */
export async function domainsWorld(opts: { reserved?: string[] } = {}): Promise<DomainsWorld> {
  return domainsOn(await snapshotDb({ tables }), opts);
}

/** Deletes a link softly, as the links service does. */
export async function archiveLink(db: Db, linkId: string, at: Date): Promise<void> {
  await db.update(links).set({ archivedAt: at }).where(eq(links.id, linkId));
}
