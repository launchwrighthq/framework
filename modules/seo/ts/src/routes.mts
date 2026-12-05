import { moduleRoutes, type ModuleRouteTable } from '@launchwrighthq/http';
import { robotsTxt, sitemapFile, sitemapIndex } from './http/handlers.mts';

/**
 * The routes of the `seo` module. Pass the table to `buildHonoApp` with the project
 * tables. `applyRouteConfig` can turn off a route by id. The handlers read `SEO` from the request
 * scope, so the app needs `seoProvider`.
 */
export const seoRoutes: ModuleRouteTable = moduleRoutes('seo', (r) => {
  r.group({ name: 'seo', locales: 'none', csrf: false }, (g) => {
    g.get('/robots.txt', robotsTxt, { id: 'robots' });
    g.get('/sitemap.xml', sitemapIndex, { id: 'sitemap.index' });
    g.get('/:file{sitemap-[a-z0-9-]+\\.xml}', sitemapFile, { id: 'sitemap.file' });
  });
});

export default seoRoutes;
