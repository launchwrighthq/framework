import { createApp, token } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { buildHonoApp, HTTP_GUARDS, HTTP_SIZING, HttpError, type HttpGuard, middleware, PAGE_RENDERER, REQUEST, type RequestContext, routes } from '../../../src/index.mts';
import { FIXED_SIZING } from '../../../src/testing/index.mts';
import { bootApp, memoryLogger, quiet, STAMP } from '../../support/boot.mts';

describe('buildHonoApp: request scope', () => {
  it('opens a scope per request, binds REQUEST in it and disposes it after the response', async () => {
    const app = await bootApp({ http: { csrf: false } });
    const disposed: string[] = [];
    const SCOPED = token<{ id: string; dispose(): void }>('test.scoped');
    let n = 0;
    app.scoped(SCOPED, () => {
      const id = `s${++n}`;
      return { id, dispose: () => void disposed.push(id) };
    });
    const seen: RequestContext[] = [];
    const hono = buildHonoApp(app, [
      routes((r) =>
        r.get('/users/:id', ({ ctx, input }) => {
          seen.push(ctx.get(REQUEST));
          expect(ctx.get(REQUEST)).toBe(ctx);
          return { scoped: ctx.get(SCOPED).id, input, locale: ctx.locale, query: ctx.query };
        }),
      ),
    ]);
    const a = await hono.request('/users/42?x=1');
    const b = await hono.request('/users/7');
    expect(await a.json()).toEqual({ scoped: 's1', input: { x: '1', id: '42' }, locale: 'en', query: { x: '1' } });
    expect(await b.json()).toMatchObject({ scoped: 's2' });
    expect(disposed).toEqual(['s1', 's2']);
    expect(seen[0]).not.toBe(seen[1]);
    expect(app.has(REQUEST)).toBe(false);
  });

  it('builds an app without the http provider, with the default config', async () => {
    const app = createApp({ providers: [], config: {}, logger: quiet });
    app.instance(HTTP_SIZING, FIXED_SIZING);
    await app.boot();
    const res = await buildHonoApp(app, [routes((r) => r.get('/', () => 'hi'))]).request('/');
    expect(await res.text()).toBe('hi');
  });
});

describe('buildHonoApp: handlers', () => {
  it('turns return values into responses and merges query, body and params into input', async () => {
    const app = await bootApp({ http: { csrf: false } });
    const hono = buildHonoApp(app, [
      routes((r) => {
        r.get('/none', () => undefined);
        r.get('/text', () => 'plain');
        r.get('/raw', () => new Response('raw', { status: 201 }));
        r.post('/items/:id', ({ input }) => input);
        r.post('/raw-body', async ({ ctx, input }) => ({ input, raw: await ctx.req.text() }));
        r.post('/form', ({ input }) => input);
      }),
    ]);
    expect((await hono.request('/none')).status).toBe(204);
    expect(await (await hono.request('/text')).text()).toBe('plain');
    expect((await hono.request('/raw')).status).toBe(201);
    const posted = await hono.request('/items/9?q=a', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: 'evil', name: 'n', q: 'b' }),
    });
    expect(await posted.json()).toEqual({ q: 'b', id: '9', name: 'n' });
    const raw = await hono.request('/raw-body', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"a":1}' });
    expect(await raw.json()).toEqual({ input: { a: 1 }, raw: '{"a":1}' });
    const form = await hono.request('/form', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'a=1&b=2' });
    expect(await form.json()).toEqual({ a: '1', b: '2' });
    const bad = await hono.request('/items/1', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{' });
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ error: { code: 'http.body.invalid', message: 'The request body is not valid JSON' } });
  });

  it('calls handle() of a handler object', async () => {
    const app = await bootApp();
    const endpoint = { summary: 'Echo', handle: ({ input }: { input: { id: string } }) => ({ got: input.id }) };
    const hono = buildHonoApp(app, [routes((r) => r.api({ version: 'v1' }, (a) => a.get('/echo/:id', endpoint)))]);
    expect(await (await hono.request('/v1/echo/5')).json()).toEqual({ got: '5' });
  });

  it('gives the status of an HttpError and 500 with one log line for any other error', async () => {
    const mem = memoryLogger();
    const app = createApp({ providers: [], config: {}, logger: mem.logger });
    app.instance(HTTP_SIZING, FIXED_SIZING);
    await app.boot();
    const hono = buildHonoApp(app, [
      routes((r) => {
        r.get('/teapot', () => {
          throw new HttpError(418, 'test.teapot', 'I am a teapot', { headers: { 'x-why': 'tea' } });
        });
        r.get('/boom', () => {
          throw new Error('secret detail');
        });
      }),
    ]);
    const tea = await hono.request('/teapot');
    expect(tea.status).toBe(418);
    expect(tea.headers.get('x-why')).toBe('tea');
    expect(await tea.json()).toEqual({ error: { code: 'test.teapot', message: 'I am a teapot' } });
    const boom = await hono.request('/boom');
    expect(boom.status).toBe(500);
    expect(await boom.json()).toEqual({ error: { code: 'http.internal', message: 'Internal server error' } });
    expect(mem.lines.filter((l) => l.msg === 'http.request.failed')).toHaveLength(1);
  });

  it('answers 404 with a JSON error for an unknown path', async () => {
    const app = await bootApp();
    const res = await buildHonoApp(app, []).request('/nothing');
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: { code: 'http.not_found', message: 'Not found' } });
  });
});

