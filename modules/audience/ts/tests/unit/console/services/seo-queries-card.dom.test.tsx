/** @jsxImportSource react */
// The SEO keywords card in jsdom: the query grid, the clicks line, the engine switch of the
// configured engines, and the card that leaves when the server has no search console endpoint.
import { clearPollCache } from '@launchwrighthq/console/react';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { seoQueries } from '../../../support/answers.mts';
import { callsTo, mountAudience } from '../../../support/console-app.tsx';

beforeAll(async () => {
  await import('../../../../src/console/services/world-map.tsx');
});

afterEach(() => {
  cleanup();
  clearPollCache();
});

const cells = (row: HTMLElement | undefined): string[] => [...(row?.querySelectorAll('td') ?? [])].map((c) => c.textContent ?? '');

describe('SeoQueriesCard', () => {
  it('lists the queries with CTR and the clicks line', async () => {
    mountAudience();
    const card = await screen.findByRole('region', { name: 'SEO keywords' });
    const table = await within(card).findByRole('table', { name: 'SEO keywords' });
    await waitFor(() => expect(within(table).getAllByRole('row')).toHaveLength(2));
    // 767 clicks of 994 impressions is a CTR of 77.2 %.
    expect(cells(within(table).getAllByRole('row')[1])).toEqual(['podcasts app', '767', '994', '77.2%', '1.8']);
    const { rowClicks, totalClicks } = seoQueries(null);
    expect(within(card).getByText(`${rowClicks.toLocaleString('en-US')} of ${totalClicks.toLocaleString('en-US')} clicks`)).toBeTruthy();
  });

  it('asks for one engine after a pick on the switch', async () => {
    const { calls } = mountAudience();
    const card = await screen.findByRole('region', { name: 'SEO keywords' });
    fireEvent.click(await within(card).findByRole('button', { name: 'Bing' }));
    await waitFor(() => expect(within(card).getByText('podcasts offline')).toBeTruthy());
    expect(callsTo(calls, '/audience/seo/queries').at(-1)?.searchParams.get('engine')).toBe('bing');
  });

  it('leaves the page when the server has no search console endpoint', async () => {
    mountAudience({ answers: { '/audience/seo/queries': undefined } });
    await screen.findByRole('region', { name: 'Languages' });
    await waitFor(() => expect(screen.queryByRole('region', { name: 'SEO keywords' })).toBeNull());
  });
});
