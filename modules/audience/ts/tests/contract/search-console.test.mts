import { runContract } from '@launchwrighthq/kernel/testing';
import { fakeClock, recordedFetch } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { BingSearchConsole, FakeSearchConsole, GoogleSearchConsole, YandexSearchConsole } from '../../src/index.mts';
import { SECRET_MARK, searchConsoleContract } from '../../src/testing/index.mts';
import { serviceAccountKey } from '../support/search-console.mts';

const ADDRESS = 'sc-domain:example.com';
const NOW = '2026-12-12T04:23:00Z';

describe('fake search console', () => {
  const refused = `${SECRET_MARK}-refused`;
  const suite = searchConsoleContract({
    site: { address: ADDRESS, credential: `${SECRET_MARK}-fake` },
    refusedSite: { address: ADDRESS, credential: refused },
    refused: () => new FakeSearchConsole({ refused: [refused] }),
  });
  runContract(suite, () => new FakeSearchConsole());
  describe('without pages', () => {
    runContract(suite, () => new FakeSearchConsole({ noPages: true }));
  });
});

describe('google search console (recorded HTTP)', () => {
  const key = serviceAccountKey();
  const google = (file: string) => new GoogleSearchConsole({}, { fetch: recordedFetch(`fixtures/http/google/${file}.json`), clock: fakeClock(NOW) });
  runContract(
    searchConsoleContract({ site: { address: ADDRESS, credential: key }, refusedSite: { address: ADDRESS, credential: key }, refused: () => google('refused') }),
    () => google('contract'),
  );
});

describe('bing search console (recorded HTTP)', () => {
  const bing = (file: string) => new BingSearchConsole({}, { fetch: recordedFetch(`fixtures/http/bing/${file}.json`) });
  runContract(
    searchConsoleContract({
      site: { address: ADDRESS, credential: `${SECRET_MARK}0123456789abcdef0123456789` },
      refusedSite: { address: ADDRESS, credential: `${SECRET_MARK}-refused-key` },
      refused: () => bing('refused'),
    }),
    () => bing('contract'),
  );
});

describe('yandex search console (recorded HTTP)', () => {
  const yandex = (file: string) => new YandexSearchConsole({}, { fetch: recordedFetch(`fixtures/http/yandex/${file}.json`) });
  runContract(
    searchConsoleContract({
      site: { address: ADDRESS, credential: `y0_${SECRET_MARK}-token` },
      refusedSite: { address: ADDRESS, credential: `y0_${SECRET_MARK}-expired` },
      refused: () => yandex('refused'),
    }),
    () => yandex('contract'),
  );

  it('reports the queries report and no pages report', () => {
    // Yandex Webmaster has no report of clicks per landing page.
    const d = yandex('contract');
    expect([d.supports('queries'), d.supports('pages')]).toEqual([true, false]);
  });
});