describe('buildHonoApp: group settings', () => {
  it('runs group middleware outer first, then route middleware, and sets the cache header', async () => {
    const app = await bootApp();
    const order: string[] = [];
    const tag = (name: string) =>
      middleware(async (_ctx, next) => {
        order.push(name);
        return next();
      });
    const hono = buildHonoApp(app, [
      routes((r) =>
        r.group({ middleware: [tag('outer')], cache: 'public, max-age=60' }, (g) =>
          g.group({ middleware: [tag('inner')] }, (i) => i.get('/x', () => 'x', { middleware: [tag('route')] })),
        ),
      ),
    ]);
    const res = await hono.request('/x');
    expect(order).toEqual(['outer', 'inner', 'route']);
    expect(res.headers.get('cache-control')).toBe('public, max-age=60');
  });

  it('applies the rate limit of a group', async () => {
    const app = await bootApp();
    const hono = buildHonoApp(app, [routes((r) => r.group({ rateLimit: '2/min' }, (g) => g.get('/r', () => 'ok')))]);
    const codes = [];
    for (let i = 0; i < 3; i++) codes.push((await hono.request('/r')).status);
    expect(codes).toEqual([200, 200, 429]);
  });

  it('fails the build when a route sets auth and no guard handles it', async () => {
    const app = await bootApp();
    const table = routes((r) => r.group({ auth: 'session' }, (g) => g.get('/me', () => 'me')));
    expect(() => buildHonoApp(app, [table])).toThrow(expect.objectContaining({ code: 'http.guard.missing' }));
  });

  it('runs the guard that handles the route', async () => {
    const app = await bootApp();
    const guard: HttpGuard = (route) =>
      route.auth?.includes('session')
        ? {
            enforces: ['auth'],
            middleware: async (ctx, next) => {
              if (ctx.req.headers.get('x-session') !== 'good') throw new HttpError(401, 'auth.required', 'Sign in');
              ctx.actor = { id: 'u1' };
              return next();
            },
          }
        : undefined;
    app.instance(HTTP_GUARDS, [guard]);
    const table = routes((r) => r.group({ auth: 'session' }, (g) => g.get('/me', ({ ctx }) => ({ actor: ctx.actor?.id }))));
    const hono = buildHonoApp(app, [table]);
    expect((await hono.request('/me')).status).toBe(401);
    expect(await (await hono.request('/me', { headers: { 'x-session': 'good' } })).json()).toEqual({ actor: 'u1' });
  });

  it('fails the build when only an auth guard exists for a route that also sets permission', async () => {
    const app = await bootApp();
    const authOnly: HttpGuard = (route) => (route.auth ? { enforces: ['auth'], middleware: async (_ctx, next) => next() } : undefined);
    app.instance(HTTP_GUARDS, [authOnly]);
    const table = routes((r) => r.group({ auth: 'session', permission: 'x.read' }, (g) => g.get('/x', () => 'x')));
    expect(() => buildHonoApp(app, [table])).toThrow(expect.objectContaining({ code: 'http.guard.missing', context: expect.objectContaining({ missing: ['permission'] }) }));
  });

  it('fails the build when a permission guard returns middleware for a route without auth enforcement', async () => {
    const app = await bootApp();
    const permOnly: HttpGuard = (route) => (route.permission ? { enforces: ['permission'], middleware: async (_ctx, next) => next() } : undefined);
    app.instance(HTTP_GUARDS, [permOnly]);
    const table = routes((r) => r.group({ auth: 'session', permission: 'x.read' }, (g) => g.get('/x', () => 'x')));
    expect(() => buildHonoApp(app, [table])).toThrow(expect.objectContaining({ context: expect.objectContaining({ missing: ['auth'] }) }));
  });

  it('answers 401 when every guard passes the request on and no actor is set', async () => {
    const app = await bootApp();
    const passThrough: HttpGuard = (route) => (route.auth ? { enforces: ['auth'], middleware: async (_ctx, next) => next() } : undefined);
    app.instance(HTTP_GUARDS, [passThrough]);
    const hono = buildHonoApp(app, [routes((r) => r.group({ auth: ['session', 'api-key'] }, (g) => g.get('/me', () => 'me')))]);
    expect((await hono.request('/me')).status).toBe(401);
  });

  it('fails the build for two routes with the same method and path', async () => {
    const app = await bootApp();
    const a = routes((r) => r.get('/x', () => 'a'));
    const b = routes((r) => r.get('/x', () => 'b'));
    expect(() => buildHonoApp(app, [a, b])).toThrow(expect.objectContaining({ code: 'http.route.duplicate' }));
  });

  it('renders pages through PAGE_RENDERER and skips them without one', async () => {
    const table = routes((r) => r.group({ ssr: true }, (g) => g.page('/about', 'about')));
    const without = await bootApp();
    expect((await buildHonoApp(without, [table]).request('/about')).status).toBe(404);
    const withRenderer = await bootApp();
    withRenderer.instance(PAGE_RENDERER, { render: async (page, ctx) => new Response(`<h1>${page} ${ctx.locale}</h1>`) });
    expect(await (await buildHonoApp(withRenderer, [table]).request('/about')).text()).toBe('<h1>about en</h1>');
  });

  it('answers a CORS preflight for a path without an OPTIONS route', async () => {
    const app = await bootApp({ http: { cors: { origins: ['https://app.example.com'], credentials: true } } });
    const hono = buildHonoApp(app, [routes((r) => r.post('/api/x', () => 'x', { csrf: false }))]);
    const pre = await hono.request('/api/x', {
      method: 'OPTIONS',
      headers: { origin: 'https://app.example.com', 'access-control-request-method': 'POST', 'access-control-request-headers': 'content-type' },
    });
    expect(pre.status).toBe(204);
    expect(pre.headers.get('access-control-allow-origin')).toBe('https://app.example.com');
    expect(pre.headers.get('access-control-allow-credentials')).toBe('true');
    const post = await hono.request('/api/x', { method: 'POST', headers: { origin: 'https://app.example.com' } });
    expect(post.headers.get('access-control-allow-origin')).toBe('https://app.example.com');
    const other = await hono.request('/api/x', { method: 'OPTIONS', headers: { origin: 'https://evil.example', 'access-control-request-method': 'POST' } });
    expect(other.status).toBe(403);
  });

  it('checks CSRF on unsafe methods by default', async () => {
    const app = await bootApp();
    const hono = buildHonoApp(app, [
      routes((r) => {
        r.get('/form', () => 'form');
        r.post('/submit', () => 'done');
      }),
    ]);
    const page = await hono.request('/form');
    const cookie = /__Host-lw_csrf=([^;]+)/.exec(page.headers.get('set-cookie') ?? '')?.[1];
    expect(cookie).toBeDefined();
    const denied = await hono.request('/submit', { method: 'POST', headers: { cookie: `sid=1; __Host-lw_csrf=${cookie}` } });
    expect(denied.status).toBe(403);
    const allowed = await hono.request('/submit', { method: 'POST', headers: { cookie: `sid=1; __Host-lw_csrf=${cookie}`, 'x-csrf-token': cookie! } });
    expect(allowed.status).toBe(200);
    expect((await hono.request('/submit', { method: 'POST' })).status).toBe(200);
  });
});

