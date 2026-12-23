// The composer: the form layout with its preview and footer, the audience fields and their live
// count, the translation draft, the send time, and the body of a new campaign.
import type { ConsoleClient, Query } from '@launchwrighthq/console/react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { bodyOf, Composer, type Draft } from '../../../../src/console/services/broadcast.page.tsx';
import { makeWords } from '../../../../src/testing/index.mts';
import { fakeConsole, WithConsole } from '../../../support/console.tsx';

afterEach(() => cleanup());

const OPTIONS = {
  criteria: [
    { key: 'locales', label: 'Locale is one of' },
    { key: 'tenants', label: 'Belongs to one of the tenants' },
  ],
  channels: ['telegram', 'in-app'],
  translate: true,
  abtests: false,
};

function show(extra: Record<string, unknown> = {}) {
  const api = fakeConsole({
    '/broadcasts/options': OPTIONS,
    '/broadcasts/templates': { rows: [] },
    'POST /broadcasts/audience/count': { count: 42 },
    ...extra,
  });
  const view = render(
    <WithConsole client={api.client} path="/broadcasts/new">
      <Composer id="new" />
    </WithConsole>,
  );
  return { ...api, container: view.container };
}

const lastCount = (calls: ReturnType<typeof show>['calls']) => calls.filter((c) => c.path === '/broadcasts/audience/count').at(-1)?.body;

