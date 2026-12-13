/** @jsxImportSource react */
// The partner console shell in jsdom: the owner opens the empty overview, a member without
// `overview.read` lands on the first page it holds, and a Log in as session shows its banner.
import { cleanup, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { PARTNER_LEAF_NAMES } from '../../../../src/services/leaves.mts';
import { mountPartner } from '../../../support/console.tsx';

afterEach(() => cleanup());

const ROSTER = { rows: [], leaves: [...PARTNER_LEAF_NAMES], held: ['members.read'] };

describe('Overview page', () => {
  it('shows the empty overview to a holder of overview.read', async () => {
    mountPartner('/', [...PARTNER_LEAF_NAMES], {});
    expect(await screen.findByText('No figures yet')).toBeTruthy();
  });

  it('lands a member without overview.read on the Members page', async () => {
    const calls = mountPartner('/', ['members.read', 'members.write'], { 'GET /members': ROSTER });
    expect(await screen.findByRole('table', { name: 'Members' })).toBeTruthy();
    await waitFor(() => expect(calls.some((c) => c.path === '/members')).toBe(true));
    expect(screen.queryByText('No figures yet')).toBeNull();
  });

  it('shows the Log in as banner with the partner and the operator', async () => {
    mountPartner('/', [...PARTNER_LEAF_NAMES], {}, { loginAs: { org: 'Mila Reads', operator: 'Anna Kowalska' } });
    expect(await screen.findByText(/You are in the console of Mila Reads as/)).toBeTruthy();
    expect(screen.getByText(/Anna Kowalska/)).toBeTruthy();
  });
});
