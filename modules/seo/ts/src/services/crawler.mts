// Crawler pages. A search engine or a link preview bot can get a page that a
// `CrawlerRenderer` builds, for example a server-built card for a client-side page. This module
// only finds the crawler and calls the renderer; it renders nothing itself.
import { isCrawler as matchesCrawler, type Middleware, type RequestContext, type RouteEntry } from '@launchwrighthq/http';
import { CRAWLER_RENDERER } from '../tokens.mts';

/**
 * Search engines, link preview bots and AI crawlers. `bot` alone matches most of them
 * (`Googlebot`, `bingbot`, `TelegramBot`, `Discordbot`, `Slackbot`, `GPTBot`). The rest have
 * other names.
 */
const CRAWLER =
  /bot\b|bot[-_/;]|crawler|crawling|spider|slurp|preview|facebookexternalhit|facebookcatalog|meta-externalagent|embedly|quora link preview|pinterest|vkshare|whatsapp|outbrain|ia_archiver|mediapartners-google|google-inspectiontool|google-extended|yandex|baidu|sogou|bytespider|chatgpt-user|perplexity|ccbot|anthropic-ai|w3c_validator/i;

/** The CUBOT phone brand contains `bot`. It is removed before the test. */
const CUBOT = /\bcubot\b/gi;

/** True when the user agent belongs to a crawler or a link preview bot. An empty value is not a crawler. */
export function isCrawler(userAgent: string | null | undefined): boolean {
  if (userAgent === null || userAgent === undefined || userAgent === '') return false;
  return matchesCrawler(userAgent.replace(CUBOT, ''), CRAWLER);
}

/**
 * Builds the page that a crawler gets. It returns undefined to let the normal page answer, for
 * example for a route that it does not handle.
 */
export interface CrawlerRenderer {
  render(route: RouteEntry, ctx: RequestContext): Promise<Response | undefined>;
}

export interface CrawlerPagesOptions {
  /** The renderer. The default is the `CRAWLER_RENDERER` binding of the request scope. */
  renderer?: CrawlerRenderer;
  /** The routes to handle. The default is every page route. */
  match?: (route: RouteEntry) => boolean;
}

function addVary(res: Response, value: string): Response {
  const vary = res.headers.get('vary');
  const list = (vary ?? '').split(',').map((v) => v.trim().toLowerCase());
  if (list.includes(value.toLowerCase()) || list.includes('*')) return res;
  const copy = new Response(res.body, { status: res.status, statusText: res.statusText, headers: res.headers });
  copy.headers.set('vary', vary === null || vary.trim() === '' ? value : `${vary}, ${value}`);
  return copy;
}

/**
 * The route hook for crawler pages. On a GET or HEAD of a matched route from a crawler, it calls the
 * renderer and returns its response when there is one. Each response of a matched route gets
 * `Vary: User-Agent`, so a shared cache keeps the crawler page apart. Add it to a group's
 * `middleware`, a route's `middleware` or `HTTP_MIDDLEWARE`.
 */
export function crawlerPages(opts: CrawlerPagesOptions = {}): Middleware {
  const match = opts.match ?? ((route: RouteEntry) => route.kind === 'page');
  return async (ctx, next) => {
    const route = ctx.route;
    if (route === undefined || (ctx.req.method !== 'GET' && ctx.req.method !== 'HEAD') || !match(route)) return next();
    if (isCrawler(ctx.req.headers.get('user-agent'))) {
      const renderer = opts.renderer ?? (ctx.container.has(CRAWLER_RENDERER) ? ctx.get(CRAWLER_RENDERER) : undefined);
      const page = renderer === undefined ? undefined : await renderer.render(route, ctx);
      if (page !== undefined) return addVary(page, 'User-Agent');
    }
    return addVary(await next(), 'User-Agent');
  };
}
