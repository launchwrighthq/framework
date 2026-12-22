// The API keys page `/api-keys`: the create sheet with the name and the scope chips, the key shown
// once, and the empty state with its action.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import ApiKeys from '../../../../src/console/shared/api-keys.page.tsx';
import { createMemoryHistory } from '../../../../src/react/index.mts';
import { alertsAfterRefusal, fakeApi, meOf, preferenceRoutes, refusePost, type Route, Toasts, WithConsole } from '../../../support/dom.tsx';

afterEach(() => cleanup());

const KEY = { id: 'k-1', name: 'Nightly export', prefix: 'lw_k1', scopes: ['audit.read'], lastUsedAt: null, revokedAt: null, createdAt: '2026-12-01T09:00:00.000Z' };
const SECRET = 'lw_k2_secretvalue';

function mount(keys: unknown[], first: Route[] = []) {
  const api = fakeApi([
    ...first,
    (c) => (c.method === 'GET' && c.path === '/api-keys' ? { body: keys } : undefined),
    (c) => (c.method === 'POST' && c.path === '/api-keys' ? { body: { key: SECRET, record: { ...KEY, id: 'k-2' } } } : undefined),
    preferenceRoutes,
  ]);
  render(
    <WithConsole me={meOf(['console.keys.read', 'console.keys.write', 'audit.read'])} client={api.client} history={createMemoryHistory('/api-keys')}>
      <ApiKeys />
      <Toasts />
    </WithConsole>,
  );
  return api;
}

describe('API keys page', () => {
  it('creates a key in the sheet and shows it once', async () => {
    const api = mount([KEY]);
    await screen.findByText(KEY.name);
    fireEvent.click(screen.getByRole('button', { name: 'Create key' }));
    const sheet = await screen.findByRole('dialog', { name: 'New API key' });
    fireEvent.change(within(sheet).getByLabelText('Name'), { target: { value: 'Status page' } });
    fireEvent.click(within(within(sheet).getByRole('group', { name: 'Scopes' })).getByRole('button', { name: 'audit.read' }));
    fireEvent.click(within(sheet).getByRole('button', { name: 'Create key' }));
    await waitFor(() => expect(api.calls.find((c) => c.method === 'POST')?.body).toEqual({ name: 'Status page', scopes: ['audit.read'] }));
    expect((await screen.findByTestId('console-new-key')).textContent).toBe(SECRET);
  });

  it('shows a refused key once in the sheet and keeps the input', async () => {
    mount([KEY], [refusePost('/api-keys', 'api.key.not-held')]);
    fireEvent.click(await screen.findByRole('button', { name: 'Create key' }));
    const sheet = await screen.findByRole('dialog', { name: 'New API key' });
    expect(sheet.getAttribute('data-side')).toBe('right');
    fireEvent.change(within(sheet).getByLabelText('Name'), { target: { value: 'Status page' } });
    fireEvent.click(within(within(sheet).getByRole('group', { name: 'Scopes' })).getByRole('button', { name: 'audit.read' }));
    fireEvent.click(within(sheet).getByRole('button', { name: 'Create key' }));
    expect(await alertsAfterRefusal(sheet)).toEqual(['A key can only have leaves that you hold.']);
    expect(within(sheet).getByLabelText<HTMLInputElement>('Name').value).toBe('Status page');
  });

  it('offers the first key on an empty list', async () => {
    mount([]);
    const empty = (await screen.findByText('No API key yet')).closest('.lw-console-empty') as HTMLElement;
    expect(empty.querySelector('.lw-empty-state__icon svg[data-icon="key-round"]')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Create the first key' }));
    expect(await screen.findByRole('dialog', { name: 'New API key' })).toBeTruthy();
  });
});
