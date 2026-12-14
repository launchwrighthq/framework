/** @jsxImportSource react */
// The campaign dialog in jsdom: an even budget in euros with its rate and USD total, the leads
// warning with a better start, the overlap refusal, the days of a daily campaign in a coin, and
// Archive after a confirm.
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { type Answers, mountPartner } from '../../../support/console.tsx';
import { CAMPAIGN_ID, CAMPAIGN_LIST, LINK_2, makeCampaign, previewOf } from '../../../support/console/campaign-pages.mts';
import { TAGS } from '../../../support/console/integration-pages.mts';
import { ALL_LEAVES, makeLink } from '../../../support/console/partner-pages.mts';

afterEach(() => cleanup());

const ANSWERS: Answers = {
  'GET /campaigns': CAMPAIGN_LIST,
  'GET /links': { rows: [makeLink(), LINK_2], live: 2, max: 100, missingParams: 0, currency: 'USD' },
  'GET /tags': TAGS,
  'POST /campaigns/preview': previewOf([{ day: '2026-12-14', amountMinor: 150000 }]),
  'POST /campaigns': makeCampaign(),
  [`POST /campaigns/${CAMPAIGN_ID}/archive`]: makeCampaign({ status: 'archived' }),
};

async function openNew(answers: Answers = {}) {
  const calls = mountPartner('/campaigns', ALL_LEAVES, { ...ANSWERS, ...answers });
  fireEvent.click(await screen.findByRole('button', { name: 'New campaign' }));
  const dialog = await screen.findByRole('dialog', { name: 'New campaign' });
  return { calls, dialog };
}

function pick(dialog: HTMLElement, label: string, typed: string, option: string): void {
  const box = within(dialog).getByRole('combobox', { name: label });
  fireEvent.click(box);
  fireEvent.change(box, { target: { value: typed } });
  fireEvent.click(within(dialog).getByRole('option', { name: option }));
}

async function fillEven(dialog: HTMLElement): Promise<void> {
  fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'Winter giveaway' } });
  await waitFor(() => expect(within(dialog).getByRole('combobox', { name: 'Add a link' })).toBeTruthy());
  pick(dialog, 'Add a link', 'Instagram', 'c5 Instagram bio');
  fireEvent.click(within(dialog).getByRole('switch', { name: 'Live' }));
  fireEvent.change(within(dialog).getByLabelText('Start'), { target: { value: '2026-12-14' } });
  fireEvent.change(within(dialog).getByLabelText('End'), { target: { value: '2026-12-14' } });
  fireEvent.change(within(dialog).getByLabelText('Budget'), { target: { value: '1,500.00' } });
  pick(dialog, 'Currency', 'EUR', 'EUR, Euro');
}

