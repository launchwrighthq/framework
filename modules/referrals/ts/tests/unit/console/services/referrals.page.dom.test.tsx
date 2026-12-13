/** @jsxImportSource react */
// The Claims tab of the Referrals page in jsdom: the grid of claims, the state filter and the
// search, and the review of a held claim with release and reject.
import { formatCell, shortId } from '@launchwrighthq/console/react';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { ClaimView } from '../../../../src/console/index.mts';
import { cells, mountReferrals } from '../../../support/console.tsx';

afterEach(() => cleanup());

const HELD: ClaimView = {
  id: '0190f0f0-0000-7000-8000-0000000000c1',
  inviterId: '0190f0f0-0000-7000-8000-0000000000a1',
  inviteeId: '0190f0f0-0000-7000-8000-0000000000b1',
  linkToken: 'r_Ab12Cd34Ef',
  partnerLinkId: null,
  state: 'held',
  signals: ['linked_account', 'fresh_account'],
  clickId: null,
  claimedAt: '2026-12-11T10:00:00.000Z',
  settledAt: null,
  reason: null,
};
const CONFIRMED: ClaimView = { ...HELD, id: '0190f0f0-0000-7000-8000-0000000000c2', inviteeId: '0190f0f0-0000-7000-8000-0000000000b2', state: 'confirmed', signals: [] };

const answers = { 'GET /referrals/claims': { rows: [HELD, CONFIRMED], total: 2 }, [`POST /referrals/claims/${HELD.id}/release`]: { ...HELD, state: 'pending' }, [`POST /referrals/claims/${HELD.id}/reject`]: { ...HELD, state: 'rejected' } };

const rowOf = async (invitee: string): Promise<HTMLElement> => {
  const table = await screen.findByRole('table', { name: 'Referral claims' });
  return (await within(table).findByRole('link', { name: shortId(invitee) })).closest('tr') as HTMLElement;
};

describe('Referral claims page', () => {
  it('shows the inviter, invitee, link, state, signals and claim time of each claim', async () => {
    mountReferrals('/referrals', ['referrals.read'], answers);
    const row = await rowOf(HELD.inviteeId);
    expect(cells(row)).toEqual([shortId(HELD.inviterId), shortId(HELD.inviteeId), HELD.linkToken, 'held', 'linked_account, fresh_account', formatCell('datetime', HELD.claimedAt)]);
  });

  it('links each user to the network tab of that user', async () => {
    mountReferrals('/referrals', ['referrals.read'], answers);
    const link = within(await rowOf(HELD.inviteeId)).getByRole('link', { name: shortId(HELD.inviterId) });
    expect(link.getAttribute('href')).toBe(`/referrals/network?user=${HELD.inviterId}`);
  });

  it('sends the state filter and the search to the claims endpoint', async () => {
    const calls = mountReferrals('/referrals', ['referrals.read'], answers);
    await rowOf(HELD.inviteeId);
    fireEvent.change(screen.getByLabelText('State'), { target: { value: 'held' } });
    fireEvent.change(screen.getByLabelText('User id or link'), { target: { value: HELD.inviterId } });
    await waitFor(() => expect(calls.filter((c) => c.path === '/referrals/claims').at(-1)?.query).toMatchObject({ state: 'held', q: HELD.inviterId }));
  });

  it('gives a reader no release or reject button', async () => {
    mountReferrals('/referrals', ['referrals.read'], answers);
    await rowOf(HELD.inviteeId);
    expect(screen.queryByRole('button', { name: 'Release' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Reject' })).toBeNull();
  });

  it('releases a held claim and offers release on the held claim only', async () => {
    const calls = mountReferrals('/referrals', ['referrals.read', 'referrals.write'], answers);
    const held = await rowOf(HELD.inviteeId);
    expect(within(await rowOf(CONFIRMED.inviteeId)).queryByRole('button', { name: 'Release' })).toBeNull();
    fireEvent.click(within(held).getByRole('button', { name: 'Release' }));
    await waitFor(() => expect(calls.filter((c) => c.method === 'POST').map((c) => c.path)).toEqual([`/referrals/claims/${HELD.id}/release`]));
  });

  it('rejects a claim with the reason typed in the dialog', async () => {
    const calls = mountReferrals('/referrals', ['referrals.read', 'referrals.write'], answers);
    fireEvent.click(within(await rowOf(HELD.inviteeId)).getByRole('button', { name: 'Reject' }));
    const dialog = await screen.findByRole('dialog');
    const confirm = within(dialog).getByRole('button', { name: 'Reject' }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText('Reason'), { target: { value: '  same device as the inviter ' } });
    fireEvent.click(confirm);
    await waitFor(() => expect(calls.filter((c) => c.method === 'POST')).toEqual([{ method: 'POST', path: `/referrals/claims/${HELD.id}/reject`, query: {}, body: { reason: 'same device as the inviter' } }]));
  });
});
