/** @jsxImportSource react */
// The Broadcasts page in jsdom: the requests of today against the cap, the logs with their figures,
// the live count, the checks of the composer and its picture upload, Send for approval as a saved
// draft and a request, the cap that stops it, and the switch that mounts the page.
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { type Answers, cells, mountPartner } from '../../../support/console.tsx';
import { BOT_ID, BROADCAST_OPTIONS, makeBroadcast } from '../../../support/console/bot-pages.mts';
import { ALL_LEAVES } from '../../../support/console/partner-pages.mts';

afterEach(() => cleanup());

const ON = { features: ['broadcasts'] };
const SENT = makeBroadcast();
const NEW = makeBroadcast({ id: '0190f0f0-0000-7000-8000-0000000c0002', state: 'draft', stats: null, reach: null });
const LIST = { rows: [SENT, makeBroadcast({ id: '0190f0f0-0000-7000-8000-0000000c0003', state: 'rejected', reason: 'offer ended', stats: null, draft: { channel: 'webpush', locale: 'en', title: 'Holiday free month', body: 'Free month.', criteria: {} } })], total: 2, enabled: true, quota: { perDay: 3, used: 2 } };
const ANSWERS: Answers = {
  'GET /broadcasts': LIST,
  'GET /broadcasts/options': BROADCAST_OPTIONS,
  'GET /broadcasts/templates': { rows: [] },
  'POST /broadcasts/audience': { count: 1842 },
  'POST /broadcasts/preview': { channel: 'telegram', fallback: 'en', messages: { en: { title: 'Back', text: 'Season 2 of Midnight Files starts tonight.' } }, count: 1842 },
  'POST /broadcasts': NEW,
  [`POST /broadcasts/${NEW.id}/request`]: { ...NEW, state: 'requested' },
};

describe('Broadcasts page', () => {
  it('answers not found while the broadcasts switch is off', async () => {
    mountPartner('/broadcasts', ALL_LEAVES, ANSWERS, { features: [] });
    expect(await screen.findByText('This page does not exist, or you cannot open it.')).toBeTruthy();
  });

  it('lists the logs with their progress, figures and state', async () => {
    mountPartner('/broadcasts', ALL_LEAVES, ANSWERS, ON);
    const grid = await screen.findByRole('table', { name: 'Logs' });
    const sent = (await within(grid).findByText('Episode 11 is out')).closest('tr');
    expect(cells(sent).slice(1, 8)).toEqual(['Telegram', 'Episode 11 is out', '1,402', '1,371 of 1,402', '1,371', '31', 'Sent']);
    const rejected = within(grid).getByText('Holiday free month').closest('tr');
    expect(cells(rejected)[4]).toBe('Rejected: offer ended');
    expect(screen.getByText('Requests today: 2 of 3')).toBeTruthy();
  });

  it('counts the audience of the picked bot inside the partner scope', async () => {
    const calls = mountPartner('/broadcasts', ALL_LEAVES, ANSWERS, ON);
    fireEvent.change(await screen.findByLabelText('Bot'), { target: { value: BOT_ID } });
    await waitFor(() => expect(calls.filter((c) => c.path === '/broadcasts/audience').at(-1)?.body).toEqual({ channel: 'telegram', criteria: {}, bot: BOT_ID }));
    expect((await screen.findAllByText('1,842 users')).length).toBe(2);
  });

  it('refuses an empty message and a time too close, and saves nothing', async () => {
    const calls = mountPartner('/broadcasts', ALL_LEAVES, ANSWERS, ON);
    await screen.findByLabelText('Body');
    fireEvent.click(screen.getByRole('button', { name: 'At a time' }));
    // A day of the month before the current one is in the past, so it is never five minutes ahead.
    fireEvent.click(screen.getByRole('button', { name: /^Send at \(UTC\):/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Previous month' }));
    fireEvent.click(within(document.querySelector('.lw-console-calendar-grid') as HTMLElement).getAllByRole('button').find((b) => b.getAttribute('data-out') === null) as HTMLElement);
    fireEvent.click(screen.getByRole('button', { name: 'Send for approval' }));
    expect(await screen.findByText('Write the message.')).toBeTruthy();
    expect(screen.getByText('Pick a time five minutes to 90 days ahead.')).toBeTruthy();
    expect(calls.some((c) => c.method === 'POST' && c.path === '/broadcasts')).toBe(false);
  });

  it('saves the draft and files its request on Send for approval', async () => {
    const calls = mountPartner('/broadcasts', ALL_LEAVES, ANSWERS, ON);
    fireEvent.change(await screen.findByLabelText('Title'), { target: { value: 'Midnight Files is back' } });
    fireEvent.change(screen.getByLabelText('Body'), { target: { value: 'Season 2 of' } });
    fireEvent.click(within(screen.getByRole('group', { name: 'Markup' })).getByRole('button', { name: '{show}' }));
    fireEvent.click(screen.getByRole('button', { name: 'Send for approval' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.path === `/broadcasts/${NEW.id}/request`)).toBe(true));
    expect(calls.find((c) => c.method === 'POST' && c.path === '/broadcasts')?.body).toEqual({ channel: 'telegram', criteria: {}, locale: 'en', title: 'Midnight Files is back', body: 'Season 2 of {show}' });
  });

  it('offers an upload of the picture only when the app keeps uploads', async () => {
    mountPartner('/broadcasts', ALL_LEAVES, { ...ANSWERS, 'GET /broadcasts/options': { ...BROADCAST_OPTIONS, upload: false } }, ON);
    const art = (await screen.findByLabelText('Art')) as HTMLSelectElement;
    expect([...art.options].map((o) => o.textContent)).toEqual(['No art', 'A picture address', 'Show cover']);
  });

  it('refuses a picture over 5 MB before any upload and sends no draft without the picture', async () => {
    const calls = mountPartner('/broadcasts', ALL_LEAVES, ANSWERS, ON);
    fireEvent.change(await screen.findByLabelText('Art'), { target: { value: 'upload' } });
    const big = new File([new Uint8Array(8)], 'cover.png', { type: 'image/png' });
    Object.defineProperty(big, 'size', { value: 5 * 1024 * 1024 + 1 });
    fireEvent.change(screen.getByLabelText('Picture'), { target: { files: [big] } });
    expect(await screen.findByText('The picture is larger than 5 MB.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Body'), { target: { value: 'Season 2 tonight' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send for approval' }));
    expect(await screen.findByText('Upload the picture first.')).toBeTruthy();
    expect(calls.some((c) => c.path === '/broadcasts/art' || (c.method === 'POST' && c.path === '/broadcasts'))).toBe(false);
  });

  it('keeps Send for approval off once the daily cap is reached', async () => {
    mountPartner('/broadcasts', ALL_LEAVES, { ...ANSWERS, 'GET /broadcasts': { ...LIST, quota: { perDay: 3, used: 3 } } }, ON);
    const send = await screen.findByRole('button', { name: 'Send for approval' });
    expect((send as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('Requests today: 3 of 3')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save draft' })).toBeTruthy();
  });

  it('shows the logs without the composer to a member who only reads', async () => {
    mountPartner('/broadcasts', ['broadcasts.read'], ANSWERS, ON);
    expect(await screen.findByRole('table', { name: 'Logs' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Send for approval' })).toBeNull();
  });
});
