// The head that the seo module adds to each page that the page renderer writes. The renderer
// merges it under the page's own `head()`, so a page tag wins.
import type { PageHead, PageHeadSource, RouteEntry } from '@launchwrighthq/http';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { LinkTag } from './head.mts';
import { metaTags, type PageMeta, routeRobots } from './meta.mts';
import type { MetaTag } from './og.mts';
import type { SeoService } from './seo.mts';

function linkAttrs(tag: LinkTag): Record<string, string> {
  return { rel: tag.rel, ...(tag.hreflang === undefined ? {} : { hreflang: tag.hreflang }), href: tag.href };
}

function metaAttrs(tag: MetaTag): Record<string, string> {
  return 'property' in tag ? { property: tag.property, content: tag.content } : { name: tag.name, content: tag.content };
}

/**
 * The page meta of `route`. A project with no `seo` catalog in its source locale has no title
 * and no description to give, so the page gets only the robots of its route.
 */
async function pageMetaOrRobots(seo: SeoService, route: RouteEntry, locale: string): Promise<PageMeta> {
  try {
    return await seo.pageMeta({ route, locale });
  } catch (err) {
    if (!(err instanceof LaunchwrightError && err.code === 'i18n.namespace.missing')) throw err;
    const robots = routeRobots(route);
    return robots === undefined ? {} : { robots };
  }
}

/**
 * The head of a page route from `seo`: the canonical and hreflang links, the title, description and
 * robots of `pageMeta`, the og:title, og:description, og:url and og:locale tags, and the og:image
 * and Twitter tags of the route with the page data. A request with no matched route gets no tags.
 */
export function seoPageHead(seo: SeoService): PageHeadSource {
  return async ({ ctx, data }) => {
    const route = ctx.route;
    if (route === undefined) return {};
    const locale = ctx.locale;
    const links = seo.headTags({ route, locale, url: ctx.url });
    const canonical = links.find((l) => l.rel === 'canonical')?.href;
    const meta = await pageMetaOrRobots(seo, route, locale);
    const og = await seo.ogTags({ route, locale, data, url: ctx.url });
    // PageHead.description carries the description, so its `name` tag is left out here.
    const tags = metaTags(meta, { ...(canonical === undefined ? {} : { url: canonical }), locale }).filter((t) => !('name' in t && t.name === 'description'));
    const head: PageHead = {
      ...(meta.title === undefined ? {} : { title: meta.title }),
      ...(meta.description === undefined ? {} : { description: meta.description }),
      ...(canonical === undefined ? {} : { canonical }),
      meta: [...tags, ...og].map(metaAttrs),
      // PageHead.canonical carries the canonical link, so `links` holds the alternates only.
      links: links.filter((l) => l.rel !== 'canonical').map(linkAttrs),
    };
    return head;
  };
}
