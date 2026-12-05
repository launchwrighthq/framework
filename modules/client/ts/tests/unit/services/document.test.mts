import { describe, expect, it } from 'vitest';
import { headHtml, mergeHead } from '../../../src/services/document.mts';

describe('mergeHead', () => {
  it('lets a tag of the upper head replace the lower tag of the same key', () => {
    const merged = mergeHead(
      { title: 'Site', description: 'Site desc', canonical: 'https://x.test/a', meta: [{ property: 'og:type', content: 'website' }], links: [{ rel: 'alternate', hreflang: 'de', href: '/de/a' }] },
      { title: 'Page', meta: [{ property: 'og:type', content: 'article' }], links: [{ rel: 'alternate', hreflang: 'de', href: '/de/page' }] },
    );
    expect(headHtml(merged)).toBe(
      [
        '<title>Page</title>',
        '<meta name="description" content="Site desc">',
        '<meta property="og:description" content="Site desc">',
        '<meta property="og:url" content="https://x.test/a">',
        '<meta property="og:title" content="Page">',
        '<meta property="og:type" content="article">',
        '<link rel="canonical" href="https://x.test/a">',
        '<link rel="alternate" hreflang="de" href="/de/page">',
      ].join(''),
    );
  });

  it('keeps the JSON-LD objects of both heads', () => {
    expect(mergeHead({ jsonLd: [{ '@type': 'WebSite' }] }, { jsonLd: [{ '@type': 'Article' }] }).jsonLd).toEqual([{ '@type': 'WebSite' }, { '@type': 'Article' }]);
  });
});

describe('headHtml', () => {
  it('writes each JSON-LD object as escaped data with the nonce', () => {
    expect(headHtml({ jsonLd: [{ name: '</script>' }] }, 'n1')).toBe('<script type="application/ld+json" nonce="n1">{"name":"\\u003c/script\\u003e"}</script>');
  });
});
