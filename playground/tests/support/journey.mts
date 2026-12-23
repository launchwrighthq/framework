// The people of a journey test on the booted playground. A person visits a public address, signs up
// by an email code or in the Mini App, pays through the signed webhook of the fake payment driver,
// and reads the consoles through their routes. The clock stands still until the test moves it.
import { CACHE } from '@launchwrighthq/cache';
import { MAIL, type FakeTransport } from '@launchwrighthq/mail';
import { DB, DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import { CLOCK, type Clock, type Provider } from '@launchwrighthq/kernel';
import { type PartnerRow, PARTNERS } from '@launchwrighthq/partners';
import { type FakePaymentDriver, type FakeWebhookBody, PAYMENT_DRIVERS, PAYMENTS } from '@launchwrighthq/payments';
import { OUTBOX, outboxEvents } from '@launchwrighthq/queue';
import { REFERRAL_CLAIMS, REWARD_FOLDER } from '@launchwrighthq/referrals';
import type { LinkTarget } from '@launchwrighthq/referrals/client';
import { signInitDataForTest } from '@launchwrighthq/telegram/testing';
import { fakeClock } from '@launchwrighthq/testing';
import { isNull } from 'drizzle-orm';
import { startArrival } from '../../apps/client/src/arrival.mts';
import projectConfig from '../../launchwright.config.ts';
import { bindings, type Booted, bootPlayground, configWith, request, signedIn } from './playground.mts';

export const APP_ORIGIN = 'https://playground.test';
export const PARTNER_HOST = (projectConfig.modules as unknown as { partners: { host: string } }).partners.host;
const BOT_TOKEN = projectConfig.modules.telegram.bots.brand.token;
const SHARE_BOT = (projectConfig.modules as unknown as { referrals: { share: { bot: string } } }).referrals.share.bot;
const DAY_MS = 86_400_000;

/** The cookies of one browser. */
export class Browser {
  private readonly cookies = new Map<string, string>([['__Host-lw_csrf', 'j'.repeat(32)]]);

  take(res: Response): Response {
    for (const line of res.headers.getSetCookie()) {
      const [pair = ''] = line.split(';');
      const at = pair.indexOf('=');
      this.cookies.set(pair.slice(0, at), pair.slice(at + 1));
    }
    return res;
  }

  set(cookie: string): this {
    const at = cookie.indexOf('=');
    this.cookies.set(cookie.slice(0, at), cookie.slice(at + 1));
    return this;
  }

  headers(): Record<string, string> {
    return { cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; '), 'x-csrf-token': this.cookies.get('__Host-lw_csrf') as string };
  }
}

/** A signed-in person: the user id and the browser that holds the session. */
export interface Person {
  userId: string;
  browser: Browser;
}

export interface Sale {
  id: string;
  charge: string;
  currency: string;
}

/** What the client does with an address: the item that it opens, and the browser that holds the referral. */
export interface Opened {
  target: LinkTarget | null;
  browser: Browser;
}

export interface CallInit {
  json?: unknown;
  method?: string;
  bearer?: string;
}

/** The JSON of any route. The assertions of a journey check its fields. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

export class Journey {
  private seq = 0;

  constructor(
    readonly booted: Booted,
    private readonly clock: Clock & { set(iso: string): void },
  ) {}

  get app() {
    return this.booted.app;
  }

  get db() {
    return this.app.get(DB);
  }

  /** Moves the time by `days`. No interval task runs. The cache expires by real time, so its answers go too. */
  async later(days: number): Promise<void> {
    this.clock.set(new Date(this.clock.now() + days * DAY_MS).toISOString());
    await this.app.get(CACHE).delPrefix('console.twin:');
  }

  /** One request. The path of a partner page or of a partner sign-in goes to the partner host. */
  async send(path: string, who: Browser | null, init: CallInit = {}): Promise<Response> {
    const headers = new Headers(who?.headers());
    if (init.json !== undefined) headers.set('content-type', 'application/json');
    if (init.bearer !== undefined) headers.set('authorization', `Bearer ${init.bearer}`);
    const body = init.json === undefined ? {} : { body: JSON.stringify(init.json) };
    const req = { method: init.method ?? (init.json === undefined ? 'GET' : 'POST'), headers, ...body };
    const partner = /^\/(v1\/partner-console|auth\/console\/partner|mcp)/.test(path);
    const res = partner ? await this.booted.hono.request(new Request(`https://${PARTNER_HOST}${path}`, req)) : await request(this.booted.hono, path, req);
    return who === null ? res : who.take(res);
  }

  /** The JSON of a request that must succeed. */
  async ask(path: string, who: Browser | null, init: CallInit = {}): Promise<Json> {
    const res = await this.send(path, who, init);
    if (!res.ok) throw new Error(`${init.method ?? 'request'} ${path} answered ${res.status}: ${await res.text()}`);
    return res.json();
  }

  /** The page of the partner console at `path`. */
  partner(path: string, who: Person, init: CallInit = {}): Promise<Json> {
    return this.ask(`/v1/partner-console${path}`, who.browser, init);
  }

  /** An operator with these leaves. */
  async operator(...leaves: string[]): Promise<Person> {
    const { userId, cookie } = await signedIn(this.app, ['console.enter', ...leaves]);
    return { userId, browser: new Browser().set(cookie) };
  }

  /** Opens `url` as the client does: the page posts its address to the capture route. */
  async visit(url: string, browser = new Browser()): Promise<Browser> {
    const { outcome } = await this.ask('/v1/referrals/capture', browser, { json: { kind: 'web', url } });
    if (outcome !== 'captured') throw new Error(`the capture of ${url} answered ${outcome}`);
    return browser;
  }

  /** Signs up in `browser` with the code that the mail holds. A second call signs the same person in again. */
  async signUp(name: string, browser = new Browser()): Promise<Person> {
    const email = `${name}@example.com`;
    await this.ask('/account/auth/otp', browser, { json: { email } });
    const mail = (this.app.get(MAIL).driver('fake') as FakeTransport).sent.at(-1)?.message;
    const code = /\b\d{6}\b/.exec(mail?.text ?? '')?.[0];
    if (code === undefined) throw new Error(`no sign-in code in the mail to ${email}`);
    const { userId } = await this.ask('/account/auth/otp/verify', browser, { json: { email, code } });
    return { userId, browser };
  }

  /** Opens a web address with the arrival code of the client. */
  async open(address: string, browser = new Browser()): Promise<Opened> {
    const { pathname, search } = new URL(address);
    const { target } = startArrival({ baseUrl: '', csrf: () => undefined, location: { pathname, search }, telegram: {}, fetch: this.fetchOf(browser) });
    return { target: await target, browser };
  }

  /** Signs up in the Mini App of the brand bot as Telegram user `id`. */
  async telegram(id: number, name: string): Promise<Person> {
    return this.openTelegram(`https://t.me/${SHARE_BOT}`, id, name);
  }

  /**
   * Opens a `t.me` address of the brand bot as Telegram user `id` and signs up there. Telegram gives
   * the Mini App the `startapp` value of the address as its start parameter.
   */
  async openTelegram(address: string, id: number, name: string): Promise<Person & Opened> {
    const startParam = new URL(address).searchParams.get('startapp') ?? '';
    const start: Record<string, string> = startParam === '' ? {} : { start_param: startParam };
    const initData = signInitDataForTest({ ...this.launchFields(id, name), ...start }, BOT_TOKEN);
    const browser = new Browser();
    const arrival = startArrival({ baseUrl: '', csrf: () => undefined, location: { pathname: '/tg/', search: '' }, telegram: { initData, initDataUnsafe: start }, fetch: this.fetchOf(browser) });
    const res = await arrival.sessionFetch('/account/auth/telegram/initdata', { method: 'POST', body: JSON.stringify({ initData }) });
    if (!res.ok) throw new Error(`the Mini App sign-in of ${name} answered ${res.status}: ${await res.text()}`);
    const { userId } = (await res.json()) as { userId: string };
    return { userId, browser, target: await arrival.target };
  }

  /** The `initData` fields of a launch by Telegram user `id`, before the signature. */
  launchFields(id: number, name: string): Record<string, string> {
    return { auth_date: String(Math.floor(this.clock.now() / 1000)), user: JSON.stringify({ id, first_name: name, language_code: 'en' }) };
  }

  /** The `fetch` of a page in `browser`. */
  private fetchOf(browser: Browser): (url: string, init?: RequestInit) => Promise<Response> {
    return (url, init) => this.send(url, browser, { method: init?.method ?? 'GET', ...(typeof init?.body === 'string' ? { json: JSON.parse(init.body) as unknown } : {}) });
  }

  /** Buys for `price` minor units. The provider takes `fee` and sends its signed webhook. */
  async buy(who: Person, minor: number, currency = 'USD', fee?: number): Promise<Sale> {
    const charge = `ch_${(this.seq += 1)}_${who.userId}`;
    const { payment } = await this.app.get(PAYMENTS).checkout({ subject: { tenantId: DEFAULT_TENANT_ID, type: 'user', id: who.userId }, price: { currency, minor }, title: 'Season pass', features: [{ feature: 'season' }] });
    const money = (n: number) => ({ currency, minor: String(n) });
    await this.webhook({ providerRef: payment.providerRef as string, chargeRef: charge, status: 'succeeded', amount: money(minor), ...(fee === undefined ? {} : { fee: money(fee) }) });
    return { id: payment.id, charge, currency };
  }

  refund(sale: Sale, minor: number): Promise<void> {
    return this.webhook({ chargeRef: sale.charge, status: 'refunded', refund: { ref: `re_${(this.seq += 1)}`, amount: { currency: sale.currency, minor: String(minor) } } });
  }

  dispute(sale: Sale, state: 'open' | 'won' | 'lost'): Promise<void> {
    return this.webhook({ chargeRef: sale.charge, status: 'disputed', dispute: { ref: `dp_${sale.id}`, state } });
  }

  /** Posts a signed webhook of the fake driver, then relays the events and folds the rewards. */
  private async webhook(body: Omit<FakeWebhookBody, 'id' | 'type'>): Promise<void> {
    const driver = this.app.get(PAYMENT_DRIVERS).driver('fake') as FakePaymentDriver;
    const signed = driver.sign({ id: `evt_${(this.seq += 1)}_${body.chargeRef}`, type: 'payment.updated', ...body }, this.clock.date());
    const res = await request(this.booted.hono, '/payments/webhooks/fake', { method: 'POST', headers: signed.headers, body: signed.raw as unknown as BodyInit });
    if (!res.ok) throw new Error(`the webhook answered ${res.status}: ${await res.text()}`);
    await this.relay();
  }

  /** The database stamps an event with its own time, so each new event takes the time of the test clock first. */
  async relay(): Promise<void> {
    await this.db.update(outboxEvents).set({ occurredAt: this.clock.date() }).where(isNull(outboxEvents.deliveredAt));
    while ((await this.app.get(OUTBOX).relay()) > 0);
    await this.app.get(REWARD_FOLDER).fold();
  }

  /** Confirms the friends who signed in, as the job of each minute does. */
  async confirmFriends(): Promise<void> {
    await this.app.get(REFERRAL_CLAIMS).sweep();
  }

  /** Opens the partner console of `who`: the app gives the sign-in link, the partner host spends it. */
  async enterPartner(who: Person): Promise<Person> {
    const { url } = await this.ask('/v1/partners/console-link', who.browser, { method: 'POST' });
    return this.spend(url, who.userId);
  }

  /** Spends a sign-in link of the partner console in a new browser. */
  async spend(url: string, userId: string): Promise<Person> {
    const browser = new Browser();
    await this.ask('/auth/console/partner/enter', browser, { json: { token: new URL(url).hash.replace('#t=', '') } });
    return { userId, browser };
  }

  /** A partner of `owner` with these terms, made by an operator, and the console session of the owner. */
  async openPartner(owner: Person, slug: string, terms: Record<string, unknown>): Promise<Person> {
    const op = await this.operator('partners.read', 'partners.write', 'partners.settlement');
    await this.ask('/v1/console/partners', op.browser, { json: { owner: owner.userId, slug, name: `Partner ${slug}` } });
    await this.ask(`/v1/console/partners/${slug}/terms`, op.browser, { json: terms, method: 'PUT' });
    return this.enterPartner(owner);
  }

  /** The partner of this owner. */
  async partnerOf(owner: Person): Promise<PartnerRow> {
    const found = await this.app.get(PARTNERS).ofUser(DEFAULT_TENANT_ID, owner.userId);
    if (found === null) throw new Error(`user ${owner.userId} has no partner`);
    return found.partner;
  }

  /** The public web address of a new link of the partner. */
  async partnerLink(session: Person, name: string): Promise<{ id: string; url: string }> {
    const link = await this.partner('/links', session, { json: { name } });
    const web = link.faces.find((f: { kind: string }) => f.kind === 'web');
    if (web === undefined) throw new Error(`the link ${name} has no web address: ${JSON.stringify(link.faces)}`);
    return { id: link.id, url: web.url };
  }
}

export interface JourneyOptions {
  /** Providers after the modules, such as a recording receiver. */
  extra?: Provider[];
  /** A change of the project config. */
  config?: Parameters<typeof configWith>[0];
}

/** Boots the playground for one journey file. Call `journey.app.shutdown()` after. */
export async function startJourney(opts: JourneyOptions = {}): Promise<Journey> {
  const clock = fakeClock(new Date().toISOString());
  // The links of a partner carry the address of the app, which config `auth.baseUrl` names.
  const config = configWith((c) => {
    (c.modules['auth'] as Record<string, unknown>)['baseUrl'] = APP_ORIGIN;
    opts.config?.(c);
  });
  return new Journey(await bootPlayground({ config, extra: [bindings('test-clock', [], (app) => app.instance(CLOCK, clock)), ...(opts.extra ?? [])] }), clock);
}
