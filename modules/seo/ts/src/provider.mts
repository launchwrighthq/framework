import { PAGE_HEAD } from '@launchwrighthq/http';
import { LOCALE_RESOLVER, MESSAGES } from '@launchwrighthq/i18n';
import { type App, CONFIG, optionalPeer, provider, type Token } from '@launchwrighthq/kernel';
import { type SeoConfig, seoConfig } from './config.mts';
import { createOgRegistry, type OgImageSource } from './services/og.mts';
import { seoPageHead } from './services/page-head.mts';
import { createSeoService } from './services/seo.mts';
import { createSitemapRegistry } from './services/sitemap.mts';
import { SEO, SEO_OG, SEO_OG_IMAGES, SEO_ROUTE_TABLES, SEO_TENANT, SITEMAPS } from './tokens.mts';

type RendererPeer = { RENDERER: Token<OgImageSource> };
/** A variable specifier: `renderer` is not a dependency of `seo`, and a bundle does not pull it. */
const RENDERER_PACKAGE = '@launchwrighthq/renderer';

/**
 * When the `renderer` module is installed and its provider bound RENDERER, binds SEO_OG_IMAGES to
 * it. A binding that the project or a provider made first stays. `renderer` is an optional peer.
 */
async function bindOgImages(app: App): Promise<void> {
  if (app.has(SEO_OG_IMAGES)) return;
  const renderer = await optionalPeer<RendererPeer>(RENDERER_PACKAGE, () => import(/* @vite-ignore */ RENDERER_PACKAGE) as Promise<RendererPeer>);
  if (renderer === undefined || !app.has(renderer.RENDERER)) return;
  app.singleton(SEO_OG_IMAGES, (c) => c.get(renderer.RENDERER));
}

/**
 * Binds SEO, SITEMAPS, SEO_OG and an empty SEO_ROUTE_TABLES. The locales and the segment rule come from
 * the `i18n` resolver. A project binds SEO_ROUTE_TABLES to its route tables, and the `tenancy`
 * module or the project can bind SEO_TENANT and CRAWLER_RENDERER. Boot binds SEO_OG_IMAGES to
 * RENDERER when the `renderer` provider runs, and PAGE_HEAD to `seoPageHead` when the project
 * bound no PAGE_HEAD.
 */
export const seoProvider = provider({
  name: 'seo',
  requires: ['kernel', 'i18n'],
  config: { section: 'seo', schema: seoConfig },
  register(app) {
    app.singleton(SITEMAPS, () => createSitemapRegistry());
    app.instance(SEO_ROUTE_TABLES, []);
    app.singleton(SEO_OG, () => createOgRegistry());
    app.singleton(SEO, (c) =>
      createSeoService({
        config: c.get(CONFIG).section<SeoConfig>('seo'),
        locales: c.get(LOCALE_RESOLVER),
        tables: () => c.get(SEO_ROUTE_TABLES),
        sitemaps: c.get(SITEMAPS),
        tenant: () => (c.has(SEO_TENANT) ? c.get(SEO_TENANT) : undefined),
        og: c.get(SEO_OG),
        ogSource: () => (c.has(SEO_OG_IMAGES) ? c.get(SEO_OG_IMAGES) : undefined),
        messages: () => (c.has(MESSAGES) ? c.get(MESSAGES) : undefined),
      }),
    );
  },
  async boot(app) {
    app.get(SEO);
    await bindOgImages(app);
    if (!app.has(PAGE_HEAD)) app.singleton(PAGE_HEAD, (c) => seoPageHead(c.get(SEO)));
  },
});
