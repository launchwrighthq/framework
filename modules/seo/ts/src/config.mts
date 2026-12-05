import { z } from '@launchwrighthq/kernel';

/** A robots.txt value. A line break in it would add a line, so it is refused. */
const robotsValue = z.string().regex(/^[^\r\n]*$/, 'must not hold a line break');

/** One `User-agent` group of robots.txt. */
export const robotsRuleSchema = z.strictObject({
  userAgent: z.union([robotsValue.min(1), z.array(robotsValue.min(1)).min(1)]),
  allow: z.array(robotsValue).default([]),
  disallow: z.array(robotsValue).default([]),
  crawlDelay: z.number().positive().optional(),
});
export type RobotsRule = z.input<typeof robotsRuleSchema>;

/** The robots.txt of a site: the groups, then extra lines. The `Sitemap` line is always added. */
export const robotsPolicySchema = z.strictObject({
  rules: z.array(robotsRuleSchema).prefault([{ userAgent: '*' }]),
  extra: z.array(robotsValue).default([]),
});
export type RobotsPolicy = z.input<typeof robotsPolicySchema>;

/**
 * Config section `seo`. Every key has a default. `baseUrl` is the public origin of the site; without
 * it, the origin of the request (or of the tenant hook) is used.
 */
export const seoConfig = z.strictObject({
  baseUrl: z
    .string()
    .url()
    .refine((v) => {
      const u = new URL(v);
      return (u.protocol === 'https:' || u.protocol === 'http:') && u.pathname === '/' && u.search === '' && u.hash === '' && !v.endsWith('/');
    }, 'must be an http or https origin without a path or a trailing slash, for example https://example.com')
    .optional(),
  sitemap: z
    .strictObject({
      /** The most URLs in one sitemap file. The sitemap protocol allows 50,000. */
      maxUrls: z.number().int().min(1).max(50_000).default(50_000),
      /** The `Cache-Control` of the sitemap index and the sitemap files. */
      cache: z.string().min(1).default('public, max-age=3600'),
      /** Route ids or route paths to leave out of the sitemaps. */
      exclude: z.array(z.string().min(1)).default([]),
    })
    .prefault({}),
  robots: robotsPolicySchema
    .extend({
      /** The `Cache-Control` of robots.txt. */
      cache: z.string().min(1).default('public, max-age=3600'),
    })
    .prefault({}),
});
export type SeoConfig = z.infer<typeof seoConfig>;
