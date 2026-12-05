import { buildSnapshot } from '@launchwrighthq/db';
import { z } from '@launchwrighthq/kernel';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { analyticsEvents, type Actor } from '../../../src/index.mts';
import { type Setup, setup, T1, T2 } from '../../support/setup.mts';

let s: Setup;
const ann: Actor = { userId: 'user-ann', tenantId: T1 };

beforeEach(async () => {
  s = await setup();
});
/** Setups that one test opens besides `s`. */
const opened: Setup[] = [];

afterEach(async () => {
  await s.db.close();
  for (const o of opened.splice(0)) await o.db.close();
});

describe('track', () => {
  it('stores the event in the tenant of the actor, with now as the default time', async () => {
    const row = await s.analytics.track('checkout.completed', { plan: 'pro', amount: 9 }, ann);
    expect(row).toMatchObject({ name: 'checkout.completed', tenantId: T1, actorId: 'user-ann', props: { plan: 'pro', amount: 9 } });
    expect(row.at.toISOString()).toBe('2026-11-11T10:00:00.000Z');
    const at = new Date('2026-01-01T00:00:00Z');
    expect((await s.analytics.track('page.view', {}, { userId: 'v1', tenantId: T2 }, at)).at).toEqual(at);
    const rows = (await s.db.execute(sql`select tenant_id, name from analytics_events order by at`)).rows;
    expect(rows).toEqual([
      { tenant_id: T2, name: 'page.view' },
      { tenant_id: T1, name: 'checkout.completed' },
    ]);
  });

  it('checks the props against the schema of a defined event and stores the parsed props', async () => {
    const signup = s.analytics.defineTrackedEvent('user.signed_up', z.object({ method: z.enum(['email', 'google']), ref: z.string().default('none') }));
    const row = await signup.track({ method: 'email' }, ann);
    expect(row.props).toEqual({ method: 'email', ref: 'none' });
    await expect(s.analytics.track('user.signed_up', { method: 'fax' }, ann)).rejects.toMatchObject({ code: 'analytics.event.invalid' });
  });

  it('refuses a bad name, a bad actor, a bad tenant, a bad date and props that are too large', async () => {
    await expect(s.analytics.track('Bad Name', {}, ann)).rejects.toMatchObject({ code: 'analytics.event.name' });
    await expect(s.analytics.track('a.b', {}, { userId: '', tenantId: T1 })).rejects.toMatchObject({ code: 'analytics.event.actor' });
    await expect(s.analytics.track('a.b', {}, { userId: 'u', tenantId: 'nope' })).rejects.toMatchObject({ code: 'db.tenant.invalid' });
    await expect(s.analytics.track('a.b', {}, ann, new Date('x'))).rejects.toMatchObject({ code: 'analytics.event.at' });
    await expect(s.analytics.track('a.b', { big: 'x'.repeat(20_000) }, ann)).rejects.toMatchObject({ code: 'analytics.event.too-large' });
    await expect(s.analytics.track('a.b', [] as unknown as Record<string, unknown>, ann)).rejects.toMatchObject({ code: 'analytics.event.invalid' });
  });

  it('refuses an undefined event in strict mode', async () => {
    const strict = await setup({ strict: true });
    opened.push(strict);
    await expect(strict.analytics.track('a.b', {}, ann)).rejects.toMatchObject({ code: 'analytics.event.unknown' });
    strict.analytics.defineTrackedEvent('a.b', z.object({}));
    await expect(strict.analytics.track('a.b', {}, ann)).resolves.toMatchObject({ name: 'a.b' });
  });

  it('refuses a second definition with another schema, and bad dims', () => {
    const schema = z.object({ plan: z.string() });
    s.analytics.defineTrackedEvent('x.y', schema, { dims: ['plan'] });
    expect(() => s.analytics.defineTrackedEvent('x.y', schema, { dims: ['plan'] })).not.toThrow();
    expect(() => s.analytics.defineTrackedEvent('x.y', z.object({}))).toThrow(expect.objectContaining({ code: 'analytics.event.exists' }));
    expect(() => s.analytics.defineTrackedEvent('x.z', schema, { dims: ["a'b"] })).toThrow(expect.objectContaining({ code: 'analytics.event.dims' }));
  });

  it('puts (tenant_id, name, at) in the schema snapshot, with a primary key of (id, at)', () => {
    const [entry] = buildSnapshot([analyticsEvents]).tables;
    expect(entry).toMatchObject({ module: 'analytics', key: 'events', name: 'analytics_events', tenantScoped: true, primaryKey: ['id', 'at'] });
    expect(entry?.indexes.map((i) => i.columns)).toEqual(expect.arrayContaining([['tenant_id', 'name', 'at']]));
    expect(entry?.uniques).toEqual([]);
  });
});
