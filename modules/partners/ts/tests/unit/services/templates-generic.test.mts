// The generic template draws its blocks from a page document and the asset source of the item.
import { describe, expect, it } from 'vitest';
import { genericFromBuild, genericPage, genericTemplate } from '../../../src/services/templates-generic.mts';
import { pageLocale, templateTakes } from '../../../src/services/templates.mts';
import { PODCAST_ASSETS, samplePage } from '../../support/landings.mts';

const CDN = 'https://files.example.com/';
const page = genericPage.parse(samplePage());
const assets = PODCAST_ASSETS.p1 as NonNullable<(typeof PODCAST_ASSETS)['p1']>;
const render = (over: Partial<Parameters<typeof genericTemplate.render>[0]> = {}) =>
  genericTemplate.render({ page, variant: 'a', locale: 'en', assets, offer: true, fileUrl: (k) => `${CDN}${k}`, ...over });

describe('genericTemplate.render', () => {
  it('draws hero, offer, proof, questions and closing in order', () => {
    expect(render().map((b) => b.kind)).toEqual(['hero', 'offer', 'proof', 'faq', 'closing']);
  });

  it('takes the hero cut of the variant and the title of the asset source', () => {
    expect(render()[0]).toEqual({
      kind: 'hero',
      title: 'Night Shift',
      hook: ['Hook a', 'Listen tonight'],
      description: assets.description,
      image: `${CDN}landings/p1/a/hero.jpg`,
      clip: `${CDN}landings/p1/a/hero.mp4`,
    });
  });

  it('fills a beat without a cut from the images of the asset source', () => {
    const proof = render().find((b) => b.kind === 'proof') as unknown as { items: Array<{ image: string | null }>; facts: Record<string, string> };
    expect(proof.items.map((i) => i.image)).toEqual([`${CDN}landings/p1/a/beat-1.jpg`, assets.images[2]?.url]);
    expect(proof.facts).toEqual(assets.texts);
  });

  it('uses the cut and the words of the locale of the page', () => {
    const blocks = render({ locale: 'de' });
    expect(blocks[0]).toMatchObject({ hook: ['Haken a', 'Heute Nacht hören'], image: `${CDN}landings/p1/a/de/hero.jpg`, clip: assets.clips[0]?.url });
    expect(blocks.map((b) => b.kind)).toEqual(['hero', 'offer', 'proof', 'closing']);
  });

  it('leaves the offer slot out when the link gives no offer', () => {
    expect(render({ offer: false }).map((b) => b.kind)).not.toContain('offer');
  });

  it('closes with the title and the description of the item when the words have no closing', () => {
    expect(render().at(-1)).toEqual({ kind: 'closing', title: 'Night Shift', line: assets.description, image: `${CDN}landings/p1/a/hero.jpg` });
  });
});

describe('genericPage', () => {
  it('refuses two variants of one id and a variant without words', () => {
    const twice = samplePage(['a', 'a']);
    expect(genericPage.safeParse(twice).success).toBe(false);
    const bare = samplePage(['a']) as { variants: Array<{ words: unknown }> };
    (bare.variants[0] as { words: unknown }).words = {};
    expect(genericPage.safeParse(bare).success).toBe(false);
  });
});

describe('genericFromBuild', () => {
  it('turns the hero and the beat moments of a build into each variant', () => {
    const files = (tag: string) => ({ '': { still: `${tag}.jpg`, loop: `${tag}.mp4` } });
    const built = genericFromBuild({
      beats: [],
      moments: [
        { id: 'm2', part: 1, at: 20, beat: 2, reason: 'r', role: 'beat', files: files('two') },
        { id: 'm0', part: 1, at: 5, beat: null, reason: 'r', role: 'hero', files: files('hero') },
        { id: 'm1', part: 1, at: 10, beat: 1, reason: 'r', role: 'beat', files: files('one') },
      ],
      variants: [{ id: 'a', media: 'still', words: { en: { hook: ['One', 'Two'], beats: [{ title: 'T', line: 'L' }] } } }],
    });
    expect(built.variants[0]).toMatchObject({ id: 'a', media: 'still', hero: files('hero'), beats: [files('one'), files('two')] });
  });
});

describe('pageLocale', () => {
  it('picks the wanted locale, then its language, then the first one held', () => {
    expect(pageLocale(['en', 'de'], ['de-DE', 'en'])).toBe('de');
    expect(pageLocale(['en', 'pt-BR'], ['pt'])).toBe('pt-BR');
    expect(pageLocale(['en', 'de'], ['fr'])).toBe('en');
  });
});

describe('templateTakes', () => {
  it('needs the mark of the gate on the item', () => {
    const gated = { ...genericTemplate, gate: 'adult' };
    expect(templateTakes(gated, 'podcast', assets)).toBe(false);
    expect(templateTakes(gated, 'podcast', PODCAST_ASSETS.p2 as typeof assets)).toBe(true);
  });
});
