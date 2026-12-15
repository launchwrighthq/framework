/** @jsxImportSource react */
// The Realtime page in jsdom: the users of the partner online now with the minute bars and the map,
// the sources, Content now, the empty and off states, and the operator twin of one partner.
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { preloadRealtimeMap } from '../../../../src/partner/console/realtime-cards.tsx';
import { makeRealtime, mountRealtimeOperator, mountRealtimePartner } from '../../../support/console/realtime.tsx';

beforeAll(async () => {
  await preloadRealtimeMap();
});
afterEach(() => cleanup());

const ANSWERS = { 'GET /realtime': makeRealtime() };

describe('PartnerRealtime', () => {
  it('shows the users online now, the last 30 minutes and the time of the answer', async () => {
    const calls = mountRealtimePartner('/realtime', ['overview.read'], ANSWERS);
    const now = await screen.findByRole('region', { name: 'Online now' });
    expect(within(now).getByText('37')).toBeTruthy();
    expect(within(screen.getByRole('region', { name: 'Last 30 minutes' })).getByText('214')).toBeTruthy();
    expect(screen.getAllByText('Updated 09:41:20 UTC').length).toBe(3);
    expect(calls.filter((c) => c.path === '/realtime')[0]?.query).toEqual({});
  });

  it('shades the countries on the map and lists a user without a country as Unknown', async () => {
    mountRealtimePartner('/realtime', ['overview.read'], ANSWERS);
    const map = await screen.findByRole('img', { name: 'Users online now by country' });
    const us = Number(map.querySelector('[data-country="US"]')?.getAttribute('fill-opacity'));
    const de = Number(map.querySelector('[data-country="DE"]')?.getAttribute('fill-opacity'));
    const fr = Number(map.querySelector('[data-country="FR"]')?.getAttribute('fill-opacity'));
    expect(us).toBe(1);
    expect(de).toBeLessThan(us);
    expect(fr).toBeLessThan(de);
    expect(screen.getByText('United States')).toBeTruthy();
    expect(screen.getByText('Unknown')).toBeTruthy();
  });

  it('lists the sources by link first and switches to the link kind', async () => {
    mountRealtimePartner('/realtime', ['overview.read'], ANSWERS);
    expect(await screen.findByText('YouTube description')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Kind' }));
    expect(await screen.findByText('Landing')).toBeTruthy();
    expect(screen.queryByText('YouTube description')).toBeNull();
  });

  it('lists the content now with its art and its count of users', async () => {
    mountRealtimePartner('/realtime', ['overview.read'], ANSWERS);
    const list = await screen.findByRole('list', { name: 'Content now' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows.map((r) => r.textContent)).toEqual(['Midnight FilesShow9 users', 'Cold Case DiariesShow6 users']);
    expect(rows[1]?.querySelector('img')?.getAttribute('src')).toBe('https://cdn.podcasts.example/cold-case.jpg');
  });

  it('shows one empty state per card when nobody is online', async () => {
    const empty = makeRealtime({ now: 0, last30: 0, countries: [], sources: { kind: [], channel: [], link: [], campaign: [] }, content: [] });
    mountRealtimePartner('/realtime', ['overview.read'], { 'GET /realtime': empty });
    expect(await screen.findByText('No users online now')).toBeTruthy();
    expect(screen.getByText('Nobody is on any content now')).toBeTruthy();
    expect(screen.getByText('Nobody is online now.')).toBeTruthy();
  });

  it('says that realtime is off when the app records no presence', async () => {
    mountRealtimePartner('/realtime', ['overview.read'], { 'GET /realtime': makeRealtime({ available: false }) });
    expect(await screen.findByText('Realtime is off')).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Online now' })).toBeNull();
  });

  it('reads the operator twin route of the partner it shows', async () => {
    const calls = mountRealtimeOperator(['partners.read'], { 'GET /partners/mila-reads/realtime': makeRealtime() });
    expect(await screen.findByText('Midnight Files')).toBeTruthy();
    await waitFor(() => expect(calls.some((c) => c.path === '/partners/mila-reads/realtime')).toBe(true));
  });
});
