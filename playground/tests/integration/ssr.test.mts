// Server rendering of the playground client end to end: one `lw build client` into a temp project
// root, then the playground boots on it through the client boot binding, with no renderer of its
// own. Each document comes from the built server bundle, as on a deployed app.
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { Socket } from 'node:net';
import { join } from 'node:path';
import { SESSIONS, USERS } from '@launchwrighthq/auth';
import { budgetPages } from '@launchwrighthq/build';
import { TELEGRAM_SDK_URL, TELEGRAM_THEME_SCRIPT_ID } from '@launchwrighthq/client';
import { DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import { type App, LaunchwrightError, sectionApps, SERVER_ENTRY_FILE } from '@launchwrighthq/kernel';
import { tmpDir } from '@launchwrighthq/testing';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createPlaygroundApp, playgroundSections } from '../../apps/api/src/main.mts';
import { SEEN_COOKIE } from '../../apps/api/src/http/me.mts';
import projectConfig from '../../launchwright.config.ts';
import { bootOnBuild, buildClient, type ClientBuild, linkPlayground } from '../support/client-build.mts';
import { type Booted, lw, request, sizingProvider } from '../support/playground.mts';

let build: ClientBuild;
let booted: Booted;
const failed: App[] = [];

beforeAll(async () => {
  build = await buildClient();
});
beforeAll(async () => {
  booted = await bootOnBuild(build.root);
});
afterEach(async () => {
  vi.restoreAllMocks();
  for (const app of failed.splice(0)) await app.shutdown();
});
afterAll(async () => {
  await booted?.app.shutdown();
  await build?.remove();
});

const get = (path: string, init: RequestInit = {}) => request(booted.hono, path, init);

/** The page payload of a document. */
function payloadOf(html: string): Record<string, unknown> {
  const json = /<script type="application\/json" id="__lw_page"[^>]*>([\s\S]*?)<\/script>/.exec(html)?.[1];
  if (json === undefined) throw new Error(`the document has no page payload: ${html.slice(0, 300)}`);
  return JSON.parse(json) as Record<string, unknown>;
}

/** A session cookie of a new reader named `name`. */
async function readerCookie(app: App, name: string): Promise<string> {
  const user = await app.get(USERS).create(DEFAULT_TENANT_ID, { displayName: name });
  const { token } = await app.get(SESSIONS).create({ tenantId: DEFAULT_TENANT_ID, userId: user.id, method: 'fake', place: {} });
  return `__Host-lw_session=${token}`;
}

describe('lw build client', () => {
  it('writes the client and server bundles of the web app and of its Mini App', () => {
    const outputs = build.report.outputs.map((o) => ({
      target: o.target,
      template: existsSync(join(o.client, 'index.html')),
      server: o.server !== null && existsSync(join(o.server, SERVER_ENTRY_FILE)),
    }));
    expect(outputs).toEqual([
      { target: 'web', template: true, server: true },
      { target: 'mini', template: true, server: true },
    ]);
  });

  it('keeps every page document within the default budget', () => {
    expect(build.report.overBudget).toEqual([]);
  });

  it('reports exactly the pages above a lowered script cap', async () => {
    const web = build.report.outputs.find((o) => o.target === 'web');
    if (web === undefined) throw new Error('the build has no web output');
    const heaviest = Math.max(...web.pages.map((p) => p.measure.scriptBytes));
    // One byte under the heaviest page: at least that page breaks the cap.
    const capKb = (heaviest - 1) / 1024;
    const pageFiles = Object.fromEntries(web.pages.map((p) => [p.page, p.file]));
    const pages = await budgetPages({ dir: web.client, base: '/', pageFiles, budget: { scriptKbBrotli: capKb } });
    const over = pages.filter((p) => p.breaches.length > 0).map((p) => p.page);
    expect(over).toEqual(web.pages.filter((p) => p.measure.scriptBytes > capKb * 1024).map((p) => p.page));
    expect(over.length).toBeGreaterThan(0);
  });
});

