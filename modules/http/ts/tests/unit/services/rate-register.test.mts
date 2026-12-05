// A deployed app refuses the inline rates that count in the memory of one process: route tables,
// hand-mounted `rateLimit()` and the middleware of every request.
import { type App, createApp, provider } from '@launchwrighthq/kernel';
import { afterEach, describe, expect, it } from 'vitest';
import { buildHonoApp, HTTP_MIDDLEWARE, HTTP_SIZING, httpProvider, MemoryRateStore, RATE_POLICIES, RATE_STORE, type RateStore, rateLimit, routes } from '../../../src/index.mts';
import { FIXED_SIZING, fixedSizingProvider } from '../../../src/testing/index.mts';
import { quiet } from '../../support/boot.mts';

const opened: App[] = [];
afterEach(async () => {
  for (const app of opened.splice(0)) await app.shutdown();
});

async function deployed(kernel: Record<string, unknown> = {}): Promise<App> {
  const app = createApp({ providers: [httpProvider, fixedSizingProvider], config: { kernel: { deployedEnvs: ['production'], ...kernel } }, env: 'production', logger: quiet });
  opened.push(app);
  await app.boot();
  return app;
}

/** A store that another process shares: it has no `local` flag. */
const sharedStore: RateStore = { hit: async (_key, windowMs, now) => ({ count: 1, resetAt: now + windowMs }) };

const inlineRoute = routes((r) => r.get('/inline', () => 'ok', { rateLimit: '5/min', id: 'inline' }));
const mounted = routes((r) => r.get('/mounted', () => 'ok', { middleware: [rateLimit('7/min')], id: 'mounted' }));
const localError = (route: string, spec: string) =>
  expect.objectContaining({
    code: 'kernel.driver.local',
    message: expect.stringContaining(`route "${route}" has the inline rate limit ${spec}`),
    context: expect.objectContaining({ module: 'http', key: 'ratelimit.store', envFile: '.env.production' }),
  });

describe('checkRateRegister', () => {
  it('fails buildHonoApp for a route table rate in memory', async () => {
    const app = await deployed();
    expect(() => buildHonoApp(app, [inlineRoute])).toThrow(localError('inline', '5/min'));
  });

  it('fails buildHonoApp for a hand-mounted rateLimit in memory', async () => {
    const app = await deployed();
    expect(() => buildHonoApp(app, [mounted])).toThrow(localError('mounted', '7/min'));
  });

  it('fails buildHonoApp for a rateLimit in the middleware of every request', async () => {
    const app = await deployed();
    app.instance(HTTP_MIDDLEWARE, [rateLimit('9/min')]);
    expect(() => buildHonoApp(app, [routes((r) => r.get('/plain', () => 'ok'))])).toThrow(localError('*', '9/min'));
  });

  it('refuses a memory store that the middleware takes as an option', async () => {
    const app = await deployed();
    app.instance(RATE_STORE, sharedStore);
    const own = routes((r) => r.get('/own', () => 'ok', { middleware: [rateLimit('3/min', { store: new MemoryRateStore() })], id: 'own' }));
    expect(() => buildHonoApp(app, [own])).toThrow(localError('own', '3/min'));
  });

  it('accepts every inline rate when RATE_STORE is a shared store', async () => {
    const app = await deployed();
    app.instance(RATE_STORE, sharedStore);
    expect(() => buildHonoApp(app, [inlineRoute, mounted])).not.toThrow();
  });

  it('accepts a route table rate that the ratelimit module counts through inline', async () => {
    const app = await deployed();
    app.instance(RATE_POLICIES, {
      has: () => false,
      take: () => Promise.reject(new Error('not used')),
      peek: () => Promise.reject(new Error('not used')),
      route: () => ({ middleware: async (_ctx, next) => next(), afterGuards: false }),
      inline: () => ({ middleware: async (_ctx, next) => next(), afterGuards: false }),
    });
    expect(() => buildHonoApp(app, [inlineRoute])).not.toThrow();
  });

  it('accepts memory rates when kernel.allowLocalDrivers names http.rate.memory', async () => {
    const app = await deployed({ allowLocalDrivers: ['http.rate.memory'] });
    expect(() => buildHonoApp(app, [inlineRoute, mounted])).not.toThrow();
  });

  it('throws kernel.unbound for an inline rate in an app without RATE_STORE', async () => {
    const sizing = provider({ name: 'sizing', register: (a) => void a.instance(HTTP_SIZING, FIXED_SIZING) });
    const app = createApp({ providers: [sizing], config: { kernel: { deployedEnvs: ['production'] } }, env: 'production', logger: quiet });
    opened.push(app);
    await app.boot();
    expect(() => buildHonoApp(app, [mounted])).toThrow(expect.objectContaining({ code: 'kernel.unbound' }));
  });
});
