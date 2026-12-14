// A test app of partner broadcasts: the app of `app.mts` with the broadcasts part registered after
// `partnersProvider`, fake ports to `broadcasts`, the Broadcasts twin routes, the operator console
// and, with `api`, the partner API. `FakeCampaigns` keeps campaigns in memory and reads its audience
// with the real partner scope over the tables, so a count and a send reach exactly the users that the
// scope gives.
import { randomUUID } from 'node:crypto';
import { AUTH, AUTH_METHODS, consoleKindRoutes, type FakeMethod } from '@launchwrighthq/auth';
import { users } from '@launchwrighthq/auth/schema';
import { consoleRoutes, twinRoutes } from '@launchwrighthq/console';
import { DB, type Db } from '@launchwrighthq/db';
import { snapshotDb } from '@launchwrighthq/db/testing';
import { buildHonoApp, HttpError } from '@launchwrighthq/http';
import { type App, createApp, jsonLogger, provider } from '@launchwrighthq/kernel';
import { RBAC } from '@launchwrighthq/rbac';
import { claims } from '@launchwrighthq/referrals/schema';
import { and, eq, inArray, type SQL } from 'drizzle-orm';
import { partnerApiProvider, partnerApiRoutes } from '../../src/api/index.mts';
import { partnersConsole } from '../../src/console/index.mts';
import { mountBroadcastTwins } from '../../src/http/broadcasts-routes.mts';
import { PARTNER_SIGN_IN, PARTNERS, partnersRoutes, type PartnerRow } from '../../src/index.mts';
import { botReaders, links, partnerBots, partners } from '../../src/schema.mts';
import type { BroadcastAudience, BroadcastCampaign, BroadcastCampaigns, BroadcastCriteria, CampaignInput, PartnerScopeDef } from '../../src/services/broadcasts-registries.mts';
import { BROADCAST_DESTINATIONS, PARTNER_BROADCAST_PORTS } from '../../src/services/broadcasts-registries.mts';
import { PARTNER_KIND } from '../../src/services/partners.mts';
import { APP_HOST, appConfig, appProviders, appTables, type Call, Jar, PARTNER_HOST, SYSTEM, TENANT, tokenOf } from './app.mts';
import { registerPodcasts } from './growth.mts';

export { PARTNER_HOST, SYSTEM, TENANT } from './app.mts';

/** The criteria of `broadcasts` that the fake lists: two that a partner may set and two that it may not. */
const CRITERIA = ['locales', 'lastSeen', 'tenants', 'roles'].map((key) => ({ key, label: key, schema: {} }));

/** The criteria port: it keeps each scope that boot adds. */
export class FakeCriteria implements BroadcastCriteria {
  readonly scopes: Array<PartnerScopeDef<any>> = [];

  scope(def: PartnerScopeDef<any>): this {
    this.scopes.push(def);
    return this;
  }

  list() {
    return CRITERIA;
  }
}

/** One send of the fake: the campaign, its time, its sender and the users that its audience gave. */
export interface FakeSend {
  id: string;
  at: Date | null;
  sender: string | null;
  userIds: string[];
}

/** The campaigns port in memory. A send reads its audience in the transaction that it gets. */
export class FakeCampaigns implements BroadcastCampaigns {
  readonly channels = ['telegram', 'webpush'];
  readonly rows = new Map<string, BroadcastCampaign>();
  readonly sends: FakeSend[] = [];

  constructor(
    private readonly db: () => Db,
    private readonly criteria: FakeCriteria,
  ) {}

  /** The active users of the tenant inside the scope, with criterion `locales`. */
  async people(tenantId: string, audience: BroadcastAudience, db: Db = this.db()): Promise<string[]> {
    const parts: SQL[] = [eq(users.status, 'active'), eq(users.tenantId, tenantId)];
    const ref = audience.scope;
    if (ref !== undefined) {
      const scope = this.criteria.scopes.find((s) => s.key === ref.key);
      if (scope === undefined) throw new HttpError(400, 'broadcasts.audience.scope', `No scope ${ref.key}.`);
      parts.push(scope.where(scope.schema.parse(ref.value), { tenantId, now: new Date() }));
    }
    const locales = audience.criteria.locales as string[] | undefined;
    if (locales !== undefined) parts.push(inArray(users.locale, locales));
    const rows = await db.select({ id: users.id }).from(users).where(and(...parts));
    return rows.map((r) => r.id).sort();
  }

  async create(tenantId: string, input: CampaignInput): Promise<BroadcastCampaign> {
    const row: BroadcastCampaign = { id: randomUUID(), tenantId, name: input.name, state: 'draft', channels: input.channels, audience: input.audience, words: input.words, sender: input.sender ?? null, sendAt: null, startedAt: null, finishedAt: null, lastError: null };
    this.rows.set(row.id, row);
    return row;
  }

