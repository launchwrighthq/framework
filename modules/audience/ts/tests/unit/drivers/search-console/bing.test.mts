import { recordedFetch } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { BingSearchConsole, bingDay, bingSiteUrl } from '../../../../src/index.mts';
import { WINDOW } from '../../../support/search-console.mts';

describe('BingSearchConsole', () => {
  it('keeps only the weekly buckets inside the window', async () => {
    const bing = new BingSearchConsole({}, { fetch: recordedFetch('fixtures/http/bing/contract.json') });
    const rows = await bing.read('queries', { address: 'sc-domain:example.com', credential: 'sekret0123456789abcdef0123456789' }, WINDOW);
    // The recording also holds the weekly buckets of the two weeks before the window.
    expect(rows).toEqual([
      { day: '2026-12-09', key: 'launchwright', clicks: 4, impressions: 77, position: 3.6 },
      { day: '2026-12-09', key: 'launchwright docs', clicks: 1, impressions: 19, position: 6.1 },
    ]);
  });
});

describe('bingDay', () => {
  it('reads the UTC day of a stamp with and without an offset', () => {
    expect([bingDay('/Date(1796774400000)/'), bingDay('/Date(1796803200000-0800)/'), bingDay('2026-12-09')]).toEqual(['2026-12-09', '2026-12-09', null]);
  });
});

describe('bingSiteUrl', () => {
  it('turns a domain property into the site URL that Bing verifies', () => {
    expect([bingSiteUrl('sc-domain:example.com'), bingSiteUrl('https://example.com/blog/')]).toEqual(['https://example.com/', 'https://example.com/blog/']);
  });
});
