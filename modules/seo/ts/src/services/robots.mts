import { LaunchwrightError } from '@launchwrighthq/kernel';
import { type RobotsPolicy, robotsPolicySchema } from '../config.mts';

/**
 * The text of robots.txt: one group per rule, the extra lines, then one `Sitemap` line per URL in
 * `sitemaps`. A rule with no `Allow` and no `Disallow` gets an empty `Disallow`, which allows all.
 */
export function renderRobots(policy: RobotsPolicy, sitemaps: readonly string[]): string {
  const parsed = robotsPolicySchema.safeParse(policy);
  if (!parsed.success) {
    throw new LaunchwrightError('seo.robots.invalid', `The robots policy is not valid: ${parsed.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`, {
      cause: parsed.error,
    });
  }
  const groups = parsed.data.rules.map((rule) => {
    const lines = (typeof rule.userAgent === 'string' ? [rule.userAgent] : rule.userAgent).map((ua) => `User-agent: ${ua}`);
    for (const path of rule.allow) lines.push(`Allow: ${path}`);
    for (const path of rule.disallow) lines.push(`Disallow: ${path}`);
    if (rule.allow.length === 0 && rule.disallow.length === 0) lines.push('Disallow:');
    if (rule.crawlDelay !== undefined) lines.push(`Crawl-delay: ${rule.crawlDelay}`);
    return lines.join('\n');
  });
  const tail = [...parsed.data.extra, ...sitemaps.map((url) => `Sitemap: ${url}`)];
  return `${[...groups, ...(tail.length > 0 ? [tail.join('\n')] : [])].join('\n\n')}\n`;
}
