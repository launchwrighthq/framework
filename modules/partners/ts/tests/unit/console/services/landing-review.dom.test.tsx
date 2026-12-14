/** @jsxImportSource react */
// A landing request in the operator queue in jsdom: the Landing type filter, the review of the ask,
// the item and the generation, the preview of the generation that the approval publishes, and
// Approve.
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { type Answers, mountOperator } from '../../../support/console.tsx';
import { makeCard } from '../../../support/console/landing-pages.mts';

afterEach(() => cleanup());

const CARD = makeCard({ pill: 'review', askedFor: 'public', generation: 2, liveGeneration: 2 });
const ID = '0190f0f0-0000-7000-8000-00000000d101';
const ROW = {
  id: ID,
  kind: 'partners.landing',
  label: 'Landing',
  state: 'pending',
  partner: { id: 'p-1', slug: 'mila-reads', name: 'Mila Reads' },
  payload: { landingId: CARD.id, ask: 'public', generation: 2 },
  requestedBy: '0190f0f0-0000-7000-8000-00000000e001',
  reviewedBy: null,
  reason: null,
  lastError: null,
  createdAt: '2026-12-13T08:00:00.000Z',
  decidedAt: null,
};
const DETAIL = { ...ROW, detail: { landingId: CARD.id, ask: 'public', generation: 2, template: 'generic', subject: CARD.subject, liveGeneration: 2, public: false } };
const PREVIEW = 'https://podcasts.example/l/preview?t=gen2a';
const ANSWERS: Answers = {
  'GET /partner-requests': { rows: [ROW], total: 1 },
  [`GET /partner-requests/${ID}`]: DETAIL,
  [`POST /partner-requests/${ID}/approve`]: { ...DETAIL, state: 'approved' },
  [`GET /partners/mila-reads/landings/${CARD.id}`]: {
    ...CARD,
    previews: [
      { generation: 2, variant: 'a', url: PREVIEW, expiresAt: '2026-12-13T08:30:00.000Z' },
      { generation: 1, variant: 'a', url: 'https://podcasts.example/l/preview?t=gen1a', expiresAt: '2026-12-13T08:30:00.000Z' },
    ],
  },
};
const LEAVES = ['approvals.read', 'approvals.review', 'landings.write', 'partners.read'];

describe('LandingReview', () => {
  it('asks the queue for landing requests from the Type filter', async () => {
    const calls = mountOperator('/partner-requests', LEAVES, ANSWERS);
    fireEvent.change(await screen.findByLabelText('Type'), { target: { value: 'partners.landing' } });
    await waitFor(() => expect(calls.some((c) => c.path === '/partner-requests' && c.query.kind === 'partners.landing')).toBe(true));
  });

  it('shows the ask, the item and the preview of the requested generation', async () => {
    mountOperator('/partner-requests', LEAVES, ANSWERS);
    fireEvent.click(await screen.findByText('Mila Reads'));
    const sheet = await screen.findByRole('dialog', { name: 'Landing' });
    const facts = within(sheet).getByLabelText('Landing request');
    expect(within(facts).getByText('Make the landing public')).toBeTruthy();
    expect(await within(facts).findByText('Midnight Files')).toBeTruthy();
    expect((await within(sheet).findByTitle('Preview of variant A')).getAttribute('src')).toBe(PREVIEW);
  });

  it('approves the landing request from its sheet', async () => {
    const calls = mountOperator('/partner-requests', LEAVES, ANSWERS);
    fireEvent.click(await screen.findByText('Mila Reads'));
    const sheet = await screen.findByRole('dialog', { name: 'Landing' });
    fireEvent.click(await within(sheet).findByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.path === `/partner-requests/${ID}/approve`)).toBe(true));
  });
});
