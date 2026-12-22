// The roles page `/roles`: the roles grid with leaf and operator counts, the leaf editor in a sheet,
// and the new role sheet.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import Roles, { operatorsPerRole } from '../../../../src/console/shared/roles.page.tsx';
import { createMemoryHistory } from '../../../../src/react/index.mts';
import { alertsAfterRefusal, fakeApi, meOf, preferenceRoutes, refusePost, type Route, Toasts, WithConsole } from '../../../support/dom.tsx';

afterEach(() => cleanup());

const CATALOGUE = ['audit.read', 'roles.read', 'roles.write'];
const VIEWER = { id: 'r-1', slug: 'viewer', label: 'Viewer', tenantId: 't-1', permissions: ['roles.read'], owner: false };
const HELD = { id: 'r-1', slug: 'viewer', label: 'Viewer', tenantId: 't-1', global: false };
const ADMINS = [
  { userId: 'u-1', roles: [HELD] },
  { userId: 'u-2', roles: [HELD] },
];

function mount(first: Route[] = []) {
  const api = fakeApi([
    ...first,
    (c) => (c.method === 'GET' && c.path === '/roles' ? { body: { rows: [VIEWER], catalogue: CATALOGUE } } : undefined),
    (c) => (c.method === 'GET' && c.path === '/admins' ? { body: { rows: ADMINS, total: 2 } } : undefined),
    (c) => (c.method === 'POST' ? { body: { id: 'r-2' } } : undefined),
    preferenceRoutes,
  ]);
  render(
    <WithConsole me={meOf(['roles.read', 'roles.write', ...CATALOGUE])} client={api.client} history={createMemoryHistory('/roles')}>
      <Roles />
      <Toasts />
    </WithConsole>,
  );
  return api;
}

describe('Roles page', () => {
  it('counts the leaves and the operators of each role', async () => {
    mount();
    const row = (await screen.findByText('Viewer')).closest('tr') as HTMLElement;
    expect(within(row).getByText(`1 of ${CATALOGUE.length}`)).toBeTruthy();
    await waitFor(() => expect(within(row).getByText(String(ADMINS.length))).toBeTruthy());
  });

  it('grants a leaf from the editor sheet of a row', async () => {
    const api = mount();
    fireEvent.click(await screen.findByText('Viewer'));
    const sheet = await screen.findByRole('dialog', { name: 'Viewer' });
    const audit = within(within(sheet).getByRole('group', { name: 'audit' })).getByRole('button', { name: 'read' });
    fireEvent.click(audit);
    expect(audit.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save permissions' }));
    await waitFor(() => expect(api.calls.find((c) => c.method === 'POST')).toMatchObject({ path: '/roles/r-1/grant', body: { permissions: ['audit.read'] } }));
  });

  it('shows a refused role once in the sheet and keeps the input', async () => {
    mount([refusePost('/roles', 'rbac.role.exists')]);
    fireEvent.click(await screen.findByRole('button', { name: 'New role' }));
    const sheet = await screen.findByRole('dialog', { name: 'New role' });
    expect(sheet.getAttribute('data-side')).toBe('right');
    fireEvent.change(within(sheet).getByLabelText('Label'), { target: { value: 'Viewer' } });
    fireEvent.change(within(sheet).getByLabelText('Slug'), { target: { value: 'viewer' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Create role' }));
    expect(await alertsAfterRefusal(sheet)).toEqual(['A role with this slug exists.']);
    expect(within(sheet).getByLabelText<HTMLInputElement>('Slug').value).toBe('viewer');
  });

  it('creates a role in the new role sheet', async () => {
    const api = mount();
    await screen.findByText('Viewer');
    fireEvent.click(screen.getByRole('button', { name: 'New role' }));
    const dialog = await screen.findByRole('dialog', { name: 'New role' });
    fireEvent.change(within(dialog).getByLabelText('Label'), { target: { value: 'Auditor' } });
    fireEvent.change(within(dialog).getByLabelText('Slug'), { target: { value: 'auditor' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create role' }));
    await waitFor(() => expect(api.calls.find((c) => c.method === 'POST')).toMatchObject({ path: '/roles', body: { slug: 'auditor', label: 'Auditor', scope: 'tenant' } }));
  });
});

describe('operatorsPerRole', () => {
  it('counts each operator once per role', () => {
    const twice = { userId: 'u-3', roles: [HELD, { ...HELD, global: true }] };
    expect(operatorsPerRole([...ADMINS, twice]).get('r-1')).toBe(ADMINS.length + 1);
  });
});
