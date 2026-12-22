// The llm pages: a new price needs a reason and posts the rates, a prompt version shows its hashes
// and posts the new text with a reason, and a reader sees no write form.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import LlmCalls from '../../../../src/console/platform/llm-calls.page.tsx';
import LlmPrices from '../../../../src/console/platform/llm-prices.page.tsx';
import LlmPrompts from '../../../../src/console/platform/llm-prompts.page.tsx';
import { createMemoryHistory } from '../../../../src/react/index.mts';
import { alertsAfterRefusal, fakeApi, meOf, preferenceRoutes, refusePost, type Route, Toasts, WithConsole } from '../../../support/dom.tsx';

afterEach(() => cleanup());

const PRICE = {
  driver: 'anthropic',
  model: 'm1',
  effectiveFrom: '2026-01-01T00:00:00.000Z',
  inputUsdPerMtok: 5,
  outputUsdPerMtok: 25,
  cacheReadUsdPerMtok: null,
  cacheWriteUsdPerMtok: null,
  usdPerImage: null,
  usdPerKchars: null,
  usdPerMinute: null,
  source: '',
  inForce: true,
};

function mountPrices(permissions: string[], first: Route[] = []) {
  const api = fakeApi([
    ...first,
    preferenceRoutes,
    (c) => (c.method === 'GET' && c.path === '/llm/prices' ? { body: { rows: [PRICE], total: 1 } } : undefined),
    (c) => (c.method === 'POST' && c.path === '/llm/prices' ? { body: { ...PRICE, id: 'anthropic/m1', reason: 'cut' } } : undefined),
  ]);
  render(
    <WithConsole me={meOf(permissions, { modules: ['llm'] })} client={api.client} history={createMemoryHistory('/llm/prices')}>
      <LlmPrices />
      <Toasts />
    </WithConsole>,
  );
  return api;
}

