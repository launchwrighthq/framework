// `robots.txt` per tenant: the host of the request picks the rules.

/** The rules of one tenant. `none` disallows every path. */
export type RobotsRules =
  | 'none'
  | {
      allow?: string[];
      disallow?: string[];
      /** The sitemap URL, or a path on the request origin. Default `/sitemap.xml`; `false` adds none. */
      sitemap?: string | false;
    };

export interface RobotsOptions {
  /** Rules by request host, for example `{ 'admin.example.com': 'none' }`. */
  hosts?: Record<string, RobotsRules>;
  /** The rules of a host that `hosts` does not name. */
  default: RobotsRules;
}

/** The `robots.txt` text for a request URL. */
export function robotsTxt(opts: RobotsOptions, url: URL): string {
  const rules = opts.hosts?.[url.hostname.toLowerCase()] ?? opts.default;
  if (rules === 'none') return 'User-agent: *\nDisallow: /\n';
  const lines = ['User-agent: *'];
  for (const p of rules.allow ?? ['/']) lines.push(`Allow: ${p}`);
  for (const p of rules.disallow ?? []) lines.push(`Disallow: ${p}`);
  const sitemap = rules.sitemap ?? '/sitemap.xml';
  if (sitemap !== false) lines.push('', `Sitemap: ${sitemap.startsWith('/') ? `${url.origin}${sitemap}` : sitemap}`);
  return `${lines.join('\n')}\n`;
}
