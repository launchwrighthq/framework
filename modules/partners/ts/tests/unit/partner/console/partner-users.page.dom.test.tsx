/** @jsxImportSource react */
// The Users page of the partner console in jsdom: the framework columns, the product column after
// them, the count in range, the filters as the query and the drawer of one user.
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { type Answers, mountPartner, shownCells } from '../../../support/console.tsx';
import { PAYMENT_KEYS, withoutKeys } from '../../../support/console/hidden-figures.mts';
import { ALL_LEAVES, GOALS, KINDS, makeFact, makeLink, makeUser, USER_ID } from '../../../support/console/partner-pages.mts';

afterEach(() => cleanup());

const ANSWERS: Answers = {
  'GET /users': { rows: [makeUser()], total: 1284, columns: [{ name: 'episodes', label: 'Episodes' }], currency: 'USD' },
  'GET /goals': GOALS,
  'GET /events/kinds': KINDS,
  'GET /links': { rows: [makeLink()], live: 1, max: 100, missingParams: 0, currency: 'USD' },
  [`GET /users/${USER_ID}`]: { user: makeUser(), events: [makeFact()] },
};

describe('Users page', () => {
  it('draws the framework columns, then the column of the product', async () => {
    mountPartner('/users', ALL_LEAVES, ANSWERS);
    const grid = await screen.findByRole('table', { name: 'Users' });
    const row = (await within(grid).findByText('Dan Kim')).closest('tr');
    expect(shownCells(row)).toEqual(['Dan Kimdan@example.com', 'Dec 12, 2026, 8:58:00 PM UTC', 'YouTube description', 'fb.1.17024', 'DE', 'Goal met: 2', 'facebook / cpc', '$9.99', '14']);
    expect(screen.getByText('1,284 in range')).toBeTruthy();
  });

  it('draws no paid column and no paid row in the drawer for an answer without them', async () => {
    mountPartner('/users', ALL_LEAVES, withoutKeys(ANSWERS, PAYMENT_KEYS));
    const grid = await screen.findByRole('table', { name: 'Users' });
    const row = (await within(grid).findByText('Dan Kim')).closest('tr');
    expect(shownCells(row).slice(-2)).toEqual(['facebook / cpc', '14']);
    fireEvent.click(within(grid).getByText('Dan Kim'));
    const drawer = await screen.findByRole('dialog', { name: 'Dan Kim' });
    await within(drawer).findByText('Episodes');
    expect(within(drawer).queryByText('Paid')).toBeNull();
  });

  it('sends the link, the goal and the search as the query', async () => {
    const calls = mountPartner(`/users?link=${makeLink().id}&goal=1&q=dan`, ALL_LEAVES, ANSWERS);
    await screen.findByRole('table', { name: 'Users' });
    await waitFor(() => expect(calls.find((c) => c.path === '/users')?.query).toMatchObject({ range: '30d', linkId: makeLink().id, goal: '1', q: 'dan' }));
  });

  it('opens the drawer of a user with the product column on Overview', async () => {
    mountPartner('/users', ALL_LEAVES, ANSWERS);
    const grid = await screen.findByRole('table', { name: 'Users' });
    fireEvent.click(await within(grid).findByText('Dan Kim'));
    const drawer = await screen.findByRole('dialog', { name: 'Dan Kim' });
    const facts = await within(drawer).findByText('Episodes');
    expect(facts.nextElementSibling?.textContent).toBe('14');
    expect(within(drawer).getByText('$9.99')).toBeTruthy();
  });
});
