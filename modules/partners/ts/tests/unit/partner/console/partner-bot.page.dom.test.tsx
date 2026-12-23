/** @jsxImportSource react */
// The bot page in jsdom: the readers and link figures, the users per day, the bot links, the chat
// preview, the BotFather checklist, a new bot link, and Edit as a bot_update request.
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { type Answers, mountPartner } from '../../../support/console.tsx';
import { BOT_ID, BOT_PAGE, CHECKLIST, makeBot } from '../../../support/console/bot-pages.mts';
import { PAYMENT_KEYS, withoutKeys } from '../../../support/console/hidden-figures.mts';
import { ALL_LEAVES } from '../../../support/console/partner-pages.mts';

afterEach(() => cleanup());

const BOTS_ON = { features: ['bots'] };
const ANSWERS: Answers = {
  [`GET /bots/${BOT_ID}`]: BOT_PAGE,
  [`GET /bots/${BOT_ID}/checklist`]: CHECKLIST,
  [`PATCH /bots/${BOT_ID}`]: { ...makeBot(), requestId: 'req-edit' },
  [`POST /bots/${BOT_ID}/links`]: { id: 'l2', code: 11, name: 'Episode 12 post', urls: [] },
};
const URL = `/links/bots/${BOT_ID}`;

describe('Bot page', () => {
  it('shows the readers, the link figures and the default link with its address', async () => {
    mountPartner(URL, ALL_LEAVES, ANSWERS, BOTS_ON);
    const readers = await screen.findByRole('group', { name: 'Readers' });
    expect(within(readers).getByText('1,148')).toBeTruthy();
    const links = screen.getByRole('table', { name: 'Bot links' });
    expect(within(links).getByText('Default')).toBeTruthy();
    expect(within(links).getByText('https://t.me/midnightfiles_bot?start=c9')).toBeTruthy();
    expect(within(screen.getByRole('region', { name: 'Bot preview' })).getByText('Listen now')).toBeTruthy();
  });

  it('draws the users per day and counts the paying and played-first people', async () => {
    mountPartner(URL, ALL_LEAVES, ANSWERS, BOTS_ON);
    expect(await screen.findByRole('img', { name: 'Users of the bot per UTC day' })).toBeTruthy();
    const figures = screen.getByRole('group', { name: 'Bot figures' });
    expect(within(figures).getByText('Paying')).toBeTruthy();
    expect(within(figures).getByText(String(BOT_PAGE.paying))).toBeTruthy();
    expect(within(figures).getByText('Played first')).toBeTruthy();
    expect(within(figures).getByText(String(BOT_PAGE.playedFirst))).toBeTruthy();
  });

  it('draws no Paying figure for an answer without it', async () => {
    mountPartner(URL, ALL_LEAVES, { ...ANSWERS, [`GET /bots/${BOT_ID}`]: withoutKeys(BOT_PAGE, PAYMENT_KEYS) }, BOTS_ON);
    const figures = await screen.findByRole('group', { name: 'Bot figures' });
    expect(within(figures).getByText('Played first')).toBeTruthy();
    expect(within(figures).queryByText('Paying')).toBeNull();
  });

  it('lists each BotFather row with its state', async () => {
    mountPartner(URL, ALL_LEAVES, ANSWERS, BOTS_ON);
    fireEvent.click(await screen.findByRole('button', { name: 'BotFather' }));
    const list = await screen.findByRole('list', { name: 'BotFather checklist' });
    expect([...list.querySelectorAll('li')].map((li) => li.textContent)).toEqual([
      'Main Mini AppBot Settings > Configure Mini AppDone',
      'Description pictureEdit Bot > Edit Description PictureTo do',
      'Media previewsBot Settings > Configure Mini App > PreviewsTelegram did not answer',
    ]);
  });

  it('sends an edit of a live bot with the whole face and keeps the username', async () => {
    const calls = mountPartner(URL, ALL_LEAVES, ANSWERS, BOTS_ON);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    const form = await screen.findByRole('dialog', { name: 'Edit Midnight Files' });
    fireEvent.change(within(form).getByLabelText('Bot name'), { target: { value: 'Midnight Files Daily' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Send for review' }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'PATCH' && c.path === `/bots/${BOT_ID}`)?.body).toEqual({
        name: 'Midnight Files Daily',
        welcomeText: 'Hi! Tap below and play episode 1 for free.',
        welcomeButton: 'Listen now',
        art: null,
        note: null,
      }),
    );
  });

  it('hides Edit while an edit of the bot waits for review', async () => {
    const pending = { ...BOT_PAGE, bot: makeBot({ pendingEdit: { name: 'Mila Nightly', welcomeText: null, welcomeButton: null, art: null, requestId: 'req-edit' } }) };
    mountPartner(URL, ALL_LEAVES, { ...ANSWERS, [`GET /bots/${BOT_ID}`]: pending }, BOTS_ON);
    expect(await screen.findByText('An edit waits for review: Mila Nightly.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
  });

  it('makes a new link that opens the bot', async () => {
    const calls = mountPartner(URL, ALL_LEAVES, ANSWERS, BOTS_ON);
    fireEvent.click(await screen.findByRole('button', { name: 'New link' }));
    const dialog = await screen.findByRole('dialog', { name: 'New link of Midnight Files' });
    fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'Episode 12 post' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create link' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'POST' && c.path === `/bots/${BOT_ID}/links`)?.body).toEqual({ name: 'Episode 12 post' }));
  });
});
