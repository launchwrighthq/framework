import { createHmac } from 'node:crypto';
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { CLOCK } from '@launchwrighthq/kernel';
import { fakeClock } from '@launchwrighthq/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildHonoApp, encodeActor, type ForwardOptions, HTTP_GUARDS, type HttpGuard, routes } from '../../../src/index.mts';
import { bootApp } from '../../support/boot.mts';

const KEY = 'forward-key-forward-key-forward-key';
const NOW = '2026-11-16T10:00:00Z';
const ACTOR = { id: 'u1', userId: 'u1', tenantId: 't1', sessionId: 's1', via: 'session' };

/** The `auth: 'session'` guard of the test: a request with `x-test-user` has the session actor. */
const sessionGuard: HttpGuard = (route) =>
  route.auth?.includes('session') === true
    ? {
        enforces: ['auth'],
        middleware: async (ctx, next) => {
          if (ctx.actor !== undefined) return next();
          if (ctx.req.headers.get('x-test-user') === null) return Response.json({ error: { code: 'auth.unauthenticated', message: 'Sign in first' } }, { status: 401 });
          ctx.actor = ACTOR;
          return next();
        },
      }
    : undefined;

const KEY_ACTOR = { id: 'u1', userId: 'u1', tenantId: 't1', via: 'api-key', scopes: ['items:read'], scopeLeaves: ['items.read'], keyId: 'k1' };

/** The `auth: 'api-key'` guard of the test: a request with `x-test-key` has the key actor. */
const keyGuard: HttpGuard = (route) =>
  route.auth?.includes('api-key') === true
    ? {
        enforces: [],
        middleware: async (ctx, next) => {
          if (ctx.req.headers.get('x-test-key') !== null) ctx.actor = KEY_ACTOR;
          return next();
        },
      }
    : undefined;

interface Seen {
  method: string;
  url: string;
  headers: IncomingHttpHeaders;
  body: string;
}

let server: Server;
let base = '';
const seen: Seen[] = [];
let release: () => void = () => undefined;

