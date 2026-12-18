// The webhooks page `/webhooks`: the state pill of an endpoint and the add endpoint dialog.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import Webhooks from '../../../../src/console/shared/webhooks.page.tsx';
import { createMemoryHistory } from '../../../../src/react/index.mts';
import { fakeApi, meOf, preferenceRoutes, WithConsole } from '../../../support/dom.tsx';

afterEach(() => cleanup());

const FAILING = { id: 'w-1', url: 'https://hooks.example.com/orders', events: ['payments.*'], description: null, active: true, failing: true, consecutiveFailures: 4, createdAt: '2026-12-01T09:00:00.000Z' };

function mount() {
  const api = fakeApi([
    (c) => (c.method === 'GET' && c.path === '/webhooks' ? { body: { rows: [FAILING], total: 1 } } : undefined),
    (c) => (c.method === 'POST' && c.path === '/webhooks' ? { body: { secret: 'whsec_1' } } : undefined),
    preferenceRoutes,
  ]);
  render(
    <WithConsole me={meOf(['webhooks.read', 'webhooks.write'], { modules: ['webhooks'] })} client={api.client} history={createMemoryHistory('/webhooks')}>
      <Webhooks />
    </WithConsole>,
  );
  return api;
}

describe('Webhooks page', () => {
  it('shows a failing endpoint with its failure count', async () => {
    mount();
    const row = (await screen.findByText(FAILING.url)).closest('tr') as HTMLElement;
    expect(within(row).getByText(`Failing (${FAILING.consecutiveFailures})`).closest('[data-tone]')?.getAttribute('data-tone')).toBe('error');
  });

  it('adds an endpoint from the dialog and splits the events', async () => {
    const api = mount();
    await screen.findByText(FAILING.url);
    fireEvent.click(screen.getByRole('button', { name: 'Add endpoint' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add endpoint' });
    fireEvent.change(within(dialog).getByLabelText('URL'), { target: { value: 'https://hooks.example.com/users' } });
    fireEvent.change(within(dialog).getByLabelText('Events'), { target: { value: 'users.created, users.deleted' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add endpoint' }));
    await waitFor(() => expect(api.calls.find((c) => c.method === 'POST')?.body).toEqual({ url: 'https://hooks.example.com/users', events: ['users.created', 'users.deleted'] }));
    expect((await screen.findByTestId('console-new-webhook-secret')).textContent).toBe('whsec_1');
  });
});
