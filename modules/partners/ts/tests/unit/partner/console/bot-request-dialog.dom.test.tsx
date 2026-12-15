/** @jsxImportSource react */
// The bot request form in jsdom: the checks of each field before a send, the live username check,
// the art file limits and crop, and the body of the request.
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ART_LIMITS, cropRect, fileRefusal } from '../../../../src/partner/console/bot-art.tsx';
import { type Answers, mountPartner } from '../../../support/console.tsx';
import { BOTS, makeBot } from '../../../support/console/bot-pages.mts';
import { ALL_LEAVES } from '../../../support/console/partner-pages.mts';

afterEach(() => cleanup());

const BOTS_ON = { features: ['bots'] };
const FREE = { state: 'free', requested: false };

async function openForm(answers: Answers): Promise<{ calls: ReturnType<typeof mountPartner>; form: HTMLElement }> {
  const calls = mountPartner('/links/bots', ALL_LEAVES, { 'GET /bots': BOTS, ...answers }, BOTS_ON);
  await screen.findByRole('table', { name: 'Bots' });
  fireEvent.click(screen.getAllByRole('button', { name: 'Request a bot' })[0] as HTMLElement);
  return { calls, form: await screen.findByRole('dialog', { name: 'Request a bot' }) };
}

const type = (form: HTMLElement, label: string, value: string): void => {
  fireEvent.change(within(form).getByLabelText(label), { target: { value } });
};

describe('Bot request form', () => {
  it('names each wrong field and sends nothing', async () => {
    const { calls, form } = await openForm({ 'GET /bots/username': FREE });
    type(form, 'Bot name', 'Mi');
    type(form, 'Username', 'midnight');
    fireEvent.change(within(form).getByLabelText('Welcome message'), { target: { value: 'custom' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Send request' }));
    expect(await within(form).findByText('A bot name has 3 to 64 characters.')).toBeTruthy();
    expect(within(form).getByText('5 to 32 Latin letters, digits or _, starting with a letter and ending in bot.')).toBeTruthy();
    expect(within(form).getByText('A custom welcome needs a text.')).toBeTruthy();
    expect(calls.some((c) => c.method === 'POST' && c.path === '/bots')).toBe(false);
  });

  it('refuses a username that Telegram holds after the live check', async () => {
    const { calls, form } = await openForm({ 'GET /bots/username': { state: 'taken', requested: false } });
    type(form, 'Username', '@truecrimehour_bot');
    expect(await within(form).findByText('Taken on Telegram. Try another username.')).toBeTruthy();
    expect(calls.find((c) => c.path === '/bots/username')?.query.u).toBe('truecrimehour_bot');
  });

  it('sends the face, the username without @ and the note', async () => {
    const { calls, form } = await openForm({ 'GET /bots/username': FREE, 'POST /bots': makeBot({ state: 'requested' }) });
    type(form, 'Bot name', 'Midnight Files');
    type(form, 'Username', '@midnightfiles_bot');
    expect(await within(form).findByText('Available')).toBeTruthy();
    fireEvent.change(within(form).getByLabelText('Welcome message'), { target: { value: 'custom' } });
    type(form, 'Text', 'Hi! Play episode 1 for free.');
    type(form, 'Button', 'Listen now');
    type(form, 'Note for the reviewer (optional)', 'For our channel.');
    fireEvent.click(within(form).getByRole('button', { name: 'Send request' }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'POST' && c.path === '/bots')?.body).toEqual({
        name: 'Midnight Files',
        welcomeText: 'Hi! Play episode 1 for free.',
        welcomeButton: 'Listen now',
        art: null,
        suggestedUsername: 'midnightfiles_bot',
        note: 'For our channel.',
      }),
    );
  });

  it('shows the custom welcome in the chat preview', async () => {
    const { form } = await openForm({ 'GET /bots/username': FREE });
    fireEvent.change(within(form).getByLabelText('Welcome message'), { target: { value: 'custom' } });
    type(form, 'Text', 'Tap below to listen.');
    type(form, 'Button', 'Listen now');
    const preview = within(form).getByRole('region', { name: 'Bot preview' });
    expect(within(preview).getByText('Tap below to listen.')).toBeTruthy();
    expect(within(preview).getByText('Listen now')).toBeTruthy();
  });

  it('offers the brand arts of the product as Brand art 1 to n and sends the picked key', async () => {
    const arts = { rows: [{ key: 'night-sky', title: 'Night sky', imageUrl: 'https://cdn.example.com/a.jpg' }, { key: 'city', title: 'City', imageUrl: 'https://cdn.example.com/b.jpg' }] };
    const { calls, form } = await openForm({ 'GET /bots/username': FREE, 'GET /bots/brand-arts': arts, 'POST /bots': makeBot({ state: 'requested' }) });
    type(form, 'Bot name', 'Midnight Files');
    type(form, 'Username', 'midnightfiles_bot');
    expect(await within(form).findByText('Available')).toBeTruthy();
    fireEvent.change(within(form).getByLabelText('Welcome art'), { target: { value: 'brand' } });
    const select = (await within(form).findByLabelText('Brand art')) as HTMLSelectElement;
    expect([...select.options].map((o) => o.textContent)).toEqual(['Pick an art', 'Brand art 1', 'Brand art 2']);
    fireEvent.change(select, { target: { value: 'city' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Send request' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'POST' && c.path === '/bots')?.body).toMatchObject({ art: { kind: 'brand', key: 'city' } }));
  });

  it('refuses an art file over its limit before any upload', async () => {
    const { calls, form } = await openForm({ 'GET /bots/username': FREE });
    fireEvent.change(within(form).getByLabelText('Welcome art'), { target: { value: 'upload' } });
    const big = new File([new Uint8Array(8)], 'cover.png', { type: 'image/png' });
    Object.defineProperty(big, 'size', { value: ART_LIMITS.photoBytes + 1 });
    fireEvent.change(within(form).getByLabelText('Picture or video'), { target: { files: [big] } });
    expect(await within(form).findByText('The picture is larger than 5 MB.')).toBeTruthy();
    expect(calls.some((c) => c.path === '/bots/art')).toBe(false);
  });
});

describe('fileRefusal', () => {
  it('refuses a video over 20 MB and a file of another type', () => {
    expect(fileRefusal({ type: 'video/mp4', size: ART_LIMITS.videoBytes + 1 })).toBe('The video is larger than 20 MB.');
    expect(fileRefusal({ type: 'image/gif', size: 10 })).toBe('Pick a JPEG, PNG or WebP picture, or an MP4 video.');
    expect(fileRefusal({ type: 'video/mp4', size: ART_LIMITS.videoBytes })).toBeNull();
  });
});

describe('cropRect', () => {
  it('keeps a centred 16 by 9 frame that shrinks with the zoom', () => {
    expect(cropRect(1920, 1920, 1)).toEqual({ sx: 0, sy: 420, sw: 1920, sh: 1080 });
    expect(cropRect(1920, 1080, 2)).toEqual({ sx: 480, sy: 270, sw: 960, sh: 540 });
  });
});
