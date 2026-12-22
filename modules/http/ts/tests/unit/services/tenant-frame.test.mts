import { bindTenant, currentTenant, DEFAULT_TENANT } from '@launchwrighthq/db';
import { type App, currentTrace, provider, token } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { buildHonoApp, HTTP_MIDDLEWARE, type Middleware, PAGE_RENDERER, routes } from '../../../src/index.mts';
import { bootApp } from '../../support/boot.mts';

const A = '0190f0f0-0000-7000-8000-00000000000a';
const B = '0190f0f0-0000-7000-8000-00000000000b';

/** `http` finds the database by the name of its token, so a binding of that name stands in for one. */
const database = provider({ name: 'db', register: (app) => void app.instance(token<object>('db'), {}) });

/** Binds the tenant of header `x-tenant`, as the tenant middleware does from the host. */
const tenantOfHeader: Middleware = async (ctx, next) => {
  const id = ctx.req.headers.get('x-tenant');
  if (id !== null) bindTenant(id);
  return next();
};

async function boot(providers = [database]): Promise<App> {
  const app = await bootApp({}, providers);
  app.instance(HTTP_MIDDLEWARE, [tenantOfHeader]);
  return app;
}

const turn = () => new Promise<void>((resolve) => setImmediate(resolve));

/** A body that reads the ambient tenant at each chunk, after the handler returned. */
function tenantStream(chunks: number): ReadableStream<Uint8Array> {
  let left = chunks;
  return new ReadableStream({
    async pull(controller) {
      await turn();
      if (left-- === 0) return controller.close();
      controller.enqueue(new TextEncoder().encode(`${currentTenant()};`));
    },
  });
}

describe('the tenant frame of a request', () => {
  it('keeps parallel requests of two tenants apart, and starts each request with no tenant', async () => {
    const table = routes((r) =>
      r.get('/', async () => {
        const seen = [currentTenant()];
        for (let i = 0; i < 5; i++) {
          await turn();
          seen.push(currentTenant());
        }
        return { tenants: [...new Set(seen)] };
      }),
    );
    const hono = buildHonoApp(await boot(), [table]);
    const ask = async (tenant?: string) => (await hono.request('/', tenant === undefined ? {} : { headers: { 'x-tenant': tenant } })).json();
    const asked = Array.from({ length: 30 }, (_, i) => [A, B, undefined][i % 3]);
    // JSON writes an undefined list item as null.
    expect(await Promise.all(asked.map((tenant) => ask(tenant)))).toEqual(asked.map((tenant) => ({ tenants: [tenant ?? null] })));
    expect(currentTenant()).toBeUndefined();
  });

  it('keeps the tenant in a stream of a handler and of a page', async () => {
    const app = await boot();
    app.instance(PAGE_RENDERER, { render: async () => new Response(tenantStream(3), { headers: { 'x-page': '1' } }) });
    const hono = buildHonoApp(app, [
      routes((r) => {
        r.get('/stream', () => new Response(tenantStream(3), { status: 201 }));
        r.page('/page', 'home');
      }),
    ]);
    const read = async (path: string, tenant: string) => (await hono.request(path, { headers: { 'x-tenant': tenant } })).text();
    expect(await Promise.all([read('/stream', A), read('/stream', B), read('/page', A)])).toEqual([`${A};`.repeat(3), `${B};`.repeat(3), `${A};`.repeat(3)]);
    expect((await hono.request('/page')).headers.get('x-page')).toBe('1');
    expect((await hono.request('/stream')).status).toBe(201);
  });

  it('gives the end of a stream to its source when the client stops reading', async () => {
    const stopped: unknown[] = [];
    const source = () =>
      new ReadableStream<Uint8Array>({
        pull: (c) => c.enqueue(new Uint8Array([1])),
        cancel: (reason) => void stopped.push([reason, currentTenant(), currentTrace() !== undefined]),
      });
    const hono = buildHonoApp(await boot(), [routes((r) => r.get('/', () => new Response(source())))]);
    const reader = (await hono.request('/', { headers: { 'x-tenant': A } })).body?.getReader();
    await reader?.read();
    await reader?.cancel('gone');
    expect(stopped).toEqual([['gone', A, true]]);
  });

  it('gives each app of the process its own default tenant', async () => {
    const seen = async (tenant: string | null) => {
      const app = await boot();
      app.instance(DEFAULT_TENANT, tenant);
      const hono = buildHonoApp(app, [routes((r) => r.get('/', () => ({ tenant: currentTenant() ?? null })))]);
      return (await hono.request('/')).json();
    };
    expect([await seen(A), await seen(B), await seen(null)]).toEqual([{ tenant: A }, { tenant: B }, { tenant: null }]);
  });

  it('opens no frame in an app without a database', async () => {
    const hono = buildHonoApp(await boot([]), [routes((r) => r.get('/', () => 'ok'))]);
    expect((await hono.request('/')).status).toBe(200);
    expect((await hono.request('/', { headers: { 'x-tenant': A } })).status).toBe(500);
  });
});
