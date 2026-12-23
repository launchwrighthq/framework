// The app server of the playground e2e tier: the booted playground on its own PGlite database and
// the console app of a Vite dev server, on one origin and the port in `PORT`. `GET /__e2e/sign-in`
// sets the session cookie of a new operator with `console.enter` and answers its token. A page
// opens it, because Chromium refuses a `Secure` cookie on an http URL from `addCookies`. The
// database holds the audience seed, and `GET /__e2e/operator` signs in an operator with every leaf.
// A page request to the partner host (config `partners.host`) gets the partner console app. Each
// postback goes to the recording receiver of `E2E_POSTBACKS`, and each Bot API call to a fake Bot
// API. The target picker of a link also offers the radio shows of `e2e-shows.mts`. The server listens
// after it compiled both console apps.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import { jsonLogger } from '@launchwrighthq/kernel';
import { FakeBotApi } from '@launchwrighthq/telegram/testing';
import { consoleKind } from '@launchwrighthq/console/vite';
import { createServer as createVite, type InlineConfig, type ViteDevServer } from 'vite';
import { fakeTelegram, fakeVaultConfig } from './bots-seed.mts';
import { PARTNER_HOST } from './e2e-console.mts';
import { E2E_POSTBACKS, fixtureAnswer, seedConsoleData } from './e2e-fixtures.mts';
import { radioShows } from './e2e-shows.mts';
import { PLAYGROUND, signedIn, bootPlayground } from './playground.mts';

/** The paths that the playground API answers. Every other path goes to the console app. */
const API = /^\/(v1|account|auth|__e2e)\//;

const port = Number(process.env['PORT']);
if (!Number.isInteger(port) || port <= 0) throw new Error(`PORT must be a port number, not "${process.env['PORT']}"`);

// Every Bot API call goes to the fake Bot API, which also creates the bots of the bots seed.
const booted = await bootPlayground({ config: fakeVaultConfig(), logger: jsonLogger({ write: () => undefined }), extra: [E2E_POSTBACKS.provider, fakeTelegram(new FakeBotApi()), radioShows] });
await seedConsoleData(booted.app);
const consoleApp = (extra: InlineConfig = {}): Promise<ViteDevServer> =>
  createVite({
    root: join(PLAYGROUND, 'apps/console'),
    configFile: join(PLAYGROUND, 'apps/console/vite.config.ts'),
    logLevel: 'silent',
    appType: 'spa',
    server: { middlewareMode: true, hmr: false, watch: null },
    ...extra,
  });
const vite = await consoleApp();
// The partner console: the same app as the bundle of `lw console build --kind partner`, with its own
// dependency cache, because the define of the kind differs.
const partnerVite = await consoleApp({ ...consoleKind({ kind: 'partner' }), cacheDir: join(PLAYGROUND, 'apps/console/node_modules/.vite-partner') });

/**
 * Transforms the entry of `dev` and every module that it imports, dynamic imports included, so the
 * first page of a test does not wait for a cold compile of every console page.
 */
async function warm(dev: ViteDevServer, entry: string): Promise<void> {
  const seen = new Set<string>();
  const visit = async (url: string): Promise<void> => {
    if (seen.has(url)) return;
    seen.add(url);
    await dev.transformRequest(url);
    const mod = await dev.moduleGraph.getModuleByUrl(url);
    await Promise.all([...(mod?.importedModules ?? [])].map((m) => visit(m.url)));
  };
  await visit(entry);
}
await Promise.all([warm(vite, '/src/main.tsx'), warm(partnerVite, '/src/main.tsx')]);

/** The host of a request with its port, so the host rule of the console kinds sees the partner host. */
const hostOf = (req: IncomingMessage): string => req.headers.host ?? `127.0.0.1:${port}`;

async function body(req: IncomingMessage): Promise<Uint8Array<ArrayBuffer> | undefined> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return chunks.length === 0 ? undefined : new Uint8Array(Buffer.concat(chunks));
}

/** One answer of the playground API, written to `res`. */
async function api(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const path = req.url ?? '/';
  let answer: Response;
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) if (typeof value === 'string') headers.set(name, value);
  const fixture = fixtureAnswer(booted.app, new Request(`http://127.0.0.1:${port}${path}`, { method: req.method ?? 'GET', headers }));
  if (fixture !== null) {
    answer = await fixture;
  } else if (path === '/__e2e/sign-in' && req.method === 'GET') {
    const { cookie } = await signedIn(booted.app, ['console.enter']);
    answer = Response.json({ token: cookie.slice(cookie.indexOf('=') + 1) }, { headers: { 'set-cookie': `${cookie}; Path=/; Secure; HttpOnly; SameSite=Lax` } });
  } else {
    const sent = req.method === 'GET' || req.method === 'HEAD' ? undefined : await body(req);
    answer = await booted.hono.fetch(new Request(`http://${hostOf(req)}${path}`, { method: req.method ?? 'GET', headers, ...(sent ? { body: sent } : {}) }));
  }
  const out: Record<string, string | string[]> = {};
  answer.headers.forEach((value, name) => {
    if (name !== 'set-cookie') out[name] = value;
  });
  const cookies = answer.headers.getSetCookie();
  if (cookies.length > 0) out['set-cookie'] = cookies;
  res.writeHead(answer.status, out);
  res.end(Buffer.from(await answer.arrayBuffer()));
}

const server = createServer((req, res) => {
  if (API.test(req.url ?? '/')) {
    api(req, res).catch((cause: unknown) => {
      res.writeHead(500, { 'content-type': 'text/plain' });
      res.end(`e2e server: ${cause instanceof Error ? (cause.stack ?? cause.message) : String(cause)}`);
    });
  } else if (hostOf(req).split(':')[0] === PARTNER_HOST) {
    partnerVite.middlewares(req, res);
  } else {
    vite.middlewares(req, res);
  }
});
server.listen(port, '127.0.0.1');

async function stop(): Promise<void> {
  server.close();
  await vite.close();
  await partnerVite.close();
  await booted.app.shutdown();
}
process.once('SIGTERM', () => void stop().then(() => process.exit(0)));
process.once('SIGINT', () => void stop().then(() => process.exit(0)));
