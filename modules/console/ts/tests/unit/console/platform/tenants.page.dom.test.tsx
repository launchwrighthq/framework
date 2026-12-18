// The tenants page `/tenants`: the status pill and the new tenant dialog.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import Tenants from '../../../../src/console/platform/tenants.page.tsx';
import { createMemoryHistory } from '../../../../src/react/index.mts';
import { fakeApi, meOf, preferenceRoutes, WithConsole } from '../../../support/dom.tsx';

afterEach(() => cleanup());

const TENANT = { id: 't-1', slug: 'maple-books', name: 'Maple Books', status: 'suspended', createdAt: '2026-12-01T09:00:00.000Z' };

function mount() {
  const api = fakeApi([
    (c) => (c.method === 'GET' && c.path === '/tenants' ? { body: { rows: [TENANT], total: 1 } } : undefined),
    (c) => (c.method === 'POST' && c.path === '/tenants' ? { body: { ...TENANT, id: 't-2', slug: 'oak-press', name: 'Oak Press', status: 'active' } } : undefined),
    preferenceRoutes,
  ]);
  render(
    <WithConsole me={meOf(['tenancy.read', 'tenancy.write'], { modules: ['tenancy'] })} client={api.client} history={createMemoryHistory('/tenants')}>
      <Tenants />
    </WithConsole>,
  );
  return api;
}

describe('Tenants page', () => {
  it('shows a suspended tenant with an error pill', async () => {
    mount();
    const row = (await screen.findByText(TENANT.name)).closest('tr') as HTMLElement;
    expect(within(row).getByText('suspended').closest('[data-tone]')?.getAttribute('data-tone')).toBe('error');
  });

  it('creates a tenant in the new tenant dialog', async () => {
    const api = mount();
    await screen.findByText(TENANT.name);
    fireEvent.click(screen.getByRole('button', { name: 'New tenant' }));
    const dialog = await screen.findByRole('dialog', { name: 'New tenant' });
    fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'Oak Press' } });
    fireEvent.change(within(dialog).getByLabelText('Slug'), { target: { value: 'oak-press' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create tenant' }));
    await waitFor(() => expect(api.calls.find((c) => c.method === 'POST')?.body).toEqual({ slug: 'oak-press', name: 'Oak Press' }));
  });
});
