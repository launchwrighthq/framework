// A test app of custom bots: the partner API app with the bot tables, the bot services and request
// kinds, a fake managed bot manager and a fake art store. The fake manager keeps leases in memory
// and runs the activation steps as the manager of `telegram` does: the `link` and `activate` steps
// call the lease owner `partner` in a transaction of the database, each step once.
import { randomUUID } from 'node:crypto';
import { apiRoutes, buildCatalogue } from '@launchwrighthq/api';
import { AUTH, AUTH_METHODS, type FakeMethod } from '@launchwrighthq/auth';
import { consoleRoutes } from '@launchwrighthq/console';
import { DB, type Db } from '@launchwrighthq/db';
import { snapshotDb } from '@launchwrighthq/db/testing';
import { buildHonoApp } from '@launchwrighthq/http';
import { type App, CLOCK, createApp, jsonLogger, messageOf, provider } from '@launchwrighthq/kernel';
import { type FakeClock, fakeClock } from '@launchwrighthq/kernel/testing';
import { RBAC } from '@launchwrighthq/rbac';
import { PARTNER_API, PARTNER_API_ACCESS, PARTNER_API_KEYS, partnerApiProvider, partnerApiRoutes } from '../../src/api/index.mts';
import { partnersConsole } from '../../src/console/index.mts';
import { PARTNER_SIGN_IN, PARTNERS, partnersRoutes, type PartnerRow } from '../../src/index.mts';
import { partnerConsoleRoutes } from '../../src/partner/index.mts';
import { partnerLeaseOwner } from '../../src/services/bots-lease.mts';
import { ACTIVATION_STEPS, type BotArtStore, type BotManagerPort, type ChecklistRow, type LeaseView, type PooledBot, type UsernameOnTelegram } from '../../src/services/bots-manager.mts';
import { PARTNER_BOT_ART, PARTNER_BOT_LEASES, PARTNER_BOT_MANAGER, PARTNER_BOTS } from '../../src/services/bots-setup.mts';
import { APP_HOST, appConfig, appProviders, appTables, Jar, PARTNER_HOST, SYSTEM, TENANT, tokenOf } from './app.mts';

export { APP_HOST, PARTNER_HOST, SYSTEM, TENANT } from './app.mts';

type Owner = ReturnType<typeof partnerLeaseOwner>;

/** The managed bot manager in memory, with the owner hooks of `partners`. */
export class FakeManager implements BotManagerPort {
  readonly leases = new Map<string, LeaseView>();
  /** The managed bots that the manager adopted. */
  readonly bots: PooledBot[] = [];
  readonly ended: string[] = [];
  readonly telegramIds = new Map<string, number>();
  /** Each profile that a refresh set, with its lease. */
  readonly profiles: Array<{ lease: string; profile: unknown }> = [];
  readonly usernames = new Map<string, UsernameOnTelegram>();
  /** Steps that throw once, by name. */
  readonly failOnce = new Set<string>();
  checklistDown = false;

  constructor(
    private readonly db: () => Db,
    private readonly owner: () => Owner,
  ) {}

  private copy(l: LeaseView): LeaseView {
    return { ...l, steps: { done: [...l.steps.done], failed: l.steps.failed } };
  }

  async open(input: { tenantId: string; ownerKind: string; ownerId: string; name: string; suggestedUsername?: string }): Promise<LeaseView> {
    const lease: LeaseView = { id: randomUUID(), ...input, suggestedUsername: input.suggestedUsername ?? null, botId: null, state: 'waiting', creatingBy: null, steps: { done: [], failed: null }, linkRef: null, activatedAt: null, endedAt: null };
    this.leases.set(lease.id, lease);
    return this.copy(lease);
  }

  async lease(id: string): Promise<LeaseView | undefined> {
    const l = this.leases.get(id);
    return l === undefined ? undefined : this.copy(l);
  }

  async markCreating(id: string, operatorId: number): Promise<boolean> {
    const l = this.leases.get(id);
    if (l === undefined || l.botId !== null || !['waiting', 'creating'].includes(l.state)) return false;
    Object.assign(l, { state: 'creating', creatingBy: operatorId });
    return true;
  }

  async cancelCreation(id: string): Promise<boolean> {
    const l = this.leases.get(id);
    if (l?.state !== 'creating' || l.botId !== null) return false;
    Object.assign(l, { state: 'waiting', creatingBy: null });
    return true;
  }

  async creationLink(leaseId: string): Promise<string> {
    const l = this.leases.get(leaseId) as LeaseView;
    return `https://t.me/newbot/brand_manager_bot/${l.suggestedUsername ?? ''}?name=${encodeURIComponent(l.name)}`;
  }

  private held(botId: number): LeaseView | undefined {
    return [...this.leases.values()].find((l) => l.botId === botId && ['attached', 'active'].includes(l.state));
  }

