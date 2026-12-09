// Builds a booted app with the http and client providers, a page renderer as PAGE_RENDERER, and
// the Hono app of a small route table. The node tests call it directly; the Solid hydration test
// loads it through a Vite SSR server, so the Solid server build renders the pages.
import { buildHonoApp, httpProvider, PAGE_RENDERER, type PageRenderer, routes } from '@launchwrighthq/http';
import { fixedSizingProvider } from '@launchwrighthq/http/testing';
import { type App, createApp, jsonLogger, type Provider, type Stamp } from '@launchwrighthq/kernel';
import { clientProvider } from '../../src/services/server.mts';

/** The stamp of a test app: config section `stamp`, as the project loader fills it. */
export const TEST_STAMP: Stamp = { version: '1.4.0', release: '1842-a1b2c3d', commit: null, builtAt: '2026-11-15T10:00:00.000Z' };

export interface Logged {
  lines: Array<Record<string, unknown>>;
}

/** The route table: a `public` group with SSR, and a `mini` group without. */
export const table = routes((r) => {
  r.group({ name: 'public', ssr: true }, (g) => {
    for (const page of ['home', 'text', 'structure', 'echo', 'moved', 'missing', 'refused', 'broken', 'ghost']) g.page(page === 'home' ? '/' : `/${page}`, page);
  });
  r.group({ name: 'mini', prefix: '/mini' }, (g) => {
    g.page('/', 'home');
  });
});

export async function serve(renderer: (app: App) => PageRenderer, config: Record<string, unknown> = {}, providers: Provider[] = []): Promise<{ app: App; hono: ReturnType<typeof buildHonoApp>; log: Logged }> {
  const log: Logged = { lines: [] };
  const app = createApp({
    providers: [httpProvider, fixedSizingProvider, clientProvider, ...providers],
    config,
    logger: jsonLogger({ write: (line: string) => log.lines.push(JSON.parse(line) as Record<string, unknown>) }),
  });
  app.instance(PAGE_RENDERER, renderer(app));
  await app.boot();
  return { app, hono: buildHonoApp(app, [table]), log };
}
