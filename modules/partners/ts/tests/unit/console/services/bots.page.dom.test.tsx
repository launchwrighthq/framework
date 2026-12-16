/** @jsxImportSource react */
// The operator Bots page in jsdom: the bots with their activation track and standing, the pool,
// and the sheet of a bot: create link, assign a free bot, a failed step with Retry, and delete.
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { type Answers, cells, mountOperator } from '../../../support/console.tsx';
import { OPERATOR_BOTS, POOL, REQUESTED_ID, reviewOf, WAITING_ID } from '../../../support/console/bot-pages.mts';

afterEach(() => cleanup());

const [LIVE, FAILED, REQUESTED] = OPERATOR_BOTS.rows as [(typeof OPERATOR_BOTS.rows)[number], (typeof OPERATOR_BOTS.rows)[number], (typeof OPERATOR_BOTS.rows)[number]];
const LINK = 'https://t.me/newbot/podcasts_manager_bot/coldcasediaries_bot?name=Cold+Case+Diaries';
const ANSWERS: Answers = {
  'GET /partner-bots': OPERATOR_BOTS,
  'GET /partner-bots/pool': POOL,
  [`GET /partner-bots/${WAITING_ID}`]: reviewOf(FAILED),
  [`GET /partner-bots/${REQUESTED_ID}`]: reviewOf(REQUESTED),
  [`POST /partner-bots/${REQUESTED_ID}/create`]: { link: LINK, review: { ...reviewOf(REQUESTED), bot: { ...REQUESTED, state: 'approved' } } },
  [`POST /partner-bots/${WAITING_ID}/retry`]: reviewOf(LIVE),
};
const LEAVES = ['partners.bots', 'approvals.review'];

async function openRow(name: string): Promise<HTMLElement> {
  const grid = await screen.findByRole('table', { name: 'Partner bots' });
  fireEvent.click(await within(grid).findByText(name));
  return screen.findByRole('dialog', { name });
}

describe('Operator Bots page', () => {
  it('draws each bot with its partner, its steps and where it stands', async () => {
    const calls = mountOperator('/partner-bots', LEAVES, ANSWERS);
    const grid = await screen.findByRole('table', { name: 'Partner bots' });
    const failed = (await within(grid).findByText('Northbeam Weekly')).closest('tr');
    expect(cells(failed)[3]).toBe('Commands failed');
    expect(within(grid).getByRole('list', { name: 'Activation of Northbeam Weekly: 3 of 7 steps' })).toBeTruthy();
    expect(cells(within(grid).getByText('Cold Case Diaries').closest('tr'))[3]).toBe('New request');
    expect(screen.getByText('Free in the pool: 1')).toBeTruthy();
    expect(calls.find((c) => c.path === '/partner-bots')?.query.filter).toBe('open');
  });

  it('approves a request and shows the creation link of the manager', async () => {
    const calls = mountOperator('/partner-bots', LEAVES, ANSWERS);
    const sheet = await openRow('Cold Case Diaries');
    fireEvent.click(await within(sheet).findByRole('button', { name: 'Approve and create' }));
    expect(await within(sheet).findByText(LINK)).toBeTruthy();
    expect(within(sheet).getByRole('link', { name: 'Open Telegram' }).getAttribute('href')).toBe(LINK);
    expect(calls.some((c) => c.method === 'POST' && c.path === `/partner-bots/${REQUESTED_ID}/create`)).toBe(true);
  });

  it("shows a failed step with Telegram's answer and runs Retry", async () => {
    const calls = mountOperator('/partner-bots', LEAVES, ANSWERS);
    const sheet = await openRow('Northbeam Weekly');
    expect(await within(sheet).findByText('setMyCommands answered 429 Too Many Requests: retry after 30 s.')).toBeTruthy();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.path === `/partner-bots/${WAITING_ID}/retry`)).toBe(true));
  });

  it('shows the photo error of a profile step that passed without the photo', async () => {
    const note = 'telegram.profile.photo_format: The profile photo is image/png, and Telegram takes a static profile photo only as a JPEG.';
    const steps = { done: ['token', 'webhook', 'profile', 'commands'], failed: { step: 'menu', message: 'setChatMenuButton answered 502.' }, photo: { message: note } };
    const row = { ...FAILED, lease: { state: 'attached', creatingBy: null, botId: '7002', steps } };
    mountOperator('/partner-bots', LEAVES, { ...ANSWERS, [`GET /partner-bots/${WAITING_ID}`]: reviewOf(row) });
    const sheet = await openRow('Northbeam Weekly');
    expect(await within(sheet).findByText(`Photo not set: ${note}`)).toBeTruthy();
  });

  it('assigns a free bot of the pool to an approved bot that waits', async () => {
    const waiting = { ...REQUESTED, state: 'approved' as const, lease: null };
    const calls = mountOperator('/partner-bots', LEAVES, { ...ANSWERS, [`GET /partner-bots/${REQUESTED_ID}`]: reviewOf(waiting), [`POST /partner-bots/${REQUESTED_ID}/assign`]: reviewOf(waiting) });
    const sheet = await openRow('Cold Case Diaries');
    fireEvent.click(await within(sheet).findByRole('button', { name: 'Assign' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'POST' && c.path === `/partner-bots/${REQUESTED_ID}/assign`)?.body).toEqual({ telegramBotId: '7010' }));
  });
});
