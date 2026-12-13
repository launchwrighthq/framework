import { fakeClock, recordedFetch } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { GoogleSearchConsole } from '../../../../src/index.mts';
import { WINDOW } from '../../../../src/testing/index.mts';
import { serviceAccountKey } from '../../../support/search-console.mts';

describe('GoogleSearchConsole', () => {
  it('reads every page of rows until a page holds fewer than rowLimit', async () => {
    const fetch = recordedFetch('fixtures/http/google/paged.json');
    const google = new GoogleSearchConsole({ rowLimit: 2 }, { fetch, clock: fakeClock('2026-12-12T04:23:00Z') });
    const rows = await google.read('queries', { address: 'sc-domain:example.com', credential: serviceAccountKey() }, WINDOW);
    // The recording answers 2, 2 and 1 rows after one token exchange.
    expect(rows.map((r) => `${r.day} ${r.key}`)).toEqual([
      '2026-12-09 launchwright',
      '2026-12-09 launchwright framework',
      '2026-12-10 launchwright',
      '2026-12-10 ai product framework',
      '2026-12-11 launchwright',
    ]);
    expect(fetch.remaining()).toBe(0);
  });

  it('refuses a credential that is not a service account key without quoting it', async () => {
    const google = new GoogleSearchConsole({}, { fetch: recordedFetch('fixtures/http/google/contract.json') });
    const err = await google.read('queries', { address: 'sc-domain:example.com', credential: '{"client_email": "x", "private_key": not-json' }, WINDOW).catch((e: unknown) => e);
    expect(err).toMatchObject({ code: 'audience.search-console.credential' });
    expect(JSON.stringify({ message: (err as Error).message, cause: (err as Error).cause })).not.toContain('not-json');
  });
});
