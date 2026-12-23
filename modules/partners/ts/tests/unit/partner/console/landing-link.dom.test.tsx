/** @jsxImportSource react */
// A landing link in the partner console in jsdom: the link dialog with kind Landing (the landing,
// its variants and weights, the doors and the domain), the weight error, the edit of a saved
// placement, and the landing section of the link page with a row per variant.
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { LinkPageView } from '../../../../src/http/link-page.mts';
import { type Answers, cells, mountPartner } from '../../../support/console.tsx';
import { TAGS } from '../../../support/console/integration-pages.mts';
import { CARDS, FUNNEL, makeCard, PLACEMENT } from '../../../support/console/landing-pages.mts';
import { ALL_LEAVES, LINK_OPTIONS, makeLink, makeOverview } from '../../../support/console/partner-pages.mts';

afterEach(() => cleanup());

const CARD = makeCard();
const LINK = makeLink({ id: '0190f0f0-0000-7000-8000-00000000a011', code: 11, name: 'Midnight Files landing', kind: 'landing', offer: null });
const DOMAIN_OPTIONS = {
  rows: [
    { id: '0190f0f0-0000-7000-8000-0000000dd001', hostname: 'go.milareads.com', owner: 'yours', live: true },
    { id: '0190f0f0-0000-7000-8000-0000000dd003', hostname: 'pods.milareads.net', owner: 'yours', live: false },
  ],
};
const PAGE: LinkPageView = {
  link: LINK,
  currency: 'USD',
  counters: { newUsers: 412, returningUsers: 96, earnedMinor: 56160 },
  strip: { landsOn: { label: 'Podcast', title: 'Midnight Files', position: null }, registered: 412, day0: 206, nextDay: 103, returned: 82 },
  botId: null,
};
const ANSWERS: Answers = {
  'GET /links': { rows: [LINK], live: 1, max: 100, missingParams: 0, currency: 'USD' },
  'GET /links/options': LINK_OPTIONS,
  'GET /tags': TAGS,
  'GET /landings': { rows: CARDS, max: 500, canBuild: true },
  'GET /domains/options': DOMAIN_OPTIONS,
  'POST /links': LINK,
  [`PATCH /links/${LINK.id}`]: LINK,
  [`GET /links/${LINK.id}/landing`]: { placement: PLACEMENT },
  [`GET /links/${LINK.id}/landing/funnel`]: FUNNEL,
  [`GET /links/${LINK.id}/page`]: PAGE,
  'GET /overview': makeOverview(),
};

async function newLandingLink() {
  const calls = mountPartner('/links', ALL_LEAVES, ANSWERS);
  fireEvent.click(await screen.findByRole('button', { name: 'New link' }));
  const dialog = await screen.findByRole('dialog', { name: 'New tracking link' });
  fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'Midnight Files landing' } });
  const landing = await within(dialog).findByRole('button', { name: 'Landing' });
  await waitFor(() => expect((landing as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(landing);
  return { calls, dialog };
}

describe('Landing link', () => {
  it('makes a landing link with its variant, doors and domain in one request', async () => {
    const { calls, dialog } = await newLandingLink();
    fireEvent.change(within(dialog).getByLabelText('Landing'), { target: { value: CARD.id } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Telegram' }));
    fireEvent.change(await within(dialog).findByLabelText('Domain'), { target: { value: DOMAIN_OPTIONS.rows[0]?.id } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create link' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'POST' && c.path === '/links')).toBeTruthy());
    const body = calls.find((c) => c.method === 'POST' && c.path === '/links')?.body as { landing: unknown };
    expect(body).toMatchObject({ name: 'Midnight Files landing', kind: 'landing', target: null, domain: DOMAIN_OPTIONS.rows[0]?.id });
    expect(calls.some((c) => c.method === 'PUT')).toBe(false);
    expect(body.landing).toEqual({ door: 'telegram', secondaryDoor: null, opensIn: 'same', offerDelayS: 8, offerHours: 24, language: null, variants: [{ landingId: CARD.id, variant: 'a', weight: 100 }] });
  });

  it('offers only live landings and keeps a waiting domain from the pick', async () => {
    const { dialog } = await newLandingLink();
    const landings = within(within(dialog).getByLabelText('Landing')).getAllByRole('option').map((o) => o.textContent);
    expect(landings).toEqual(['Pick a landing', 'Midnight Files, yours, generation 2', 'Night Shift, public, generation 1']);
    const waiting = within(await within(dialog).findByLabelText('Domain')).getByRole('option', { name: 'pods.milareads.net, waiting, yours' }) as HTMLOptionElement;
    expect(waiting.disabled).toBe(true);
  });

  it('names the weight error and keeps Create off until the weights add up to 100', async () => {
    const { dialog } = await newLandingLink();
    fireEvent.change(within(dialog).getByLabelText('Landing'), { target: { value: CARD.id } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add variant' }));
    fireEvent.change(within(dialog).getByLabelText('Weight of variant 2, %'), { target: { value: '10' } });
    expect(within(dialog).getByRole('alert').textContent).toBe('The weights add up to 110%. Make them 100%.');
    expect((within(dialog).getByRole('button', { name: 'Create link' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('edits the saved placement of a landing link', async () => {
    const calls = mountPartner('/links', ALL_LEAVES, ANSWERS);
    const grid = await screen.findByRole('table', { name: 'Links' });
    fireEvent.click(within(grid).getByRole('button', { name: 'Row actions' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Edit' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit Midnight Files landing' });
    expect(((await within(dialog).findByLabelText('Weight of variant 1, %')) as HTMLInputElement).value).toBe('70');
    expect(within(dialog).getByText(PLACEMENT.address ?? '')).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText('Weight of variant 1, %'), { target: { value: '60' } });
    fireEvent.change(within(dialog).getByLabelText('Weight of variant 2, %'), { target: { value: '40' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect((calls.find((c) => c.method === 'PATCH')?.body as { landing: { variants: unknown } } | undefined)?.landing.variants).toEqual([
      { landingId: CARD.id, variant: 'a', weight: 60 },
      { landingId: CARD.id, variant: 'b', weight: 40 },
    ]));
  });

  it('draws the landing funnel and a row per variant on the link page', async () => {
    mountPartner(`/links?open=${LINK.id}`, ALL_LEAVES, ANSWERS);
    const funnel = await screen.findByRole('list', { name: 'Landing funnel' });
    expect(within(funnel).getByText('4,210')).toBeTruthy();
    const table = screen.getByRole('table', { name: 'Variants' });
    const row = within(table).getByText('Variant A').closest('tr');
    expect(cells(row)).toEqual(['Variant A', '70%', '2,950', '902', '301', '31']);
  });
});
