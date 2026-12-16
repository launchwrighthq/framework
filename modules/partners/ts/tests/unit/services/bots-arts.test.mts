// The brand art registry: the arts keep the order of the product, and a duplicate or a bad entry is refused.
import { describe, expect, it } from 'vitest';
import { BrandArtRegistry } from '../../../src/services/bots-arts.mts';

const ART = { key: 'night-sky', title: 'Night sky', imageUrl: 'https://cdn.example.com/night-sky.jpg' };

describe('BrandArtRegistry', () => {
  it('lists the arts in the order of registration', () => {
    const arts = new BrandArtRegistry().register(ART).register({ ...ART, key: 'city', title: 'City' });
    expect(arts.list().map((a) => a.key)).toEqual(['night-sky', 'city']);
    expect([arts.has('city'), arts.has('gone')]).toEqual([true, false]);
  });

  it('refuses a second art of one key', () => {
    const arts = new BrandArtRegistry().register(ART);
    expect(() => arts.register(ART)).toThrow(expect.objectContaining({ code: 'partners.brand_art.duplicate' }));
  });

  it('refuses an art without an https image address', () => {
    expect(() => new BrandArtRegistry().register({ ...ART, imageUrl: 'http://cdn.example.com/a.jpg' })).toThrow(expect.objectContaining({ code: 'partners.brand_art.invalid' }));
  });

  it('keeps the automatic card picture and refuses one without https', () => {
    const arts = new BrandArtRegistry().register(ART);
    expect([arts.automatic(), arts.imageUrl(ART.key), arts.imageUrl('gone')]).toEqual([undefined, ART.imageUrl, undefined]);
    expect(arts.setAutomatic('https://cdn.example.com/auto.jpg').automatic()).toBe('https://cdn.example.com/auto.jpg');
    expect(() => arts.setAutomatic('http://cdn.example.com/auto.jpg')).toThrow(expect.objectContaining({ code: 'partners.brand_art.invalid' }));
  });
});
