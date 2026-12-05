import type { AddressInfo } from 'node:net';
import type { App } from '@launchwrighthq/kernel';
import type { Hono } from 'hono';
import { afterEach, describe, expect, it } from 'vitest';
import { buildHonoApp, entries, routes, serveNode } from '../../../src/index.mts';
import { bootApp } from '../../support/boot.mts';

async function hono() {
  return buildHonoApp(await bootApp(), [
    routes((r) => {
      r.get('/ip', ({ ctx }) => ({ ip: ctx.ip ?? null, path: ctx.url.pathname, query: ctx.query }));
      r.post('/echo', async ({ ctx }) => ctx.req.text(), { csrf: false });
    }),
  ]);
}

const g = globalThis as Record<string, unknown>;
let worker: App | undefined;

afterEach(async () => {
  delete g.addEventListener;
  delete g.Bunny;
  await worker?.shutdown();
  worker = undefined;
});

describe('entries', () => {
  it('workers: answers a Request and gives CF-Connecting-IP as the peer address', async () => {
    const handler = entries.workers(await hono());
    const res = await handler.fetch(new Request('https://example.com/ip?a=1', { headers: { 'cf-connecting-ip': '198.51.100.7' } }), { KV: {} });
    expect(await res.json()).toEqual({ ip: '198.51.100.7', path: '/ip', query: { a: '1' } });
  });

  it('workers: gives the bindings of the Worker env to the request context', async () => {
    const assets = { fetch: async () => new Response('asset') };
    const app = buildHonoApp(await bootApp(), [routes((r) => r.get('/env', ({ ctx }) => ({ same: ctx.env?.ASSETS === assets })))]);
    const res = await entries.workers(app).fetch(new Request('https://example.com/env'), { ASSETS: assets });
    expect(await res.json()).toEqual({ same: true });
  });

  it('lambda: answers an API Gateway v2 event with the source IP', async () => {
    const handler = entries.lambda(await hono());
    const event = {
      version: '2.0',
      routeKey: '$default',
      rawPath: '/ip',
      rawQueryString: 'a=1',
      headers: { host: 'example.com' },
      isBase64Encoded: false,
      body: null,
      requestContext: {
        accountId: '1',
        apiId: 'api',
        domainName: 'example.com',
        domainPrefix: 'example',
        http: { method: 'GET', path: '/ip', protocol: 'HTTP/1.1', sourceIp: '198.51.100.8', userAgent: 'test' },
        requestId: 'req',
        routeKey: '$default',
        stage: '$default',
        time: '11/Nov/2026:00:00:00 +0000',
        timeEpoch: 0,
      },
    };
    const result = (await handler(event as never)) as { statusCode: number; body: string };
    expect(result.statusCode).toBe(200);
    expect(JSON.parse(result.body)).toEqual({ ip: '198.51.100.8', path: '/ip', query: { a: '1' } });
  });

  it('fastly: registers a fetch listener that answers the event with the client address', async () => {
    let listener: ((evt: unknown) => void) | undefined;
    g.addEventListener = (type: string, fn: (evt: unknown) => void) => {
      expect(type).toBe('fetch');
      listener = fn;
    };
    entries.fastly(await hono());
    let answer: Promise<Response> | undefined;
    listener?.({
      request: new Request('https://example.com/ip'),
      client: { address: '198.51.100.9' },
      server: {},
      respondWith: (r: Promise<Response>) => {
        answer = r;
      },
    });
    expect(await (await answer!).json()).toMatchObject({ ip: '198.51.100.9' });
  });

  it('bunny: serves through Bunny.v1.serve', async () => {
    let serveFn: ((req: Request) => Promise<Response>) | undefined;
    g.Bunny = { v1: { serve: (fn: (req: Request) => Promise<Response>) => (serveFn = fn) } };
    entries.bunny(await hono());
    const res = await serveFn!(new Request('https://example.com/echo', { method: 'POST', body: 'hi' }));
    expect(await res.text()).toBe('hi');
  });

  it('fastly and bunny throw http.entry.runtime outside their runtime', async () => {
    const app = await hono();
    expect(() => entries.fastly(app)).toThrow(expect.objectContaining({ code: 'http.entry.runtime' }));
    expect(() => entries.bunny(app)).toThrow(expect.objectContaining({ code: 'http.entry.runtime' }));
  });

  it.each([
    ['node without the app option', (h: Hono) => entries.node(h, 0, { hostname: '127.0.0.1' })],
    ['serveNode without the app option', (h: Hono) => serveNode(h, 0, { hostname: '127.0.0.1' })],
    ['workers', (h: Hono) => entries.workers(h)],
    ['lambda', (h: Hono) => entries.lambda(h)],
    ['fastly', (h: Hono) => entries.fastly(h)],
    ['bunny', (h: Hono) => entries.bunny(h)],
  ])('refuses to serve a worker-role app through %s', async (_name, serve) => {
    g.addEventListener = () => undefined;
    g.Bunny = { v1: { serve: () => undefined } };
    worker = await bootApp({ kernel: { role: 'worker' } });
    expect(() => serve(buildHonoApp(worker!, []))).toThrow(expect.objectContaining({ code: 'http.serve.role' }));
  });

  it('node: serves on a port and gives the socket address as the peer address', async () => {
    const server = entries.node(await hono(), 0, { hostname: '127.0.0.1' });
    await new Promise<void>((resolve) => (server.listening ? resolve() : server.once('listening', () => resolve())));
    const { port } = server.address() as AddressInfo;
    try {
      const res = await fetch(`http://127.0.0.1:${port}/ip`);
      expect(await res.json()).toMatchObject({ ip: '127.0.0.1', path: '/ip' });
    } finally {
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    }
  });
});