describe('buildHonoApp: release header', () => {
  const table = routes((r) => {
    r.get('/ok', () => ({ ok: true }));
    r.get('/denied', () => {
      throw new HttpError(403, 'test.denied', 'Denied');
    });
    r.get('/broken', () => {
      throw new Error('boom');
    });
    r.post('/submit', () => 'ok');
  });

  it('sets x-lw-release of the stamp on a successful answer', async () => {
    const hono = buildHonoApp(await bootApp({ stamp: STAMP }), [table]);
    expect((await hono.request('/ok')).headers.get('x-lw-release')).toBe(STAMP.release);
  });

  it('sets x-lw-release on a refusal, a failure and a missing route', async () => {
    const hono = buildHonoApp(await bootApp({ stamp: STAMP }), [table]);
    const answers = await Promise.all([
      hono.request('/denied'),
      hono.request('/broken'),
      hono.request('/missing'),
      hono.request('/submit', { method: 'POST', headers: { cookie: 'sid=1' } }),
    ]);
    expect(answers.map((r) => [r.status, r.headers.get('x-lw-release')])).toEqual([
      [403, STAMP.release],
      [500, STAMP.release],
      [404, STAMP.release],
      [403, STAMP.release],
    ]);
  });

  it('sets x-lw-release on the health answer', async () => {
    const hono = buildHonoApp(await bootApp({ stamp: STAMP }), []);
    expect((await hono.request('/health')).headers.get('x-lw-release')).toBe(STAMP.release);
  });

  it('sends release dev for an app with no stamp section', async () => {
    const hono = buildHonoApp(await bootApp(), [table]);
    expect((await hono.request('/ok')).headers.get('x-lw-release')).toBe('dev');
  });
});
