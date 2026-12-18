// The app server of `lw example record <name>`: the booted playground on its own PGlite database with
// the showcase seed, and the app of the example on a Vite dev server, on one origin and the port in
// `PORT`. `GET /__example/sign-in` sets the session cookie of the demo user: an operator who holds
// every leaf for `admin`, a member for `client`. The client app runs with no server render, so each
// page loader calls the API from the browser, where the recorder sees the answer.
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { identities, SESSIONS, USERS } from '@launchwrighthq/auth';
import { DEMO_ENTRY_URL, demoViteConfig } from '@launchwrighthq/client/example';
import { DB, DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import { type App, jsonLogger } from '@launchwrighthq/kernel';
import { PERMISSIONS, RBAC } from '@launchwrighthq/rbac';
import { FakeBotApi } from '@launchwrighthq/telegram/testing';
import { createServer as createVite, type InlineConfig, type ViteDevServer } from 'vite';
import projectConfig from '../launchwright.config.ts';
import { fakeTelegram } from '../tests/support/bots-seed.mts';
import { E2E_POSTBACKS } from '../tests/support/e2e-fixtures.mts';
import { bootPlayground, configWith, PLAYGROUND, SYSTEM } from '../tests/support/playground.mts';
import { BEAT_TTL_MS, beatOnline, seedShowcase, showcaseProviders } from './showcase/index.mts';

/** The name of the demo operator, as the sidebar footer shows it. */
const OPERATOR = 'Demo Operator';
/** The name of the demo member, as the profile page shows it. */
const MEMBER = 'Demo Member';
const SIGN_IN = '/__example/sign-in';
const READY = '/__example/ready';
/** A regex that matches no path: the client app then sends every call to the real API. */
const NO_PATH = '(?!)';
/** The TOTP enrolment path of the playground (config `auth.routes.prefix`). */
const TOTP_ENROLL = '/account/auth/totp/enroll';
/** The public example key of the RFC 4648 base32 docs, so no fixture holds a generated TOTP key. */
const DEMO_TOTP = 'JBSWY3DPEHPK3PXP';
/** The Telegram account of the demo operator: the creation link of a partner bot goes to the account that opens it. */
const OPERATOR_TELEGRAM_ID = 7999001;
/** The other signed-in devices of the demo user, so the session lists have more than the current one. */
const OTHER_DEVICES = [
  { device: 'Safari on iPhone', country: 'DE', city: 'Berlin', ip: '198.51.100.40' },
  { device: 'Chrome on Windows', country: 'NL', city: 'Utrecht', ip: '198.51.100.41' },
];

interface Entry {
  app: string;
  apiPattern?: string;
  platforms?: string[];
}

const name = process.argv[2] ?? '';
const entry = (projectConfig.modules.build.examples as unknown as Record<string, Entry>)[name];
if (entry === undefined) throw new Error(`examples/server.mts takes the name of an entry of build.examples, not "${name}"`);
const port = Number(process.env['PORT']);
if (!Number.isInteger(port) || port <= 0) throw new Error(`PORT must be a port number, not "${process.env['PORT']}"`);

/** The paths that the playground API answers. Every other path goes to the app. */
const api = new RegExp(`${entry.apiPattern ?? '^/(v1|account|auth)/'}|^/__example/`);

/**
 * The project config with a token vault for added bots, a BotFather checklist on the brand bot for
 * its details dialog, and a fake DNS that holds the TXT records of the verified domains.
 */
const config = configWith((c) => {
  const telegram = c.modules['telegram'] as { bots: Record<string, Record<string, unknown>> };
  const checklist = { mainMiniApp: true, groups: false, groupPrivacy: true, splashScreen: true, mediaPreviews: true };
  const bots = { ...telegram.bots, brand: { ...telegram.bots['brand'], checklist } };
  c.modules['telegram'] = { ...telegram, bots, vault: { default: 'fake' } };
  c.modules['tenancy'] = { ...c.modules['tenancy'], dns: { default: 'fake', drivers: { fake: {} } } };
});
const showcase = showcaseProviders();
const booted = await bootPlayground({ config, logger: jsonLogger({ write: () => undefined }), extra: [E2E_POSTBACKS.provider, fakeTelegram(new FakeBotApi()), ...showcase.providers] });
const seeded = await seedShowcase(booted.app, showcase.clock);
// This server is one process for one recording, so a local timer keeps the seeded people online.
const beats = setInterval(() => void beatOnline(booted.app, seeded.people, seeded.staff), BEAT_TTL_MS / 2);

/**
 * The demo user, made before the server listens. The operator holds every leaf through a global
 * role, because the shared tables of some modules (the llm prices) refuse a role of one tenant.
 */
async function demoUser(app: App): Promise<string> {
  const user = await app.get(USERS).create(DEFAULT_TENANT_ID, { email: name === 'admin' ? 'demo.operator@example.com' : 'demo.member@example.com', displayName: name === 'admin' ? OPERATOR : MEMBER });
  for (const place of OTHER_DEVICES) await app.get(SESSIONS).create({ tenantId: DEFAULT_TENANT_ID, userId: user.id, method: 'email-otp', place });
  if (name !== 'admin') return user.id;
  await app.get(DB).insert(identities).values({ tenantId: DEFAULT_TENANT_ID, userId: user.id, provider: 'telegram', subject: String(OPERATOR_TELEGRAM_ID) });
  const rbac = app.get(RBAC);
  const role = await rbac.createRole(SYSTEM, { slug: 'demo-operator', label: 'Demo operator' });
  await rbac.grant(SYSTEM, role.id, app.get(PERMISSIONS).all());
  await rbac.assign(SYSTEM, user.id, role.id);
  return user.id;
}
const userId = await demoUser(booted.app);

/** A new session of the demo user, in its cookie. */
async function signIn(app: App): Promise<Response> {
  const { token } = await app.get(SESSIONS).create({ tenantId: DEFAULT_TENANT_ID, userId, method: 'fake', place: {} });
  return Response.json({ userId }, { headers: { 'set-cookie': `__Host-lw_session=${token}; Path=/; Secure; HttpOnly; SameSite=Lax` } });
}

/** The client app with no server render and no recorded answers: the demo entry over an empty fixture folder. */
async function clientConfig(empty: string, own: Entry): Promise<InlineConfig> {
  const config = await demoViteConfig({
    root: PLAYGROUND,
    entry: { name, app: own.app, kit: 'solid', base: '/', apiPattern: NO_PATH, platforms: own.platforms },
    fixturesDir: empty,
    base: '/',
  });
  return { ...(config as InlineConfig), mode: 'development', cacheDir: join(PLAYGROUND, 'node_modules/.vite-example-record') };
}

const empty = await mkdtemp(join(tmpdir(), 'lw-example-record-'));
const appDir = join(PLAYGROUND, entry.app);
const own: InlineConfig = name === 'client' ? await clientConfig(empty, entry) : { root: appDir, configFile: join(appDir, 'vite.config.ts'), appType: 'spa' };
const vite: ViteDevServer = await createVite({ ...own, logLevel: 'silent', server: { middlewareMode: true, hmr: false, watch: null } });

/**
 * Transforms the entry and every script that it imports, dynamic imports included. A cold compile
 * leaves the page network idle for more than 500 ms, and the recorder then ends the visit early.
 * A style sheet is left out: Vite names the files of a package style sheet by a `/@fs//` URL that
 * `transformRequest` does not load.
 */
async function warm(dev: ViteDevServer, url: string, seen = new Set<string>()): Promise<void> {
  if (seen.has(url) || /\.css(\?|$)/.test(url)) return;
  seen.add(url);
  await dev.transformRequest(url);
  const mod = await dev.moduleGraph.getModuleByUrl(url);
  await Promise.all([...(mod?.importedModules ?? [])].map((m) => warm(dev, m.url, seen)));
}
await warm(vite, name === 'client' ? DEMO_ENTRY_URL : '/src/main.tsx');

async function body(req: IncomingMessage): Promise<Uint8Array<ArrayBuffer> | undefined> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return chunks.length === 0 ? undefined : new Uint8Array(Buffer.concat(chunks));
}

