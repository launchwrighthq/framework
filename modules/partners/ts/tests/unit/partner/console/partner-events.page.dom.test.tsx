/** @jsxImportSource react */
// The Events page of the partner console in jsdom: the facts with their labels and links, the
// filters sent as the query, the delivery chips, the event drawer with its deliveries, and the
// timeline of one user in the drawer.
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { type Answers, mountPartner, shownCells } from '../../../support/console.tsx';
import { DELIVERY_ID, makeAttempt, makeDelivery } from '../../../support/console/integration-pages.mts';
import { ALL_LEAVES, KINDS, makeFact, makeLink, makeUser, USER_ID } from '../../../support/console/partner-pages.mts';

afterEach(() => cleanup());

const GOAL_FACT = makeFact({ id: '0190f0f0-0000-7000-8000-00000000c002', kind: 'goal.1', createdAt: '2026-12-13T09:12:00.000Z' });
const ANSWERS: Answers = {
  'GET /events': { rows: [GOAL_FACT, makeFact()], total: 2 },
  'GET /events/kinds': KINDS,
  'GET /links': { rows: [makeLink()], live: 1, max: 100, missingParams: 0, currency: 'USD' },
  [`GET /users/${USER_ID}`]: { user: makeUser(), events: [makeFact(), GOAL_FACT] },
  'GET /deliveries/of-events': { rows: { [GOAL_FACT.id]: [makeDelivery({ factId: GOAL_FACT.id })] } },
  [`GET /deliveries/${DELIVERY_ID}`]: { delivery: makeDelivery(), attempts: [makeAttempt()] },
};

describe('Events page', () => {
  it('names each fact by its kind and its link', async () => {
    mountPartner('/events', ALL_LEAVES, ANSWERS);
    const grid = await screen.findByRole('table', { name: 'Events' });
    const row = (await within(grid).findByText('Goal met: 3 episodes')).closest('tr');
    expect(shownCells(row).slice(1, 7)).toEqual(['Goal met: 3 episodes', 'Dan Kim', 'fb.1.17024', 'YouTube description', 'Mila tracker: retrying', 'Dec 13, 2026, 9:12:00 AM UTC']);
  });

  it('sends a user id search as the user filter and a range of 30 days', async () => {
    const calls = mountPartner(`/events?q=${USER_ID}&kind=user.paid`, ALL_LEAVES, ANSWERS);
    await screen.findByRole('table', { name: 'Events' });
    await waitFor(() => expect(calls.find((c) => c.path === '/events')?.query).toMatchObject({ range: '30d', userId: USER_ID, kinds: 'user.paid' }));
  });

  it('asks the deliveries of the facts on the page in one call', async () => {
    const calls = mountPartner('/events', ALL_LEAVES, ANSWERS);
    await screen.findByText('Mila tracker: retrying');
    expect(calls.find((c) => c.path === '/deliveries/of-events')?.query).toEqual({ factIds: `${GOAL_FACT.id},${makeFact().id}` });
  });

  it('opens an event with its deliveries and then one delivery', async () => {
    mountPartner('/events', ALL_LEAVES, ANSWERS);
    const grid = await screen.findByRole('table', { name: 'Events' });
    fireEvent.click(await within(grid).findByText('Goal met: 3 episodes'));
    const drawer = await screen.findByRole('dialog', { name: 'Goal met: 3 episodes' });
    const list = within(drawer).getByRole('list', { name: 'Deliveries of the event' });
    expect(within(list).getByText('Retrying')).toBeTruthy();
    fireEvent.click(within(list).getByRole('button', { name: 'Open the delivery to Mila tracker' }));
    expect(await screen.findByRole('dialog', { name: `Delivery ${DELIVERY_ID.slice(0, 8)}` })).toBeTruthy();
  });

  it('names the deliveries of an event without a way to open one for a member without integrations.read', async () => {
    mountPartner('/events', ['events.read'], ANSWERS);
    const grid = await screen.findByRole('table', { name: 'Events' });
    fireEvent.click(await within(grid).findByText('Goal met: 3 episodes'));
    const drawer = await screen.findByRole('dialog', { name: 'Goal met: 3 episodes' });
    const list = within(drawer).getByRole('list', { name: 'Deliveries of the event' });
    expect(within(list).getByText('Retrying')).toBeTruthy();
    expect(within(list).queryByRole('button')).toBeNull();
  });

  it('opens the timeline of a user in the drawer', async () => {
    mountPartner('/events', ALL_LEAVES, ANSWERS);
    const grid = await screen.findByRole('table', { name: 'Events' });
    fireEvent.click((await within(grid).findAllByRole('button', { name: 'Dan Kim' }))[0] as HTMLElement);
    const drawer = await screen.findByRole('dialog', { name: 'Dan Kim' });
    const timeline = await within(drawer).findByRole('list', { name: 'Events of the user' });
    const items = [...timeline.querySelectorAll('li')].map((li) => li.textContent ?? '');
    expect(items).toHaveLength(2);
    expect([items[0]?.includes('Goal met: 3 episodes'), items[1]?.includes('Registered')]).toEqual([true, true]);
  });
});
