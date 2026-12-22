/** @jsxImportSource react */
// The Deliveries tab of the partner console in jsdom: the banner of a paused queue, the grid with
// its filters as the query, and the drawer with each attempt and Send again.
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { type Answers, mountPartner, shownCells } from '../../../support/console.tsx';
import { DELIVERY_ID, INTEGRATIONS, makeAttempt, makeDelivery, POSTBACKS_ID } from '../../../support/console/integration-pages.mts';
import { ALL_LEAVES, KINDS, makeLink } from '../../../support/console/partner-pages.mts';

afterEach(() => cleanup());

const ANSWERS: Answers = {
  'GET /deliveries': { rows: [makeDelivery()], total: 3412, pausedUntil: '2026-12-13T09:23:00.000Z', pauseReason: '429 from the receiver of delivery 90416' },
  [`GET /deliveries/${DELIVERY_ID}`]: { delivery: makeDelivery(), attempts: [makeAttempt({ n: 1, status: 503, responseHeaders: null, responseBody: null }), makeAttempt()] },
  [`POST /deliveries/${DELIVERY_ID}/resend`]: { queued: true },
  'GET /integrations': INTEGRATIONS,
  'GET /events/kinds': KINDS,
  'GET /links': { rows: [makeLink()], live: 1, max: 100, missingParams: 0, currency: 'USD' },
};

describe('Deliveries page', () => {
  it('says when a 429 paused the queue of the partner', async () => {
    mountPartner('/integrations/deliveries', ALL_LEAVES, ANSWERS);
    expect((await screen.findByRole('alert')).textContent).toBe('429 from the receiver of delivery 90416. Deliveries of this partner resume at Dec 13, 09:23.');
    expect(screen.getByText('3,412 in range')).toBeTruthy();
  });

  it('draws one row per delivery with its postback host, outcome and attempts', async () => {
    mountPartner('/integrations/deliveries', ALL_LEAVES, ANSWERS);
    const grid = await screen.findByRole('table', { name: 'Deliveries' });
    const row = (await within(grid).findByText('Goal met: 3 episodes')).closest('tr');
    expect(shownCells(row).slice(3, 9)).toEqual(['fb.1.17024.8812', 'YouTube description (c1)', 'Mila trackert.milareads.net', 'Retrying', '3', 'Dec 13, 2026, 9:12:00 AM UTC']);
  });

  it('sends the integration and outcome filters and a click id search as the query', async () => {
    const calls = mountPartner(`/integrations/deliveries?integration=${POSTBACKS_ID}&outcome=failed&q=fb.1.17024.8812`, ALL_LEAVES, ANSWERS);
    await screen.findByRole('table', { name: 'Deliveries' });
    await waitFor(() => expect(calls.find((c) => c.path === '/deliveries')?.query).toMatchObject({ range: '30d', integrationId: POSTBACKS_ID, outcome: 'failed', clickId: 'fb.1.17024.8812' }));
  });

  it('opens the drawer with the newest attempt first and sends it again', async () => {
    const calls = mountPartner('/integrations/deliveries', ALL_LEAVES, ANSWERS);
    const grid = await screen.findByRole('table', { name: 'Deliveries' });
    fireEvent.click(await within(grid).findByText('Goal met: 3 episodes'));
    const drawer = await screen.findByRole('dialog', { name: `Delivery ${DELIVERY_ID.slice(0, 8)}` });
    const attempts = await within(drawer).findAllByText(/^#\d$/);
    expect(attempts.map((a) => a.textContent)).toEqual(['#3', '#1']);
    expect(within(drawer).getByText('{"error":"rate_limited","retry_in":120}')).toBeTruthy();
    fireEvent.click(within(drawer).getByRole('button', { name: 'Send again' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.path === `/deliveries/${DELIVERY_ID}/resend`)).toBe(true));
  });
});
