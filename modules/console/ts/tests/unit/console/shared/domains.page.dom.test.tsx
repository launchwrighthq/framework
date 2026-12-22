// The custom domains page: the list with its state pills and records, the add sheet, and an add
// answer without a record, which once crashed the page.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import Domains from '../../../../src/console/shared/domains.page.tsx';
import { createMemoryHistory } from '../../../../src/react/index.mts';
import { alertsAfterRefusal, fakeApi, meOf, preferenceRoutes, refusePost, type Route, Toasts, WithConsole } from '../../../support/dom.tsx';

afterEach(() => cleanup());

const LIVE = {
  id: 'd-1',
  hostname: 'app.example.com',
  state: 'verified',
  record: { type: 'TXT', name: '_lw-verify.app.example.com', value: 'lw-verify=abc123' },
  checkedAt: '2026-12-10T09:00:00.000Z',
  verifiedAt: '2026-12-10T09:00:00.000Z',
  createdAt: '2026-12-01T09:00:00.000Z',
};

function mount(list: unknown[], added: unknown, first: Route[] = []) {
  const api = fakeApi([
    ...first,
    (c) => (c.method === 'GET' && c.path === '/domains' ? { body: list } : undefined),
    (c) => (c.method === 'POST' && c.path === '/domains' ? { body: added } : undefined),
    preferenceRoutes,
  ]);
  render(
    <WithConsole me={meOf(['tenancy.domains'])} client={api.client} history={createMemoryHistory('/domains')}>
      <Domains />
      <Toasts />
    </WithConsole>,
  );
  return api;
}

async function addDomain(hostname: string): Promise<void> {
  fireEvent.click(screen.getAllByRole('button', { name: 'Add domain' })[0] as HTMLElement);
  const dialog = await screen.findByRole('dialog', { name: 'Add domain' });
  fireEvent.change(within(dialog).getByLabelText('Hostname'), { target: { value: hostname } });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Add' }));
}

describe('Domains page', () => {
  it('shows each domain with its state pill and its DNS record', async () => {
    mount([LIVE], LIVE);
    const row = (await screen.findByText('app.example.com')).closest('tr') as HTMLElement;
    expect(within(row).getByText('Live').closest('[data-tone]')?.getAttribute('data-tone')).toBe('success');
    expect(within(row).getByText(`TXT ${LIVE.record.name}`)).toBeTruthy();
  });

  it('adds a domain in a sheet and shows the record of the answer', async () => {
    const api = mount([LIVE], { ...LIVE, id: 'd-2', hostname: 'blog.example.com', state: 'pending', record: { type: 'TXT', name: '_lw-verify.blog.example.com', value: 'lw-verify=def456' } });
    await screen.findByText('app.example.com');
    await addDomain('blog.example.com');
    const shown = await screen.findByRole('dialog', { name: 'Create this record for blog.example.com' });
    expect(within(shown).getByText('lw-verify=def456')).toBeTruthy();
    expect(api.calls.find((c) => c.method === 'POST')?.body).toEqual({ hostname: 'blog.example.com' });
  });

  it('shows a refused domain once in the sheet and keeps the input', async () => {
    mount([LIVE], LIVE, [refusePost('/domains', 'tenancy.domain.exists')]);
    fireEvent.click(await screen.findByRole('button', { name: 'Add domain' }));
    const sheet = await screen.findByRole('dialog', { name: 'Add domain' });
    expect(sheet.getAttribute('data-side')).toBe('right');
    fireEvent.change(within(sheet).getByLabelText('Hostname'), { target: { value: 'app.example.com' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Add' }));
    expect(await alertsAfterRefusal(sheet)).toEqual(['This domain is in the list.']);
    expect(within(sheet).getByLabelText<HTMLInputElement>('Hostname').value).toBe('app.example.com');
  });

  it('survives an add answer that carries no record', async () => {
    mount([LIVE], { id: 'd-3', hostname: 'shop.example.com', state: 'pending', checkedAt: null, verifiedAt: null, createdAt: '2026-12-11T09:00:00.000Z' });
    await screen.findByText('app.example.com');
    await addDomain('shop.example.com');
    const shown = await screen.findByRole('dialog', { name: 'Create this record for shop.example.com' });
    expect(within(shown).getByText('The record shows after the next check.')).toBeTruthy();
  });

  it('offers the add action on an empty list', async () => {
    mount([], LIVE);
    const empty = (await screen.findByText('No custom domain yet')).closest('.lw-console-empty') as HTMLElement;
    expect(empty.querySelector('.lw-empty-state__icon svg[data-icon="globe"]')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Add your first domain' }));
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'Add domain' })).toBeTruthy());
  });
});
