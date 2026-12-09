// A test app: every provider that `auth` needs, on PGlite, with the auth routes mounted.
import { randomBytes } from 'node:crypto';
import { auditLog, auditProvider } from '@launchwrighthq/audit';
import { cacheProvider } from '@launchwrighthq/cache';
import { DEFAULT_TENANT_ID, dbProvider } from '@launchwrighthq/db';
import { snapshotDb, snapshotDbProvider } from '@launchwrighthq/db/testing';
import { buildHonoApp, HTTP_SIZING, type RouteTable } from '@launchwrighthq/http';
import { FIXED_SIZING } from '@launchwrighthq/http/testing';
import { type App, CLOCK, type Clock, createApp, type Provider } from '@launchwrighthq/kernel';
import { type FakeTransport, MAIL, mailProvider, mailTables } from '@launchwrighthq/mail';
import { rbacProvider, rolePermissions, roles, userRoles } from '@launchwrighthq/rbac';
import { secretsProvider } from '@launchwrighthq/secrets';
import { authProvider, authRoutes, authTables } from '../../src/index.mts';

export const TENANT = DEFAULT_TENANT_ID;
export const SECRET = 'a-test-secret-that-is-long-enough-1234';

const opened: TestApp[] = [];

export interface TestApp {
  app: App;
  /** Sends a request to the Hono app. */
  request(path: string, init?: RequestInit, remoteAddr?: string): Promise<Response>;
  mail(): FakeTransport;
  close(): Promise<void>;
}

/** A booted app. With `clock`, the app reads time from it: bind a fakeClock to move time by hand. */
export async function testApp(
  opts: {
    auth?: Record<string, unknown>;
    http?: Record<string, unknown>;
    queue?: Record<string, unknown>;
    tables?: RouteTable[];
    /** More route tables that need the app, such as `authRoutes` of a second audience. */
    mount?: (app: App) => RouteTable[];
    providers?: Provider[];
    clock?: Clock;
    register?: (app: App) => void;
    /** False leaves the `mail` module out of the app. */
    mail?: boolean;
    /** More config sections, such as `telegram` for a method that reads it. */
    sections?: Record<string, unknown>;
  } = {},
): Promise<TestApp> {
  const withMail = opts.mail !== false;
  const db = await snapshotDb({ tables: [...authTables, ...(withMail ? mailTables : []), roles, rolePermissions, userRoles, auditLog] });
  const app = createApp({
    providers: [dbProvider, snapshotDbProvider(db), rbacProvider, auditProvider, secretsProvider, ...(withMail ? [mailProvider] : []), cacheProvider, authProvider, ...(opts.providers ?? [])],
    config: {
      db: { driver: 'pglite', defaultTenant: true },
      secrets: { default: 'fake', sealed: { key: randomBytes(32).toString('base64'), indexKey: randomBytes(32).toString('base64') } },
      ...(withMail ? { mail: { default: 'fake', from: 'App <noreply@example.com>' } } : {}),
      cache: { default: 'memory' },
      ...opts.sections,
      ...(opts.http !== undefined ? { http: opts.http } : {}),
      ...(opts.queue !== undefined ? { queue: opts.queue } : {}),
      auth: {
        secret: SECRET,
        methods: { default: 'magic-link', drivers: { 'magic-link': {}, 'email-otp': {}, password: { N: 1024 }, fake: {} } },
        ...opts.auth,
      },
    },
  });
  if (opts.clock) app.instance(CLOCK, opts.clock);
  opts.register?.(app);
  app.instance(HTTP_SIZING, FIXED_SIZING);
  await app.boot();
  const hono = buildHonoApp(app, [authRoutes(app), ...(opts.tables ?? []), ...(opts.mount?.(app) ?? [])]);
  let closed = false;
  const t: TestApp = {
    app,
    request: async (path, init, remoteAddr) => hono.request(`https://app.example.com${path}`, init, remoteAddr === undefined ? undefined : { lwRemoteAddr: remoteAddr }),
    mail: () => app.get(MAIL).driver('fake') as FakeTransport,
    async close() {
      if (closed) return;
      closed = true;
      await app.shutdown();
    },
  };
  opened.push(t);
  return t;
}

/** Closes every app that `testApp` made and no test closed. Use it as `afterEach(closeApps)`. */
export async function closeApps(): Promise<void> {
  await Promise.all(opened.splice(0).map((t) => t.close()));
}

/** A cookie jar: keeps `Set-Cookie` values, sends `Cookie` and the CSRF header. */
export class Jar {
  readonly cookies = new Map<string, string>();

  /** `headers` go with every request of the jar, and `remoteAddr` is the peer address of each. */
  constructor(readonly opts: { headers?: Record<string, string>; remoteAddr?: string } = {}) {}

  take(res: Response): Response {
    for (const line of res.headers.getSetCookie()) {
      const [pair = ''] = line.split(';');
      const eq = pair.indexOf('=');
      const name = pair.slice(0, eq);
      const value = pair.slice(eq + 1);
      if (/Max-Age=0(;|$)/.test(line) || value === '') this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
    return res;
  }

  headers(extra: Record<string, string> = {}): Record<string, string> {
    if (!this.cookies.has('__Host-lw_csrf')) this.cookies.set('__Host-lw_csrf', 'csrf-test-token');
    const cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
    return { cookie, 'x-csrf-token': this.cookies.get('__Host-lw_csrf') ?? '', ...this.opts.headers, ...extra };
  }

  /** A JSON POST with the cookies. */
  post(t: TestApp, path: string, body: unknown = {}): Promise<Response> {
    return t.request(path, { method: 'POST', headers: this.headers({ 'content-type': 'application/json' }), body: JSON.stringify(body) }, this.opts.remoteAddr).then((r) => this.take(r));
  }

  get(t: TestApp, path: string, extra: Record<string, string> = {}): Promise<Response> {
    return t.request(path, { headers: this.headers(extra) }, this.opts.remoteAddr).then((r) => this.take(r));
  }

  /** A form POST with the cookies, as the browser sends it: no CSRF header. */
  form(t: TestApp, path: string, fields: Record<string, string>, extra: Record<string, string> = {}): Promise<Response> {
    const headers = this.headers({ 'content-type': 'application/x-www-form-urlencoded', ...extra });
    delete headers['x-csrf-token'];
    return t.request(path, { method: 'POST', headers, body: new URLSearchParams(fields).toString() }, this.opts.remoteAddr).then((r) => this.take(r));
  }

  /** Opens a magic link as a browser does: the confirm page, then its form. */
  async openLink(t: TestApp, token: string, extra: Record<string, string> = {}): Promise<Response> {
    const page = await this.get(t, `/auth/magic-link/${token}`, extra);
    return this.form(t, `/auth/magic-link/${token}`, formFields(await page.text()), extra);
  }
}

/** The hidden fields of the confirm page. */
export function formFields(html: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of html.matchAll(/<input type="hidden" name="([a-z]+)" value="([^"]*)">/g)) out[m[1] ?? ''] = m[2] ?? '';
  return out;
}

/** The token in the last magic link that the fake transport took. */
export function lastLinkToken(t: TestApp): string {
  const text = t.mail().last().message.text ?? '';
  const m = /\/auth\/magic-link\/([A-Za-z0-9_-]+)/.exec(text);
  if (m?.[1] === undefined) throw new Error(`no magic link in: ${text}`);
  return m[1];
}
