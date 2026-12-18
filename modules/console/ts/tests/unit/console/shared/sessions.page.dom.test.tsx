// The sessions page `/sessions`: each session as a device with its place, this browser as a pill,
// and the sign-out action of the row menu.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import Sessions, { placeOf } from '../../../../src/console/shared/sessions.page.tsx';
import { createMemoryHistory } from '../../../../src/react/index.mts';
import { fakeApi, meOf, preferenceRoutes, WithConsole } from '../../../support/dom.tsx';

afterEach(() => cleanup());

const BASE = { userId: 'u-1', kind: 'user', impersonatorId: null, method: 'email-otp', audience: 'default', createdAt: '2026-12-01T09:00:00.000Z', lastSeenAt: '2026-12-02T09:00:00.000Z', expiresAt: '2026-12-31T09:00:00.000Z' };
const THIS = { ...BASE, id: 's-1', device: 'Chrome on macOS', ip: '203.0.113.24', country: 'PT', current: true };
const PHONE = { ...BASE, id: 's-2', device: 'Safari on iPhone', ip: null, country: null, current: false };

function mount() {
  const api = fakeApi([
    (c) => (c.method === 'GET' && c.path === '/sessions' ? { body: { rows: [THIS, PHONE], total: 2 } } : undefined),
    (c) => (c.method === 'POST' && c.path === `/sessions/${PHONE.id}/revoke` ? { body: { id: PHONE.id } } : undefined),
    preferenceRoutes,
  ]);
  render(
    <WithConsole me={meOf([])} client={api.client} history={createMemoryHistory('/sessions')}>
      <Sessions />
    </WithConsole>,
  );
  return api;
}

describe('Sessions page', () => {
  it('shows the device with its place and marks this browser', async () => {
    mount();
    const row = (await screen.findByText(THIS.device)).closest('tr') as HTMLElement;
    expect(within(row).getByText(placeOf(THIS.country, THIS.ip))).toBeTruthy();
    expect(within(row).getByText('This browser').closest('[data-tone]')?.getAttribute('data-tone')).toBe('primary');
  });

  it('signs a session out from the row menu after the confirm', async () => {
    const api = mount();
    const row = (await screen.findByText(PHONE.device)).closest('tr') as HTMLElement;
    fireEvent.click(within(row).getByRole('button', { name: 'Row actions' }));
    fireEvent.click(within(row).getByRole('menuitem', { name: 'Sign out' }));
    const ask = await screen.findByRole('alertdialog', { name: 'Sign this session out?' });
    fireEvent.click(within(ask).getByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(api.calls.some((c) => c.method === 'POST' && c.path === `/sessions/${PHONE.id}/revoke`)).toBe(true));
  });
});

describe('placeOf', () => {
  it('names the country and the address, or no location', () => {
    expect(placeOf('PT', '203.0.113.24')).toBe('Portugal, 203.0.113.24');
    expect(placeOf(null, null)).toBe('No location');
  });
});
