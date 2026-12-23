/** @jsxImportSource react */
// The link dialog in jsdom: a new bot link, the search of the target picker, the offer fields, the
// parameter rows, what keeps Save off, and the addresses of a saved link.
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { LinkView } from '../../../../src/http/links.mts';
import { INTEGRATION_REFUSALS } from '../../../../src/partner/console/integrations-data.tsx';
import { LINK_REFUSALS } from '../../../../src/partner/console/link-dialog.tsx';
import { type Answers, mountPartner } from '../../../support/console.tsx';
import { TAGS } from '../../../support/console/integration-pages.mts';
import { BOT_ID, BOTS } from '../../../support/console/bot-pages.mts';
import { ALL_LEAVES, LINK_OPTIONS, makeLink } from '../../../support/console/partner-pages.mts';

afterEach(() => cleanup());

const ANSWERS: Answers = {
  'GET /links': { rows: [makeLink()], live: 1, max: 100, missingParams: 0, currency: 'USD' },
  'GET /links/options': LINK_OPTIONS,
  'GET /tags': TAGS,
  'GET /bots': BOTS,
  'POST /links': makeLink(),
  [`POST /bots/${BOT_ID}/links`]: { id: 'l2', code: 11, name: 'Spring', urls: [] },
};

type Opened = { calls: ReturnType<typeof mountPartner>; dialog: HTMLElement };

async function newLink(features: string[], more: Answers = {}): Promise<Opened> {
  const calls = mountPartner('/links', ALL_LEAVES, { ...ANSWERS, ...more }, { features });
  fireEvent.click(await screen.findByRole('button', { name: 'New link' }));
  return { calls, dialog: await screen.findByRole('dialog', { name: 'New tracking link' }) };
}

async function editLink(link: LinkView, more: Answers = {}): Promise<Opened> {
  const calls = mountPartner('/links', ALL_LEAVES, { ...ANSWERS, 'GET /links': { rows: [link], live: 1, max: 100, missingParams: 0, currency: 'USD' }, ...more });
  fireEvent.click(within(await screen.findByRole('table', { name: 'Links' })).getByRole('button', { name: 'Row actions' }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Edit' }));
  return { calls, dialog: await screen.findByRole('dialog', { name: `Edit ${link.name}` }) };
}

const nameIt = (dialog: HTMLElement): boolean => fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'Spring' } });
const createButton = (dialog: HTMLElement): HTMLButtonElement => within(dialog).getByRole('button', { name: 'Create link' });
const posted = (calls: Opened['calls']): unknown => calls.find((c) => c.method === 'POST' && c.path === '/links')?.body;

