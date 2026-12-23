// The test app of `app.mts` with a fake postback transport, a recording delivery queue and fake
// pixel drivers in place of the ports that `partnersProvider` binds, and the partner console routes
// with the twin routes of integrations, deliveries and tags.
import { AUTH, AUTH_METHODS, type FakeMethod } from '@launchwrighthq/auth';
import { consoleRoutes } from '@launchwrighthq/console';
import { DB, type Db } from '@launchwrighthq/db';
import { snapshotDb } from '@launchwrighthq/db/testing';
import { buildHonoApp } from '@launchwrighthq/http';
import { type App, createApp, jsonLogger, provider } from '@launchwrighthq/kernel';
import { RBAC } from '@launchwrighthq/rbac';
import { SealedBox } from '@launchwrighthq/secrets';
import { partnersConsole } from '../../src/console/index.mts';
import { FakePixel } from '../../src/drivers/pixel/fake.mts';
import { PARTNER_SIGN_IN, PARTNERS, partnersRoutes, type PartnerRow } from '../../src/index.mts';
import { partnerConsoleRoutes } from '../../src/partner/index.mts';
import { CREDENTIAL_BOX, DELIVERY_QUEUE, PIXEL_DRIVERS, POSTBACK_TRANSPORT } from '../../src/services/integrations-tokens.mts';
import { APP_HOST, appConfig, appProviders, appTables, Jar, PARTNER_HOST, SYSTEM, TENANT, tokenOf } from './app.mts';
import { FakeTransport, RecordingQueue } from './integrations.mts';

export { PARTNER_HOST, TENANT } from './app.mts';

export interface IntegrationsApp {
  app: App;
  db: Db;
  transport: FakeTransport;
  queue: RecordingQueue;
  /** A partner request with its session, or an operator request with a bearer token. */
  call(path: string, init?: { method?: string; json?: unknown; host?: string; jar?: Jar; token?: string }): Promise<Response>;
  /** The owner of a new partner `acme`, signed in to the partner console. */
  owner(): Promise<{ partner: PartnerRow; jar: Jar }>;
  /** An operator with these leaves: its bearer token. */
  operator(leaves: string[]): Promise<string>;
  close(): Promise<void>;
}

export async function integrationsApp(): Promise<IntegrationsApp> {
  const db = await snapshotDb({ tables: appTables });
  const transport = new FakeTransport();
  const queue = new RecordingQueue();
  const wiring = provider({
    name: 'partners-integrations',
    requires: ['partners'],
    register(app) {
      app.instance(CREDENTIAL_BOX, new SealedBox({ key: Buffer.alloc(32, 9) }));
      app.instance(POSTBACK_TRANSPORT, transport);
      app.instance(DELIVERY_QUEUE, queue);
      app.instance(PIXEL_DRIVERS, { meta: new FakePixel({ field: 'fbEvent' }), tiktok: new FakePixel({ field: 'ttEvent' }), googleAds: new FakePixel({ field: 'actionId' }), ga4: new FakePixel({ field: 'gaEvent' }) });
    },
  });
  const config = appConfig();
  config.auth = { ...(config.auth as Record<string, unknown>), baseUrl: `https://${APP_HOST}` };
  const app = createApp({ providers: [...appProviders(db), wiring], config, env: 'test', logger: jsonLogger({ write: () => undefined }) });
  await app.boot();
  const hono = buildHonoApp(app, [partnersRoutes, consoleRoutes(app, { extensions: [partnersConsole] }), ...partnerConsoleRoutes(app)]);
  const call: IntegrationsApp['call'] = async (path, init = {}) => {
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
    db: app.get(DB),
    transport,
    queue,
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
      const role = await rbac.createRole(SYSTEM, { slug: 'test-integrations', label: 'Test integrations', tenantId: TENANT });
      await rbac.grant(SYSTEM, role.id, leaves);
      await rbac.assign(SYSTEM, op.userId, role.id, TENANT);
      return op.token;
    },
    close: () => app.shutdown(),
  };
}
