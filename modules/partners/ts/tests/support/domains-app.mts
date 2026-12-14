// The test app of `app.mts` with the domains part on the fake domains driver, and the partner
// console routes, which mount the twin routes of domains when the domains part is bound, and the
// public routes of partner links with the hop of a link domain. The app has a web address and a bot.
import { AUTH, AUTH_METHODS, type FakeMethod } from '@launchwrighthq/auth';
import { consoleRoutes } from '@launchwrighthq/console';
import { snapshotDb } from '@launchwrighthq/db/testing';
import { buildHonoApp } from '@launchwrighthq/http';
import { type App, createApp, jsonLogger, provider } from '@launchwrighthq/kernel';
import { RBAC } from '@launchwrighthq/rbac';
import { partnersConsole } from '../../src/console/index.mts';
import { landingRoutes } from '../../src/http/landing-routes.mts';
import { FakeDomainsDriver } from '../../src/drivers/domains/fake.mts';
import { PARTNER_SIGN_IN, PARTNERS, partnersRoutes, type PartnerRow } from '../../src/index.mts';
import { partnerConsoleRoutes } from '../../src/partner/index.mts';
import { bootDomains, domainsConfig, registerDomains } from '../../src/services/domains-setup.mts';
import { DOMAINS_DRIVER } from '../../src/services/domains-tokens.mts';
import { APP_HOST, appConfig, appProviders, appTables, Jar, PARTNER_HOST, SYSTEM, TENANT, tokenOf } from './app.mts';

export { APP_HOST, PARTNER_HOST, TENANT } from './app.mts';

/** The bot of the share URLs of the test app. */
export const SHARE_BOT = 'podcasts_bot';

export interface DomainsApp {
  app: App;
  driver: FakeDomainsDriver;
  call(path: string, init?: { method?: string; json?: unknown; host?: string; jar?: Jar; token?: string }): Promise<Response>;
  /** The owner of a new partner `acme`, signed in to the partner console. */
  owner(): Promise<{ partner: PartnerRow; jar: Jar }>;
  /** An operator with these leaves: its bearer token. */
  operator(leaves: string[]): Promise<string>;
  close(): Promise<void>;
}

export async function domainsApp(): Promise<DomainsApp> {
  const db = await snapshotDb({ tables: appTables });
  const driver = new FakeDomainsDriver();
  const cfg = domainsConfig.parse({});
  const wiring = provider({
    name: 'partners-domains',
    requires: ['partners'],
    register(app) {
      app.instance(DOMAINS_DRIVER, driver);
      registerDomains(app, cfg, PARTNER_HOST);
    },
    boot(app) {
      bootDomains(app, cfg);
    },
  });
  const config = appConfig();
  config.auth = { ...(config.auth as Record<string, unknown>), baseUrl: `https://${APP_HOST}` };
  config.referrals = { ...(config.referrals as Record<string, unknown>), share: { bot: SHARE_BOT } };
  const app = createApp({ providers: [...appProviders(db), wiring], config, env: 'test', logger: jsonLogger({ write: () => undefined }) });
  await app.boot();
  const hono = buildHonoApp(app, [partnersRoutes, landingRoutes, consoleRoutes(app, { extensions: [partnersConsole] }), ...partnerConsoleRoutes(app)]);
  const call: DomainsApp['call'] = async (path, init = {}) => {
    const headers = new Headers(init.jar?.headers());
    if (init.token !== undefined) headers.set('authorization', `Session ${init.token}`);
    if (init.json !== undefined) headers.set('content-type', 'application/json');
    const res = await hono.request(`https://${init.host ?? APP_HOST}${path}`, {
      method: init.method ?? (init.json !== undefined ? 'POST' : 'GET'),
      headers,
      ...(init.json !== undefined ? { body: JSON.stringify(init.json) } : {}),
    });
    return init.jar ? init.jar.take(res) : res;
  };
  const signUp = async (subject: string): Promise<{ userId: string; token: string }> => {
    const token = (app.get(AUTH_METHODS).method('fake') as FakeMethod).issue({ subject });
    const origin = `https://${APP_HOST}`;
    const out = await app.get(AUTH).signIn('fake', { token }, { tenantId: TENANT, locale: 'en', origin, linkUrl: `${origin}/l/{token}`, callbackUrl: `${origin}/cb`, place: {}, transport: 'bearer' });
    if (out.kind !== 'session') throw new Error(`the fake sign-in of ${subject} asked for a second factor`);
    return { userId: out.user.id, token: out.token };
  };
  return {
    app,
    driver,
    call,
    async owner() {
      const user = await signUp('owner');
      const partner = await app.get(PARTNERS).create({ tenantId: TENANT, ownerId: user.userId, slug: 'acme', name: 'Partner acme' }, SYSTEM);
      const jar = new Jar();
      await call('/auth/console/partner/enter', { host: PARTNER_HOST, json: { token: tokenOf((await app.get(PARTNER_SIGN_IN).forUser(TENANT, user.userId)).url) }, jar });
      return { partner, jar };
    },
    async operator(leaves) {
      const op = await signUp('operator');
      const rbac = app.get(RBAC);
      const role = await rbac.createRole(SYSTEM, { slug: 'test-domains', label: 'Test domains', tenantId: TENANT });
      await rbac.grant(SYSTEM, role.id, leaves);
      await rbac.assign(SYSTEM, op.userId, role.id, TENANT);
      return op.token;
    },
    close: () => app.shutdown(),
  };
}