/** The TOTP enrolment answer with the fixed example key in place of the generated one. */
async function withDemoKey(answer: Response): Promise<Response> {
  const enrol = (await answer.json()) as { secret: string; uri: string };
  return Response.json({ secret: DEMO_TOTP, uri: enrol.uri.replaceAll(enrol.secret, DEMO_TOTP) }, { status: answer.status });
}

/** A value of an `actions.json` body that names a seeded row: `$role:<slug>` or `$user:<email>`. */
const SEEDED_REF = /^\$(role|user):(.+)$/;

/** The id of the seeded role or user that `ref` names. Throws when the seed has none. */
async function seededId(app: App, kind: string, key: string): Promise<string> {
  const id = kind === 'role' ? (await app.get(RBAC).listRoles(SYSTEM)).find((r) => r.slug === key)?.id : (await app.get(USERS).findByEmail(DEFAULT_TENANT_ID, key))?.id;
  if (id === undefined) throw new Error(`examples/server.mts: the showcase seed has no ${kind} "${key}"`);
  return id;
}

/**
 * The body of a write with each top field that names a seeded row replaced by its id. The ids of
 * the seed change on each run, so an action of `actions.json` names a role by slug and a user by email.
 */
async function withSeededIds(app: App, sent: Uint8Array<ArrayBuffer> | undefined): Promise<Uint8Array<ArrayBuffer> | undefined> {
  if (sent === undefined) return sent;
  const text = new TextDecoder().decode(sent);
  if (!text.includes('"$')) return sent;
  const fields = JSON.parse(text) as Record<string, unknown>;
  for (const [key, value] of Object.entries(fields)) {
    const ref = typeof value === 'string' ? SEEDED_REF.exec(value) : null;
    if (ref !== null) fields[key] = await seededId(app, ref[1] as string, ref[2] as string);
  }
  return new Uint8Array(Buffer.from(JSON.stringify(fields)));
}

