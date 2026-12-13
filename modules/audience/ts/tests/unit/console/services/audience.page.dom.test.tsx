/** @jsxImportSource react */
// The Audience page in jsdom: the cards in page order, a card of a module that is off left out,
// the brand select that scopes every card, and a product card after a named framework card.
import { type AudienceCardProps, clearPollCache } from '@launchwrighthq/console/react';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { OTHER_TENANT, TENANT } from '../../../support/answers.mts';
import { callsTo, mountAudience } from '../../../support/console-app.tsx';

beforeAll(async () => {
  await import('../../../../src/console/services/world-map.tsx');
});

afterEach(() => {
  cleanup();
  clearPollCache();
});

const TENANTS = [
  { id: TENANT, name: 'Podcasts', slug: 'podcasts' },
  { id: OTHER_TENANT, name: 'Stories', slug: 'stories' },
];

/** The card titles of the page, top to bottom, once the search console cards have answered. */
async function cardTitles(): Promise<string[]> {
  await screen.findByRole('region', { name: 'Series by SEO' });
  return [...document.querySelectorAll('.lw-audience-slot')].map((slot) => slot.querySelector('h2')?.textContent ?? '');
}

function Payouts({ tenant, range }: AudienceCardProps): ReactNode {
  return (
    <section aria-label="Partner payouts">
      <p>{`tenant ${tenant ?? 'all'}, range ${range}`}</p>
    </section>
  );
}

describe('Audience page', () => {
  it('shows every card in page order with notify on', async () => {
    mountAudience({ modules: ['notify'] });
    expect(await cardTitles()).toEqual([
      'Geo',
      'Users by search engine',
      'Users by social media',
      'Users by source',
      'Users by channel',
      'Devices',
      'Notifications',
      'Languages',
      'SEO keywords',
      'Series by SEO',
    ]);
  });

  it('leaves out the Notifications card with notify and telegram off', async () => {
    const { calls } = mountAudience();
    expect(await cardTitles()).not.toContain('Notifications');
    expect(callsTo(calls, '/audience/reach')).toEqual([]);
  });

  it('places a product card after Devices with the tenant and range of the page', async () => {
    mountAudience({ audienceCards: [{ id: 'payouts', after: 'devices', component: Payouts }] });
    const product = await screen.findByRole('region', { name: 'Partner payouts' });
    const slot = product.closest('.lw-audience-slot');
    expect(slot?.previousElementSibling?.querySelector('h2')?.textContent).toBe('Devices');
    expect(product.textContent).toBe('tenant all, range 30d');
  });

  it('leaves out a product card whose leaf the operator lacks', async () => {
    mountAudience({ audienceCards: [{ id: 'payouts', after: 'devices', permission: 'partners.read', component: Payouts }] });
    await screen.findByRole('region', { name: 'Devices' });
    expect(screen.queryByRole('region', { name: 'Partner payouts' })).toBeNull();
  });

  it('sends the picked brand with every card request and keeps it in the URL', async () => {
    const { calls, history } = mountAudience({ modules: ['tenancy'], answers: { '/tenants/mine': TENANTS } });
    const select = await screen.findByLabelText('Brand');
    expect([...(select as HTMLSelectElement).options].map((o) => o.textContent)).toEqual(['All brands', 'Podcasts', 'Stories']);
    await screen.findByRole('list', { name: 'Users by source' });
    const before = calls.length;
    fireEvent.change(select, { target: { value: OTHER_TENANT } });
    await waitFor(() => expect(history.location().search).toBe(`?tenant=${OTHER_TENANT}`));
    const paths = ['/audience/geo', '/audience/acquisition', '/audience/devices', '/audience/languages', '/audience/seo/queries', '/audience/seo/pages'];
    await waitFor(() => {
      const after = calls.slice(before);
      for (const path of paths) expect(callsTo(after, path).some((u) => u.searchParams.get('tenant') === OTHER_TENANT)).toBe(true);
    });
  });

  it('shows no brand select for an operator of one tenant', async () => {
    const { calls } = mountAudience({ modules: ['tenancy'], answers: { '/tenants/mine': TENANTS.slice(0, 1) } });
    await waitFor(() => expect(callsTo(calls, '/tenants/mine')).toHaveLength(1));
    await screen.findByRole('list', { name: 'Users by source' });
    expect(screen.queryByLabelText('Brand')).toBeNull();
  });

  it('adds the page to the sidebar as Audience', async () => {
    mountAudience();
    const links = await screen.findAllByRole('link', { name: 'Audience' });
    expect(links.map((a) => a.getAttribute('href'))).toContain('/audience');
  });
});