describe('CampaignDialog', () => {
  it('makes a campaign spread evenly over a budget in euros', async () => {
    const { calls, dialog } = await openNew();
    await fillEven(dialog);
    const total = within(dialog).getByLabelText('Total spend');
    // 1500.00 EUR at 1.0512 USD each, from the preview answer.
    await waitFor(() => expect(within(total).getByText('$1,576.80')).toBeTruthy());
    expect(within(total).getByText('€1,500.00 at 1 EUR = 1.0512 USD')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create' }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'POST' && c.path === '/campaigns')?.body).toEqual({
        name: 'Winter giveaway',
        linkIds: [LINK_2.id],
        startsOn: '2026-12-14',
        endsOn: '2026-12-14',
        currency: 'EUR',
        split: 'even',
        amountMinor: '150000',
      }),
    );
  });

  it('offers the first lead day as the start when only earlier days hold leads', async () => {
    const leads = { inDays: 0, before: { leads: 38, firstDay: '2026-12-10', lastDay: '2026-12-13' } };
    const { dialog } = await openNew({ 'POST /campaigns/preview': previewOf([{ day: '2026-12-14', amountMinor: 150000 }], leads) });
    await fillEven(dialog);
    fireEvent.click(await within(dialog).findByRole('button', { name: /^Start on Dec 10/ }));
    await waitFor(() => expect((within(dialog).getByLabelText('Start') as HTMLInputElement).value).toBe('2026-12-10'));
  });

  it('shows the overlap refusal of the server under the links', async () => {
    const message = 'A link is in the campaign Winter push on some of these days.';
    const refused = Response.json({ error: { code: 'partners.campaign.overlap', message } }, { status: 409 });
    const { dialog } = await openNew({ 'POST /campaigns': refused });
    await fillEven(dialog);
    await waitFor(() => expect((within(dialog).getByRole('button', { name: 'Create' }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create' }));
    expect(await within(within(dialog).getByRole('group', { name: 'Links' })).findByText(message)).toBeTruthy();
  });

  it('sends the typed days of a daily campaign in nanotons', async () => {
    const { calls, dialog } = await openNew();
    await fillEven(dialog);
    fireEvent.change(within(dialog).getByLabelText('Split'), { target: { value: 'daily' } });
    pick(dialog, 'Currency', 'TON', 'TON, Toncoin');
    fireEvent.change(within(dialog).getByLabelText('Spend on Dec 14, TON'), { target: { value: '8.40' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'POST' && c.path === '/campaigns')?.body).toMatchObject({ currency: 'TON', split: 'daily', days: [{ day: '2026-12-14', amountMinor: '8400000000' }] }));
  });

  it('shows the stored days of a daily campaign and sends them back with the changed one', async () => {
    const daily = makeCampaign({
      split: 'daily',
      startsOn: '2026-12-12',
      endsOn: '2026-12-14',
      amountMinor: '0',
      spendDays: [
        { day: '2026-12-12', currency: 'EUR', amountMinor: '1000' },
        { day: '2026-12-13', currency: 'EUR', amountMinor: '2550' },
        { day: '2026-12-14', currency: 'EUR', amountMinor: '400' },
      ],
    });
    const calls = mountPartner('/campaigns', ALL_LEAVES, { ...ANSWERS, 'GET /campaigns': { ...CAMPAIGN_LIST, rows: [daily] }, [`PATCH /campaigns/${CAMPAIGN_ID}`]: daily });
    const grid = await screen.findByRole('table', { name: 'Campaigns' });
    const row = (await within(grid).findByText('Winter push')).closest('tr') as HTMLElement;
    fireEvent.click(within(row).getByRole('button', { name: 'Row actions' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Edit' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit campaign' });
    expect((within(dialog).getByLabelText('Spend on Dec 13, EUR') as HTMLInputElement).value).toBe('25.50');
    fireEvent.change(within(dialog).getByLabelText('Spend on Dec 14, EUR'), { target: { value: '5' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'PATCH' && c.path === `/campaigns/${CAMPAIGN_ID}`)?.body).toMatchObject({
        split: 'daily',
        currency: 'EUR',
        days: [
          { day: '2026-12-12', amountMinor: '1000' },
          { day: '2026-12-13', amountMinor: '2550' },
          { day: '2026-12-14', amountMinor: '500' },
        ],
      }),
    );
  });

  it('archives a campaign after a confirm', async () => {
    const calls = mountPartner('/campaigns', ALL_LEAVES, ANSWERS);
    const grid = await screen.findByRole('table', { name: 'Campaigns' });
    const row = (await within(grid).findByText('Winter push')).closest('tr') as HTMLElement;
    fireEvent.click(within(row).getByRole('button', { name: 'Row actions' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Edit' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit campaign' });
    expect((within(dialog).getByLabelText('Spent so far') as HTMLInputElement).value).toBe('2283.00');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Archive' }));
    fireEvent.click((await screen.findAllByRole('button', { name: 'Archive' })).at(-1) as HTMLElement);
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.path === `/campaigns/${CAMPAIGN_ID}/archive`)).toBe(true));
  });
});
