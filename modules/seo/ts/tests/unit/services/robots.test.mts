import { describe, expect, it } from 'vitest';
import { renderRobots, SEO_TENANT } from '../../../src/index.mts';
import { bootSeo, honoOf } from '../../support/app.mts';

describe('GET /robots.txt', () => {
  it('allows all by default and lists the sitemap index', async () => {
    const res = await honoOf(await bootSeo()).request('https://site.test/robots.txt');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    expect(res.headers.get('cache-control')).toBe('public, max-age=3600');
    expect(await res.text()).toBe('User-agent: *\nDisallow:\n\nSitemap: https://site.test/sitemap.xml\n');
  });

  it('writes the rules of config seo.robots', async () => {
    const app = await bootSeo({
      baseUrl: 'https://www.site.test',
      robots: {
        rules: [
          { userAgent: '*', allow: ['/'], disallow: ['/api/', '/*/account'] },
          { userAgent: ['GPTBot', 'CCBot'], disallow: ['/'], crawlDelay: 10 },
        ],
        extra: ['Host: www.site.test'],
        cache: 'public, max-age=600',
      },
    });
    const res = await honoOf(app).request('http://internal/robots.txt');
    expect(res.headers.get('cache-control')).toBe('public, max-age=600');
    expect(await res.text()).toBe(
      [
        'User-agent: *',
        'Allow: /',
        'Disallow: /api/',
        'Disallow: /*/account',
        '',
        'User-agent: GPTBot',
        'User-agent: CCBot',
        'Disallow: /',
        'Crawl-delay: 10',
        '',
        'Host: www.site.test',
        'Sitemap: https://www.site.test/sitemap.xml',
        '',
      ].join('\n'),
    );
  });

  it('takes the policy and the origin of the tenant hook, and still lists the sitemap index', async () => {
    const app = await bootSeo();
    app.instance(SEO_TENANT, async (ctx) =>
      ctx.url.hostname === 'staging.test' ? { origin: 'https://staging.example', robots: { rules: [{ userAgent: '*', disallow: ['/'] }] } } : undefined,
    );
    const hono = honoOf(app);
    expect(await (await hono.request('http://staging.test/robots.txt')).text()).toBe(
      'User-agent: *\nDisallow: /\n\nSitemap: https://staging.example/sitemap.xml\n',
    );
    expect(await (await hono.request('http://live.test/robots.txt')).text()).toContain('Sitemap: http://live.test/sitemap.xml');
  });

  it('answers 500 when the tenant hook gives a bad origin or a line break', async () => {
    const app = await bootSeo();
    app.instance(SEO_TENANT, (ctx) =>
      ctx.url.pathname === '/robots.txt' && ctx.url.hostname === 'a.test'
        ? { origin: 'https://a.example/path' }
        : { robots: { rules: [{ userAgent: '*\nDisallow: /' }] } },
    );
    const hono = honoOf(app);
    expect((await hono.request('http://a.test/robots.txt')).status).toBe(500);
    expect((await hono.request('http://b.test/robots.txt')).status).toBe(500);
  });
});

describe('renderRobots', () => {
  it('refuses a value with a line break', () => {
    expect(() => renderRobots({ rules: [{ userAgent: '*', disallow: ['/a\nSitemap: https://evil.test/x.xml'] }] }, [])).toThrow(
      expect.objectContaining({ code: 'seo.robots.invalid' }),
    );
  });
});
