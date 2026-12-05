import { describe, expect, it, vi } from 'vitest';
import { buildHonoApp, HTTP_SIZING, readSizing, routes } from '../../../src/index.mts';
import { bootApp } from '../../support/boot.mts';

/** A handler that waits until the test opens the gate. `waiting` counts the handlers that wait. */
function gate(): { wait: () => Promise<string>; open: () => void; readonly waiting: number } {
  let release!: () => void;
  let waiting = 0;
  const opened = new Promise<void>((resolve) => (release = resolve));
  return {
    wait: async () => {
      waiting += 1;
      await opened;
      waiting -= 1;
      return 'done';
    },
    open: () => release(),
    get waiting() {
      return waiting;
    },
  };
}

const sized = (maxInFlight: number) => ({ ...readSizing({ read: () => undefined, hostCpus: () => 1, hostMemory: () => undefined }), maxInFlight });

describe('admission classes', () => {
  it('caps the default class from the sizing and answers 503 with Retry-After when it is full', async () => {
    const app = await bootApp();
    app.instance(HTTP_SIZING, sized(2));
    const g = gate();
    const hono = buildHonoApp(app, [routes((r) => r.get('/slow', g.wait))]);
    const a = hono.request('/slow');
    const b = hono.request('/slow');
    await vi.waitFor(() => expect(g.waiting).toBe(2));
    const refused = await hono.request('/slow');
    expect(refused.status).toBe(503);
    expect(refused.headers.get('retry-after')).toBe('1');
    expect(await refused.json()).toEqual({ error: { code: 'http.admission.full', message: 'The server is busy. Retry later.' } });
    g.open();
    expect((await a).status).toBe(200);
    expect((await b).status).toBe(200);
    expect((await hono.request('/slow')).status).toBe(200);
  });

  it('counts each class apart: a full bulk class leaves default and critical open', async () => {
    const app = await bootApp({ http: { admission: { retryAfterSeconds: 7, classes: { bulk: { maxInFlight: 1 } } } } });
    app.instance(HTTP_SIZING, sized(1));
    const g = gate();
    const hono = buildHonoApp(app, [
      routes((r) => {
        r.group({ admission: 'bulk' }, (b) => b.get('/export', g.wait));
        r.get('/page', () => 'ok');
        r.get('/ops', () => 'ok', { admission: 'critical' });
      }),
    ]);
    const first = hono.request('/export');
    await vi.waitFor(() => expect(g.waiting).toBe(1));
    const second = await hono.request('/export');
    expect(second.status).toBe(503);
    expect(second.headers.get('retry-after')).toBe('7');
    expect((await hono.request('/page')).status).toBe(200);
    expect((await hono.request('/ops')).status).toBe(200);
    expect((await hono.request('/health')).status).toBe(200);
    g.open();
    expect((await first).status).toBe(200);
  });

  it('keeps the place of a handler that ignores its timeout until the handler ends, and aborts ctx.signal at the timeout', async () => {
    const app = await bootApp();
    app.instance(HTTP_SIZING, sized(1));
    const g = gate();
    let aborted: unknown;
    const hono = buildHonoApp(app, [
      routes((r) =>
        r.get(
          '/stubborn',
          async ({ ctx }) => {
            ctx.signal?.addEventListener('abort', () => (aborted = ctx.signal?.reason));
            return g.wait();
          },
          { timeout: 30 },
        ),
      ),
    ]);
    const first = await hono.request('/stubborn');
    expect(first.status).toBe(504);
    expect(aborted).toMatchObject({ code: 'http.timeout' });
    const second = await hono.request('/stubborn');
    expect(second.status).toBe(503);
    g.open();
    // The place frees when the stubborn handler ends.
    await vi.waitFor(async () => expect((await hono.request('/stubborn')).status).toBe(200));
  });

  it('refuses a route that names an unknown class when it builds the app', async () => {
    const app = await bootApp();
    expect(() => buildHonoApp(app, [routes((r) => r.get('/x', () => 'ok', { admission: 'gold' }))])).toThrow(
      expect.objectContaining({ code: 'http.admission.class', message: expect.stringContaining('Known classes: health, critical, default, bulk') }),
    );
  });

  it('adds a class from config, and 0 means no cap', async () => {
    const app = await bootApp({ http: { admission: { classes: { default: { maxInFlight: 0 }, webhooks: { maxInFlight: 3 } } } } });
    app.instance(HTTP_SIZING, sized(1));
    const g = gate();
    const hono = buildHonoApp(app, [routes((r) => r.get('/slow', g.wait))]);
    const all = [hono.request('/slow'), hono.request('/slow'), hono.request('/slow')];
    g.open();
    expect((await Promise.all(all)).map((r) => r.status)).toEqual([200, 200, 200]);
    expect(() => buildHonoApp(app, [routes((r) => r.get('/hook', () => 'ok', { admission: 'webhooks' }))])).not.toThrow();
  });
});