describe('LinkDialog', () => {
  it('makes a bot link through the picked live bot', async () => {
    const { calls, dialog } = await newLink(['bots']);
    fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'Spring' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Bot' }));
    const pick = await within(dialog).findByLabelText('Bot');
    await waitFor(() => expect(within(pick).getAllByRole('option').map((o) => o.textContent)).toEqual(['Pick a bot', 'Midnight Files, @midnightfiles_bot']));
    fireEvent.change(pick, { target: { value: BOT_ID } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create link' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'POST' && c.path === `/bots/${BOT_ID}/links`)?.body).toEqual({ name: 'Spring' }));
    expect(calls.some((c) => c.method === 'POST' && c.path === '/links')).toBe(false);
  });

  it('searches the items of a target on the server and keeps the picked one', async () => {
    const { calls, dialog } = await newLink([], { 'GET /links/targets': { rows: [{ key: 'p21', title: 'Long Road' }], picked: null } });
    nameIt(dialog);
    fireEvent.change(within(dialog).getByLabelText('Opens'), { target: { value: 'podcast' } });
    expect(createButton(dialog).disabled).toBe(true);
    const field = within(dialog).getByRole('combobox', { name: 'Podcast' });
    fireEvent.change(field, { target: { value: 'road' } });
    await waitFor(() => expect(calls.some((c) => c.path === '/links/targets' && c.query.q === 'road')).toBe(true));
    fireEvent.click(await within(dialog).findByRole('option', { name: 'Long Road' }));
    fireEvent.click(createButton(dialog));
    await waitFor(() => expect(posted(calls)).toMatchObject({ target: { kind: 'podcast', key: 'p21' } }));
  });

  it('shows the item of a saved link that the first items do not hold', async () => {
    const link = makeLink({ target: { kind: 'podcast', key: 'p21' } });
    const { calls, dialog } = await editLink(link, { 'GET /links/targets': { rows: [{ key: 'p1', title: 'Night Shift' }], picked: { key: 'p21', title: 'Long Road' } } });
    await waitFor(() => expect((within(dialog).getByRole('combobox', { name: 'Podcast' }) as HTMLInputElement).value).toBe('Long Road'));
    expect(calls.find((c) => c.path === '/links/targets')?.query).toMatchObject({ key: 'p21' });
  });

  it('takes the offer by its fields and keeps Create off until each is right', async () => {
    const { calls, dialog } = await newLink([]);
    nameIt(dialog);
    fireEvent.change(within(dialog).getByLabelText('Offer'), { target: { value: 'free_month' } });
    expect(createButton(dialog).disabled).toBe(true);
    const days = within(dialog).getByLabelText('Days');
    fireEvent.change(days, { target: { value: '90' } });
    expect(createButton(dialog).disabled).toBe(true);
    fireEvent.change(days, { target: { value: '7' } });
    fireEvent.click(createButton(dialog));
    await waitFor(() => expect(posted(calls)).toMatchObject({ offer: { kind: 'free_month', fields: { days: 7 }, limit: null } }));
  });

  it('removes a parameter, and keeps Create off while one has no name or a name of ours', async () => {
    const { calls, dialog } = await newLink([]);
    nameIt(dialog);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add parameter' }));
    expect(createButton(dialog).disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText('Name of parameter 2'), { target: { value: 'ref' } });
    expect(within(dialog).getByText('The link reads ref itself. Take another name.')).toBeTruthy();
    expect(createButton(dialog).disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText('Name of parameter 2'), { target: { value: 'sub1' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove parameter 1' }));
    fireEvent.click(createButton(dialog));
    await waitFor(() => expect(posted(calls)).toMatchObject({ params: [{ name: 'sub1', enabled: true, required: false }] }));
  });

  it('names each address in plain words and follows the parameters as they change', async () => {
    const { dialog } = await editLink(makeLink());
    const list = within(dialog).getByRole('list', { name: 'Addresses' });
    expect(within(list).getByText('Mini App')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add parameter' }));
    fireEvent.change(within(dialog).getByLabelText('Name of parameter 2'), { target: { value: 'sub1' } });
    expect(within(list).getByText('https://t.me/podcasts_bot/app?startapp=p_abc__p_sub1-{sub1}__c_{click_id}')).toBeTruthy();
  });

  it('warns when the Mini App address is longer than Telegram takes', async () => {
    const { dialog } = await editLink(makeLink({ faces: [{ kind: 'miniapp', url: `https://t.me/podcasts_bot?startapp=${'r'.repeat(500)}` }] }));
    expect(within(dialog).getByText('The Mini App address is too long: 514 characters after startapp, and Telegram takes 512. Remove a parameter.')).toBeTruthy();
  });

  it('says how long a click id the bot chat address takes, and names the address on the link domain', async () => {
    const bot = { kind: 'bot' as const, url: 'https://t.me/podcasts_bot?start=r_0123456789' };
    const { dialog } = await editLink(makeLink({ faces: [bot, { kind: 'botProxied', url: 'https://go.partner.test/go/r_0123456789/chat' }] }));
    expect(within(dialog).getByText('The bot chat address takes a click id of 48 characters at most. With a longer one Telegram drops the whole address. Use the bot chat address on the link domain: it keeps the link.')).toBeTruthy();
  });

  it('names the refusal of a link that is the default link of a bot', () => {
    expect(LINK_REFUSALS['partners.link.bot_default']).toBe('A bot uses this link as its default link. Delete the bot first.');
    expect(INTEGRATION_REFUSALS['partners.postback.port']).toBe('The address names a port. Use the standard port of https.');
  });

  it('keeps the bot kind off while the bots switch is off', async () => {
    const { dialog } = await newLink([]);
    expect((within(dialog).getByRole('button', { name: 'Bot' }) as HTMLButtonElement).disabled).toBe(true);
  });
});
