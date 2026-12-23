// The audience criteria: each core criterion, a product criterion, the live count, and the refusals.
import { identities, users } from '@launchwrighthq/auth/schema';
import { DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import { z } from '@launchwrighthq/kernel';
import { RBAC } from '@launchwrighthq/rbac';
import { eq, sql } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { BROADCAST_CRITERIA, defineCriterion, defineScope } from '../../../src/index.mts';
import { TENANT, type TestApp, testApp } from '../../support/app.mts';

const OTHER = '0190f0f0-0000-7000-8000-0000000000b2';
const DAY = 86_400_000;

let t: TestApp;
afterEach(async () => {
  await t.app.shutdown();
});

async function boot(): Promise<TestApp> {
  t = await testApp();
  return t;
}

/** The ids that the criteria give, sorted. */
async function ids(criteria: Record<string, unknown>, tenantId = TENANT): Promise<string[]> {
  const registry = t.app.get(BROADCAST_CRITERIA);
  const now = new Date();
  return (await registry.page(t.db, { criteria }, tenantId, null, 100, now)).map((m) => m.userId).sort();
}

const sorted = (...list: string[]) => [...list].sort();

describe('AudienceRegistry core criteria', () => {
  it('keeps the readers of a locale or of its language', async () => {
    await boot();
    const de = await t.user({ locale: 'de' });
    const at = await t.user({ locale: 'de-AT' });
    await t.user({ locale: 'en' });
    expect(await ids({ locales: ['de'] })).toEqual(sorted(de, at));
  });

  it('keeps the readers that a channel can reach', async () => {
    await boot();
    const mail = await t.user({ email: 'mail@example.com' });
    const tg = await t.user();
    await t.db.update(users).set({ email: null }).where(eq(users.id, tg));
    await t.db.insert(identities).values({ tenantId: TENANT, userId: tg, provider: 'telegram', subject: '777' });
    expect(await ids({ channels: ['telegram'] })).toEqual([tg]);
    expect(await ids({ channels: ['email'] })).toEqual([mail]);
  });

  it('keeps the readers by sign-up age and by last seen time', async () => {
    await boot();
    const old = await t.user();
    const fresh = await t.user();
    const now = Date.now();
    await t.db.update(users).set({ createdAt: new Date(now - 40 * DAY), lastSeenAt: new Date(now - 20 * DAY) }).where(eq(users.id, old));
    await t.db.update(users).set({ lastSeenAt: new Date(now - DAY) }).where(eq(users.id, fresh));
    expect(await ids({ signupAge: { minDays: 30 } })).toEqual([old]);
    expect(await ids({ signupAge: { maxDays: 7 } })).toEqual([fresh]);
    expect(await ids({ lastSeen: { minDays: 14 } })).toEqual([old]);
    expect(await ids({ lastSeen: { maxDays: 7 } })).toEqual([fresh]);
  });

  it('keeps the readers that hold a role', async () => {
    await boot();
    const member = await t.user();
    await t.user();
    const rbac = t.app.get(RBAC);
    const system = { userId: 'seed', tenantId: TENANT, via: 'system' as const };
    const role = await rbac.createRole(system, { slug: 'pro', label: 'Pro', tenantId: TENANT });
    await rbac.assign(system, member, role.id, TENANT);
    expect(await ids({ roles: ['pro'] })).toEqual([member]);
  });

  it('reads the campaign tenant and lets only the platform tenant name other tenants', async () => {
    await boot();
    const own = await t.user();
    const other = await t.user({ tenantId: OTHER });
    expect(await ids({})).toEqual([own]);
    expect(await ids({ tenants: [OTHER] }, DEFAULT_TENANT_ID)).toEqual([other]);
    expect(() => t.app.get(BROADCAST_CRITERIA).check({ criteria: { tenants: [DEFAULT_TENANT_ID] } }, OTHER)).toThrow(expect.objectContaining({ status: 400, code: 'broadcasts.audience.tenant' }));
  });

  it('leaves out a blocked user', async () => {
    await boot();
    const active = await t.user();
    const blocked = await t.user();
    await t.db.update(users).set({ status: 'blocked' }).where(eq(users.id, blocked));
    expect(await ids({})).toEqual([active]);
  });
});

describe('AudienceRegistry checks', () => {
  it('refuses an unknown criterion and a bad value with 400', async () => {
    await boot();
    const registry = t.app.get(BROADCAST_CRITERIA);
    expect(() => registry.check({ criteria: { planet: 'mars' } }, TENANT)).toThrow(expect.objectContaining({ status: 400, code: 'broadcasts.audience.unknown' }));
    expect(() => registry.check({ criteria: { locales: 'de' } }, TENANT)).toThrow(expect.objectContaining({ status: 400, code: 'broadcasts.audience.invalid' }));
    expect(() => registry.check({ criteria: { channels: ['pigeon'] } }, TENANT)).toThrow(expect.objectContaining({ status: 400, code: 'broadcasts.audience.invalid' }));
  });
});

describe('AudienceRegistry.register', () => {
  it('adds a product criterion that the live count reads', async () => {
    await boot();
    const named = await t.user({ email: 'pro-ada@example.com' });
    await t.user({ email: 'bob@example.com' });
    t.app.get(BROADCAST_CRITERIA).register(
      defineCriterion({ key: 'emailPrefix', label: 'Email starts with', schema: z.string().min(1), where: (v) => sql`${users.email} like ${`${v}%`}` }),
    );
    expect(await t.campaigns.count(TENANT, { criteria: { emailPrefix: 'pro-' } })).toBe(1);
    expect(await ids({ emailPrefix: 'pro-' })).toEqual([named]);
    expect(t.app.get(BROADCAST_CRITERIA).list().map((c) => c.key)).toContain('emailPrefix');
  });

  it('waits for a criterion and a scope whose condition comes from a promise', async () => {
    await boot();
    const named = await t.user({ email: 'pro-ada@example.com' });
    await t.user({ email: 'pro-bob@other.example' });
    await t.user({ email: 'carl@example.com' });
    const registry = t.app.get(BROADCAST_CRITERIA);
    registry.register(defineCriterion({ key: 'listed', label: 'On a list', schema: z.string(), where: async (v) => sql`${users.email} like ${`${v}%`}` }));
    registry.scope(defineScope({ key: 'team', label: 'One domain', schema: z.string(), where: async (v) => sql`${users.email} like ${`%@${v}`}` }));
    const spec = { criteria: { listed: 'pro-' }, scope: { key: 'team', value: 'example.com' } };
    expect(await t.campaigns.count(TENANT, spec)).toBe(1);
    expect((await registry.page(t.db, spec, TENANT, null, 10, new Date())).map((m) => m.userId)).toEqual([named]);
    expect(() => registry.where(spec, TENANT, new Date())).toThrow(expect.objectContaining({ code: 'broadcasts.audience.async' }));
  });

  it('refuses a second criterion with a known key', async () => {
    await boot();
    const again = defineCriterion({ key: 'locales', label: 'x', schema: z.string(), where: () => sql`true` });
    expect(() => t.app.get(BROADCAST_CRITERIA).register(again)).toThrow(expect.objectContaining({ code: 'broadcasts.criterion.exists' }));
  });
});