describe('LLM prices page', () => {
  it('asks for a reason, then posts the rates with the reason', async () => {
    const api = mountPrices(['console.enter', 'llm.prices.read', 'llm.prices.write']);
    await screen.findByText('m1');
    fireEvent.click(screen.getByRole('button', { name: 'New rate' }));
    const sheet = await screen.findByRole('dialog', { name: 'New rate' });
    fireEvent.change(within(sheet).getByLabelText('Driver'), { target: { value: 'anthropic' } });
    fireEvent.change(within(sheet).getByLabelText('Model'), { target: { value: 'm1' } });
    fireEvent.change(within(sheet).getByLabelText('Input, USD per million tokens'), { target: { value: '4' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Add rate' }));
    expect(await within(sheet).findByText('Give the reason for the change')).toBeTruthy();
    expect(api.calls.some((c) => c.method === 'POST')).toBe(false);
    fireEvent.change(within(sheet).getByLabelText('Reason'), { target: { value: 'price cut' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Add rate' }));
    await waitFor(() => expect(api.calls.some((c) => c.method === 'POST')).toBe(true));
    const post = api.calls.find((c) => c.method === 'POST');
    expect(post?.body).toEqual({
      driver: 'anthropic',
      model: 'm1',
      inputUsdPerMtok: 4,
      outputUsdPerMtok: null,
      cacheReadUsdPerMtok: null,
      cacheWriteUsdPerMtok: null,
      usdPerImage: null,
      usdPerKchars: null,
      usdPerMinute: null,
      reason: 'price cut',
    });
  });

  it('shows a refused rate once in the sheet and keeps the input', async () => {
    mountPrices(['llm.prices.read', 'llm.prices.write'], [refusePost('/llm/prices', 'llm.prices.global')]);
    fireEvent.click(await screen.findByRole('button', { name: 'New rate' }));
    const sheet = await screen.findByRole('dialog', { name: 'New rate' });
    expect(sheet.getAttribute('data-side')).toBe('right');
    fireEvent.change(within(sheet).getByLabelText('Driver'), { target: { value: 'anthropic' } });
    fireEvent.change(within(sheet).getByLabelText('Model'), { target: { value: 'm1' } });
    fireEvent.change(within(sheet).getByLabelText('Reason'), { target: { value: 'price cut' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Add rate' }));
    expect(await alertsAfterRefusal(sheet)).toEqual(['The price table is shared by every tenant. Ask for llm.prices.write in a global role.']);
    expect(within(sheet).getByLabelText<HTMLInputElement>('Reason').value).toBe('price cut');
  });

  it('shows no form to a reader', async () => {
    mountPrices(['console.enter', 'llm.prices.read']);
    await screen.findByText('m1');
    expect(screen.queryByRole('button', { name: 'New rate' })).toBeNull();
  });
});

const CALL = {
  id: 'c1',
  startedAt: '2026-01-01T00:00:00.000Z',
  task: 'summarize',
  profile: 'default',
  driver: 'anthropic',
  model: 'm1',
  chainPosition: 0,
  attempt: 1,
  status: 'ok',
  inputTokens: 10,
  outputTokens: 4096,
  latencyMs: 900,
  costUsd: null,
  promptName: null,
  promptHash: null,
  tenantId: null,
  errorKind: null,
  stopReason: 'max_tokens',
};

describe('LLM calls page', () => {
  it('shows the stop reason of a call in its own column', async () => {
    const api = fakeApi([
      preferenceRoutes,
      (c) => (c.method === 'GET' && c.path === '/llm/calls' ? { body: { rows: [CALL], total: 1 } } : undefined),
    ]);
    render(
      <WithConsole me={meOf(['console.enter', 'llm.calls.read'], { modules: ['llm'] })} client={api.client} history={createMemoryHistory('/llm/calls')}>
        <LlmCalls />
      </WithConsole>,
    );
    const table = await screen.findByRole('table', { name: 'LLM calls' });
    const row = (await within(table).findByText(CALL.task)).closest('tr');
    const column = within(table).getAllByRole('columnheader').findIndex((h) => h.textContent === 'Stop reason');
    expect(column).toBeGreaterThanOrEqual(0);
    expect(row?.querySelectorAll('td')[column]?.textContent).toBe(CALL.stopReason);
  });
});

describe('Prompts page', () => {
  it('shows the refusal of the folder read with a retry button', async () => {
    const api = fakeApi([
      (c) =>
        c.method === 'GET' && c.path === '/llm/prompts'
          ? { status: 403, body: { error: { code: 'llm.prompts.global', message: 'The prompt folder is shared by every tenant' } } }
          : undefined,
    ]);
    render(
      <WithConsole me={meOf(['console.enter', 'llm.prompts.read'], { modules: ['llm'] })} client={api.client} history={createMemoryHistory('/llm/prompts')}>
        <LlmPrompts />
      </WithConsole>,
    );
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('The rows could not load: The prompt folder is shared by every tenant');
    expect(within(alert).getByRole('button', { name: 'Try again' })).toBeTruthy();
  });


  it('opens the versions of a file and posts a new version with a reason', async () => {
    const api = fakeApi([
      (c) =>
        c.method === 'GET' && c.path === '/llm/prompts'
          ? {
              body: {
                overrides: true,
                rows: [{ path: 'demo/_tail.prompt', kind: 'fragment', name: null, hash: null, usedBy: ['demo/greet'], version: 0, onDisk: true, faults: [] }],
                total: 1,
              },
            }
          : undefined,
      (c) =>
        c.method === 'GET' && c.path === '/llm/prompts/versions'
          ? { body: { path: c.search.get('path'), kind: 'fragment', versions: [{ version: 0, createdAt: null, body: 'Bye.', hashes: { 'demo/greet': 'abcdefabcdef' }, current: true, faults: [] }] } }
          : undefined,
      (c) => (c.method === 'POST' && c.path === '/llm/prompts/versions' ? { body: { id: 'demo/_tail.prompt', version: 1, hashes: {}, reason: 'r' } } : undefined),
    ]);
    render(
      <WithConsole me={meOf(['console.enter', 'llm.prompts.read', 'llm.prompts.write'], { modules: ['llm'] })} client={api.client} history={createMemoryHistory('/llm/prompts')}>
        <LlmPrompts />
      </WithConsole>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Versions' }));
    expect(await screen.findByText('demo/greet abcdefabcdef')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Text'), { target: { value: 'See you.' } });
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'warmer' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save version' }));
    await waitFor(() => expect(api.calls.some((c) => c.method === 'POST')).toBe(true));
    expect(api.calls.find((c) => c.method === 'POST')?.body).toEqual({ path: 'demo/_tail.prompt', body: 'See you.', reason: 'warmer' });
  });
});
