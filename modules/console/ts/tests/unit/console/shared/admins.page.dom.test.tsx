// The operators page `/admins`: each operator as a person with a role pill, and the add operator sheet.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import Admins from '../../../../src/console/shared/admins.page.tsx';
import { createMemoryHistory } from '../../../../src/react/index.mts';
import { alertsAfterRefusal, fakeApi, meOf, preferenceRoutes, refusePost, type Route, Toasts, WithConsole } from '../../../support/dom.tsx';

afterEach(() => cleanup());

const ADA = '0190f0f0-aaaa-7000-8000-00000000beef';
const KEY = 'api key';
const ROLE = { id: '0190f0f0-0000-7000-8000-0000000000r1', slug: 'admin', label: 'Admin', tenantId: null, global: true };

function mount(first: Route[] = []) {
  const api = fakeApi([
    ...first,
    (c) => (c.method === 'GET' && c.path === '/admins' ? { body: { rows: [{ userId: ADA, roles: [ROLE] }, { userId: KEY, roles: [{ ...ROLE, global: false }] }], total: 2 } } : undefined),
    (c) => (c.method === 'GET' && c.path === `/users/${ADA}` ? { body: { id: ADA, email: 'ada@example.com', displayName: 'Ada Marlowe' } } : undefined),
    (c) => (c.method === 'GET' && c.path.startsWith('/users/') ? { status: 400, body: { error: { code: 'api.input.invalid', message: 'bad id' } } } : undefined),
    (c) => (c.method === 'GET' && c.path === '/roles' ? { body: { rows: [{ ...ROLE, id: '0190f0f0-0000-7000-8000-000000000001', permissions: [], owner: false }], catalogue: [] } } : undefined),
    (c) => (c.method === 'POST' && c.path === '/admins/assign' ? { body: { userId: 'u-9', roleId: '0190f0f0-0000-7000-8000-000000000001' } } : undefined),
    preferenceRoutes,
  ]);
  render(
    <WithConsole me={meOf(['roles.read', 'roles.assign', 'users.read'])} client={api.client} history={createMemoryHistory('/admins')}>
      <Admins />
      <Toasts />
    </WithConsole>,
  );
  return api;
}

describe('Admins page', () => {
  it('shows a known operator as a person with a role pill', async () => {
    mount();
    const row = (await screen.findByText('Ada Marlowe')).closest('tr') as HTMLElement;
    expect(within(row).getByText('ada@example.com')).toBeTruthy();
    expect(within(row).getByText('Admin').closest('[data-tone]')?.getAttribute('data-tone')).toBe('primary');
  });

  it('shows an id that auth does not know with a copy button', async () => {
    mount();
    const row = (await screen.findByTitle(KEY)).closest('tr') as HTMLElement;
    expect(within(row).getByRole('button', { name: `Copy ${KEY}` })).toBeTruthy();
  });

  it('shows a refused role once in the sheet and keeps the input', async () => {
    mount([refusePost('/admins/assign', 'rbac.assign.not-held')]);
    fireEvent.click(await screen.findByRole('button', { name: 'Add operator' }));
    const sheet = await screen.findByRole('dialog', { name: 'Add operator' });
    expect(sheet.getAttribute('data-side')).toBe('right');
    fireEvent.change(within(sheet).getByLabelText('User id'), { target: { value: 'u-9' } });
    await within(sheet).findByRole('option', { name: 'Admin' });
    fireEvent.change(within(sheet).getByLabelText('Role'), { target: { value: '0190f0f0-0000-7000-8000-000000000001' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Add operator' }));
    expect(await alertsAfterRefusal(sheet)).toEqual(['You can only give a role whose leaves you hold.']);
    expect(within(sheet).getByLabelText<HTMLInputElement>('User id').value).toBe('u-9');
  });

  it('adds an operator from the sheet of the primary action', async () => {
    const api = mount();
    await screen.findByText('Ada Marlowe');
    fireEvent.click(screen.getByRole('button', { name: 'Add operator' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add operator' });
    fireEvent.change(within(dialog).getByLabelText('User id'), { target: { value: 'u-9' } });
    await within(dialog).findByRole('option', { name: 'Admin' });
    fireEvent.change(within(dialog).getByLabelText('Role'), { target: { value: '0190f0f0-0000-7000-8000-000000000001' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add operator' }));
    await waitFor(() => expect(api.calls.find((c) => c.method === 'POST')?.body).toEqual({ userId: 'u-9', roleId: '0190f0f0-0000-7000-8000-000000000001', global: false }));
  });
});
