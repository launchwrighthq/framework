import { buildHonoApp, HTTP_SIZING, routes, type RouteTable } from '@launchwrighthq/http';
import { FIXED_SIZING } from '@launchwrighthq/http/testing';
import { i18nProvider } from '@launchwrighthq/i18n/server';
import { type App, createApp, jsonLogger } from '@launchwrighthq/kernel';
import { SEO_ROUTE_TABLES, seoProvider, seoRoutes } from '../../src/index.mts';

export const quiet = jsonLogger({ write: () => undefined });

/** Four locales: `zh-CN` and `zh-TW` share a base, so their segments are full tags. */
export const LOCALES = ['en-US', 'ru-RU', 'zh-CN', 'zh-TW'];

/** The page routes of a project: a prefixed public group, a page with a parameter, private and plain pages. */
export const projectTable: RouteTable = routes((r) => {
  r.group({ name: 'public', locales: 'prefix', ssr: true }, (g) => {
    g.page('/', 'home', { id: 'home' });
    g.page('/discover', 'discover', { id: 'discover' });
    g.page('/articles/:slug', 'article', { id: 'article' });
    g.page('/drafts', 'drafts', { id: 'drafts', permission: 'drafts.read' });
    g.pages([{ path: '/hidden', page: 'hidden', sitemap: false }, { path: '/news', page: 'news', lastmod: '2026-10-01' }]);
  });
  r.group({ name: 'account', locales: 'none', auth: 'session' }, (g) => g.page('/profile', 'profile'));
  r.group({ name: 'legal', locales: 'none' }, (g) => g.page('/terms', 'terms', { id: 'terms' }));
  r.get('/api/ping', () => 'pong');
});

/** A booted app with i18n and seo, with the project table bound for the sitemaps. */
export async function bootSeo(seo: Record<string, unknown> = {}, locales: string[] = LOCALES): Promise<App> {
  const app = createApp({ providers: [i18nProvider, seoProvider], config: { i18n: { locales }, seo }, logger: quiet });
  await app.boot();
  app.instance(SEO_ROUTE_TABLES, [projectTable]);
  return app;
}

/**
 * The Hono app with the seo routes, on `FIXED_SIZING`. The project pages are not mounted, as no
 * page renderer is bound.
 */
export function honoOf(app: App, tables: RouteTable[] = [seoRoutes]): ReturnType<typeof buildHonoApp> {
  if (!app.has(HTTP_SIZING)) app.instance(HTTP_SIZING, FIXED_SIZING);
  return buildHonoApp(app, tables);
}