describe('Composer', () => {
  it('draws the kit block instead of the form while the campaign reads', async () => {
    const id = '0190f0f0-0000-7000-8000-0000000000c1';
    const api = fakeConsole({ '/broadcasts/options': OPTIONS, '/broadcasts/templates': { rows: [] } });
    const client: ConsoleClient = {
      ...api.client,
      get: <T,>(path: string, query?: Query, signal?: AbortSignal): Promise<T> => (path === `/broadcasts/${id}` ? new Promise<T>(() => undefined) : api.client.get<T>(path, query, signal)),
    };
    const { container } = render(
      <WithConsole client={client} path={`/broadcasts/${id}`}>
        <Composer id={id} />
      </WithConsole>,
    );
    await waitFor(() => expect(api.calls.some((c) => c.path === '/broadcasts/templates')).toBe(true));
    expect(container.querySelector('.lw-block-skeleton[aria-busy="true"]')).not.toBeNull();
    expect(screen.queryByRole('form', { name: 'Composer' })).toBeNull();
  });

  it('lays the form out in cards beside the phone preview, with no fieldset and no native date input', async () => {
    const { container } = show();
    await screen.findByRole('form', { name: 'Composer' });
    expect(container.querySelector('.lw-console-form-layout[data-aside="true"] .lw-console-form-aside .lw-console-phone')).not.toBeNull();
    expect([...container.querySelectorAll('.lw-console-form-section h2')].map((h) => h.textContent)).toEqual(['The message', 'When', 'Who gets it']);
    expect(container.querySelector('fieldset')).toBeNull();
    expect(container.querySelector('input[type="date"], input[type="datetime-local"]')).toBeNull();
  });

  it('shows the typed message in the phone preview, with a counter under the text', async () => {
    const { container } = show();
    fireEvent.change(await screen.findByLabelText('Title'), { target: { value: 'New this week' } });
    fireEvent.change(screen.getByLabelText('Text'), { target: { value: 'Hello' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add button' }));
    fireEvent.change(screen.getByLabelText('Button label'), { target: { value: 'Open' } });
    const phone = container.querySelector('.lw-console-phone') as HTMLElement;
    expect([phone.querySelector('.lw-console-phone-title')?.textContent, phone.querySelector('.lw-console-phone-body')?.textContent, phone.querySelector('.lw-console-phone-button')?.textContent]).toEqual(['New this week', 'Hello', 'Open']);
    expect(screen.getByText('5 / 4096')).toBeTruthy();
  });

  it('picks the channels as chips', async () => {
    show();
    const chips = await screen.findByRole('group', { name: 'Channels' });
    fireEvent.click(within(chips).getByRole('button', { name: 'telegram' }));
    expect(within(chips).getByRole('button', { name: 'telegram' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('shows the live count of the audience and the criteria as chips', async () => {
    const api = show();
    await waitFor(() => expect(api.container.querySelector('.lw-broadcast-reach p')?.textContent).toBe('42 people match.'));
    expect(lastCount(api.calls)).toEqual({ criteria: {} });
    expect(within(screen.getByRole('list', { name: 'Audience' })).getAllByRole('listitem').map((c) => c.textContent)).toEqual(['Everyone']);
  });

  it('writes the typed locales into the criteria and counts them', async () => {
    const api = show();
    fireEvent.change(await screen.findByLabelText('Locales'), { target: { value: 'en, de' } });
    expect(within(screen.getByRole('list', { name: 'Audience' })).getAllByRole('listitem').map((c) => c.textContent)).toEqual(['Locale en, de']);
    await waitFor(() => expect(lastCount(api.calls)).toEqual({ criteria: { locales: ['en', 'de'] } }));
  });

  it('edits a criterion with no field in the JSON editor', async () => {
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'JSON' }));
    const box = screen.getByLabelText('Criteria');
    fireEvent.change(box, { target: { value: '{"tenants": ["0190f0f0-0000-7000-8000-000000000001"]}' } });
    expect(within(screen.getByRole('list', { name: 'Audience' })).getAllByRole('listitem').map((c) => c.textContent)).toEqual(['Belongs to one of the tenants']);
    fireEvent.click(screen.getByRole('button', { name: 'Fields' }));
    expect(screen.getByLabelText('Criteria')).toBeTruthy();
  });

  it('fills the other locales with the translation drafts', async () => {
    const api = show({ 'POST /broadcasts/translate': { drafts: { de: { text: 'Hallo' } } } });
    fireEvent.change(await screen.findByLabelText('Text'), { target: { value: 'Hello' } });
    fireEvent.change(screen.getByLabelText('Add a locale'), { target: { value: 'de' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add locale' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Translate from en' }));
    await waitFor(() => expect((screen.getByLabelText('Text') as HTMLTextAreaElement).value).toBe('Hallo'));
    fireEvent.click(within(screen.getByRole('group', { name: 'Language' })).getByRole('button', { name: 'en (fallback)' }));
    expect((screen.getByLabelText('Text') as HTMLTextAreaElement).value).toBe('Hello');
    expect(api.calls.find((c) => c.path === '/broadcasts/translate')?.body).toEqual({ from: 'en', to: ['de'], message: { text: 'Hello' } });
  });

  it('keeps Schedule off until a time is picked in the kit date control', async () => {
    show();
    const schedule = (await screen.findByRole('button', { name: 'Schedule' })) as HTMLButtonElement;
    expect(schedule.disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'At a time' }));
    const field = screen.getByRole('textbox', { name: 'Send at (UTC)' });
    expect(screen.getByRole('button', { name: 'Send now' })).toBeTruthy();
    fireEvent.change(field, { target: { value: '2027-01-05 18:45' } });
    fireEvent.blur(field);
    expect(schedule.disabled).toBe(false);
    expect(screen.getByText('2027-01-05 18:45 UTC')).toBeTruthy();
  });

  it('saves a new draft with the body of the form', async () => {
    const api = show({ 'POST /broadcasts': { id: '0190f0f0-0000-7000-8000-0000000000c9' } });
    fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'Weekend picks' } });
    fireEvent.click(within(screen.getByRole('group', { name: 'Channels' })).getByRole('button', { name: 'in-app' }));
    fireEvent.change(screen.getByLabelText('Text'), { target: { value: 'Five picks for your weekend.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    await waitFor(() =>
      expect(api.calls.find((c) => c.method === 'POST' && c.path === '/broadcasts')?.body).toEqual({
        name: 'Weekend picks',
        channels: ['in-app'],
        audience: { criteria: {} },
        words: makeWords({ en: 'Five picks for your weekend.' }),
        abtest: null,
        groupWords: null,
        sendAt: null,
      }),
    );
  });
});

describe('bodyOf', () => {
  it('builds the campaign body and drops an empty button, title and picture', () => {
    const draft: Draft = {
      name: 'News',
      channels: ['telegram'],
      criteria: '{"locales":["de"]}',
      words: { fallback: 'en', byLocale: { en: { text: 'Hi', title: '', image: '', action: { label: '', url: '' } } } },
      abtest: '',
      groupWords: '',
      sendAt: '',
    };
    expect(bodyOf(draft)).toEqual({
      body: { name: 'News', channels: ['telegram'], audience: { criteria: { locales: ['de'] } }, words: makeWords({ en: 'Hi' }), abtest: null, groupWords: null, sendAt: null },
    });
    expect(bodyOf({ ...draft, sendAt: '2099-01-01T09:00' })).toMatchObject({ body: { sendAt: '2099-01-01T09:00:00.000Z' } });
  });

  it('names the field whose JSON does not parse', () => {
    const draft: Draft = { name: 'x', channels: [], criteria: '{', words: makeWords({ en: 'x' }), abtest: '', groupWords: '', sendAt: '' };
    expect(bodyOf(draft)).toMatchObject({ error: expect.stringMatching(/^Criteria: /) });
  });
});
