import { describe, expect, it } from 'vitest';
import { buildHonoApp, HTTP_GUARDS, routes } from '../../../src/index.mts';
import { bootApp, STAMP } from '../../support/boot.mts';

describe('GET /version', () => {
  it('gives the stamp with no-store and the release header', async () => {
    const hono = buildHonoApp(await bootApp({ stamp: STAMP }), []);
    const res = await hono.request('/version');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('x-lw-release')).toBe(STAMP.release);
    expect(await res.json()).toEqual({ version: STAMP.version, release: STAMP.release, commit: STAMP.commit, builtAt: STAMP.builtAt });
  });

  it('answers without auth when a guard refuses every caller', async () => {
    const app = await bootApp({ stamp: STAMP });
    app.instance(HTTP_GUARDS, [
      () => ({
        enforces: ['auth'],
        middleware: () => {
          throw new Error('the version route must not run a guard');
        },
      }),
    ]);
    const hono = buildHonoApp(app, [routes((r) => r.get('/me', () => 'me', { auth: 'session' }))]);
    expect((await hono.request('/version')).status).toBe(200);
  });

  it('leaves the path free when http.version.enabled is false', async () => {
    const app = await bootApp({ stamp: STAMP, http: { version: { enabled: false } } });
    const hono = buildHonoApp(app, [routes((r) => r.get('/version', () => 'own'))]);
    expect(await (await hono.request('/version')).text()).toBe('own');
  });
});
