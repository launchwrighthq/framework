/** @jsxImportSource react */
// The Devices card in jsdom: one group per surface with its OS rows, each share of the sum of
// every row, and the note that two surfaces count a person twice.
import { clearPollCache } from '@launchwrighthq/console/react';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { callsTo, mountAudience } from '../../../support/console-app.tsx';

beforeAll(async () => {
  await import('../../../../src/console/services/world-map.tsx');
});

afterEach(() => {
  cleanup();
  clearPollCache();
});

describe('DevicesCard', () => {
  it('shows each surface group with its OS rows', async () => {
    mountAudience();
    const card = await screen.findByRole('region', { name: 'Devices' });
    expect(within(card).getByText('Two surfaces count a person twice.')).toBeTruthy();
    const telegram = await within(card).findByRole('list', { name: 'Telegram users by OS' });
    // The fixture rows sum to 100 users over the three groups.
    expect([...telegram.children].map((li) => li.textContent)).toEqual(['iOS20 · 20.0%', 'Android40 · 40.0%', 'Desktop0 · 0.0%', 'Web0 · 0.0%', 'Other0 · 0.0%']);
    expect(within(card).getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['Telegram', 'Installed PWA', 'Web']);
  });

  it('reads the devices of the range the card picks', async () => {
    const { calls } = mountAudience();
    const card = await screen.findByRole('region', { name: 'Devices' });
    await within(card).findByRole('list', { name: 'Telegram users by OS' });
    fireEvent.change(within(card).getByLabelText('Devices range'), { target: { value: 'today' } });
    await waitFor(() => expect(callsTo(calls, '/audience/devices').map((u) => u.searchParams.get('range'))).toEqual(['30d', 'today']));
  });
});
