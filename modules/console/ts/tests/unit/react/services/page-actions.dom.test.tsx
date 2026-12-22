// The page title row of the shell: the title and the description from page meta, and the buttons
// that a page body gives through PageActions.
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { ConsoleApp, consolePage, createMemoryHistory, HeaderCounter, HeaderSlot, PageActions, type PageEntry } from '../../../../src/react/index.mts';
import { fakeApi, meOf, preferenceRoutes, WIDE_ONLY } from '../../../support/dom.tsx';

afterEach(cleanup);

function Counter() {
  const [count, setCount] = useState(0);
  return (
    <>
      <PageActions>
        <button type="button" onClick={() => setCount((n) => n + 1)}>
          Add account
        </button>
      </PageActions>
      <p>{`count ${count}`}</p>
    </>
  );
}

const PAGES: PageEntry[] = [
  { page: { meta: consolePage({ path: '/accounts', permission: null, title: 'Accounts', description: 'The accounts of the workspace.' }), default: Counter } },
  { page: { meta: consolePage({ path: '/plain', permission: null, title: 'Plain' }), default: () => <p>plain page</p> } },
  {
    page: {
      meta: consolePage({ path: '/live', permission: null, title: 'Live' }),
      default: () => (
        <HeaderSlot>
          <HeaderCounter icon="activity" value={1284} label="Online now" />
        </HeaderSlot>
      ),
    },
  },
];

function mount(path: string) {
  const api = fakeApi([(c) => (c.path === '/me' ? { body: meOf(['console.enter']) } : undefined), preferenceRoutes]);
  render(<ConsoleApp pages={PAGES} client={api.client} history={createMemoryHistory(path)} staleBundle={false} />);
}

const titleRow = (): HTMLElement => document.querySelector('.lw-console-title-row') as HTMLElement;

describe('PageActions', () => {
  it('draws the page buttons in the title row with the page state', async () => {
    mount('/accounts');
    await screen.findByRole('heading', { level: 1, name: 'Accounts' });
    const button = await within(titleRow()).findByRole('button', { name: 'Add account' });
    expect(within(titleRow()).getByRole('heading', { level: 1 }).textContent).toBe('Accounts');
    fireEvent.click(button);
    expect(await screen.findByText('count 1')).toBeTruthy();
  });

  it('draws the description of the page meta under the title', async () => {
    mount('/accounts');
    await screen.findByRole('heading', { level: 1, name: 'Accounts' });
    expect(within(titleRow()).getByText('The accounts of the workspace.')).toBeTruthy();
  });

  it('draws no actions slot for a page without PageActions', async () => {
    mount('/plain');
    await screen.findByText('plain page');
    expect(titleRow().querySelector('.lw-section-head__actions')).toBeNull();
  });

  it('draws its children in place outside the shell', () => {
    render(
      <PageActions>
        <button type="button">Alone</button>
      </PageActions>,
    );
    expect(screen.getByRole('button', { name: 'Alone' })).toBeTruthy();
  });
});

describe('HeaderSlot', () => {
  it('draws the counters of a page in the header before the tools', async () => {
    mount('/live');
    const counter = await screen.findByRole('img', { name: 'Online now: 1,284', ...WIDE_ONLY });
    expect(counter.closest('.lw-console-header-counters')?.parentElement?.className).toBe('lw-console-tools');
  });
});
