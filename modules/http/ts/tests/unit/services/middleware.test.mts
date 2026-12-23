import { CLOCK, LOGGER } from '@launchwrighthq/kernel';
import { fakeClock } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import {
  bodyLimit,
  buildHonoApp,
  inCidr,
  MemoryRateStore,
  parseCidr,
  parseIp,
  parseRate,
  parseSize,
  rateLimit,
  RATE_STORE,
  routes,
  timeout,
} from '../../../src/index.mts';
import { bootApp, memoryLogger } from '../../support/boot.mts';

describe('clientIp', () => {
  const table = routes((r) => r.get('/ip', ({ ctx }) => ({ ip: ctx.ip ?? null, remote: ctx.remoteAddr ?? null })));

  it('uses the peer address and ignores X-Forwarded-For without trusted proxies', async () => {
    const hono = buildHonoApp(await bootApp(), [table]);
    const res = await hono.request('/ip', { headers: { 'x-forwarded-for': '1.2.3.4' } }, { lwRemoteAddr: '203.0.113.9' });
    expect(await res.json()).toEqual({ ip: '203.0.113.9', remote: '203.0.113.9' });
    const mapped = await hono.request('/ip', {}, { lwRemoteAddr: '::ffff:203.0.113.10' });
    expect(await mapped.json()).toMatchObject({ ip: '203.0.113.10' });
  });

  it('walks X-Forwarded-For from the right through trusted proxies only', async () => {
    const hono = buildHonoApp(await bootApp({ http: { trustedProxies: ['10.0.0.0/8', '192.168.1.1'] } }), [table]);
    const env = { lwRemoteAddr: '10.0.0.5' };
    const via = async (xff: string) => (await hono.request('/ip', { headers: { 'x-forwarded-for': xff } }, env)).json();
    expect(await via('6.6.6.6, 1.2.3.4, 192.168.1.1')).toMatchObject({ ip: '1.2.3.4' });
    expect(await via('1.2.3.4, 10.9.9.9')).toMatchObject({ ip: '1.2.3.4' });
    expect(await via('not-an-ip')).toMatchObject({ ip: '10.0.0.5' });
    const direct = await hono.request('/ip', { headers: { 'x-forwarded-for': '1.2.3.4' } }, { lwRemoteAddr: '203.0.113.9' });
    expect(await direct.json()).toMatchObject({ ip: '203.0.113.9' });
  });

  it('matches CIDR ranges, also for IPv4-mapped IPv6', () => {
    expect(inCidr(parseIp('10.1.2.3')!, parseCidr('10.0.0.0/8'))).toBe(true);
    expect(inCidr(parseIp('::ffff:10.1.2.3')!, parseCidr('10.0.0.0/8'))).toBe(true);
    expect(inCidr(parseIp('2001:db8::5')!, parseCidr('2001:db8::/32'))).toBe(true);
    expect(inCidr(parseIp('2001:db9::5')!, parseCidr('2001:db8::/32'))).toBe(false);
    expect(() => parseCidr('10.0.0.0/33')).toThrow(expect.objectContaining({ code: 'http.cidr.invalid' }));
  });
});

describe('bodyLimit', () => {
  it('refuses a large Content-Length and a large streamed body with 413', async () => {
    const app = await bootApp({ http: { csrf: false, bodyLimit: 8 } });
    const hono = buildHonoApp(app, [
      routes((r) => {
        r.post('/echo', async ({ ctx }) => ctx.req.text());
        r.post('/big', async ({ ctx }) => ctx.req.text(), { bodyLimit: '1kb' });
      }),
    ]);
    expect(await (await hono.request('/echo', { method: 'POST', body: '12345678' })).text()).toBe('12345678');
    expect((await hono.request('/echo', { method: 'POST', body: '123456789' })).status).toBe(413);
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(new TextEncoder().encode('12345'));
        c.enqueue(new TextEncoder().encode('67890'));
        c.close();
      },
    });
    const streamed = await hono.request('/echo', { method: 'POST', body: stream, duplex: 'half' } as RequestInit);
    expect(streamed.status).toBe(413);
    expect(await streamed.json()).toMatchObject({ error: { code: 'http.body.too_large' } });
    expect((await hono.request('/big', { method: 'POST', body: '123456789' })).status).toBe(200);
  });

  it('answers an oversized body from the middleware of the group when bodyLimitAfterMiddleware is true', async () => {
    const app = await bootApp({ http: { csrf: false, bodyLimit: 8 } });
    const refuse = async () => new Response('gone', { status: 404 });
    const hono = buildHonoApp(app, [
      routes((r) => {
        r.group({ prefix: '/after', middleware: [refuse], bodyLimitAfterMiddleware: true }, (g) => g.post('/x', async ({ ctx }) => ctx.req.text()));
        r.group({ prefix: '/before', middleware: [refuse] }, (g) => g.post('/x', async ({ ctx }) => ctx.req.text()));
      }),
    ]);
    const big = { method: 'POST', body: '123456789', headers: { 'content-length': '9' } };
    expect((await hono.request('/after/x', big)).status).toBe(404);
    expect((await hono.request('/before/x', big)).status).toBe(413);
  });

  it('still answers 413 behind the middleware when it passes the request on', async () => {
    const app = await bootApp({ http: { csrf: false, bodyLimit: 8 } });
    const pass = async (_c: unknown, next: () => Promise<Response | void>) => next();
    const hono = buildHonoApp(app, [routes((r) => r.group({ prefix: '/after', middleware: [pass as never], bodyLimitAfterMiddleware: true }, (g) => g.post('/x', async ({ ctx }) => ctx.req.text())))]);
    expect((await hono.request('/after/x', { method: 'POST', body: '123456789' })).status).toBe(413);
  });

  it('answers with the status, code and message of config http.bodyLimitRefusal', async () => {
    const refusal = { status: 400, code: 'bad_request', message: 'The body is too large.' };
    const app = await bootApp({ http: { csrf: false, bodyLimit: 8, bodyLimitRefusal: refusal } });
    const hono = buildHonoApp(app, [routes((r) => r.post('/echo', async ({ ctx }) => ctx.req.text()))]);
    const res = await hono.request('/echo', { method: 'POST', body: '123456789' });
    expect(res.status).toBe(refusal.status);
    expect(await res.json()).toEqual({ error: { code: refusal.code, message: refusal.message } });
  });

  it('refuses a refusal status outside 4xx', () => {
    expect(() => bodyLimit(8, { status: 500 })).toThrow(expect.objectContaining({ code: 'http.body.refusal' }));
  });

  it('parses a size with its unit into bytes', () => {
    expect(parseSize('1mb')).toBe(1048576);
    expect(parseSize('512kb')).toBe(524288);
    expect(parseSize(10)).toBe(10);
    expect(() => parseSize('lots')).toThrow(/not a size/);
  });
});

