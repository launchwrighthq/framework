// The composer: the live count of the audience, the translation draft, and the body of a new campaign.
import type { ConsoleClient, Query } from '@launchwrighthq/console/react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { bodyOf, Composer, type Draft } from '../../../../src/console/services/broadcast.page.tsx';
import { makeWords } from '../../../../src/testing/index.mts';
import { fakeConsole, WithConsole } from '../../../support/console.tsx';

afterEach(() => cleanup());

const OPTIONS = { criteria: [{ key: 'locales', label: 'Locale is one of' }], channels: ['telegram', 'in-app'], translate: true, abtests: false };

function show(extra: Record<string, unknown> = {}) {
  const api = fakeConsole({
    '/broadcasts/options': OPTIONS,
    '/broadcasts/templates': { rows: [] },
    'POST /broadcasts/audience/count': { count: 42 },
    ...extra,
  });
  render(
    <WithConsole client={api.client} path="/broadcasts/new">
      <Composer id="new" />
    </WithConsole>,
  );
  return api;
}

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

  it('shows the live count of the audience', async () => {
    const api = show();
    expect(await screen.findByText('42 people match.')).toBeTruthy();
    expect(api.calls.find((c) => c.path === '/broadcasts/audience/count')?.body).toEqual({ criteria: {} });
  });

  it('fills the other locales with the translation drafts', async () => {
    const api = show({ 'POST /broadcasts/translate': { drafts: { de: { text: 'Hallo' } } } });
    fireEvent.change(await screen.findByLabelText('Text (en)'), { target: { value: 'Hello' } });
    fireEvent.change(screen.getByLabelText('Add a locale'), { target: { value: 'de' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add locale' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Translate from en' }));
    await waitFor(() => expect((screen.getByLabelText('Text (de)') as HTMLTextAreaElement).value).toBe('Hallo'));
    expect(api.calls.find((c) => c.path === '/broadcasts/translate')?.body).toEqual({ from: 'en', to: ['de'], message: { text: 'Hello' } });
  });
});

describe('bodyOf', () => {
  it('builds the campaign body and drops an empty button', () => {
    const draft: Draft = {
      name: 'News',
      channels: ['telegram'],
      criteria: '{"locales":["de"]}',
      words: { fallback: 'en', byLocale: { en: { text: 'Hi', action: { label: '', url: '' } } } },
      abtest: '',
      groupWords: '',
      sendAt: '',
    };
    expect(bodyOf(draft)).toEqual({
      body: { name: 'News', channels: ['telegram'], audience: { criteria: { locales: ['de'] } }, words: makeWords({ en: 'Hi' }), abtest: null, groupWords: null },
    });
  });

  it('names the field whose JSON does not parse', () => {
    const draft: Draft = { name: 'x', channels: [], criteria: '{', words: makeWords({ en: 'x' }), abtest: '', groupWords: '', sendAt: '' };
    expect(bodyOf(draft)).toMatchObject({ error: expect.stringMatching(/^Criteria: /) });
  });
});
