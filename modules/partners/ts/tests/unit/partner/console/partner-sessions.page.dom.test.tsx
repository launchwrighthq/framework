/** @jsxImportSource react */
// The Sessions tab of the partner console in jsdom: this device has a badge and no row action,
// each other session signs out from its row, and the others sign out after a confirm.
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { PartnerSessionView } from '../../../../src/partner/index.mts';
import { mountPartner } from '../../../support/console.tsx';

afterEach(() => cleanup());

const HERE: PartnerSessionView = { id: '0190f0f0-0000-7000-8000-0000000000e1', device: 'Chrome on macOS', place: 'Lisbon, PT', timezone: 'Europe/Lisbon', createdAt: '2026-12-13T09:12:00.000Z', lastSeenAt: '2026-12-13T10:00:00.000Z', current: true };
const PHONE: PartnerSessionView = { ...HERE, id: '0190f0f0-0000-7000-8000-0000000000e2', device: 'Safari on iOS', current: false };

describe('Sessions tab', () => {
  it('marks this device and signs out another session from its row', async () => {
    const calls = mountPartner('/settings/sessions', ['members.read'], { 'GET /sessions': { rows: [HERE, PHONE] }, [`POST /sessions/${PHONE.id}/sign-out`]: { id: PHONE.id } });
    const grid = await screen.findByRole('table', { name: 'Sessions' });
    const here = within(grid).getByText('Chrome on macOS').closest('tr') as HTMLElement;
    expect(within(here).getByText('This device')).toBeTruthy();
    expect(within(here).queryByRole('button', { name: 'Sign out' })).toBeNull();
    const phone = within(grid).getByText('Safari on iOS').closest('tr') as HTMLElement;
    fireEvent.click(within(phone).getByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.path === `/sessions/${PHONE.id}/sign-out`)).toBe(true));
  });

  it('signs out the other sessions after a confirm', async () => {
    const calls = mountPartner('/settings/sessions', ['members.read'], { 'GET /sessions': { rows: [HERE, PHONE] }, 'POST /sessions/sign-out-others': { ended: 1 } });
    fireEvent.click(await screen.findByRole('button', { name: 'Sign out all other sessions' }));
    const confirm = await screen.findByRole('alertdialog');
    fireEvent.click(within(confirm).getByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.path === '/sessions/sign-out-others')).toBe(true));
  });
});
