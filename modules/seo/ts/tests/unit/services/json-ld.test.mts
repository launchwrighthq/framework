import { describe, expect, it } from 'vitest';
import { article, breadcrumb, jsonLdJson, jsonLdScript, organization, product, softwareApplication, website } from '../../../src/index.mts';

describe('JSON-LD helpers', () => {
  it('builds an organization and a website that points to it, without undefined keys', () => {
    const org = organization({ id: 'https://x.test/#org', name: 'X', url: 'https://x.test/', logo: 'https://x.test/logo.png' });
    expect(org).toEqual({ '@context': 'https://schema.org', '@type': 'Organization', '@id': 'https://x.test/#org', name: 'X', url: 'https://x.test/', logo: 'https://x.test/logo.png' });
    const site = website({ name: 'X', url: 'https://x.test/', publisherId: 'https://x.test/#org', searchUrl: 'https://x.test/search?q={search_term_string}' });
    expect(site).toMatchObject({
      '@type': 'WebSite',
      publisher: { '@id': 'https://x.test/#org' },
      potentialAction: { '@type': 'SearchAction', target: { urlTemplate: 'https://x.test/search?q={search_term_string}' }, 'query-input': 'required name=search_term_string' },
    });
    expect('description' in site).toBe(false);
  });

  it('numbers breadcrumb items from 1', () => {
    expect(breadcrumb([{ name: 'Home', url: 'https://x.test/' }, { name: 'Articles' }]).itemListElement).toEqual([
      { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://x.test/' },
      { '@type': 'ListItem', position: 2, name: 'Articles' },
    ]);
  });

  it('builds a product and a software application with offers and a rating', () => {
    const p = product({ name: 'Plan', brand: 'X', offers: { price: 9.5, priceCurrency: 'EUR', availability: 'InStock' }, aggregateRating: { ratingValue: 4.6, ratingCount: 120 } });
    expect(p).toMatchObject({
      '@type': 'Product',
      brand: { '@type': 'Brand', name: 'X' },
      offers: { '@type': 'Offer', price: '9.5', priceCurrency: 'EUR', availability: 'https://schema.org/InStock' },
      aggregateRating: { '@type': 'AggregateRating', ratingValue: 4.6, ratingCount: 120 },
    });
    const app = softwareApplication({
      name: 'X',
      applicationCategory: 'BusinessApplication',
      operatingSystem: 'Web',
      offers: [
        { name: 'Free', price: '0', priceCurrency: 'USD' },
        { name: 'Pro', price: '20', priceCurrency: 'USD' },
      ],
    });
    expect(app.offers).toEqual([
      { '@type': 'Offer', name: 'Free', price: '0', priceCurrency: 'USD' },
      { '@type': 'Offer', name: 'Pro', price: '20', priceCurrency: 'USD' },
    ]);
  });

  it('builds an article with authors and a publisher', () => {
    const a = article({
      headline: 'News',
      datePublished: '2026-11-11',
      url: 'https://x.test/a',
      author: ['Ann', { name: 'Bob', url: 'https://x.test/bob' }],
      publisher: 'X',
      type: 'BlogPosting',
    });
    expect(a).toMatchObject({
      '@type': 'BlogPosting',
      mainEntityOfPage: 'https://x.test/a',
      author: [
        { '@type': 'Person', name: 'Ann' },
        { '@type': 'Person', name: 'Bob', url: 'https://x.test/bob' },
      ],
      publisher: { '@type': 'Organization', name: 'X' },
    });
  });
});

describe('jsonLdScript', () => {
  it('escapes </script>, <!--, & and the line separators', () => {
    const html = jsonLdScript(organization({ name: '</script><script>alert(1)</script><!-- a&b \u2028\u2029', url: 'https://x.test/' }));
    expect(html.startsWith('<script type="application/ld+json">')).toBe(true);
    expect(html.endsWith('</script>')).toBe(true);
    const body = html.slice('<script type="application/ld+json">'.length, -'</script>'.length);
    expect(body).not.toMatch(/[<>&\u2028\u2029]/);
    expect(body).toContain('\\u003c/script\\u003e');
    expect((JSON.parse(body) as { name: string }).name).toBe('</script><script>alert(1)</script><!-- a&b \u2028\u2029');
  });

  it('puts several nodes into one @graph with one @context', () => {
    const json = JSON.parse(jsonLdJson([organization({ name: 'X', url: 'https://x.test/' }), website({ name: 'X', url: 'https://x.test/' })])) as Record<string, unknown>;
    expect(json['@context']).toBe('https://schema.org');
    expect(json['@graph']).toEqual([
      { '@type': 'Organization', name: 'X', url: 'https://x.test/' },
      { '@type': 'WebSite', name: 'X', url: 'https://x.test/' },
    ]);
  });
});
