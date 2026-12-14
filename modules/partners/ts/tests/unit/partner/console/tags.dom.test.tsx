/** @jsxImportSource react */
// The Manage tags dialog in jsdom, opened from the Links page: the rows of each kind per tag, a new
// tag, and a delete that asks first.
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { type Answers, cells, mountPartner } from '../../../support/console.tsx';
import { TAG_ID, TAGS } from '../../../support/console/integration-pages.mts';
import { ALL_LEAVES, LINK_OPTIONS, makeLink } from '../../../support/console/partner-pages.mts';

afterEach(() => cleanup());

const ANSWERS: Answers = {
  'GET /links': { rows: [makeLink()], live: 1, max: 100, missingParams: 0, currency: 'USD' },
  'GET /links/options': LINK_OPTIONS,
  'GET /tags': TAGS,
  'POST /tags': { id: 'tag-3', name: 'spring' },
  [`DELETE /tags/${TAG_ID}`]: { removed: { links: 0, integrations: 1, campaigns: 0 } },
};

async function openDialog(): Promise<HTMLElement> {
  fireEvent.click(await screen.findByRole('button', { name: 'Manage tags' }));
  return screen.findByRole('dialog', { name: 'Manage tags' });
}

describe('ManageTagsDialog', () => {
  it('counts the links and the integrations of each tag', async () => {
    mountPartner('/links', ALL_LEAVES, ANSWERS);
    const dialog = await openDialog();
    const row = (await within(dialog).findByText('q4')).closest('tr');
    expect(cells(row).slice(0, 3)).toEqual(['q4', '1', '2']);
  });

  it('adds a tag that the search names', async () => {
    const calls = mountPartner('/links', ALL_LEAVES, ANSWERS);
    const dialog = await openDialog();
    fireEvent.change(within(dialog).getByLabelText('Search or add a tag'), { target: { value: 'spring' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add "spring"' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'POST' && c.path === '/tags')?.body).toEqual({ name: 'spring' }));
  });

  it('deletes a tag only after the confirm', async () => {
    const calls = mountPartner('/links', ALL_LEAVES, ANSWERS);
    const dialog = await openDialog();
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Delete tracker' }));
    const confirm = await screen.findByRole('alertdialog');
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false);
    fireEvent.click(within(confirm).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'DELETE' && c.path === `/tags/${TAG_ID}`)).toBe(true));
  });

  it('offers no Manage tags to a member without links.write', async () => {
    mountPartner('/links', ['links.read'], ANSWERS);
    await screen.findByRole('table', { name: 'Links' });
    expect(screen.queryByRole('button', { name: 'Manage tags' })).toBeNull();
  });
});
