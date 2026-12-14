/** @jsxImportSource react */
// The bot kind of the link dialog in jsdom: a new link of kind bot picks a live bot and opens it.
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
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
  [`POST /bots/${BOT_ID}/links`]: { id: 'l2', code: 11, name: 'Spring', urls: [] },
};

async function newLink(features: string[]): Promise<{ calls: ReturnType<typeof mountPartner>; dialog: HTMLElement }> {
  const calls = mountPartner('/links', ALL_LEAVES, ANSWERS, { features });
  fireEvent.click(await screen.findByRole('button', { name: 'New link' }));
  return { calls, dialog: await screen.findByRole('dialog', { name: 'New tracking link' }) };
}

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

  it('keeps the bot kind off while the bots switch is off', async () => {
    const { dialog } = await newLink([]);
    expect((within(dialog).getByRole('button', { name: 'Bot' }) as HTMLButtonElement).disabled).toBe(true);
  });
});
