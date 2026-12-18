/** @jsxImportSource react */
// The Members page of the partner console in jsdom: the owner first, the leaves of each member, and
// the add dialog that greys the leaves the member does not hold.
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { PARTNER_LEAF_NAMES } from '../../../../src/services/leaves.mts';
import type { AddedMemberView, RosterView } from '../../../../src/partner/index.mts';
import { mountPartner, shownCells } from '../../../support/console.tsx';

afterEach(() => cleanup());

const LEAVES = [...PARTNER_LEAF_NAMES];
const OWNER = { id: 'owner', userId: 'u-owner', name: 'Mila Reyes', email: null, owner: true, permissions: LEAVES, addedAt: '2026-09-03T10:00:00.000Z', lastSeenAt: null };
const DAN = {
  id: '0190f0f0-0000-7000-8000-0000000000d1',
  userId: 'u-1',
  name: 'Dan Kim',
  email: 'dan@example.com',
  owner: false,
  permissions: ['members.read', 'members.write'],
  addedAt: '2026-11-02T10:00:00.000Z',
  lastSeenAt: '2026-12-12T10:00:00.000Z',
};
const ROSTER: RosterView = { rows: [OWNER, DAN], leaves: LEAVES, held: ['members.read', 'members.write'] };
const ADDED: AddedMemberView = {
  row: { ...DAN, id: '0190f0f0-0000-7000-8000-0000000000d2', userId: 'u-2', name: 'Sara Ito', permissions: ['members.read'] },
  loginUrl: 'https://partners.example.com/enter#t=abc',
  expiresAt: '2026-12-13T14:00:00.000Z',
};

describe('Members page', () => {
  it('lists the owner first with every permission and each member with its permissions', async () => {
    mountPartner('/members', ['members.read'], { 'GET /members': ROSTER });
    const grid = await screen.findByRole('table', { name: 'Members' });
    const rows = [...grid.querySelectorAll('tbody tr')].map(shownCells);
    expect(rows[0]?.[0]).toBe('Mila ReyesOwner');
    expect(rows[0]?.[2]).toBe('All');
    expect(rows[1]?.[0]).toBe('Dan Kimdan@example.com');
    expect(rows[1]?.[2]).toBe('members.readmembers.write');
  });

  it('gives a reader no Add member button', async () => {
    mountPartner('/members', ['members.read'], { 'GET /members': ROSTER });
    await screen.findByRole('table', { name: 'Members' });
    expect(screen.queryByRole('button', { name: 'Add member' })).toBeNull();
  });

  it('greys the leaves that the member does not hold and adds only held ones', async () => {
    const calls = mountPartner('/members', ['members.read', 'members.write'], { 'GET /members': ROSTER, 'POST /members': ADDED });
    fireEvent.click(await screen.findByRole('button', { name: 'Add member' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add member' });
    expect((within(dialog).getByLabelText('links.write') as HTMLInputElement).disabled).toBe(true);
    expect(within(dialog).getByLabelText('links.write').closest('span')?.getAttribute('title')).toBe('You do not hold this permission.');
    expect((within(dialog).getByLabelText('members.read') as HTMLInputElement).disabled).toBe(false);
    fireEvent.change(within(dialog).getByLabelText('Account'), { target: { value: '@sara_ito' } });
    fireEvent.click(within(dialog).getByLabelText('members.read'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(calls.filter((c) => c.method === 'POST').map((c) => c.body)).toEqual([{ account: '@sara_ito', permissions: ['members.read'] }]));
    const done = await screen.findByRole('dialog', { name: 'Member added' });
    expect(within(done).getByText(ADDED.loginUrl as string)).toBeTruthy();
  });

  it('removes a member after a confirm', async () => {
    const calls = mountPartner('/members', ['members.read', 'members.write'], { 'GET /members': ROSTER, [`DELETE /members/${DAN.id}`]: { userId: DAN.userId } });
    const grid = await screen.findByRole('table', { name: 'Members' });
    const row = within(grid).getByText('Dan Kim').closest('tr') as HTMLElement;
    fireEvent.click(within(row).getByRole('button'));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Remove' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'DELETE' && c.path === `/members/${DAN.id}`)).toBe(true));
  });
});
