// The services of `referrals` on the test Postgres of lw test, each on its own pool, so two calls
// really overlap. PGlite runs one transaction at a time, so a race needs this.
import { randomUUID } from 'node:crypto';
import { authTables, UserRepository, visitors } from '@launchwrighthq/auth';
import { createDb, type Db, DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import { committedDb } from '@launchwrighthq/db/testing';
import type { EventBus } from '@launchwrighthq/kernel';
import { afterAll } from 'vitest';
import { botAdapter, CaptureService, ClaimService, LinkService, NamedRegistry, type Qualifier, referralsTables, signedInQualifier, telegramAdapter, webAdapter } from '../../src/index.mts';
import type { CaptureAdapter, FraudSignal } from '../../src/index.mts';
import { rewardServices } from './rewards-pg.mts';

export const TENANT = DEFAULT_TENANT_ID;

/** The worker database of the file, with the tables of `auth` and `referrals`. Call it at the top of the file. */
export async function postgres(): Promise<{ admin: Db; pool: () => Promise<Db> }> {
  const worker = await committedDb({ tables: [...authTables, ...referralsTables] });
  const open: Db[] = [];
  afterAll(async () => {
    for (const db of open) await db.close();
  });
  return {
    admin: worker.db,
    async pool() {
      const db = await createDb({ driver: 'pg', url: worker.url });
      open.push(db);
      return db;
    },
  };
}

/** An event bus that records the name of each event. */
export function recordingBus(): EventBus & { names: string[] } {
  const names: string[] = [];
  return {
    names,
    on: () => () => undefined,
    emit: async (e) => void names.push(e.name),
    setTransport: () => undefined,
  };
}

/** The link, capture and claim services of `db`, with the framework adapters and `qualifier`. */
export function services(db: Db, opts: { qualifier?: Qualifier; events?: EventBus } = {}) {
  const links = new LinkService(db, 'r_');
  const adapters = new NamedRegistry<CaptureAdapter>('capture').register(webAdapter('r_')).register(telegramAdapter('r_')).register(botAdapter('r_'));
  const qualifier = opts.qualifier ?? signedInQualifier;
  const claims = new ClaimService(db, {
    links,
    signals: new NamedRegistry<FraudSignal>('signal'),
    qualifiers: new NamedRegistry<Qualifier>('qualifier').register(qualifier),
    qualifier: qualifier.name,
    claimWindow: 30,
    rewards: rewardServices(db).rewards,
    ...(opts.events !== undefined ? { events: opts.events } : {}),
  });
  return { links, capture: new CaptureService(db, { adapters, links }), claims, users: new UserRepository(db) };
}

/** A visitor row with no user and no referral. */
export async function insertVisitor(db: Db): Promise<string> {
  const [row] = await db.insert(visitors).values({ tenantId: TENANT, cookieHash: randomUUID(), lastSeenAt: new Date('2026-12-12T09:00:00Z') }).returning({ id: visitors.id });
  return row?.id ?? '';
}
