// Config `api.routes.options`: the admission class, the rate limit, the body limit and the timeout
// of one module route by id. An option never changes the auth of the route.
import { BootError, CONFIG, type ConfigStore, createApp } from '@launchwrighthq/kernel';
import { afterEach, describe, expect, it } from 'vitest';
import { apiConfig, apiRoutes, buildCatalogue } from '../../../src/index.mts';
import { bootApi, json, type TestApi } from '../../support/api.mts';

let api: TestApi | undefined;
afterEach(async () => {
  await api?.close();
  api = undefined;
});

async function boot(options: Record<string, unknown>): Promise<TestApi> {
  api = await bootApi({ api: { routes: { options } } });
  return api;
}

const codeOf = async (res: Response): Promise<[number, string]> => [res.status, ((await res.json()) as { error: { code: string } }).error.code];

describe('api.routes.options', () => {
  it('limits the rate of one route and the body of another', async () => {
    const t = await boot({ llms: { rateLimit: '1/1h' }, 'oauth.register': { bodyLimit: 32 } });
    expect((await t.hono.request('/llms.txt')).status).toBe(200);
    expect(await codeOf(await t.hono.request('/llms.txt'))).toEqual([429, 'http.rate.limited']);
    expect((await t.hono.request('/openapi/v1.json')).status).toBe(200);
    const register = json({ client_name: 'Desktop', redirect_uris: ['http://127.0.0.1:33418/callback'] });
    expect(await codeOf(await t.hono.request('/oauth/register', register))).toEqual([413, 'http.body.too_large']);
  });

  it('sets the admission class and the timeout and keeps the auth of the route', () => {
    const app = createApp({ providers: [], config: {} });
    const cfg = apiConfig.parse({ oauth: { consentAuth: 'session' }, routes: { options: { 'oauth.approve': { admission: 'critical', timeout: 5_000 } } } });
    app.instance(CONFIG, { section: () => cfg } as unknown as ConfigStore);
    const approve = apiRoutes(app, buildCatalogue([])).routes.find((r) => r.id === 'oauth.approve');
    expect(approve).toMatchObject({ admission: 'critical', timeout: 5_000, auth: ['session'] });
  });

  it('refuses an unknown route id and an option that is not a limit', async () => {
    await expect(boot({ 'mcp.steam': { admission: 'critical' } })).rejects.toMatchObject({ code: 'http.route.unknown', message: expect.stringContaining('"mcp.steam"') });
    const err = await boot({ mcp: { auth: 'none' } }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BootError);
    expect((err as Error).message).toContain('api.routes.options.mcp.auth');
  });
});
