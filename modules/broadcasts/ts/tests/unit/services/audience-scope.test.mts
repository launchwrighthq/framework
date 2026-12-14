// The audience scope: a limit that server code sets on a campaign. It joins every criterion, it stays
// through a change of the words or the criteria, a page job stops the campaign when the scope closes,
// and the sender of the campaign reaches each row.
import { users } from '@launchwrighthq/auth/schema';
import { z } from '@launchwrighthq/kernel';
import { deliveries } from '@launchwrighthq/notify';
import { eq, like } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { BROADCAST_CRITERIA, defineScope, SCOPE_CLOSED } from '../../../src/index.mts';
import { makeWords } from '../../../src/testing/index.mts';
import { TENANT, type TestApp, testApp } from '../../support/app.mts';

let t: TestApp;
afterEach(async () => {
  await t.app.shutdown();
});

/** The domains whose scope said no. */
const closed = new Set<string>();

/** A test app with scope `team`: the users whose email is in one domain. */
async function boot(): Promise<TestApp> {
  closed.clear();
  t = await testApp();
  t.app.get(BROADCAST_CRITERIA).scope(
    defineScope({
      key: 'team',
      label: 'One email domain',
      schema: z.object({ domain: z.string().min(3) }),
      where: (v) => like(users.email, `%@${v.domain}`),
      live: (v) => Promise.resolve(!closed.has(v.domain)),
    }),
  );
  return t;
}

const WORDS = makeWords({ en: 'Hello' });
const team = (domain: string) => ({ key: 'team', value: { domain } });

describe('AudienceRegistry.scope', () => {
  it('keeps every criterion inside the scope', async () => {
    await boot();
    const inside = await t.user({ email: 'a@in.example', locale: 'de' });
    await t.user({ email: 'b@in.example', locale: 'en' });
    await t.user({ email: 'c@out.example', locale: 'de' });
    expect(await t.campaigns.count(TENANT, { criteria: {}, scope: team('in.example') })).toBe(2);
    expect(await t.campaigns.count(TENANT, { criteria: { locales: ['de'] }, scope: team('in.example') })).toBe(1);
    const page = await t.app.get(BROADCAST_CRITERIA).page(t.db, { criteria: { locales: ['de'] }, scope: team('in.example') }, TENANT, null, 10, new Date());
    expect(page.map((m) => m.userId)).toEqual([inside]);
  });

  it('refuses an unknown scope and a bad value', async () => {
    await boot();
    await expect(t.campaigns.count(TENANT, { criteria: {}, scope: { key: 'nope', value: {} } })).rejects.toMatchObject({ status: 400, code: 'broadcasts.audience.scope' });
    await expect(t.campaigns.count(TENANT, { criteria: {}, scope: team('x') })).rejects.toMatchObject({ status: 400, code: 'broadcasts.audience.invalid' });
  });

  it('keeps the scope through a change without one and refuses a scope of another key', async () => {
    await boot();
    const c = await t.campaigns.create(TENANT, { name: 'Team', channels: ['telegram'], audience: { criteria: {}, scope: team('in.example') }, words: WORDS });
    const changed = await t.campaigns.update(TENANT, c.id, { audience: { criteria: { locales: ['en'] } } });
    expect(changed.audience).toEqual({ criteria: { locales: ['en'] }, scope: team('in.example') });
    const moved = await t.campaigns.update(TENANT, c.id, { audience: { criteria: {}, scope: team('other.example') } });
    expect(moved.audience.scope).toEqual(team('other.example'));
    const plain = await t.campaigns.create(TENANT, { name: 'All', channels: ['telegram'], audience: { criteria: {} }, words: WORDS });
    await expect(t.campaigns.update(TENANT, plain.id, { audience: { criteria: {}, scope: team('in.example') } })).rejects.toMatchObject({ status: 409, code: 'broadcasts.scope.fixed' });
  });

  it('sends only inside the scope, with the sender of the campaign in each row', async () => {
    await boot();
    const inside = await t.user({ email: 'a@in.example' });
    await t.user({ email: 'c@out.example' });
    const c = await t.campaigns.create(TENANT, { name: 'Team', channels: ['telegram'], audience: { criteria: {}, scope: team('in.example') }, words: WORDS, sender: 'bot-7' });
    await t.campaigns.send(TENANT, c.id);
    await t.pump();
    expect(t.tg.delivered().map((d) => d.recipient.userId)).toEqual([inside]);
    expect(t.tg.sent.map((d) => d.message.data)).toEqual([{ campaignId: c.id, sender: 'bot-7' }]);
  });

  it('cancels the campaign at the next page when the scope closes, and sends nothing', async () => {
    await boot();
    await t.user({ email: 'a@in.example' });
    const c = await t.campaigns.create(TENANT, { name: 'Team', channels: ['telegram'], audience: { criteria: {}, scope: team('in.example') }, words: WORDS });
    await t.campaigns.send(TENANT, c.id);
    closed.add('in.example');
    await t.pump();
    const after = await t.campaigns.get(TENANT, c.id);
    expect([after.state, after.lastError]).toEqual(['cancelled', SCOPE_CLOSED]);
    expect(await t.db.select().from(deliveries).where(eq(deliveries.campaignId, c.id))).toEqual([]);
  });
});