describe('server documents of the built client', () => {
  const PUBLIC: Array<[string, string]> = [
    ['/en', 'home'],
    ['/en/discover', 'discover'],
    ['/sign-in', 'auth/sign-in'],
    ['/two-factor', 'auth/two-factor'],
    ['/reader', 'reader'],
  ];

  it('renders every page route on the server, and the client app sets no ssr key', async () => {
    expect(Object.keys(projectConfig.apps.client)).not.toContain('ssr');
    const cookie = await readerCookie(booted.app, 'Grace');
    const signedIn: Array<[string, string]> = [
      ['/profile', 'profile'],
      ['/security', 'auth/security'],
    ];
    const seen: Array<[string, number, unknown, unknown]> = [];
    for (const [path, page] of [...PUBLIC, ...signedIn]) {
      const res = await get(path, signedIn.some(([p]) => p === path) ? { headers: { cookie } } : {});
      const payload = payloadOf(await res.text());
      seen.push([path, res.status, payload['page'], payload['ssr']]);
      expect(page).toBe(payload['page']);
    }
    expect(seen.map(([path, status, , ssr]) => [path, status, ssr])).toEqual([...PUBLIC, ...signedIn].map(([path]) => [path, 200, true]));
  });

  it('leaves the console to the client, with SSR off in its app entry', () => {
    const console = sectionApps(playgroundSections()).find((a) => a.name === 'console');
    expect(console?.ssr).toEqual({ enabled: false, stream: true });
    expect(booted.logs.filter((l) => l.includes('client.ssr.bundle_missing'))).toEqual([]);
  });

  it('keeps the head of the index.html template in each document', async () => {
    for (const [path] of PUBLIC) {
      const html = await (await get(path)).text();
      expect({ path, meta: /<meta name="lw-template" content="playground"\s*\/?>/.test(html) }).toEqual({ path, meta: true });
    }
  });

  it('links every stylesheet of the page before the app markup', async () => {
    const manifest = JSON.parse(await readFile(join(build.root, 'dist/client/client/.vite/manifest.json'), 'utf8')) as Record<string, { css?: string[] }>;
    const pageCss = (manifest['src/pages/home.page.tsx']?.css ?? []).map((f) => `/${f}`);
    expect(pageCss.length).toBeGreaterThan(0);
    const html = await (await get('/en')).text();
    const app = html.indexOf('<div id="app">');
    const links = [...html.matchAll(/<link rel="stylesheet" href="([^"]+)">/g)].map((m) => ({ href: m[1], at: m.index }));
    expect(links.filter((l) => l.at > app)).toEqual([]);
    expect(links.map((l) => l.href)).toEqual(expect.arrayContaining(pageCss));
  });

  it('gives two concurrent readers each their own name and never the other one', async () => {
    const [ada, alan] = [await readerCookie(booted.app, 'Ada Reader'), await readerCookie(booted.app, 'Alan Reader')];
    const [first, second] = await Promise.all([get('/profile', { headers: { cookie: ada } }), get('/profile', { headers: { cookie: alan } })]);
    const [a, b] = [await first.text(), await second.text()];
    expect([a.includes('Ada Reader'), a.includes('Alan Reader'), b.includes('Alan Reader'), b.includes('Ada Reader')]).toEqual([true, false, true, false]);
  });

  it('reads the session through the app in the process and passes its cookie to the document', async () => {
    const cookie = await readerCookie(booted.app, 'Edsger Reader');
    const connect = vi.spyOn(Socket.prototype, 'connect');
    const res = await get('/profile', { headers: { cookie } });
    const html = await res.text();
    expect(html).toContain('Edsger Reader');
    expect(connect).not.toHaveBeenCalled();
    expect(res.headers.getSetCookie().some((c) => c.startsWith(`${SEEN_COOKIE}=1`))).toBe(true);
  });

  it('carries a loader value that closes a script tag as data', async () => {
    const evil = '</script><script>alert(1)</script>';
    const html = await (await get(`/en/discover?q=${encodeURIComponent(evil)}`)).text();
    expect(html).not.toContain(evil);
    expect((payloadOf(html)['data'] as { q: string }).q).toBe(evil);
  });

  it('writes the seo head of the page, and the title of the page head wins', async () => {
    const html = await (await get('/en')).text();
    expect(html).toMatch(/<link rel="canonical" href="https:\/\/playground\.test\/en">/);
    expect(html).toMatch(/<link rel="alternate" hreflang="ru" href="https:\/\/playground\.test\/ru">/);
    expect(html).toMatch(/<meta property="og:url" content="https:\/\/playground\.test\/en">/);
    expect(html).toMatch(/<meta property="og:locale" content="en">/);
    expect(html).toMatch(/<meta name="description" content="The public home page of the playground\.">/);
    expect([...html.matchAll(/<title>([^<]*)<\/title>/g)].map((m) => m[1])).toEqual(['Playground (en)']);
  });

  it('renders a Mini App document under /tg/ with the Telegram scripts first in the head', async () => {
    const res = await get('/tg/reader');
    const html = await res.text();
    expect(res.status).toBe(200);
    const head = html.slice(html.indexOf('<head>'), html.indexOf('<meta'));
    const theme = `<script id="${TELEGRAM_THEME_SCRIPT_ID}">`;
    // The build minifies the template's theme script, and the server adds no second copy.
    expect([html.split(TELEGRAM_SDK_URL).length, html.split(`id="${TELEGRAM_THEME_SCRIPT_ID}"`).length]).toEqual([2, 2]);
    expect([head.indexOf(TELEGRAM_SDK_URL) > 0, head.indexOf(theme) > head.indexOf(TELEGRAM_SDK_URL)]).toEqual([true, true]);
    const payload = payloadOf(html);
    expect([payload['page'], payload['base'], payload['mini'], payload['ssr']]).toEqual(['reader', '/tg/', true, true]);
    expect(html).toContain('data-lw-session-gate="pending"');
  });

  it('copies Partytown to the web client output only, because only the web surface uses the worker', () => {
    const dirs = Object.fromEntries(build.report.outputs.map((o) => [o.target, existsSync(join(o.client, '~partytown', 'partytown.js'))]));
    expect(dirs).toEqual({ web: true, mini: false });
  });

  it('serves the Partytown files with no-cache, so its service worker changes with a deploy', async () => {
    const res = await get('/~partytown/partytown.js');
    expect([res.status, res.headers.get('cache-control')]).toEqual([200, 'no-cache']);
  });

  it('puts the GA4 tags of the surface in the page payload without their API secrets', async () => {
    const ga4Of = async (path: string) => {
      const html = await (await get(path)).text();
      expect(html).not.toContain('playground-test-ga4');
      const settings = payloadOf(html)['settings'] as { parts: { ga4: { mode: string; surfaces: Record<string, { loader: string; tags: Array<{ measurementId: string }> }> } } };
      return settings.parts.ga4;
    };
    const { tags } = projectConfig.modules.analytics.ga4;
    const web = await ga4Of('/en');
    expect([web.mode, web.surfaces['web']?.loader, web.surfaces['web']?.tags.map((t) => t.measurementId)]).toEqual(['hybrid', 'worker', [tags.web.measurementId]]);
    const mini = await ga4Of('/tg/reader');
    expect([mini.surfaces['mini']?.loader, mini.surfaces['mini']?.tags.map((t) => t.measurementId)]).toEqual(['main', [tags.mini.measurementId]]);
  });
});

