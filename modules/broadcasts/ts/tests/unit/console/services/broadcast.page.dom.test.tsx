// The composer: the live count of the audience, the translation draft, and the body of a new campaign.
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
