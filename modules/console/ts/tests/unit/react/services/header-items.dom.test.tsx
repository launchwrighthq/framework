// The header items of `ConsoleApp`: product components in the shell header, before
// the tenant switcher, filtered by leaf, each behind its own error boundary.
import { cleanup, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConsoleApp, consolePage, createMemoryHistory, type HeaderItemDef, type PageEntry, usePoll } from '../../../../src/react/index.mts';
import { fakeApi, meOf, preferenceRoutes } from '../../../support/dom.tsx';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const HOME: PageEntry = { page: { meta: consolePage({ path: '/', permission: null }), default: () => <p>home page</p> } };

const chip: HeaderItemDef = { id: 'queue', permission: 'console.queue.read', component: () => <span>Queue 42</span> };
const pause: HeaderItemDef = { id: 'pause', component: () => <button type="button">Pause</button> };

function mount(permissions: string[], headerItems: readonly HeaderItemDef[]): void {
  const api = fakeApi([(c) => (c.path === '/me' ? { body: meOf(['console.enter', ...permissions]) } : undefined), preferenceRoutes]);
  render(<ConsoleApp pages={[HOME]} client={api.client} history={createMemoryHistory('/')} headerItems={headerItems} staleBundle={false} />);
}

async function tools(): Promise<HTMLElement> {
  await screen.findByText('home page');
  const tools = document.querySelector<HTMLElement>('.lw-console-tools');
  if (tools === null) throw new Error('The header has no .lw-console-tools');
  return tools;
}

describe('ConsoleApp headerItems', () => {
  it('renders the items in list order before the environment badge', async () => {
    mount(['console.queue.read'], [chip, pause]);
    const box = await tools();
    const items = box.querySelector('.lw-console-header-items');
    expect(items?.textContent).toBe('Queue 42Pause');
    expect([...(items?.querySelectorAll('[data-header-item]') ?? [])].map((e) => e.getAttribute('data-header-item'))).toEqual(['queue', 'pause']);
    expect(box.firstElementChild).toBe(items);
    expect(within(box).getByText('production')).toBeTruthy();
  });

  it('leaves out an item whose leaf the operator does not hold', async () => {
    mount([], [chip, pause]);
    const box = await tools();
    expect(within(box).queryByText('Queue 42')).toBeNull();
    expect(within(box).getByRole('button', { name: 'Pause' })).toBeTruthy();
  });

  it('hides only the item that throws and logs its id', async () => {
    const logged: unknown[][] = [];
    vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => void logged.push(args));
    const broken: HeaderItemDef = {
      id: 'broken',
      component: (): ReactNode => {
        throw new Error('queue read failed');
      },
    };
    mount(['console.queue.read'], [chip, broken, pause]);
    const box = await tools();
    expect(box.querySelector('.lw-console-header-items')?.textContent).toBe('Queue 42Pause');
    expect(box.querySelector('[data-header-item="broken"]')).toBeNull();
    expect(screen.getByText('home page')).toBeTruthy();
    expect(logged).toContainEqual(['console.header.failed', { id: 'broken', error: expect.objectContaining({ message: 'queue read failed' }) }]);
  });

  it('renders no item row when no item is visible', async () => {
    mount([], [chip]);
    const box = await tools();
    expect(box.querySelector('.lw-console-header-items')).toBeNull();
  });

  it('refuses two items with one id at start', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const api = fakeApi([preferenceRoutes]);
    expect(() => render(<ConsoleApp pages={[HOME]} client={api.client} history={createMemoryHistory('/')} headerItems={[pause, { ...pause }]} />)).toThrow(
      'console.header.duplicate',
    );
  });
});

describe('LastUpdate', () => {
  function Reading() {
    const poll = usePoll(async () => 'read', null);
    return <p>{poll.data ?? 'reading'}</p>;
  }

  it('shows the clock time of the last good answer of a page read', async () => {
    const api = fakeApi([(c) => (c.path === '/me' ? { body: meOf(['console.enter']) } : undefined), preferenceRoutes]);
    const page: PageEntry = { page: { meta: consolePage({ path: '/', permission: null }), default: Reading } };
    render(<ConsoleApp pages={[page]} client={api.client} history={createMemoryHistory('/')} staleBundle={false} />);
    await screen.findByText('read');
    const stamp = await screen.findByTestId('console-last-update');
    expect(stamp.textContent).toMatch(/^Last update: \d{2}:\d{2}:\d{2}$/);
    expect(stamp.closest('.lw-console-tools')).not.toBeNull();
  });
});
