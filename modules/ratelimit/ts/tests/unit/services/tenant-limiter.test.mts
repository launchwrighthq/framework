import { asTenant } from '@launchwrighthq/db';
import type { RequestContext } from '@launchwrighthq/http';
import { createContainer, jsonLogger } from '@launchwrighthq/kernel';
import { fakeClock } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { type FakeRateStoreDriver, RateLimiter, ratelimitConfig, RateStoreManager, tenantLimiter } from '../../../src/index.mts';

const A = '0000000a-0000-4000-8000-000000000001';
const B = '0000000b-0000-4000-8000-000000000001';
const ADA = { email: 'ada@example.com' };

function limiters(policy: Record<string, unknown> = { limit: 1, window: '1m', by: ['email'] }) {
  const cfg = ratelimitConfig.parse({ store: 'fake', policies: { p: policy } });
  const stores = new RateStoreManager({ default: 'fake', drivers: {} }, createContainer());
  const plain = new RateLimiter(cfg, stores, { log: jsonLogger({ write: () => undefined }), clock: fakeClock('2026-12-01T00:00:00Z') });
  return { plain, view: tenantLimiter(plain), fake: stores.driver('fake') as FakeRateStoreDriver };
}

describe('tenantLimiter', () => {
  it('counts one email once per tenant, apart from the plain limiter', async () => {
    const { plain, view } = limiters();
    expect((await asTenant(A, () => view.take('p', ADA))).ok).toBe(true);
    expect((await asTenant(A, () => view.take('p', ADA))).ok).toBe(false);
    expect((await asTenant(B, () => view.peek('p', ADA))).remaining).toBe(1);
    expect((await asTenant(B, () => view.take('p', ADA))).ok).toBe(true);
    expect((await plain.take('p', ADA)).ok).toBe(true);
  });

  it('puts the tenant before the subject, and before the hash of a hashed policy', async () => {
    const open = limiters();
    const hashed = limiters({ limit: 1, window: '1m', by: ['email'], hash: true });
    const bucketOf = async (l: typeof open) => (await asTenant(A, () => l.view.take('p', ADA))).bucket?.key;
    expect(await bucketOf(open)).toBe(`rl:p:fw:tenant:${A}:ada%40example.com`);
    expect(await bucketOf(hashed)).toMatch(new RegExp(`^rl:p:fw:tenant:${A}:[0-9a-f]{64}$`));
  });

  it('resets and refunds only the bucket of the current tenant', async () => {
    const { view } = limiters();
    const taken = await asTenant(A, () => view.take('p', ADA));
    await asTenant(B, () => view.take('p', ADA));
    await asTenant(B, () => view.reset('p', ADA));
    expect((await asTenant(B, () => view.peek('p', ADA))).remaining).toBe(1);
    expect((await asTenant(A, () => view.peek('p', ADA))).remaining).toBe(0);
    expect(await view.refund(taken)).toBe(true);
    expect((await asTenant(A, () => view.peek('p', ADA))).remaining).toBe(1);
  });

  it('reserves with the cost of the item in the current tenant, and releases it', async () => {
    const { view } = limiters({ limit: 3, window: '1m', by: ['email'] });
    const held = await asTenant(A, () => view.reserve([{ policy: 'p', subject: ADA, cost: 2 }]));
    expect((await asTenant(A, () => view.peek('p', ADA))).remaining).toBe(1);
    expect((await asTenant(B, () => view.peek('p', ADA))).remaining).toBe(3);
    expect(await view.release(held)).toBe(1);
    expect((await asTenant(A, () => view.peek('p', ADA))).remaining).toBe(3);
  });

  it('gives the ambient tenant to a policy keyed by tenant', async () => {
    const { view } = limiters({ limit: 1, window: '1m', by: ['tenant'] });
    expect((await asTenant(A, () => view.take('p', {}))).bucket?.key).toBe(`rl:p:fw:tenant:${A}:${A}`);
  });

  it('answers 429 on a route only for the tenant that used the limit up', async () => {
    const { view } = limiters({ limit: 1, window: '1m', by: ['ip'] });
    const { middleware, afterGuards } = view.route('p');
    const ctx = { params: {}, ip: '203.0.113.7' } as unknown as RequestContext;
    const call = (id: string) => asTenant(id, async () => (await middleware(ctx, async () => new Response('ok'))).status);
    expect([await call(A), await call(A), await call(B)]).toEqual([200, 429, 200]);
    expect(afterGuards).toBe(false);
  });

  it('rejects without an ambient tenant, and counts nothing', async () => {
    const { view, fake } = limiters();
    const operations = [() => view.take('p', ADA), () => view.peek('p', ADA), () => view.reset('p', ADA), () => view.reserve([{ policy: 'p', subject: ADA }])];
    for (const run of operations) await expect(run()).rejects.toMatchObject({ code: 'db.tenant.missing' });
    expect(fake.calls).toEqual([]);
  });
});