  async get(_tenantId: string, id: string): Promise<BroadcastCampaign> {
    const row = this.rows.get(id);
    if (row === undefined) throw new HttpError(404, 'broadcasts.campaign.unknown', `No campaign ${id}.`);
    return row;
  }

  async update(tenantId: string, id: string, patch: Partial<CampaignInput>): Promise<BroadcastCampaign> {
    const row = await this.get(tenantId, id);
    if (row.state !== 'draft') throw new HttpError(409, 'broadcasts.campaign.state', `Campaign ${id} is ${row.state}.`);
    const next: BroadcastCampaign = { ...row, ...(patch.name !== undefined ? { name: patch.name } : {}), ...(patch.channels !== undefined ? { channels: patch.channels } : {}), ...(patch.audience !== undefined ? { audience: patch.audience } : {}), ...(patch.words !== undefined ? { words: patch.words } : {}), sender: patch.sender === undefined ? row.sender : patch.sender };
    this.rows.set(id, next);
    return next;
  }

  async count(tenantId: string, audience: BroadcastAudience): Promise<number> {
    return (await this.people(tenantId, audience)).length;
  }

  async send(tenantId: string, id: string, opts: { at?: Date; tx?: Db } = {}): Promise<BroadcastCampaign> {
    const row = await this.get(tenantId, id);
    if (row.state !== 'draft') throw new HttpError(409, 'broadcasts.campaign.state', `Campaign ${id} is ${row.state}.`);
    const now = new Date();
    const later = opts.at !== undefined && opts.at.getTime() > now.getTime();
    const next = { ...row, state: later ? 'scheduled' : 'sending', sendAt: opts.at ?? now, startedAt: later ? null : now };
    this.rows.set(id, next);
    this.sends.push({ id, at: opts.at ?? null, sender: row.sender, userIds: await this.people(tenantId, row.audience, opts.tx) });
    return next;
  }

  async stats(_tenantId: string, id: string) {
    const sent = this.sends.filter((s) => s.id === id).flatMap((s) => s.userIds).length;
    return { recipients: sent, unreached: 0, totals: { sent, failed: 0, pending: 0, cancelled: 0, opened: 0, converted: 0 } };
  }
}

export interface BroadcastsApp {
  app: App;
  db: Db;
  campaigns: FakeCampaigns;
  criteria: FakeCriteria;
  /** Sends a request. The host defaults to APP_HOST. */
  call(path: string, init?: Call & { bearer?: string; headers?: Record<string, string> }): Promise<Response>;
  /** Signs a user up through the fake method: the user id and a bearer session token of the app audience. */
  signUp(subject: string): Promise<{ userId: string; token: string }>;
  /** Gives the user a role with these operator leaves. */
  grant(userId: string, leaves: string[]): Promise<void>;
  /** A partner console session of a user. */
  session(userId: string): Promise<Jar>;
  /** A partner with its broadcasts switch on. */
  livePartner(ownerId: string, slug?: string): Promise<PartnerRow>;
  /** A direct link of the partner and `n` active users with a claim through it. */
  usersOf(partner: PartnerRow, n: number, opts?: { locale?: string; state?: string }): Promise<{ linkId: string; userIds: string[] }>;
  /** An active bot of the partner with a lease, and its readers. */
  botOf(partner: PartnerRow, readers: string[]): Promise<{ id: string; leaseId: string }>;
  close(): Promise<void>;
}

let seq = 0;

/** The app. With `api`, the partner API too, with the Broadcasts group. */
export async function broadcastsApp(opts: { api?: boolean; perDay?: number } = {}): Promise<BroadcastsApp> {
  const db = await snapshotDb({ tables: appTables });
  const criteria = new FakeCriteria();
  const box: { campaigns?: FakeCampaigns } = {};
  const part = provider({
    name: 'partner-broadcasts',
    requires: ['partners'],
    register(app) {
      registerPodcasts(app);
      box.campaigns = new FakeCampaigns(() => app.get(DB), criteria);
      app.instance(PARTNER_BROADCAST_PORTS, { campaigns: box.campaigns, criteria });
      app.get(BROADCAST_DESTINATIONS).register({ name: 'shop', label: 'Shop', url: async (ctx) => (ctx.offer === null ? '/shop' : `/shop?offer=${ctx.offer.kind}`) });
    },
  });
  const app = createApp({
    providers: [...appProviders(db), ...(opts.api === true ? [partnerApiProvider] : []), part],
    config: appConfig(opts.perDay !== undefined ? { broadcasts: { perDay: opts.perDay } } : {}),
    env: 'test',
    logger: jsonLogger({ write: () => undefined }),
  });
  await app.boot();
  return wire(app, box.campaigns as FakeCampaigns, criteria, opts.api === true);
}