beforeAll(async () => {
  server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      seen.push({ method: req.method ?? '', url: req.url ?? '', headers: req.headers, body: Buffer.concat(chunks).toString('utf8') });
      if (req.url === '/api/stream') {
        res.writeHead(200, { 'content-type': 'text/plain' });
        res.write('first;');
        new Promise<void>((resolve) => (release = resolve)).then(() => res.end('second'), () => res.end());
        return;
      }
      res.setHeader('set-cookie', ['a=1; Path=/', 'b=2; Path=/']);
      res.writeHead(201, { 'cache-control': 'no-store', 'content-type': 'application/json', 'x-app': 'admin' });
      res.end(JSON.stringify({ echo: Buffer.concat(chunks).toString('utf8') }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
});

beforeEach(() => {
  seen.length = 0;
});

async function forwardApp(options: Partial<ForwardOptions> = {}, forward: Record<string, unknown> = { key: KEY, targets: { 'admin.serve': base } }) {
  const app = await bootApp({ http: { forward } });
  app.instance(HTTP_GUARDS, [keyGuard, sessionGuard]);
  app.instance(CLOCK, fakeClock(NOW));
  return buildHonoApp(app, [routes((r) => r.forward({ name: 'domain', prefix: '/api', target: 'admin.serve', auth: 'session', csrf: 'origin', ...options }))]);
}

describe('buildHonoApp: forward routes', () => {
  it('answers 401 at Node for a request with no session', async () => {
    const hono = await forwardApp();
    const res = await hono.request('/api/items');
    expect(res.status).toBe(401);
    expect(seen).toEqual([]);
  });

  it('refuses a cross-origin POST at Node', async () => {
    const hono = await forwardApp();
    const res = await hono.request('/api/items', {
      method: 'POST',
      headers: { 'x-test-user': '1', origin: 'https://evil.example', 'content-type': 'application/json' },
      body: '{}',
    });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: { code: 'http.csrf.origin' } });
    expect(seen).toEqual([]);
  });

  it('refuses a request over the rate limit at Node', async () => {
    const hono = await forwardApp({ rateLimit: '1/min' });
    expect((await hono.request('/api/items', { headers: { 'x-test-user': '1' } })).status).toBe(201);
    expect((await hono.request('/api/items', { headers: { 'x-test-user': '1' } })).status).toBe(429);
    expect(seen).toHaveLength(1);
  });

  it('replaces a forged actor header with the signed actor of the session', async () => {
    const hono = await forwardApp();
    await hono.request('/api/items?page=2', { headers: { 'x-test-user': '1', 'x-lw-actor': 'forged', 'x-lw-actor-sig': 't=1,v1=00' } });
    const value = encodeActor(ACTOR);
    const seconds = Date.parse(NOW) / 1000;
    const mac = createHmac('sha256', KEY).update(`${seconds}\nGET\n/api/items?page=2\n${value}`).digest('hex');
    expect(seen[0]?.headers['x-lw-actor']).toBe(value);
    expect(seen[0]?.headers['x-lw-actor-sig']).toBe(`t=${seconds},v1=${mac}`);
  });

  it('passes the method, path, query and body on and keeps the response headers', async () => {
    const hono = await forwardApp();
    const res = await hono.request('/api/files/7?v=1', {
      method: 'PUT',
      headers: { 'x-test-user': '1', 'content-type': 'application/json', 'x-forwarded-for': '6.6.6.6' },
      body: '{"name":"a"}',
    });
    expect(seen[0]).toMatchObject({ method: 'PUT', url: '/api/files/7?v=1', body: '{"name":"a"}' });
    expect(seen[0]?.headers['x-forwarded-for']).toBeUndefined();
    expect(res.status).toBe(201);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('x-app')).toBe('admin');
    expect(res.headers.getSetCookie()).toEqual(['a=1; Path=/', 'b=2; Path=/']);
    expect(await res.json()).toEqual({ echo: '{"name":"a"}' });
  });

  it('streams the response body before the app process ends it', async () => {
    const hono = await forwardApp();
    const res = await hono.request('/api/stream', { headers: { 'x-test-user': '1' } });
    const reader = (res.body as ReadableStream<Uint8Array>).getReader();
    const first = await reader.read();
    expect(new TextDecoder().decode(first.value)).toBe('first;');
    release();
    let rest = '';
    for (let part = await reader.read(); !part.done; part = await reader.read()) rest += new TextDecoder().decode(part.value);
    expect(rest).toBe('second');
  });

  it('answers 502 when the app process does not answer', async () => {
    const closed = createServer();
    await new Promise<void>((resolve) => closed.listen(0, '127.0.0.1', resolve));
    const { port } = closed.address() as AddressInfo;
    await new Promise<void>((resolve, reject) => closed.close((err) => (err ? reject(err) : resolve())));
    const hono = await forwardApp({}, { key: KEY, targets: { 'admin.serve': `http://127.0.0.1:${port}` } });
    const res = await hono.request('/api/items', { headers: { 'x-test-user': '1' } });
    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({ error: { code: 'http.forward.unreachable' } });
  });

  it('refuses to build a forward route whose target has no address', async () => {
    await expect(forwardApp({}, { key: KEY, targets: {} })).rejects.toMatchObject({ code: 'http.forward.target' });
  });

  it('signs the scope leaves of an api key actor under v2', async () => {
    const hono = await forwardApp({ auth: ['session', 'api-key'] });
    await hono.request('/api/items', { headers: { 'x-test-key': '1' } });
    const value = encodeActor(KEY_ACTOR);
    const seconds = Date.parse(NOW) / 1000;
    const mac = createHmac('sha256', KEY).update(`${seconds}\nGET\n/api/items\n${value}`).digest('hex');
    expect(JSON.parse(Buffer.from(value, 'base64url').toString('utf8'))).toEqual({ userId: 'u1', sessionId: null, tenantId: 't1', via: 'api-key', scopes: ['items.read'] });
    expect(seen[0]?.headers['x-lw-actor']).toBe(value);
    expect(seen[0]?.headers['x-lw-actor-sig']).toBe(`t=${seconds},v2=${mac}`);
  });

  it('refuses to build a forward route without a signing key', async () => {
    await expect(forwardApp({}, { targets: { 'admin.serve': base } })).rejects.toMatchObject({ code: 'http.forward.key' });
  });
});