  async pool(): Promise<PooledBot[]> {
    return this.bots.filter((b) => this.held(b.botId) === undefined);
  }

  async assign(leaseId: string, botId: number): Promise<{ outcome: string }> {
    const l = this.leases.get(leaseId);
    if (l === undefined || l.botId !== null || !['waiting', 'creating'].includes(l.state)) return { outcome: 'not_waiting' };
    if (!this.bots.some((b) => b.botId === botId) || this.held(botId) !== undefined) return { outcome: 'not_in_pool' };
    Object.assign(l, { botId, state: 'attached', steps: { done: [], failed: null } });
    await this.activate(leaseId);
    return { outcome: 'assigned' };
  }

  private async perform(step: string, l: LeaseView): Promise<void> {
    if (this.failOnce.delete(step)) throw new Error(`${step} is down`);
    if (step === 'link') {
      if (l.linkRef !== null) return;
      await this.db().transaction(async (tx) => {
        l.linkRef = await this.owner().link(this.copy(l), { tx });
      });
    }
    if (step === 'activate') {
      await this.db().transaction(async (tx) => {
        await this.owner().activated({ ...this.copy(l), state: 'active' }, { tx });
      });
      Object.assign(l, { state: 'active', activatedAt: new Date() });
    }
  }

  async activate(leaseId: string): Promise<{ outcome: string; steps: LeaseView['steps'] }> {
    const l = this.leases.get(leaseId);
    if (l?.state !== 'attached') return { outcome: 'not_attached', steps: l?.steps ?? { done: [], failed: null } };
    l.steps = { done: l.steps.done, failed: null };
    for (const step of ACTIVATION_STEPS) {
      if (l.steps.done.includes(step)) continue;
      try {
        await this.perform(step, l);
        l.steps = { done: [...l.steps.done, step], failed: null };
      } catch (cause) {
        l.steps = { done: l.steps.done, failed: { step, message: messageOf(cause) } };
        break;
      }
    }
    return { outcome: 'ran', steps: l.steps };
  }

  async refreshProfile(leaseId: string): Promise<boolean> {
    const l = this.leases.get(leaseId);
    if (l?.state !== 'active') return false;
    this.profiles.push({ lease: leaseId, profile: await this.owner().profile(this.copy(l)) });
    return true;
  }

  /** The `getMe` sync read bot `botId` with `username`. */
  async synced(botId: number, username: string): Promise<void> {
    const l = this.held(botId);
    if (l?.state === 'active') await this.owner().synced(this.copy(l), { username, firstName: null });
  }

  async end(leaseId: string): Promise<boolean> {
    const l = this.leases.get(leaseId);
    if (l === undefined || l.state === 'ended') return false;
    Object.assign(l, { state: 'ended', endedAt: new Date() });
    this.ended.push(leaseId);
    return true;
  }

  async endWaiting(leaseId: string): Promise<void> {
    await this.end(leaseId);
  }

  async usernameOnTelegram(username: string): Promise<UsernameOnTelegram> {
    return this.usernames.get(username.toLowerCase()) ?? 'free';
  }

  async username(botId: number): Promise<string | null> {
    return this.bots.find((b) => b.botId === botId)?.username ?? null;
  }

  async checklist(): Promise<ChecklistRow[]> {
    if (this.checklistDown) throw new Error('Telegram did not answer');
    return [{ key: 'mainMiniApp', label: 'Main Mini App', path: 'Bot Settings > Configure Mini App > Enable Mini App', status: 'done' }];
  }

  async telegramIdOf(_tenantId: string, userId: string): Promise<number | null> {
    return this.telegramIds.get(userId) ?? null;
  }

  /** A `managed_bot` update: the bot is adopted, matched to the creating lease of its creator, and activated. */
  async created(creator: number, bot: { id: number; username: string }): Promise<'matched' | 'pooled'> {
    this.bots.push({ botId: bot.id, username: bot.username, ownerUserId: creator });
    const creating = [...this.leases.values()].filter((l) => l.state === 'creating' && l.creatingBy === creator && l.botId === null);
    const match = creating.find((l) => l.suggestedUsername?.toLowerCase() === bot.username.toLowerCase()) ?? (creating.length === 1 ? creating[0] : undefined);
    if (match === undefined) return 'pooled';
    Object.assign(match, { botId: bot.id, state: 'attached', steps: { done: [], failed: null } });
    await this.activate(match.id);
    return 'matched';
  }

  /** A `/start` in the bot of an active lease. */
  async start(botId: number, userId: number, payload: string): Promise<void> {
    const l = this.held(botId);
    if (l?.state === 'active') await this.owner().started(this.copy(l), { userId, payload });
  }

