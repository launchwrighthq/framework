/** @jsxImportSource react */
// The realtime widgets of the partner Overview in jsdom: one shared read of `GET /realtime`, the bot
// filter on that read, the three widget bodies and the realtime widgets in the Add widget drawer.
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { preloadRealtimeMap } from '../../../../src/partner/console/realtime-cards.tsx';
import { makeOverview, makeSettlements } from '../../../support/console/partner-pages.mts';
import { makeRealtime, mountRealtimePartner } from '../../../support/console/realtime.tsx';

beforeAll(async () => {
  await preloadRealtimeMap();
});
afterEach(() => cleanup());

const BOT = '0190f0f0-0000-7000-8000-0000000000b1';
const LAYOUT = {
  items: [
    { key: 'partner.realtime', id: 'partner.realtime', size: 2 },
    { key: 'partner.realtime-sources', id: 'partner.realtime-sources', size: 2 },
    { key: 'partner.content-now', id: 'partner.content-now', size: 2 },
  ],
};
const ANSWERS = {
  'GET /overview': makeOverview(),
  'GET /overview/bots': { rows: [{ id: BOT, name: 'Midnight Files bot' }] },
  'GET /settlements': makeSettlements(),
  'GET /realtime': makeRealtime(),
  'GET /preferences/partner.dashboard': { key: 'partner.dashboard', value: LAYOUT },
  'PUT /preferences/partner.dashboard': { key: 'partner.dashboard', value: null },
};

describe('realtime widgets', () => {
  it('fills the three widgets from one read of the realtime route', async () => {
    const calls = mountRealtimePartner('/', ['overview.read'], ANSWERS);
    const users = await screen.findByRole('region', { name: 'Users online now' });
    expect(await within(users).findByText('214')).toBeTruthy();
    const sources = screen.getByRole('region', { name: 'Users by source' });
    expect(within(sources).getByText('Direct')).toBeTruthy();
    const content = screen.getByRole('region', { name: 'Content now' });
    expect(within(content).getByText('Midnight Files')).toBeTruthy();
    expect(calls.filter((c) => c.path === '/realtime')).toHaveLength(1);
  });

  it('narrows the realtime read to the bot of the bot filter', async () => {
    const calls = mountRealtimePartner(`/?bot=${BOT}`, ['overview.read'], ANSWERS);
    await screen.findByRole('region', { name: 'Users online now' });
    await waitFor(() => expect(calls.find((c) => c.path === '/realtime')?.query).toEqual({ bot: BOT }));
  });

  it('offers the realtime widgets in the Add widget drawer', async () => {
    mountRealtimePartner('/', ['overview.read'], { ...ANSWERS, 'GET /preferences/partner.dashboard': { key: 'partner.dashboard', value: { items: [] } } });
    fireEvent.click(await screen.findByRole('button', { name: 'Add widget' }));
    const drawer = await screen.findByRole('dialog', { name: 'Add widget' });
    fireEvent.change(within(drawer).getByLabelText('Search widgets'), { target: { value: 'now' } });
    expect(within(drawer).getByRole('button', { name: 'Add Users online now' })).toBeTruthy();
    expect(within(drawer).getByRole('button', { name: 'Add Content now' })).toBeTruthy();
  });
});
