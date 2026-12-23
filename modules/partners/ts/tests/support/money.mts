// A test app of the money part of `partners`: the app of `support/app.mts` with the queue of
// `approvals` and the payout kind, a fake clock, the operator money endpoints and the twin routes
// of the Settlements page.
import { AUTH, AUTH_METHODS, type FakeMethod } from '@launchwrighthq/auth';
import { consoleRoutes } from '@launchwrighthq/console';
import { DB, type Db } from '@launchwrighthq/db';
import { snapshotDb } from '@launchwrighthq/db/testing';
import { buildHonoApp } from '@launchwrighthq/http';
import { type App, type Actor, CLOCK, createApp, jsonLogger } from '@launchwrighthq/kernel';
import { type FakeClock, fakeClock } from '@launchwrighthq/kernel/testing';
import { outboxEvents } from '@launchwrighthq/queue';
import { RBAC } from '@launchwrighthq/rbac';
import { claims } from '@launchwrighthq/referrals';
import { paymentsProvider, paymentsTables } from '@launchwrighthq/payments';
import { asc, eq } from 'drizzle-orm';
import { partnersConsole } from '../../src/console/index.mts';
import { PARTNER_SIGN_IN, PARTNERS, type PartnerRow } from '../../src/index.mts';
import { partnerConsoleRoutes } from '../../src/partner/index.mts';
import { links, partners } from '../../src/schema.mts';
import { PARTNER_LEDGER, PARTNER_PAYOUTS, PARTNER_REQUEST_QUEUE, PARTNER_TERMS } from '../../src/services/payouts-setup.mts';
import type { RequestQueue } from '../../src/services/requests.mts';
import { APP_HOST, appConfig, appProviders, appTables, Jar, PARTNER_HOST, SYSTEM, TENANT, tokenOf } from './app.mts';

export interface MoneyApp {
  app: App;
  db: Db;
  clock: FakeClock;
  queue: RequestQueue;
  call(path: string, init?: { method?: string; json?: unknown; host?: string; token?: string; jar?: Jar }): Promise<Response>;
  signUp(subject: string): Promise<{ userId: string; token: string }>;
  grant(userId: string, leaves: string[]): Promise<void>;
  partner(ownerId: string, slug?: string): Promise<PartnerRow>;
  /** A partner console session of a user. */
  session(userId: string): Promise<Jar>;
  /** A claim of `invitee` through a new link of the partner that `inviter` owns. */
  claim(inviterId: string, inviteeId: string): Promise<void>;
  close(): Promise<void>;
}

let roleSeq = 0;
let linkSeq = 0;

export const operatorActor = (userId: string): Actor => ({ userId, tenantId: TENANT, via: 'session' });

export interface MoneyAppOptions {
  start?: string;
  /** Adds the `payments` module after `partners`, with this config. */
  payments?: Record<string, unknown>;
  /** Takes each log line of the app. */
  log?: (line: string) => void;
}

export async function moneyApp(opts: MoneyAppOptions = {}): Promise<MoneyApp> {
  const pays = opts.payments !== undefined;
  const db = await snapshotDb({ tables: pays ? [...appTables, ...paymentsTables] : appTables });
  const app = createApp({
    providers: [...appProviders(db), ...(pays ? [paymentsProvider] : [])],
    config: { ...appConfig(), ...(pays ? { payments: opts.payments } : {}) },
    env: 'test',
    logger: jsonLogger({ write: opts.log ?? (() => undefined) }),
  });
  const clock = fakeClock(opts.start ?? '2026-03-02T10:00:00Z');
  app.instance(CLOCK, clock);
  await app.boot();
  const hono = buildHonoApp(app, [consoleRoutes(app, { extensions: [partnersConsole] }), ...partnerConsoleRoutes(app)]);
  const call: MoneyApp['call'] = async (path, init = {}) => {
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
  const out: MoneyApp = {
    app,
    db: app.get(DB),
    clock,
    queue: app.get(PARTNER_REQUEST_QUEUE),
    call,
    async signUp(subject) {
      const token = (app.get(AUTH_METHODS).method('fake') as FakeMethod).issue({ subject });
      const origin = `https://${APP_HOST}`;
      const res = await app.get(AUTH).signIn('fake', { token }, { tenantId: TENANT, locale: 'en', origin, linkUrl: `${origin}/l/{token}`, callbackUrl: `${origin}/cb`, place: {}, transport: 'bearer' });
      if (res.kind !== 'session') throw new Error(`the fake sign-in of ${subject} asked for a second factor`);
      return { userId: res.user.id, token: res.token };
    },
    async grant(userId, leaves) {
      roleSeq += 1;
      const rbac = app.get(RBAC);
      const role = await rbac.createRole(SYSTEM, { slug: `money-role-${roleSeq}`, label: `Money ${roleSeq}`, tenantId: TENANT });
      await rbac.grant(SYSTEM, role.id, leaves);
      await rbac.assign(SYSTEM, userId, role.id, TENANT);
    },
    partner: (ownerId, slug = 'acme') => app.get(PARTNERS).create({ tenantId: TENANT, ownerId, slug, name: `Partner ${slug}` }, SYSTEM),
    async session(userId) {
      const link = await app.get(PARTNER_SIGN_IN).forUser(TENANT, userId);
      const jar = new Jar();
      await call('/auth/console/partner/enter', { host: PARTNER_HOST, json: { token: tokenOf(link.url) }, jar });
      return jar;
    },
    async claim(inviterId, inviteeId) {
      const [partner] = await app.get(DB).select().from(partners).where(eq(partners.ownerId, inviterId));
      if (partner === undefined) throw new Error(`user ${inviterId} owns no partner`);
      linkSeq += 1;
      const token = `p_test${linkSeq}`;
      const [link] = await app.get(DB).insert(links).values({ tenantId: TENANT, partnerId: partner.id, code: linkSeq, name: `Link ${linkSeq}`, token, createdBy: 'seed' }).returning();
      if (link === undefined) throw new Error('the link was not written');
      await app.get(DB).insert(claims).values({ tenantId: TENANT, inviterId, inviteeId, linkToken: token, partnerLinkId: link.id, state: 'confirmed', claimedAt: clock.date() });
    },
    close: () => app.shutdown(),
  };
  return out;
}

export const services = (t: MoneyApp) => ({ terms: t.app.get(PARTNER_TERMS), ledger: t.app.get(PARTNER_LEDGER), payouts: t.app.get(PARTNER_PAYOUTS) });

/** The payloads of the outbox events with this name, in write order. */
export async function eventsOf(db: Db, name: string): Promise<unknown[]> {
  const rows = await db.select({ payload: outboxEvents.payload }).from(outboxEvents).where(eq(outboxEvents.name, name)).orderBy(asc(outboxEvents.occurredAt));
  return rows.map((r) => r.payload);
}