describe('the client boot binding', () => {
  it('stops the boot with client.ssr.bundle_missing and the bundle path when no build is there', async () => {
    const empty = join(await tmpDir(), 'project');
    await linkPlayground(empty);
    const sections = playgroundSections();
    const client = (sections['client'] ?? {}) as Record<string, unknown>;
    const app = await createPlaygroundApp({ sections: { ...sections, client: { ...client, ssr: { missingBundle: 'fail' } } }, extra: [sizingProvider] });
    failed.push(app);
    const cwd = process.cwd();
    process.chdir(empty);
    const failure = await app
      .boot()
      .then(
        () => null,
        (err: unknown) => err,
      )
      .finally(() => process.chdir(cwd));
    // The kernel wraps the error of a provider boot in `kernel.boot`, with the error as its cause.
    expect(failure).toBeInstanceOf(LaunchwrightError);
    expect((failure as LaunchwrightError).cause).toMatchObject({ code: 'client.ssr.bundle_missing', message: expect.stringContaining(join(empty, 'dist/client/server', SERVER_ENTRY_FILE)) });
  });
});

describe('lw check', () => {
  it('reports no ssr rule finding in the playground', () => {
    const run = lw(['check']);
    const findings = `${run.stdout}\n${run.stderr}`.split('\n').filter((l) => /ssr\.(module-state|browser-global)/.test(l) && !l.includes(' allowed: '));
    expect({ findings, status: run.status }).toEqual({ findings: [], status: 0 });
  });
});
