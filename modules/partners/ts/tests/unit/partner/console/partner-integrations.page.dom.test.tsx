/** @jsxImportSource react */
// The Integrations page of the partner console in jsdom: the grid of integrations, the Tags filter,
// the row editor of tags, Rotate secret shown once, and the operator view through the twin route.
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { type Answers, cells, mountOperator, mountPartner, TENANT } from '../../../support/console.tsx';
import { INTEGRATIONS, META_ID, POSTBACKS_ID, TAGS } from '../../../support/console/integration-pages.mts';
import { ALL_LEAVES, GOALS, KINDS, makeLink, makePartnerView } from '../../../support/console/partner-pages.mts';

afterEach(() => cleanup());

const LINKS = { rows: [makeLink()], live: 1, max: 100, missingParams: 0, currency: 'USD' };
const ANSWERS: Answers = {
  'GET /integrations': INTEGRATIONS,
  'GET /tags': TAGS,
  'GET /links': LINKS,
  'GET /events/kinds': KINDS,
  'GET /goals': GOALS,
  [`POST /integrations/${POSTBACKS_ID}/rotate`]: { secret: 'lwpb_newSecretShownOnce' },
  'PUT /tags/rows': { rows: [{ id: 'tag-new', name: 'winter' }] },
};

describe('Integrations page', () => {
  it('draws one row per integration with its type, postbacks, goals and links', async () => {
    mountPartner('/integrations', ALL_LEAVES, ANSWERS);
    const grid = await screen.findByRole('table', { name: 'Integrations' });
    const meta = (await within(grid).findByText('Meta winter ads')).closest('tr');
    expect(cells(meta).slice(1, 8)).toEqual(['Meta winter ads TEST', '+', 'Meta Pixel + Conversions APIPixel id 1184620937451206', '-', '1', 'c1', 'None']);
    const tracker = within(grid).getByText('Mila tracker').closest('tr');
    expect(cells(tracker)[4]).toBe('1 postbackGET');
    expect(screen.getByText('2 active')).toBeTruthy();
  });

  it('keeps the rows that carry the tag of the Tags filter', async () => {
    mountPartner('/integrations', ALL_LEAVES, ANSWERS);
    const grid = await screen.findByRole('table', { name: 'Integrations' });
    await within(grid).findByText('Meta winter ads');
    fireEvent.change(screen.getByLabelText('Tags'), { target: { value: 'tracker' } });
    await waitFor(() => expect(within(grid).queryByText('Meta winter ads')).toBeNull());
    expect(within(grid).getByText('Mila tracker')).toBeTruthy();
  });

  it('creates a tag on a row from the row editor', async () => {
    const calls = mountPartner('/integrations', ALL_LEAVES, ANSWERS);
    const grid = await screen.findByRole('table', { name: 'Integrations' });
    const row = (await within(grid).findByText('Meta winter ads')).closest('tr') as HTMLElement;
    fireEvent.click(within(row).getByRole('button', { name: '+' }));
    const editor = await screen.findByRole('dialog', { name: 'Tags of Meta winter ads' });
    fireEvent.change(within(editor).getByLabelText('Search or add a tag'), { target: { value: 'winter' } });
    fireEvent.click(within(editor).getByRole('button', { name: 'Create "winter"' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'PUT' && c.path === '/tags/rows')?.body).toEqual({ kind: 'integrations', rowId: META_ID, names: ['winter'] }));
  });

  it('shows a rotated signing secret once after a confirm', async () => {
    mountPartner('/integrations', ALL_LEAVES, ANSWERS);
    const grid = await screen.findByRole('table', { name: 'Integrations' });
    const row = (await within(grid).findByText('Mila tracker')).closest('tr') as HTMLElement;
    fireEvent.click(within(row).getByRole('button', { name: 'Row actions' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rotate secret' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm' }));
    const dialog = await screen.findByRole('dialog', { name: 'Signing secret' });
    expect(within(dialog).getByTestId('secret-value').textContent).toBe('lwpb_newSecretShownOnce');
  });

  it('hides the writes from a member without integrations.write', async () => {
    mountPartner('/integrations', ['integrations.read', 'links.read'], ANSWERS);
    await screen.findByRole('table', { name: 'Integrations' });
    expect(screen.queryByRole('button', { name: 'Create integration' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Setup guide' })).toBeTruthy();
  });

  it('shows the integrations of a partner to the operator through the twin route', async () => {
    const base = '/partners/mila-reads';
    const twin = Object.fromEntries(Object.entries(ANSWERS).map(([k, v]) => [k.replace(' /', ` ${base}/`), v]));
    const calls = mountOperator(`${base}/integrations`, ['partners.read', 'partners.write'], { [`GET ${base}`]: makePartnerView({ tenantId: TENANT }), ...twin });
    const grid = await screen.findByRole('table', { name: 'Integrations' });
    expect(await within(grid).findByText('Mila tracker')).toBeTruthy();
    expect(calls.some((c) => c.path === `${base}/integrations`)).toBe(true);
  });
});
