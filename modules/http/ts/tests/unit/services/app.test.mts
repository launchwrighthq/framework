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
      body: JSON.stringify({ name: 'n' }),
    });
    expect(await posted.json()).toEqual({ q: 'a', id: '9', name: 'n' });
    const raw = await hono.request('/raw-body', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"a":1}' });
    expect(await raw.json()).toEqual({ input: { a: 1 }, raw: '{"a":1}' });
    const form = await hono.request('/form', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'a=1&b=2' });
    expect(await form.json()).toEqual({ a: '1', b: '2' });
    const bad = await hono.request('/items/1', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{' });
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ error: { code: 'http.body.invalid', message: 'The request body is not valid JSON' } });
  });

  const json = (body: unknown): RequestInit => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

  it('merges a key that two sources hold with equal values', async () => {
    const app = await bootApp({ http: { csrf: false } });
    const hono = buildHonoApp(app, [routes((r) => r.post('/items/:id', ({ input }) => input))]);
    const sameString = await hono.request('/items/9?id=9', json({ id: '9' }));
    expect(await sameString.json()).toEqual({ id: '9' });
    const sameNumber = await hono.request('/items/9?on=true', json({ id: 9, on: true }));
    expect(await sameNumber.json()).toEqual({ id: '9', on: true });
  });

  it.each([
    ['the path and the body', '/items/9', { id: '8' }, 'id', ['body', 'path']],
    ['the path and the query', '/items/9?id=8', {}, 'id', ['query', 'path']],
    ['the query and the body', '/items/9?q=a', { q: 'b' }, 'q', ['query', 'body']],
    ['a body object against a path string', '/items/9', { id: { $ne: '9' } }, 'id', ['body', 'path']],
    ['a body array against a query string', '/items/9?q=a', { q: ['a'] }, 'q', ['query', 'body']],
    ['a body null against a path string', '/items/9', { id: null }, 'id', ['body', 'path']],
  ])('answers 400 http.input.conflict for two values in %s', async (_name, path, body, key, sources) => {
    const app = await bootApp({ http: { csrf: false } });
    let calls = 0;
    const hono = buildHonoApp(app, [routes((r) => r.post('/items/:id', () => void (calls += 1)))]);
    const res = await hono.request(path, json(body));
    expect(res.status).toBe(400);
    const answer = (await res.json()) as { error: { message: string } };
    expect(answer).toEqual({ error: { code: 'http.input.conflict', message: `The input key "${key}" has two values: one in the ${sources[0]} and one in the ${sources[1]}.`, key, sources } });
    expect(answer.error.message).not.toMatch(/[89]|\$ne/);
    expect(calls).toBe(0);
  });

  it.each([
    ['a query name', '/items/9?q=1&q=2', { method: 'POST' }, 'query'],
    ['a form field', '/items/9', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'q=1&q=2' }, 'body'],
  ])('answers 400 http.input.conflict for %s repeated with two values', async (_name, path, init, source) => {
    const app = await bootApp({ http: { csrf: false } });
    let calls = 0;
    const hono = buildHonoApp(app, [routes((r) => r.post('/items/:id', () => void (calls += 1)))]);
    const res = await hono.request(path, init);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: { code: 'http.input.conflict', message: `The input key "q" has two values in the ${source}.`, key: 'q', sources: [source, source] } });
    expect(calls).toBe(0);
  });

  it('accepts a query name repeated with one value', async () => {
    const app = await bootApp({ http: { csrf: false } });
    const hono = buildHonoApp(app, [routes((r) => r.post('/items/:id', ({ input }) => input))]);
    expect(await (await hono.request('/items/9?q=1&q=1', { method: 'POST' })).json()).toEqual({ q: '1', id: '9' });
  });

  it('keeps a JSON body that is not an object as the input and compares nothing', async () => {
    const app = await bootApp({ http: { csrf: false } });
    const hono = buildHonoApp(app, [routes((r) => r.post('/items/:id', ({ input, body }) => ({ input, body })))]);
    const res = await hono.request('/items/9?id=8', json(['x']));
    expect(await res.json()).toEqual({ input: ['x'], body: ['x'] });
  });

  it('leaves the body of a raw route unread, so bad JSON reaches the handler', async () => {
    const app = await bootApp({ http: { csrf: false } });
    const hono = buildHonoApp(app, [routes((r) => r.post('/items/:id', async ({ ctx, input, body }) => ({ input, parsed: body !== undefined, text: await ctx.req.text() }), { body: 'raw' }))]);
    const res = await hono.request('/items/9?q=a', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{nope' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ input: { q: 'a', id: '9' }, parsed: false, text: '{nope' });
  });

  it('gives the parsed body as body, apart from the merged input', async () => {
    const app = await bootApp({ http: { csrf: false } });
    const hono = buildHonoApp(app, [
      routes((r) => {
        r.post('/items/:id', ({ input, body }) => ({ input, body, has: body !== undefined }));
        r.get('/items/:id', ({ body }) => ({ has: body !== undefined }));
      }),
    ]);
    const fromJson = await hono.request('/items/9?q=a', json({ name: 'n' }));
    expect(await fromJson.json()).toEqual({ input: { q: 'a', name: 'n', id: '9' }, body: { name: 'n' }, has: true });
    const fromForm = await hono.request('/items/9', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'a=1&b=2' });
    expect(await fromForm.json()).toEqual({ input: { a: '1', b: '2', id: '9' }, body: { a: '1', b: '2' }, has: true });
    const noBody = await hono.request('/items/9', { method: 'POST' });
    expect(await noBody.json()).toEqual({ input: { id: '9' }, has: false });
    const emptyJson = await hono.request('/items/9', { method: 'POST', headers: { 'content-type': 'application/json' }, body: ' ' });
    expect(await emptyJson.json()).toEqual({ input: { id: '9' }, has: false });
    const get = await hono.request('/items/9');
    expect(await get.json()).toEqual({ has: false });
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
        r.get('/boom/:token', ({ ctx }) => {
          throw new Error(ctx.req.url + ' https://provider.example.test/order');
        });
      }),
    ]);
    const tea = await hono.request('/teapot');
    expect(tea.status).toBe(418);
    expect(tea.headers.get('x-why')).toBe('tea');
    expect(await tea.json()).toEqual({ error: { code: 'test.teapot', message: 'I am a teapot' } });
    const boom = await hono.request('/boom/signed-link?email=customer@example.test');
    expect(boom.status).toBe(500);
    expect(await boom.json()).toEqual({ error: { code: 'http.internal', message: 'Internal server error' } });
    expect(mem.lines.filter((l) => l.msg === 'http.request.failed')).toEqual([
      expect.objectContaining({ code: 'http.internal', error: 'Error', path: '/boom/:token' }),
    ]);
    expect(JSON.stringify(mem.lines)).not.toMatch(/signed-link|customer@|provider\.example/);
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
