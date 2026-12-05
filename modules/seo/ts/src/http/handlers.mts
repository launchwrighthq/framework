import type { HandlerArgs } from '@launchwrighthq/http';
import { SEO } from '../tokens.mts';

/** `GET /sitemap.xml`. */
export function sitemapIndex({ ctx }: HandlerArgs): Promise<Response> {
  return ctx.get(SEO).sitemapIndex(ctx);
}

/** `GET /sitemap-<segment>.xml` and `/sitemap-<segment>-<page>.xml`. */
export function sitemapFile({ ctx }: HandlerArgs): Promise<Response> {
  return ctx.get(SEO).sitemapFile(ctx, ctx.params['file'] ?? '');
}

/** `GET /robots.txt`. */
export function robotsTxt({ ctx }: HandlerArgs): Promise<Response> {
  return ctx.get(SEO).robots(ctx);
}