  /** The owner of a bot left the allowed set: its leases go back to `attached` with the token step failed. */
  async ownerOutside(botId: number): Promise<void> {
    const list = [...this.leases.values()].filter((l) => l.botId === botId && ['attached', 'active'].includes(l.state));
    for (const l of list) Object.assign(l, { state: 'attached', steps: { done: [], failed: { step: 'token', message: 'owner_outside' } } });
    await this.owner().suspended(list.map((l) => this.copy(l)), 'owner_outside');
  }
}

/** Upload keys that exist, with their size. An upload reads as that many zero bytes. */
export class FakeArtStore implements BotArtStore {
  readonly objects = new Map<string, number>();

  async get(key: string): Promise<AsyncIterable<Uint8Array> | null> {
    const size = this.objects.get(key);
    if (size === undefined) return null;
    return (async function* () {
      yield new Uint8Array(size);
    })();
  }

  async presign(key: string): Promise<string> {
    return `https://storage.example.com/${key}?signed=1`;
  }

  async head(key: string): Promise<{ size: number } | null> {
    const size = this.objects.get(key);
    return size === undefined ? null : { size };
  }
}

export interface BotsApp {
  app: App;
  db: Db;
  clock: FakeClock;
  manager: FakeManager;
  art: FakeArtStore;
  call(path: string, init?: { method?: string; json?: unknown; host?: string; token?: string; jar?: Jar; bearer?: string; headers?: Record<string, string> }): Promise<Response>;
  signUp(subject: string): Promise<{ userId: string; token: string }>;
  grant(userId: string, leaves: string[]): Promise<void>;
  /** A partner with the bots switch and the API switch on. */
  partner(ownerId: string, slug?: string): Promise<PartnerRow>;
  session(userId: string): Promise<Jar>;
  key(partner: PartnerRow, personId: string): Promise<string>;
  close(): Promise<void>;
}

let roleSeq = 0;

export async function botsApp(opts: { manager?: boolean; art?: boolean } = {}): Promise<BotsApp> {
  const db = await snapshotDb({ tables: appTables });
  const art = new FakeArtStore();
  const holder: { app?: App } = {};
  const manager = new FakeManager(
    () => (holder.app as App).get(DB),
    () => partnerLeaseOwner(() => (holder.app as App).get(PARTNER_BOT_LEASES)),
  );
  const bots = provider({
    name: 'partner-bots-test',
    requires: ['partners'],
    register(app) {
      if (opts.manager !== false) app.instance(PARTNER_BOT_MANAGER, manager);
      if (opts.art !== false) app.instance(PARTNER_BOT_ART, art);
    },
  });
  const app = createApp({ providers: [...appProviders(db), partnerApiProvider, bots], config: appConfig(), env: 'test', logger: jsonLogger({ write: () => undefined }) });
  holder.app = app;
  const clock = fakeClock('2026-03-02T10:00:00Z');
  app.instance(CLOCK, clock);
  await app.boot();
  const api = app.get(PARTNER_API);
  const operator = [
    partnersRoutes,
    consoleRoutes(app, { extensions: [partnersConsole] }),
    ...partnerConsoleRoutes(app),
    ...partnerApiRoutes(app).filter((t) => t !== api.table),
  ];
  const hono = buildHonoApp(app, [...operator, api.table, apiRoutes(app, buildCatalogue(operator))]);
  const call: BotsApp['call'] = async (path, init = {}) => {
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
  return {
    app,
    db: app.get(DB),
    clock,
    manager,
    art,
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
      const role = await rbac.createRole(SYSTEM, { slug: `bots-role-${roleSeq}`, label: `Bots ${roleSeq}`, tenantId: TENANT });
      await rbac.grant(SYSTEM, role.id, leaves);
      await rbac.assign(SYSTEM, userId, role.id, TENANT);
    },
    async partner(ownerId, slug = 'acme') {
      const made = await app.get(PARTNERS).create({ tenantId: TENANT, ownerId, slug, name: `Partner ${slug}` }, SYSTEM);
      await app.get(PARTNER_BOTS).setTerms(made, { enabled: true, maxBots: null }, SYSTEM);
      return app.get(PARTNER_API_ACCESS).set((await app.get(PARTNERS).get(TENANT, made.id)) as PartnerRow, { enabled: true }, SYSTEM);
    },
    async session(userId) {
      const link = await app.get(PARTNER_SIGN_IN).forUser(TENANT, userId);
      const jar = new Jar();
      await call('/auth/console/partner/enter', { host: PARTNER_HOST, json: { token: tokenOf(link.url) }, jar });
      return jar;
    },
    async key(partner, personId) {
      return (await app.get(PARTNER_API_KEYS).create(partner, { name: 'Bots key', access: 'write' }, { actor: { userId: personId, tenantId: TENANT }, personId, any: false })).key;
    },
    close: () => app.shutdown(),
  };
}

/** A face of a request with the defaults of the product. */
export const face = (name = 'Night Stories', suggestedUsername = 'night_stories_bot') => ({ name, suggestedUsername, welcomeText: null, welcomeButton: null, art: null });

