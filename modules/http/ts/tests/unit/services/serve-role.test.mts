import { describe, expect, it } from 'vitest';
import { buildHonoApp, inProcessFetch, routes } from '../../../src/index.mts';
import { bootApp } from '../../support/boot.mts';

describe('inProcessFetch', () => {
  it('answers through the Hono app built from the app, with the request headers', async () => {
    const app = await bootApp({ http: { csrf: false } });
    const fetchInProcess = inProcessFetch(app);
    buildHonoApp(app, [routes((r) => r.get('/v1/me', ({ ctx }) => ({ cookie: ctx.req.headers.get('cookie') })))]);
    const res = await fetchInProcess(new Request('http://app.test/v1/me', { headers: { cookie: 'sid=abc' } }));
    expect([res.status, await res.json()]).toEqual([200, { cookie: 'sid=abc' }]);
  });

  it('throws http.inprocess.unbuilt before buildHonoApp ran', async () => {
    const app = await bootApp();
    await expect(inProcessFetch(app)(new Request('http://app.test/v1/me'))).rejects.toMatchObject({ code: 'http.inprocess.unbuilt' });
  });
});