describe('timeout', () => {
  it('logs only the route template for a late error', async () => {
    const app = await bootApp();
    const clock = fakeClock();
    const mem = memoryLogger();
    app.instance(CLOCK, clock);
    app.instance(LOGGER, mem.logger);
    const api = buildHonoApp(app, [routes((r) => {
      r.get('/slow/:token', async ({ ctx }) => {
        await clock.sleep(2000);
        throw new Error(ctx.req.url);
      }, { timeout: 1000 });
    })]);
    const pending = api.request('/slow/private-signature?contact=customer');
    await clock.advance(1000);
    expect((await pending).status).toBe(504);
    await clock.advance(1000);
    expect(mem.lines).toContainEqual(expect.objectContaining({ msg: 'http.timeout.late_error', path: '/slow/:token', error: 'Error' }));
    expect(JSON.stringify(mem.lines)).not.toMatch(/private-signature|customer/);
  });

  it('answers 504 when the injected clock passes the deadline', async () => {
    const app = await bootApp();
    const clock = fakeClock();
    app.instance(CLOCK, clock);
    const hono = buildHonoApp(app, [
      routes((r) => {
        r.get('/slow', () => new Promise<string>(() => undefined), { timeout: 5000 });
        r.get('/fast', () => 'fast', { timeout: 1000 });
      }),
    ]);
    const pending = hono.request('/slow');
    await clock.advance(5000);
    const slow = await pending;
    expect(slow.status).toBe(504);
    expect(await slow.json()).toMatchObject({ error: { code: 'http.timeout' } });
    expect((await hono.request('/fast')).status).toBe(200);
  });

  it('refuses a bad value', () => {
    expect(() => timeout(0)).toThrow(/positive/);
  });
});

describe('rateLimit', () => {
  it('parses a rate with its window into a limit', () => {
    expect(parseRate('60/min')).toEqual({ limit: 60, windowMs: 60_000 });
    expect(parseRate('5/s')).toEqual({ limit: 5, windowMs: 1_000 });
    expect(parseRate('100/15m')).toEqual({ limit: 100, windowMs: 900_000 });
    expect(parseRate('1000/day')).toEqual({ limit: 1000, windowMs: 86_400_000 });
    expect(() => parseRate('60 per minute')).toThrow(expect.objectContaining({ code: 'http.rate.invalid' }));
    expect(() => parseRate('0/min')).toThrow(/not a rate/);
  });

  it('counts per client in a fixed window and sends the X-RateLimit headers', async () => {
    let now = 1_000_000_040_000;
    const app = await bootApp();
    const limiter = rateLimit('2/min', { now: () => now });
    const hono = buildHonoApp(app, [routes((r) => r.get('/r', () => 'ok', { middleware: [limiter] }))]);
    const hit = (ip: string) => hono.request('/r', {}, { lwRemoteAddr: ip });
    const first = await hit('203.0.113.1');
    expect(first.headers.get('x-ratelimit-limit')).toBe('2');
    expect(first.headers.get('x-ratelimit-remaining')).toBe('1');
    expect(first.headers.get('x-ratelimit-reset')).toBe('1000000080');
    expect(first.headers.get('ratelimit-limit')).toBeNull();
    expect((await hit('203.0.113.1')).status).toBe(200);
    const third = await hit('203.0.113.1');
    expect(third.status).toBe(429);
    expect(third.headers.get('retry-after')).toBe('40');
    expect(await third.json()).toEqual({ error: { code: 'http.rate.limited', message: 'Too many requests' } });
    expect((await hit('203.0.113.2')).status).toBe(200);
    now += 40_000;
    expect((await hit('203.0.113.1')).status).toBe(200);
  });

  it('uses the RATE_STORE of the container', async () => {
    const app = await bootApp();
    const store = new MemoryRateStore();
    app.instance(RATE_STORE, store);
    const hono = buildHonoApp(app, [routes((r) => r.get('/r', () => 'ok', { rateLimit: '5/min' }))]);
    await hono.request('/r');
    expect(store.size).toBe(1);
  });

  it('drops windows after their end', async () => {
    const store = new MemoryRateStore();
    await store.hit('a', 1000, 0);
    await store.hit('b', 1000, 500);
    expect(store.size).toBe(2);
    await store.hit('c', 1000, 5000);
    expect(store.size).toBe(1);
  });
});
