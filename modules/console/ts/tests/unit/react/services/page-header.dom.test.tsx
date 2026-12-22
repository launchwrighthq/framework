// The page header in the shell: the buttons go to the title row, a title of the page replaces the
// title of the meta, and the primary action carries the plus icon.
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { ActionButton, ConsoleApp, consolePage, createMemoryHistory, type PageEntry, PageHeader } from '../../../../src/react/index.mts';
import { fakeApi, meOf, preferenceRoutes, WIDE_ONLY } from '../../../support/dom.tsx';

afterEach(cleanup);

function Operators() {
  const [added, setAdded] = useState(0);
  return (
    <>
      <PageHeader title="Admins" actions={<ActionButton icon="download" variant="secondary">Export</ActionButton>} primary={{ label: 'Add operator', onClick: () => setAdded((n) => n + 1) }} />
      <p>{`added ${added}`}</p>
    </>
  );
}

function Operator() {
  return <PageHeader title="Ada" crumbs={[{ label: 'Admins', to: '/operators' }, { label: 'Team A' }]} />;
}

const PAGES: PageEntry[] = [
  { page: { meta: consolePage({ path: '/operators/:id', permission: null, title: 'Operator' }), default: Operator } },
  { page: { meta: consolePage({ path: '/operators', permission: null, title: 'Operators' }), default: Operators } },
  { page: { meta: consolePage({ path: '/other', permission: null, title: 'Other' }), default: () => <p>other page</p> } },
];

function mount(path: string) {
  const api = fakeApi([(c) => (c.path === '/me' ? { body: meOf(['console.enter']) } : undefined), preferenceRoutes]);
  render(<ConsoleApp pages={PAGES} client={api.client} history={createMemoryHistory(path)} staleBundle={false} />);
}

describe('PageHeader', () => {
  it('adds its crumbs before the title, and a crumb with a path opens it', async () => {
    mount('/operators/ada');
    await screen.findByRole('heading', { level: 1, name: 'Ada' });
    const trail = screen.getByRole('navigation', { name: 'Breadcrumb' });
    expect([...trail.querySelectorAll(':scope > span')].map((s) => s.textContent)).toEqual(['Admins', 'Team A', 'Ada']);
    fireEvent.click(within(trail).getByRole('link', { name: 'Admins', ...WIDE_ONLY }));
    await screen.findByText('added 0');
  });

  it('sets the title of the title row and draws one heading', async () => {
    mount('/operators');
    await screen.findByRole('heading', { level: 1, name: 'Admins' });
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  });

  it('draws the actions, then the primary action with the plus icon, in the title row', async () => {
    mount('/operators');
    await screen.findByRole('heading', { level: 1, name: 'Admins' });
    const row = document.querySelector('.lw-console-title-row') as HTMLElement;
    const primary = await within(row).findByRole('button', { name: 'Add operator' });
    const names = within(row).getAllByRole('button').map((b) => b.textContent);
    expect(names).toEqual(['Export', 'Add operator']);
    expect(primary.querySelector('svg')?.getAttribute('data-icon')).toBe('plus');
    fireEvent.click(primary);
    expect(await screen.findByText('added 1')).toBeTruthy();
  });

  it('draws the whole header with its own heading outside the shell', () => {
    render(<PageHeader title="Reports" description="Every report." primary={{ label: 'New report', icon: 'file-text', onClick: () => undefined }} />);
    expect(screen.getByRole('heading', { level: 1, name: 'Reports' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'New report' }).querySelector('svg')?.getAttribute('data-icon')).toBe('file-text');
  });
});
