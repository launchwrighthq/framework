// A route `rateLimit` that names a policy resolves it through RATE_POLICIES (the `ratelimit` module).
import { describe, expect, it } from 'vitest';
import { buildHonoApp, HTTP_GUARDS, isRateSpec, type Middleware, RATE_POLICIES, type RatePolicies, routes } from '../../../src/index.mts';
import { bootApp } from '../../support/boot.mts';

/** RATE_POLICIES with one policy that refuses every request after `limit` and records the order. */
function policies(limit: number, afterGuards: boolean, order: string[]): RatePolicies {
  let used = 0;
  const middleware: Middleware = async (ctx, next) => {
    order.push(`limit:${ctx.actor?.id ?? 'none'}`);
    used += 1;
    if (used > limit) return Response.json({ error: { code: 'ratelimit.limited' } }, { status: 429, headers: { 'retry-after': '1' } });
    return next();
  };
  const take = { ok: true, policy: 'p', limit, remaining: limit, resetAt: 0, retryAfterMs: 0 };
  return {
    has: (name) => name === 'auth.sign-in',
    take: async () => take,
    peek: async () => take,
    route: () => ({ middleware, afterGuards }),
  };
}

describe('route rateLimit with a policy name', () => {
  it('tells an inline rate from a policy name', () => {
    expect(isRateSpec('60/min')).toBe(true);
    expect(isRateSpec(' 5 / 15m')).toBe(true);
    expect(isRateSpec('auth.sign-in')).toBe(false);
  });

  it('fails buildHonoApp with http.rate.policy when no ratelimit module is bound', async () => {
    const app = await bootApp();
    expect(() => buildHonoApp(app, [routes((r) => r.post('/sign-in', () => 'ok', { rateLimit: 'auth.sign-in' }))])).toThrow(
      expect.objectContaining({ code: 'http.rate.policy', message: expect.stringMatching(/not installed/) }),
    );
  });

  it('fails buildHonoApp with http.rate.policy for an unknown policy', async () => {
    const app = await bootApp();
    app.instance(RATE_POLICIES, policies(1, false, []));
    expect(() => buildHonoApp(app, [routes((r) => r.post('/x', () => 'ok', { rateLimit: 'nope' }))])).toThrow(
      expect.objectContaining({ code: 'http.rate.policy', message: expect.stringMatching(/no such policy/) }),
    );
  });

  it('runs the policy middleware and keeps the inline spec working', async () => {
    const app = await bootApp();
    const order: string[] = [];
    app.instance(RATE_POLICIES, policies(1, false, order));
    const hono = buildHonoApp(app, [
      routes((r) => {
        r.get('/named', () => 'ok', { rateLimit: 'auth.sign-in' });
        r.get('/inline', () => 'ok', { rateLimit: '1/min' });
      }),
    ]);
    expect((await hono.request('/named')).status).toBe(200);
    expect((await hono.request('/named')).status).toBe(429);
    expect((await hono.request('/inline')).status).toBe(200);
    const inline = await hono.request('/inline');
    expect(inline.status).toBe(429);
    expect(await inline.json()).toMatchObject({ error: { code: 'http.rate.limited' } });
  });

  it('runs a policy that keys by the actor after the guards', async () => {
    const app = await bootApp();
    const order: string[] = [];
    app.instance(RATE_POLICIES, policies(5, true, order));
    const guard: Middleware = async (ctx, next) => {
      order.push('guard');
      ctx.actor = { id: 'u1' };
      return next();
    };
    app.instance(HTTP_GUARDS, [() => ({ middleware: guard, enforces: ['auth'] })]);
    const hono = buildHonoApp(app, [routes((r) => r.get('/me', () => 'ok', { auth: 'session', rateLimit: 'auth.sign-in' }))]);
    expect((await hono.request('/me')).status).toBe(200);
    expect(order).toEqual(['guard', 'limit:u1']);
  });
});