describe('health route', () => {
  it('answers 200 with the check results and no detail, and 503 after a failed check', async () => {
    const app = await bootApp({ http: { health: { cacheMs: 0 } } });
    const hono = buildHonoApp(app, []);
    const ok = await hono.request('/health');
    expect(ok.status).toBe(200);
    expect(ok.headers.get('cache-control')).toBe('no-store');
    expect(await ok.json()).toEqual({ ok: true, state: 'running', version: '0.0.0', release: 'dev', checks: {} });
    app.health.register('db', () => Promise.reject(new Error('password=hunter2 refused')));
    const bad = await hono.request('/health');
    expect(bad.status).toBe(503);
    expect(await bad.text()).toBe('{"ok":false,"state":"running","version":"0.0.0","release":"dev","checks":{"db":false}}');
  });

  it('answers 503 from the start of the lame-duck window', async () => {
    const app = await bootApp({ kernel: { lifecycle: { lameDuckMs: 50, drainMs: 1_000 } } });
    const hono = buildHonoApp(app, []);
    const stopping = app.stop();
    const res = await hono.request('/health');
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ ok: false, state: 'draining' });
    await stopping;
  });

  it('runs the checks once for many calls in the cache window, and still turns 503 at once on drain', async () => {
    const app = await bootApp({ kernel: { lifecycle: { lameDuckMs: 50 } } });
    let runs = 0;
    app.health.register('db', async () => {
      runs += 1;
      await new Promise((resolve) => setImmediate(resolve));
      return { ok: true };
    });
    const hono = buildHonoApp(app, []);
    const burst = await Promise.all(Array.from({ length: 20 }, () => hono.request('/health')));
    expect(burst.every((r) => r.status === 200)).toBe(true);
    for (let i = 0; i < 5; i += 1) expect((await hono.request('/health')).status).toBe(200);
    expect(runs).toBe(1);
    const stopping = app.stop();
    expect((await hono.request('/health')).status).toBe(503);
    expect(runs).toBe(1);
    await stopping;
  });

  it('runs the checks on each call with cacheMs 0, and uses its own class, so a full critical class leaves it open', async () => {
    const app = await bootApp({ http: { health: { cacheMs: 0 }, admission: { classes: { critical: { maxInFlight: 1 } } } } });
    let runs = 0;
    app.health.register('db', async () => ((runs += 1), { ok: true }));
    const g = gate();
    const hono = buildHonoApp(app, [routes((r) => r.get('/ops', g.wait, { admission: 'critical' }))]);
    const held = hono.request('/ops');
    await vi.waitFor(() => expect(g.waiting).toBe(1));
    expect((await hono.request('/ops')).status).toBe(503);
    expect((await hono.request('/health')).status).toBe(200);
    expect((await hono.request('/health')).status).toBe(200);
    expect(runs).toBe(2);
    g.open();
    await held;
  });

  it('moves with http.health.path and turns off with http.health.enabled', async () => {
    const moved = buildHonoApp(await bootApp({ http: { health: { path: '/_lw/health' } } }), []);
    expect((await moved.request('/_lw/health')).status).toBe(200);
    expect((await moved.request('/health')).status).toBe(404);
    const off = buildHonoApp(await bootApp({ http: { health: { enabled: false } } }), [routes((r) => r.get('/health', () => 'mine'))]);
    expect(await (await off.request('/health')).text()).toBe('mine');
  });
});