/** The answer of the playground API, or of the sign-in and ready paths. */
async function answerOf(req: IncomingMessage): Promise<Response> {
  const path = req.url ?? '/';
  if (path === READY) return Response.json({ ok: true });
  if (path === SIGN_IN) return signIn(booted.app);
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) if (typeof value === 'string') headers.set(key, value);
  const sent = req.method === 'GET' || req.method === 'HEAD' ? undefined : await withSeededIds(booted.app, await body(req));
  if (sent !== undefined) headers.delete('content-length');
  const answer = await booted.hono.fetch(new Request(`http://127.0.0.1:${port}${path}`, { method: req.method ?? 'GET', headers, ...(sent ? { body: sent } : {}) }));
  return path === TOTP_ENROLL && answer.ok ? withDemoKey(answer) : answer;
}

async function serveApi(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const answer = await answerOf(req);
  const out: Record<string, string | string[]> = {};
  answer.headers.forEach((value, key) => {
    if (key !== 'set-cookie') out[key] = value;
  });
  const cookies = answer.headers.getSetCookie();
  if (cookies.length > 0) out['set-cookie'] = cookies;
  res.writeHead(answer.status, out);
  res.end(Buffer.from(await answer.arrayBuffer()));
}

const server = createServer((req, res) => {
  if (!api.test(new URL(req.url ?? '/', 'http://example.invalid').pathname)) {
    vite.middlewares(req, res);
    return;
  }
  serveApi(req, res).catch((cause: unknown) => {
    res.writeHead(500, { 'content-type': 'text/plain' });
    res.end(`example server: ${cause instanceof Error ? (cause.stack ?? cause.message) : String(cause)}`);
  });
});
server.listen(port, '127.0.0.1');

async function stop(): Promise<void> {
  clearInterval(beats);
  server.close();
  await vite.close();
  await booted.app.shutdown();
  await rm(empty, { recursive: true, force: true });
}
process.once('SIGTERM', () => void stop().then(() => process.exit(0)));
process.once('SIGINT', () => void stop().then(() => process.exit(0)));
