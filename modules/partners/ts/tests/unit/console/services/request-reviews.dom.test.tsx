/** @jsxImportSource react */
// The review sheets of the bot, bot edit and broadcast requests in the operator queue, in jsdom:
// the face and chat of a bot, the change of an edit, and what a broadcast sends with the confirm of
// its approval.
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { type Answers, cells, mountOperator } from '../../../support/console.tsx';
import { makeBot, PARTNER_REF } from '../../../support/console/bot-pages.mts';

afterEach(() => cleanup());

const row = (id: string, kind: string, label: string) => ({
  id,
  kind,
  label,
  state: 'pending',
  partner: PARTNER_REF,
  payload: {},
  requestedBy: '0190f0f0-0000-7000-8000-00000000e001',
  reviewedBy: null,
  reason: null,
  lastError: null,
  createdAt: '2026-12-14T09:40:00.000Z',
  decidedAt: null,
});

const BOT_REQ = row('0190f0f0-0000-7000-8000-00000000d101', 'partners.bot', 'Bot');
const EDIT_REQ = row('0190f0f0-0000-7000-8000-00000000d102', 'partners.bot_update', 'Bot edit');
const CAST_REQ = row('0190f0f0-0000-7000-8000-00000000d103', 'partners.broadcast', 'Broadcast');
const BOT = makeBot({ state: 'requested', username: null, name: 'Cold Case Diaries', suggestedUsername: 'coldcasediaries_bot', welcomeText: 'Cold Case Diaries reopens one case a week.', welcomeButton: 'Open the first file', note: 'Our cold case show gets its own bot.', link: null });
const CAST = {
  broadcast: { id: 'b1', state: 'requested', reach: 1610, draft: { channel: 'telegram', title: 'Midnight Files is back', body: 'Season 2 of {show}', links: ['l1', 'l2'], sendAt: '2026-12-16T18:00:00.000Z', offer: { kind: 'free_month' } } },
  words: { fallback: 'en', byLocale: { en: { title: 'Midnight Files is back', text: 'Season 2 of {show}', action: { label: 'Listen now' } } } },
  sender: 'lease-1',
  reachNow: 1842,
};
const ANSWERS: Answers = {
  'GET /partner-requests': { rows: [BOT_REQ, EDIT_REQ, CAST_REQ], total: 3 },
  [`GET /partner-requests/${BOT_REQ.id}`]: { ...BOT_REQ, detail: { bot: BOT, lease: null, pooledMatch: null } },
  [`GET /partner-requests/${EDIT_REQ.id}`]: { ...EDIT_REQ, detail: { bot: { bot: makeBot(), lease: null, pooledMatch: null }, proposed: { name: 'Midnight Files Daily', welcomeText: null, welcomeButton: null, art: { kind: 'brand', key: 'brand-2' } } } },
  [`GET /partner-requests/${CAST_REQ.id}`]: { ...CAST_REQ, detail: CAST },
  [`POST /partner-requests/${CAST_REQ.id}/approve`]: { ...CAST_REQ, state: 'approved', detail: CAST },
};
const LEAVES = ['approvals.read', 'approvals.review', 'partners.bots', 'partners.broadcasts'];

async function openSheet(label: string, index: number): Promise<HTMLElement> {
  const grid = await screen.findByRole('table', { name: 'Partner requests' });
  await within(grid).findAllByText('Mila Reads');
  fireEvent.click(within(grid).getAllByText('Mila Reads')[index] as HTMLElement);
  return screen.findByRole('dialog', { name: label });
}

describe('Request review sheets', () => {
  it('gives each kind its own badge in the queue', async () => {
    mountOperator('/partner-requests', LEAVES, ANSWERS);
    const grid = await screen.findByRole('table', { name: 'Partner requests' });
    await within(grid).findAllByText('Mila Reads');
    expect([...grid.querySelectorAll('tbody tr')].map((r) => cells(r)[0])).toEqual(['Bot', 'Bot edit', 'Broadcast']);
  });

  it('shows the face of a requested bot and the chat as a reader meets it', async () => {
    mountOperator('/partner-requests', LEAVES, ANSWERS);
    const sheet = await openSheet('Bot', 0);
    expect(await within(sheet).findByText('@coldcasediaries_bot, asked')).toBeTruthy();
    expect(within(sheet).getByText('Our cold case show gets its own bot.')).toBeTruthy();
    const chat = within(sheet).getByRole('region', { name: 'Bot preview' });
    expect(within(chat).getByText('Open the first file')).toBeTruthy();
    expect(within(sheet).getAllByText('Approve keeps the request open until the bot is live.').length).toBeGreaterThan(0);
  });

  it('shows the fields that a bot edit changes', async () => {
    mountOperator('/partner-requests', LEAVES, ANSWERS);
    const sheet = await openSheet('Bot edit', 1);
    const table = await within(sheet).findByRole('table', { name: 'Proposed change' });
    expect([...table.querySelectorAll('tbody tr')].map((r) => cells(r).slice(0, 3))).toEqual([
      ['Name', 'Midnight Files', 'Midnight Files Daily'],
      ['Art', 'Auto', 'Brand art brand-2'],
      ['Welcome', 'Hi! Tap below and play episode 1 for free.', 'Auto'],
      ['Button', 'Listen now', '-'],
    ]);
  });

  it('approves a broadcast after a confirm that names its title and reach', async () => {
    const calls = mountOperator('/partner-requests', LEAVES, ANSWERS);
    const sheet = await openSheet('Broadcast', 2);
    expect(await within(sheet).findByText('1,842 users now, 1,610 at the request')).toBeTruthy();
    expect(within(sheet).getByText('Telegram, through a partner bot')).toBeTruthy();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Approve' }));
    const ask = await screen.findByRole('alertdialog', { name: 'Send "Midnight Files is back"?' });
    expect(calls.some((c) => c.path.endsWith('/approve'))).toBe(false);
    fireEvent.click(within(ask).getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.path === `/partner-requests/${CAST_REQ.id}/approve`)).toBe(true));
  });
});
