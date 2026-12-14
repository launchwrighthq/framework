// One person belongs to one partner, also under a race: on the test Postgres, a member add and a
// partner create for one account run at once on separate pools, and exactly one wins.
import type { AuditLog } from '@launchwrighthq/audit';
import { authTables, UserRepository } from '@launchwrighthq/auth';
import { createDb, type Db, DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import { committedDb } from '@launchwrighthq/db/testing';
import { afterAll, describe, expect, it } from 'vitest';
import { AccessHookRegistry, AccountResolver, MemberService, PartnerLeafRegistry, PartnerService, partnersTables } from '../../../src/index.mts';

const TENANT = DEFAULT_TENANT_ID;
const SYSTEM = { userId: 'seed', tenantId: TENANT, via: 'system' as const };
const worker = await committedDb({ tables: [...authTables, ...partnersTables] });
const open: Db[] = [];

afterAll(async () => {
  for (const db of open) await db.close();
});

async function pool(): Promise<Db> {
  const db = await createDb({ driver: 'pg', url: worker.url });
  open.push(db);
  return db;
}

/** The services of one pool, with no audit store and no console sessions. */
function services(db: Db) {
  const audit = { record: async () => undefined } as unknown as AuditLog;
  const shared = { audit: () => audit, access: () => ({ endAccess: async () => 0 }), hooks: new AccessHookRegistry() };
  const partners = new PartnerService(db, { ...shared, defaults: { broadcasts: false, paymentsVisible: false, api: false, landingBuilder: false, bots: false, campaigns: true } });
  const members = new MemberService(db, {
    ...shared,
    partners,
    leaves: new PartnerLeafRegistry(),
    accounts: new AccountResolver(db),
    invite: async () => ({ url: null, expiresAt: new Date(0) }),
  });
  return { partners, members };
}

describe('MemberService and PartnerService under a race', () => {
  it('lets one account become an owner or a member, never both', async () => {
    const users = new UserRepository(worker.db);
    const [first, target] = [await users.create(TENANT, { email: 'first@example.com' }), await users.create(TENANT, { email: 'target@example.com' })];
    const [a, b] = [services(await pool()), services(await pool())];
    const partner = await a.partners.create({ tenantId: TENANT, ownerId: first.id, slug: 'first', name: 'First' }, SYSTEM);
    const outcomes = await Promise.allSettled([
      a.members.add(partner, { account: target.id, permissions: ['members.read'] }, { actor: SYSTEM, held: new Set(['members.read']) }),
      b.partners.create({ tenantId: TENANT, ownerId: target.id, slug: 'second', name: 'Second' }, SYSTEM),
    ]);
    expect(outcomes.filter((o) => o.status === 'fulfilled')).toHaveLength(1);
    const refused = outcomes.find((o) => o.status === 'rejected') as PromiseRejectedResult;
    expect(['partners.owner.taken', 'partners.member.taken']).toContain((refused.reason as { code: string }).code);
  });
});
