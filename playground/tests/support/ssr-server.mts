// The server half of the hydration checks. A Vite SSR server loads this file, so the Solid pages
// compile with the server build of solid-js while the jsdom test runs the browser build.
// The Solid playground boots through the client boot binding: a bundle folder with the template
// and empty entry files, and an entry module of the page map instead of a built bundle. The web
// documents and the Mini App documents under `/tg/` then take the served path. The React
// playground binds the React pages of this folder as its page renderer.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bindPageRenderers, type ServerEntryModule } from '@launchwrighthq/client/server';
import { createReactServerEntry } from '@launchwrighthq/client/react/server';
import { createSolidServerEntry } from '@launchwrighthq/client/solid/server';
import { fileLoader } from '@launchwrighthq/i18n/server';
import { provider, SERVER_ENTRY_FILE, ssrOutDirs } from '@launchwrighthq/kernel';
import * as root from '../../apps/client/src/root.tsx';
import { playgroundSections } from '../../apps/api/src/main.mts';
import { pages } from './client-pages.mts';
import { type Booted, bootPlayground } from './playground.mts';
import { reactPages } from './react-pages.tsx';

const CLIENT = fileURLToPath(new URL('../../apps/client/', import.meta.url));
const LOCALES = fileURLToPath(new URL('../../locales/', import.meta.url));
const TEMPLATE = readFileSync(join(CLIENT, 'index.html'), 'utf8');
const I18N = { loader: fileLoader(LOCALES), sourceLocale: 'en' };

/** A bundle folder for the binding: the template of each target and an empty entry file, which `loadModule` never reads. */
function bundleRoot(): string {
  const dir = mkdtempSync(join(tmpdir(), 'lw-playground-ssr-'));
  const dirs = ssrOutDirs('client');
  for (const [client, server] of [
    [dirs.client, dirs.server],
    [dirs.miniClient, dirs.miniServer],
  ] as const) {
    mkdirSync(join(dir, client), { recursive: true });
    writeFileSync(join(dir, client, 'index.html'), TEMPLATE);
    mkdirSync(join(dir, server), { recursive: true });
    writeFileSync(join(dir, server, SERVER_ENTRY_FILE), '');
  }
  return dir;
}

/** The server entry of apps/client, as the generated `virtual:lw-server-entry` gives it, with the message catalogs. */
const solidEntry: ServerEntryModule = {
  library: 'solid',
  pages,
  createRenderer: (opts) => createSolidServerEntry({ ...opts, pages, root, i18n: I18N }),
};

const servers = new Map<string, Booted>();
let bundles: string | undefined;

async function bootSolid(): Promise<Booted> {
  bundles ??= bundleRoot();
  const folder = bundles;
  const sections = playgroundSections();
  const client = (sections['client'] ?? {}) as Record<string, unknown>;
  // The Mini App documents leave the Telegram SDK script out: jsdom loads no outside script.
  const binding = provider({
    name: 'test-page-binding',
    requires: ['client'],
    register: () => undefined,
    boot: async (app) => void (await bindPageRenderers(app, { root: folder, loadModule: async () => solidEntry })),
  });
  return bootPlayground({ sections: { ...sections, client: { ...client, ssr: { miniSdk: false } } }, extra: [binding] });
}

async function server(library: 'solid' | 'react'): Promise<Booted> {
  let booted = servers.get(library);
  if (booted === undefined) {
    booted =
      library === 'solid'
        ? await bootSolid()
        : await bootPlayground({ renderer: () => createReactServerEntry({ appName: 'client', ssr: { enabled: true, stream: true }, template: TEMPLATE, base: '/', pages: reactPages }) });
    servers.set(library, booted);
  }
  return booted;
}

/** Boots both servers. A test file calls it in `beforeAll`, so the timers of the apps start before any test. */
export async function boot(): Promise<void> {
  await server('solid');
  await server('react');
}

/** The HTML of `path` from the booted playground with the renderer of `library`. */
export async function renderPage(library: 'solid' | 'react', path: string): Promise<string> {
  const res = await (await server(library)).hono.request(`https://playground.test${path}`);
  if (res.status !== 200) throw new Error(`${path} gave ${res.status}`);
  return res.text();
}

/**
 * A browser call to the Solid playground server: `path` with the method, headers and body of
 * `init`. The answer is plain data, and the test makes a Response of its own environment from it.
 */
export async function request(path: string, init: { method: string; headers: Record<string, string>; body?: string }): Promise<{ status: number; headers: Record<string, string>; body: string }> {
  const res = await (await server('solid')).hono.request(`https://playground.test${path}`, init);
  return { status: res.status, headers: Object.fromEntries(res.headers), body: await res.text() };
}

export async function close(): Promise<void> {
  for (const b of servers.values()) await b.app.shutdown();
  servers.clear();
  if (bundles !== undefined) rmSync(bundles, { recursive: true, force: true });
  bundles = undefined;
}
