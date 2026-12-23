// A test app of the landings part of `partners`: the app of `app.mts` with the stored files of the
// creatives, a sample product (`podcasts`) with an asset source, a fake clock, the landing
// app routes and the twin routes of landings. Helpers make landing links and live landings. The
// landing access table is created after boot when the module tables do not hold it yet.
import { AUTH, AUTH_METHODS, type FakeMethod } from '@launchwrighthq/auth';
import { consoleRoutes } from '@launchwrighthq/console';
import { DB, type Db } from '@launchwrighthq/db';
import { createTables, snapshotDb } from '@launchwrighthq/db/testing';
import { buildHonoApp } from '@launchwrighthq/http';
import { type Actor, type App, CLOCK, createApp, jsonLogger, provider } from '@launchwrighthq/kernel';
import { type FakeClock, fakeClock } from '@launchwrighthq/kernel/testing';
import { RBAC } from '@launchwrighthq/rbac';
import { eq } from 'drizzle-orm';
import { partnersConsole } from '../../src/console/index.mts';
import { landingRoutes } from '../../src/http/landing-routes.mts';
import { PARTNER_SIGN_IN, PARTNERS, partnersRoutes, type PartnerRow } from '../../src/index.mts';
import { partnerConsoleRoutes } from '../../src/partner/index.mts';
import { type LandingRow, type LinkRow, links } from '../../src/schema.mts';
import { landingAccessTables } from '../../src/schema/landing-access.mts';
import { LANDING_FILES, PARTNER_LANDINGS } from '../../src/services/landings-provider.mts';
import { PARTNER_REQUEST_QUEUE } from '../../src/services/payouts-setup.mts';
import type { RequestQueue } from '../../src/services/requests.mts';
import { PARTNER_LINKS } from '../../src/services/registries-tokens.mts';
import { ASSET_SOURCES, type AssetSource, type SubjectAssets } from '../../src/services/templates.mts';
import { APP_HOST, appConfig, appProviders, appTables, Jar, PARTNER_HOST, SYSTEM, TENANT, tokenOf } from './app.mts';
import { registerPodcasts } from './growth.mts';

export { APP_HOST, Jar, PARTNER_HOST, SYSTEM, TENANT } from './app.mts';

/** The visitor cookie of `auth`. */
export const VISITOR_COOKIE = '__Host-lw_visitor';

/** The assets of the sample items: `p1` for everyone, `p2` marked adult. */
export const PODCAST_ASSETS: Record<string, SubjectAssets> = {
  p1: {
    title: 'Night Shift',
    description: 'A late show about the people who work at night.',
    images: [
      { id: 'cover', url: 'https://cdn.example.com/p1/cover.jpg', role: 'cover' },
      { id: 'studio', url: 'https://cdn.example.com/p1/studio.jpg' },
      { id: 'night', url: 'https://cdn.example.com/p1/night.jpg' },
    ],
    clips: [{ id: 'trailer', url: 'https://cdn.example.com/p1/trailer.mp4', durationS: 42 }],
    texts: { episodes: '12 episodes' },
    marks: [],
  },
  p2: { title: 'Long Road', description: null, images: [], clips: [], texts: {}, marks: ['adult'] },
};

/** The asset source of the sample content target `podcast`. */
export const podcastAssets: AssetSource = { name: 'podcast', assets: async (_ctx, key) => PODCAST_ASSETS[key] ?? null };

/** A page document of `generic` with one variant per id, in English and German. */
export function samplePage(ids: readonly string[] = ['a', 'b']): Record<string, unknown> {
  return {
    variants: ids.map((id) => ({
      id,
      media: 'clip',
      hero: { '': { still: `landings/p1/${id}/hero.jpg`, loop: `landings/p1/${id}/hero.mp4` }, de: { still: `landings/p1/${id}/de/hero.jpg`, loop: null } },
      beats: [{ '': { still: `landings/p1/${id}/beat-1.jpg`, loop: null } }, {}],
      words: {
        en: {
          hook: [`Hook ${id}`, 'Listen tonight'],
          beats: [
            { title: 'The call', line: 'The phone rings at three.' },
            { title: 'The key', line: 'She finds the second key.' },
          ],
          faq: [{ q: 'Is the first episode free?', a: 'Yes, the first episode is free.' }],
        },
        de: { hook: [`Haken ${id}`, 'Heute Nacht hören'], beats: [{ title: 'Der Anruf', line: 'Das Telefon klingelt um drei.' }] },
      },
    })),
    creatives: [{ key: 'landings/p1/creatives/1080x1920/a.mp4', size: '1080x1920' }],
  };
}

export interface LandingsApp {
  app: App;
  db: Db;
  clock: FakeClock;
  queue: RequestQueue;
  /** Stored files of the creatives zip, by key. */
  files: Map<string, Uint8Array>;
  call(path: string, init?: { method?: string; json?: unknown; host?: string; jar?: Jar; token?: string; headers?: Record<string, string> }): Promise<Response>;
  signUp(subject: string): Promise<{ userId: string; token: string }>;
  /** Signs a user up with the visitor cookie of `jar`, as the app does after a landing page; gives the user and its bearer token. */
  join(subject: string, jar: Jar): Promise<{ userId: string; token: string }>;
  grant(userId: string, leaves: string[]): Promise<void>;
  partner(ownerId: string, slug?: string): Promise<PartnerRow>;
  /** A partner console session of a user. */
  session(userId: string): Promise<Jar>;
  /** A link of kind `landing` of the partner, with a token of `referrals`. */
  landingLink(partner: PartnerRow, patch?: Partial<LinkRow>): Promise<LinkRow>;
  /** A live private landing of the partner (null: of the product) with `samplePage(ids)`. */
  liveLanding(partner: PartnerRow | null, ids?: readonly string[], subjectKey?: string): Promise<LandingRow>;
  close(): Promise<void>;
}