function wire(app: App, campaigns: FakeCampaigns, criteria: FakeCriteria, api: boolean): BroadcastsApp {
  const twins = twinRoutes(app, { kind: PARTNER_KIND, module: 'partners' }, mountBroadcastTwins);
  const hono = buildHonoApp(app, [partnersRoutes, consoleRoutes(app, { extensions: [partnersConsole] }), twins, consoleKindRoutes(app, PARTNER_KIND), ...(api ? partnerApiRoutes(app) : [])]);
  const db = app.get(DB);
  const call: BroadcastsApp['call'] = async (path, init = {}) => {
    const headers = new Headers({ ...init.jar?.headers(), ...init.headers });
    if (init.token !== undefined) headers.set('authorization', `Session ${init.token}`);
    if (init.bearer !== undefined) headers.set('authorization', `Bearer ${init.bearer}`);
    if (init.json !== undefined) headers.set('content-type', 'application/json');
    const res = await hono.request(`https://${init.host ?? APP_HOST}${path}`, {
      method: init.method ?? (init.json !== undefined ? 'POST' : 'GET'),
      headers,
      ...(init.json !== undefined ? { body: JSON.stringify(init.json) } : {}),
    });
    return init.jar ? init.jar.take(res) : res;
  };
  const signUp: BroadcastsApp['signUp'] = async (subject) => {
    const token = (app.get(AUTH_METHODS).method('fake') as FakeMethod).issue({ subject });
    const origin = `https://${APP_HOST}`;
    const out = await app.get(AUTH).signIn('fake', { token }, { tenantId: TENANT, locale: 'en', origin, linkUrl: `${origin}/l/{token}`, callbackUrl: `${origin}/cb`, place: {}, transport: 'bearer' });
    if (out.kind !== 'session') throw new Error(`the fake sign-in of ${subject} asked for a second factor`);
    return { userId: out.user.id, token: out.token };
  };
  return {
    app,
    db,
    campaigns,
    criteria,
    call,
    signUp,
    async grant(userId, leaves) {
      seq += 1;
      const rbac = app.get(RBAC);
      const role = await rbac.createRole(SYSTEM, { slug: `broadcast-role-${seq}`, label: `Role ${seq}`, tenantId: TENANT });
      await rbac.grant(SYSTEM, role.id, leaves);
      await rbac.assign(SYSTEM, userId, role.id, TENANT);
    },
    async session(userId) {
      const link = await app.get(PARTNER_SIGN_IN).forUser(TENANT, userId);
      const jar = new Jar();
      await call('/auth/console/partner/enter', { host: PARTNER_HOST, json: { token: tokenOf(link.url) }, jar });
      return jar;
    },
    async livePartner(ownerId, slug = 'acme') {
      const made = await app.get(PARTNERS).create({ tenantId: TENANT, ownerId, slug, name: `Partner ${slug}` }, SYSTEM);
      const [on] = await db.update(partners).set({ broadcastsEnabled: true }).where(eq(partners.id, made.id)).returning();
      return on as PartnerRow;
    },
    async usersOf(partner, n, o = {}) {
      seq += 1;
      const [link] = await db.insert(links).values({ tenantId: TENANT, partnerId: partner.id, code: seq, name: `Link ${seq}`, token: `pl-${seq}-${randomUUID().slice(0, 6)}`, createdBy: 'test' }).returning();
      if (link === undefined) throw new Error('no link row');
      const userIds: string[] = [];
      for (let i = 0; i < n; i++) {
        const { userId } = await signUp(`reader-${seq}-${i}`);
        if (o.locale !== undefined) await db.update(users).set({ locale: o.locale }).where(eq(users.id, userId));
        await db.insert(claims).values({ tenantId: TENANT, inviterId: partner.ownerId, inviteeId: userId, linkToken: link.token, partnerLinkId: link.id, state: o.state ?? 'confirmed' });
        userIds.push(userId);
      }
      return { linkId: link.id, userIds };
    },
    async botOf(partner, readers) {
      seq += 1;
      const leaseId = randomUUID();
      const [bot] = await db.insert(partnerBots).values({ tenantId: TENANT, partnerId: partner.id, state: 'active', name: 'Reader bot', suggestedUsername: `reader_${seq}_bot`, leaseId, username: `reader_${seq}_bot`, createdBy: 'test' }).returning();
      if (bot === undefined) throw new Error('no bot row');
      for (const [i, userId] of readers.entries()) await db.insert(botReaders).values({ tenantId: TENANT, botId: bot.id, tgUserId: `${9000 + i}`, userId, firstStartedAt: new Date() });
      return { id: bot.id, leaseId };
    },
    close: () => app.shutdown(),
  };
}
