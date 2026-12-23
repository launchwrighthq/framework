/** @jsxImportSource react */
// The Network tab of the Referrals page in jsdom: the user picker, then the levels, the reward
// totals and the inviter of the picked user.
import { shortId } from '@launchwrighthq/console/react';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { UserNetworkView } from '../../../../src/console/index.mts';
import { cells, mountReferrals } from '../../../support/console.tsx';

afterEach(() => cleanup());

const USER = '0190f0f0-0000-7000-8000-0000000000e1';
const INVITER = '0190f0f0-0000-7000-8000-0000000000e0';
const NETWORK: UserNetworkView = {
  userId: USER,
  invitedBy: { claimId: '0190f0f0-0000-7000-8000-0000000000c9', inviterId: INVITER, state: 'confirmed', claimedAt: '2026-12-01T00:00:00.000Z' },
  levels: [
    { depth: 1, rate: 1000, people: 3, pending: 1, earned: { money: 120 } },
    { depth: 2, rate: 500, people: 5, pending: 0, earned: {} },
  ],
  totals: [{ kind: 'money', earned: 120, claimed: 20, cancelled: 0, held: 15, toClaim: 85, display: '$0.85' }],
};

const answers = { [`GET /referrals/network/${USER}`]: NETWORK };

describe('Referral network page', () => {
  it('shows the rate, people, unconfirmed people and earnings of each level', async () => {
    mountReferrals(`/referrals/network?user=${USER}`, ['referrals.read'], answers);
    const table = await screen.findByRole('table', { name: 'Network levels' });
    expect([...table.querySelectorAll('tbody tr')].map(cells)).toEqual([
      ['1', '10.00 %', '3', '1', '120 money'],
      ['2', '5.00 %', '5', '0', ''],
    ]);
  });

  it('shows the reward totals and links the inviter to their own network', async () => {
    mountReferrals(`/referrals/network?user=${USER}`, ['referrals.read'], answers);
    const totals = await screen.findByRole('table', { name: 'Reward totals' });
    expect(cells(totals.querySelector('tbody tr'))).toEqual(['money', '120', '20', '0', '15', '$0.85']);
    expect(screen.getByRole('link', { name: shortId(INVITER) }).getAttribute('href')).toBe(`/referrals/network?user=${INVITER}`);
  });

  it('loads the network of the user id that the operator types', async () => {
    const calls = mountReferrals('/referrals/network', ['referrals.read'], answers);
    const field = await screen.findByLabelText('User id');
    expect(calls.some((c) => c.path.startsWith('/referrals/network/'))).toBe(false);
    expect(screen.getByText('Pick a user to see the network.').closest('.lw-console-empty')?.querySelector('.lw-empty-state__icon svg[data-icon="users"]')).not.toBeNull();
    fireEvent.change(field, { target: { value: ` ${USER} ` } });
    fireEvent.click(screen.getByRole('button', { name: 'Show network' }));
    expect(await screen.findByRole('table', { name: 'Network levels' })).toBeTruthy();
    await waitFor(() => expect(calls.filter((c) => c.path.startsWith('/referrals/network/')).map((c) => c.path)).toEqual([`/referrals/network/${USER}`]));
  });

  it('asks for a user id when the address holds another text', async () => {
    const calls = mountReferrals('/referrals/network?user=bob', ['referrals.read'], answers);
    expect(await screen.findByText('Give the id of a user.')).toBeTruthy();
    expect(calls.some((c) => c.path.startsWith('/referrals/network/'))).toBe(false);
  });
});
