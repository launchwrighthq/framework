import { recordedFetch } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { YandexSearchConsole } from '../../../../src/index.mts';

describe('YandexSearchConsole', () => {
  it('pages the popular queries of a day by offset until count is reached', async () => {
    const fetch = recordedFetch('fixtures/http/yandex/paged.json');
    const yandex = new YandexSearchConsole({ limit: 2 }, { fetch });
    const rows = await yandex.read('queries', { address: 'https://www.example.com/', credential: 'y0_token' }, { from: '2026-12-09', to: '2026-12-09' });
    expect(rows).toEqual([
      { day: '2026-12-09', key: 'launchwright', clicks: 9, impressions: 140, position: 2.8 },
      { day: '2026-12-09', key: 'ai framework', clicks: 1, impressions: 51, position: 9.4 },
      { day: '2026-12-09', key: 'launchwright docs', clicks: 2, impressions: 12, position: 4.5 },
    ]);
    expect(fetch.remaining()).toBe(0);
  });
});
