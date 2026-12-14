/** @jsxImportSource react */
// The spend import in jsdom on the Meta export of `fixtures/spend/`: the file read in the browser,
// the campaign pick, the days outside the campaign, the rate of each day, the column mapping, and
// one write on Save only.
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { type Answers, type ConsoleCall, mountPartner } from '../../../support/console.tsx';
import { CAMPAIGN_ID, CAMPAIGN_LIST, LINK_2, makeCampaign, previewOf } from '../../../support/console/campaign-pages.mts';
import { TAGS } from '../../../support/console/integration-pages.mts';
import { ALL_LEAVES, makeLink } from '../../../support/console/partner-pages.mts';
import { spendUpload } from '../../../support/console/spend-files.mts';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

// The days of the campaign "Autumn podcasts" in meta.csv, all before the start of Winter push. Nov 3
// takes the rate of Nov 2, as a day with no stored rate does.
const PREVIEW = previewOf([
  { day: '2026-11-02', amountMinor: 2000, state: 'before' },
  { day: '2026-11-03', amountMinor: 2335, state: 'before', rateDay: '2026-11-02' },
  { day: '2026-11-04', amountMinor: 2115, state: 'before' },
]);

const ANSWERS: Answers = {
  'GET /campaigns': CAMPAIGN_LIST,
  'GET /links': { rows: [makeLink(), LINK_2], live: 2, max: 100, missingParams: 0, currency: 'USD' },
  'GET /tags': TAGS,
  'POST /campaigns/preview': PREVIEW,
  [`PUT /campaigns/${CAMPAIGN_ID}/spend`]: makeCampaign({ split: 'daily' }),
};

const writes = (calls: readonly ConsoleCall[]) => calls.filter((c) => c.method !== 'GET' && !(c.method === 'POST' && c.path === '/campaigns/preview') && !c.path.startsWith('/preferences/'));

async function openImport(): Promise<{ calls: ConsoleCall[]; dialog: HTMLElement }> {
  const calls = mountPartner('/campaigns', ALL_LEAVES, ANSWERS);
  const grid = await screen.findByRole('table', { name: 'Campaigns' });
  const row = (await within(grid).findByText('Winter push')).closest('tr') as HTMLElement;
  fireEvent.click(within(row).getByRole('button', { name: 'Row actions' }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Import spend' }));
  return { calls, dialog: await screen.findByRole('dialog', { name: 'Import spend' }) };
}

async function readMeta(dialog: HTMLElement): Promise<void> {
  fireEvent.change(within(dialog).getByLabelText('Spend file'), { target: { files: [spendUpload('meta.csv')] } });
  fireEvent.click(await within(dialog).findByLabelText('Autumn podcasts'));
  await within(dialog).findByRole('table', { name: 'Spend days' });
}

describe('SpendImportDialog', () => {
  it('names the six networks and refuses a file of another type', async () => {
    const { dialog } = await openImport();
    expect(within(dialog).getByText('PropellerAds')).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText('Spend file'), { target: { files: [new File(['x'], 'notes.pdf', { type: 'application/pdf' })] } });
    expect((await within(dialog).findByRole('alert')).textContent).toContain('The file is not a CSV, TSV, XLSX, XLS, PNG, JPEG or WebP file.');
  });

  it('shows each day outside the campaign unticked and converted at the rate of its day', async () => {
    const { dialog } = await openImport();
    await readMeta(dialog);
    const day = within(dialog).getByRole('table', { name: 'Spend days' }).querySelector('[data-day="2026-11-03"]') as HTMLElement;
    expect((within(day).getByRole('checkbox') as HTMLInputElement).checked).toBe(false);
    expect(day.textContent).toContain('Outside');
    expect(day.textContent).toContain('rate of Nov 2');
    // 23.35 EUR at 1.0512 USD each, from the preview answer.
    await waitFor(() => expect(day.textContent).toContain('$24.55'));
  });

  it('writes nothing before Save and the ticked days on Save', async () => {
    const { calls, dialog } = await openImport();
    await readMeta(dialog);
    fireEvent.click(within(dialog).getByLabelText(/^Save Nov 2/));
    fireEvent.click(within(dialog).getByLabelText(/^Save Nov 4/));
    const save = await within(dialog).findByRole('button', { name: 'Save 2 days' });
    await waitFor(() => expect((save as HTMLButtonElement).disabled).toBe(false));
    expect(writes(calls)).toEqual([]);
    fireEvent.click(save);
    await waitFor(() =>
      expect(writes(calls).map((c) => [c.method, c.path, c.body])).toEqual([
        [
          'PUT',
          `/campaigns/${CAMPAIGN_ID}/spend`,
          {
            currency: 'EUR',
            days: [
              { day: '2026-11-02', amountMinor: 2000, currency: 'EUR' },
              { day: '2026-11-04', amountMinor: 2115, currency: 'EUR' },
            ],
          },
        ],
      ]),
    );
  });

  it('asks the server for the days of the stored campaign in the file currency', async () => {
    const { calls, dialog } = await openImport();
    await readMeta(dialog);
    await waitFor(() => expect(calls.some((c) => c.path === '/campaigns/preview')).toBe(true));
    expect(calls.findLast((c) => c.path === '/campaigns/preview')?.body).toEqual({
      campaign: CAMPAIGN_ID,
      currency: 'EUR',
      split: 'daily',
      days: [
        { day: '2026-11-02', currency: 'EUR', amountMinor: 2000 },
        { day: '2026-11-03', currency: 'EUR', amountMinor: 2335 },
        { day: '2026-11-04', currency: 'EUR', amountMinor: 2115 },
      ],
    });
  });

  it('opens the column mapping with the network found from the columns', async () => {
    const { dialog } = await openImport();
    await readMeta(dialog);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Columns' }));
    expect((within(dialog).getByLabelText('Network') as HTMLSelectElement).value).toBe('meta');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Continue' }));
    expect(await within(dialog).findByRole('table', { name: 'Spend days' })).toBeTruthy();
  });

  it('prefills the network pick with PropellerAds for its export', async () => {
    const { dialog } = await openImport();
    fireEvent.change(within(dialog).getByLabelText('Spend file'), { target: { files: [spendUpload('propellerads.csv')] } });
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Columns' }));
    expect((within(dialog).getByLabelText('Network') as HTMLSelectElement).value).toBe('propellerads');
  });
});
