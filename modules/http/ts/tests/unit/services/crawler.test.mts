import { describe, expect, it } from 'vitest';
import { isCrawler } from '../../../src/index.mts';

describe('isCrawler', () => {
  it('knows the crawlers and the link unfurlers', () => {
    const agents = ['Googlebot/2.1', 'WhatsApp/2.23.20.0 A', 'facebookexternalhit/1.1', 'Claude-User', 'Mozilla/5.0 (X11; Linux x86_64) Firefox/140.0', null];
    expect(agents.map((ua) => isCrawler(ua))).toEqual([true, true, true, true, false, false]);
  });

  it('tests the pattern that the caller passes', () => {
    expect([isCrawler('Yandex/1.0', /yandex/i), isCrawler('Googlebot/2.1', /yandex/i)]).toEqual([true, false]);
  });
});
