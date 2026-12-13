/** @jsxImportSource react */
// The Geo card in jsdom: the map shaded by value, the top 8 countries with Others, and the Paying
// and Net revenue choices that need payments and payments.read.
import { clearPollCache } from '@launchwrighthq/console/react';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { dotRadius, shade } from '../../../../src/console/services/world-map.tsx';
import { figureRows, GEO_NEW } from '../../../support/answers.mts';
import { callsTo, mountAudience } from '../../../support/console-app.tsx';

beforeAll(async () => {
  await import('../../../../src/console/services/world-map.tsx');
});

afterEach(() => {
  cleanup();
  clearPollCache();
});

describe('GeoCard', () => {
  it('lists eight countries and folds the other two', async () => {
    mountAudience();
    const card = await screen.findByRole('region', { name: 'Geo' });
    const list = await within(card).findByRole('list', { name: 'New users by country' });
    expect([...list.children].slice(0, 2).map((li) => li.textContent)).toEqual(['United States100 · 18.2%', 'India90 · 16.4%']);
    expect(within(list).getByRole('button', { name: /Others/ }).textContent).toBe('+Others2');
    expect(list.children).toHaveLength(GEO_NEW.rows.length - 1);
  });

  it('shades a country with users and leaves one without pale', async () => {
    mountAudience();
    const card = await screen.findByRole('region', { name: 'Geo' });
    const map = await within(card).findByRole('img', { name: 'New users by country' });
    await waitFor(() => expect(map.querySelector('path[data-country="US"]')).not.toBeNull());
    expect(map.querySelector('path[data-country="US"]')?.getAttribute('data-on')).toBe('true');
    expect(map.querySelector('path[data-country="CA"]')?.getAttribute('data-on')).toBeNull();
  });

  it('marks a small country with users by a dot on the shape scale', async () => {
    // Singapore and Malta have no shape in the 110m atlas; Kosovo has one, so it gets no dot.
    const geo = { ...GEO_NEW, total: 145, rows: figureRows([['US', 100], ['SG', 25], ['MT', 4], ['XK', 16]]) };
    mountAudience({ answers: { '/audience/geo': geo } });
    const card = await screen.findByRole('region', { name: 'Geo' });
    const map = await within(card).findByRole('img', { name: 'New users by country' });
    await waitFor(() => expect(map.querySelector('circle[data-country="SG"]')).not.toBeNull());
    const sg = map.querySelector('circle[data-country="SG"]');
    const mt = map.querySelector('circle[data-country="MT"]');
    expect(Number(sg?.getAttribute('r'))).toBe(dotRadius(25, 100));
    expect(Number(sg?.getAttribute('fill-opacity'))).toBe(shade(25, 100));
    expect(Number(mt?.getAttribute('r'))).toBe(dotRadius(4, 100));
    expect(Number(mt?.getAttribute('r'))).toBeLessThan(Number(sg?.getAttribute('r')));
    expect(map.querySelector('circle[data-country="XK"]')).toBeNull();
    expect(map.querySelector('path[data-country="XK"]')?.getAttribute('data-on')).toBe('true');
    expect(map.querySelectorAll('circle')).toHaveLength(2);
  });

  it('shows the value of a small country on hover', async () => {
    const geo = { ...GEO_NEW, total: 125, rows: figureRows([['US', 100], ['SG', 25]]) };
    mountAudience({ answers: { '/audience/geo': geo } });
    const card = await screen.findByRole('region', { name: 'Geo' });
    const map = await within(card).findByRole('img', { name: 'New users by country' });
    await waitFor(() => expect(map.querySelector('circle[data-country="SG"]')).not.toBeNull());
    fireEvent.mouseEnter(map.querySelector('circle[data-country="SG"]') as Element);
    expect(card.querySelector('.lw-audience-map-tip-line')?.textContent).toBe('Singapore2520.0%');
  });

  it('offers no paying figures without payments.read', async () => {
    mountAudience({ modules: ['payments'] });
    const card = await screen.findByRole('region', { name: 'Geo' });
    await within(card).findByRole('list', { name: 'New users by country' });
    expect(within(card).queryByRole('group', { name: 'Geo metric' })).toBeNull();
  });

  it('reads net revenue in money with payments on and payments.read held', async () => {
    const { calls } = mountAudience({ modules: ['payments'], permissions: ['payments.read'] });
    const card = await screen.findByRole('region', { name: 'Geo' });
    fireEvent.click(within(card).getByRole('button', { name: 'Net revenue' }));
    const list = await within(card).findByRole('list', { name: 'Net revenue by country' });
    // The fixture holds 123456 minor units of USD.
    expect(list.children[0]?.textContent).toBe('United States$1,234.56 · 100.0%');
    expect(callsTo(calls, '/audience/geo').at(-1)?.searchParams.get('metric')).toBe('revenue');
  });
});