let roleSeq = 0;

export const actorOf = (userId: string): Actor => ({ userId, tenantId: TENANT, via: 'session' });

/** `bot` is the bot of the share URLs; without it a Telegram door has no address. */
export async function landingsApp(opts: { start?: string; bot?: string } = {}): Promise<LandingsApp> {
  const db = await snapshotDb({ tables: appTables });
  const files = new Map<string, Uint8Array>();
  const wiring = provider({
    name: 'partners-landings',
    requires: ['partners'],
    register(app) {
      app.instance(LANDING_FILES, async (key) => files.get(key) ?? null);
    },
  });
  const product = provider({
    name: 'podcasts',
    requires: ['partners-landings'],
    register(app) {
      registerPodcasts(app);
      app.get(ASSET_SOURCES).register(podcastAssets);
    },
  });
  const config = appConfig();
  config.auth = { ...(config.auth as Record<string, unknown>), baseUrl: `https://${APP_HOST}` };
  if (opts.bot !== undefined) config.referrals = { ...(config.referrals as Record<string, unknown>), share: { bot: opts.bot } };
  const app = createApp({ providers: [...appProviders(db), wiring, product], config, env: 'test', logger: jsonLogger({ write: () => undefined }) });
  const clock = fakeClock(opts.start ?? '2026-03-02T10:00:00Z');
  app.instance(CLOCK, clock);
  await app.boot();
  const known = new Set<unknown>(appTables);
  await createTables(db, landingAccessTables.filter((table) => !known.has(table)));
  const hono = buildHonoApp(app, [partnersRoutes, landingRoutes, consoleRoutes(app, { extensions: [partnersConsole] }), ...partnerConsoleRoutes(app)]);
  const call: LandingsApp['call'] = async (path, init = {}) => {
    const headers = new Headers(init.jar?.headers());
    for (const [k, v] of Object.entries(init.headers ?? {})) headers.set(k, v);
    if (init.token !== undefined) headers.set('authorization', `Session ${init.token}`);
    if (init.json !== undefined) headers.set('content-type', 'application/json');
    const res = await hono.request(`https://${init.host ?? APP_HOST}${path}`, {
      method: init.method ?? (init.json !== undefined ? 'POST' : 'GET'),
      headers,
      ...(init.json !== undefined ? { body: JSON.stringify(init.json) } : {}),
    });
    return init.jar ? init.jar.take(res) : res;
  };
  const out: LandingsApp = {
    app,
    db: app.get(DB),
    clock,
    queue: app.get(PARTNER_REQUEST_QUEUE),
    files,
    call,
    async signUp(subject) {
      const token = (app.get(AUTH_METHODS).method('fake') as FakeMethod).issue({ subject });
      const origin = `https://${APP_HOST}`;
      const res = await app.get(AUTH).signIn('fake', { token }, { tenantId: TENANT, locale: 'en', origin, linkUrl: `${origin}/l/{token}`, callbackUrl: `${origin}/cb`, place: {}, transport: 'bearer' });
      if (res.kind !== 'session') throw new Error(`the fake sign-in of ${subject} asked for a second factor`);
      return { userId: res.user.id, token: res.token };
    },
    async join(subject, jar) {
      const token = (app.get(AUTH_METHODS).method('fake') as FakeMethod).issue({ subject });
      const origin = `https://${APP_HOST}`;
      const visitorCookie = jar.cookies.get(VISITOR_COOKIE);
      const req = { tenantId: TENANT, locale: 'en', origin, linkUrl: `${origin}/l/{token}`, callbackUrl: `${origin}/cb`, place: {}, transport: 'bearer' as const, ...(visitorCookie !== undefined ? { visitorCookie } : {}) };
      const res = await app.get(AUTH).signIn('fake', { token }, req);
      if (res.kind !== 'session') throw new Error(`the fake sign-in of ${subject} asked for a second factor`);
      return { userId: res.user.id, token: res.token };
    },
    async grant(userId, leaves) {
      roleSeq += 1;
      const rbac = app.get(RBAC);
      const role = await rbac.createRole(SYSTEM, { slug: `landing-role-${roleSeq}`, label: `Landing ${roleSeq}`, tenantId: TENANT });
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
    async landingLink(partner, patch = {}) {
      const made = await app.get(PARTNER_LINKS).create(partner, { name: `Landing ${(roleSeq += 1)}` }, actorOf(partner.ownerId));
      const [row] = await app
        .get(DB)
        .update(links)
        .set({ kind: 'landing', target: { kind: 'podcast', key: 'p1' }, ...patch })
        .where(eq(links.id, made.id))
        .returning();
      return row as LinkRow;
    },
    async liveLanding(partner, ids = ['a', 'b'], subjectKey = 'p1') {
      const service = app.get(PARTNER_LANDINGS);
      const actor = actorOf(partner?.ownerId ?? SYSTEM.userId);
      const made = await service.create({ tenantId: TENANT, partnerId: partner?.id ?? null, subject: { kind: 'podcast', key: subjectKey }, template: 'generic', page: samplePage(ids) }, actor);
      return service.publish(TENANT, made.id, 'private', actor);
    },
    close: () => app.shutdown(),
  };
  return out;
}
