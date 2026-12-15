/** @jsxImportSource react */
// The Landings tab of the partner console in jsdom: the generations pill and New landing, the
// gallery cards with their pills, the filters, the sheet of one landing with its preview,
// generations, "Ask to make public" and Used by, and the gallery alone when the builder is off.
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { type Answers, mountPartner } from '../../../support/console.tsx';
import { BUILDER_LLM_OFF, BUILDER_ON, CARDS, makeCard } from '../../../support/console/landing-pages.mts';
import { ALL_LEAVES, LINK_OPTIONS } from '../../../support/console/partner-pages.mts';

afterEach(() => cleanup());

const CARD = makeCard();
const PREVIEW = 'https://podcasts.example/l/preview?t=abc';
const ANSWERS: Answers = {
  'GET /landings': { rows: CARDS, max: 500, canBuild: true },
  'GET /landings/builder': BUILDER_ON,
  [`GET /landings/${CARD.id}`]: { ...CARD, previews: [{ generation: 2, variant: 'a', url: PREVIEW, expiresAt: '2026-12-14T10:30:00.000Z' }] },
  'GET /landings/builds': { rows: [{ id: 'b-3', landingId: CARD.id, generation: 3, subject: CARD.subject, template: 'generic', step: 'words', state: 'draft', createdAt: '2026-12-14T09:12:00.000Z' }] },
  [`GET /landings/${CARD.id}/generations`]: { rows: [{ generation: 3, state: 'draft', buildId: 'b-3', step: 'words', createdAt: '2026-12-14T09:12:00.000Z' }, { generation: 2, state: 'live', buildId: null, step: null, createdAt: null }] },
  [`POST /landings/${CARD.id}/publish`]: { ...CARD, pill: 'review', askedFor: 'public' },
  'GET /links/options': LINK_OPTIONS,
};
const ME = { features: ['landing-builder'] };

describe('Landings tab', () => {
  it('shows the generations left today and New landing to a partner with the builder', async () => {
    mountPartner('/links/landings', ALL_LEAVES, ANSWERS, ME);
    expect(await screen.findByLabelText('Generations today: 3 of 5')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'New landing' })).toBeTruthy();
  });

  it('draws a card per landing with its owner and its state pill', async () => {
    mountPartner('/links/landings', ALL_LEAVES, ANSWERS, ME);
    const gallery = await screen.findByRole('list', { name: 'Landings' });
    const own = (await within(gallery).findByRole('button', { name: 'Open Midnight Files' })).closest('li') as HTMLElement;
    expect(within(own).getByText('Yours')).toBeTruthy();
    expect(within(own).getByText('Live, editing')).toBeTruthy();
    const rejected = within(gallery).getByRole('button', { name: 'Open True Crime Hour' });
    expect(within(rejected).getByText('The hook names a rating')).toBeTruthy();
    const house = within(gallery).getByRole('button', { name: 'Open Night Shift' });
    expect(within(house).getByText('Public')).toBeTruthy();
    expect(within(house).queryByText('Yours')).toBeNull();
  });

  it('asks the server for the own landings of the Yours scope', async () => {
    const calls = mountPartner('/links/landings', ALL_LEAVES, ANSWERS, ME);
    fireEvent.click(await screen.findByRole('button', { name: 'Yours' }));
    await waitFor(() => expect(calls.some((c) => c.path === '/landings' && c.query.owner === 'own')).toBe(true));
  });

  it('opens the sheet of a landing with its preview, generations and links', async () => {
    mountPartner('/links/landings', ALL_LEAVES, ANSWERS, ME);
    fireEvent.click(await screen.findByRole('button', { name: 'Open Midnight Files' }));
    const sheet = await screen.findByRole('dialog', { name: 'Midnight Files' });
    expect((await within(sheet).findByTitle('Preview of variant A')).getAttribute('src')).toBe(PREVIEW);
    const generations = await within(sheet).findByRole('list', { name: 'Generations' });
    expect(within(generations).getByText('Generation 3')).toBeTruthy();
    expect(within(generations).getByRole('button', { name: 'Continue' })).toBeTruthy();
    expect(within(within(sheet).getByRole('list', { name: 'Used by' })).getByText('c11 Midnight Files landing')).toBeTruthy();
  });

  it('sends "Ask to make public" as a publish with public set', async () => {
    const calls = mountPartner('/links/landings', ALL_LEAVES, ANSWERS, ME);
    fireEvent.click(await screen.findByRole('button', { name: 'Open Midnight Files' }));
    const sheet = await screen.findByRole('dialog', { name: 'Midnight Files' });
    fireEvent.click(await within(sheet).findByRole('button', { name: 'Ask to make public' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'POST' && c.path === `/landings/${CARD.id}/publish`)?.body).toEqual({ public: true }));
  });

  it('opens a new landing link with the landing from Use in a link', async () => {
    mountPartner('/links/landings', ALL_LEAVES, ANSWERS, ME);
    fireEvent.click(await screen.findByRole('button', { name: 'Open Midnight Files' }));
    const sheet = await screen.findByRole('dialog', { name: 'Midnight Files' });
    fireEvent.click(await within(sheet).findByRole('button', { name: 'Use in a link' }));
    const dialog = await screen.findByRole('dialog', { name: 'New tracking link' });
    expect(within(dialog).getByRole('button', { name: 'Landing' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('shows the gallery alone with no New landing and no quota when the model is off', async () => {
    mountPartner('/links/landings', ALL_LEAVES, { ...ANSWERS, 'GET /landings/builder': BUILDER_LLM_OFF, 'GET /landings': { rows: CARDS.slice(4), max: 500, canBuild: false } }, ME);
    await screen.findByRole('button', { name: 'Open Night Shift' });
    expect(screen.queryByRole('button', { name: 'New landing' })).toBeNull();
    expect(screen.queryByLabelText(/Generations today/)).toBeNull();
    expect(screen.queryByRole('group', { name: 'Scope' })).toBeNull();
  });
});
